#!/usr/bin/env node
// Replays a recorded paint-drying trace (scripts/measure-inkwave-paint-dry.mjs
// --trace) into the 32 px tracker and the fine 16 px tracker and compares the
// main-thread time of the same operation sequence (mark, expire, rebuild),
// plus the pixels each would dry. Node on the host CPU, warm-up then best of N.
//
//   node scripts/bench-inkwave-paint-dry-tracker.mjs .ci-scratch/render-first/paint-dry-trace-mincemeat.json
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { PaintDryRegions } from '../patches/local-quality/paint-dry-region-grid.mjs';

// --baseline <file>: the tracker module before this change (git show HEAD:...),
// replayed as "baseline32" so the CPU comparison is against the shipped code.
const baselineIndex = process.argv.indexOf('--baseline');
const Baseline = baselineIndex > 0 ? (await import(pathToFileURL(path.resolve(process.argv[baselineIndex + 1])).href)).PaintDryRegions : null;

const files = process.argv.slice(2).filter((a, i, all) => !a.startsWith('--') && !(all[i - 1] || '').startsWith('--'));
const repeatsIndex = process.argv.indexOf('--repeats');
const repeats = repeatsIndex < 0 ? 7 : Number(process.argv[repeatsIndex + 1]);
if (!Number.isSafeInteger(repeats) || repeats < 1) throw new Error('--repeats must be a positive integer');
const results = [];
for (const file of files) {
  const trace = JSON.parse(fs.readFileSync(file, 'utf8'));
  const ops = trace.ops.map((op) => op[0] <= 1 ? [op[0], op[1], op[2], op[3], Float32Array.from(op[4])] : op);
  const run = (options) => {
    const t = options.baseline ? new Baseline(trace.size, trace.top ?? 1) : new PaintDryRegions(trace.size, trace.top ?? 1, options);
    let dried = 0;
    const split = [0, 0, 0, 0];
    const t0 = performance.now();
    for (const op of ops) {
      t.credit = op[1];
      const s0 = performance.now();
      if (op[0] === 0) t.markPositions(op[4], op[3], op[2]);
      else if (op[0] === 1) t.markPixelRects(op[4], op[3], op[2]);
      else if (op[0] === 2) t.expire();
      else t.rebuild();
      split[op[0]] += performance.now() - s0;
      if (op[0] === 3) {
        if (t.full) dried += t.size * t.size * (t.top + 1) * 0.5;
        else for (let i = 0; i < t.count; i++) { const k = i * 4; dried += (t.rects[k + 2] - t.rects[k]) * t.tile * Math.max(0, Math.min((t.top + 1) * 0.5 * t.size, t.rects[k + 3] * t.tile) - t.rects[k + 1] * t.tile); }
      }
    }
    return { ms: performance.now() - t0, dried, split };
  };
  const modes = { ...(Baseline ? { baseline32: { baseline: true } } : {}), coarse32: {}, fine: { fine: true }, fine16: { fine: true, axis: 128 } };
  const row = { file, ops: ops.length, rebuilds: ops.filter((o) => o[0] === 3).length };
  for (const [name, options] of Object.entries(modes)) {
    run(options); run(options);
    const times = []; let dried = 0, split = null;
    for (let i = 0; i < repeats; i++) { const r = run(options); times.push(r.ms); dried = r.dried; split = r.split; }
    times.sort((a, b) => a - b);
    row[name] = { bestMs: +times[0].toFixed(2), medianMs: +times[repeats >> 1].toFixed(2), driedMpix: +(dried / 1e6).toFixed(1), lastSplitMs: { markPositions: +split[0].toFixed(2), markPixelRects: +split[1].toFixed(2), expire: +split[2].toFixed(2), rebuild: +split[3].toFixed(2) } };
  }
  row.fineVsCoarseCpu = +(row.fine.medianMs / row.coarse32.medianMs).toFixed(3);
  if (row.baseline32) row.fineVsBaselineCpu = +(row.fine.medianMs / row.baseline32.medianMs).toFixed(3);
  row.fineVsCoarseDried = +(row.fine.driedMpix / row.coarse32.driedMpix).toFixed(3);
  results.push(row);
  console.log(JSON.stringify(row));
}
const outIndex = process.argv.indexOf('--out');
if (outIndex > 0) fs.writeFileSync(process.argv[outIndex + 1], JSON.stringify({ date: new Date().toISOString(), node: process.version, results }, null, 1));
