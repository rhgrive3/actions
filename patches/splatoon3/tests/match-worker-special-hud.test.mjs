import { packedKeys } from '../runtime/match-bridge.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { MessageChannel, receiveMessageOnPort } from 'node:worker_threads';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { fixture } from './source-fixture.mjs';

const repo = new URL('../../../', import.meta.url);
const read = rel => readFileSync(new URL(rel, repo), 'utf8');
const worker = read('patches/splatoon3/runtime/match-simulation.mjs');
const replyHandlers = worker.slice(worker.indexOf('function snapshotSpecial('))
  .replace('export function listen()', 'function listen()') + '\nlisten();';
const extras = `
  export { installAllSpecials } from './patches/splatoon3/runtime/all-specials.mjs';
  export { installTacticoolerGauge, startHeldSpecialGauge, startPendingSpecialGauge, startTacticoolerGauge } from './patches/splatoon3/runtime/tacticooler-gauge.mjs';
  export { installRespawnLifecycle } from './patches/splatoon3/runtime/respawn-lifecycle.mjs';
  export { startActiveSpecialGauge, activeSpecialGaugeState } from './patches/splatoon3/runtime/active-special-gauge.mjs';
  export { hudFrameSnapshot, mobileHudSnapshot, teamHudSnapshot } from './patches/local-quality/hud-snapshots.mjs';
  export { specialGaugeFraction, startStormCloudGauge } from './patches/splatoon3/runtime/storm-effects.mjs';
  export { Match } from './inkwave-public/src/game/match.js';
  export { installCustomMatch } from './patches/splatoon3/runtime/custom-match-install.mjs';
  export { readWorkerHudActor } from './patches/splatoon3/runtime/match-worker-hud.mjs';
  export { specialPresentationToken } from './patches/splatoon3/runtime/special-presentation-owner.mjs';
  export { fields, packActor, packFields, dirtyCells, trackShots, wallDropView, workerSpecialSnapshot, takeWorkerBombBirth } from './patches/splatoon3/runtime/match-bridge.mjs';
  export { snapshotWorkerWorldModels } from './patches/splatoon3/runtime/match-world-models.mjs';
  export { packWeaponShot, snapshotWeaponActor, snapshotWeaponCanopies, snapshotWeaponRunner, snapshotWeaponShot } from './patches/splatoon3/runtime/match-weapon-view.mjs';
  export { snapshotFlyingEffects } from './patches/splatoon3/runtime/match-flying-view.mjs';
  export { present } from './patches/splatoon3/runtime/match-view.mjs';
  export { rowStream } from './patches/splatoon3/runtime/match-rows.mjs';
`;
const dt = 1 / 60;
async function world() {
  // Compose the real Actor/weapon pipeline and the same special/respawn
  // installers. Do not boot the unrelated Boss runtime, audio, or renderer.
  const f = await fixture({ extraExports: extras, realProjectiles: true,
    productionComposition: true, adaptRuntime: adaptBuildSource });
  const { G, THREE } = f;
  f.installRespawnLifecycle(f, f.profile);
  f.installTacticoolerGauge(f);
  f.installAllSpecials(f);
  G.scene = new THREE.Scene();
  G.camera = new THREE.PerspectiveCamera();
  G.level.spawnPads = [new THREE.Vector3(), new THREE.Vector3(0, 0, 20)];
  G.physics.groundProbe = (_x, _y, _z, _u, _d, _r, h) => { h.hit = false; return h; };
  G.physics.segment = (from, to, h) => {
    h.hit = from.y >= 0 && to.y < 0;
    if (h.hit) { h.point.copy(from).lerp(to, from.y / (from.y - to.y)); h.normal.set(0, 1, 0); }
    return h;
  };
  const m = G.match = { mode: 'turf', state: 'playing', time: 180, playing: () => true,
    canRespawn: () => true, teamSummary: team => f.teamHudSnapshot(m, ['orange', 'blue'], team, G.paint) };
  const a = f.make(), enemy = f.make();
  enemy.team = 1; enemy.pos.z = 100;
  a.isLocal = true; a.nid = 7; a.slot = 0;
  a.aimDir.set(0, 0, 1); a.aimPoint.set(0, 1, 15); a._resolve = () => {};
  for (const { character } of G.actors) {
    character.root = new THREE.Object3D();
    character.visible = true;
    character.setVisible = function (visible) { this.visible = this.root.visible = visible; };
    character.update = () => {}; // This fixture exercises desktop/touch HUD, not posing.
  }
  G.game = { match: m, settings: {}, minimap: {} };
  m.local = a; m.actors = G.actors;
  G.input = {}; G.rig = { yaw: 0, pitch: 0 };
  Object.assign(G.paint, { _workerDirty: new Set(), grid: new Uint8Array(1), counts: [0, 0],
    version: 0, clock: 1, useFixedPaintClock() {} });
  G.projectiles._draw = () => {};
  G.projectiles._syncChargingSights = () => {};
  a.weapon = { ...a.weapon, special: 'waveBreaker', sub: 'bomb' };
  a.special = a.specialCost();
  const hud = () => {
    const screen = f.hudFrameSnapshot(G.game, m, a, a.weapon, 0, [], [], null, false, f.PLAYER, f.SUB);
    const touch = f.mobileHudSnapshot(G.game, a, a.weapon, f.PLAYER, 70);
    return { screen, touch, teamReady: screen.teams[0].players[0].specialReady };
  };
  return { f, G, m, a, hud };
}
function wire({ f, G }, t) {
  const { port1, port2 } = new MessageChannel();
  t.after(() => { port1.close(); port2.close(); });
  const receive = () => receiveMessageOnPort(port2)?.message;
  const self = { postMessage: (...args) => port1.postMessage(...args) };
  const { fields, packActor, packFields, dirtyCells, trackShots, wallDropView, specialGaugeFraction,
    readWorkerHudActor, installCustomMatch, specialPresentationToken, workerSpecialSnapshot } = f;
  const context = { G, events: [], wakes: new Map(), deadline: null, verify: false,
    step() {}, beginAtlas() {}, finishAtlas: () => new Float64Array(), resetAtlas() {}, self,
    fields, packActor, packFields, dirtyCells, shotId: trackShots(G.projectiles), wallDropView, specialGaugeFraction,
    readWorkerHudActor, installCustomMatch, initialRules: new WeakMap(),
    takeWorkerBombBirth: f.takeWorkerBombBirth, bombBirths: new WeakMap(),
    snapshotFlyingEffects: f.snapshotFlyingEffects, snapshotWorkerWorldModels: f.snapshotWorkerWorldModels, snapshotWeaponActor: f.snapshotWeaponActor, snapshotWeaponCanopies: f.snapshotWeaponCanopies, snapshotWeaponRunner: f.snapshotWeaponRunner, packWeaponShot: f.packWeaponShot, snapshotWeaponShot: f.snapshotWeaponShot,
    Match: f.Match, Projectiles: f.Projectiles, specialPresentationToken, workerSpecialSnapshot };
  runInNewContext(replyHandlers, context);
  assert.equal(receive()?.type, 'boot');
  let id = 0;
  return async rows => {
    context.frame.rows = rows;
    await self.onmessage({ data: { type: 'step', id: ++id, count: 1 } });
    const packet = receive();
    assert.equal(packet?.type, 'frame', packet?.message);
    return packet;
  };
}

// Methods emitted by the default production composition. Stub only DOM
// elements, icon markup and haptics; exercise segment numbers/classes and READY.
function renderedControls() {
  const method = (rel, start) => {
    const source = adaptBuildSource(rel, read('inkwave-public/' + rel));
    const from = source.indexOf(start);
    const end = source.indexOf('\n  }\n', from);
    assert(from >= 0 && end > from);
    return source.slice(from, end + 4);
  };
  const clamp = n => Math.min(1, Math.max(0, n));
  const globals = { clamp, WEAPON_ICONS: {}, SUB_ICONS: {}, specialIcon: () => '' };
  const Control = runInNewContext(`(class {
    ${method('src/ui/hud.js', '  _updSpecial(')}
    ${method('src/core/mobile.js', '  setHud(')}
  })`, globals);
  const node = () => {
    const n = { classes: new Set(), style: { setProperty() {} }, setAttribute() {}, animate() {}, querySelector: () => ({}) };
    n.classList = { toggle: (k, on) => on ? n.classes.add(k) : n.classes.delete(k) };
    return n;
  };
  const desktop = new Control(), touch = new Control();
  Object.assign(desktop, { _L: {}, sp: node(), spSegments: Array.from({ length: 23 }, node), _restart() {} });
  const touchSegments = Array.from({ length: 23 }, node);
  touch.els = { special: node(), fire: node(), sub: node() };
  touch.els.special.querySelectorAll = () => touchSegments;
  touch.visible = true; touch.owner = { lastDevice: 'touch' };
  touch._buzz = touch._syncBrushFireVisibility = () => {};
  const observe = (g, n) => [n.filter(s => s.classes.has('is-filled')).length, g.classes.has('is-ready'), g.classes.has('is-active')];
  return ({ screen, touch: mobile }) => {
    desktop._updSpecial(screen, dt);
    touch.setHud(mobile);
    return [observe(desktop.sp, desktop.spSegments), observe(touch.els.special, touchSegments)];
  };
}

test('Wave Breaker spent HUD is identical on desktop and touch across a Worker reply, respawn and refill', async t => {
  const owner = await world(), page = await world(), send = wire(owner, t);
  const show = renderedControls(), authoritativeShow = renderedControls();
  const sample = async (fraction, active, ready, checkedTeam = ready) => {
    const packet = await send();
    page.f.present(page.G, page.m, packet, false);
    const ordinary = owner.hud(), replica = page.hud();
    assert.equal(replica.screen.specialReady, ready);
    assert.equal(replica.screen.special, fraction);
    assert.equal(replica.screen.specialActive, active);
    assert.equal(replica.teamReady, checkedTeam);
    assert.equal(replica.touch.special, fraction);
    assert.equal(replica.touch.ready, ready);
    assert.equal(replica.touch.activeSp, active);
    const expect = [Math.floor(fraction * 23), ready, active];
    assert.deepEqual(show(replica), [expect, expect]);
    assert.deepEqual(authoritativeShow(ordinary), [expect, expect]);
    assert.equal(page.a._s3AllSpecialState ?? null, null, 'the HUD does not synthesize a gameplay owner');
    if (page.a.specialActive) assert.equal(page.a.specialActive.id, owner.a.specialActive?.id,
      'the separate #2356 pose token survives the HUD-only reply');
    return packet;
  };
  await sample(1, false, true);
  const { a, f, G } = owner;
  a._startSpecial();
  assert.equal(a.specialActive.id, 'waveBreaker');
  await sample(1, true, false);
  a.intent.sub = true; a._updateSpecial(dt);
  a.intent.sub = false; a._updateSpecial(dt);
  for (let i = 0; i < 30 && a.specialActive; i++) {
    G.time += dt;
    if (a.specialActive) a._updateSpecial(dt);
    G.projectiles.update(dt);
  }
  const gauge = a.s3SpecialGaugeLocks.get('waveBreaker');
  assert(gauge);
  G.time = gauge.startedAt + gauge.displayDuration / 2;
  assert.equal(a.special, 0);
  await sample(.5, true, false);
  a.splat(null, 'water'); assert(!a.alive);
  await sample(.5, true, false);
  const previousLife = a.netLife ?? 0;
  a.respawn();
  assert(a.alive && a.netLife > previousLife && a.s3.squidSpawn.phase === 'aim');
  a.addTurf(5); assert.equal(a.special, 0, 'gameplay lock survives while the original clock runs');
  await sample(.5, true, false);
  G.time = gauge.until;
  await sample(0, false, false);
  a.addTurf(10_000);
  const end = await sample(1, false, true);
  const points = end.actors[0].body;
  assert.equal(points.values[packedKeys(points.keys).indexOf('special')], a.specialCost(), 'reply unchanged authoritative points');
  assert.equal(page.a.special, a.specialCost(), 'packed authoritative points applied to the screen actor');
});

test('Worker HUD-only observation does not prune active-gameplay ownership; old/invalid replies do not retain the HUD override', async t => {
  const owner = await world(), page = await world(), send = wire(owner, t);
  const { G, a, f } = owner;
  const state = { id: 'inkjet', t: 1, duration: 2 };
  a.specialActive = { id: 'inkjet' };
  a._s3AllSpecialState = state;
  f.startActiveSpecialGauge(a, state, G);
  a._s3AllSpecialState = null; // force a stale observation without allowing gameplay to prune it
  const packet = await send(); // no Actor.specialReady or ordinary HUD read before packing
  a._s3AllSpecialState = state;
  assert.equal(f.activeSpecialGaugeState(a)?.state, state);
  page.f.present(page.G, page.m, packet, false);
  assert.equal(page.hud().screen.specialActive, true); // actual active action, raw fallback fraction
  const current = await send();
  page.f.present(page.G, page.m, current, false);
  assert.equal(page.hud().screen.special, .5);
  const { localSpecialHud, ...legacy } = current;
  legacy.actors = legacy.actors.map(({ hud, special, ...row }) => row);
  page.f.present(page.G, page.m, { ...legacy, localSpecialHud: 4 }, false);
  assert.equal(page.hud().screen.specialActive, false);
  page.f.present(page.G, page.m, legacy, false);
  assert.equal(page.hud().screen.specialActive, false);
  assert.equal(page.a.specialFrac(), .5);
});

for (const id of ['storm','tacticooler']) test(id + ' preserves READY → holding → pending landing → deployed → expiry', async t => {
  const owner = await world(), page = await world(), send = wire(owner,t);
  const { a, f, G } = owner;
  const sample = async (fraction, active, ready) => {
    page.f.present(page.G, page.m, await send(), false);
    for (const row of [owner.hud(), page.hud()]) {
      assert.equal(row.touch.special,fraction);
      assert.equal(row.touch.ready,ready);
      assert.equal(row.screen.specialActive,active);
    }
  };
  a.weapon = { ...a.weapon, special:id };
  a.special = a.specialCost();
  await sample(1,false,true);
  a.specialActive = {id,phase:'hold'};
  f.startHeldSpecialGauge(a,G,id);
  await sample(1,true,false);
  const thrown = {owner:a};
  f.startPendingSpecialGauge(a,G,id,thrown,[thrown]);
  a.specialActive = null;
  await sample(1,true,false); // neither the page nor the owner was rearmed in flight
  if (id==='storm') f.startStormCloudGauge(a,{dur:8},G);
  else f.startTacticoolerGauge({owner:a,expires:G.time+10},G);
  await sample(1,true,false);
  if (id==='storm') a.stormGaugeLock=4;
  else G.time+=5;
  await sample(.5,true,false);
  if (id==='storm') a.stormGaugeLock=0;
  else G.time+=5;
  await sample(0,false,false);
});


test('real packed writer and reader retain a held epoch and first/previous projectile ages', async t => {
  const owner = await world(), page = await world(), send = wire(owner,t);
  const { a, G } = owner, V = owner.f.THREE.Vector3;
  const applied = [];
  page.G.projectiles.projectileVisuals = { recordPhysicsPoint: (p,previous) => applied.push([p.age,previous]), release() {} };
  a.weapon = { ...a.weapon, kind:'splatling', catalogRecord:null };
  a.weaponRunner.streaming = true;
  a.weaponRunner.s3Spin = {};
  a.specialActive = {id:'storm', phase:'hold', t:0};
  const shot = { type:'shot', wid:'shooter', owner:a, age:0, pos:new V(1,2,3), prev:new V(1,2,3), vel:new V(0,0,5),
    s3FireSeed:123, _iwVisualEpoch:799 };
  G.projectiles.list.push(shot);
  let due=await send(), i=owner.m.actors.indexOf(a);
  assert.ok(packedKeys(due.actors[i].body.keys).includes('alive'));
  assert.ok(!packedKeys(due.actors[i].body.keys).includes('specialActive'));
  assert.ok(!packedKeys(due.shots[0].body.keys).includes('_iwVisualEpoch'));
  assert.ok(!packedKeys(due.shots[0].body.keys).includes('s3FireSeed'));
  assert.equal(due.actors[i].runner._workerSplatlingTerminalFrame,true);
  page.f.present(page.G,page.m,due,false);
  const token = page.a.specialActive, view = page.G.projectiles.list[0], point = view.pos;
  assert.equal(token?.id,'storm');
  assert.deepEqual(applied,[[0,0]]);
  view._iwVisualEpoch=902;
  shot.age=.125;
  shot.pos.x=4;
  a.weaponRunner.streaming=false;
  due=await send();
  const body=due.actors[i].body;
  // A generic null must not replace an active typed view of the same epoch.
  due.actors[i].body={keys:[...packedKeys(body.keys),'specialActive'],values:[...body.values,null]};
  page.f.present(page.G,page.m,due,false);
  assert.equal(page.a.specialActive,token);
  assert.ok(!Object.hasOwn(page.a.weaponRunner,'_workerSplatlingTerminalFrame'));
  assert.equal(page.G.projectiles.list[0],view);
  assert.equal(view.pos,point);
  assert.equal(point.x,4);
  assert.equal(view._iwVisualEpoch,902);
  assert.deepEqual(applied,[[0,0],[.125,0]]);
  a.specialActive=null;
  shot.age=.25;
  page.f.present(page.G,page.m,await send(),false);
  assert.equal(page.a.specialActive,null);
  assert.deepEqual(applied,[[0,0],[.125,0],[.25,.125]]);
});

test('a page fed from the reply buffer holds the same actors and shots as one fed with plain rows', async t => {
  const owner = await world(), plain = await world(), flat = await world(), send = wire(owner,t);
  const { a, G, m } = owner, V = owner.f.THREE.Vector3, rows = owner.f.rowStream();
  const data = (x, seen = new Map()) => {
    if (x === null || typeof x !== 'object') return typeof x === 'function' ? undefined : x;
    if (x.isVector3) return ['vector', x.x, x.y, x.z];
    if (seen.has(x)) return 'seen ' + seen.get(x);
    seen.set(x, seen.size);
    if (Array.isArray(x)) return Array.from(x, v => data(v, seen));
    return Array.from(Object.entries(x)).filter(([k]) => k !== 'owner' && k !== 'character').map(([k, v]) => [k, data(v, seen)]);
  };
  for (let i = 0; i < 40; i++) {
    a.hp = 100 - i / 3; a.pos.set(i, -0, 1 / (i + 1)); a.weaponRunner.charge = i / 40; a.s3.conditionalKey = 'k' + i % 3;
    a.anim.firing = i % 2 === 0; a.anim.localMove.x = i / 7; a.intent.fire = i % 3 === 0; a.stats.turf += i / 9;
    G.actors[1].alive = i % 5 !== 0;
    if (i % 4 === 0) G.projectiles.list.push({ type:'shot', wid:'shooter', owner:a, age:0, seed:i / 11, prev:new V(1,2,3), pos:new V(i,2,3), vel:new V(0,-0,5) });
    if (i % 9 === 8) G.projectiles.list.shift();
    for (const shot of G.projectiles.list) shot.age += 1 / 60;
    rows.use(false);
    const old = await send();
    rows.use(true);
    const next = await send(rows);
    assert.equal(old.rows, undefined);
    assert.equal(typeof next.actors[0].body, 'number');
    plain.f.present(plain.G, plain.m, old, false);
    flat.f.present(flat.G, flat.m, next, false);
    assert.deepEqual(data(flat.m.actors), data(plain.m.actors));
    assert.deepEqual(data(flat.G.projectiles.list), data(plain.G.projectiles.list));
    assert.equal(flat.m.actors[0].hp, a.hp);
  }
  assert.ok(flat.G.projectiles.list.length > 4 && m.actors.length === 2);
});
