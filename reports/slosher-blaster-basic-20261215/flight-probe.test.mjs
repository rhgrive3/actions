// 計測用（回帰テストではない）。PROBE=slosh|blaster で切替。実行: node --experimental-vm-modules --test reports/slosher-blaster-basic-20261215/flight-probe.test.mjs
import test from 'node:test';
import { fixture } from '../../patches/splatoon3/tests/source-fixture.mjs';
const MODE = process.env.PROBE || 'slosh';
function boxBlock(f, cx, cy, cz, hx, hy, hz, id) {
  const V = f.THREE.Vector3;
  return { solid: true, grate: false, id, center: new V(cx, cy, cz), half: new V(hx, hy, hz),
    axes: [new V(1,0,0), new V(0,1,0), new V(0,0,1)], faces: [-1,-1,-1,-1,-1,-1] };
}
test('probe', async () => {
  const f = await fixture({ fullRuntime: true, productionComposition: true, realProjectiles: true });
  f.setRandom(() => 0.5);
  const sys = f.G.projectiles; f.G.camera = { position: new f.THREE.Vector3(0, 20, 0) }; f.G.scene = f.G.scene || new f.THREE.Scene(); f.G.boss = null; f.G.netm = null;
  function level(blocks) { blocks.forEach((b, i) => b.id = i); return { blocks, faces: [], groundHeight: () => 0,
    queryBlocks: (_a,_b,_c,_d,out) => { out.length = 0; blocks.forEach((_x,i)=>out.push(i)); return out; } }; }
  function shot(wid, deg, enemyAt, blocks) {
    sys.clear?.(); sys.list.length = 0; f.G.actors.length = 0;
    f.G.physics = new f.Physics(level([boxBlock(f, 0, -0.5, 0, 1000, 0.5, 1000)]));
    const a = f.make(wid); a.form = 'kid'; a.ink = 100; a.aimYaw = 0; a.aimPitch = deg * Math.PI / 180;
    a.pos.set(0,0,0); a.character.root.position.copy(a.pos);
    a.aimPoint.set(0, 1.05 + 70*Math.sin(a.aimPitch), 70*Math.cos(a.aimPitch));
    a.aimDir.set(0, Math.sin(a.aimPitch), Math.cos(a.aimPitch));
    let e = null;
    if (enemyAt) { e = f.make('shooter'); e.team = 1; e.hp = 100; e.invuln = 0; e.pos.set(0, enemyAt.y, enemyAt.z); e.character.root.position.copy(e.pos); }
    const before = sys.list.length; let wind = 0;
    a.intent.fire = true;
    for (let i = 0; i < 40 && sys.list.length === before; i++) { f.tick(a); wind++; }
    a.intent.fire = false;
    f.G.level = level([boxBlock(f, 0, -0.5, 0, 1000, 0.5, 1000), ...(blocks || [])]); f.G.physics = new f.Physics(f.G.level);
    let far = 0, apex = 0, fr = 0, tHit = null;
    while (sys.list.length && fr < 400) {
      for (const p of sys.list) { far = Math.max(far, p.pos.z); apex = Math.max(apex, p.pos.y); }
      sys.update(1/60); fr++;
      if (e && tHit == null && e.hp < 100) tHit = fr;
    }
    return { far, apex, fr, dmg: e ? 100 - e.hp : null, tHit, wind, w: a.weapon };
  }
  if (MODE === 'slosh') {
    const wid = process.env.WID || 'slosher';
    const degs = [0, 5, 10, 15, 20, 30, 40, 50];
    const r0 = shot(wid, 0); const w = r0.w;
    console.log('weapon', w.id, w.kind, 'range', w.range, 'windupF', r0.wind);
    for (const deg of degs) {
      const base = shot(wid, deg);
      const flat = [6, 10, 12, 14, 15, 16, 17].map(d => { const r = shot(wid, deg, { y: 0, z: d }); return `${d}:${r.dmg}${r.tHit ? '@' + r.tHit : ''}`; });
      const high = [[6,3],[10,3],[14,3],[10,5],[8,7]].map(([d,h]) => { const r = shot(wid, deg, { y: h, z: d }); return `${d}/h${h}:${r.dmg}${r.tHit ? '@' + r.tHit : ''}`; });
      // wall 2.5m tall, 0.5 thick, 3m in front of the enemy
      const cover = [9, 12, 14].map(d => { const r = shot(wid, deg, { y: 0, z: d }, [boxBlock(f, 0, 1.25, d - 3, 3, 1.25, 0.25)]); return `${d}:${r.dmg}${r.tHit ? '@' + r.tHit : ''}`; });
      console.log(JSON.stringify({ deg, far: +base.far.toFixed(2), apex: +base.apex.toFixed(2), flat: flat.join(' '), high: high.join(' '), wall25: cover.join(' ') }));
    }
  } else {
    for (const wid of (process.env.WIDS || 's3-blaster-long,s3-blaster-precision,blaster').split(',')) {
      for (const deg of [0, 5]) {
        const base = shot(wid, deg);
        const w = base.w;
        const row = [1.5, 3, 5, 7, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20].map(d => { const r = shot(wid, deg, { y: 0, z: d }); return `${d}:${r.dmg}${r.tHit ? '@' + r.tHit : ''}`; });
        const side = [8, 12, 15].map(d => { const r = shot(wid, deg, { y: 0, z: d }); return r; });
        console.log(JSON.stringify({ wid, deg, windupF: base.wind, far: +base.far.toFixed(2), life: base.fr, hits: row.join(' ') }));
      }
    }
  }
});
