import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RANKED_DIR = path.resolve(__dirname, '../runtime/ranked');

const TARGET_MODULES = [
  'nav-routes.mjs',
  'nav-movement-paint.mjs',
  'nav-wall-climb.mjs',
  'nav-reachability.mjs',
];

function deepFreeze(obj) {
  if (!obj || typeof obj !== 'object' || ArrayBuffer.isView(obj) || Object.isFrozen(obj)) return obj;
  Object.freeze(obj);
  for (const key of Object.keys(obj)) deepFreeze(obj[key]);
  return obj;
}

function existingNavModules() {
  return TARGET_MODULES
    .map(name => ({ name, fullPath: path.join(RANKED_DIR, name) }))
    ;
}

test('Static anti-cheat: ranked nav-tactics modules forbid weapon/diff/nav.nodes mutation and illegal enemy reads', () => {
  const mods = existingNavModules();
  const forbiddenPatterns = [
    {
      label: 'weapon stat mutation',
      rx: /\b(?:w|weapon|actor\.weapon|catalogRecord)\.(?:damage|range|rangeMax|fireRate|inkCost|chargeTime|projectileSpeed|shotSpeed|blastRadius|splashRadius|paintRadius|moveSpeed)\s*=(?!=)/,
    },
    {
      label: 'brain.diff mutation',
      rx: /\b(?:brain|b)\.diff\.\w+\s*=(?!=)/,
    },
    {
      label: 'aimError mutation',
      rx: /\baimError\s*=(?!=)/,
    },
    {
      label: 'direct NavGraph edge mutation (contaminates Turf/shared NavGraph)',
      rx: /\.nb\.push\s*\(/,
    },
    {
      label: 'node:* import in browser runtime module',
      rx: /from\s+['"]node:/,
    },
  ];

  // Always verify ranked/bots.mjs has zero forbidden stat/diff mutations too
  const filesToScan = [
    { name: 'bots.mjs', fullPath: path.join(RANKED_DIR, 'bots.mjs') },
    ...mods,
  ];

  for (const { name, fullPath } of filesToScan) {
    const src = fs.readFileSync(fullPath, 'utf8');
    const lines = src.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].replace(/\/\/.*$/, '');
      for (const { label, rx } of forbiddenPatterns) {
        assert.equal(
          rx.test(line),
          false,
          `Forbidden ${label} matched in ${name}:${i + 1}: ${line.trim()}`
        );
      }
    }
  }
});

test('Dynamic anti-cheat: nav-reachability never mutates frozen NavGraph nodes/edges', async () => {
  const fullPath = path.join(RANKED_DIR, 'nav-reachability.mjs');
  assert.ok(fs.existsSync(fullPath), `required test module missing: ${fullPath}`);
  const mod = await import(pathToFileURL(fullPath).href);
  const fn = mod.getNavTopologyCache || mod.getNavTopology || mod.getMainSccMask || mod.computeNavTopology;
  assert.equal(typeof fn, 'function', 'nav-reachability.mjs must export topology query function');

  const nav = deepFreeze({
    nodes: [
      { id: 0, x: 0, y: 0, z: -10, ix: 0, iz: 0, nb: [{ to: 1, type: 'walk', cost: 1 }], zone: 0 },
      { id: 1, x: 0, y: 0, z: 0, ix: 0, iz: 1, nb: [{ to: 0, type: 'walk', cost: 1 }, { to: 2, type: 'drop', cost: 1.8 }], zone: -1 },
      { id: 2, x: 0, y: -2, z: 2, ix: 0, iz: 2, nb: [], zone: -1 },
    ],
    valid: new Uint8Array([1, 1, 1]),
    validIds: [0, 1, 2],
    spawnNodes: [0, 1],
  });

  assert.doesNotThrow(() => fn(nav), 'nav-reachability must use WeakMap and never mutate frozen nav');
});

test('Dynamic anti-cheat: nav-routes never reads hidden enemy pos/vel and never mutates weapon/diff/nav', async () => {
  const fullPath = path.join(RANKED_DIR, 'nav-routes.mjs');
  assert.ok(fs.existsSync(fullPath), `required test module missing: ${fullPath}`);
  const mod = await import(pathToFileURL(fullPath).href);
  const selectFn = mod.selectRankedRoute;
  assert.equal(typeof selectFn,'function');

  const hiddenEnemy = {
    id: '1:0',
    nid: '1:0',
    team: 1,
    alive: true,
    get pos() { throw new Error('Anti-cheat violation: read hidden enemy pos'); },
    get vel() { throw new Error('Anti-cheat violation: read hidden enemy vel'); },
  };
  const weapon = deepFreeze({ id: 'shooter', family: 'shooter', range: 14, damage: 35, inkCost: 0.009 });
  const diff = deepFreeze({ aimError: 0.06, reaction: 0.18, leadFactor: 0.65 });
  const actor = {
    id: '0:0', nid: '0:0', team: 0, slot: 0, alive: true, hp: 100,
    pos: { x: 0, y: 0, z: -15 }, vel: { x: 0, y: 0, z: 0 },
    weapon,
  };
  const brain = {
    a: actor, t: 10, seeTimer: 0, hasLastSeen: false, target: hiddenEnemy,
    diff, noProg: 0, path: null, pi: 0,
  };
  const nodes = [
    { id: 0, x: 0, y: 0, z: -15, nb: [{ to: 1, type: 'walk', cost: 15 }] },
    { id: 1, x: 0, y: 0, z: 0, nb: [{ to: 0, type: 'walk', cost: 15 }] },
  ];
  let pathCalls = 0;
  const nav = deepFreeze({
    nodes,
    valid: new Uint8Array([1, 1]),
    validIds: [0, 1],
    nearest: p => p.z < -7 ? 0 : 1,
    path: (s, g) => { pathCalls++; return s === 0 && g === 1 ? [0, 1] : null; },
  });
  const G = { actors: [actor, hiddenEnemy], nav, paint: null, physics: null };

  assert.doesNotThrow(() => {
    assert.equal(selectFn(brain, {x:0,y:0,z:0}, {pos:[0,0,0],action:'paint'}, {mode:'zones',rule:{state:{}}}, {}, G, {action:'paint',urgency:0.2}),true);
    assert.deepEqual(brain.path,[0,1]);
    assert.ok(pathCalls > 0, 'real route selection must query the graph');
  }, 'selectRankedRoute must never touch hidden enemy pos/vel or mutate frozen weapon/diff/nav');
});

test('Dynamic anti-cheat: nav-movement-paint never mutates weapon/diff and enforces fire/squid exclusion', async () => {
  const fullPath = path.join(RANKED_DIR, 'nav-movement-paint.mjs');
  assert.ok(fs.existsSync(fullPath), `required test module missing: ${fullPath}`);
  const mod = await import(pathToFileURL(fullPath).href);
  const applyFn = mod.applyRankedNavMovementPaint;
  assert.equal(typeof applyFn, 'function');

  const weapon = deepFreeze({ id: 'shooter', family: 'shooter', kind: 'shooter', range: 14, damage: 35, inkCost: 0.009 });
  const diff = deepFreeze({ aimError: 0.06, reaction: 0.18, leadFactor: 0.65 });
  const move = { x: 0, y: 0, z: 1, lengthSq() { return this.x * this.x + this.z * this.z; }, set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; } };
  const actor = {
    id: '0:0', nid: '0:0', team: 0, slot: 0, alive: true, grounded: true,
    groundTeam: 1, ground: { grate: false }, ink: 80, form: 'kid',
    pos: { x: 0, y: 0, z: -20 }, vel: { x: 0, y: 0, z: 0 }, yaw: 0,
    weapon,
    weaponRunner: { busy: () => false, firingPose: () => false, charging: false, charge: 0, rolling: false, lockT: 0 },
    intent: { fire: false, squid: false, jump: false, sub: false, special: false, throw: false, move },
    _prevIntent: { fire: false },
  };
  const brain = { a: actor, t: 10, diff, mode: 'ranked', path: null, pi: 0 };
  const G = {
    paint: { regionStats: (_x, _y, _z, _r, _t, out) => Object.assign(out || {}, { own: 0.9, enemy: 0, empty: 0.1, n: 10 }) },
    level: { native: false },
  };

  assert.doesNotThrow(() => {
    applyFn(brain, 1 / 60, move, { x: 0, y: 0, z: 0 }, { pos: [0, 0, 0], action: 'ride' }, { mode: 'tower', rule: { state: {} } }, {}, G, {
      action: 'ride', horizontal: 20, dy: 0, wantYaw: 0, wantPitch: 0,
      alreadyRiding: false, rainmakerCarrier: false, clamThrow: null,
    });
  });
  assert.equal(Boolean(actor.intent.fire && actor.intent.squid), false, 'fire and squid must remain mutually exclusive');
});

test('Dynamic anti-cheat: nav-wall-climb never mutates frozen NavGraph or weapon/diff', async () => {
  const fullPath = path.join(RANKED_DIR, 'nav-wall-climb.mjs');
  assert.ok(fs.existsSync(fullPath), `required test module missing: ${fullPath}`);
  const mod = await import(pathToFileURL(fullPath).href);
  const indexFn = mod.getWallClimbIndex;
  assert.equal(typeof indexFn,'function');
  {
    const nav = deepFreeze({
      step: 1.0,
      nx: 2, nz: 2, x0: 0, z0: 0,
      cells: [[0], [1], [], []],
      nodes: [
        { id: 0, x: 0, y: 0, z: 0, ix: 0, iz: 0, nb: [] },
        { id: 1, x: 1, y: 2.5, z: 0, ix: 1, iz: 0, nb: [] },
      ],
      valid: new Uint8Array([1, 1]),
      validIds: [0, 1],
    });
    const level = { native: false, faces: [], blocks: [], groundHeight: () => 0 };
    const physics = { raycast: (_o, _d, _m, out) => { out.hit = false; return out; }, bodyFits: () => false };
    assert.ok(indexFn(nav, level, physics, {}), 'nav-wall-climb must actually construct an index from frozen nodes');
  }
});
