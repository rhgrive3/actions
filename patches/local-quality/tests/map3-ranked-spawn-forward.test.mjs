import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from '../../splatoon3/tests/source-fixture.mjs';

const modes = ['zones', 'tower', 'rainmaker', 'clams'];
const breach = {
  tidewater: { forbidden: ['A_spawn_front_screen', 'B_spawn_front_screen'], runway: 20 },
  kelpline: { forbidden: ['A_spawn_screen', 'B_spawn_screen'], runway: 20 },
};
let cached;
const api = () => cached ||= fixture({
  fullRuntime: true, productionComposition: true,
  extraExports: `
    export { installRanked } from './patches/splatoon3/runtime/ranked/install.mjs';
    export { TURF_INTRO_FRAMES } from './patches/splatoon3/runtime/turf-intro-camera.mjs';
    export { Match } from './inkwave-public/src/game/match.js';
    export { MAP_LAYOUTS } from './inkwave-public/src/world/maps.js';
    export { map3ArtColliders } from './inkwave-public/src/world/stages/map3-art.js';
  `,
}).then(f => { f.context.structuredClone = structuredClone; f.installRanked(f.installedRuntime); return f; });

for (const [id, { forbidden, runway }] of Object.entries(breach)) {
  test(`${id}: composed ranked Match lets every starting slot walk straight down its opening route`, async t => {
    const { G, Level, Physics, Match, MAP_LAYOUTS, map3ArtColliders, make, TURF_INTRO_FRAMES, on } = await api();
    const layout = MAP_LAYOUTS[id];
    G.level = new Level(layout, map3ArtColliders(layout));
    G.physics = new Physics(G.level);
    G.scene = { add() {}, remove() {} };
    assert.ok(!G.level.blocks.some(b => forbidden.includes(b.tag)), 'old spawn screens are gone from collision');
    assert.ok(!layout.map3Obstacles.some(b => forbidden.includes(b.id)), 'old spawn screens are gone from visual dressing');
    const CharacterClass = make().character.constructor;
    let traversals = 0;
    for (const mode of modes) for (const hz of [30, 60, 120]) {
      const m = G.match = new Match({ mode, CharacterClass, weapon: 'shooter', difficulty: 'normal', input: {}, rig: {} });
      m.setup();
      try {
        assert.equal(m.mode, mode);
        assert.equal(m.ranked?.mode, mode, 'real ranked rules installed');
        assert.equal(m.actors.length, 8);
        for (const a of m.actors) {
          // Retain real facing and body resolution; skip only rendering and
          // AI steering so we can give every slot the same fixed route input.
          delete a._integrate;
          a._finishFrame = dt => a._face(dt, a.form === 'squid', Math.hypot(a.vel.x, a.vel.z));
          if (a.bot) a.bot.update = () => {};
        }

        // The shipped Match starts ranked actors on raised pods. Enter via
        // start/update rather than injecting 'playing' and walking in flight;
        // the lateral flight arc is not a correction to the ground route.
        const launch = [], land = [];
        const offLaunch = on('squidspawn:launch', ({ actor, initial }) => {
          if (initial) launch.push(actor);
        });
        const offLand = on('squidspawn:land', ({ actor }) => land.push(actor));
        const dt = 1 / hz, step = () => { G.time += dt; m.update(dt); };
        const go = Math.ceil(TURF_INTRO_FRAMES.go * hz / 60);
        const when = `${id}/${mode}/${hz}Hz`;
        try {
          m.start();
          assert.equal(m.state, 'intro', when);
          for (let frame = 1; frame < go; frame++) step();
          assert.equal(m.state, 'intro', when);
          assert.equal(launch.length, 0, `${when}: no launch before GO`);
          assert.ok(m.actors.every(a => a.s3?.squidSpawn?.phase === 'aim'), when);
          step();
          assert.equal(m.state, 'playing', when);
          assert.ok(m.actors.every(a => launch.includes(a) && a.s3?.squidSpawn?.phase === 'flight'),
            `${when}: every slot launches at GO`);
          assert.equal(land.length, 0, `${when}: no slot teleports through its flight`);
          for (let i = 0; i < 2 * hz && land.length < m.actors.length; i++) step();
          assert.equal(launch.length, m.actors.length, `${when}: exactly one launch per slot`);
          assert.equal(land.length, m.actors.length, `${when}: exactly one landing per slot`);
          assert.ok(m.actors.every(a => land.includes(a)), `${when}: every slot lands`);
        } finally { offLaunch(); offLand(); }

        for (const a of m.actors) {
          assert.ok(a.alive && a.grounded && a.ground.hit && !a.s3?.squidSpawn,
            `${when} team${a.team} slot${a.slot}: not grounded after opening at ${a.pos.toArray()}`);
          G.actors = [a];
          G.paint.sample = () => a.team + 1;
          const side = a.team === 0 ? 1 : -1, x0 = a.pos.x;
          const pad = G.level.spawnPads[a.team];
          const dz = () => side * (a.pos.z - pad.z);
          for (let i = 0; i < hz * 7 && dz() < runway; i++) {
            a.intent.move.set(0, 0, side);
            G.time += 1 / hz;
            a.update(1 / hz);
            assert.ok(a.alive && a.pos.y >= 0 && Math.abs(a.pos.x - x0) < .12,
              `${mode}/${hz}Hz team${a.team} slot${a.slot}: unnatural correction/void at ${a.pos.toArray()}`);
          }
          assert.ok(dz() >= runway && a.grounded && a.ground.hit,
            `${mode}/${hz}Hz team${a.team} slot${a.slot}: stopped at ${a.pos.toArray()}`);
          traversals++;
        }
      } finally { m.dispose(); }
    }
    t.diagnostic(`${traversals} actual Actor GO/landing-to-route traversals (${runway} WU forward from pad)`);
  });
}
