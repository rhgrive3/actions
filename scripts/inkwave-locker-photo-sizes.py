"""Lossless 320px PNG master and 160px LANCZOS derivative, no independent edits."""
import io
import sys
from pathlib import Path
from PIL import Image

out = Path(sys.argv[1])
image = Image.open(io.BytesIO(sys.stdin.buffer.read())).convert("RGBA")
alpha = image.getchannel("A")
bound = alpha.getbbox()
assert image.size == (320, 320) and bound and min(bound[2] - bound[0], bound[3] - bound[1]) >= 65
assert alpha.getextrema() == (0, 255)
image.save(out, optimize=True)
assert Image.open(out).convert("RGBA").tobytes() == image.tobytes()
image.resize((160, 160), Image.Resampling.LANCZOS).save(out.with_stem(out.stem + "-160"), optimize=True)
