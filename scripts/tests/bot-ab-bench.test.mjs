import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
// Synthetic stats fixtures below have no .meta.jsonl receipts.
process.env.BOT_AB_ALLOW_UNVERIFIED = '1';
import { shooterSchedule, mixedSchedule, CATALOG66, TARGET17 } from '../benchmarks/bot-ab-schedule.mjs';
import { applySpecialGainEvent, shouldRunTick, softPushActors, pinRepoSourceEnv, regulationTicks, ZONES_OVERTIME_LIMIT_SECONDS } from '../benchmarks/bot-ab-bench.mjs';
import { readRows } from '../benchmarks/bot-ab-stats.mjs';
import { sourceIdentity } from '../benchmarks/bot-ab-bench.mjs';
import { softPushActor as productionSoftPushActor } from '../../patches/splatoon3/runtime/movement-physics.mjs';

const bench = fileURLToPath(new URL('../benchmarks/bot-ab-bench.mjs', import.meta.url));
const stats = fileURLToPath(new URL('../benchmarks/bot-ab-stats.mjs', import.meta.url));
const repo = fileURLToPath(new URL('../../', import.meta.url));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'bot-ab-'));

test('shooter schedule pairs each weapon with an exact side swap on one stage and seed', () => {
  const tasks = shooterSchedule(['s3-brush-mini', 'charger'], 5, 1000, 90);
  assert.equal(tasks.length, 2 * 5 * 2);
  const byPair = Map.groupBy(tasks, t => t.pairId);
  for (const [, pair] of byPair) {
    assert.equal(pair.length, 2);
    const [a, b] = pair;
    assert.equal(a.stageId, b.stageId);
    assert.equal(a.seed, b.seed);
    assert.deepEqual(a.team0, b.team1);
    assert.deepEqual(a.team1, b.team0);
  }
  // Every weapon meets the same seeds and stages.
  const key = w => tasks.filter(t => t.subject === w).map(t => t.seed + t.stageId).join();
  assert.equal(key('s3-brush-mini'), key('charger'));
});

test('mixed schedule uses eight distinct weapons, swaps sides and balances appearances', () => {
  const tasks = mixedSchedule(CATALOG66, 2, 5000, 90);
  const count = new Map();
  for (const t of tasks) {
    assert.equal(new Set([...t.team0, ...t.team1]).size, 8);
    for (const w of [...t.team0, ...t.team1]) count.set(w, (count.get(w) || 0) + 1);
  }
  assert.equal(count.size, 66);
  assert.equal(new Set(count.values()).size, 1, 'every weapon appears equally often');
  for (const [, pair] of Map.groupBy(tasks, t => t.pairId)) {
    assert.equal(pair.length, 2);
    assert.deepEqual(pair[0].team0, pair[1].team1);
  }
  assert.ok(TARGET17.every(w => CATALOG66.includes(w)));
});

// H1 (PR #2099 external review): zones special-gain events must charge the
// dominated team's gauges under the production playRankedEvents conditions
// (ranked/install.mjs). Before the fix the bench dropped these events, so a
// team wiped of zone control for 20s gained nothing (production: +90 points).
test('H1: special-gain events charge only alive, unlocked, non-active teammates, capped and SCU-divided', () => {
  const mk = (team, over = {}) => ({ team, alive: true, remote: false, specialActive: null, special: 0,
    specialCost: () => 100, s3: { modifiers: { specialCharge: 2 } }, ...over });
  const alive = mk(0), dead = mk(0, { alive: false }), active = mk(0, { specialActive: { id: 'x' } }),
    locked = mk(0), enemy = mk(1), noScu = mk(0, { s3: undefined });
  const lockedSet = new Set([locked]);
  const actors = [alive, dead, active, locked, enemy, noScu];
  const gains = [0, 0];
  applySpecialGainEvent(actors, gains, { kind: 'special-gain', team: 0, points: 90 }, a => lockedSet.has(a));
  assert.deepEqual(gains, [90, 0], 'rankedGains accumulates base points for the event team only');
  assert.equal(alive.special, 45, 'SCU 2 divides the 90 base points');
  assert.equal(noScu.special, 90, 'missing SCU modifier divides by 1');
  assert.equal(dead.special, 0, 'dead actors gain nothing');
  assert.equal(active.special, 0, 'actors with an active special gain nothing');
  assert.equal(locked.special, 0, 'gauge-locked actors gain nothing');
  assert.equal(enemy.special, 0, 'the other team gains nothing');
  alive.special = 80;
  applySpecialGainEvent(actors, gains, { kind: 'special-gain', team: 0, points: 90 }, a => lockedSet.has(a));
  assert.equal(alive.special, 100, 'gauge caps at specialCost()');
  assert.deepEqual(gains, [180, 0]);
});

test('H1: a zones bench match charges special gains to the dominated team', () => {
  const dir = tmp(), sched = path.join(dir, 'z.json');
  fs.writeFileSync(sched, JSON.stringify({ tasks: [{ taskId: 'z', pairId: 'z', mode: 'zones', stageId: 'tidewater', seed: 42, durationSec: 30,
    team0: ['shooter', 'shooter', 'shooter', 'shooter'], team1: ['shooter', 'shooter', 'shooter', 'shooter'] }] }));
  const r = spawnSync(process.execPath, [bench, '--repo', repo, '--schedule', sched, '--out', path.join(dir, 'z.jsonl'), '--workers', '1'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const row = JSON.parse(fs.readFileSync(path.join(dir, 'z.jsonl'), 'utf8').trim());
  assert.ok(Array.isArray(row.ranked.gains), 'zones result must record ranked special gains');
  // Which team loses the zone depends on match flow, so read it from the
  // remaining counts instead of pinning a side.
  const [left, right] = row.ranked.counts, dominated = left > right ? 0 : 1;
  assert.notEqual(left, right, 'one team must dominate the zone');
  assert.ok(row.ranked.gains[dominated] > 0, `dominated team ${dominated} must accumulate special-gain points, got ${row.ranked.gains}`);
});

// H2 (PR #2099 external review): the bench loop must continue through zones
// overtime until production resolves a winner, not stop at regulation ticks
// with winner=null.
test('H2: tick loop continues only while zones overtime is unresolved', () => {
  assert.equal(ZONES_OVERTIME_LIMIT_SECONDS, 300, 'production ZonesRule overtime limit');
  assert.equal(shouldRunTick(0, 1800, null), true);
  assert.equal(shouldRunTick(1799, 1800, null), true);
  assert.equal(shouldRunTick(1800, 1800, null), false, 'turf ends at regulation');
  assert.equal(shouldRunTick(1800, 1800, { winner: null, overtime: false }), false, 'regulation finish needs no extra ticks');
  assert.equal(shouldRunTick(1800, 1800, { winner: null, overtime: true }), true, 'overtime continues past regulation');
  assert.equal(shouldRunTick(1800 + 300 * 60 - 1, 1800, { winner: null, overtime: true }), true);
  assert.equal(shouldRunTick(1800, 1800, { winner: 1, overtime: true }), false, 'a decided overtime ends the loop');
});

// Ext2 (Devin 4858637467 / HeyDeer 4858844049): fractional-second zones tasks
// must run the ranked clock to zero. Math.round(20.001*60) = 1200 leaves ~0.001s
// unprocessed (no winner, no overtime, save-time assert); ceil gives the engine
// the tick that reaches time-up. Turf tick count is unchanged.
test('ext2: zones regulation ticks round up so fractional durations reach time-up, turf unchanged', () => {
  assert.equal(Math.round(20.001 * 60), 1200, 'premise: round-to-nearest drops the fractional tick');
  assert.ok(1200 / 60 < 20.001 && 1201 / 60 >= 20.001, 'premise: 1200 ticks cannot reach the ranked clock zero');
  assert.equal(regulationTicks('zones', 20.001), 1201, 'zones fractional duration reaches time-up');
  assert.equal(regulationTicks('zones', 90.04), 5403, 'Devin example: 90.04s must not end 0.0067s early');
  assert.equal(regulationTicks('zones', 20), 1200, 'whole-second zones unchanged');
  assert.equal(regulationTicks('turf', 20.001), 1200, 'turf keeps the existing round-to-nearest count');
  assert.equal(regulationTicks('turf', 20), 1200, 'whole-second turf unchanged');
  // The extra regulation tick actually runs before the loop may end unresolved:
  assert.equal(shouldRunTick(1200, regulationTicks('zones', 20.001), { winner: null, overtime: false }), true,
    'the tick that processes time-up is inside the loop budget');
});

test('H2: a zones match that reaches overtime runs past regulation to a winner', () => {
  // Overtime depends on match flow, which every ranked/bot change shifts, so a
  // single pinned seed kept going stale (105 -> 110 -> 139 -> none). These
  // tidewater 30s seeds each entered overtime on the integration branch (47 of
  // 200 seeds there did); the first one that still does is checked. Before the
  // H2 fix the loop stopped at regulation with winner=null. The
  // shouldRunTick unit test above is the flow-independent guard.
  const dir = tmp();
  let row = null;
  for (const seed of [101, 104, 105, 107, 110, 115, 118, 119]) {
    const sched = path.join(dir, `ot${seed}.json`), out = path.join(dir, `ot${seed}.jsonl`);
    fs.writeFileSync(sched, JSON.stringify({ tasks: [{ taskId: 'ot', pairId: 'ot', mode: 'zones', stageId: 'tidewater', seed, durationSec: 30,
      team0: ['shooter', 'shooter', 'shooter', 'shooter'], team1: ['shooter', 'shooter', 'shooter', 'shooter'] }] }));
    const r = spawnSync(process.execPath, [bench, '--repo', repo, '--schedule', sched, '--out', out, '--workers', '1'], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const got = JSON.parse(fs.readFileSync(out, 'utf8').trim());
    if (got.ticksRun > 30 * 60) { row = got; break; }
  }
  assert.ok(row, 'at least one candidate seed must reach zones overtime (re-pick seeds if match flow changed)');
  assert.notEqual(row.winner, null, 'overtime game must record a winner');
  assert.equal(row.ranked.winner, row.winner);
});

// H3 (PR #2099 external review): production Match.update soft-pushes actor
// pairs (PLAYER.radius * 1.7) after actor updates, before projectiles. The
// bench omitted it entirely.
test('H3: softPushActors mirrors production Match.update pair displacement', () => {
  const R = 0.38 * 1.7;
  const mk = (x, y, z, over = {}) => ({ alive: true, remote: false, pos: { x, y, z }, ...over });
  const near = (a, b, v, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg}: ${a} != ${v}`);
  {
    const a = mk(0, 0, 0), b = mk(0.3, 0, 0);
    softPushActors([a, b], R);
    near(a.pos.x, -(R - 0.3) / 2, 'half push away');
    near(b.pos.x, 0.3 + (R - 0.3) / 2, 'half push away');
    assert.equal(a.pos.z, 0); assert.equal(b.pos.z, 0);
  }
  {
    const a = mk(0, 0, 0), b = mk(R + 0.01, 0, 0);
    softPushActors([a, b], R);
    assert.equal(a.pos.x, 0); assert.equal(b.pos.x, R + 0.01, 'no push at or beyond the radius');
  }
  {
    const a = mk(0, 0, 0), b = mk(0.3, 1.2, 0);
    softPushActors([a, b], R);
    assert.equal(b.pos.x, 0.3, 'no push when |dy| >= 1.2');
  }
  {
    const a = mk(0, 0, 0), b = mk(0.3, 0, 0, { alive: false });
    softPushActors([a, b], R);
    assert.equal(a.pos.x, 0, 'dead actors neither push nor are pushed');
  }
  {
    const a = mk(0, 0, 0, { remote: true }), b = mk(0.3, 0, 0);
    softPushActors([a, b], R);
    assert.equal(a.pos.x, 0, 'remote side does not give way');
    near(b.pos.x, 0.3 + (R - 0.3), 'local side absorbs the full push');
  }
  {
    const a = mk(0, 0, 0), b = mk(0, 0, 0);
    softPushActors([a, b], R);
    assert.equal(a.pos.x, 0); assert.ok(Number.isFinite(a.pos.x), 'coincident pair is skipped, not NaN');
  }
});

// Ext2 (HeyDeer 4858844082): the bench push must go through the production
// world-aware softPushActor (adapter.mjs + movement-physics bodyFits
// sub-steps), not raw displacement: an actor whose body touches a wall must
// not be pushed into/through it (later projectile hits use the real position).
test('ext2: softPushActors delegates to production softPushActor so walls stop the push', () => {
  const R = 0.38 * 1.7;
  const P = { radius: 0.38, stepUp: 0.5, height: 1.8, squidBodyLift: 0.2, squidHeight: 0.9 };
  const mk = (x, y, z, over = {}) => ({ alive: true, remote: false, pos: { x, y, z }, ...over });
  const near = (a, b, v, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg}: ${a} != ${v}`);
  // Wall at x=0: bodyFits rejects any position with x < 0.
  const physics = { bodyFits: pos => pos.x >= 0 };
  const push = (a, dx, dz) => productionSoftPushActor(physics, P, a, dx, dz);
  {
    const a = mk(0, 0, 0), b = mk(0.3, 0, 0);
    softPushActors([a, b], R, push);
    assert.equal(a.pos.x, 0, 'actor against the wall is not pushed into it');
    near(b.pos.x, 0.3 + (R - 0.3) / 2, 'free side still receives its half push');
  }
  {
    // No wall: the production callback reproduces the plain displacement.
    const free = { bodyFits: () => true };
    const a = mk(0, 0, 0), b = mk(0.3, 0, 0);
    softPushActors([a, b], R, (x, dx, dz) => productionSoftPushActor(free, P, x, dx, dz));
    near(a.pos.x, -(R - 0.3) / 2, 'free-space half push for a');
    near(b.pos.x, 0.3 + (R - 0.3) / 2, 'free-space half push for b');
  }
});

test('H3: bench tick order is actors -> soft push -> projectiles -> ranked -> paint', () => {
  const src = fs.readFileSync(bench, 'utf8');
  const order = ['for (const { a } of bots) a.update(STEP);', 'softPushActors(G.actors, pushRadius, (a, dx, dz) => f.softPushActor(physics, f.PLAYER, a, dx, dz));',
    'G.projectiles.update(STEP);', 'rankedWorld.update(ranked, STEP);', 'G.paint.advanceSimulation(STEP);']
    .map(x => src.indexOf(x));
  assert.ok(order.every(i => i >= 0), `tick-order markers must exist: ${order}`);
  assert.deepEqual(order, [...order].sort((x, y) => x - y), 'production tick order must be preserved in runMatch');
});

// H4 (PR #2099 external review): INKWAVE_UPSTREAM_SOURCE / INKWAVE_BUILT_SITE
// must not redirect a --repo bench run to another checkout's game source.
test('H4: pinRepoSourceEnv binds the fixture source to --repo', () => {
  const env = {};
  assert.equal(pinRepoSourceEnv('/tmp/some-checkout', env), '/tmp/some-checkout/inkwave-public');
  assert.equal(env.INKWAVE_UPSTREAM_SOURCE, '/tmp/some-checkout/inkwave-public');
  assert.throws(() => pinRepoSourceEnv('/tmp/a', { INKWAVE_UPSTREAM_SOURCE: '/tmp/b/inkwave-public' }), /INKWAVE_UPSTREAM_SOURCE/);
  assert.throws(() => pinRepoSourceEnv('/tmp/a', { INKWAVE_BUILT_SITE: '/tmp/site' }), /INKWAVE_BUILT_SITE/);
  const matching = { INKWAVE_UPSTREAM_SOURCE: '/tmp/a/inkwave-public' };
  pinRepoSourceEnv('/tmp/a', matching);
  assert.equal(matching.INKWAVE_UPSTREAM_SOURCE, '/tmp/a/inkwave-public', 'a matching override is accepted and normalized');
});

test('H4: bench subprocess refuses conflicting source overrides before recording results', () => {
  const dir = tmp(), sched = path.join(dir, 's.json');
  fs.writeFileSync(sched, JSON.stringify({ tasks: [{ taskId: 'x', pairId: 'x', mode: 'turf', stageId: 'tidewater', seed: 11, durationSec: 1,
    team0: ['shooter', 'shooter', 'shooter', 'shooter'], team1: ['shooter', 'shooter', 'shooter', 'shooter'] }] }));
  const runEnv = env => spawnSync(process.execPath, [bench, '--repo', repo, '--schedule', sched, '--out', path.join(dir, 'o.jsonl'), '--workers', '1'],
    { encoding: 'utf8', env: { ...process.env, ...env } });
  const badUpstream = runEnv({ INKWAVE_UPSTREAM_SOURCE: path.join(dir, 'elsewhere', 'inkwave-public') });
  assert.notEqual(badUpstream.status, 0);
  assert.match(badUpstream.stderr, /INKWAVE_UPSTREAM_SOURCE/);
  const built = runEnv({ INKWAVE_BUILT_SITE: path.join(dir, 'site') });
  assert.notEqual(built.status, 0);
  assert.match(built.stderr, /INKWAVE_BUILT_SITE/);
  assert.ok(!fs.existsSync(path.join(dir, 'o.jsonl')), 'no results may be recorded under a conflicting source override');
});

test('stats rejects duplicate task rows instead of silently keeping the last', () => {
  const dir = tmp(), file = path.join(dir, 'dup.jsonl');
  const row = JSON.stringify({ taskId: 'a', bots: [] });
  fs.writeFileSync(file, row + '\n' + row + '\n');
  assert.throws(() => readRows(file), /duplicate taskId/);
});

test('stats reports a paired delta with a CI from side-swapped match pairs', () => {
  const dir = tmp();
  const bot = (w, team, turf) => ({ weaponId: w, team, slot: 0, turf, splats: 1, deaths: 1, specials: 0, dmgTaken: 0, dmgDealt: 0, waterDeaths: 0,
    aliveTicks: 5400, idleTicks: 0, inkEmptyFireTicks: 0, enemyInkTicks: 0, fireTicks: 0, distTravelled: 0, cpuMs: 0 });
  const teamsA = [['w', 'w', 'w', 'w'], ['shooter', 'shooter', 'shooter', 'shooter']];
  const rows = (delta) => Array.from({ length: 6 }, (_, p) => ['a', 'b'].map((s, k) => JSON.stringify({ taskId: `p${p}:${s}`, pairId: `p${p}`, mode: 'turf', stageId: 'kelpline', seed: p, requestedSec: 90,
    teams: k === 0 ? teamsA : [teamsA[1], teamsA[0]], winner: 0,
    bots: [bot('w', k, 100 + p * 10 + delta), bot('shooter', 1 - k, 200)] }))).flat().join('\n') + '\n';
  fs.writeFileSync(path.join(dir, 'A.jsonl'), rows(0));
  fs.writeFileSync(path.join(dir, 'B.jsonl'), rows(25));
  const r = spawnSync(process.execPath, [stats, '--base', path.join(dir, 'A.jsonl'), '--cand', path.join(dir, 'B.jsonl'), '--weapons', 'w', '--boot', '500', '--out', path.join(dir, 'o')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(fs.readFileSync(path.join(dir, 'o.json'), 'utf8')).candidates[0].rows[0];
  assert.equal(out.pairs, 6);
  assert.equal(out.dTurf, 25);
  for (const bound of out.dTurfCI) assert.ok(Math.abs(bound - 25) < 1e-9, 'constant paired shift gives a degenerate CI at the shift');
  assert.equal(out.verdict, 'better');
});

// Review F2 (m2, 2026-12-09): rows sharing a taskId but coming from a different
// match (seed/stage/roster) must not be compared as a pair.
test('stats refuses to pair rows from different matches under the same taskId', () => {
  const dir = tmp();
  const row = (seed, k) => JSON.stringify({ taskId: 'p0:' + k, pairId: 'p0', mode: 'turf', stageId: 'kelpline', seed, requestedSec: 90,
    teams: [['w', 'w', 'w', 'w'], ['shooter', 'shooter', 'shooter', 'shooter']], winner: 0, bots: [] });
  fs.writeFileSync(path.join(dir, 'A.jsonl'), row(1, 'a') + '\n' + row(1, 'b') + '\n');
  fs.writeFileSync(path.join(dir, 'B.jsonl'), row(2, 'a') + '\n' + row(2, 'b') + '\n');
  const r = spawnSync(process.execPath, [stats, '--base', path.join(dir, 'A.jsonl'), '--cand', path.join(dir, 'B.jsonl'), '--weapons', 'w', '--boot', '100'], { encoding: 'utf8' });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /unpaired rows for p0:a/);
});

// Review F3: a truncated final line (crashed run) is skipped with a warning; corruption elsewhere fails.
test('stats skips only a truncated final JSONL line', () => {
  const dir = tmp(), ok = path.join(dir, 'ok.jsonl'), bad = path.join(dir, 'bad.jsonl');
  fs.writeFileSync(ok, JSON.stringify({ taskId: 'a', bots: [] }) + '\n{"taskId":"b","bo');
  assert.deepEqual([...readRows(ok).keys()], ['a']);
  fs.writeFileSync(bad, '{"taskId":"b","bo\n' + JSON.stringify({ taskId: 'a', bots: [] }) + '\n');
  assert.throws(() => readRows(bad), /corrupt JSONL/);
});

test('stats refuses result files without a provenance receipt unless explicitly allowed', () => {
  const dir = tmp(), f = path.join(dir, 'nometa.jsonl');
  fs.writeFileSync(f, JSON.stringify({ taskId: 'a', bots: [] }) + '\n');
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', `import {readRows} from ${JSON.stringify(stats)}; readRows(${JSON.stringify(f)});`], { encoding: 'utf8', env: { ...process.env, BOT_AB_ALLOW_UNVERIFIED: '' } });
  assert.notEqual(r.status, 0); assert.match(r.stderr, /missing nometa\.meta\.jsonl/);
});

// Review p4-pre-m9 M2: results from --reuse-engine runs are not comparable.
test('stats refuses results recorded with --reuse-engine', () => {
  const dir = tmp(), f = path.join(dir, 'R.jsonl');
  fs.writeFileSync(f, JSON.stringify({ taskId: 'a', bots: [] }) + '\n');
  fs.writeFileSync(path.join(dir, 'R.meta.jsonl'), JSON.stringify({ kind: 'meta', sha: 'x', freshEngine: false }) + '\n');
  assert.throws(() => readRows(f), /reuse-engine/);
});

// Regression BENCH-DET-1 (2026-12-09): reusing one engine for several tasks
// leaked state between matches (cfd3aebd5, sh:s3-roller-wide:0:a team-0 slot 0
// scored 1647.29 alone and 1455.69 after sh:charger:3:b in the same worker).
// The reproduction needs two 90 s matches, so this guard checks the invariant
// that removes the leak: every task runs in its own worker thread and gives
// the same result alone or after another task. --reuse-engine is the negative
// control proving the check can fail.
test('each task runs in its own worker and is independent of the previous task', () => {
  const dir = tmp(), sched = path.join(dir, 's.json');
  const task = (id, w, seed) => ({ taskId: id, pairId: id, mode: 'turf', stageId: 'tidewater', seed, durationSec: 2,
    team0: [w, w, w, w], team1: ['shooter', 'shooter', 'shooter', 'shooter'] });
  fs.writeFileSync(sched, JSON.stringify({ tasks: [task('x', 's3-charger-long', 11), task('y', 's3-roller-wide', 12)] }));
  const run = (out, extra = []) => {
    const r = spawnSync(process.execPath, [bench, '--repo', repo, '--schedule', sched, '--out', path.join(dir, out), '--workers', '1', ...extra], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return new Map(fs.readFileSync(path.join(dir, out), 'utf8').trim().split('\n').map(JSON.parse).map(x => [x.taskId, x]));
  };
  const seq = run('seq.jsonl'), alone = run('alone.jsonl', ['--only', 'y']);
  assert.notEqual(seq.get('x').workerThreadId, seq.get('y').workerThreadId, 'tasks must not share a worker/engine');
  const outcome = r => JSON.stringify([r.teamOwnedCells, r.bots.map(b => [b.weaponId, b.turf, b.splats, b.deaths])]);
  assert.equal(outcome(seq.get('y')), outcome(alone.get('y')));
  const reused = run('reuse.jsonl', ['--reuse-engine']);
  assert.equal(reused.get('x').workerThreadId, reused.get('y').workerThreadId, 'negative control: --reuse-engine shares one worker');
  const noObs = run('noobs.jsonl', ['--no-observe']);
  // Review p4-pre-m9 M1: resuming an output file with a changed schedule must fail, not reuse old rows.
  const other = JSON.parse(fs.readFileSync(sched, 'utf8')); other.tasks[1].seed = 99;
  const sched2 = path.join(dir, 's2.json'); fs.writeFileSync(sched2, JSON.stringify(other));
  const r2 = spawnSync(process.execPath, [bench, '--repo', repo, '--schedule', sched2, '--out', path.join(dir, 'seq.jsonl'), '--workers', '1'], { encoding: 'utf8' });
  assert.notEqual(r2.status, 0); assert.match(r2.stderr, /different schedule/);
  assert.equal(outcome(noObs.get('y')), outcome(seq.get('y')), 'instrumentation must not change outcomes');
});

// External review H11: --verify-observer combined with --no-observe (or
// --reuse-engine) compares no-observe against no-observe and vacuously
// passes; the combination must be rejected before any match runs.
test('ext H11: --verify-observer rejects --no-observe and --reuse-engine combinations', () => {
  const dir = tmp(), sched = path.join(dir, 's.json');
  fs.writeFileSync(sched, JSON.stringify({ tasks: [{ taskId: 'x', pairId: 'x', mode: 'turf', stageId: 'tidewater', seed: 11, durationSec: 1,
    team0: ['charger', 'charger', 'charger', 'charger'], team1: ['shooter', 'shooter', 'shooter', 'shooter'] }] }));
  for (const [name, extra] of [['no-obs', ['--no-observe']], ['reuse', ['--reuse-engine']]]) {
    const r = spawnSync(process.execPath, [bench, '--repo', repo, '--schedule', sched, '--out', path.join(dir, name + '.jsonl'), '--verify-observer', ...extra], { encoding: 'utf8' });
    assert.notEqual(r.status, 0, `${name}: combination must be rejected`);
    assert.match(r.stderr, /--verify-observer/);
  }
});

// External review H5: a crashed run can leave a truncated final JSONL line.
// Resume must truncate only that partial tail (keeping a complete final
// record that merely lacks its newline) and refuse interior corruption,
// instead of appending after the partial bytes and poisoning the file.
test('ext H5: resume truncates a partial final line and refuses interior corruption', () => {
  const dir = tmp(), sched = path.join(dir, 's.json');
  const task = (id, w, seed) => ({ taskId: id, pairId: id, mode: 'turf', stageId: 'tidewater', seed, durationSec: 1,
    team0: [w, w, w, w], team1: ['shooter', 'shooter', 'shooter', 'shooter'] });
  fs.writeFileSync(sched, JSON.stringify({ tasks: [task('x', 's3-charger-long', 11), task('y', 's3-roller-wide', 12)] }));
  const run = (out, extra = []) => spawnSync(process.execPath, [bench, '--repo', repo, '--schedule', sched, '--out', path.join(dir, out), '--workers', '1', ...extra], { encoding: 'utf8' });
  const outFile = path.join(dir, 'r.jsonl');
  const r1 = run('r.jsonl', ['--only', 'x']);
  assert.equal(r1.status, 0, r1.stderr);
  fs.appendFileSync(outFile, '{"taskId":"y","bo'); // crashed mid-write: partial final line, no newline
  const r2 = run('r.jsonl');
  assert.equal(r2.status, 0, r2.stderr);
  const rows = readRows(outFile);
  assert.deepEqual([...rows.keys()].sort(), ['x', 'y'], 'partial tail truncated, both tasks present exactly once');
  // A complete final record without trailing newline is kept.
  const out2 = path.join(dir, 'r2.jsonl');
  assert.equal(run('r2.jsonl', ['--only', 'x']).status, 0);
  const kept = fs.readFileSync(out2, 'utf8').replace(/\n$/, '');
  fs.writeFileSync(out2, kept); // strip the trailing newline only
  assert.equal(run('r2.jsonl', ['--only', 'y']).status, 0);
  assert.deepEqual([...readRows(out2).keys()].sort(), ['x', 'y'], 'complete newline-less final record must be kept');
  // Interior corruption is refused, not silently skipped.
  const lines = fs.readFileSync(outFile, 'utf8').trim().split('\n');
  fs.writeFileSync(outFile, [lines[0], '{"taskId":"broken"', ...lines.slice(1)].join('\n') + '\n');
  const r3 = run('r.jsonl');
  assert.notEqual(r3.status, 0, 'interior corruption must be refused');
  assert.match(r3.stderr, /corrupt/);
});

// External review H6: source identity must use real paths (git -z) and fail
// loudly on unreadable input; bench outputs inside the measured checkout
// must not enter the identity (split runs in one checkout stay comparable);
// resuming with a different observe mode / source / harness is refused.
test('ext H6: sourceIdentity uses -z paths, excludes outputs, fails on unreadable repo', () => {
  const dir = tmp();
  const git = (...a) => { const r = spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); };
  git('init', '-q'); git('config', 'user.email', 't@t'); git('config', 'user.name', 't');
  fs.writeFileSync(path.join(dir, 'seed.txt'), 'x\n');
  git('add', 'seed.txt'); git('commit', '-qm', 'init');
  const uni = path.join(dir, '日本語.mjs');
  fs.writeFileSync(uni, 'one');
  const id1 = sourceIdentity(dir);
  assert.ok(id1.untrackedFiles.includes('日本語.mjs'), `non-ASCII path must survive verbatim, got ${JSON.stringify(id1.untrackedFiles)}`);
  fs.writeFileSync(uni, 'two');
  const id2 = sourceIdentity(dir);
  assert.notEqual(id2.untrackedSha256, id1.untrackedSha256, 'untracked content change must change the identity hash');
  const outAbs = path.join(dir, 'res.jsonl');
  fs.writeFileSync(outAbs, '{}\n');
  const id3 = sourceIdentity(dir, [outAbs]);
  assert.ok(!id3.untrackedFiles.includes('res.jsonl'), 'bench output must be excluded from untracked identity');
  assert.equal(id3.untrackedSha256, id2.untrackedSha256, 'excluding the output must restore the pre-output identity');
  assert.throws(() => sourceIdentity(path.join(dir, 'does-not-exist')), /git/, 'unreadable repo must fail loudly');
});

test('ext H6: split runs in one checkout stay comparable; resume with different observe mode is refused', () => {
  const dir = tmp(), sched = path.join(dir, 's.json');
  const task = (id, w, seed) => ({ taskId: id, pairId: id, mode: 'turf', stageId: 'tidewater', seed, durationSec: 1,
    team0: [w, w, w, w], team1: ['shooter', 'shooter', 'shooter', 'shooter'] });
  fs.writeFileSync(sched, JSON.stringify({ tasks: [task('x', 's3-charger-long', 11), task('y', 's3-roller-wide', 12)] }));
  // External review round 3 (CodeRabbit 4860547145): a fixed in-checkout
  // output name would resume (and the finally would delete) a pre-existing
  // operator file at that path. Use a unique name owned by this test run;
  // the output still lives inside the measured checkout, preserving the
  // in-checkout identity/exclusion check.
  const outInRepo = path.join(repo, 'scripts/benchmarks', `.ext-h6-res-${process.pid}-${Date.now()}-${Math.floor(Math.random() * 1e9)}.jsonl`);
  assert.ok(!fs.existsSync(outInRepo), 'unique output path must not pre-exist');
  const run = (extra = []) => spawnSync(process.execPath, [bench, '--repo', repo, '--schedule', sched, '--out', outInRepo, '--workers', '1', ...extra], { encoding: 'utf8' });
  try {
    assert.equal(run(['--only', 'x']).status, 0);
    const rBad = run(['--only', 'y', '--no-observe']);
    assert.notEqual(rBad.status, 0, 'resume under a different observe mode must be refused');
    assert.match(rBad.stderr, /new --out/);
    assert.equal(run(['--only', 'y']).status, 0, 'same-identity split resume must succeed');
    const rows = readRows(outInRepo); // stats must accept the split-run file (checkMeta identity)
    assert.deepEqual([...rows.keys()].sort(), ['x', 'y']);
  } finally {
    for (const f of [outInRepo, outInRepo.replace(/\.jsonl$/, '') + '.meta.jsonl']) { try { fs.unlinkSync(f); } catch {} }
  }
});

// External review H8: the subject team must be recorded in the result row.
// Without it, --subject silently aggregates both teams (opponent
// Splattershots contaminate the subject weapon's numbers).
test('ext H8: bench records subjectTeam; stats --subject requires it and agreement', () => {
  const dir = tmp();
  const tasks = shooterSchedule(['charger'], 1, 4242, 1);
  const sched = path.join(dir, 's.json');
  fs.writeFileSync(sched, JSON.stringify({ tasks }));
  const out = path.join(dir, 'r.jsonl');
  const r = spawnSync(process.execPath, [bench, '--repo', repo, '--schedule', sched, '--out', out, '--workers', '1', '--only', 'sh:charger:0:b'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const row = JSON.parse(fs.readFileSync(out, 'utf8').trim());
  assert.equal(row.subjectTeam, 1, 'subjectTeam from the schedule task must be persisted (side b = team 1)');

  const bot = (w, team, turf) => ({ weaponId: w, team, slot: 0, turf, splats: 1, deaths: 1, specials: 0, dmgTaken: 0, dmgDealt: 0, waterDeaths: 0,
    aliveTicks: 5400, idleTicks: 0, inkEmptyFireTicks: 0, enemyInkTicks: 0, fireTicks: 0, distTravelled: 0, cpuMs: 0 });
  const pair = (subjectTeam) => ['a', 'b'].map((s, k) => JSON.stringify({ taskId: `p0:${s}`, pairId: 'p0', winner: 0, subjectTeam,
    bots: [bot('w', k, 100), bot('shooter', 1 - k, 200)] })).join('\n') + '\n';
  const statsRun = (a, b) => spawnSync(process.execPath, [stats, '--base', a, '--cand', b, '--weapons', 'w', '--subject', '--boot', '10'], { encoding: 'utf8' });
  // Missing subjectTeam (pre-H8 result files): must refuse, not aggregate all teams.
  const f1 = path.join(dir, 'A.jsonl'), f2 = path.join(dir, 'B.jsonl');
  fs.writeFileSync(f1, pair(undefined)); fs.writeFileSync(f2, pair(undefined));
  let sr = statsRun(f1, f2);
  assert.notEqual(sr.status, 0, '--subject without subjectTeam must be refused');
  assert.match(sr.stderr, /subjectTeam/);
  // Disagreeing subjectTeam between base and candidate: refuse.
  fs.writeFileSync(f1, pair(0)); fs.writeFileSync(f2, pair(1));
  sr = statsRun(f1, f2);
  assert.notEqual(sr.status, 0, 'subjectTeam disagreement must be refused');
  assert.match(sr.stderr, /subjectTeam/);
  // Agreeing subjectTeam: works.
  fs.writeFileSync(f2, pair(0));
  sr = statsRun(f1, f2);
  assert.equal(sr.status, 0, sr.stderr);
});

// External review H7: a cluster is exactly two legs with swapped rosters on
// the same mode/stage/seed/duration; pairs missing wholesale on one side
// are reported as dropped instead of vanishing from the comparison.
test('ext H7: stats validates exact side-swapped pairs and reports one-sided pairs', () => {
  const dir = tmp();
  const bot = (w, team, turf) => ({ weaponId: w, team, slot: 0, turf, splats: 1, deaths: 1, specials: 0, dmgTaken: 0, dmgDealt: 0, waterDeaths: 0,
    aliveTicks: 5400, idleTicks: 0, inkEmptyFireTicks: 0, enemyInkTicks: 0, fireTicks: 0, distTravelled: 0, cpuMs: 0 });
  const A = [['w', 'w', 'w', 'w'], ['shooter', 'shooter', 'shooter', 'shooter']];
  const leg = (pid, sfx, teams, turf) => JSON.stringify({ taskId: `${pid}:${sfx}`, pairId: pid, mode: 'turf', stageId: 'kelpline', seed: 7, requestedSec: 90,
    teams, winner: 0, bots: [bot('w', teams[0][0] === 'w' ? 0 : 1, turf), bot('shooter', teams[0][0] === 'w' ? 1 : 0, 200)] });
  const goodPair = (pid, turf) => leg(pid, 'a', A, turf) + '\n' + leg(pid, 'b', [A[1], A[0]], turf) + '\n';
  const statsRun = (a, b) => spawnSync(process.execPath, [stats, '--base', a, '--cand', b, '--weapons', 'w', '--boot', '50'], { encoding: 'utf8' });
  const fa = path.join(dir, 'A.jsonl'), fb = path.join(dir, 'B.jsonl');

  // Unswapped legs are not a pair: dropped with a warning, no weapon row.
  fs.writeFileSync(fa, leg('p0', 'a', A, 100) + '\n' + leg('p0', 'b', A, 100) + '\n');
  fs.writeFileSync(fb, leg('p0', 'a', A, 110) + '\n' + leg('p0', 'b', A, 110) + '\n');
  let r = statsRun(fa, fb);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /p0.*(invalid|dropped|WARNING)/s, 'unswapped pair must be reported, not silently paired');

  // A pair present only in base is reported as dropped for the candidate.
  fs.writeFileSync(fa, goodPair('p0', 100) + goodPair('p1', 100));
  fs.writeFileSync(fb, goodPair('p0', 110));
  r = statsRun(fa, fb);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /p1/, 'one-sided pair p1 must be reported as dropped');

  // Three legs under one pairId are not an exact pair.
  fs.writeFileSync(fa, goodPair('p0', 100) + leg('p0', 'c', A, 100) + '\n');
  fs.writeFileSync(fb, goodPair('p0', 110) + leg('p0', 'c', A, 110) + '\n');
  r = statsRun(fa, fb);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /p0.*(invalid|dropped|WARNING)/s, 'three-leg pair must be reported');
});

// External review H9: the headline CPU comparison must use only tasks
// present (with timing) in both runs, or coverage differences fake a
// CPU improvement.
test('ext H9: CPU summaries are computed over shared tasks only', () => {
  const dir = tmp();
  const bot = (w, team, turf) => ({ weaponId: w, team, slot: 0, turf, splats: 1, deaths: 1, specials: 0, dmgTaken: 0, dmgDealt: 0, waterDeaths: 0,
    aliveTicks: 5400, idleTicks: 0, inkEmptyFireTicks: 0, enemyInkTicks: 0, fireTicks: 0, distTravelled: 0, cpuMs: 0 });
  const A = [['w', 'w', 'w', 'w'], ['shooter', 'shooter', 'shooter', 'shooter']];
  const leg = (pid, sfx, teams, botMs) => JSON.stringify({ taskId: `${pid}:${sfx}`, pairId: pid, mode: 'turf', stageId: 'kelpline', seed: 3, requestedSec: 90,
    teams, winner: 0, ticksRun: 1000, cpu: { botMs, tickMs: botMs, wallMs: 1, rssMB: 10, heapMB: 5 },
    bots: [bot('w', teams[0][0] === 'w' ? 0 : 1, 100), bot('shooter', teams[0][0] === 'w' ? 1 : 0, 200)] });
  const pair = (pid, botMs) => leg(pid, 'a', A, botMs) + '\n' + leg(pid, 'b', [A[1], A[0]], botMs) + '\n';
  const fa = path.join(dir, 'A.jsonl'), fb = path.join(dir, 'B.jsonl');
  // Base has a fast pair (1000ms/1000ticks per leg) and a slow pair (9000ms);
  // candidate contains only the fast pair at identical timing.
  fs.writeFileSync(fa, pair('p0', 1000) + pair('p1', 9000));
  fs.writeFileSync(fb, pair('p0', 1000));
  const out = path.join(dir, 'o');
  const r = spawnSync(process.execPath, [stats, '--base', fa, '--cand', fb, '--weapons', 'w', '--boot', '10', '--out', out], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const report = JSON.parse(fs.readFileSync(out + '.json', 'utf8'));
  assert.equal(report.candidates[0].cpu.botMsPerTick, 1, 'candidate CPU over the shared pair');
  assert.equal(report.baseCpu.botMsPerTick, 1, 'base CPU must exclude the unshared slow pair (was 5)');
});

// External review H10: a .meta.jsonl that is entirely corrupt (or has a
// corrupt interior line) must not pass the provenance check silently, and
// the harness revision must agree within a file and across base/candidate.
test('ext H10: corrupt or mixed-harness meta records are refused', () => {
  const dir = tmp();
  const meta = (harness) => JSON.stringify({ kind: 'meta', sha: 'x', trackedClean: true, untrackedSha256: 'u', harnessSha256: harness, freshEngine: true, observe: true });
  const file = (name, metaLines) => {
    const f = path.join(dir, name + '.jsonl');
    fs.writeFileSync(f, JSON.stringify({ taskId: 'a', bots: [] }) + '\n');
    fs.writeFileSync(path.join(dir, name + '.meta.jsonl'), metaLines.join('\n') + '\n');
    return f;
  };
  // (a) The only meta line is truncated: zero valid provenance records.
  assert.throws(() => readRows(file('trunc', ['{"kind":"meta",'])), /meta/);
  // (a2) An empty meta file likewise carries no provenance.
  const empty = file('empty', []); fs.writeFileSync(empty.replace(/\.jsonl$/, '') + '.meta.jsonl', '');
  assert.throws(() => readRows(empty), /meta/);
  // (b) A corrupt interior meta line invalidates the mixed-identity check.
  assert.throws(() => readRows(file('interior', [meta('h1'), '{"kind":"meta",', meta('h1')])), /meta/);
  // (c) A truncated final line after a valid record is a crashed append: tolerated.
  assert.doesNotThrow(() => readRows(file('tail', [meta('h1'), '{"kind":"meta",'])));
  // (d) Two harness revisions in one file are not one comparable run.
  assert.throws(() => readRows(file('mixed', [meta('h1'), meta('h2')])), /harness/);
  // (e) Base and candidate measured with different harnesses must not compare.
  const fa = file('A', [meta('h1')]), fb = file('B', [meta('h2')]);
  const r = spawnSync(process.execPath, [stats, '--base', fa, '--cand', fb, '--weapons', 'w', '--boot', '10'], { encoding: 'utf8' });
  assert.notEqual(r.status, 0, 'cross-harness comparison must be refused');
  assert.match(r.stderr, /harness/);
});

// External review round 2 (Devin 4858636500 / HeyDeer 4858844010): a crashed
// meta append leaves a truncated final .meta.jsonl line. Resume must recover
// it the same way as the result body (truncate the partial tail, refuse
// interior corruption) instead of appending onto the fragment, which strands
// a corrupt line mid-file on the next resume and makes stats refuse the file.
test('ext2 meta-tail: resume truncates a partial final meta line and refuses interior meta corruption', () => {
  const dir = tmp(), sched = path.join(dir, 's.json');
  const task = (id, w, seed) => ({ taskId: id, pairId: id, mode: 'turf', stageId: 'tidewater', seed, durationSec: 1,
    team0: [w, w, w, w], team1: ['shooter', 'shooter', 'shooter', 'shooter'] });
  fs.writeFileSync(sched, JSON.stringify({ tasks: [task('x', 's3-charger-long', 11), task('y', 's3-roller-wide', 12)] }));
  const run = (extra = []) => spawnSync(process.execPath, [bench, '--repo', repo, '--schedule', sched, '--out', path.join(dir, 'r.jsonl'), '--workers', '1', ...extra], { encoding: 'utf8' });
  const outFile = path.join(dir, 'r.jsonl');
  const metaFile = path.join(dir, 'r.meta.jsonl');
  assert.equal(run(['--only', 'x']).status, 0);
  fs.appendFileSync(metaFile, '{"kind":"meta",'); // crashed mid-append: partial final line, no newline
  assert.equal(run().status, 0, 'first resume after a truncated meta tail must succeed');
  assert.equal(run().status, 0, 'second resume must still succeed (no stranded corrupt interior line)');
  const metas = fs.readFileSync(metaFile, 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.equal(metas.length, 3, `every meta line must parse after recovery, got ${metas.length}`);
  assert.ok(metas.every(m => m.kind === 'meta'));
  assert.deepEqual([...readRows(outFile).keys()].sort(), ['x', 'y'], 'stats must accept the recovered file');
  // Interior meta corruption is refused before appending.
  const lines = fs.readFileSync(metaFile, 'utf8').trim().split('\n');
  fs.writeFileSync(metaFile, [lines[0], '{"kind":"meta",', ...lines.slice(1)].join('\n') + '\n');
  const bad = run();
  assert.notEqual(bad.status, 0, 'interior meta corruption must be refused');
  assert.match(bad.stderr, /meta/);
});

// External review round 2 (Devin 4858636147 / HeyDeer 4858844063): the CPU
// comparison paired rows by taskId alone, so a one-sided leg measured under
// different match conditions (seed/stage/roster) was reported as a shared
// task. CPU aggregation must assertSameMatch every shared taskId first;
// one-sided pairs remain allowed for CPU when conditions actually agree.
test('ext2 cpu-match: CPU shared taskIds must agree on match conditions', () => {
  const dir = tmp();
  const bot = (w, team, turf) => ({ weaponId: w, team, slot: 0, turf, splats: 1, deaths: 1, specials: 0, dmgTaken: 0, dmgDealt: 0, waterDeaths: 0,
    aliveTicks: 5400, idleTicks: 0, inkEmptyFireTicks: 0, enemyInkTicks: 0, fireTicks: 0, distTravelled: 0, cpuMs: 0 });
  const leg = (seed) => JSON.stringify({ taskId: 'mx:0:0:a', pairId: 'mx:0', mode: 'turf', stageId: 'kelpline', seed, requestedSec: 90,
    teams: [['w', 'w', 'w', 'w'], ['shooter', 'shooter', 'shooter', 'shooter']], winner: 0, ticksRun: 1000,
    cpu: { botMs: 1000, tickMs: 1000, wallMs: 1, rssMB: 10, heapMB: 5 }, bots: [bot('w', 0, 100), bot('shooter', 1, 200)] }) + '\n';
  const fa = path.join(dir, 'A.jsonl'), fb = path.join(dir, 'B.jsonl'), out = path.join(dir, 'o');
  const run = () => spawnSync(process.execPath, [stats, '--base', fa, '--cand', fb, '--weapons', 'w', '--boot', '10', '--out', out], { encoding: 'utf8' });
  // Same taskId, different seed, incomplete pair on both sides: refuse.
  fs.writeFileSync(fa, leg(11)); fs.writeFileSync(fb, leg(99));
  let r = run();
  assert.notEqual(r.status, 0, 'CPU comparison of different matches under one taskId must be refused');
  assert.match(r.stderr, /unpaired rows/);
  // Same conditions, still one-sided: CPU sharing stays allowed.
  fs.writeFileSync(fb, leg(11));
  r = run();
  assert.equal(r.status, 0, r.stderr);
  const report = JSON.parse(fs.readFileSync(out + '.json', 'utf8'));
  assert.equal(report.candidates[0].sharedTasks, 1, 'agreeing one-sided leg still counts as a shared CPU task');
});

// External review round 2 (HeyDeer 4858844028): resume match identity must
// include subjectTeam and pairId. Correcting only those schedule fields used
// to leave stale rows marked done, so --subject silently aggregated the old
// team on both sides.
test('ext2 matchid: resume refuses changed subjectTeam or pairId under the same taskId', () => {
  const dir = tmp(), sched = path.join(dir, 's.json');
  const mk = (subjectTeam, pairId) => ({ tasks: [{ taskId: 'x', pairId, subjectTeam, mode: 'turf', stageId: 'tidewater', seed: 11, durationSec: 1,
    team0: ['charger', 'charger', 'charger', 'charger'], team1: ['shooter', 'shooter', 'shooter', 'shooter'] }] });
  const run = () => spawnSync(process.execPath, [bench, '--repo', repo, '--schedule', sched, '--out', path.join(dir, 'r.jsonl'), '--workers', '1'], { encoding: 'utf8' });
  fs.writeFileSync(sched, JSON.stringify(mk(1, 'p0')));
  assert.equal(run().status, 0);
  const row = JSON.parse(fs.readFileSync(path.join(dir, 'r.jsonl'), 'utf8').trim());
  assert.equal(row.subjectTeam, 1); assert.equal(row.pairId, 'p0');
  fs.writeFileSync(sched, JSON.stringify(mk(0, 'p0'))); // only the subject side corrected
  let r = run();
  assert.notEqual(r.status, 0, 'changed subjectTeam must not reuse the stale row');
  assert.match(r.stderr, /different schedule/);
  fs.writeFileSync(sched, JSON.stringify(mk(1, 'p9'))); // only the pair assignment corrected
  r = run();
  assert.notEqual(r.status, 0, 'changed pairId must not reuse the stale row');
  assert.match(r.stderr, /different schedule/);
  fs.writeFileSync(sched, JSON.stringify(mk(1, 'p0'))); // identical schedule resumes cleanly
  assert.equal(run().status, 0);
});

// External review round 2 (HeyDeer 4858844100): --verify-observer left its
// verify-noobs outputs next to --out. Inside the measured checkout those
// untracked files enter the next sourceIdentity, so the same measurement
// refuses to resume itself. Verify outputs must live outside the checkout.
test('ext2 verify-tmp: --verify-observer leaves no verify outputs beside --out', () => {
  const dir = tmp(), sched = path.join(dir, 's.json');
  fs.writeFileSync(sched, JSON.stringify({ tasks: [{ taskId: 'x', pairId: 'x', mode: 'turf', stageId: 'tidewater', seed: 11, durationSec: 1,
    team0: ['charger', 'charger', 'charger', 'charger'], team1: ['shooter', 'shooter', 'shooter', 'shooter'] }] }));
  const r = spawnSync(process.execPath, [bench, '--repo', repo, '--schedule', sched, '--out', path.join(dir, 'r.jsonl'), '--workers', '1', '--verify-observer'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /verify-observer.*PASS/);
  assert.ok(!fs.existsSync(path.join(dir, 'r.verify-noobs.jsonl')), 'verify result must not be left beside --out');
  assert.ok(!fs.existsSync(path.join(dir, 'r.verify-noobs.meta.jsonl')), 'verify meta must not be left beside --out');
});

// External review round 2 (Kilo 4859744307): a present .meta.jsonl without
// harnessSha256 (legacy files predating the field) used to compare silently
// against any harness. Unknown provenance must be refused unless the caller
// explicitly opts in with BOT_AB_ALLOW_UNVERIFIED=1.
test('ext2 harness-absent: meta without harnessSha256 is refused unless opted in', () => {
  const dir = tmp();
  const file = (name, meta) => {
    const f = path.join(dir, name + '.jsonl');
    fs.writeFileSync(f, JSON.stringify({ taskId: 'a', bots: [] }) + '\n');
    fs.writeFileSync(path.join(dir, name + '.meta.jsonl'), JSON.stringify(meta) + '\n');
    return f;
  };
  const base = { kind: 'meta', sha: 'x', trackedClean: true, untrackedSha256: 'u', freshEngine: true, observe: true }; // no harnessSha256
  const cand = { ...base, harnessSha256: 'h1' };
  const fa = file('A', base), fb = file('B', cand);
  const run = (allow) => spawnSync(process.execPath, [stats, '--base', fa, '--cand', fb, '--weapons', 'w', '--boot', '10'],
    { encoding: 'utf8', env: { ...process.env, BOT_AB_ALLOW_UNVERIFIED: allow ? '1' : '0' } });
  let r = run(false);
  assert.notEqual(r.status, 0, 'harness-less meta must not silently pass comparison');
  assert.match(r.stderr, /harnessSha256/);
  r = run(true);
  assert.equal(r.status, 0, `explicit opt-in must allow synthetic legacy files: ${r.stderr}`);
  assert.match(r.stderr, /WARNING.*harnessSha256/);
});

// External review round 2 (HeyDeer 4858844076): the ext H8 happy path used
// team-less rows that pairShapeError dropped before aggregation, so it
// passed even if both legs were excluded. Use a valid side-swapped pair with
// the same weapon on BOTH teams at different scores, and assert the output
// contains only the subject team's values (turfB 200 = (100+300)/2, not the
// both-teams mean 571.75).
test('ext2 subject-values: --subject aggregates only the subject team of a valid swapped pair', () => {
  const dir = tmp();
  const bot = (w, team, turf) => ({ weaponId: w, team, slot: 0, turf, splats: 1, deaths: 1, specials: 0, dmgTaken: 0, dmgDealt: 0, waterDeaths: 0,
    aliveTicks: 5400, idleTicks: 0, inkEmptyFireTicks: 0, enemyInkTicks: 0, fireTicks: 0, distTravelled: 0, cpuMs: 0 });
  const A = [['w', 'w', 'w', 'w'], ['shooter', 'shooter', 'shooter', 'shooter']];
  const leg = (sfx, teams, subjTurf, otherTurf, shTeam) => JSON.stringify({ taskId: `p0:${sfx}`, pairId: 'p0', mode: 'turf', stageId: 'kelpline', seed: 3, requestedSec: 90,
    teams, winner: 0, ticksRun: 1000, subjectTeam: 0,
    bots: [bot('w', 0, subjTurf), bot('w', 1, otherTurf), bot('shooter', shTeam, 200)] }) + '\n';
  const file = (name, subjA, subjB) => {
    const f = path.join(dir, name + '.jsonl');
    fs.writeFileSync(f, leg('a', A, subjA, 999, 1) + leg('b', [A[1], A[0]], subjB, 888, 0));
    return f;
  };
  const fa = file('A', 100, 300), fb = file('B', 110, 330);
  const run = (subject) => {
    const out = path.join(dir, subject ? 'subj' : 'all');
    const r = spawnSync(process.execPath, [stats, '--base', fa, '--cand', fb, '--weapons', 'w', '--boot', '10', '--out', out, ...(subject ? ['--subject'] : [])], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(fs.readFileSync(out + '.json', 'utf8')).candidates[0].rows.find(x => x.weapon === 'w');
  };
  const subj = run(true);
  assert.equal(subj.pairs, 1, 'the swapped pair must actually be aggregated, not dropped');
  assert.equal(subj.turfB, 200, `subject-only base turf, got ${subj.turfB}`);
  assert.equal(subj.turfC, 220, `subject-only candidate turf, got ${subj.turfC}`);
  const all = run(false);
  assert.equal(all.turfB, 571.75, 'fixture sensitivity: without --subject both teams are aggregated');
});

// External review round 3 (CodeRabbit 4860547035): resume must not mutate
// the result file before provenance validation passes. Previously the
// partial-tail truncation (and newline repair) ran during the result scan,
// so a resume rejected for a capture-mode mismatch still truncated the file.
test('ext3 defer-truncate: a rejected resume leaves the result file byte-identical', () => {
  const dir = tmp(), sched = path.join(dir, 's.json');
  fs.writeFileSync(sched, JSON.stringify({ tasks: [{ taskId: 'x', pairId: 'x', mode: 'turf', stageId: 'tidewater', seed: 11, durationSec: 1,
    team0: ['charger', 'charger', 'charger', 'charger'], team1: ['shooter', 'shooter', 'shooter', 'shooter'] }] }));
  const out = path.join(dir, 'r.jsonl');
  const run = (extra = []) => spawnSync(process.execPath, [bench, '--repo', repo, '--schedule', sched, '--out', out, '--workers', '1', ...extra], { encoding: 'utf8' });
  assert.equal(run().status, 0);
  fs.appendFileSync(out, '{"taskId":"x","bo'); // crashed mid-append: partial tail, no newline
  const before = fs.readFileSync(out);
  const bad = run(['--no-observe']); // capture mode differs from the recorded observed run
  assert.notEqual(bad.status, 0, 'mixed capture modes must be refused');
  assert.match(bad.stderr, /different source identity|new --out/);
  assert.ok(fs.readFileSync(out).equals(before), 'rejected resume must not truncate or newline-repair the result file');
  // A valid resume still recovers the tail and completes.
  assert.equal(run().status, 0);
  assert.deepEqual([...readRows(out).keys()], ['x']);
});

// External review round 3 (HeyDeer 4860854294 / CodeRabbit 4860547086): if
// only the result JSONL survives (receipt lost), resume must not reuse its
// rows and stamp them with the current receipt — stats would then treat old
// rows as measured by the current source/harness. Refuse when reusable rows
// exist without a valid receipt; a new/empty output stays allowed.
test('ext3 receipt-required: resume refuses reusable rows whose .meta.jsonl is missing', () => {
  const dir = tmp(), sched = path.join(dir, 's.json');
  fs.writeFileSync(sched, JSON.stringify({ tasks: [{ taskId: 'x', pairId: 'x', mode: 'turf', stageId: 'tidewater', seed: 11, durationSec: 1,
    team0: ['charger', 'charger', 'charger', 'charger'], team1: ['shooter', 'shooter', 'shooter', 'shooter'] }] }));
  const out = path.join(dir, 'r.jsonl'), meta = path.join(dir, 'r.meta.jsonl');
  const run = (o, extra = []) => spawnSync(process.execPath, [bench, '--repo', repo, '--schedule', sched, '--out', o, '--workers', '1', ...extra], { encoding: 'utf8' });
  assert.equal(run(out).status, 0);
  fs.unlinkSync(meta); // operator copies partial results without the receipt
  const bad = run(out);
  assert.notEqual(bad.status, 0, 'rows of unknown provenance must not be reused');
  assert.match(bad.stderr, /unknown provenance|missing/);
  assert.ok(!fs.existsSync(meta), 'refused resume must not stamp a fresh receipt onto orphaned rows');
  // A brand-new output (no pre-existing rows) is still allowed.
  assert.equal(run(path.join(dir, 'fresh.jsonl')).status, 0);
  // An existing but empty result file (no reusable rows) is still allowed.
  const empty = path.join(dir, 'empty.jsonl');
  fs.writeFileSync(empty, '');
  assert.equal(run(empty).status, 0);
});

// External review round 3 (HeyDeer 4860854305): --mirror feeds the fixed
// denominator, but its harness was never compared with --base, so a mirror
// measured by another harness silently normalized the comparison.
test('ext3 mirror-harness: --mirror harness must match --base harness', () => {
  const dir = tmp();
  const meta = (harness) => JSON.stringify({ kind: 'meta', sha: 'x', trackedClean: true, untrackedSha256: 'u', harnessSha256: harness, freshEngine: true, observe: true });
  const file = (name, harness, bots) => {
    const f = path.join(dir, name + '.jsonl');
    fs.writeFileSync(f, JSON.stringify({ taskId: 'a', bots }) + '\n');
    fs.writeFileSync(path.join(dir, name + '.meta.jsonl'), meta(harness) + '\n');
    return f;
  };
  const fa = file('A', 'h1', []), fb = file('B', 'h1', []);
  const shooterBot = { weaponId: 'shooter', team: 0, slot: 0, turf: 200 };
  const run = (mirror, allow) => spawnSync(process.execPath, [stats, '--base', fa, '--cand', fb, '--mirror', mirror, '--weapons', 'w', '--boot', '10'],
    { encoding: 'utf8', env: { ...process.env, BOT_AB_ALLOW_UNVERIFIED: allow ? '1' : '0' } });
  let r = run(file('M', 'h2', [shooterBot]), false);
  assert.notEqual(r.status, 0, 'mirror from another harness must be refused');
  assert.match(r.stderr, /mirror/);
  assert.match(r.stderr, /harness/);
  r = run(file('M', 'h1', [shooterBot]), false);
  assert.equal(r.status, 0, `matching mirror harness must be accepted: ${r.stderr}`);
});

// External review round 3 (CodeRabbit 4860547114): a receipt holding only
// {"kind":"meta"} — or a harness hash but none of the other identity/capture
// fields the runner writes — must not pass provenance. The harness-only
// short-circuit in make-up receipts bypassed source/freshness checks.
test('ext3 receipt-fields: meta records must carry the required identity fields', () => {
  const dir = tmp();
  const file = (name, metaLine) => {
    const f = path.join(dir, name + '.jsonl');
    fs.writeFileSync(f, JSON.stringify({ taskId: 'a', bots: [] }) + '\n');
    fs.writeFileSync(path.join(dir, name + '.meta.jsonl'), metaLine + '\n');
    return f;
  };
  const run = (fa, fb) => spawnSync(process.execPath, [stats, '--base', fa, '--cand', fb, '--weapons', 'w', '--boot', '10'],
    { encoding: 'utf8', env: { ...process.env, BOT_AB_ALLOW_UNVERIFIED: '0' } });
  // Harness present but sha/trackedClean/freshEngine/observe absent: refuse.
  const bare = (h) => JSON.stringify({ kind: 'meta', harnessSha256: h });
  let r = run(file('A', bare('h1')), file('B', bare('h1')));
  assert.notEqual(r.status, 0, 'receipt without identity fields must be refused');
  assert.match(r.stderr, /identity field|sha|freshEngine|observe/);
  // Kind-only receipt: likewise refused (never "compatible by omission").
  r = run(file('A', '{"kind":"meta"}'), file('B', '{"kind":"meta"}'));
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /identity field|harnessSha256/);
  // A complete runner-style receipt still passes.
  const full = (h) => JSON.stringify({ kind: 'meta', sha: 'x', trackedClean: true, untrackedSha256: 'u', harnessSha256: h, freshEngine: true, observe: true });
  r = run(file('A', full('h1')), file('B', full('h1')));
  assert.equal(r.status, 0, r.stderr);
});

// External review round 3 (HeyDeer 4860854320): when --verify-observer fails
// (rerun error or outcome mismatch), the mkdtemp directory must still be
// removed — previously every failed attempt leaked another bot-ab-verify-*
// directory under os.tmpdir().
test('ext3 verify-cleanup: temp dir is removed even when verification fails', () => {
  const dir = tmp(), sched = path.join(dir, 's.json'), tdir = tmp();
  fs.writeFileSync(sched, JSON.stringify({ tasks: [{ taskId: 'x', pairId: 'x', mode: 'turf', stageId: 'tidewater', seed: 11, durationSec: 1,
    team0: ['charger', 'charger', 'charger', 'charger'], team1: ['shooter', 'shooter', 'shooter', 'shooter'] }] }));
  const out = path.join(dir, 'r.jsonl');
  const run = (extra = [], env = {}) => spawnSync(process.execPath, [bench, '--repo', repo, '--schedule', sched, '--out', out, '--workers', '1', ...extra],
    { encoding: 'utf8', env: { ...process.env, ...env } });
  assert.equal(run().status, 0);
  // Tamper the observed turf so the no-observe rerun deterministically
  // disagrees and the comparison assert fires.
  const row = JSON.parse(fs.readFileSync(out, 'utf8').trim());
  row.bots[0].turf += 1000;
  fs.writeFileSync(out, JSON.stringify(row) + '\n');
  const leftovers = () => fs.readdirSync(tdir).filter(n => n.startsWith('bot-ab-verify-')).length;
  assert.equal(leftovers(), 0);
  const bad = run(['--verify-observer'], { TMPDIR: tdir });
  assert.notEqual(bad.status, 0, 'tampered outcome must fail verification');
  assert.match(bad.stderr, /observer changed outcome/);
  assert.equal(leftovers(), 0, 'failed verification must not leak its temp directory');
});
