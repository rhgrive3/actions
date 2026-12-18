#!/usr/bin/env python3
"""Rebuild two optional Octoling atlases using a locally supplied model ZIP.

Requires Pillow and NumPy. No first-party model assets are bundled. The shader
still consumes one RGBA image per style; alpha is ink weight, not transparency.

    python scripts/dev/reference-head-lab/polish-octoling-atlases.py \
        /path/to/Octoling.zip /path/to/private/local-hair

Use the packed atlas version of the optional Hair Lab, already installed. A
versioned local build stores local-hair under _versions/<build-id>/. The
original public game is unchanged. Keep the source ZIP and generated atlases
off the repository and public server. To revert, reinstall the original pack.
"""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import tempfile
from zipfile import ZipFile

import numpy as np
from PIL import Image, ImageFilter


SLOTS = ("000", "006")
SIZE = (512, 512)


def sat(a):
    return np.clip(a, 0, 1)


def smooth(lo, hi, val):
    weight = sat((val - lo) / (hi - lo))
    return weight * weight * (3 - 2 * weight)


def blur(channel, radius):
    luma = Image.fromarray(np.uint8(np.rint(255 * sat(channel))))
    return np.asarray(luma.filter(ImageFilter.GaussianBlur(radius)), dtype=np.float32) / 255


def mix(a, b, weight):
    return a + (b - a) * weight[..., None]


def source_map(archive, slot, name):
    filename = f"Octoling/Har/Har_OCT{slot}/m_teamcolor_{name}.png"
    if archive.getinfo(filename).file_size > 8_000_000:
        raise ValueError(f"Unexpected source size: {filename}")
    with Image.open(io.BytesIO(archive.read(filename))) as image:
        if max(image.size) > 2048:
            raise ValueError(f"Unexpected image dimensions: {filename}")
        return np.asarray(image.convert("RGB").resize(SIZE, Image.Resampling.BILINEAR),
                          dtype=np.float32) / 255


def atlas(archive, slot):
    if slot not in SLOTS:
        raise ValueError(f"Unsupported hairstyle: {slot}")
    albedo, team, thickness, transmission, normal, emission, roughness = (
        source_map(archive, slot, name)
        for name in ("alb", "tcl", "thc", "trm", "nrm", "emm", "rgh")
    )
    light = albedo.mean(axis=2)
    tc, th, tr, em, rg = (image.mean(axis=2) for image in
                           (team, thickness, transmission, emission, roughness))
    # These two styles use only the main hair material. Keep the source
    # thickness/transmission alignment; never redraw the ring outlines.
    ring = (1 - smooth(.28, .81, th)) * smooth(.445, .68, tr) * (1 - smooth(.31, .49, light))
    ink = 1 - (1 - tc) ** 1.50
    rgb = mix(albedo ** .84, sat(.50 + .21 * albedo), smooth(.35, .90, tc))
    if slot == "006":
        # Keep a little pigment in the exterior rings instead of setting a
        # fixed chalk gray and largely excluding the live ink color.
        rgb = mix(rgb, np.array([.48, .422, .462], dtype=np.float32), ring * .64)
        ink *= 1 - .38 * ring
        warm = smooth(.014, .116, albedo[..., 0] - albedo[..., 1])
        tip = warm * (1 - smooth(.25, .43, light)) * (1 - smooth(.025, .68, tc))
        rgb = mix(rgb, np.array([.375, .285, .365], dtype=np.float32), tip * .70 * (1 - .65 * ring))
    else:
        rgb = mix(rgb, np.array([.54, .52, .53], dtype=np.float32), ring * .91)
        ink *= 1 - .67 * ring
        tip = smooth(.025, .114, albedo[..., 0] - albedo[..., 1])
        tip *= (1 - smooth(.28, .39, light)) * (1 - smooth(.05, .60, tc)) * (1 - ring)
        rgb = mix(rgb, np.array([.35, .314, .403], dtype=np.float32), tip * .86)

    # The broad cups and conical raised edges are excluded from underside
    # contrast adjustment. The original baked lighting approximation is kept.
    cups = smooth(.28, .43, light) * smooth(.13, .36, rg)
    cups *= (1 - smooth(.02, .18, tc)) * (1 - smooth(.32, .44, tr))
    nx, ny, nz = np.moveaxis(normal, 2, 0)
    grain = np.clip((tr - blur(tr, 1.6)) * .18 + (em - blur(em, 1.6)) * .10, -.03, .03)
    normal_relief = np.clip((.5 - ny) * .21 + (.5 - nx) * .09 + (nz - .995) * .11, -.13, .10)
    cup_relief = cups * np.clip((.5 - ny) * .32 + (.5 - nx) * .17 + (nz - .91) * .25, -.16, .14)
    if slot == "000":
        underside = smooth(.39, .59, blur(light, 2.1)) * (1 - smooth(.015, .20, tc))
        underside *= 1 - smooth(.06, .39, cups)
        grain *= 1 - .62 * underside
        normal_relief *= 1 - .38 * underside
        # Keep the actual dots, but pull very pale marks towards the adjacent
        # underside pigment rather than swapping or painting over the islands.
        local_base = np.stack([blur(rgb[..., c], 3.2) for c in range(3)], axis=-1)
        rgb = mix(rgb, local_base, underside * .48)
        rgb -= (.024 * underside)[..., None]
    rgb += cups[..., None] * np.array([.129, .148, .174], dtype=np.float32)
    rgb += (grain + normal_relief + cup_relief)[..., None]
    return np.uint8(np.rint(sat(np.dstack((rgb, ink))) * 255))


def png_bytes(a):
    file = io.BytesIO()
    Image.fromarray(a).save(file, format="PNG")
    return file.getvalue()


def atomic_write(target, data):
    with tempfile.NamedTemporaryFile(dir=target.parent, delete=False) as temporary:
        temporary.write(data)
    os.replace(temporary.name, target)


def update(source, folder):
    # folder is the installed/private local-hair directory, not a public asset
    # directory. Never extract zip paths or execute archive content.
    manifest = folder / "manifest.json"
    index = json.loads(manifest.read_text(encoding="utf-8"))
    targets = [f"oct/hair/{slot}/hair-pattern.png" for slot in SLOTS]
    for name in targets:
        path = folder / name
        outside = not path.resolve().is_relative_to(folder.resolve())
        if outside or hashlib.sha256(path.read_bytes()).hexdigest() != index.get(name):
            raise ValueError(f"Installed pack manifest mismatch: {name}")
    with ZipFile(source) as pack:
        changes = [(name, png_bytes(atlas(pack, slot))) for name, slot in zip(targets, SLOTS)]
    if all(index[name] == hashlib.sha256(data).hexdigest() for name, data in changes):
        return
    # Write the receipt last; if interrupted, re-install the original pack.
    for name, data in changes:
        atomic_write(folder / name, data)
        index[name] = hashlib.sha256(data).hexdigest()
    atomic_write(manifest, (json.dumps(index, indent=2) + "\n").encode())


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("source_zip", type=Path)
    p.add_argument("local_hair", type=Path, help="Directory containing the private local-hair manifest")
    args = p.parse_args()
    update(args.source_zip, args.local_hair)


if __name__ == "__main__":
    main()
