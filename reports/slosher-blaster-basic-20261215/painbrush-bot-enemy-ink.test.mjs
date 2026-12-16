// 計測用（回帰テストではない）。実 BotBrain（経路だけ直線に差し替え）で、敵インクの平地を静止した不死身の相手へ近づく。WID/DISTS/HZ/TRACE/FLOOR(enemy|own|dry) で切替。
import test from 'node:test';
import { fixture } from '../../patches/splatoon3/tests/source-fixture.mjs';
const WID = (process.env.WID || 's3-brush-heavy').split(',');
const DISTS = (process.env.DISTS || '8,10,12,14').split(',').map(Number);
const HZ = Number(process.env.HZ || 60);
const SECS = Number(process.env.SECS || 6);
const SEED = Number(process.env.SEED || 1);
test('brush on enemy ink', async () => {
  const f = await fixture({ fullRuntime: true, productionComposition: true, realProjectiles: true,
    extraExports: "export { BotBrain } from './inkwave-public/src/game/bots.js';" });
  const V = f.THREE.Vector3, G = f.G;
  let s = SEED; f.setRandom(() => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; });
  G.camera = { position: new V(0, 30, 0) }; G.scene = new f.THREE.Scene(); G.boss = null; G.netm = null;
  const floor = { solid: true, grate: false, id: 0, center: new V(0, -0.5, 0), half: new V(1000, 0.5, 1000),
    axes: [new V(1,0,0), new V(0,1,0), new V(0,0,1)], faces: [-1,-1,-1,-1,-1,-1] };
  const level = { blocks: [floor], faces: [], groundHeight: () => 0, spawnPads: [new V(0,0,-40), new V(0,0,40)],
    queryBlocks: (_a,_b,_c,_d,out) => { out.length = 0; out.push(0); return out; } };
  G.level = level; G.physics = new f.Physics(level);
  G.match = { playing: () => true, canRespawn: () => false, timeLeft: 120, mode: 'turf' };
  // paint grid (0.5 m cells): value = team+1
  const C = 0.5, grid = new Map(); const key = (x, z) => Math.floor(x / C) + ',' + Math.floor(z / C);
  const teamAt = (x, z) => grid.get(key(x, z)) || 0;
  let enemyBand = null;
  G.paint = {
    sample: () => 0, sampleWorld: () => 0, coverage: () => [0.3, 0.5], flush() {}, speck() {}, ripple() {}, setView() {},
    splat(c, r, team) { const t = (typeof team === 'number' ? team : 0) + 1; for (let x = c.x - r; x <= c.x + r; x += C) for (let z = c.z - r; z <= c.z + r; z += C) if ((x - c.x) ** 2 + (z - c.z) ** 2 <= r * r) grid.set(key(x, z), t); return 1; },
    regionStats(x, y, z, radius, team, out = { own: 0, enemy: 0, empty: 0, n: 0 }) { out.own = out.enemy = out.empty = out.n = 0;
      for (let px = x - radius; px <= x + radius; px += 1) for (let pz = z - radius; pz <= z + radius; pz += 1) { const t = teamAt(px, pz); out.n++; if (!t) out.empty++; else if (t - 1 === team) out.own++; else out.enemy++; }
      return out; },
  };
  for (const wid of WID) for (const D of DISTS) {
    grid.clear(); G.actors.length = 0; G.projectiles.list.length = 0; G.time = 0;
    // enemy ink everywhere in a 30 m square around the line, team 1 ink = value 2
    for (let x = -15; x <= 15; x += C) for (let z = -10; z <= D + 10; z += C) { const fl = process.env.FLOOR || 'enemy'; if (fl !== 'dry') grid.set(key(x, z), fl === 'own' ? 1 : 2); }
    const a = f.make(wid); a.alive = a.isBot = true; a.kidT = 2; a.form = 'kid'; a.ink = 100; a.hp = 100; a.team = 0;
    a.pos.set(0, 0, 0); a.yaw = 0; a.aimYaw = 0;
    const e = f.make('shooter'); e.team = 1; e.alive = true; e.hp = 100; e.pos.set(0, 0, D); e.yaw = Math.PI; e.kidT = 2;
    const surf = function () { const t = this.grounded ? teamAt(this.pos.x, this.pos.z) : 0; this.groundTeam = t === 0 ? 0 : (t - 1 === this.team ? 1 : 2); };
    a._surface = surf; a._probeGround = surf; e._surface = function () { this.groundTeam = 1; };
    const b = a.bot = new f.BotBrain(a, 'normal');
    G.nav = { nodes: [], valid: 1, cells: 1, nearest: () => 0, edgeType: () => 'walk' };
    b._pathTo = function (pos) { G.nav.nodes[0] = { x: pos.x, y: pos.y, z: pos.z }; this.path = [0]; this.pi = 0; this.repath = 0.5; return true; };
    b._pickPaintGoal = function () { this._pathTo(e.pos); this.goalTimer = 1; };
    const dt = 1 / HZ, log = []; let swings = 0, prevPending = false, enemyT = 0, rollT = 0, squidT = 0, firstSwingT = null, hitT = null, path = 0;
    const swingLog = []; let closest = D, dealt = 0, minHp = 100, inkDmg = 0;
    for (let i = 0; i < SECS * HZ; i++) {
      const tt = (i + 1) * dt;
      a._surface();
      e.groundTeam = 1; a.grounded = true; a.ground.hit = true;
      G.time += dt;
      try { b.update(dt); } catch (err) { console.log('bot error', err.message, err.stack.split('\n').slice(1,4).join(' | ')); return; }
      a.update(dt); e.update(dt);
      G.projectiles.update(dt);
      const px = a.pos.x, pz = a.pos.z;
      a.pos.x += a.vel.x * dt; a.pos.z += a.vel.z * dt; path += Math.hypot(a.pos.x - px, a.pos.z - pz);
      const wr = a.weaponRunner, pending = !!wr.catalogState?.pending;
      if (pending && !prevPending) { swings++; if (firstSwingT == null) firstSwingT = tt; swingLog.push([Math.hypot(e.pos.x - a.pos.x, e.pos.z - a.pos.z), dealt]); }
      prevPending = pending;
      if (a.onEnemy) enemyT += dt; if (wr.rolling) rollT += dt; if (a.form === 'squid') squidT += dt;
      if (e.hp < 100) { dealt += 100 - e.hp; if (hitT == null) hitT = tt; e.hp = 100; e.alive = true; }
      minHp = Math.min(minHp, a.hp); const d = Math.hypot(e.pos.x - a.pos.x, e.pos.z - a.pos.z); closest = Math.min(closest, d);
      const step = Math.round(HZ * Number(process.env.TRACESTEP || 0.5)); if (i % step === step - 1) log.push(`${tt.toFixed(1)}s d${d.toFixed(1)} ${a.form[0]}${a.onEnemy ? 'E' : a.groundTeam === 1 ? 'O' : '-'} v${Math.hypot(a.vel.x, a.vel.z).toFixed(2)} hp${a.hp.toFixed(0)} ink${a.ink.toFixed(0)} ${b.mode}${it(a)}`);
    }
    function it(a) { return (a.intent.fire ? ' F' : '') + (a.intent.squid ? ' S' : '') + (a.weaponRunner.rolling ? ' R' : '') + (a.weaponRunner.catalogState?.pending ? ' P' : ''); }
    console.log(JSON.stringify({ floor: process.env.FLOOR || 'enemy', wid, hz: HZ, startDist: D, closest: +closest.toFixed(2), firstSwingT, swings, enemyHitT: hitT, dealt: +dealt.toFixed(0), minBotHp: +minHp.toFixed(1), botHp: +a.hp.toFixed(1), ink: +a.ink.toFixed(0), onEnemyS: +enemyT.toFixed(2), squidS: +squidT.toFixed(2), rollS: +rollT.toFixed(2), path: +path.toFixed(1) }));
    if (process.env.TRACE) console.log(log.join('\n'));
    if (process.env.SWINGS) console.log('swings ' + swingLog.map((sw, k) => sw[0].toFixed(1) + 'm:' + ((swingLog[k + 1]?.[1] ?? dealt) - sw[1]).toFixed(0)).join(' '));
  }
});
