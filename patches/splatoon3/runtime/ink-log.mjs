// Every quad and drying pass drawn into the ink atlas since the match began,
// in order. The atlas exists only on the GPU: this is the one record from which
// its picture can be drawn again after the WebGL context was lost.
//
// A splat repeats its quad on every step while it spreads, changing only its
// progress. The fixed part is therefore stored once and later quads point at it
// (one three minute match: 1.2 million quads, 168 MB as the Worker sent them).
const FIXED = 13, PER_PAGE = 4096; // words of one fixed part, parts of one page
const PAGE = 1 << 16; // words
const DRAW = 0xffffffff;
const SAME = 0x80000000; // same progress as the quad before
const SLOTS = 16384;
// Steps of 1/255. 256 empty the 'wet' channel, but a soft edge drawn meanwhile
// keeps a share of the older wetness, so single steps start four times earlier.
const FULLY_DRY = 1024;
const DRAW_QUADS = 6000; // PaintSystem's batch

export const INK_LOG_LIMIT_BYTES = 48 * 1024 * 1024;

export class InkLog {
  constructor(limit = INK_LOG_LIMIT_BYTES) {
    this.limit = limit;
    this.f = new Float32Array(FIXED);
    this.w = new Uint32Array(this.f.buffer);
    this._clear(true);
  }
  /** complete: false once a record did not fit, and nothing can be drawn again. */
  _clear(complete) {
    this.fixed = [];
    this.steps = [];
    this.count = this.length = this.quads = 0;
    this.window = FULLY_DRY;
    this.recent = complete ? new Int32Array(SLOTS).fill(-1) : null;
    this.dry = [];
    this.tn = this.dT = NaN;
    this.complete = complete;
  }
  get bytes() {
    return this.fixed.length * PER_PAGE * FIXED * 4 + this.steps.length * PAGE * 4;
  }
  _word(value) {
    const at = this.length++;
    if (at >>> 16 === this.steps.length) this.steps.push(new Uint32Array(PAGE));
    this.steps[at >>> 16][at & (PAGE - 1)] = value;
  }
  _float(value) {
    this.f[0] = value;
    this._word(this.w[0]);
  }

  /** q: the wire records of match-bridge.mjs (18 numbers, or -1 and a drying step). */
  append(q) {
    if (!this.complete) return;
    for (let i = 0; i < q.length;) {
      if (q[i] === -1) {
        this._word(DRAW);
        this._float(q[i + 1]);
        this.dry.push(Math.round(q[i + 1] * 255));
        i += 2;
        continue;
      }
      const index = this._fixed(q, i);
      if (index < 0) return this._clear(false);
      const tn = q[i + 15], dT = q[i + 16];
      if (tn === this.tn && dT === this.dT) this._word((index | SAME) >>> 0);
      else {
        this._word(index);
        this._float(this.tn = tn);
        this._float(this.dT = dT);
      }
      this.quads++;
      i += 18;
    }
    if (this.bytes > this.limit) this._clear(false);
  }

  // Index of the unchanging part of the quad at q[i], or -1 if it has no encoding.
  _fixed(q, i) {
    const id = q[i], team = q[i + 9], kind = q[i + 11], drip = +q[i + 17], { f, w } = this;
    const head = (id | (team << 20) | (kind << 21) | (drip << 27)) >>> 0;
    if ((head & 0xfffff) !== id || ((head >>> 20) & 1) !== team || ((head >>> 21) & 63) !== kind || head >>> 27 !== drip || drip > 3) return -1;
    w[0] = head;
    for (let k = 1; k < 9; k++) f[k] = q[i + k]; // u0 u1 v0 v1 lu lv dn R
    f[9] = q[i + 10]; // seed
    f[10] = q[i + 12]; // direction and amount of the smear
    f[11] = q[i + 13];
    f[12] = q[i + 14];
    let hash = head;
    for (let k = 1; k < 10; k++) hash = Math.imul(hash ^ (hash >>> 15) ^ w[k], 0x9e3779b1);
    const slot = (hash ^ (hash >>> 16)) & (SLOTS - 1), known = this.recent[slot];
    if (known >= 0) {
      const page = this.fixed[known >>> 12], at = (known & (PER_PAGE - 1)) * FIXED;
      let k = 0;
      while (k < FIXED && page[at + k] === w[k]) k++;
      if (k === FIXED) return known;
    }
    const index = this.count++;
    if (index >>> 12 === this.fixed.length) this.fixed.push(new Uint32Array(PER_PAGE * FIXED));
    this.fixed[index >>> 12].set(w, (index & (PER_PAGE - 1)) * FIXED);
    return this.recent[slot] = index;
  }

  /**
   * Draw everything again. `quad` takes PaintSystem._pushQuad's arguments with
   * the face id first; `draw` submits them, after a drying step if not 0. Ink
   * that has dried completely needs no single steps: it is drawn, then dried
   * once. Yields after every `slice` quads.
   */
  *replay(quad, draw, slice = 24000) {
    let left = 0, old = this.dry.length;
    while (old > 0 && left < this.window) left += this.dry[--old];
    const { steps, length } = this, f = new Float32Array(1), w = new Uint32Array(f.buffer);
    const word = (i) => steps[i >>> 16][i & (PAGE - 1)];
    const float = (i) => (w[0] = word(i), f[0]);
    const views = this.fixed.map((page) => new Float32Array(page.buffer));
    let draws = 0, pending = 0, since = 0, tn = 0, dT = 0;
    for (let i = 0; i < length;) {
      const head = word(i++);
      if (head === DRAW) {
        const dry = float(i++);
        if (++draws < old) continue;
        draw(draws === old ? 1 : dry);
        pending = 0;
        continue;
      }
      if (!(head & SAME)) {
        tn = float(i++);
        dT = float(i++);
      }
      if (pending === DRAW_QUADS) {
        draw(0);
        pending = 0;
      }
      const index = head & ~SAME, p = index >>> 12, a = (index & (PER_PAGE - 1)) * FIXED, v = views[p], h = this.fixed[p][a];
      quad(h & 0xfffff, v[a + 1], v[a + 2], v[a + 3], v[a + 4], v[a + 5], v[a + 6], v[a + 7], v[a + 8],
        (h >>> 20) & 1, v[a + 9], (h >>> 21) & 63, v[a + 10], v[a + 11], v[a + 12], tn, dT, h >>> 27);
      pending++;
      if (++since === slice) {
        since = 0;
        yield;
      }
    }
    if (pending) draw(0);
  }
}
