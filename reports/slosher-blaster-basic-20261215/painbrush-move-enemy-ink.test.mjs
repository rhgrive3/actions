// 計測用（回帰テストではない）。床の色（乾き/敵インク）×操作（歩き/振り連打/筆走り）の速度とHP。WID/HZS で切替。
import test from 'node:test';
import { fixture } from '../../patches/splatoon3/tests/source-fixture.mjs';
test('painbrush movement on ink', async () => {
  const f = await fixture({ fullRuntime: true, productionComposition: true, realProjectiles: true });
  const V = f.THREE.Vector3, G = f.G; f.setRandom(() => 0.5);
  G.camera = { position: new V(0, 30, 0) }; G.scene = new f.THREE.Scene();
  const floor = { solid: true, grate: false, id: 0, center: new V(0, -0.5, 0), half: new V(1000, 0.5, 1000), axes: [new V(1,0,0), new V(0,1,0), new V(0,0,1)], faces: [-1,-1,-1,-1,-1,-1] };
  G.level = { blocks: [floor], faces: [], groundHeight: () => 0, queryBlocks: (_a,_b,_c,_d,o) => { o.length = 0; o.push(0); return o; } }; G.physics = new f.Physics(G.level);
  G.match = { playing: () => true, canRespawn: () => false };
  let floorTeam = 2;
  for (const wid of (process.env.WID || 's3-brush-heavy,s3-brush-mini,shooter').split(','))
  for (const surface of ['dry', 'enemy']) for (const action of ['walk', 'tapSwing', 'holdRoll']) {
    for (const hz of (process.env.HZS || '60').split(',').map(Number)) {
    G.actors.length = 0; G.projectiles.list.length = 0;
    const a = f.make(wid); a.form = 'kid'; a.kidT = 2; a.ink = 100; a.hp = 100; a.aimYaw = 0; a.yaw = 0; a.aimPitch = 0;
    a._surface = function () { this.groundTeam = surface === 'enemy' ? 2 : 0; };
    const dt = 1 / hz; let dist = 0, swings = 0, prev = false; const N = 3 * hz;
    for (let i = 0; i < N; i++) {
      a.intent.move.set(0, 0, 1);
      a.intent.fire = action === 'walk' ? false : action === 'holdRoll' ? true : (Math.floor(i * dt * 60) % 16) < 2;
      f.G.time += dt; a.update(dt); a.pos.z += a.vel.z * dt; dist += a.vel.z * dt;
      const p = !!a.weaponRunner.catalogState?.pending; if (p && !prev) swings++; prev = p;
    }
    console.log(JSON.stringify({ wid, surface, action, hz, mPerS: +(dist / 3).toFixed(2), hpAfter3s: +a.hp.toFixed(1), ink: +a.ink.toFixed(0), rolling: !!a.weaponRunner.rolling, swings }));
    }
  }
});
