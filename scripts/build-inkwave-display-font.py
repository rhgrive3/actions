#!/usr/bin/env python3
"""Builds the Japanese display (heading) font for the INKWAVE menus (presentation only).

  iw-jp-display.woff2  subset of Dela Gothic One Regular (SIL OFL 1.1, see OFL-DelaGothicOne.txt):
                       kana, CJK punctuation, full-width forms and every kanji that appears in
                       the given UI source files.

It also prints the exact CSS unicode-range of the subset. The @font-face in
patches/splatoon3/ui.css must use that range, so characters outside the subset keep the
system-font 'IW JP Display' faces declared by the upstream ui.css instead of a missing glyph.

Usage: python3 scripts/build-inkwave-display-font.py <DelaGothicOne-Regular.ttf> <out dir> [source files...]

The shipped subset was built from every tracked UI text source (map names live in JSON):
  python3 scripts/build-inkwave-display-font.py DelaGothicOne-Regular.ttf patches/local-quality/fonts \
    $(git ls-files 'inkwave-public/*.js' 'inkwave-public/*.html' 'inkwave-public/*.json' 'patches/*.mjs' \
      'patches/*.js' 'patches/*.css' 'patches/*.json' 'patches/*.html' | grep -v '/tests/')
Run it again when new UI text adds kanji; until then such characters render in the system gothic.
Needs fonttools + brotli.
"""
import sys, pathlib
from fontTools import subset

def codepoints(sources):
    text = ''.join(pathlib.Path(f).read_text(encoding='utf8') for f in sources)
    kanji = {ord(c) for c in text if '\u4e00' <= c <= '\u9fff'}
    return sorted(set(range(0x3000, 0x3040)) | set(range(0x3041, 0x3100)) | set(range(0xFF01, 0xFF5F)) | kanji), len(kanji)

def ranges(cps):
    out, start, prev = [], None, None
    for c in cps:
        if start is None: start = prev = c; continue
        if c == prev + 1: prev = c; continue
        out.append((start, prev)); start = prev = c
    if start is not None: out.append((start, prev))
    return ', '.join(f'U+{a:X}' if a == b else f'U+{a:X}-{b:X}' for a, b in out)

def build(src, out, cps):
    opts = subset.Options(); opts.flavor = 'woff2'; opts.layout_features = ['*']; opts.name_IDs = ['*']; opts.notdef_outline = True
    font = subset.load_font(src, opts)
    have = set(font.getBestCmap())
    sub = subset.Subsetter(opts); sub.populate(unicodes=cps); sub.subset(font)
    subset.save_font(font, out, opts)
    return [c for c in cps if c in have]

if __name__ == '__main__':
    src, outdir, *sources = sys.argv[1:]
    cps, nkanji = codepoints(sources)
    kept = build(src, str(pathlib.Path(outdir) / 'iw-jp-display.woff2'), cps)
    print(f'/* {len(kept)} codepoints, {nkanji} kanji requested */', file=sys.stderr)
    print(ranges(kept))
