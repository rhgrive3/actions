// 計測用（回帰テストではない）。射撃押しっぱなし＋前進で連射間隔・射撃中速度・インク残量を測る。
import test from 'node:test';
import { fixture } from '../../patches/splatoon3/tests/source-fixture.mjs';
test('cadence', async () => {
  const f = await fixture({ fullRuntime: true, productionComposition: true, realProjectiles: true });
  f.setRandom(() => 0.5); f.G.camera = { position: new f.THREE.Vector3(0, 20, 0) }; f.G.scene = new f.THREE.Scene();
  for (const wid of ['slosher', 's3-blaster-long', 's3-blaster-precision', 'shooter']) {
    f.G.actors.length = 0; f.G.projectiles.list.length = 0;
    const a = f.make(wid); a.form = 'kid'; a.ink = 100; a.kidT = 1; a.aimYaw = 0; a.yaw = 0; a.aimPitch = 0;
    a.aimPoint.set(0, 1.05, 50); a.aimDir.set(0, 0, 1);
    const shotsAt = []; let last = 0, spd = [], idle = [];
    for (let t = 1; t <= 600; t++) {
      a.intent.fire = t <= 480; a.intent.move.set(0, 0, 1);
      f.G.time += 1/60; a.update(1/60);
      const n = f.G.projectiles.list.filter(p => p.owner === a && !p._seen).length;
      for (const p of f.G.projectiles.list) if (p.owner === a && !p._seen) p._seen = true;
      if (n && t - last > 3) { shotsAt.push(t); last = t; }
      const v = Math.hypot(a.vel.x, a.vel.z);
      if (t > 60 && t <= 480) spd.push(v); if (t > 560) idle.push(v);
      if (t % 60 === 0) f.G.projectiles.list.length = 0;
    }
    const gaps = shotsAt.slice(1).map((s, i) => s - shotsAt[i]);
    const avg = x => (x.reduce((s, y) => s + y, 0) / x.length).toFixed(2);
    console.log(JSON.stringify({ wid, first: shotsAt[0], shots: shotsAt.length, gaps: [...new Set(gaps)].join('/'), inkLeft: +a.ink.toFixed(1), fireMoveAvg: avg(spd), fireMoveMin: Math.min(...spd).toFixed(2), fireMoveMax: Math.max(...spd).toFixed(2), walkAfter: avg(idle) }));
  }
});
