import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, emitMainShot } from '../../splatoon3/tests/source-fixture.mjs';

// Kelpline cover added after the built-space pass (round boarding gate dais,
// crates on the raised departure terrace over the centre axis, under-deck
// pier and the filled ramp median).
// Same real Level/Physics/projectile/CameraRig checks as
// map3-architecture-gameplay, kept in a separate file so the two stages'
// additions stay independently auditable.
const extraExports = `
  export { MAP_LAYOUTS } from './inkwave-public/src/world/maps.js';
  export { map3ArtColliders, createMap3Art } from './inkwave-public/src/world/stages/map3-art.js';
`;
// Independently chosen approach points on the side a player arrives from.
// The round dais is tested on its own octagon face. The pier reaches the
// boarding deck underside, so it is inked but not crested.
const WALLS = [
  { tag: 'boarding_gate_dais', start: [6, 3.6, -41.9], face: [6, 4.2, -40.6173], normal: [0, 0, -1], base: 3.6, top: 4.8, crest: true },
  { tag: 'departure_crate', start: [-2.4, 6, -16.5], face: [-2.4, 6.6, -13.8], normal: [0, 0, -1], base: 6, top: 7.2, crest: true },
  { tag: 'service_kiosk_pier', start: [-16, 0, -21.5], face: [-14, 1.5, -21.5], normal: [-1, 0, 0], base: 0, top: 3, crest: false },
];
let cached;
const api = () => cached ||= fixture({ fullRuntime: true, realProjectiles: true, productionComposition: true, extraExports });
function inkWorld(f) {
  const { G } = f, layout = f.MAP_LAYOUTS.kelpline;
  G.level = new f.Level(layout, f.map3ArtColliders(layout)); G.physics = new f.Physics(G.level);
  G.actors = []; G.match.mode = 'turf';
  class CpuPaint extends f.PaintSystem {
    _initGPU() { this.quads = 0; this.dryMesh = { visible: false }; this._dryU = { uDry: { value: 0 } }; }
    _pushQuad() {} _drawQuads() {}
  }
  G.paint = new CpuPaint(null, G.level, { atlasSize: 2048, maxDensity: 4, cell: .25 });
  G.projectiles.clear();
}
const mirrored = (v, m) => [v[0] * m, v[1], v[2] * m];

test('Kelpline: the median ramp closes the water slot between the ferry ramps on both halves', async () => {
  const f = await api(), { G } = f; inkWorld(f);
  for (const m of [1, -1]) for (const z of [-23.5, -20, -16.5]) {
    const [x, , zz] = mirrored([27, 0, z], m), expected = 2.4 - (z + 24) / 8 * 1.2;
    assert.ok(Math.abs(G.level.groundHeight(x, zz, 5) - expected) < 1e-6, `median support at ${x},${zz}`);
  }
});

// The 2048 paint atlas (low quality and touch devices) was within ten texel
// rows of its next density step before these additions; production packing
// keeps its density (main.js: maxDensity 18 below a 4096 atlas).
test('Kelpline: added faces keep the production paint-atlas density on 2048 and 4096 atlases', async () => {
  const f = await api(), { G } = f; inkWorld(f);
  class Packer extends f.PaintSystem {
    _initGPU() { this.quads = 0; this.dryMesh = { visible: false }; this._dryU = { uDry: { value: 0 } }; }
  }
  for (const [size, density, minimum] of [[2048, 18, 9.2378], [4096, 30, 19.7722]]) {
    const ppm = new Packer(null, G.level, { atlasSize: size, maxDensity: density, cell: .25 }).ppm;
    assert.ok(ppm >= minimum - 1e-3, `${size} atlas density dropped to ${ppm}`);
  }
});

test('Kelpline: real admitted rounds ink every new cover face on both halves', async t => {
  const f = await api(), { G, THREE } = f;
  f.setRandom(() => .5);
  let impacts = 0;
  inkWorld(f);
  for (const s of WALLS) for (const m of [1, -1]) {
    const actor = f.make('shooter'); actor.team = 0;
    actor.pos.set(...mirrored(s.start, m)); actor.character.root.position.copy(actor.pos);
    const origin = actor.pos.clone().add(new THREE.Vector3(0, 1.05, .3));
    const target = new THREE.Vector3(s.face[0] * m, s.base + 1.05, s.face[2] * m);
    actor.aimDir.copy(target).sub(origin).normalize(); actor.aimPoint.copy(target);
    actor.aimYaw = Math.atan2(actor.aimDir.x, actor.aimDir.z); actor.aimPitch = Math.asin(actor.aimDir.y);
    const hit = G.physics.raycast(origin, actor.aimDir, 4, new f.Hit());
    assert.ok(hit.hit && G.level.faces[hit.face].paintable, `${s.tag}/${m}: paintable face`);
    assert.equal(G.level.blocks[hit.block].tag, `${m === 1 ? 'A' : 'B'}_${s.tag}`);
    assert.equal(G.paint.sampleWorld(hit.face, hit.point), 0);
    emitMainShot(f, actor);
    for (let i = 0; i < 60; i++) { G.time += 1 / 60; G.projectiles.update(1 / 60); G.paint.advanceSimulation(1 / 60); }
    assert.equal(G.paint.sampleWorld(hit.face, hit.point), 1, `${s.tag}/${m}: admitted round inks the new wall`);
    impacts++; G.projectiles.clear(); G.actors = [];
  }
  t.diagnostic(`${impacts} admitted-projectile impacts on new Kelpline cover.`);
});

test('Kelpline: inked deck-level cover is climbed and crested at 30/60/120 Hz', async t => {
  const f = await api(), { G, THREE } = f;
  let climbs = 0;
  inkWorld(f);
  for (const s of WALLS.filter(w => w.crest)) for (const m of [1, -1]) for (const hz of [30, 60, 120]) {
    const face = new THREE.Vector3(...mirrored(s.face, m)), normal = new THREE.Vector3(...mirrored(s.normal, m));
    const hit = G.physics.raycast(face.clone().add(normal), normal.clone().negate(), 2, new f.Hit());
    assert.equal(G.level.blocks[hit.block].tag, `${m === 1 ? 'A' : 'B'}_${s.tag}`);
    G.paint.splat(face, 3, 0, { face: hit.face, instant: true, seed: .5 });
    const actor = f.make('shooter'); delete actor._integrate;
    actor.pos.copy(face).addScaledVector(normal, .7); actor.pos.y = s.base;
    actor.intent.squid = true; actor.intent.move.copy(normal).negate();
    G.actors = [actor];
    let climbed = false, crested = false;
    for (let i = 0; i < hz * 6; i++) {
      G.time += 1 / hz; actor.update(1 / hz); climbed ||= actor.climbing;
      if (actor.grounded && actor.pos.y >= s.top - .15 && actor.pos.clone().sub(face).dot(normal) < -.1) { crested = true; break; }
    }
    assert.ok(climbed && crested, `${s.tag}/${m}/${hz}: climbed=${climbed} crested=${crested} at ${actor.pos.toArray()}`);
    climbs++; G.actors = [];
  }
  t.diagnostic(`${climbs} climbs crest the new Kelpline cover.`);
});

test('Kelpline: new cover and the under-deck pier keep CameraRig lens and near plane outside solids', async t => {
  const f = await api(), { G, THREE, CameraRig } = f;
  G.settings = { fov: 82, cameraShake: 0 }; G.mode = 'match';
  inkWorld(f);
  let scenarios = 0;
  for (const s of WALLS) for (const m of [1, -1]) for (const hz of [30, 60, 120]) for (const pitch of [-.8, 0, .9]) {
    const position = new THREE.Vector3(...mirrored(s.start, m));
    const actor = f.make('shooter'); delete actor._integrate;
    G.actors = [actor]; G.paint.sample = () => 1;
    actor.spawnAt(position, 0);
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, .15, 6500), rig = new CameraRig(camera);
    rig.follow(actor, true); rig.pitch = pitch;
    let jumped = false;
    for (let i = 0; i < hz * 3; i++) {
      actor.intent.jump = i === hz;
      G.time += 1 / hz; actor.update(1 / hz); actor.anim.form = actor.form;
      jumped ||= actor.pos.y > position.y + .1;
      rig.yaw = i / hz * Math.PI; rig.update(1 / hz);
      const points = [camera.position, ...[[0, 0], [-1, -1], [-1, 1], [1, -1], [1, 1]].map(([x, y]) => new THREE.Vector3(x, y, -1).unproject(camera))];
      for (const point of points) {
        const block = G.level.blocks.find(b => b.solid && !b.grate && G.level.pointInBlock(b, point, -.005));
        assert.equal(block, undefined, `${s.tag}/${m}/${hz}/${pitch}: camera enters ${block?.tag} at ${point.toArray()}`);
      }
    }
    assert.ok(jumped, 'tested through an actual jump');
    scenarios++; G.actors = [];
  }
  t.diagnostic(`${scenarios} mirrored Kelpline cover camera scenarios.`);
});


test('Kelpline: both Pier 03 stencils are on inkable outer island faces; neither other octagon pieces nor Tidewater get the serial', async t => {
  const f = await api(), { G, THREE } = f; inkWorld(f);
  const marked = G.level.faces.filter(q => q.mural === 12);
  assert.equal(marked.length, 2, 'no stencil on octagon interior partitions');
  for (const side of [1,-1]) {
    const ray = G.physics.raycast(new THREE.Vector3(side * 8, 3.5, 0), new THREE.Vector3(-side,0,0), 4, new f.Hit());
    assert.ok(ray.hit);
    const wall = G.level.faces[ray.face];
    assert.ok(marked.includes(wall) && wall.wall && wall.paintable && !wall.turf);
    assert.equal(G.level.blocks[ray.block].tag, 'central_island');
    assert.equal(G.paint.sampleWorld(ray.face,ray.point),0);
    G.paint.splat(ray.point.clone().addScaledVector(ray.normal,.02), .85, 0, { face: ray.face, seed:.32, instant:true });
    assert.equal(G.paint.sampleWorld(ray.face,ray.point),1, "wet ink registers on the stencil's wall, not a prop");
    const team = side === 1 ? 'A' : 'B';
    const terrace = G.level.faces.filter(q => G.level.blocks[q.block].tag === team + '_departure_terrace');
    assert.equal(terrace.filter(q => q.wall && q.paintable && q.mural === 3 && Math.abs(q.n.z) > .99).length,2);
    assert.ok(terrace.some(q => q.turf && q.paintable && q.mural === -6));
  }
  const elsewhere = f.MAP_LAYOUTS.tidewater;
  assert.ok(new f.Level(elsewhere, f.map3ArtColliders(elsewhere)).faces.every(q => q.mural !== 12));
  for (const quality of ['high','low']) {
    const art = f.createMap3Art(new THREE.Scene(), {layout: G.level.layout}, {quality});
    t.diagnostic(quality+': '+art.stats.draws+' material batches, '+art.stats.triangles+' art triangles');
    art.dispose();
  }
});
