#!/usr/bin/env python3
"""Losslessly repack the canvas PNGs sent by the offline thumbnail baker."""
import base64
import io
import json
import sys

from PIL import Image


def optimize(encoded: str) -> str:
    data = base64.b64decode(encoded, validate=True)
    source = Image.open(io.BytesIO(data))
    if source.format != "PNG" or source.mode != "RGBA" or source.info:
        raise ValueError("Expected an unprofiled RGBA canvas PNG")
    output = io.BytesIO()
    source.save(output, format="PNG", optimize=True)
    packed = output.getvalue()
    decoded = Image.open(io.BytesIO(packed))
    if decoded.size != source.size or decoded.mode != source.mode or decoded.tobytes() != source.tobytes():
        raise ValueError("Weapon thumbnail re-encode changed a decoded pixel")
    return base64.b64encode(min((packed, data), key=len)).decode("ascii")


if __name__ == "__main__":
    print(json.dumps({key: optimize(value) for key, value in json.load(sys.stdin).items()}))
