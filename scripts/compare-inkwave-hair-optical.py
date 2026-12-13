#!/usr/bin/env python3
"""Data-driven screen-space hair measurements; no upstream assets are bundled.

Usage: python scripts/compare-inkwave-hair-optical.py manifest.json --out results.json --overlays overlays
NumPy and Pillow only. All image coordinates are in pixel-center convention.
"""
import argparse
import json
import math
import re
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw


def checked_crop(im, crop):
    """Crops inside the image only: Pillow pads out-of-bounds crops with black."""
    if crop is None:
        return im
    if len(crop) != 4 or any(isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) for v in crop):
        raise ValueError("crop must be four finite numbers [left, top, right, bottom]")
    # Pillow rounds the box to whole pixels; check the box it will actually use.
    left, top, right, bottom = (int(round(v)) for v in crop)
    if not (0 <= left < right <= im.width and 0 <= top < bottom <= im.height):
        raise ValueError(f"crop {list(crop)} lies outside the {im.width}x{im.height} image")
    return im.crop((left, top, right, bottom))


def lookup_img(path, crop=None):
    return checked_crop(Image.open(path).convert("RGB"), crop)


def raster_polygons(size, polygons):
    im = Image.new("L", size, 0)
    draw = ImageDraw.Draw(im)
    for polygon in polygons:
        draw.polygon([tuple(p) for p in polygon], fill=255)
    return np.asarray(im) > 0


def select_rgb(pixels, rule):
    channels = dict(zip("rgb", pixels.astype(np.int16).transpose(2, 0, 1)))
    channels["chroma"] = pixels.max(axis=2).astype(np.int16) - pixels.min(axis=2)
    channels["light"] = pixels.mean(axis=2)
    channels.update({a+"-"+b: channels[a]-channels[b] for a in "rgb" for b in "rgb" if a != b})
    out = np.ones(pixels.shape[:2], bool)
    for name, limits in rule.items():
        low, high = limits
        if low is not None:
            out &= channels[name] >= low
        if high is not None:
            out &= channels[name] <= high
    return out


def keep_components(arr, seeds, minimum_area, largest_only):
    """Connected (4-neighbour) foreground only. Seeds name components, never supply edges.

    Run-length labelling: memory is one entry per horizontal run plus the output
    mask, so a large canvas never materialises per-pixel point lists.
    """
    arr = np.asarray(arr, bool)
    H, W = arr.shape
    padded = np.zeros((H, W + 2), np.int8)
    padded[:, 1:-1] = arr
    edges = np.diff(padded, axis=1)
    run_y, run_x0 = np.nonzero(edges == 1)
    _, run_x1 = np.nonzero(edges == -1)  # exclusive end; same row-major order as starts
    parent = list(range(len(run_y)))

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    row_start = np.searchsorted(run_y, np.arange(H + 1))
    for y in range(1, H):
        i, i_end = int(row_start[y - 1]), int(row_start[y])
        j, j_end = i_end, int(row_start[y + 1])
        while i < i_end and j < j_end:
            if run_x0[i] < run_x1[j] and run_x0[j] < run_x1[i]:
                ri, rj = find(i), find(j)
                if ri != rj:
                    parent[max(ri, rj)] = min(ri, rj)
            if run_x1[i] < run_x1[j]:
                i += 1
            else:
                j += 1
    roots = np.fromiter((find(i) for i in range(len(parent))), np.int64, len(parent))
    _, comp = np.unique(roots, return_inverse=True)
    sizes = np.bincount(comp, weights=run_x1 - run_x0, minlength=comp.max() + 1 if len(comp) else 0)
    keep = sizes >= minimum_area
    if seeds:
        seeded = np.zeros_like(keep)
        for x, y in seeds:
            sy, sx = round(y), round(x)
            if 0 <= sy < H:
                for r in range(int(row_start[sy]), int(row_start[sy + 1])):
                    if run_x0[r] <= sx < run_x1[r]:
                        seeded[comp[r]] = True
        keep &= seeded
        if not keep.any():
            raise ValueError(f"foreground component seed not found: {seeds}")
    if keep.any() and largest_only:
        best = int(np.argmax(np.where(keep, sizes, -1)))
        keep = np.zeros_like(keep)
        keep[best] = True
    out = np.zeros((H, W), bool)
    for r in np.nonzero(keep[comp])[0] if len(comp) else []:
        out[run_y[r], run_x0[r]:run_x1[r]] = True
    return out


def mask_image(im, spec, root):
    arr = np.asarray(im)
    if "mask_image" in spec and "any_rgb" in spec:
        raise ValueError("mask spec must use either mask_image or any_rgb, not both")
    if "mask_crop" in spec and "mask_image" not in spec:
        raise ValueError("mask_crop requires mask_image")
    if "mask_image" in spec:
        mask_source = Image.open(root / spec["mask_image"]).convert("L")
        if "mask_crop" in spec:
            mask_source = checked_crop(mask_source, spec["mask_crop"])
        mask = np.asarray(mask_source) > 127
        if mask.shape != arr.shape[:2]:
            raise ValueError("mask image-size mismatch")
    else:
        if not spec.get("any_rgb"):
            raise ValueError("automatic mask requires at least one RGB rule")
        mask = np.logical_or.reduce([select_rgb(arr, r) for r in spec["any_rgb"]])
    if "include" in spec:
        mask &= raster_polygons(im.size, spec["include"])
    if "exclude" in spec:
        mask &= ~raster_polygons(im.size, spec["exclude"])
    if spec.get("seeds") or spec.get("minimum_area") or spec.get("largest"):
        mask = keep_components(mask, spec.get("seeds", []), spec.get("minimum_area", 1), spec.get("largest", False))
    if not mask.any():
        raise ValueError("empty foreground mask")
    return mask


def similarity(src, dst):
    """Fits proper uniform similarity (no mirroring, stretching or skew)."""
    src = np.asarray(src, np.float64)
    dst = np.asarray(dst, np.float64)
    if src.shape != dst.shape or src.ndim != 2 or src.shape[1] != 2 or len(src) < 2:
        raise ValueError("at least two shared distinct 2-D landmarks required")
    c, q = src.mean(axis=0), dst.mean(axis=0)
    x, y = (src-c).T
    n = x @ x + y @ y
    if n < 1:
        raise ValueError("degenerate landmarks")
    u, v = (dst-q).T
    a, b = (x @ u + y @ v) / n, (x @ v - y @ u) / n
    A = np.array([[a, -b], [b, a]])
    if a*a + b*b < 1e-12:
        raise ValueError("degenerate scale")
    return A, q - A @ c


def transform(arr, A, t, size, image=False):
    inv = np.linalg.inv(A)
    parms = np.column_stack([inv, -inv @ t]).reshape(-1)
    p = arr if image else Image.fromarray((arr * 255).astype(np.uint8))
    dest = p.transform(size, Image.Transform.AFFINE, parms, resample=Image.Resampling.BILINEAR if image else Image.Resampling.NEAREST)
    return dest if image else np.asarray(dest) > 127


def silhouette_stats(mask, center, body_norm, sign, min_width=2):
    """Scan at fixed relative heights on each appendage. Image X grows right."""
    ys, xs = np.where(mask)
    top, bottom = int(ys.min()), int(ys.max())
    x0, y0 = center
    reach = (bottom-y0)/body_norm
    row_list = {}
    for y in range(top, bottom+1):
        x = np.flatnonzero(mask[y])
        if len(x) >= min_width:
            row_list[y] = ((x[0]+x[-1])/2, int(x[0]), int(x[-1]), int(len(x)))
    if not row_list:
        raise ValueError("silhouette below minimum width at every row")
    def mids(frac):
        expected = top + frac*(bottom-top)
        rad = max(2, round((bottom-top)*0.024))
        return [v for y, v in row_list.items() if abs(y-expected) <= rad]
    def at(frac):
        ms = mids(frac)
        if not ms:
            return None
        a,b,c,n = np.median(ms,axis=0)
        edge = c if sign == 1 else b
        return {"center_outward": sign*(a-x0)/body_norm, "outer_outward": sign*(edge-x0)/body_norm, "width": (c-b+1)/body_norm, "fill_ratio": n/(c-b+1)}
    samples = {f"{q:.2f}": at(q) for q in (.15,.25,.40,.55,.70,.82,.90,.97)}
    def diff(u,v,key):
        a,b = samples[u],samples[v]
        return None if a is None or b is None else float(a[key]-b[key])
    def slope(fr, to):
        a,b = at(fr),at(to)
        if a is None or b is None:
            return None
        return math.degrees(math.atan2((b["center_outward"]-a["center_outward"])*body_norm, (to-fr)*(bottom-top)))
    return {
        "top_from_anchor": (top-y0)/body_norm,
        "reach_from_anchor": reach,
        "visible_length": (bottom-top+1)/body_norm,
        "max_outward": float(np.max((xs-x0)*sign)/body_norm),
        "lower_center_flare_25_to_82": diff("0.82","0.25","center_outward"),
        "lower_width_gain_25_to_82": diff("0.82","0.25","width"),
        "tip_taper_82_to_97": diff("0.82","0.97","width"),
        "upper_from_vertical_deg": slope(.15,.40),
        "lower_from_vertical_deg": slope(.55,.90),
        "low_tip_from_vertical_deg": slope(.82,.97),
        "samples": samples,
    }


def lobe_profile(mask, center, norm, strip):
    """Central bottom envelope; separate from tentacle crops and projected in 2D."""
    a, b = strip
    levels = []
    for f in np.linspace(a,b,49):
        x = int(round(center[0]+f*norm))
        ys = np.flatnonzero(mask[:,x]) if 0 <= x < mask.shape[1] else []
        levels.append([float(f), None if len(ys) == 0 else ((ys[-1]-center[1])/norm)])
    good = [v for _,v in levels if v is not None]
    return {"normalized_xy": levels, "bottom_relief_range": max(good)-min(good) if good else None}


def compare(manifest, root, output_overlays=None):
    report = []
    for case in manifest["views"]:
        if not re.fullmatch(r"[a-zA-Z0-9_-]+", case["view"]):
            raise ValueError("case view must be alphanumeric with optional hyphens/underscores")
        frames = case["frames"]
        if not frames:
            raise ValueError("a case requires at least one reference frame")
        labels = [f["label"] for f in frames]
        if len(labels) != len(set(labels)) or any(not re.fullmatch(r"[a-zA-Z0-9_-]+", label) for label in labels):
            raise ValueError("frame labels must be unique and alphanumeric with optional hyphens/underscores")
        ref = frames[0]
        ref_im = lookup_img(root/ref["image"], ref.get("crop"))
        size = tuple(case.get("comparison_canvas", ref_im.size))
        if len(size) != 2 or any(not isinstance(d, int) for d in size) or any(d < im for d, im in zip(size, ref_im.size)):
            raise ValueError("comparison_canvas must contain the complete reference image")
        if size[0]*size[1] > 16_000_000:
            raise ValueError("comparison_canvas too large")
        fit = case["align_landmarks"]
        if len(fit) < 2:
            raise ValueError("at least two shared distinct 2-D landmarks required")
        dst = np.array([ref["landmarks"][k] for k in fit])
        norm = float(np.linalg.norm(dst[0]-dst[1]))
        if not norm > 0:
            raise ValueError("degenerate landmarks: the first two alignment landmarks coincide")
        center = dst[:2].mean(axis=0)
        v = {
            "view": case["view"],
            "limitations": case.get("limitations", []),
            "unit": f"reference distance {fit[0]} ↔ {fit[1]}",
            "reference_unit_px": norm,
            "images": [],
            "pairwise_vs_reference": [],
        }
        colors = {"left": (77, 178, 255), "right": (255, 173, 82), "rear": (147, 117, 255)}
        prev_masks = None
        for f in frames:
            im = lookup_img(root / f["image"], f.get("crop"))
            src = np.array([f["landmarks"][k] for k in fit])
            A,t = similarity(src, dst)
            px_motion = np.linalg.norm(A @ src.T + t[:,None] - dst.T, axis=0)
            audit = {k: float(np.linalg.norm(A@np.asarray(xy)+t-ref["landmarks"][k])/norm) for k,xy in f["landmarks"].items() if k in ref["landmarks"] and k not in fit}
            entry = {"label": f["label"], "source": f.get("source"), "registration": {"scale": float(np.linalg.norm(A[:,0])), "rotation_deg": math.degrees(math.atan2(A[1,0],A[0,0])), "rms_fit": float(np.linalg.norm(px_motion)/math.sqrt(len(src))/norm), "held_out_landmark_error": audit, "max_landmark_pick_error_px": case.get("landmark_pick_error_px")}, "parts": {}}
            masks = {}
            overlay = np.asarray(transform(im, A,t,size,image=True)).copy() if output_overlays else None
            for part, mask_spec in f["masks"].items():
                if part not in colors:
                    raise ValueError("part must be left, right or rear")
                raw = mask_image(im, mask_spec, root)
                mask = transform(raw, A,t,size)
                ys,xs = np.where(mask)
                if not len(xs):
                    raise ValueError("complete mask clipped in reference-size canvas; use a larger reference crop")
                masks[part] = mask
                geom = lobe_profile(mask, center, norm, case.get("rear_strip", [-.33,.33])) if part=="rear" else silhouette_stats(mask,center,norm,-1 if part=="left" else 1)
                geom["clipped_by_canvas"] = bool((xs==0).any() or (xs==size[0]-1).any() or (ys==0).any() or (ys==size[1]-1).any())
                entry["parts"][part] = geom
                if overlay is not None:
                    color = np.array(colors[part])
                    overlay[mask] = overlay[mask]*.75+color*.25
                    edge = mask & ~(np.roll(mask,1,0)&np.roll(mask,-1,0)&np.roll(mask,1,1)&np.roll(mask,-1,1))
                    overlay[edge] = color
            if prev_masks is None:
                prev_masks = masks
            elif case.get("projection_comparable", True):
                scores = {}
                for p in masks.keys() & prev_masks.keys():
                    a,b = masks[p],prev_masks[p]
                    scores[p] = {"silhouette_projection_iou_non_parity": float((a&b).sum()/(a|b).sum()), "candidate_border_clips": entry["parts"][p]["clipped_by_canvas"]}
                v["pairwise_vs_reference"].append({"label": f["label"], "parts": scores})
            if overlay is not None:
                proof = Image.fromarray(overlay)
                d = ImageDraw.Draw(proof)
                for k, pt in f["landmarks"].items():
                    x,y = A @ np.array(pt) + t
                    color = "white" if k in fit else "#ff80fa"
                    d.line((x-4,y,x+4,y),fill=color)
                    d.line((x,y-4,x,y+4),fill=color)
                proof.save(output_overlays / (case["view"]+"-"+f["label"]+".png"))
            v["images"].append(entry)
        report.append(v)
    return {"format": 1, "scope": "2-D projected screen-space; not 3-D reconstruction, material parity, or automatic visual acceptance", "views": report}


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("manifest",type=Path)
    p.add_argument("--out",type=Path)
    p.add_argument("--overlays",type=Path)
    args=p.parse_args()
    if args.overlays:
        args.overlays.mkdir(parents=True,exist_ok=True)
    result=compare(json.loads(args.manifest.read_text()), args.manifest.parent, args.overlays)
    s=json.dumps(result,ensure_ascii=False,indent=2,allow_nan=False)+"\n"
    if args.out:
        args.out.write_text(s)
    else:
        print(s,end="")


if __name__=="__main__":
    main()
