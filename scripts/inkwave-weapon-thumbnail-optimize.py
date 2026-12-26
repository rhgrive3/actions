#!/usr/bin/env python3
"""Losslessly repack the canvas PNGs sent by the offline thumbnail baker."""
import base64
import io
import json
import sys
import argparse
import struct
import zlib

from PIL import Image


PNG = b"\x89PNG\r\n\x1a\n"


def chunks(blob):
    if not blob.startswith(PNG):
        raise ValueError("Expected PNG")
    i, out = 8, []
    while i < len(blob):
        n, kind = struct.unpack_from(">I4s", blob, i)
        raw = blob[i:i + n + 12]
        if len(raw) != n + 12 or zlib.crc32(raw[4:-4]) != struct.unpack_from(">I", raw, n + 8)[0]:
            raise ValueError("Truncated or corrupt PNG chunk")
        out.append((kind, raw, raw[8:-4]))
        i += n + 12
    if not out or out[0][0] != b"IHDR" or out[-1][0] != b"IEND":
        raise ValueError("Invalid PNG structure")
    return out


def pixels(data):
    with Image.open(io.BytesIO(data)) as image:
        if image.mode != "RGBA" or image.format != "PNG":
            raise ValueError("Only RGBA PNGs are used by the stock weapon board")
        return image.size, image.tobytes()


def non_idat(parts):
    return [raw for kind, raw, _ in parts if kind != b"IDAT"]


def deep_lossless(original):
    # Optional investment at authoring time, never a dependency of the game,
    # asset bundle, or baseline thumbnail baker.
    import oxipng
    import zopfli.zlib

    source = chunks(original)
    if struct.unpack(">IIBBBBB", source[0][2]) != (192, 128, 8, 6, 0, 0, 0):
        raise ValueError("Lossless stock recipes require native 192 by 128 RGBA")
    ids = [i for i, (kind, _, _) in enumerate(source) if kind == b"IDAT"]
    if not ids or ids != list(range(ids[0], ids[-1] + 1)):
        raise ValueError("Stock thumbnail PNG IDAT chunks are not contiguous")
    def concat(parts):
        return b"".join(value for kind, _, value in parts if kind == b"IDAT")
    def original_chunks(idat):
        chunk = struct.pack(">I", len(idat)) + b"IDAT" + idat + struct.pack(">I", zlib.crc32(b"IDAT" + idat))
        return PNG + b"".join(raw for _, raw, _ in source[:ids[0]]) + chunk + b"".join(raw for _, raw, _ in source[ids[-1]+1:])
    def zopfli_of(data):
        filtered = zlib.decompress(data)
        if len(filtered) != (1 + 192 * 4) * 128:
            raise ValueError("Invalid RGBA scanlines")
        return zopfli.zlib.compress(filtered,numiterations=12)
    F=oxipng.RowFilter
    alt=oxipng.optimize_from_memory(original,level=6,optimize_alpha=False,
        bit_depth_reduction=False,color_type_reduction=False,palette_reduction=False,
        grayscale_reduction=False,strip=oxipng.StripChunks.none(),deflate=oxipng.Deflaters.libdeflater(12),
        filter=[F.NoOp,F.Sub,F.Up,F.Average,F.Paeth,F.MinSum,F.Entropy,F.Bigrams,F.BigEnt,F.Brute],
        fast_evaluation=False)
    raw, other = concat(source), concat(chunks(alt))
    candidates=[original,original_chunks(other),original_chunks(zopfli_of(raw)),original_chunks(zopfli_of(other))]
    best=min(candidates,key=len)
    if pixels(best) != pixels(original) or non_idat(chunks(best)) != non_idat(source):
        raise ValueError("Deep IDAT optimization changed pixels or metadata")
    return best


def optimize(encoded: str, deep=False) -> str:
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
    best = min((packed, data), key=len)
    return base64.b64encode(deep_lossless(best) if deep else best).decode("ascii")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--deep", action="store_true")
    parser.add_argument("--equal-pixels", action="store_true")
    mode = parser.parse_args()
    values = json.load(sys.stdin)
    if mode.equal_pixels:
        comparison = {}
        for key, pair in values.items():
            a, b = [base64.b64decode(x, validate=True) for x in pair]
            comparison[key] = pixels(a) == pixels(b) and non_idat(chunks(a)) == non_idat(chunks(b))
        print(json.dumps(comparison))
    else:
        print(json.dumps({key: optimize(value, mode.deep) for key, value in values.items()}))
