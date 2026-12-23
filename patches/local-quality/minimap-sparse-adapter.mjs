// Reuse only the wide bands of supported legacy maps after repeated sparse
// dirties. Keep the original raster for cold, dense, native and unknown
// projection paths. ?minimapSparse=0 disables the optimization. Compose from
// the exact raster so shading, interpolation, flash and uploads have one owner.
export function adaptSparseMinimap(rel, code, replaceOnce) {
  if (rel !== 'src/game/minimap.js' || code.includes('function iwMinimapStencil(')) return code;

  const signature = '  _drawInk(y0 = 0, y1 = this.h, x0 = 0, x1 = this.w) {';
  const end = '\n  // ------------------------------------------------------------------------------------------ per frame';
  const at = code.indexOf(signature), stop = code.indexOf(end, at);
  if (at < 0 || stop < 0 || code.lastIndexOf(signature) !== at) throw Error('sparse minimap: raster bounds drift');
  const raster = code.slice(at, stop);
  const controls = `import { MAP3_MINIMAP as IW_MAP3_MINIMAP } from '../world/stages/map3-minimap.js';
function iwMinimapSparseSupported(map) {
  const l = map.level.layout, projection = l?.minimapProjection;
  return !map.level.native && ((!projection && !l?.map3) || (l?.map3 && projection === IW_MAP3_MINIMAP));
}
// 0..80: four ternary owners; 81: outside the floor; 127: unknown.
// The high bit keeps emboss writes pending even across band boundaries.
function iwMinimapStencil(a, b, c, d) {
  return a < 3 && b < 3 && c < 3 && d < 3 ? a + 3 * b + 9 * c + 27 * d : 127;
}
function iwMinimapDirty(keys, i, W, N) {
  // Extra marks at the left/right edge are harmless: the actual emboss loop
  // still applies its original pixel-edge tests.
  if (i > W) keys[i - W - 1] |= 128;
  if (i + W + 1 < N) keys[i + W + 1] |= 128;
}
`;
  const hooks = `  _allowSparseInkBands(changed) {
    this._inkSparseEnabled ??= !/(?:^\\?|&)minimapSparse=0(?:&|$)/.test(globalThis.location?.search || '');
    return this._inkSparseEnabled && iwMinimapSparseSupported(this) &&
      changed > 0 && changed <= (this.w * this.h) / 64;
  }

  _chooseSparseInk(y0, y1, x0, x1) {
    if (!this._inkSparseBands || !iwMinimapSparseSupported(this) || this._quiet || this.version === -1 ||
        this.paint.inkDirty?.full || x0 !== 0 || x1 !== this.w || this.paint.grid?.constructor !== Uint8Array ||
        this.paint.grid.buffer?.constructor !== ArrayBuffer) return null;
    const W = this.w, H = this.h, N = W * H, band = this._band || 0;
    if (N < 32768 || N > 768 * 1024 || band < 0 || band > 2 ||
        y0 !== Math.floor(H * band / 3) || y1 !== Math.floor(H * (band + 1) / 3)) return null;

    const { pixCell: cell, pixFx: fx, pixFy: fy, pixSx: sx, pixSy: sy, owner } = this;
    const grid = this.paint.grid;
    const rgb = y0 === 0 ? this._teamRGB() : (this._rgb || this._teamRGB());
    let c = this._inkSparseRaster;
    if (!c || c.grid !== grid || c.cell !== cell || c.fx !== fx || c.fy !== fy ||
        c.sx !== sx || c.sy !== sy || c.owner !== owner || c.ink !== this.inkImg ||
        c.alpha !== this._alpha || c.tm !== this._tm || c.tt !== this._tt ||
        c.layer !== this.map3Layer || c.flip !== this.flip || c.w !== W || c.h !== H ||
        c.a0 !== rgb[0][0] || c.a1 !== rgb[0][1] || c.a2 !== rgb[0][2] ||
        c.b0 !== rgb[1][0] || c.b1 !== rgb[1][1] || c.b2 !== rgb[1][2]) {
      // A mixed sequence of three sparse sweeps followed by local/dense ink
      // does not amortize seeding. Admit on the fourth consecutive wide
      // sweep and never create a cache midway through one.
      if (band !== 0) return null;
      const previous = this._inkSparseWideAt;
      this._inkSparseWideAt = this.time;
      if (previous === undefined || this.time - previous > 0.75 || c) {
        this._inkSparseWideStreak = 1;
        this._inkSparseRaster = null;
        return null;
      }
      if (++this._inkSparseWideStreak < 4) return null;
      this._inkSparseRaster = c = {
        keys: new Uint8Array(N).fill(255), cooldown: new Uint8Array(3), bands: 0, grid, cell, fx, fy, sx, sy, owner,
        ink: this.inkImg, alpha: this._alpha, tm: this._tm, tt: this._tt, layer: this.map3Layer, flip: this.flip, w: W, h: H,
        a0: rgb[0][0], a1: rgb[0][1], a2: rgb[0][2], b0: rgb[1][0], b1: rgb[1][1], b2: rgb[1][2],
      };
    }
    if (c.cooldown[band]) { c.cooldown[band]--; return null; }
    if (!(c.bands & (1 << band))) return c; // original raster + seed on the first eligible band
    const start = y0 * W, stop = y1 * W;
    let known = 0, changed = 0;
    // Unknown/public writes can accompany a tracked sparse stamp. The sample
    // is only a speed gate; all pixels are checked on the sparse path itself.
    for (let p = 1; p < 129; p++) {
      const i = start + Math.floor((stop - start) * p / 129);
      const previous = c.keys[i] & 127, k = cell[i];
      if (previous === 127) continue;
      known++;
      const value = k < 0 ? 81 : iwMinimapStencil(grid[k], grid[k + sx[i]], grid[k + sy[i]], grid[k + sx[i] + sy[i]]);
      if (previous !== value) changed++;
    }
    if (known >= 32 && changed * 4 > known) {
      c.bands &= ~(1 << band);
      c.cooldown[band] = 4; // avoid re-seeding repeatedly during a dense burst
      return null;
    }
    return c;
  }

  _invalidateSparseInk(y0, y1, x0, x1) {
    const c = this._inkSparseRaster;
    const full = y1 - y0 === this.h;
    const denseSweep = !this._inkSparseBands && x0 === 0 && x1 === this.w && y0 === 0 &&
      y1 === Math.floor(this.h / 3);
    if (full || denseSweep) {
      this._inkSparseWideAt = undefined;
      this._inkSparseRaster = null;
      return;
    }
    if (!c) {
      const band = this._band || 0;
      if (!this._inkSparseBands || x0 !== 0 || x1 !== this.w ||
          y0 !== Math.floor(this.h * band / 3) || y1 !== Math.floor(this.h * (band + 1) / 3)) {
        this._inkSparseWideAt = undefined; // a small rect broke the consecutive-wide streak
      }
      return;
    }
    if (!iwMinimapSparseSupported(this) || this.paint.inkDirty?.full || this.version === -1 ||
        c.w !== this.w || c.h !== this.h || c.grid !== this.paint.grid || c.layer !== this.map3Layer ||
        c.flip !== this.flip) {
      this._inkSparseWideAt = undefined;
      this._inkSparseRaster = null;
      return;
    }
    const x = Math.max(0, x0 - 2), r = Math.min(this.w, x1 + 2);
    for (let y = Math.max(0, y0 - 2); y < Math.min(this.h, y1 + 2); y++) {
      c.keys.fill(255, y * this.w + x, y * this.w + r);
    }
  }

  _seedSparseInk(c, y0, y1) {
    const { keys, grid, cell, sx, sy, w } = c;
    // Seed the core *after* the original raster updated its output, and before
    // Canvas submission. Do not bless alpha-only halo pixels as rendered.
    for (let i = y0 * w; i < y1 * w; i++) {
      const k = cell[i];
      keys[i] = k < 0 ? 81 : iwMinimapStencil(grid[k], grid[k + sx[i]], grid[k + sy[i]], grid[k + sx[i] + sy[i]]);
    }
    c.bands |= 1 << (this._band || 0);
  }

`;
  let sparse = replaceOnce(raster, signature,
    '  _drawSparseInk(y0, y1, x0, x1, keys) {', 'sparse minimap clone');
  const nativeStart = '      if (_isNative) {', nativeEnd = '\n      for (let i = _row + rx0; i < _rowEnd; i++) {';
  const na = sparse.indexOf(nativeStart), nb = sparse.indexOf(nativeEnd, na);
  if (na < 0 || nb < na || sparse.lastIndexOf(nativeStart) !== na) throw Error('sparse minimap: native raster bounds drift');
  sparse = sparse.slice(0, na) + sparse.slice(nb + 1);
  sparse = replaceOnce(sparse, '    const _isNative = !!this.level.native;\n', '', 'sparse minimap legacy specialization');
  sparse = replaceOnce(sparse,
    '      if (k < 0) { al[i] = 0; continue; }\n      const sx = sxA[i], sy = syA[i];',
    `      if (k < 0) {
        if ((keys[i] & 127) !== 81) { keys[i] = 81 | 128; al[i] = 0; iwMinimapDirty(keys, i, W, N); }
        continue;
      }
      const sx = sxA[i], sy = syA[i];`, 'sparse minimap floor stencil');
  sparse = replaceOnce(sparse, '      if (g00 === g10',
    `      const key = iwMinimapStencil(g00, g10, g01, g11);
      if (key !== 127 && (keys[i] & 127) === key) continue;
      keys[i] = key | 128;
      iwMinimapDirty(keys, i, W, N);
      if (g00 === g10`, 'sparse minimap exact owner reuse');
  sparse = replaceOnce(sparse, '        i++; o += 4; const a = al[i];',
    `        i++; o += 4;
        if (!(keys[i] & 128)) { fd[o + 3] = 0; continue; }
        keys[i] &= 127;
        const a = al[i];`, 'sparse minimap unchanged RGBA with flash retirement');

  let original = replaceOnce(raster, signature, signature + `
    const sparse = this._inkSparseBands ? this._chooseSparseInk(y0, y1, x0, x1) : null;
    if (sparse && (sparse.bands & (1 << (this._band || 0)))) return this._drawSparseInk(y0, y1, x0, x1, sparse.keys);
    (this._inkSparseRaster || this._inkSparseWideAt !== undefined) && this._invalidateSparseInk(y0, y1, x0, x1);`, 'sparse minimap dispatch');
  original = replaceOnce(original, '    this.ictx.putImageData(this.inkImg,',
    '    if (sparse) this._seedSparseInk(sparse, y0, y1);\n    this.ictx.putImageData(this.inkImg,', 'sparse minimap exact cold seed');
  code = code.slice(0, at) + original + '\n' + hooks + sparse + code.slice(stop);
  code = replaceOnce(code, 'export class Minimap {', controls + '\nexport class Minimap {', 'sparse minimap controls');
  code = replaceOnce(code, '  _build() {\n', '  _build() {\n    this._inkSparseRaster = null; this._inkSparseBands = false; this._inkSparseWideAt = undefined;\n', 'sparse minimap projection rebuild');
  // Keep the separately reviewed #895 runtime byte-for-byte. Only the final
  // legacy presentation sees this workload hint; the published bounds,
  // generation, and update cadence are untouched.
  code = replaceOnce(code, '        this._drawDirtyInk(_rec);',
    '        this._inkSparseBands = this._allowSparseInkBands(_rec.gen - (this._inkGen ?? _rec.gen));\n        this._drawDirtyInk(_rec);',
    'sparse minimap dirty workload hint');
  code = replaceOnce(code, '  tickHidden(dt) {\n', '  tickHidden(dt) {\n    if (this._inkSparseRaster) this._inkSparseRaster = null;\n    this._inkSparseWideAt = undefined;\n', 'sparse minimap hidden lifetime');
  return replaceOnce(code, '    this._retired = true;', '    this._retired = true; this._inkSparseRaster = null;', 'sparse minimap retirement');
}
