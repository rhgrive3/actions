// 計測用（回帰テストではない）。押してから静止した敵に最初に当たるまでの時間を、Bot の弾道角で測る。
// WIDS=slosher,s3-slosher-diffusion,... node --experimental-vm-modules --test reports/bot-paint-kill-fix-20261215/slosher-arrival-probe.test.mjs
import test from 'node:test';
import { fixture } from '../../patches/splatoon3/tests/source-fixture.mjs';
import { computeSlosherCombatPitch, resolveSlosherArchetype } from '../../patches/splatoon3/runtime/bot-ai-slosher.mjs';
function boxBlock(f, cx, cy, cz, hx, hy, hz) {
  const V = f.THREE.Vector3;
  return { solid: true, grate: false, id: 0, center: new V(cx, cy, cz), half: new V(hx, hy, hz),
    axes: [new V(1,0,0), new V(0,1,0), new V(0,0,1)], faces: [-1,-1,-1,-1,-1,-1] };
}
test('arrival', async () => {
  const f = await fixture({ fullRuntime: true, productionComposition: true, realProjectiles: true });
  f.setRandom(() => 0.5);
  const sys = f.G.projectiles; f.G.camera = { position: new f.THREE.Vector3(0, 20, 0) }; f.G.scene = f.G.scene || new f.THREE.Scene(); f.G.boss = null; f.G.netm = null;
  const level = { blocks: [boxBlock(f, 0, -0.5, 0, 1000, 0.5, 1000)], faces: [], groundHeight: () => 0,
    queryBlocks: (_a,_b,_c,_d,out) => { out.length = 0; out.push(0); return out; } };
  f.G.level = level; f.G.physics = new f.Physics(level);
  function shot(wid, pitch, dist) {
    sys.clear?.(); sys.list.length = 0; f.G.actors.length = 0;
    const a = f.make(wid); a.form = 'kid'; a.ink = 100; a.aimYaw = 0; a.aimPitch = pitch;
    a.pos.set(0,0,0); a.character.root.position.copy(a.pos);
    a.aimPoint.set(0, 1.05 + 70*Math.sin(pitch), 70*Math.cos(pitch)); a.aimDir.set(0, Math.sin(pitch), Math.cos(pitch));
    const e = f.make('shooter'); e.team = 1; e.hp = 100; e.invuln = 0; e.pos.set(0, 0, dist); e.character.root.position.copy(e.pos);
    let fr = 0, tHit = null; a.intent.fire = true;
    while (fr < 150 && tHit == null) {
      if (fr === 1) a.intent.fire = false;
      f.tick(a); sys.update(1/60); fr++;
      if (e.hp < 100) tHit = fr;
    }
    return { tHit, dmg: 100 - e.hp, w: a.weapon };
  }
  for (const wid of (process.env.WIDS || 'slosher').split(',')) {
    const w0 = f.make(wid).weapon; const arch = resolveSlosherArchetype(w0);
    const row = [];
    for (const d of [4, 6, 8, 10, 12, 14, 16, 18]) {
      if (d > w0.range * arch.reachFrac + 0.5) continue;
      const ideal = Math.atan2(0.85 - 1.1, d);
      const p = computeSlosherCombatPitch(d, w0.range, ideal, ideal, arch, false);
      const r = shot(wid, p, d);
      const legacy = (w0.windup || 0.13) + d / ((w0.projSpeed || 15) * 0.88);
      row.push(`${d}m:p${p.toFixed(3)} hit@${r.tHit}F(${r.tHit ? (r.tHit/60).toFixed(2) : '-'}s) dmg${r.dmg} legacy${legacy.toFixed(2)}s`);
    }
    console.log('ARR', wid, arch.key, 'range', w0.range, 'windup', w0.windup, 'projSpeed', w0.projSpeed, '\n  ' + row.join('\n  '));
  }
});
