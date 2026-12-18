#!/usr/bin/env python3
"""Reproduce raw-pixel opening landmarks in Nintendo's official Turf War video.

Pass a local copy of nawabari_pc.mp4. Requires ffmpeg, NumPy and SciPy.
The clip is not included. Connected components are candidate shapes; identify
the matching spawner by cross-checking their centroids on the image.
"""
import argparse
import hashlib
import json
import subprocess
from pathlib import Path

import numpy as np
from scipy.ndimage import center_of_mass, label

SOURCE_SHA = "5e933a5ce4b6695ca07b12777298ad5bf5eee82b5ce50ba0f90141382d5e8640"
WIDTH, HEIGHT = 498, 280
ONSET = (44, 50, 60, 64, 253, 260, 270, 278)
NEIGHBORS = {f + d for f in ONSET for d in (-1, 0, 1)}


def components(rgb, friendly):
    r, g, b = rgb.transpose(2, 0, 1)
    if friendly:
        mask = (r > 130) & (g > 112) & (b + 70 < r) & (b + 65 < g)
    else:
        mask = (b > 70) & (b > g + 49) & (b > r + 35) & (g < 100)
    connected, _ = label(mask)  # default: four-connected in two dimensions
    areas = np.bincount(connected.ravel())
    picks = sorted(((int(area), j) for j, area in enumerate(areas[1:], 1) if area > 50), reverse=True)[:12]
    centers = center_of_mass(mask, connected, [j for _, j in picks]) if picks else []
    return [{"area": area, "centroid": [round(x), round(y)]} for (area, _), (y, x) in zip(picks, centers)]


def analyze(path):
    if hashlib.sha256(path.read_bytes()).hexdigest() != SOURCE_SHA:
        raise SystemExit("Source mismatch: use the exact official clip listed in the report.")
    report = {"sourceSha256": SOURCE_SHA, "sampleDimensions": [WIDTH, HEIGHT], "largeChanges": [], "components": {}}
    ffmpeg = ["ffmpeg", "-threads", "2", "-hide_banner", "-loglevel", "error", "-i", str(path),
              "-frames:v", "651", "-vf", f"scale={WIDTH}:{HEIGHT}", "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1"]
    previous = None
    size = 3 * WIDTH * HEIGHT
    with subprocess.Popen(ffmpeg, stdout=subprocess.PIPE) as child:
        for f in range(651):
            data = child.stdout.read(size)
            if len(data) != size:
                raise RuntimeError(f"Decoded frame {f} is incomplete")
            rgb = np.frombuffer(data, np.uint8).reshape(HEIGHT, WIDTH, 3).astype(np.int16)
            if previous is not None:
                mad = float(np.abs(previous - rgb).mean())
                if mad > 27:
                    report["largeChanges"].append({"frame": f, "meanAbsRGB": round(mad, 1)})
            if f in NEIGHBORS:
                report["components"][f] = components(rgb, f < 209)
            previous = rgb
        if child.wait():
            raise RuntimeError("ffmpeg failed")
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mp4", type=Path)
    args = parser.parse_args()
    print(json.dumps(analyze(args.mp4), indent=2))


if __name__ == "__main__":
    main()
