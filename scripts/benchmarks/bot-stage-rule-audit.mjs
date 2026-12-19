#!/usr/bin/env node
// Stage x rule bot audit: runs 4v4 bot matches over several stages and rules,
// logs movement and results per bot, and flags anomalies automatically
// (stuck in place, never leaving the home side, camping at spawn, deaths with
// no enemy credit, objective ignored, no objective progress) on top of the
// existing --trace counters (bot-trace.mjs, bot-motion-audit.mjs).
//
// Read-only: does not change product AI. Reuses the 4v4 harness engine boot
// and its traced match loop; samples actors through the per-bot
// stabilizeBotForm call the loop makes every tick.
//
// Usage:
//   node scripts/benchmarks/bot-stage-rule-audit.mjs --stages tidewater,native:scorch \
//     --modes turf,zones,tower,rainmaker,clams --seeds 2 --seconds 90 --workers 4 --out /tmp/audit
//   node scripts/benchmarks/bot-stage-rule-audit.mjs --analyze /tmp/audit
// Native stages need `git lfs pull --include="native-prebuilt/<id>/*"` first.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SAMPLE_TICKS = 30;            // 0.5 s
const STUCK_WINDOW = 10;            // samples (5 s)
const STUCK_DIST = 1.5;             // m moved in the window
const OBJ_RADIUS = 6;               // m (xz) to count as "at the objective"
const SPAWN_RADIUS = 5;             // m around own pad
const SPAWN_GRACE_SEC = 6;          // after a respawn, standing at the pad is expected
const ALL_MODES = ['turf', 'zones', 'tower', 'rainmaker', 'clams'];

const r2 = (n) => Math.round(n * 100) / 100;
const xyz = (p) => (Array.isArray(p) ? { x: p[0], y: p[1], z: p[2] } : p ? { x: p.x, y: p.y, z: p.z } : null);

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- sampler
function objectivePoints(ranked) {
  const rule = ranked?.rule;
  if (!rule) return [];
  const st = rule.state || {};
  if (ranked.mode === 'zones') return (ranked.stage?.zones || []).map((z) => xyz(z.center)).filter(Boolean);
  if (ranked.mode === 'tower') return st.position ? [xyz(st.position)] : [];
  if (ranked.mode === 'rainmaker') return st.pos ? [xyz(st.pos)] : [];
  return [];
}

function createSampler(f) {
  const { G } = f;
  let m = null;
  const id = (a) => a.nid;

  function begin() {
    const actors = [...G.actors];
    const pads = (G.level.spawnPads || []).map(xyz);
    const ranked = G.match.ranked || null;
    m = {
      match: G.match, actors, pads, ranked, lastTick: -1,
      teamSplats: [0, 0], splatTicks: [[], []],
      objTicks: 0, objPresence: [0, 0], objOwn: [0, 0], objContest: 0,
      events: {},
      per: actors.map((a) => ({
        a, ring: [], alive: a.alive, lastSpawnT: 0, deathsSeen: 0,
        samples: 0, homeSamples: 0, maxAdvance: -Infinity, advSum: 0,
        spawnCamp: 0, stuck: 0, stuckObj: 0, stuckCells: {}, deathRecs: [],
        objSamples: 0, modes: {}, lastSplat: null, wallCells: {},
      })),
    };
    // Record who and what splatted each actor (Actor.splat(attacker, cause)).
    m.per.forEach((s) => {
      const a = s.a, orig = a.splat;
      if (typeof orig !== 'function' || a.__auditSplat) return;
      a.__auditSplat = true;
      a.splat = function (attacker, cause) {
        s.lastSplat = { by: attacker?.nid ?? null, byTeam: attacker?.team ?? null, cause: String(cause ?? '') };
        return orig.apply(this, arguments);
      };
    });
    if (ranked && typeof G.match.playRankedEvents === 'function' && !G.match.__auditWrapped) {
      const orig = G.match.playRankedEvents.bind(G.match);
      G.match.playRankedEvents = (events) => {
        for (const e of events || []) {
          if (!e?.kind || e.kind === 'special-gain') continue;
          const k = `${e.kind}${e.team === 0 || e.team === 1 ? `:t${e.team}` : ''}`;
          m.events[k] = (m.events[k] || 0) + 1;
        }
        return orig(events);
      };
      G.match.__auditWrapped = true;
    }
  }

  function advance(a) {
    const p = m.pads[a.team], q = m.pads[1 - a.team];
    if (!p || !q) return 0;
    const ax = q.x - p.x, az = q.z - p.z, L2 = ax * ax + az * az || 1;
    return ((a.pos.x - p.x) * ax + (a.pos.z - p.z) * az) / L2; // 0 = own pad, 1 = enemy pad
  }

  function perTick(tick) {
    // team splat totals and objective presence, once per tick
    for (const t of [0, 1]) {
      const s = m.actors.filter((a) => a.team === t).reduce((n, a) => n + Number(a.stats?.splats || 0), 0);
      if (s !== m.teamSplats[t]) { m.teamSplats[t] = s; m.splatTicks[t].push(tick); }
    }
    const pts = objectivePoints(m.ranked);
    if (pts.length) {
      m.objTicks++;
      const near = [0, 0];
      for (const a of m.actors) {
        if (!a.alive) continue;
        for (const o of pts) if (Math.hypot(a.pos.x - o.x, a.pos.z - o.z) < OBJ_RADIUS) { near[a.team]++; break; }
      }
      if (near[0]) m.objPresence[0]++;
      if (near[1]) m.objPresence[1]++;
      if (near[0] && near[1]) m.objContest++;
      const st = m.ranked.rule?.state || {};
      if (m.ranked.mode === 'zones') for (const t of [0, 1]) { if ((st.zones || []).some((z) => z.team === t)) m.objOwn[t]++; }
      if (m.ranked.mode === 'tower') for (const t of [0, 1]) { if ((st.riders?.[t] || 0) > 0) m.objOwn[t]++; }
      if (m.ranked.mode === 'rainmaker' && (st.carrierTeam === 0 || st.carrierTeam === 1)) m.objOwn[st.carrierTeam]++;
    }
  }

  function onObjective(a) {
    if (m.ranked?.mode === 'zones') {
      // A zone is a rectangle (size [x, z]); standing anywhere on it, plus 1 m, counts.
      for (const z of m.ranked.stage?.zones || []) {
        const c = xyz(z.center), w = (z.size?.[0] || 8) / 2 + 1, d = (z.size?.[1] || 8) / 2 + 1;
        if (c && Math.abs(a.pos.x - c.x) < w && Math.abs(a.pos.z - c.z) < d) return true;
      }
      return false;
    }
    for (const o of objectivePoints(m.ranked)) if (Math.hypot(a.pos.x - o.x, a.pos.z - o.z) < OBJ_RADIUS) return true;
    if (m.ranked?.mode === 'clams') {
      const st = m.ranked.rule?.state;
      // Both baskets: the one this team attacks (_goal(team)) and the one it defends.
      for (const team of [a.team, 1 - a.team]) {
        const goal = m.ranked.rule?._goal?.(team);
        const g = xyz(goal?.pos || goal?.position || goal);
        if (g && Number.isFinite(g.x) && Math.hypot(a.pos.x - g.x, a.pos.z - g.z) < OBJ_RADIUS) return true;
      }
      void st;
    }
    return false;
  }

  function sample(i, tick) {
    const s = m.per[i], a = s.a, b = a.bot;
    const now = tick / 60;
    if (s.alive && !a.alive) {
      s.deathRecs.push({ tick, x: r2(a.pos.x), y: r2(a.pos.y), z: r2(a.pos.z), mode: String(b?.mode || ''), sj: !!a.superJumpState, ...(s.lastSplat || {}) });
      s.lastSplat = null;
      s.ring.length = 0;
    }
    if (!s.alive && a.alive) { s.lastSpawnT = now; s.ring.length = 0; }
    s.alive = a.alive;
    // Pushing into a wall (same test as bot-motion-audit wallPushTicks), by spot.
    if (a.alive && !a.superJumpState && a.contacts?.wall) {
      const mv = a.intent?.move;
      if (mv && Math.hypot(mv.x || 0, mv.z || 0) > 0.2 && Math.hypot(a.vel?.x || 0, a.vel?.z || 0) < 0.5) {
        const key = `${Math.round(a.pos.x / 2) * 2},${Math.round(a.pos.y)},${Math.round(a.pos.z / 2) * 2}|${String(b?.mode || 'none')}`;
        s.wallCells[key] = (s.wallCells[key] || 0) + 1;
      }
    }
    if (tick % SAMPLE_TICKS !== 0 || !a.alive || a.superJumpState) return;
    const mode = String(b?.mode || 'none');
    s.modes[mode] = (s.modes[mode] || 0) + 1;
    s.samples++;
    const adv = advance(a);
    s.advSum += adv;
    if (adv < 0.4) s.homeSamples++;
    if (adv > s.maxAdvance) s.maxAdvance = adv;
    const pad = m.pads[a.team];
    if (pad && now - s.lastSpawnT > SPAWN_GRACE_SEC && Math.hypot(a.pos.x - pad.x, a.pos.z - pad.z) < SPAWN_RADIUS) s.spawnCamp++;
    const onObj = onObjective(a);
    if (onObj) s.objSamples++;
    const fighting = b?.mode === 'fight' && !!b?.target;
    s.ring.push({ x: a.pos.x, y: a.pos.y, z: a.pos.z, fighting });
    if (s.ring.length > STUCK_WINDOW) s.ring.shift();
    if (s.ring.length === STUCK_WINDOW && !s.ring.some((r) => r.fighting) && !a.specialActive) {
      const o = s.ring[0];
      const far = s.ring.reduce((d, r) => Math.max(d, Math.hypot(r.x - o.x, r.z - o.z)), 0);
      if (far < STUCK_DIST) {
        if (onObj) s.stuckObj++;
        else {
          s.stuck++;
          const key = `${Math.round(a.pos.x / 3) * 3},${Math.round(a.pos.y)},${Math.round(a.pos.z / 3) * 3}|${mode}`;
          s.stuckCells[key] = (s.stuckCells[key] || 0) + 1;
        }
      }
    }
  }

  return {
    hook(orig) {
      return function auditedStabilize(actor, dt, handled) {
        const r = orig.apply(this, arguments);
        try {
          if (!m || m.match !== G.match) begin();
          const tick = Math.round(G.time * 60);
          if (tick !== m.lastTick) { m.lastTick = tick; perTick(tick); }
          const i = m.actors.indexOf(actor);
          if (i >= 0) sample(i, tick);
        } catch (err) {
          if (!m.err) m.err = String(err?.stack || err);
        }
        return r;
      };
    },
    finish() {
      const out = {
        err: m?.err || null,
        objective: m?.objTicks ? {
          presence: m.objPresence.map((n) => r2(n / m.objTicks)),
          own: m.objOwn.map((n) => r2(n / m.objTicks)),
          contested: r2(m.objContest / m.objTicks),
        } : null,
        events: m?.events || {},
        per: (m?.per || []).map((s) => {
          const enemyTicks = m.splatTicks[1 - s.a.team];
          const deaths = s.deathRecs.map((d) => ({ ...d, credited: 'byTeam' in d ? d.byTeam === 1 - s.a.team : enemyTicks.some((t) => Math.abs(t - d.tick) <= 3) }));
          return {
            samples: s.samples,
            homeShare: s.samples ? r2(s.homeSamples / s.samples) : null,
            meanAdvance: s.samples ? r2(s.advSum / s.samples) : null,
            maxAdvance: Number.isFinite(s.maxAdvance) ? r2(s.maxAdvance) : null,
            spawnCampSec: r2(s.spawnCamp * SAMPLE_TICKS / 60),
            stuckSec: r2(s.stuck * SAMPLE_TICKS / 60),
            stuckOnObjSec: r2(s.stuckObj * SAMPLE_TICKS / 60),
            stuckCells: s.stuckCells,
            wallCells: Object.fromEntries(Object.entries(s.wallCells).filter(([, n]) => n >= 30)),
            objShare: s.samples ? r2(s.objSamples / s.samples) : null,
            modes: s.modes,
            deaths,
          };
        }),
      };
      m = null;
      return out;
    },
  };
}

// ---------------------------------------------------------------- child: run tasks
async function runChild(taskFile, outFile) {
  const harness = await import(pathToFileURL(path.join(ROOT, 'scripts/benchmarks/bot-validation-harness.mjs')).href);
  const tasks = JSON.parse(fs.readFileSync(taskFile, 'utf8'));
  for (const task of tasks) {
    const t0 = Date.now();
    let row;
    try {
      const { f, stageCache } = await harness.bootEngine(ROOT);
      const sampler = createSampler(f);
      f.stabilizeBotForm = sampler.hook(f.stabilizeBotForm);
      const res = await harness.runMatchTraced(f, stageCache, task);
      const extra = sampler.finish();
      row = {
        id: task.id, stage: task.stage, mode: task.mode, seed: task.seed, durationSec: task.durationSec,
        ticksRun: res.ticksRun, teams: res.teams, teamOwnedCells: res.teamOwnedCells, winnerTeam: res.winnerTeam,
        ranked: res.ranked, reason: null, objective: extra.objective, events: extra.events, samplerErr: extra.err,
        wallSec: r2((Date.now() - t0) / 1000),
        actors: res.actors.map((a, i) => {
          const tr = a.trace || {};
          return {
            weaponId: a.weaponId, family: a.family, team: a.team, turf: a.engineStatsTurf,
            splats: a.splats, deaths: a.deaths, specials: a.specials, aliveTicks: a.aliveTicks,
            ev: tr.events || null, paint: tr.paintBreakdown || null,
            motion: tr.motion ? Object.fromEntries(Object.entries(tr.motion).filter(([k]) => k !== 'byMode' && k !== 'ctx')) : null,
            motionCtxTop: tr.motion?.ctx ? Object.entries(tr.motion.ctx).sort((x, y) => y[1] - x[1]).slice(0, 6) : null,
            audit: extra.per[i],
          };
        }),
      };
    } catch (err) {
      row = { id: task.id, stage: task.stage, mode: task.mode, seed: task.seed, error: String(err?.stack || err).slice(0, 2000) };
    }
    fs.appendFileSync(outFile, JSON.stringify(row) + '\n');
    process.stderr.write(`[audit] ${task.id} ${row.error ? 'ERROR' : 'ok'} ${r2((Date.now() - t0) / 1000)}s\n`);
  }
}

// ---------------------------------------------------------------- main: schedule
async function buildTasks({ stages, modes, seeds, seconds }) {
  const { MAIN_WEAPON_CATALOG } = await import(pathToFileURL(path.join(ROOT, 'patches/splatoon3/runtime/main-weapon-catalog-data.mjs')).href);
  const weapons = MAIN_WEAPON_CATALOG.records.map((r) => r.id).sort();
  let ruleStatus = null;
  try {
    const lib = await import(pathToFileURL(path.join(ROOT, 'scripts/benchmarks/lib/native-prebuilt-stage.mjs')).href);
    ruleStatus = await lib.loadNativeRuleStatus(ROOT);
  } catch { /* fallback stages only */ }
  const tasks = [];
  const skipped = [];
  let k = 0;
  for (const stage of stages) {
    for (const mode of modes) {
      if (stage.startsWith('native:') && ruleStatus && ruleStatus(stage.slice(7), mode)?.supported === false) { skipped.push(`${stage}/${mode}`); continue; }
      for (let s = 0; s < seeds; s++) {
        const seed = 7000 + 97 * k + 13 * s; k++;
        const rnd = mulberry32(seed);
        // Deal the catalog so every weapon shows up across the run.
        const lineup = Array.from({ length: 8 }, () => weapons[Math.floor(rnd() * weapons.length)]);
        tasks.push({ id: `${stage.replace(':', '-')}.${mode}.s${s}`, stage, stageId: stage, mode, seed, flip: 0, durationSec: seconds, team0: lineup.slice(0, 4), team1: lineup.slice(4) });
      }
    }
  }
  return { tasks, skipped };
}

async function runMain(o) {
  fs.mkdirSync(o.out, { recursive: true });
  // A new run reports only its own matches (--analyze still re-reads a directory).
  for (const f of fs.readdirSync(o.out)) if (/^(rows|tasks)\.\d+\.(jsonl|json)$/.test(f)) fs.rmSync(path.join(o.out, f));
  const { tasks, skipped } = await buildTasks(o);
  if (skipped.length) console.error(`[audit] skipped unsupported: ${skipped.join(', ')}`);
  // Spread heavy native stages across workers.
  tasks.sort((a, b) => a.mode.localeCompare(b.mode) || a.id.localeCompare(b.id));
  const shards = Array.from({ length: o.workers }, () => []);
  tasks.forEach((t, i) => shards[i % o.workers].push(t));
  const t0 = Date.now();
  await Promise.all(shards.map((shard, i) => new Promise((resolve, reject) => {
    if (!shard.length) return resolve();
    const tf = path.join(o.out, `tasks.${i}.json`);
    fs.writeFileSync(tf, JSON.stringify(shard));
    const p = spawn(process.execPath, ['--experimental-vm-modules', '--no-warnings', __filename, '--child', tf, '--child-out', path.join(o.out, `rows.${i}.jsonl`)], { stdio: ['ignore', 'inherit', 'inherit'] });
    p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`shard ${i} exited ${code}`))));
  })));
  console.error(`[audit] ${tasks.length} matches in ${Math.round((Date.now() - t0) / 1000)}s -> ${o.out}`);
  analyze(o.out);
}

// ---------------------------------------------------------------- analyze
function readRows(dir) {
  const rows = [];
  for (const f of fs.readdirSync(dir).filter((x) => /^rows\.\d+\.jsonl$/.test(x))) {
    for (const line of fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) if (line.trim()) rows.push(JSON.parse(line));
  }
  return rows.sort((a, b) => a.id.localeCompare(b.id));
}

function group(list, keyFn) {
  const g = new Map();
  for (const x of list) { const k = keyFn(x); if (!g.has(k)) g.set(k, []); g.get(k).push(x); }
  return g;
}
const sum = (l, f) => l.reduce((n, x) => n + (Number(f(x)) || 0), 0);
const mean = (l, f) => (l.length ? sum(l, f) / l.length : 0);

export function analyze(dir) {
  const rows = readRows(dir);
  const errors = rows.filter((r) => r.error);
  const ok = rows.filter((r) => !r.error);
  const bots = ok.flatMap((r) => r.actors.map((a) => ({ ...a, stage: r.stage, mode: r.mode, match: r.id, sec: r.ticksRun / 60 })));
  const flags = [];
  const add = (kind, where, detail, weight = 1) => flags.push({ kind, where, detail, weight });

  // 1. stuck off-objective, clustered by spot (same spot in several matches/bots = map/nav issue)
  const spots = new Map();
  for (const b of bots) for (const [key, n] of Object.entries(b.audit?.stuckCells || {})) {
    const [cell, mode] = key.split('|');
    const k = `${b.stage} @${cell}`;
    const s = spots.get(k) || { sec: 0, bots: new Set(), modes: {}, weapons: new Set(), matches: new Set() };
    s.sec += n * SAMPLE_TICKS / 60; s.bots.add(`${b.match}#${b.team}${b.weaponId}`); s.matches.add(b.match); s.weapons.add(b.weaponId);
    s.modes[mode] = (s.modes[mode] || 0) + n;
    spots.set(k, s);
  }
  for (const [k, s] of [...spots].sort((x, y) => y[1].sec - x[1].sec)) {
    if (s.sec >= 8 && s.matches.size >= 2) add('stuck-spot', k, `${r2(s.sec)}s, ${s.bots.size} bots in ${s.matches.size} matches, brain=${JSON.stringify(s.modes)}, weapons=${[...s.weapons].slice(0, 4).join('/')}`, s.sec);
  }
  for (const b of bots) if ((b.audit?.stuckSec || 0) >= 15) add('stuck-bot', `${b.stage} ${b.mode} ${b.weaponId}`, `${b.audit.stuckSec}s not moving off objective (${b.match})`, b.audit.stuckSec);

  // 1b. pushing into the same wall spot in several matches (ticks, >= 0.5 s per bot)
  const walls = new Map();
  for (const b of bots) for (const [key, n] of Object.entries(b.audit?.wallCells || {})) {
    const [cell, mode] = key.split('|');
    const k = `${b.stage} @${cell}`;
    const w = walls.get(k) || { sec: 0, matches: new Set(), modes: {}, weapons: new Set() };
    w.sec += n / 60; w.matches.add(b.match); w.weapons.add(b.weaponId); w.modes[mode] = (w.modes[mode] || 0) + n;
    walls.set(k, w);
  }
  for (const [k, w] of [...walls].sort((x, y) => y[1].sec - x[1].sec).slice(0, 12)) {
    if (w.sec >= 3 && w.matches.size >= 2) add('wall-spot', k, `${r2(w.sec)}s pushing into a wall in ${w.matches.size} matches, brain=${JSON.stringify(w.modes)}, weapons=${[...w.weapons].slice(0, 4).join('/')}`, w.sec);
  }

  // 2. never leaves home side / camps at spawn
  for (const b of bots) {
    const a = b.audit; if (!a?.samples || a.samples < 40) continue;
    if (a.maxAdvance < 0.5) add('home-only', `${b.stage} ${b.mode} ${b.weaponId}`, `max advance ${a.maxAdvance} (0=own pad, 1=enemy pad), ${b.splats}K/${b.deaths}D (${b.match})`, 10);
    if (a.spawnCampSec >= 15) add('spawn-camp', `${b.stage} ${b.mode} ${b.weaponId}`, `${a.spawnCampSec}s near own pad after respawn grace (${b.match})`, a.spawnCampSec);
  }

  // 3. deaths with no enemy credit (fall / out-of-bounds / self)
  const unc = bots.flatMap((b) => (b.audit?.deaths || []).filter((d) => !d.credited).map((d) => ({ ...d, b })));
  for (const [stage, list] of group(unc, (d) => d.b.stage)) {
    const all = sum(bots.filter((b) => b.stage === stage), (b) => b.deaths);
    if (list.length >= 2) add('uncredited-death', stage, `${list.length}/${all} deaths without an enemy splat; e.g. ${list.slice(0, 3).map((d) => `${d.b.mode}/${d.b.weaponId} (${d.x},${d.y},${d.z}) brain=${d.mode} cause=${d.cause ?? '?'}`).join('; ')}`, list.length * 3);
  }

  // 4. ranked objective engagement / progress
  for (const r of ok.filter((x) => x.ranked)) {
    const prog = r.ranked.counts.map((c) => 100 - c);
    const ev = Object.keys(r.events || {}).length;
    if (prog[0] === 0 && prog[1] === 0) add('no-progress', `${r.stage} ${r.mode}`, `count stays 100-100 for ${r2(r.ticksRun / 60)}s, events=${JSON.stringify(r.events)}, presence=${JSON.stringify(r.objective?.presence)} (${r.id})`, 20);
    if (r.objective && Math.max(...r.objective.presence) < 0.15) add('objective-ignored', `${r.stage} ${r.mode}`, `teams near objective ${JSON.stringify(r.objective.presence)} of the time (${r.id})`, 15);
    void ev;
  }

  // 5. bots that never engage (no kills, no deaths, little paint)
  for (const b of bots) if (b.splats === 0 && b.deaths === 0 && b.turf < 150 && b.sec > 60) add('passive-bot', `${b.stage} ${b.mode} ${b.weaponId}`, `0K/0D, turf ${b.turf} (${b.match})`, 5);

  // 6. trace counters normalised per minute, outliers by stage and by family
  const per = (b, k) => (b.sec > 0 ? (b.ev?.[k] || 0) / (b.sec / 60) : 0);
  const counters = ['wallPinEvents', 'ledgeStallEvents', 'refillStallEvents', 'movementStallTicks', 'modeThrashEvents', 'targetThrashEvents', 'dryFireTicks', 'outOfRangeFireCount'];
  const motionKeys = ['ditherTicks', 'loopTicks', 'idleTicks', 'wallPushTicks', 'spinTicks', 'flatJumps', 'squidFlickers'];
  const mper = (b, k) => ((b.motion?.controllableTicks || 0) > 0 ? (b.motion?.[k] || 0) / (b.motion.controllableTicks / 3600) : 0);
  const table = (keyFn) => {
    const out = [];
    for (const [k, list] of group(bots, keyFn)) {
      const row = { key: k, n: list.length, kd: r2(sum(list, (b) => b.splats) / Math.max(1, sum(list, (b) => b.deaths))), turf: Math.round(mean(list, (b) => b.turf)) };
      for (const c of counters) row[c] = r2(mean(list, (b) => per(b, c)));
      for (const c of motionKeys) row[c] = r2(mean(list, (b) => mper(b, c)));
      row.stuckSec = r2(mean(list, (b) => b.audit?.stuckSec || 0));
      row.homeShare = r2(mean(list, (b) => b.audit?.homeShare || 0));
      row.objShare = r2(mean(list, (b) => b.audit?.objShare || 0));
      out.push(row);
    }
    return out.sort((a, b) => a.key.localeCompare(b.key));
  };
  const byStage = table((b) => b.stage);
  const byMode = table((b) => b.mode);
  const byFamily = table((b) => b.family);
  const byWeapon = table((b) => b.weaponId);
  const outliers = (tab, label, minN) => {
    for (const c of [...counters, ...motionKeys, 'stuckSec']) {
      const vals = tab.filter((r) => r.n >= minN).map((r) => r[c]);
      if (vals.length < 3) continue;
      const sorted = [...vals].sort((a, b) => a - b);
      const med = sorted[Math.floor(sorted.length / 2)];
      for (const r of tab) if (r.n >= minN && r[c] > Math.max(3 * med, med + 1) && r[c] >= 1) add(`${label}-outlier`, `${r.key} ${c}`, `${r[c]} ${c === 'stuckSec' ? 's per bot-match' : '/min'} vs median ${med} (n=${r.n})`, r[c] / Math.max(0.5, med));
    }
  };
  outliers(byStage, 'stage', 8);
  outliers(byFamily, 'family', 8);

  const summary = {
    matches: ok.length, errors: errors.map((e) => ({ id: e.id, error: e.error.split('\n')[0] })),
    samplerErrors: ok.filter((r) => r.samplerErr).map((r) => ({ id: r.id, err: r.samplerErr.split('\n')[0] })),
    ranked: ok.filter((r) => r.ranked).map((r) => ({ id: r.id, counts: r.ranked.counts, winner: r.ranked.winner, sec: r2(r.ticksRun / 60), presence: r.objective?.presence, own: r.objective?.own, events: r.events })),
    byStage, byMode, byFamily, byWeapon,
    flags: flags.sort((a, b) => b.weight - a.weight),
  };
  fs.writeFileSync(path.join(dir, 'summary.json'), JSON.stringify(summary, null, 1));
  const md = [];
  md.push(`# Bot stage x rule audit (${ok.length} matches, ${errors.length} errors)`, '');
  if (errors.length) md.push('## Errors', ...summary.errors.map((e) => `- ${e.id}: ${e.error}`), '');
  const cols = ['key', 'n', 'kd', 'turf', 'stuckSec', 'homeShare', 'objShare', 'wallPinEvents', 'ledgeStallEvents', 'movementStallTicks', 'wallPushTicks', 'ditherTicks', 'loopTicks', 'idleTicks'];
  for (const [name, tab] of [['By stage', byStage], ['By rule', byMode], ['By family', byFamily]]) {
    md.push(`## ${name}`, `| ${cols.join(' | ')} |`, `|${cols.map(() => '---').join('|')}|`, ...tab.map((r) => `| ${cols.map((c) => r[c]).join(' | ')} |`), '');
  }
  md.push('## Ranked matches', '| match | counts | winner | sec | near obj (t0,t1) | holding (t0,t1) |', '|---|---|---|---|---|---|',
    ...summary.ranked.map((r) => `| ${r.id} | ${r.counts.join('-')} | ${r.winner} | ${r.sec} | ${r.presence} | ${r.own} |`), '');
  md.push('## Flags (top 60)', ...summary.flags.slice(0, 60).map((x) => `- [${x.kind}] ${x.where}: ${x.detail}`), '');
  fs.writeFileSync(path.join(dir, 'summary.md'), md.join('\n'));
  console.error(`[audit] summary -> ${path.join(dir, 'summary.md')} (${flags.length} flags)`);
  return summary;
}

// ---------------------------------------------------------------- cli
const { values } = parseArgs({
  options: {
    stages: { type: 'string', default: 'tidewater,kelpline,halyard,cargo,scorch' },
    modes: { type: 'string', default: ALL_MODES.join(',') },
    seeds: { type: 'string', default: '2' },
    seconds: { type: 'string', default: '90' },
    workers: { type: 'string', default: String(Math.max(1, os.availableParallelism())) },
    out: { type: 'string', default: path.join(os.tmpdir(), 'inkwave-stage-rule-audit') },
    analyze: { type: 'string', default: '' },
    child: { type: 'string', default: '' },
    'child-out': { type: 'string', default: '' },
  },
});
if (values.child) await runChild(values.child, values['child-out']);
else if (values.analyze) analyze(values.analyze);
else {
  await runMain({
    stages: values.stages.split(',').filter(Boolean),
    modes: values.modes.split(',').filter(Boolean),
    seeds: Number(values.seeds),
    seconds: Number(values.seconds),
    workers: Number(values.workers),
    out: values.out,
  });
}
