import test from 'node:test';
import assert from 'node:assert/strict';
import { InkLog } from '../runtime/ink-log.mjs';

let seed = 7;
const random = () => ((seed = Math.imul(seed, 1103515245) + 12345 >>> 0) >>> 8) / 0x1000000;
const quad = (id, tn, dT, drip = 0, team = 0, kind = 2) =>
  [id, -.5 - id, 1.25, -.75, 2 + id / 3, .1 + id, .2, .05, .6, team, .37 * id, kind, .6, -.8, .3, tn, dT, drip];

// The atlas in small: every quad covers one cell, a drying pass dries them all.
function canvas() {
  const cells = new Map(), quads = [];
  let queued = [];
  return {
    cells, quads,
    quad(...q) { queued.push(q); quads.push(q); },
    draw(dry) {
      const k = Math.round(dry * 255);
      if (k) for (const c of cells.values()) c.wet = Math.max(0, c.wet - k);
      for (const q of queued) cells.set(q[0], { wet: 255, team: q[9], tn: q[15] });
      queued = [];
    },
    // As match-bridge.mjs replays a packet.
    packet(p) {
      for (let i = 0; i < p.length;) {
        if (p[i] === -1) { this.draw(p[i + 1]); i += 2; }
        else { this.quad(...p.slice(i, i + 18)); i += 18; }
      }
    },
  };
}
const drain = (log, to, slice) => { let n = 0; for (const _ of log.replay((...q) => to.quad(...q), d => to.draw(d), slice)) n++; return n; };

test('a replay repeats every quad in order with the values the GPU received', () => {
  const log = new InkLog(), live = canvas(), again = canvas();
  for (let t = 0; t < 400; t++) {
    const p = [];
    for (let n = 0; n < 12; n++) p.push(...quad(Math.floor(random() * 300), random() * 3, random(), n % 3, n & 1, n % 7));
    // A spreading splat repeats with a new progress; drips finish later.
    p.push(...quad(500, t / 400, 0), ...quad(500, t / 400, 0, 1), -1, t % 3 ? 0 : 2 / 255);
    log.append(p); live.packet(p);
  }
  const pauses = drain(log, again, 1000);
  assert.equal(pauses, Math.floor(log.quads / 1000), 'gives the page back between slices');
  assert.deepEqual(again.quads.map(q => q.map(Math.fround)), live.quads.map(q => q.map(Math.fround)));
  assert.deepEqual([...again.cells].sort((a, b) => a[0] - b[0]).map(([id, c]) => [id, c.wet, c.team, Math.fround(c.tn)]),
    [...live.cells].sort((a, b) => a[0] - b[0]).map(([id, c]) => [id, c.wet, c.team, Math.fround(c.tn)]));
});

test('ink dried long ago needs one pass; the last wet steps are repeated one by one', () => {
  const log = new InkLog(), live = canvas(), again = canvas(), dry = [];
  for (let t = 0; t < 1000; t++) { const p = [...quad(t, 3, 1), -1, 3 / 255]; log.append(p); live.packet(p); }
  const draw = again.draw; again.draw = function (d) { dry.push(d); draw.call(this, d); };
  drain(log, again);
  assert.equal(dry.length, 1 + 342, '342 steps of 3 cover the kept window');
  assert.deepEqual(again.cells, live.cells);
});

test('repeated quads cost little; a full log gives up instead of losing ink', () => {
  const log = new InkLog(1 << 20), one = quad(1, .5, 0);
  for (let t = 0; t < 5000; t++) log.append([...one, ...quad(2, t, 0), -1, 0]);
  assert.equal(log.count, 2);
  assert(log.bytes < 5000 * 2 * 144 / 2);
  for (let t = 0; t < 40000 && log.complete; t++) log.append(quad(t, t, 0));
  assert.equal(log.complete, false);
  assert.equal(log.bytes, 0);
  log.append(one);
  assert.equal(log.complete, false, 'a later quad cannot revive a log with a hole');
});

test('a record without an exact encoding ends the log', () => {
  for (const [at, value] of [[0, 1 << 20], [0, .5], [9, 2], [11, 64], [17, 4]]) {
    const log = new InkLog(), q = quad(1, 1, 1);
    q[at] = value; log.append(q);
    assert.equal(log.complete, false, `field ${at}`);
  }
});
