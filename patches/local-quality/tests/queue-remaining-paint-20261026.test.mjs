import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { adaptRemainingPaint20261026 } from '../queue-remaining-paint-20261026-adapter.mjs';
import { adaptCombatWorldQueue20261027 } from '../queue-combat-world-20261027-adapter.mjs';
import { adaptCombatGpuCpuPerfect } from '../combat-gpu-cpu-perfect-adapter.mjs';
import { adaptPaintRenderRegions } from '../paint-render-regions-adapter.mjs';
import { adaptWorldNative20261029 } from '../queue-world-native-20261029-adapter.mjs';
import { adaptReviewedHotpaths20261107 } from '../reviewed-hotpaths-20261107-adapter.mjs';
import { adaptAuditFixes20261122 } from '../audit-fixes-20261122-adapter.mjs';
import { adaptInkCorePerf } from '../ink-core-perf-adapter.mjs';
import { adaptJudgeStage } from '../judge-stage-adapter.mjs';
import { replaceOnce } from '../adapter.mjs';
import { geometryFixture } from './geometry-build-fixture.mjs';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url)), SRC = path.join(ROOT, 'inkwave-public');
const baseline = JSON.parse(fs.readFileSync(new URL('./fixtures/queue-remaining-paint-before.json', import.meta.url)));
const sha = b => createHash('sha256').update(b).digest('hex');
const finalPaintOwnerBytes=fs.readFileSync(new URL('./fixtures/queue-remaining-paint-wave345-1915.json',import.meta.url));
function finalPaintOwners(bytes=finalPaintOwnerBytes){
  assert.equal(sha(bytes),'f9b4a7d39284fa5d943943f327ec00efdec854dfe3768505d58bf8b07d256bc3','sealed final paint owner tuples');
  return JSON.parse(bytes);
}
function replayFinalPaintOwners(source,bytes=finalPaintOwnerBytes){
  for(const {before,after,label} of finalPaintOwners(bytes))source=replaceOnce(source,before,after,label);
  return source;
}
// Reviewed native-stage contact-plane routing, subsequently added to the
// source chain, and its face-lock extension (native-face-lock-coplanar). Keep
// every historical byte and prove each new anchor exactly.
const nativeContactOwners = [
  ["import { initNativeGrid, layoutNativePaint } from '../../patches/native-stages/runtime/engine.mjs';",
   "import { nativeContactFace, nativeContactCoplanar, nativeFaceLockFace, nativeFaceLockCoplanar } from '../../patches/native-stages/runtime/native-paint.mjs';\nimport { initNativeGrid, layoutNativePaint } from '../../patches/native-stages/runtime/engine.mjs';"],
  ['    const faceIds = Number.isInteger(opts.face) && opts.face >= 0 ? this.level.queryFaceBlock?.(opts.face, this._qb || (this._qb = [])) : null;',
   '    const contactFace = nativeContactFace(this.level, opts.face, opts.kind);\n    // A native face lock searches the band so coplanar charts of the struck surface are candidates too.\n    const lockFace = contactFace ? null : nativeFaceLockFace(this.level, opts.face, opts.kind);\n    const faceIds = !contactFace && !lockFace && Number.isInteger(opts.face) && opts.face >= 0 ? this.level.queryFaceBlock?.(opts.face, this._qb || (this._qb = [])) : null;'],
  ['          if (fid < 0 || (faceOnly >= 0 && fid !== faceOnly)) continue;\n          const f = this.level.faces[fid];\n          if (!f.atlas) continue;',
   '          if (fid < 0 || (!contactFace && !lockFace && faceOnly >= 0 && fid !== faceOnly)) continue;\n          const f = this.level.faces[fid];\n          if (!f.atlas || (contactFace && !nativeContactCoplanar(contactFace, f, center)) || (lockFace && !nativeFaceLockCoplanar(lockFace, f, center))) continue;'],
];
// Curved ink-spatter masks (kinds 20 and 21), subsequently added to the
// source chain. Every new byte is replayed on the older owners.
const inkSpatterOwners = [
  // The native detail replay records the accepted rectangle before enqueue.
  ['    const q = this.quads++;', `    const detail = this.nativeDetail;
    if (detail && (detail.authoredMode || G.netm)) detail.recordAuthoredQuad(f,u0,u1,v0,v1,lu,lv,dn,R,team,seed,kind,sdu,sdv,sa,tn,dT,dripOnly);
    const q = this.quads++;`],
  ['  splat(center, radius, team, opts = {}) {\n', '  splat(center, radius, team, opts = {}) {\n    if (opts.footprint === SPATTER_VOLLEY_FOOTPRINT) { radius *= SPATTER_VOLLEY_SCALE; opts = { ...opts, footprint: SPATTER_FOOTPRINT }; }\n'],
  ["'ink-blast-rectified': 19 };", "'ink-blast-rectified': 19, 'ink-spray': 20, 'ink-drip': 21 };"],
  ['1.42, 1.42, 1.42, 1.42, 1.42, 1.42, 1.42, 1.42, 1.42, 1.42];', '1.42, 1.42, 1.42, 1.42, 1.42, 1.42, 1.42, 1.42, 1.42, 1.42, 1.74, 1.74];'],
  ['    } else if (kind > 9.5 && kind < 19.5) {', '    } else if (kind > 9.5 && kind < 21.5) {'],
  ['      uniforms: { uMainInkProfiles: { value: this._mainInkProfiles } },', '      uniforms: { uMainInkProfiles: { value: this._mainInkProfiles }, uInkSpatterMasks: { value: this._inkSpatterMasks } },'],
  ['opts.footprint === CHARGER_FOOTPRINT))\n', 'opts.footprint === CHARGER_FOOTPRINT || opts.footprint === SPATTER_FOOTPRINT))\n'],
  ['kind: opts.footprint === CHARGER_FOOTPRINT ?', 'kind: opts.footprint === SPATTER_FOOTPRINT ? spatterInkKind(opts.kind, opts.stretchAmt) : opts.footprint === CHARGER_FOOTPRINT ?'],
  ['kind === K_SOURCE_SPLASH || (kind >= 10 && kind <= 19);\n    const stencil = kind >= 10 && kind <= 19;', 'kind === K_SOURCE_SPLASH || (kind >= 10 && kind <= 21);\n    const stencil = kind >= 10 && kind <= 21;'],
  [' : 1 + sa) * (stencil ? 1.42 :', ' : 1 + sa) * (kind >= 20 ? 1.74 : stencil ? 1.42 :'],
  ['    const inkExtU = stencil ? r *', '    const inkBox = kind >= 20 ? 1.22 : 1;\n    const inkExtU = stencil ? inkBox * r *'],
  ['    const inkExtV = stencil ? r *', '    const inkExtV = stencil ? inkBox * r *'],
  ['this._mainInkProfiles?.dispose(); this.rt', 'this._mainInkProfiles?.dispose(); this._inkSpatterMasks?.dispose(); this.rt'],
  ["import { CHARGER_FOOTPRINT, INK_FOOTPRINT_KINDS, chargerInkProfileKind, inkProfileSurfaceKind, inkFootprintContains, createInkProfileTexture } from '../../patches/splatoon3/runtime/main-ink-footprints.mjs';\n", "import { CHARGER_FOOTPRINT, INK_FOOTPRINT_KINDS, chargerInkProfileKind, inkProfileSurfaceKind, inkFootprintContains, createInkProfileTexture } from '../../patches/splatoon3/runtime/main-ink-footprints.mjs';\nimport { SPATTER_FOOTPRINT, SPATTER_VOLLEY_FOOTPRINT, SPATTER_VOLLEY_SCALE, spatterInkKind, createInkMaskTexture } from '../../patches/splatoon3/runtime/ink-spatter-masks.mjs';\n"],
  ["uniform highp sampler2D uMainInkProfiles;\n", "uniform highp sampler2D uMainInkProfiles;\nuniform highp sampler2D uInkSpatterMasks;\nfloat inkSpatterDistance(float along, float across, float radius, float kind, float word) {\n  float x = (along / 1.22 + 1.0) * 0.5 * 127.0, y = (across / 1.22 + 1.0) * 0.5 * 63.0;\n  if (x <= 0.0 || y <= 0.0 || x >= 127.0 || y >= 63.0) return radius;\n  float i = floor(x), j = floor(y), u = x - i, v = y - j;\n  float shape = (kind > 20.5 ? 4.0 : 0.0) + mod(floor(word * 0.5), 4.0);\n  vec4 q = texture2D(uInkSpatterMasks, vec2((i + 0.5) / 128.0, (shape * 64.0 + j + 0.5) / 512.0));\n  return (0.5 - mix(mix(q.r, q.g, u), mix(q.b, q.a, u), v)) * 0.30500 * radius;\n}\n"],
  ["  if (mod(word, 2.0) > 0.5) across = -across;\n", "  if (mod(word, 2.0) > 0.5) across = -across;\n  if (kind > 19.5) return inkSpatterDistance(along, across, radius, kind, word);\n"],
  ["    this._mainInkProfiles = createInkProfileTexture(THREE);\n", "    this._mainInkProfiles = createInkProfileTexture(THREE);\n    this._inkSpatterMasks = createInkMaskTexture(THREE);\n"],
];
const replayInkSpatter = (source, reverse = false) => {
  for (const [before, after] of reverse ? [...inkSpatterOwners].reverse() : inkSpatterOwners)
    source = replaceOnce(source, reverse ? after : before, reverse ? before : after, 'ink spatter masks');
  return source;
};
// Independently replay the later pooled growth lease's stretch envelope. The
// old growth oracle stays immutable; new allocation/reuse/overlap bytes are exact.
const pooledGrowthStretchOwners = [
  ["    return { entries: null, R: 0, team: 0, seed: 0, kind: 0, age: 0, dur: 0, dripDur: 0, cx: 0, cy: 0, cz: 0, paintOwner: null, paintCreditMode: 0, paintOrder: 0, netOrderId: 0 };\n",
   "    return { entries: null, R: 0, team: 0, seed: 0, kind: 0, age: 0, dur: 0, dripDur: 0, cx: 0, cy: 0, cz: 0, sAmt: 0, paintOwner: null, paintCreditMode: 0, paintOrder: 0, netOrderId: 0, _iwBodyEmitted: false };\n"],
  ["    g.R = g.team = g.seed = g.kind = g.age = g.dur = g.dripDur = g.cx = g.cy = g.cz = 0;\n",
   "    g.R = g.team = g.seed = g.kind = g.age = g.dur = g.dripDur = g.cx = g.cy = g.cz = g.sAmt = 0;\n"],
  // The volume flag of an ended growth does not reach the next one.
  ["    // A released lease cannot retain face/cell graphs or a preceding stamp's completion state.\n",
   "    // A released lease cannot retain face/cell graphs or a preceding stamp's completion state.\n    g._iwBodyEmitted = false;\n"],
  ["            const rs = (g.R * (g.dripDur ? DRIP_REACH : REACH[g.kind]) + radius * REACH[kind]);\n",
   "            const gReach = REACH[g.kind] + 1.4 * Math.max(0, g.sAmt || 0);\n            const rs = (g.R * (g.dripDur ? Math.max(DRIP_REACH, gReach) : gReach) + radius * (REACH[kind] + 1.4 * Math.max(0, Number.isFinite(sAmt) ? sAmt : 0)));\n"],
  ["        g.paintOrder = ownerOrder; g.netOrderId = netOrderId;\n",
   "        g.paintOrder = ownerOrder; g.netOrderId = netOrderId;\n        g.sAmt = Math.max(0, Number.isFinite(sAmt) ? sAmt : 0);\n"]
];
function replayPooledGrowthStretch(source, reverse=false){
  for(const [before,after] of reverse?[...pooledGrowthStretchOwners].reverse():pooledGrowthStretchOwners)
    source=replaceOnce(source,reverse?after:before,reverse?before:after,'pooled growth stretch envelope');
  return source;
}
// #2069 follows the pooled stretch owner with three exact recovery hooks.
// Require every hook in the production source before reversing the old chain.
const paintRenderRecoveryOwners = [
  ['  _initGPU() {\n    const S = this.size;',
   '  _initGPU() {\n    this._paintRenderError = null;\n    const S = this.size;'],
  ['  clear() {\n    const r = this.renderer;\n    const prev = r.getRenderTarget();',
   '  clear() {\n    this._paintRenderError = null;\n    const r = this.renderer;\n    const prev = r.getRenderTarget();'],
  ['  _drawQuads() {',
   '  _resetPaintRenderError() {\n    this._paintRenderError = null;\n  }\n\n  _drawQuads() {'],
];
function replayPaintRenderRecovery(source, reverse=false){
  for(const [before,after] of reverse?[...paintRenderRecoveryOwners].reverse():paintRenderRecoveryOwners)
    source=replaceOnce(source,reverse?after:before,reverse?before:after,'paint render recovery owner');
  return source;
}
function replayNativeContact(source, reverse=false){
  for(const [before,after] of reverse?[...nativeContactOwners].reverse():nativeContactOwners)
    source=replaceOnce(source,reverse?after:before,reverse?before:after,'reviewed native paint contact');
  return source;
}
for (const row of Object.values(baseline)) if (row?.source) assert.equal(sha(row.source), row.sha256);
assert.equal(sha(baseline.ownership.composedSource), baseline.ownership.composedSha256);
const candidate = adaptRemainingPaint20261026('src/world/paint.js', baseline.paint.source);
// This intermediate changes growth records from seven to eight entries. Later
// production ownership merges adjacent GPU rectangles, so its vertex topology
// cannot be used as the byte oracle for this earlier transform. Retain the
// sealed owner here with only its required stride migration; final production
// coverage/coalescing is exercised by paint-owned-run-scan and paint-envelope.
const strideOwners = [
  ['  const byEntry = g._s3AncillaryCells || (g._s3AncillaryCells = []);\n  const pieces = byEntry[n / 7] || (byEntry[n / 7] = []);',
   '  const entryStride = g.entryStride === 8 ? 8 : 7, slot = n / entryStride;\n  const byEntry = g._s3AncillaryCells || (g._s3AncillaryCells = []);\n  const pieces = byEntry[slot] || (byEntry[slot] = []);'],
  ['  for (let n = 0; n < E.length; n += 7) {',
   '  const entryStride = g.entryStride === 8 ? 8 : 7;\n  for (let n = 0; n < E.length; n += entryStride) {'],
  ['nativeSettledAncillarySlot(g, n / 7)', 'nativeSettledAncillarySlot(g, n / entryStride)'],
];
function strideAwareOwnership(source=baseline.ownership.composedSource) {
  for(const [before,after] of strideOwners)source=replaceOnce(source,before,after,'remaining paint ownership stride');
  return source;
}
const intermediateOwnership = strideAwareOwnership();
const names = [['aPos', 2], ['aLocal', 3], ['aSplat', 4], ['aStretch', 3], ['aGrow', 4]];
const plain = x => structuredClone(x);

// Behavioral parity below loads the remaining-paint intermediate; regional
// GPU/mip execution is not exercised by these mocked draw methods.
async function loadPaint(changed) {
  const counts = { hypot: 0, sqrt: 0, random: 0 }, math = Object.create(Math), document = { hidden: false };
  for (const key of ['hypot', 'sqrt']) math[key] = (...args) => { counts[key]++; return Math[key](...args); };
  math.random = () => { counts.random++; return .375; };
  const context = vm.createContext({ console, performance, URL, TextEncoder, TextDecoder, Math: math, document });
  const modules = new Map();
  function resolve(spec, from) {
    if (spec === 'three') return path.join(SRC, 'vendor/three/build/three.module.js');
    if (spec.startsWith('three/addons/')) return path.join(SRC, 'vendor/three/jsm', spec.slice(13));
    const file = path.resolve(path.dirname(from), spec).replace('/inkwave-public/patches/', '/patches/');
    return file.startsWith(path.join(ROOT, 'src/')) ? path.join(SRC, path.relative(ROOT, file)) : file;
  }
  function load(file) {
    if (modules.has(file)) return modules.get(file);
    const rel = path.relative(SRC, file), raw = fs.readFileSync(file, 'utf8');
    let source = rel === 'src/world/paint.js' ? (changed ? candidate : baseline.paint.source)
      : file.endsWith('/patches/splatoon3/runtime/paint-ownership.mjs') ? (changed ? intermediateOwnership : baseline.ownership.composedSource)
      : rel.startsWith('..') ? raw : adaptBuildSource(rel, raw);
    const mod = new vm.SourceTextModule(source, { context, identifier: file, initializeImportMeta(m) { m.url = pathToFileURL(file).href; } });
    modules.set(file, mod); return mod;
  }
  const entry = new vm.SourceTextModule("export { PaintSystem } from './inkwave-public/src/world/paint.js'; export * as THREE from 'three'; export { G } from './inkwave-public/src/core/ctx.js';", { context, identifier: path.join(ROOT, 'paint-remaining-fixture.mjs') });
  await entry.link((s, parent) => load(resolve(s, parent.identifier))); await entry.evaluate();
  return { ...entry.namespace, counts, document };
}
const runtimes = Promise.all([loadPaint(false), loadPaint(true)]);

test('historical ownership stride bridge is exact and present in the production owner',()=>{
  const current=adaptBuildSource('patches/splatoon3/runtime/paint-ownership.mjs',fs.readFileSync(path.join(ROOT,'patches/splatoon3/runtime/paint-ownership.mjs'),'utf8'));
  let restored=intermediateOwnership;
  for(const [before,after] of [...strideOwners].reverse()) {
    if (after.includes('for (let n = 0; n < E.length; n += entryStride)')) {
      assert.equal(current.split(after).length,2,'production retains the exact stride owner');
    }
    restored=replaceOnce(restored,after,before,'reverse remaining paint ownership stride');
    assert.throws(()=>strideAwareOwnership(baseline.ownership.composedSource.replace(before,'')),/expected exactly one/);
    assert.throws(()=>strideAwareOwnership(baseline.ownership.composedSource+before),/expected exactly one/);
  }
  assert.equal(restored,baseline.ownership.composedSource,'all independently pinned historical owner bytes survive');
});

function makePaint(runtime, native = false) {
  const { THREE, PaintSystem } = runtime, V3 = THREE.Vector3, faces = [0, 1, 2].map(id => ({
    id, origin: new V3(0, id === 1 ? .08 : 0, 0), n: id === 2 ? new V3(0, 0, 1) : new V3(0, 1, 0),
    u: new V3(1, 0, 0), v: id === 2 ? new V3(0, 1, 0) : new V3(0, 0, 1),
    su: 10, sv: 10, cu: .25, cv: .25, nu: 40, nv: 40, grid: id * 1600,
    turf: id !== 2, wall: id === 2, atlas: { x: id * 200, y: 0, pad: 8, ppm: 8 }, paintable: true,
  }));
  const batches = [], rows = [], paint = Object.create(PaintSystem.prototype);
  Object.assign(paint, { size: 1024, pad: 8, level: { native, faces,
    blocks: [{ aabbMin: new V3(-2, -2, -2), aabbMax: new V3(12, 12, 12), faces: [0, 1, 2, -1, -1, -1] }],
    queryBlocks(_a, _b, _c, _d, out = []) { out.length = 1; out[0] = 0; return out; } },
    grid: new Uint8Array(4800), dead: new Uint8Array(4800), counts: [0, 0], version: 0,
    growing: [], clock: 0, frame: 0, _wetUntil: 0, quads: 0,
    rip: new Float64Array(96), ripP: new Float32Array(96), _ripS: new Float32Array(24),
    _dryAcc: 0, _dryU: { uDry: { value: 0 } }, dryMesh: { visible: false },
    _splatEntryPool: [], _splatGrowthPool: [], _splatPoolsDisposed: false,
    _splatPoolStats: { entryArraysCreated: 0, entryArraysReused: 0, growthRecordsCreated: 0, growthRecordsReused: 0 },
    _inkMarkRow(f, a, b, j, count) { rows.push([f.id, a, b, j, count]); },
    _drawQuads() { if (this.quads) batches.push(names.map(([name, stride]) => sha(Buffer.from(this[name].buffer, 0, this.quads * 4 * stride * 4)))); this.quads = 0; this._mipRequested = false; },
    _regenerateMipmaps() { this._lastMipClock = this.clock; this._mipsDirty = false; },
  });
  for (const [name, stride] of names) paint[name] = new Float32Array(6000 * 4 * stride);
  for (let i = 0; i < paint.dead.length; i++) if (i % 59 === 0) paint.dead[i] = 1;
  paint._preparePaintOwnership();
  return { paint, faces, batches, rows, V3 };
}
function state(p) {
  return { grid: [...p.grid], dead: [...p.dead], counts: [...p.counts], version: p.version,
    orders: [...(p._paintOwnershipOrder || [])], records: plain(p._paintOrderRecords),
    growth: Array.from(p.growing, g => { const stride = g.entryStride === 8 ? 8 : 7, entries = [];
      for (let i = 0; i < g.entries.length; i += stride) entries.push([g.entries[i].id, ...g.entries.slice(i + 1, i + 7)]);
      return [g.R, g.team, g.seed, g.kind, g.age, g.dur, g.dripDur, g.paintOrder, g.netOrderId, entries]; }) };
}

test('roller interior skips only exact zero hypots; real CPU ownership and dirty rows are identical', async () => {
  const api = await runtimes; let random = 0x47b92a1;
  const rand = () => ((random = (Math.imul(random, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  for (const native of [false, true]) {
    const views = api.map(r => makePaint(r, native)); api.forEach(r => { r.counts.hypot = 0; });
    for (let i = 0; i < 1600; i++) {
      const kind = i % 3 ? 6 : i % 20, r = .05 + rand() * 2, lu = -.3 + rand() * 10.6, lv = -.3 + rand() * 10.6;
      const angle = rand() * Math.PI * 2, args = [lu, lv, r, i % 2, rand(), Math.cos(angle), Math.sin(angle), kind === 6 ? 0 : rand(), kind];
      const outputs = views.map(v => v.paint._cpuSplat(v.faces[i % 3], ...args));
      assert.equal(outputs[1], outputs[0]);
      if (i % 40 === 0) assert.deepEqual(state(views[1].paint), state(views[0].paint));
    }
    assert.deepEqual(state(views[1].paint), state(views[0].paint)); assert.deepEqual(views[1].rows, views[0].rows);
    assert.ok(api[1].counts.hypot < api[0].counts.hypot * .9, 'real roller grid avoids interior hypots');
  }
});

test('actual splat/growth/ownership/GPU attributes match at 30/60/120 Hz, including pool reuse and network order', async () => {
  const api = await runtimes;
  for (const hz of [30, 60, 120]) for (const native of [false, true]) {
    const views = api.map(r => makePaint(r, native)), packets = [[], []];
    api.forEach((r, i) => { r.G.netm = { mute: 0, applying: false, recSplat(center, radius, team, opts) {
      packets[i].push([center.toArray(), radius, team, { ...opts, stretch: opts.stretch?.toArray() }]);
      return { peer: 'local', clock: packets[i].length };
    } }; });
    for (let frame = 0; frame < hz * 2; frame++) {
      const index = Math.floor(frame * 20 / hz);
      if (frame === 0 || index !== Math.floor((frame - 1) * 20 / hz)) {
        const kinds = ['shot', 'line', 'blast', 'bomb', 'trail', 'drop', 'roll', 'speck', 'source-shot', 'source-splash', 'ink-shot', 'ink-slosh', 'ink-brush', 'ink-flick', 'ink-contact', 'ink-charger-a', 'ink-charger-b', 'ink-charger-c', 'ink-blast', 'ink-blast-rectified', 'ink-spray', 'ink-drip'];
        const covered = views.map(v => v.paint.splat(new v.V3(2.2 + index % 5, .05 + index % 3 * .02, .05), .1 + index % 6 * .13, index % 2,
          { seed: (index * .137) % 1, kind: kinds[index % kinds.length], stretch: new v.V3(1, 0, 0), stretchAmt: .3, instant: index % 11 === 0, cosmetic: index % 13 === 0 }));
        assert.equal(covered[1], covered[0]);
      }
      views.forEach(v => v.paint.flush(1 / hz));
      assert.deepEqual(state(views[1].paint), state(views[0].paint), `${hz}/${native}/${frame}`);
      assert.deepEqual(views[1].batches, views[0].batches, 'submitted atlas bytes/order');
    }
    assert.deepEqual(plain(packets[1]), plain(packets[0]), 'recorded authoritative splats');
    assert.ok(views[1].paint._splatPoolStats.entryArraysReused > 0);
    views.forEach(v => { v.paint._disposeSplatPools(); assert.equal(v.paint.growing.length, 0); assert.equal(v.paint._splatEntryPool, null); });
    api.forEach(r => { r.G.netm = null; });
  }
});

test('unclamped growth radius preserves NaN/signed zero, legacy records, radius invalidation and hidden snapshots', async () => {
  const api = await runtimes, views = api.map(r => makePaint(r));
  const values = [0, -0, .01, .1, 1, -1, NaN, Infinity, -Infinity, Number.MIN_VALUE, Number.MAX_VALUE];
  for (const R of values) for (const dn of values) {
    const args = views.map(v => ({ entries: [v.faces[2], 3, 2, dn, 1, 0, .2], R, kind: 0, team: 0, seed: .25, dripDur: 2 }));
    const sq = R * R - dn * dn, cached = Math.sqrt(sq), admission = sq < 0 ? 0 : Math.max(0, cached);
    assert.ok(Object.is(admission, Math.sqrt(Math.max(0, sq))));
    args[1].entries.push(cached); args[1].entryStride = 8; args[1].entryRadius = R;
    for (const dripOnly of [false, true]) {
      const out = views.map((v, i) => { const rows = []; const push = v.paint._pushQuad; v.paint._pushQuad = (...a) => rows.push([a[0].id, ...a.slice(1)]);
        v.paint._emitGrowth(args[i], .5, .3, dripOnly); v.paint._pushQuad = push; return rows; });
      assert.deepEqual(out[1], out[0]);
    }
  }
  const legacy = views.map(v => ({ entries: [v.faces[0], 3, 3, .1, 1, 0, 0], R: 1, kind: 0, team: 1, seed: .2, dripDur: 0 }));
  api.forEach(r => { r.counts.sqrt = 0; });
  views.forEach((v, i) => { for (let j = 0; j < 20; j++) v.paint._emitGrowth(legacy[i], j / 20, 0, false); v.paint._drawQuads(); });
  assert.deepEqual(views[1].batches, views[0].batches); assert.equal(api[1].counts.sqrt, api[0].counts.sqrt);
  legacy[1].entries.push(Math.sqrt(1 - .01)); legacy[1].entryStride = 8; legacy[1].entryRadius = 1;
  api.forEach(r => { r.counts.sqrt = 0; });
  views.forEach((v, i) => { for (let j = 0; j < 20; j++) v.paint._emitGrowth(legacy[i], j / 20, 0, false); v.paint._drawQuads(); });
  assert.deepEqual(views[1].batches, views[0].batches); assert.equal(api[1].counts.sqrt, 0); assert.equal(api[0].counts.sqrt, 20);
  legacy.forEach(g => { g.R = .75; g.paintOrder = 4; });
  api.forEach(r => { r.document.hidden = true; });
  views.forEach((v, i) => { v.paint._emitGrowth(legacy[i], .8, .3, false); v.paint._releaseSplatGrowth(legacy[i]); });
  api.forEach(r => { r.document.hidden = false; });
  views.forEach(v => { v.paint._resumePaintPresentation(); v.paint._drawQuads(); });
  assert.deepEqual(views[1].batches, views[0].batches, 'snapshot copies stride and immutable cache provenance');
  assert.equal(legacy[1].entries, null); assert.equal(legacy[1].entryStride, 7);
});

test('native settled-mask and cell-replay caches keep integer face slots for eight-slot growth entries', async () => {
  const api = await runtimes, views = api.map(r => makePaint(r, true));
  views.forEach(v => v.paint.splat(new v.V3(4, 1, .08), 1.3, 0, { seed: .31, kind: 'bomb' }));
  for (let frame = 0; frame < 120; frame++) {
    views.forEach(v => v.paint.flush(1 / 60));
    assert.deepEqual(state(views[1].paint), state(views[0].paint));
  }
  assert.deepEqual(views[1].batches, views[0].batches);
  const growth = views[1].paint.growing[0]; assert.ok(growth, 'wall drip remains live');
  const faces = growth.entries.length / 8;
  for (const name of ['_s3AncillaryCells', '_s3SettledAncillary']) {
    const slots = growth[name]; assert.ok(slots?.length, name + ' actually exercised');
    assert.ok(slots.length <= faces, 'one logical slot per face');
    assert.ok(Object.keys(slots).every(key => Number.isInteger(Number(key))), 'no fractional stride-derived properties');
  }
});

test('shelf retries preserve stable face ordering and atomic atlas commits for five stages and adversarial layouts', async () => {
  const api = await runtimes, geometry = await geometryFixture(); let seed = 39417, attempts = 0, retries = 0;
  const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  const layouts = ['tidewater', 'kelpline', 'halyard', 'cargo', 'range'].map(id => new geometry.Level(geometry.MAP_LAYOUTS[id]).faces);
  layouts.push([], [{ su: 1e12, sv: 1e12, paintable: true }]);
  for (let n = 0; n < 180; n++) layouts.push(Array.from({ length: 2 + Math.floor(rand() * 100) }, (_, id) => ({ id, paintable: id % 11 !== 0, su: 1 + rand() * 40, sv: 1 + Math.floor(rand() * 12), atlas: { sentinel: id } })));
  for (let k = 0; k < layouts.length; k++) {
    const trace = [[], []], views = api.map((r, index) => {
      const p = Object.create(r.PaintSystem.prototype); Object.assign(p, { level: { faces: layouts[k].map((f, id) => ({ ...f, id, atlas: f.atlas ? { ...f.atlas } : undefined })) }, size: k < 5 ? 2048 : 128, pad: 8, usedHeight: -1 });
      const original = p._tryPack; let ownedStaging;
      p._tryPack = function(faces, ppm, size, staging) {
        const before = JSON.stringify(faces.map(f => f.atlas)), result = original.call(this, faces, ppm, size, staging);
        if (index) { if (ownedStaging) assert.equal(staging, ownedStaging); ownedStaging = staging; }
        if (!result) assert.equal(JSON.stringify(faces.map(f => f.atlas)), before, 'failed pack does not write any atlas');
        trace[index].push([ppm, result, this.usedHeight]); return result;
      }; return p;
    });
    views.forEach(v => v._layout(k < 5 ? 16 : 10));
    assert.deepEqual(trace[1], trace[0]); assert.deepEqual(plain(views[1].level.faces.map(f => f.atlas)), plain(views[0].level.faces.map(f => f.atlas)));
    assert.equal(views[1].ppm, views[0].ppm); assert.equal(views[1].usedHeight, views[0].usedHeight);
    attempts += trace[0].length; retries += trace[0].length - 1;
  }
  assert.ok(retries > 1000); console.log(JSON.stringify({ scope: 'actual shelf methods and five authored stage face sets', layouts: layouts.length, attempts, retries }));
});

// The Round-2 paint owner changes only the exact prepared-cell loop sites.
const round2PaintOwners = [
  ["    const j0 = Math.max(0, Math.floor((lv - inkExtV) / f.cv)), j1 = Math.min(f.nv - 1, Math.floor((lv + inkExtV) / f.cv));\n    if (i1 < i0 || j1 < j0) return 0;\n    let claimed = 0, changed = false;\n    const cellA = f.cu * f.cv;\n    const outer = r * (sourced ? 1 : WOB_MAX) * (1 + 1e-12);\n    const inner = r * (sourced ? 1 - 1e-12 : 0.68 - 1e-12);\n", "    const j0 = Math.max(0, Math.floor((lv - inkExtV) / f.cv)), j1 = Math.min(f.nv - 1, Math.floor((lv + inkExtV) / f.cv));\n    if (i1 < i0 || j1 < j0) return 0;\n    let claimed = 0, changed = false;\n    const grid = this.grid, dead = this.dead, counts = this.counts, isTurf = !!f.turf, activeOrder = orderId || this._paintCurrentOrder || 0;\n    const cellA = f.cu * f.cv;\n    const outer = r * (sourced ? 1 : WOB_MAX) * (1 + 1e-12);\n    const inner = r * (sourced ? 1 - 1e-12 : 0.68 - 1e-12);\n"],
  ["        const k = f.grid + j * f.nu + i;\n        if (this.level.native && this.dead[k]) continue;\n        const prev = this.grid[k];\n        if (!this._paintClaimPreparedCell(k, val, orderId || this._paintCurrentOrder, orderState)) continue;\n        if (prev === val) continue;\n        this.grid[k] = val;\n        changed = true;\n        if (this._inkMarkRow) { if (f.turf && !this.dead[k]) { dirtyMin = Math.min(dirtyMin, i); dirtyMax = Math.max(dirtyMax, i); dirtyCount++; } } else if (this._inkMark) this._inkMark(f, i, j);\n        if (f.turf && !this.dead[k]) {\n          claimed += cellA;\n          if (prev) this.counts[prev - 1]--;\n          this.counts[team]++;\n        }\n      }\n      if (dirtyCount && this._inkMarkRow) this._inkMarkRow(f, dirtyMin, dirtyMax, j, dirtyCount);\n", "        const k = f.grid + j * f.nu + i;\n        if (this.level.native && this.dead[k]) continue;\n        const prev = this.grid[k];\n        if (!this._paintClaimPreparedCell(k, val, activeOrder, orderState)) continue;\n        if (prev === val) continue;\n        grid[k] = val;\n        changed = true;\n        const liveTurf = isTurf && !dead[k];\n        if (this._inkMarkRow) { if (liveTurf) { if (i < dirtyMin) dirtyMin = i; if (i > dirtyMax) dirtyMax = i; dirtyCount++; } } else if (this._inkMark) this._inkMark(f, i, j);\n        if (liveTurf) {\n          claimed += cellA;\n          if (!this.turfIgnore?.[k]) {\n            if (prev) counts[prev - 1]--;\n            counts[team]++;\n          }\n        }\n      }\n      if (dirtyCount && this._inkMarkRow) this._inkMarkRow(f, dirtyMin, dirtyMax, j, dirtyCount);\n"],
];
function replayRound2Paint(source, reverse = false) {
  for(const [before,after] of round2PaintOwners) source=reverse
    ? replaceOnce(source,after,before,'reverse Round-2 paint hotpath')
    : replaceOnce(source,before,after,'Round-2 paint hotpath');
  return source;
}

// Verify the full helper independently of the adapter, then replay the two
// exact edits on top of the existing prepared-cell loop.
function largeBlobEdits(current) {
  const regional = '// INKWAVE exact regional paint rendering v2';
  const start = current.indexOf('// Large explosion stamps');
  const helper = current.slice(start, current.indexOf(regional, start));
  assert.equal(sha(helper), 'cd87c38e8afa87459b134f954a6d41ca6d9c175c4ecc94c73342796338a2195c', 'reviewed large-blob contour helper');
  const open = '          if (!(d2 < inner2)) {';
  const close = '          }\n          }\n        }\n        const k = f.grid + j * f.nu + i;';
  return [
    [open, open + `
            if (!sourced && r >= 1.5 && r <= 4 && seed >= 0 && seed <= 1 && typeof seed === 'number') {
              if (outsideLargeBlob(px, py, r, seed)) continue;
            } else {`],
    [close, close.replace('}\n', '}\n            }\n')],
    [regional, helper + regional],
  ];
}

test('paint source adapter is isolated and fail-closed', () => {
  // Remaining-paint owns this intermediate. Later production owners alter
  // the terminal bytes; verify their exact ordered composition rather than
  // falsely asserting that the intermediate is the final source.
  const world = adaptCombatWorldQueue20261027('src/world/paint.js', candidate);
  const cpu = adaptCombatGpuCpuPerfect('src/world/paint.js', world, replaceOnce);
  const regional = adaptPaintRenderRegions('src/world/paint.js', cpu, replaceOnce);
  const terminal = adaptWorldNative20261029('src/world/paint.js', regional);
  assert.notEqual(cpu, candidate, 'CPU owner is actually exercised');
  assert.notEqual(regional, cpu, 'regional rendering owner is actually exercised');
  assert.notEqual(terminal, regional, 'native mip and stretch-factor owner is actually exercised');
  const rawPaint=fs.readFileSync(path.join(SRC,'src/world/paint.js'),'utf8');
  const production=adaptBuildSource('src/world/paint.js',rawPaint);
  const current=adaptBuildSource('src/world/paint.js',rawPaint,{reviewedHotpaths20261107:false,auditFixes20261122:false,inkCorePerf:false,judgeStage:false});
  const withHotpaths=adaptReviewedHotpaths20261107('src/world/paint.js',current,replaceOnce);
  assert.notEqual(withHotpaths,current,'reviewed hotpaths owner is actually exercised');
  const withAuditFixes=adaptAuditFixes20261122('src/world/paint.js',withHotpaths,replaceOnce);
  assert.notEqual(withAuditFixes,withHotpaths,'reviewed audit-fixes owner is actually exercised');
  const withInkCorePerf=adaptInkCorePerf('src/world/paint.js',withAuditFixes,replaceOnce);
  assert.notEqual(withInkCorePerf,withAuditFixes,'ink-core-perf owner is actually exercised');
  const withJudgeStage=adaptJudgeStage('src/world/paint.js',withInkCorePerf,replaceOnce);
  assert.notEqual(withJudgeStage,withInkCorePerf,'judgement-scene owner is actually exercised');
  assert.equal(withJudgeStage,production,'only the reviewed hotpaths, audit-fixes, ink-core-perf and judgement-scene owners follow the native contact-plane owner');
  const final=replayFinalPaintOwners(terminal),owners=finalPaintOwners();
  assert.equal(owners.length,2,'both reviewed final paint owners are represented');
  assert.notEqual(final,terminal,'reviewed final owner is distinct from the unchanged older chain');
  const contact = replayNativeContact(final);
  const stretch = replayPooledGrowthStretch(contact);
  const legacyCurrent=replayInkSpatter(replayPaintRenderRecovery(stretch));
  const edits = largeBlobEdits(current);
  const replayBlob = (source, reverse = false) => {
    for (const [before, after] of edits) source = reverse
      ? replaceOnce(source, after, before, 'reverse large-blob contour')
      : replaceOnce(source, before, after, 'large-blob contour');
    return source;
  };
  const prepared = replayBlob(current, true);
  assert.equal(replayBlob(replayRound2Paint(legacyCurrent)), current, 'all contour edits match production');
  for (const [before, after] of edits) {
    assert.throws(() => replayBlob(prepared.replace(before, '')), /expected exactly one/);
    assert.throws(() => replayBlob(current + after, true), /expected exactly one/);
  }
  assert.equal(prepared,replayRound2Paint(legacyCurrent),'production composition includes earlier paint owners plus exact prepared-cell hoists and judge-count guard');
  assert.equal(replayRound2Paint(prepared,true),legacyCurrent,'prepared-cell change reverses without changing any other paint bytes');
  for(const [before,after] of round2PaintOwners){
    assert.throws(()=>replayRound2Paint(legacyCurrent.replace(before,'')),/expected exactly one/);
    assert.throws(()=>replayRound2Paint(prepared+after,true),/expected exactly one/);
  }
  for(const [before,after] of paintRenderRecoveryOwners) {
    assert.throws(()=>replayPaintRenderRecovery(stretch.replace(before,'')),/expected exactly one/);
    assert.throws(()=>replayPaintRenderRecovery(current.replace(after,before),true),/expected exactly one/);
    assert.throws(()=>replayPaintRenderRecovery(current+after,true),/expected exactly one/);
  }
  for(const [before,after] of inkSpatterOwners) {
    assert.throws(()=>replayInkSpatter(replayPaintRenderRecovery(stretch).replace(before,'')),/expected exactly one/);
    assert.throws(()=>replayInkSpatter(legacyCurrent+after,true),/expected exactly one/);
  }
  for(const [before,after] of pooledGrowthStretchOwners) {
    assert.throws(()=>replayPooledGrowthStretch(contact.replace(before,'')),/expected exactly one/);
    assert.throws(()=>replayPooledGrowthStretch(current+after,true),/expected exactly one/);
  }
  let restored=replayNativeContact(replayPooledGrowthStretch(replayPaintRenderRecovery(replayInkSpatter(replayRound2Paint(prepared,true),true),true),true),true);
  for(const {before,after,label} of [...owners].reverse())restored=replaceOnce(restored,after,before,'reverse '+label);
  assert.equal(restored,terminal,'current paint source reverses to the complete independently composed older chain');
  for(const {before,after,label} of owners){
    assert.throws(()=>replayFinalPaintOwners(terminal.replace(before,'')),/expected exactly one/,'missing final paint owner site is rejected');
    assert.throws(()=>replayFinalPaintOwners(terminal+before),/expected exactly one/,'duplicate final paint owner site is rejected');
    assert.throws(()=>replaceOnce(current.replace(after,''),after,before,'missing reverse '+label),/expected exactly one/,'missing current owner cannot be reversed');
    assert.throws(()=>replaceOnce(current+after,after,before,'duplicate reverse '+label),/expected exactly one/,'duplicate current owner cannot be reversed');
  }
  assert.throws(()=>replayFinalPaintOwners(terminal,Buffer.from(finalPaintOwnerBytes.toString().replace('paintShapeSeed','unreviewedPaintShapeSeed'))),/sealed final paint owner tuples/,'changed owner cannot acquire the frozen final paint identity');
  assert.throws(() => adaptPaintRenderRegions('src/world/paint.js', terminal, replaceOnce), /already composed/);
  assert.throws(() => adaptWorldNative20261029('src/world/paint.js', terminal), /anchor/);
  assert.equal(adaptRemainingPaint20261026('src/config.js', baseline.paint.source), baseline.paint.source);
  assert.throws(() => adaptRemainingPaint20261026('src/world/paint.js', candidate), /source anchor/);
  assert.doesNotThrow(() => new vm.SourceTextModule(candidate));
});

test('production paint composition identifies the first failing stage and preserves its exact anchor error', () => {
  const rawPaint = fs.readFileSync(path.join(SRC, 'src/world/paint.js'), 'utf8');
  const regionAnchor = `        const i0 = Math.max(0, Math.floor((lu - radius) / f.cu)), i1 = Math.min(f.nu - 1, Math.floor((lu + radius) / f.cu));
        const j0 = Math.max(0, Math.floor((lv - radius) / f.cv)), j1 = Math.min(f.nv - 1, Math.floor((lv + radius) / f.cv));
        for (let j = j0; j <= j1; j += 2) for (let i = i0; i <= i1; i += 2) {
          const du = (i + 0.5) * f.cu - lu, dv = (j + 0.5) * f.cv - lv;
          if (du * du + dv * dv > radius * radius) continue;
          const k = f.grid + j * f.nu + i;
          if (this.dead[k]) continue;
          const g = this.grid[k];`;
  assert.equal(rawPaint.split(regionAnchor).length, 2, 'raw region walk has exactly one tested anchor');
  for (const replacement of ['', regionAnchor + '\n' + regionAnchor]) {
    assert.throws(() => adaptBuildSource('src/world/paint.js', rawPaint.replace(regionAnchor, replacement)), error => {
      assert.match(error.message, /^Paint composition at adaptCombatGpuCpuPerfect:/);
      assert.match(error.cause?.message, /CPU-01.*expected exactly one connection/);
      return true;
    });
  }
});
