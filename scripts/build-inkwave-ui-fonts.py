#!/usr/bin/env python3
"""Builds the two ZEVANT UI fonts from RocknRoll One Regular (SIL OFL 1.1, OFL-RocknRollOne.txt).

  zv-display.woff2  headings, buttons, numbers: strokes made much heavier, slightly condensed, and every
                    character set a little askew, like letters cut out by hand.
  zv-text.woff2     labels and sentences: the same letters, a little heavier than the original, set straight.

Heaviness follows each character: dense kanji and small parts (voicing marks, counters) gain less, so they
stay open at small sizes. Figures keep one width. The askew angles come from the code point, so a rebuild
gives the same shapes. Ascent and descent are set so characters sit in the middle of a line box.

Usage: python3 scripts/build-inkwave-ui-fonts.py <RocknRollOne-Regular.ttf|woff2> <out dir> [source files...]

The shipped files were built from every tracked UI text source:
  python3 scripts/build-inkwave-ui-fonts.py RocknRollOne-Regular.ttf patches/local-quality/fonts \
    $(git ls-files 'inkwave-public/*.js' 'inkwave-public/*.html' 'inkwave-public/*.json' 'patches/*.mjs' \
      'patches/*.js' 'patches/*.css' 'patches/*.json' 'patches/*.html' | grep -v '/tests/')
It prints the unicode-range for the @font-face rules (ui-fonts-adapter.mjs). Run it again when UI text gains
kanji; until then such characters use the next font in the stack. Needs fonttools, brotli and skia-pathops.
"""
import hashlib, math, pathlib, sys
from concurrent.futures import ProcessPoolExecutor
import pathops
from fontTools import subset
from fontTools.misc.transform import Transform
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont

STYLES = {   # bold: outline growth per side, 1/1000 em
    'zv-display': dict(name='ZV Display', bold=50, condense=.92, askew=1, track=-18),
    'zv-text': dict(name='ZV Text', bold=17, condense=.95, askew=0, track=-12),
}
ASCENT, DESCENT, MIDDLE = 960, -200, 380
STILL = set(map(ord, '。、・，．,.:;：…ー-—–〜 　／/|｜()（）「」'))

def codepoints(sources):
    text = ''.join(pathlib.Path(f).read_text(encoding='utf8') for f in sources)
    return (set(range(0x20, 0x7F)) | set(range(0xA0, 0x100)) | set(range(0x3000, 0x3100)) | set(range(0xFF01, 0xFF5F))
            | {ord(c) for c in text if ord(c) >= 0x2010 and not 0xE000 <= ord(c) <= 0xF8FF and not 0xAC00 <= ord(c) <= 0xD7A3})

def ranges(cps):
    out = []
    for c in sorted(cps):
        if out and c == out[-1][1] + 1: out[-1][1] = c
        else: out.append([c, c])
    return ', '.join(f'U+{a:X}' if a == b else f'U+{a:X}-{b:X}' for a, b in out)

def grow(path, bold):
    """Offset outlines outward. Contours smaller than a normal stroke (marks, counters) move less."""
    dense = min(1, max(0, (abs(path.area) / 1e6 - .20) / .22))
    parts = [path]
    for contour in path.contours:
        amount = bold * (1 - .72 * dense) * min(1, max(.12, abs(contour.area) / 1e6 / .055))
        edge = pathops.Path(); contour.draw(edge.getPen())
        edge.stroke(amount * 2, pathops.LineCap.BUTT_CAP, pathops.LineJoin.MITER_JOIN, 3)
        parts.append(edge)
    result = parts[0]
    for edge in parts[1:]: result = pathops.op(result, edge, pathops.PathOp.UNION, fix_winding=True)
    result.convertConicsToQuads()
    return result

def build(src, out, cps, name, bold, condense, askew, track):
    font = TTFont(src)
    opts = subset.Options(); opts.layout_features = []; opts.name_IDs = ['*']; opts.notdef_outline = True
    cut = subset.Subsetter(opts); cut.populate(unicodes=cps); cut.subset(font)
    glyphs = font.getGlyphSet(); code = {g: c for c, g in sorted(font.getBestCmap().items(), reverse=True)}
    made = {}
    for g in font.getGlyphOrder():
        path = pathops.Path(); glyphs[g].draw(path.getPen(glyphSet=glyphs)); path.simplify(fix_winding=True)
        width = font['hmtx'][g][0]; c = code.get(g, 0); side = bold if 0 < width < 900 and path.area else 0
        if path.area: path = grow(path, bold)
        h = hashlib.md5(chr(c).encode()).digest(); r = lambda i: 0 if c in STILL else (h[i] / 127.5 - 1) * askew
        t = (Transform().translate(width * condense / 2 + track / 2 + side, MIDDLE + r(1) * 13).rotate(math.radians(r(0) * 2.5))
             .scale(condense * (1 + r(2) * .03), 1 + r(3) * .04).translate(-width / 2, -MIDDLE))
        pen = TTGlyphPen(None); path.draw(TransformPen(pen, t)); made[g] = (pen.glyph(), round(width * condense + track + 2 * side) if width else 0)
    for g, (glyph, width) in made.items():
        font['glyf'][g] = glyph; glyph.recalcBounds(font['glyf']); font['hmtx'][g] = (max(0, width), getattr(glyph, 'xMin', 0))
    for tag in ('fpgm', 'prep', 'cvt ', 'gasp', 'vmtx', 'vhea', 'VORG', 'GSUB', 'GPOS', 'GDEF', 'DSIG'):
        if tag in font: del font[tag]
    font['hhea'].ascent = font['OS/2'].sTypoAscender = font['OS/2'].usWinAscent = ASCENT
    font['hhea'].descent = font['OS/2'].sTypoDescender = DESCENT; font['OS/2'].usWinDescent = -DESCENT
    font['hhea'].lineGap = font['OS/2'].sTypoLineGap = 0
    for n in font['name'].names:
        if n.nameID in (1, 3, 4, 6, 16): n.string = name.replace(' ', '') if n.nameID == 6 else name
    font.flavor = 'woff2'; font['head'].modified = font['head'].created; font.recalcTimestamp = False; font.save(out)
    return set(font.getBestCmap())

if __name__ == '__main__':
    src, outdir, *sources = sys.argv[1:]
    cps = codepoints(sources)
    with ProcessPoolExecutor() as pool:
        kept = [f.result() for f in [pool.submit(build, src, str(pathlib.Path(outdir) / f'{file}.woff2'), cps, **style) for file, style in STYLES.items()]]
    assert kept[0] == kept[1]
    print(f'{len(kept[0])} characters; not in the source font: {"".join(map(chr, sorted(c for c in cps - kept[0] if c >= 0x3041)))}', file=sys.stderr)
    print(ranges(kept[0]))
