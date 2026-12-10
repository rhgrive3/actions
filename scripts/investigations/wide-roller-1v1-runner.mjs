#!/usr/bin/env node
// Observational 1v1 investigation runner: Big Swig Roller (s3-roller-wide) vs Splattershot (shooter)
// on Inkbox Depot (depot), production composed runtime, 60Hz, fixed seeds, independent VM per match.
// Strictly observational: never modifies RNG or bot decisions.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const __filename = fileURLToPath(import.meta.url);
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const STEP = 1 / 60;
const CAMERA_HEIGHT = 24;
const DEFAULT_OUT_DIR = path.join(ROOT, 'reports/wide-roller-1v1-20261211');
const TARGET_KILLS = 5;
const MAX_SIM_SEC = 300; // 5 minutes safety cap (18,000 ticks)

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function r3(v) { return Number.isFinite(v) ? Math.round(v * 1000) / 1000 : null; }
function r4(v) { return Number.isFinite(v) ? Math.round(v * 10000) / 10000 : null; }

function wrapAngle(a) {
  let x = a;
  while (x > Math.PI) x -= Math.PI * 2;
  while (x < -Math.PI) x += Math.PI * 2;
  return x;
}

function groundTeamLabel(v) {
  return v === 1 ? 'own' : v === 2 ? 'enemy' : 'none';
}

function makeHeadlessRenderer(THREE) {
  const state = { target: null, viewport: [0, 0, 1024, 1024], scissor: [0, 0, 1024, 1024], scissorTest: false };
  return {
    capabilities: { getMaxAnisotropy: () => 1 },
    getRenderTarget: () => state.target,
    setRenderTarget(t) { state.target = t; },
    getViewport: (o) => o.set(...state.viewport),
    setViewport(...a) { state.viewport = a; },
    getScissor: (o) => o.set(...state.scissor),
    setScissor(...a) { state.scissor = a; },
    getScissorTest: () => state.scissorTest,
    setScissorTest(e) { state.scissorTest = e; },
    getClearColor: (c) => c.setHex(0),
    getClearAlpha: () => 1,
    setClearColor() {},
    clear() {},
    render() {},
    THREE,
  };
}

function csvEscape(v) {
  if (v == null) return '';
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function writeCsv(filePath, columns, rows) {
  const lines = [columns.join(',')];
  for (const row of rows) {
    lines.push(columns.map((c) => csvEscape(row[c])).join(','));
  }
  fs.writeFileSync(filePath, lines.join('\n') + '\n', 'utf8');
}

function inferModeSwitchReason(fromMode, toMode, bot) {
  const a = bot.a;
  const b = bot.b;
  const hpFrac = a.hp / 100;
  const inkFrac = a.ink / 100;
  const vis = (b.seeTimer || 0) > 0;
  const fam = bot.family;
  if (toMode === 'retreat') {
    if (hpFrac < 0.20 && vis) return 'low_hp_lt20_visible';
    if (hpFrac < 0.34 && fam !== 'roller' && a.lastDamage < 0.8 && vis) return 'low_hp_lt34_recent_dmg_non_roller';
    if (hpFrac < 0.20) return 'low_hp_lt20';
    return 'retreat_other';
  }
  if (toMode === 'refill') {
    return inkFrac < 0.20 ? 'low_ink_refill' : 'refill_other';
  }
  if (toMode === 'fight') {
    if (vis) return 'target_visible_fight';
    if ((b.lostTimer || 0) > 0) return 'target_recently_seen_fight';
    return 'fight_other';
  }
  if (toMode === 'paint') {
    if (fromMode === 'retreat') return hpFrac >= 0.60 ? 'retreat_recovered' : 'retreat_ended_paint';
    if (fromMode === 'refill') return 'ink_refilled_paint';
    if (!vis) return 'no_visible_target_paint';
    return 'paint_other';
  }
  if (toMode === 'flank') return 'flank_maneuver';
  if (toMode === 'hunt') return 'hunt_last_known';
  return `${fromMode}_to_${toMode}`;
}

function computeIdealAim(fromActor, toActor) {
  const dx = toActor.pos.x - fromActor.pos.x;
  const dz = toActor.pos.z - fromActor.pos.z;
  const distXZ = Math.hypot(dx, dz);
  const fromEyeY = fromActor.pos.y + (fromActor.form === 'squid' ? 0.35 : 1.05);
  const toBodyY = toActor.pos.y + (toActor.form === 'squid' ? 0.30 : 0.85);
  const dy = toBodyY - fromEyeY;
  const idealYaw = Math.atan2(dx, dz);
  const idealPitch = Math.atan2(dy, Math.max(0.001, distXZ));
  const yawErr = wrapAngle(idealYaw - fromActor.aimYaw);
  const pitchErr = idealPitch - fromActor.aimPitch;
  const aimErr = Math.hypot(yawErr, pitchErr);
  return { idealYaw, idealPitch, yawErr, pitchErr, aimErr, distXZ, dy: toActor.pos.y - fromActor.pos.y, dist3D: Math.hypot(dx, toActor.pos.y - fromActor.pos.y, dz) };
}

async function runWorkerMatch(task) {
  const fixturePath = path.join(task.repoRoot, 'patches/splatoon3/tests/source-fixture.mjs');
  const compPath = path.join(task.repoRoot, 'scripts/inkwave-source-composition.mjs');
  const { fixture } = await import(pathToFileURL(fixturePath).href);
  const { adaptBuildSource } = await import(pathToFileURL(compPath).href);

  const f = await fixture({
    fullRuntime: true,
    productionComposition: true,
    realProjectiles: true,
    adaptNative: adaptBuildSource,
    adaptRuntime: adaptBuildSource,
    vmMathRandom: mulberry32(1),
    extraExports: `
      export { Match } from './inkwave-public/src/game/match.js';
      export { BotBrain } from './inkwave-public/src/game/bots.js';
      export { NavGraph } from './inkwave-public/src/game/nav.js';
      export { MAP_LAYOUTS } from './inkwave-public/src/world/maps.js';
      export { map3ArtColliders } from './inkwave-public/src/world/stages/map3-art.js';
      export { installRanked } from './patches/splatoon3/runtime/ranked/install.mjs';
      export { NetSession } from './inkwave-public/src/net/session.js';
    `,
  });
  f.context.structuredClone = structuredClone;
  f.installRanked({
    ...f.installedRuntime,
    G: f.G,
    Match: f.Match,
    BotBrain: f.BotBrain,
    NetSession: f.NetSession,
    structuredClone,
  });

  class HeadlessPaint extends f.PaintSystem {
    _initGPU() {
      this.quads = 0;
      this.dryMesh = { visible: false };
      this._dryU = { uDry: { value: 0 } };
    }
    _pushQuad() {}
    _drawQuads() { this.quads = 0; }
  }

  const { G, THREE } = f;
  const stageId = 'depot';
  const layout = f.MAP_LAYOUTS[stageId];
  assert.ok(layout, 'MAP_LAYOUTS.depot must exist in production composition');
  const colliders = f.map3ArtColliders(layout);
  const level = new f.Level(layout, colliders);
  const physics = new f.Physics(level);
  const nav = new f.NavGraph(level, physics);

  // Set deterministic seed right before match setup & tick loop
  f.VM_MATH.random = mulberry32(task.seed);

  G.level = level;
  G.physics = physics;
  G.nav = nav;
  G.scene = new THREE.Scene();
  G.camera = { position: new THREE.Vector3(0, CAMERA_HEIGHT, 0) };
  G.time = 0;
  G.actors = [];
  if (!G.projectiles) G.projectiles = new f.Projectiles(G.scene);
  G.projectiles.clear();
  G.paint = new HeadlessPaint(makeHeadlessRenderer(THREE), level, { atlasSize: 1024, cell: 0.5 });

  G.match = {
    mode: 'turf',
    opts: { mapId: stageId, teamSize: 1 },
    state: 'playing',
    duration: task.maxSeconds,
    time: task.maxSeconds,
    actors: G.actors,
    ranked: null,
    playing: () => G.match.state === 'playing',
    canRespawn: () => G.match.state === 'playing',
  };

  // Build 1v1 roster
  const teamWeapons = task.wideTeam === 0
    ? ['s3-roller-wide', 'shooter']
    : ['shooter', 's3-roller-wide'];

  const bots = [];
  for (let team = 0; team < 2; team++) {
    const pad = level.spawnPads[team];
    const weaponId = teamWeapons[team];
    const a = f.make(weaponId);
    delete a._integrate;
    delete a._finishFrame;
    delete a._spawnBarrier;
    a.team = team;
    a.slot = 0;
    a.nid = `${team}:0`;
    a.isBot = true;
    a.alive = true;
    a.form = 'kid';
    const px = pad.x ?? pad[0];
    const py = pad.y ?? pad[1];
    const pz = pad.z ?? pad[2];
    const sy = level.groundHeight?.(px, pz);
    a.spawnAt(new THREE.Vector3(px, Number.isFinite(sy) ? sy : py, pz), team === 0 ? 0 : Math.PI);
    a.invuln = 0;
    a.kidT = 5;
    if (a.character) {
      a.character.actor = a;
      a.character.update = () => {};
      a.character.getMuzzle = (out) =>
        out.copy(a.pos).add(new THREE.Vector3(0, 1.05, 0)).addScaledVector(a.aimDir, 0.3);
    }
    const b = new f.BotBrain(a, 'normal');
    a.bot = b;
    const family = a.weapon?.catalogRecord?.family || a.weapon?.family || a.weapon?.kind || 'shooter';
    const role = weaponId === 's3-roller-wide' ? 'wide' : 'shooter';
    bots.push({ a, b, team, weaponId, role, name: a.weapon?.name || weaponId, family });
  }

  const wideBot = bots.find((x) => x.role === 'wide');
  const shooterBot = bots.find((x) => x.role === 'shooter');
  assert.ok(wideBot && shooterBot, 'both wide and shooter bots must be created');

  const weaponSpecs = {
    wide: {
      id: wideBot.weaponId,
      name: wideBot.name,
      family: wideBot.family,
      sub: wideBot.a.weapon?.sub ?? null,
      special: wideBot.a.weapon?.special ?? null,
      specialCost: wideBot.a.weapon?.specialCost ?? null,
      catalogSourceActor: wideBot.a.weapon?.catalogRecord?.sourceActor ?? null,
    },
    shooter: {
      id: shooterBot.weaponId,
      name: shooterBot.name,
      family: shooterBot.family,
      sub: shooterBot.a.weapon?.sub ?? null,
      special: shooterBot.a.weapon?.special ?? null,
      specialCost: shooterBot.a.weapon?.specialCost ?? null,
      catalogSourceActor: shooterBot.a.weapon?.catalogRecord?.sourceActor ?? null,
    },
  };

  let currentTick = 0;
  const score = {
    wideOpponentKills: 0,
    shooterOpponentKills: 0,
    wideEnvDeaths: 0,
    shooterEnvDeaths: 0,
    wideDeaths: 0,
    shooterDeaths: 0,
  };

  const obs = task.observationalHooks;
  const attacks = [];
  const attackById = new Map();
  const hits = [];
  const deaths = [];
  const modeSwitches = [];
  const tickLines = [];
  const projMeta = new WeakMap();
  let wideAttackSeq = 0;
  let shooterAttackSeq = 0;
  let hitSeq = 0;
  let deathSeq = 0;

  let activeWideIntentAtk = null;
  let activeWideAdmittedAtk = null;
  let lastWideEmittingAtk = null;
  let currentSteppingProj = null;
  let currentThrowingSubAtk = null;

  // Captured immediately before applyHit and retained across 1-tick deferred splat()
  let preHitDeathContext = null;
  const lastLethalHitByVictim = { wide: null, shooter: null };

  const newAttack = (role, kind, extra = {}) => {
    const id = role === 'wide'
      ? `W-${String(++wideAttackSeq).padStart(4, '0')}`
      : `S-${String(++shooterAttackSeq).padStart(4, '0')}`;
    const rec = {
      attackId: id,
      role,
      kind, // 'roller_flick' | 'roller_roll' | 'shooter_main' | 'sub' | 'special'
      intendedMode: extra.intendedMode ?? null,
      actualMode: extra.actualMode ?? null,
      startTick: currentTick,
      startTime: r4(currentTick * STEP),
      jumpStartTick: extra.jumpStartTick ?? null,
      takeoffTick: extra.takeoffTick ?? null,
      abortTick: null,
      abortReason: null,
      commitTick: extra.commitTick ?? null,
      fireRisingEdgeTick: extra.fireRisingEdgeTick ?? null,
      admittedTick: extra.admittedTick ?? null,
      emittedTick: null,
      windupSec: null,
      depleted: null,
      projSpawned: 0,
      projActive: 0,
      hitCount: 0,
      totalDamage: 0,
      killed: false,
      firstHitTick: null,
      firstHitDist: null,
      outcome: 'open',
      startDist: extra.startDist ?? null,
      startDistXZ: extra.startDistXZ ?? null,
      startDy: extra.startDy ?? null,
      startAimErr: extra.startAimErr ?? null,
      startHpFrac: extra.startHpFrac ?? null,
      startInkFrac: extra.startInkFrac ?? null,
      startGrounded: extra.startGrounded ?? null,
      startGroundTeam: extra.startGroundTeam ?? null,
      startForm: extra.startForm ?? null,
      startMode: extra.startMode ?? null,
      condEnemyVisible: extra.condEnemyVisible ?? null,
      condReactReady: extra.condReactReady ?? null,
      condElevated: extra.condElevated ?? null,
      condInVertZone: extra.condInVertZone ?? null,
      condInHorizKill: extra.condInHorizKill ?? null,
      condInHorizMax: extra.condInHorizMax ?? null,
      condVertAimOk: extra.condVertAimOk ?? null,
      condHorizAimOk: extra.condHorizAimOk ?? null,
      condCanVertFlick: extra.condCanVertFlick ?? null,
      condCanHorizFlick: extra.condCanHorizFlick ?? null,
      admittedGrounded: null,
      admittedVelY: null,
      admittedDist: null,
      admittedHpFrac: null,
    };
    attacks.push(rec);
    attackById.set(id, rec);
    return rec;
  };

  // Dedicated scratch objects for read-only LOS checks
  const losFrom = new THREE.Vector3();
  const losTo = new THREE.Vector3();
  const losHit = new f.Hit();
  function checkLOS(a, b) {
    if (!a.alive || !b.alive) return false;
    losFrom.set(a.pos.x, a.pos.y + (a.form === 'squid' ? 0.35 : 1.05), a.pos.z);
    losTo.set(b.pos.x, b.pos.y + (b.form === 'squid' ? 0.35 : 0.95), b.pos.z);
    const h = G.physics.segment(losFrom, losTo, losHit, true);
    return !h.hit;
  }

  let pendingRespawnDeath = { wide: null, shooter: null };

  const onSplatted = ({ victim, attacker, cause }) => {
    const vRole = victim === wideBot.a ? 'wide' : victim === shooterBot.a ? 'shooter' : null;
    const aRole = attacker === wideBot.a ? 'wide' : attacker === shooterBot.a ? 'shooter' : null;
    if (!vRole) return;
    const isEnv = !attacker || attacker.team === victim.team || cause === 'water' || cause === 'void' || cause === 'env';
    if (vRole === 'wide') {
      score.wideDeaths++;
      if (isEnv) score.wideEnvDeaths++;
      else if (aRole === 'shooter') score.shooterOpponentKills++;
    } else {
      score.shooterDeaths++;
      if (isEnv) score.shooterEnvDeaths++;
      else if (aRole === 'wide') score.wideOpponentKills++;
    }
    if (!obs) return;

    const opp = vRole === 'wide' ? shooterBot.a : wideBot.a;
    const dist = Math.hypot(victim.pos.x - opp.pos.x, victim.pos.y - opp.pos.y, victim.pos.z - opp.pos.z);
    const ctx = (preHitDeathContext && preHitDeathContext.vRole === vRole && preHitDeathContext.tick === currentTick)
      ? preHitDeathContext
      : (lastLethalHitByVictim[vRole] && currentTick - lastLethalHitByVictim[vRole].tick <= 2
          ? lastLethalHitByVictim[vRole]
          : null);
    if (lastLethalHitByVictim[vRole] === ctx) lastLethalHitByVictim[vRole] = null;

    const wideWasPending = vRole === 'wide' && (ctx ? ctx.wideWasPending : Boolean(wideBot.a.weaponRunner?.catalogState?.pending));
    const widePendingSwingMode = wideWasPending ? (ctx ? ctx.widePendingSwingMode : (wideBot.a.weaponRunner?.catalogState?.s3SwingMode || null)) : null;
    const wideWasJumpVert = vRole === 'wide' && (ctx ? ctx.wideWasJumpVert : wideBot.b._rollerCombatState?.phase === 'jump_vert');
    const wideWasCommit = vRole === 'wide' && (ctx ? ctx.wideWasCommit : wideBot.b._rollerCombatState?.phase === 'commit_flick');

    if (vRole === 'wide') {
      if (activeWideAdmittedAtk && activeWideAdmittedAtk.emittedTick == null && activeWideAdmittedAtk.outcome === 'open') {
        activeWideAdmittedAtk.outcome = 'died_in_windup';
        activeWideAdmittedAtk.abortTick = currentTick;
        activeWideAdmittedAtk.abortReason = 'splatted_during_windup';
        activeWideAdmittedAtk = null;
      }
      if (activeWideIntentAtk && activeWideIntentAtk.admittedTick == null && activeWideIntentAtk.outcome === 'open') {
        activeWideIntentAtk.outcome = wideWasJumpVert ? 'died_in_jump' : 'died_before_admit';
        activeWideIntentAtk.abortTick = currentTick;
        activeWideIntentAtk.abortReason = wideWasJumpVert ? 'splatted_during_jump_vert' : 'splatted_before_admit';
        activeWideIntentAtk = null;
      }
    }

    const dRec = {
      deathId: `D-${String(++deathSeq).padStart(3, '0')}`,
      tick: currentTick,
      time: r4(currentTick * STEP),
      victim: vRole,
      attacker: aRole || 'env',
      cause: cause || 'unknown',
      isEnvDeath: isEnv,
      killingAttackId: ctx ? ctx.attackId : null,
      killingAttackKind: ctx ? ctx.attackKind : null,
      killingDamage: ctx ? r3(ctx.dmg) : null,
      victimHpBeforeKillingHit: ctx ? r3(ctx.hpBefore) : null,
      dist: r3(dist),
      victimX: r3(victim.pos.x),
      victimY: r3(victim.pos.y),
      victimZ: r3(victim.pos.z),
      attackerX: r3(opp.pos.x),
      attackerY: r3(opp.pos.y),
      attackerZ: r3(opp.pos.z),
      victimGrounded: Boolean(victim.grounded),
      victimGroundTeam: groundTeamLabel(victim.groundTeam),
      victimForm: victim.form,
      victimInkFrac: r3(victim.ink / 100),
      victimMode: (vRole === 'wide' ? wideBot.b : shooterBot.b).mode,
      wideWasPending,
      widePendingSwingMode,
      wideWasJumpVert,
      wideWasCommit,
      respawnTick: null,
      respawnTime: null,
    };
    deaths.push(dRec);
    pendingRespawnDeath[vRole] = dRec;
  };
  f.on('splatted', onSplatted);

  const onRespawn = ({ actor }) => {
    if (!obs) return;
    const role = actor === wideBot.a ? 'wide' : actor === shooterBot.a ? 'shooter' : null;
    if (role && pendingRespawnDeath[role]) {
      pendingRespawnDeath[role].respawnTick = currentTick;
      pendingRespawnDeath[role].respawnTime = r4(currentTick * STEP);
      pendingRespawnDeath[role] = null;
    }
  };
  f.on('respawn', onRespawn);

  if (obs) {
    const origPush = G.projectiles._push;
    G.projectiles._push = function (p) {
      const ret = origPush.call(this, p);
      const ownerRole = p.owner === wideBot.a ? 'wide' : p.owner === shooterBot.a ? 'shooter' : null;
      if (ownerRole === 'wide') {
        const key = p.catalog?.descriptor?.key || p.inkMeta?.s3Catalog?.[1] || (p.type === 'drop' ? 'flick' : p.type);
        const depleted = Boolean(p.inkMeta?.s3CatalogDepleted);
        let atk = null;
        if (key === 'vertical' || key === 'horizontal' || key === 'flick') {
          if (lastWideEmittingAtk && lastWideEmittingAtk.emittedTick === currentTick) {
            atk = lastWideEmittingAtk;
          } else if (activeWideAdmittedAtk) {
            atk = activeWideAdmittedAtk;
            atk.emittedTick = currentTick;
            atk.depleted = depleted;
            if (!atk.actualMode && (key === 'vertical' || key === 'horizontal')) atk.actualMode = key;
            lastWideEmittingAtk = atk;
            activeWideAdmittedAtk = null;
          } else {
            const aim = computeIdealAim(wideBot.a, shooterBot.a);
            atk = newAttack('wide', 'roller_flick', {
              intendedMode: key,
              actualMode: key,
              admittedTick: currentTick,
              startDist: r3(aim.dist3D),
              startDistXZ: r3(aim.distXZ),
              startDy: r3(aim.dy),
              startAimErr: r4(aim.aimErr),
              startHpFrac: r3(wideBot.a.hp / 100),
              startInkFrac: r3(wideBot.a.ink / 100),
              startGrounded: Boolean(wideBot.a.grounded),
              startGroundTeam: groundTeamLabel(wideBot.a.groundTeam),
              startForm: wideBot.a.form,
              startMode: wideBot.b.mode,
            });
            atk.emittedTick = currentTick;
            atk.depleted = depleted;
            lastWideEmittingAtk = atk;
          }
          atk.projSpawned++;
          atk.projActive++;
          projMeta.set(p, { attackId: atk.attackId, role: 'wide', kind: `wide_${atk.actualMode || key}` });
        } else {
          const aim = computeIdealAim(wideBot.a, shooterBot.a);
          atk = newAttack('wide', p.type === 'bomb' ? 'sub' : 'special', {
            actualMode: key || p.type,
            admittedTick: currentTick,
            startDist: r3(aim.dist3D),
            startDistXZ: r3(aim.distXZ),
            startDy: r3(aim.dy),
            startAimErr: r4(aim.aimErr),
            startHpFrac: r3(wideBot.a.hp / 100),
            startInkFrac: r3(wideBot.a.ink / 100),
            startGrounded: Boolean(wideBot.a.grounded),
            startGroundTeam: groundTeamLabel(wideBot.a.groundTeam),
            startForm: wideBot.a.form,
            startMode: wideBot.b.mode,
          });
          atk.emittedTick = currentTick;
          atk.projSpawned++;
          atk.projActive++;
          projMeta.set(p, { attackId: atk.attackId, role: 'wide', kind: `wide_${p.type || 'other'}` });
        }
      } else if (ownerRole === 'shooter') {
        const aim = computeIdealAim(shooterBot.a, wideBot.a);
        const atk = newAttack('shooter', p.type === 'shot' ? 'shooter_main' : (p.type === 'bomb' ? 'sub' : 'special'), {
          actualMode: p.type || 'shot',
          admittedTick: currentTick,
          startDist: r3(aim.dist3D),
          startDistXZ: r3(aim.distXZ),
          startDy: r3(aim.dy),
          startAimErr: r4(aim.aimErr),
          startHpFrac: r3(shooterBot.a.hp / 100),
          startInkFrac: r3(shooterBot.a.ink / 100),
          startGrounded: Boolean(shooterBot.a.grounded),
          startGroundTeam: groundTeamLabel(shooterBot.a.groundTeam),
          startForm: shooterBot.a.form,
          startMode: shooterBot.b.mode,
        });
        atk.emittedTick = currentTick;
        atk.projSpawned++;
        atk.projActive++;
        projMeta.set(p, { attackId: atk.attackId, role: 'shooter', kind: p.type === 'shot' ? 'shooter_main' : `shooter_${p.type}` });
      }
      return ret;
    };

    const origThrowBomb = G.projectiles.throwBomb;
    G.projectiles.throwBomb = function (a) {
      const role = a === wideBot.a ? 'wide' : a === shooterBot.a ? 'shooter' : null;
      if (role) {
        const opp = role === 'wide' ? shooterBot.a : wideBot.a;
        const aim = computeIdealAim(a, opp);
        const atk = newAttack(role, 'sub', {
          actualMode: 'bomb',
          admittedTick: currentTick,
          startDist: r3(aim.dist3D),
          startDistXZ: r3(aim.distXZ),
          startDy: r3(aim.dy),
          startAimErr: r4(aim.aimErr),
          startHpFrac: r3(a.hp / 100),
          startInkFrac: r3(a.ink / 100),
          startGrounded: Boolean(a.grounded),
          startGroundTeam: groundTeamLabel(a.groundTeam),
          startForm: a.form,
          startMode: (role === 'wide' ? wideBot.b : shooterBot.b).mode,
        });
        atk.emittedTick = currentTick;
        currentThrowingSubAtk = atk;
      }
      const ret = origThrowBomb.call(this, a);
      const bObj = this.bombs?.[this.bombs.length - 1];
      if (bObj && currentThrowingSubAtk) {
        projMeta.set(bObj, { attackId: currentThrowingSubAtk.attackId, role: currentThrowingSubAtk.role, kind: `${currentThrowingSubAtk.role}_bomb` });
        currentThrowingSubAtk.projSpawned++;
        currentThrowingSubAtk.projActive++;
      }
      currentThrowingSubAtk = null;
      return ret;
    };

    const origStep = G.projectiles._step;
    G.projectiles._step = function (p, dt) {
      currentSteppingProj = p;
      let done = false;
      try {
        done = origStep.call(this, p, dt);
      } finally {
        currentSteppingProj = null;
      }
      if (done) {
        const meta = projMeta.get(p);
        if (meta) {
          projMeta.delete(p);
          const atk = attackById.get(meta.attackId);
          if (atk) {
            atk.projActive = Math.max(0, atk.projActive - 1);
            if (atk.projActive === 0 && atk.outcome === 'open') {
              atk.outcome = atk.killed ? 'kill' : atk.hitCount > 0 ? 'hit' : 'whiff';
            }
          }
        }
      }
      return done;
    };

    const origApplyHit = G.projectiles.applyHit;
    G.projectiles.applyHit = function (attacker, victim, dmg, weaponId) {
      const aRole = attacker === wideBot.a ? 'wide' : attacker === shooterBot.a ? 'shooter' : null;
      const vRole = victim === wideBot.a ? 'wide' : victim === shooterBot.a ? 'shooter' : null;
      const hpBefore = victim ? victim.hp : null;
      const aliveBefore = victim ? victim.alive : false;
      const invulnBefore = victim ? victim.invuln : 0;

      const meta = currentSteppingProj ? projMeta.get(currentSteppingProj) : null;
      let atk = meta ? attackById.get(meta.attackId) : null;
      let attackKind = meta ? meta.kind : (aRole ? `${aRole}_${weaponId || 'other'}` : (weaponId || 'other'));
      if (!atk && aRole && aliveBefore && victim && victim.team !== attacker.team && invulnBefore <= 0) {
        const aim = computeIdealAim(attacker, victim);
        const kind = weaponId === 'bomb' || weaponId === 'suction'
          ? 'sub'
          : (aRole === 'wide' && (weaponId === 'roller' || weaponId === 's3-roller-wide') ? 'roller_roll' : 'special');
        atk = newAttack(aRole, kind, {
          actualMode: weaponId || kind,
          admittedTick: currentTick,
          startDist: r3(aim.dist3D),
          startDistXZ: r3(aim.distXZ),
          startDy: r3(aim.dy),
          startAimErr: r4(aim.aimErr),
          startHpFrac: r3(attacker.hp / 100),
          startInkFrac: r3(attacker.ink / 100),
          startGrounded: Boolean(attacker.grounded),
          startGroundTeam: groundTeamLabel(attacker.groundTeam),
          startForm: attacker.form,
          startMode: (aRole === 'wide' ? wideBot.b : shooterBot.b).mode,
        });
        atk.emittedTick = currentTick;
        attackKind = `${aRole}_${weaponId || kind}`;
      }

      // Snapshot pre-hit victim state BEFORE origApplyHit triggers splat()/onDeath()!
      const wCsBefore = wideBot.a.weaponRunner?.catalogState;
      const wAiBefore = wideBot.b._rollerCombatState;
      const wideWasPendingBefore = Boolean(wCsBefore?.pending);
      const widePendingModeBefore = wideWasPendingBefore ? (wCsBefore?.s3SwingMode || null) : null;
      const wideWasJumpVertBefore = wAiBefore?.phase === 'jump_vert';
      const wideWasCommitBefore = wAiBefore?.phase === 'commit_flick';

      preHitDeathContext = {
        tick: currentTick,
        vRole,
        attackId: atk ? atk.attackId : null,
        attackKind,
        dmg,
        hpBefore,
        wideWasPending: wideWasPendingBefore,
        widePendingSwingMode: widePendingModeBefore,
        wideWasJumpVert: wideWasJumpVertBefore,
        wideWasCommit: wideWasCommitBefore,
      };

      let ret;
      try {
        ret = origApplyHit.call(this, attacker, victim, dmg, weaponId);
      } finally {
        preHitDeathContext = null;
      }

      if (aRole && vRole && aliveBefore && victim.team !== attacker.team) {
        const hpAfter = victim.hp;
        const killed = !victim.alive || (hpBefore > 0 && hpAfter <= 0);
        if (killed) {
          lastLethalHitByVictim[vRole] = {
            tick: currentTick,
            vRole,
            attackId: atk ? atk.attackId : null,
            attackKind,
            dmg,
            hpBefore,
            wideWasPending: wideWasPendingBefore,
            widePendingSwingMode: widePendingModeBefore,
            wideWasJumpVert: wideWasJumpVertBefore,
            wideWasCommit: wideWasCommitBefore,
          };
        }
        const actualDmg = invulnBefore > 0 ? 0 : Math.max(0, hpBefore - hpAfter);
        const dist = Math.hypot(attacker.pos.x - victim.pos.x, attacker.pos.y - victim.pos.y, attacker.pos.z - victim.pos.z);
        const hRec = {
          hitId: `H-${String(++hitSeq).padStart(4, '0')}`,
          tick: currentTick,
          time: r4(currentTick * STEP),
          attacker: aRole,
          victim: vRole,
          attackId: atk ? atk.attackId : null,
          attackKind,
          weaponId: weaponId || null,
          rawDamage: r3(dmg),
          actualDamage: r3(actualDmg),
          victimHpBefore: r3(hpBefore),
          victimHpAfter: r3(hpAfter),
          killed,
          dist: r3(dist),
          victimGrounded: Boolean(victim.grounded),
          victimGroundTeam: groundTeamLabel(victim.groundTeam),
          victimForm: victim.form,
          victimMode: (vRole === 'wide' ? wideBot.b : shooterBot.b).mode,
          victimRollerPhase: vRole === 'wide' ? (wAiBefore?.phase || 'idle') : null,
          victimPending: vRole === 'wide' ? wideWasPendingBefore : false,
        };
        hits.push(hRec);
        if (atk) {
          atk.hitCount++;
          atk.totalDamage = r3((atk.totalDamage || 0) + dmg);
          if (atk.firstHitTick == null) {
            atk.firstHitTick = currentTick;
            atk.firstHitDist = r3(dist);
          }
          if (killed) {
            atk.killed = true;
            atk.outcome = 'kill';
          } else if (atk.outcome === 'open') {
            atk.outcome = 'hit';
          }
        }
      }
      return ret;
    };
  }

  const prevMode = { wide: wideBot.b.mode, shooter: shooterBot.b.mode };
  let prevWidePhase = wideBot.b._rollerCombatState?.phase || 'idle';
  let prevWideTimer = wideBot.b._rollerCombatState?.timer || 0;
  let prevWideSwingCount = wideBot.a.weaponRunner?.catalogState?.swingCount || 0;
  let prevWideIntentFire = false;
  let prevShooterIntentFire = false;
  let prevWideIntentJump = false;
  let prevShooterIntentJump = false;

  const maxTicks = Math.round(task.maxSeconds * 60);
  let finalTick = 0;
  let timedOut = true;
  let winner = null;

  for (let tick = 0; tick < maxTicks; tick++) {
    currentTick = tick;
    finalTick = tick;
    const curSec = tick * STEP;
    G.time = curSec;
    G.match.time = Math.max(0, task.maxSeconds - curSec);

    const preWideAim = obs ? computeIdealAim(wideBot.a, shooterBot.a) : null;
    const preWideHpFrac = wideBot.a.hp / 100;
    const preWideInkFrac = wideBot.a.ink / 100;
    const preWideGrounded = Boolean(wideBot.a.grounded);
    const preWideCd = wideBot.a.weaponRunner?.cooldown || 0;
    const preWidePending = Boolean(wideBot.a.weaponRunner?.catalogState?.pending);

    // 1. BotBrain updates
    for (let i = 0; i < bots.length; i++) bots[i].b.update(STEP);

    let wideFirePressed = false;
    let shooterFirePressed = false;
    let wideJumpPressed = false;
    let shooterJumpPressed = false;
    const modeSwitchReasonTick = { wide: null, shooter: null };

    if (obs) {
      for (const bot of bots) {
        const m = bot.b.mode;
        if (m !== prevMode[bot.role]) {
          const opp = bot.role === 'wide' ? shooterBot : wideBot;
          const dist = Math.hypot(bot.a.pos.x - opp.a.pos.x, bot.a.pos.y - opp.a.pos.y, bot.a.pos.z - opp.a.pos.z);
          const reason = inferModeSwitchReason(prevMode[bot.role], m, bot);
          modeSwitchReasonTick[bot.role] = reason;
          modeSwitches.push({
            tick,
            time: r4(curSec),
            role: bot.role,
            fromMode: prevMode[bot.role],
            toMode: m,
            reason,
            hpFrac: r3(bot.a.hp / 100),
            inkFrac: r3(bot.a.ink / 100),
            dist: r3(dist),
            enemyVisible: (bot.b.seeTimer || 0) > 0,
            seeTimer: r3(bot.b.seeTimer || 0),
            lostTimer: r3(bot.b.lostTimer || 0),
            groundTeam: groundTeamLabel(bot.a.groundTeam),
            grounded: Boolean(bot.a.grounded),
          });
          prevMode[bot.role] = m;
        }
      }

      wideFirePressed = Boolean(wideBot.a.intent.fire && !prevWideIntentFire);
      shooterFirePressed = Boolean(shooterBot.a.intent.fire && !prevShooterIntentFire);
      wideJumpPressed = Boolean(wideBot.a.intent.jump && !prevWideIntentJump);
      shooterJumpPressed = Boolean(shooterBot.a.intent.jump && !prevShooterIntentJump);
      prevWideIntentFire = Boolean(wideBot.a.intent.fire);
      prevShooterIntentFire = Boolean(shooterBot.a.intent.fire);
      prevWideIntentJump = Boolean(wideBot.a.intent.jump);
      prevShooterIntentJump = Boolean(shooterBot.a.intent.jump);

      const cState = wideBot.b._rollerCombatState;
      const curPhase = cState?.phase || 'idle';
      const curTimer = cState?.timer || 0;
      const curWantVert = Boolean(cState?.wantVertical);

      const enemyVisible = (wideBot.b.seeTimer || 0) > 0;
      const reactReady = (wideBot.b.react || 0) <= 0;
      const dist = preWideAim.dist3D;
      const dy = preWideAim.dy;
      const off = Math.abs(preWideAim.yawErr);
      const aimed = off < 0.14;
      const condElevated = dy > 0.70 && dist <= 15.5;
      const condInVertZone = dist >= 3.2 && dist <= 15.5;
      const condInHorizKill = dist <= 3.4;
      const condInHorizMax = dist <= 7.2;
      const condVertAimOk = aimed || off < 0.20;
      const condHorizAimOk = aimed || off < 0.34;
      const condCanHorizFlick = preWideCd <= 1e-6 && !preWidePending && preWideInkFrac >= 0.09;
      const condCanVertFlick = preWideCd <= 1e-6 && !preWidePending && preWideInkFrac >= 0.09;

      const makeConds = (intendedMode, extra = {}) => ({
        intendedMode,
        startDist: r3(dist),
        startDistXZ: r3(preWideAim.distXZ),
        startDy: r3(dy),
        startAimErr: r4(preWideAim.aimErr),
        startHpFrac: r3(preWideHpFrac),
        startInkFrac: r3(preWideInkFrac),
        startGrounded: preWideGrounded,
        startGroundTeam: groundTeamLabel(wideBot.a.groundTeam),
        startForm: wideBot.a.form,
        startMode: wideBot.b.mode,
        condEnemyVisible: enemyVisible,
        condReactReady: reactReady,
        condElevated,
        condInVertZone,
        condInHorizKill,
        condInHorizMax,
        condVertAimOk,
        condHorizAimOk,
        condCanVertFlick,
        condCanHorizFlick,
        ...extra,
      });

      if (prevWidePhase !== 'jump_vert' && curPhase === 'jump_vert') {
        activeWideIntentAtk = newAttack('wide', 'roller_flick', makeConds('vertical', { jumpStartTick: tick }));
      } else if (prevWidePhase === 'jump_vert' && curPhase === 'jump_vert') {
        if (activeWideIntentAtk && !wideBot.a.grounded && activeWideIntentAtk.takeoffTick == null) {
          activeWideIntentAtk.takeoffTick = tick;
        }
      } else if (prevWidePhase === 'jump_vert' && curPhase === 'idle') {
        if (activeWideIntentAtk && activeWideIntentAtk.outcome === 'open') {
          activeWideIntentAtk.abortTick = tick;
          const is80ms = (prevWideTimer + STEP >= 0.08 - 1e-4) && preWideGrounded;
          if (is80ms) {
            activeWideIntentAtk.abortReason = 'jump_80ms_timeout';
            activeWideIntentAtk.outcome = 'aborted_jump_80ms';
          } else if (preWideInkFrac < 0.09) {
            activeWideIntentAtk.abortReason = 'low_ink';
            activeWideIntentAtk.outcome = 'aborted_other';
          } else if (!enemyVisible && (wideBot.b.lostTimer || 0) > 0.45) {
            activeWideIntentAtk.abortReason = 'lost_target';
            activeWideIntentAtk.outcome = 'aborted_other';
          } else {
            activeWideIntentAtk.abortReason = 'jump_aborted_other';
            activeWideIntentAtk.outcome = 'aborted_other';
          }
          activeWideIntentAtk = null;
        }
      } else if (prevWidePhase === 'jump_vert' && curPhase === 'commit_flick') {
        if (activeWideIntentAtk) {
          if (activeWideIntentAtk.takeoffTick == null && !wideBot.a.grounded) activeWideIntentAtk.takeoffTick = tick;
          activeWideIntentAtk.commitTick = tick;
          if (wideFirePressed) activeWideIntentAtk.fireRisingEdgeTick = tick;
        } else {
          activeWideIntentAtk = newAttack('wide', 'roller_flick', makeConds('vertical', {
            commitTick: tick,
            fireRisingEdgeTick: wideFirePressed ? tick : null,
          }));
        }
      } else if (prevWidePhase !== 'commit_flick' && curPhase === 'commit_flick') {
        activeWideIntentAtk = newAttack('wide', 'roller_flick', makeConds(curWantVert ? 'vertical' : 'horizontal', {
          commitTick: tick,
          fireRisingEdgeTick: wideFirePressed ? tick : null,
        }));
      } else if (curPhase === 'commit_flick' && activeWideIntentAtk && wideFirePressed && activeWideIntentAtk.fireRisingEdgeTick == null) {
        activeWideIntentAtk.fireRisingEdgeTick = tick;
      }

      prevWidePhase = curPhase;
      prevWideTimer = curTimer;
    }

    const wideInpSnap = obs ? {
      mx: r3(wideBot.a.intent.move.x),
      mz: r3(wideBot.a.intent.move.z),
      fire: Boolean(wideBot.a.intent.fire),
      firePressed: wideFirePressed,
      jump: Boolean(wideBot.a.intent.jump),
      jumpPressed: wideJumpPressed,
      sub: Boolean(wideBot.a.intent.sub),
      special: Boolean(wideBot.a.intent.special),
      squid: Boolean(wideBot.a.intent.squid),
    } : null;
    const shooterInpSnap = obs ? {
      mx: r3(shooterBot.a.intent.move.x),
      mz: r3(shooterBot.a.intent.move.z),
      fire: Boolean(shooterBot.a.intent.fire),
      firePressed: shooterFirePressed,
      jump: Boolean(shooterBot.a.intent.jump),
      jumpPressed: shooterJumpPressed,
      sub: Boolean(shooterBot.a.intent.sub),
      special: Boolean(shooterBot.a.intent.special),
      squid: Boolean(shooterBot.a.intent.squid),
    } : null;

    // 2. Actor updates
    for (const { a } of bots) a.update(STEP);

    if (obs) {
      const wCs = wideBot.a.weaponRunner?.catalogState;
      const curSwingCount = wCs?.swingCount || 0;
      if (curSwingCount > prevWideSwingCount) {
        const actualMode = wCs?.s3SwingMode || null;
        const aim = computeIdealAim(wideBot.a, shooterBot.a);
        let atk = activeWideIntentAtk;
        if (!atk || atk.admittedTick != null) {
          atk = newAttack('wide', 'roller_flick', {
            intendedMode: wideBot.b.mode === 'paint' ? 'paint_flick' : (wideBot.b._rollerCombatState?.wantVertical ? 'vertical' : 'horizontal'),
            startDist: r3(aim.dist3D),
            startDistXZ: r3(aim.distXZ),
            startDy: r3(aim.dy),
            startAimErr: r4(aim.aimErr),
            startHpFrac: r3(wideBot.a.hp / 100),
            startInkFrac: r3(wideBot.a.ink / 100),
            startGrounded: Boolean(wideBot.a.grounded),
            startGroundTeam: groundTeamLabel(wideBot.a.groundTeam),
            startForm: wideBot.a.form,
            startMode: wideBot.b.mode,
          });
        }
        atk.admittedTick = tick;
        atk.actualMode = actualMode;
        atk.windupSec = r4(wCs?.pending?.remaining ?? 0);
        atk.admittedGrounded = Boolean(wideBot.a.grounded);
        atk.admittedVelY = r3(wideBot.a.vel.y);
        atk.admittedDist = r3(aim.dist3D);
        atk.admittedHpFrac = r3(wideBot.a.hp / 100);
        if (atk.fireRisingEdgeTick == null && wideFirePressed) atk.fireRisingEdgeTick = tick;
        activeWideAdmittedAtk = atk;
        activeWideIntentAtk = null;
        prevWideSwingCount = curSwingCount;
      } else if (activeWideIntentAtk && wideBot.b._rollerCombatState?.phase === 'idle' && activeWideIntentAtk.admittedTick == null && activeWideIntentAtk.outcome === 'open') {
        activeWideIntentAtk.outcome = 'not_admitted';
        activeWideIntentAtk.abortTick = tick;
        activeWideIntentAtk.abortReason = 'returned_idle_without_admission';
        activeWideIntentAtk = null;
      }
    }

    // 3. Projectiles & Paint updates
    G.projectiles.update(STEP);
    G.paint.advanceSimulation(STEP);

    // 4. Write full-tick JSONL record
    if (obs) {
      const wA = wideBot.a, wB = wideBot.b, wWr = wA.weaponRunner, wCs = wWr?.catalogState, wAi = wB._rollerCombatState;
      const sA = shooterBot.a, sB = shooterBot.b, sWr = sA.weaponRunner;
      const wAim = computeIdealAim(wA, sA);
      const sAim = computeIdealAim(sA, wA);
      const losWS = checkLOS(wA, sA);

      const wHpFrac = wA.hp / 100;
      const wVis = (wB.seeTimer || 0) > 0;
      const wNormalRetreat20Cond = Boolean(wB.target && wVis && wHpFrac < 0.20);
      const wRollerEvade42Cond = Boolean(wHpFrac < 0.42 && wVis && wAim.dist3D > 4.2 && wB.mode === 'fight');
      const wRollerEvade42Active = Boolean(wRollerEvade42Cond && !wideInpSnap.fire && (wAi?.phase === 'idle' || !wAi?.phase));

      const line = {
        tick,
        t: r4(curSec),
        dist: r3(wAim.dist3D),
        distXZ: r3(wAim.distXZ),
        los: losWS,
        score: [score.wideOpponentKills, score.shooterOpponentKills],
        w: {
          pos: [r3(wA.pos.x), r3(wA.pos.y), r3(wA.pos.z)],
          vel: [r3(wA.vel.x), r3(wA.vel.y), r3(wA.vel.z)],
          dy: r3(wAim.dy),
          hp: r3(wA.hp),
          hpFrac: r3(wHpFrac),
          alive: Boolean(wA.alive),
          respawnT: r3(wA.respawnTimer || 0),
          invuln: r3(wA.invuln || 0),
          ink: r3(wA.ink),
          inkFrac: r3(wA.ink / 100),
          sp: r3(wA.special || 0),
          spActive: wA.specialActive ? wA.specialActive.id : null,
          groundTeam: groundTeamLabel(wA.groundTeam),
          grounded: Boolean(wA.grounded),
          form: wA.form,
          aimYaw: r4(wA.aimYaw),
          aimPitch: r4(wA.aimPitch),
          idealYaw: r4(wAim.idealYaw),
          idealPitch: r4(wAim.idealPitch),
          yawErr: r4(wAim.yawErr),
          pitchErr: r4(wAim.pitchErr),
          aimErr: r4(wAim.aimErr),
          enemyVisible: wVis,
          seeTimer: r3(wB.seeTimer || 0),
          lostTimer: r3(wB.lostTimer || 0),
          react: r3(wB.react || 0),
          mode: wB.mode,
          modeSwitchReason: modeSwitchReasonTick.wide,
          retreat20Cond: wNormalRetreat20Cond,
          evade42Cond: wRollerEvade42Cond,
          evade42Active: wRollerEvade42Active,
          inp: wideInpSnap,
          wpn: {
            cd: r4(wWr?.cooldown || 0),
            pending: Boolean(wCs?.pending),
            pendingRem: r4(wCs?.pending?.remaining || 0),
            swingMode: wCs?.s3SwingMode || null,
            rolling: Boolean(wWr?.rolling),
            firingT: r3(wWr?.firingT || 0),
            flickRec: r3(wWr?.flickRecover || 0),
            swingCount: wCs?.swingCount || 0,
            swingBuf: r3(wCs?.swingBuffer || 0),
            rPhase: wAi?.phase || 'idle',
            rTimer: r4(wAi?.timer || 0),
            rWantVert: Boolean(wAi?.wantVertical),
            rRecInk: Boolean(wAi?.recoveringInk),
          },
        },
        s: {
          pos: [r3(sA.pos.x), r3(sA.pos.y), r3(sA.pos.z)],
          vel: [r3(sA.vel.x), r3(sA.vel.y), r3(sA.vel.z)],
          dy: r3(sAim.dy),
          hp: r3(sA.hp),
          hpFrac: r3(sA.hp / 100),
          alive: Boolean(sA.alive),
          respawnT: r3(sA.respawnTimer || 0),
          invuln: r3(sA.invuln || 0),
          ink: r3(sA.ink),
          inkFrac: r3(sA.ink / 100),
          sp: r3(sA.special || 0),
          spActive: sA.specialActive ? sA.specialActive.id : null,
          groundTeam: groundTeamLabel(sA.groundTeam),
          grounded: Boolean(sA.grounded),
          form: sA.form,
          aimYaw: r4(sA.aimYaw),
          aimPitch: r4(sA.aimPitch),
          idealYaw: r4(sAim.idealYaw),
          idealPitch: r4(sAim.idealPitch),
          yawErr: r4(sAim.yawErr),
          pitchErr: r4(sAim.pitchErr),
          aimErr: r4(sAim.aimErr),
          enemyVisible: (sB.seeTimer || 0) > 0,
          seeTimer: r3(sB.seeTimer || 0),
          lostTimer: r3(sB.lostTimer || 0),
          react: r3(sB.react || 0),
          mode: sB.mode,
          modeSwitchReason: modeSwitchReasonTick.shooter,
          inp: shooterInpSnap,
          wpn: {
            cd: r4(sWr?.cooldown || 0),
            firingT: r3(sWr?.firingT || 0),
            bloom: r3(sWr?.bloom || 0),
            spread: r3(sWr?.spread || 0),
          },
        },
      };
      tickLines.push(JSON.stringify(line));
    }

    if (score.wideOpponentKills >= TARGET_KILLS || score.shooterOpponentKills >= TARGET_KILLS) {
      timedOut = false;
      winner = score.wideOpponentKills >= TARGET_KILLS ? 'wide' : 'shooter';
      break;
    }
  }

  if (obs) {
    for (const atk of attacks) {
      if (atk.outcome === 'open') {
        if (atk.killed) atk.outcome = 'kill';
        else if (atk.hitCount > 0) atk.outcome = 'hit';
        else if (atk.emittedTick != null) atk.outcome = 'in_flight_at_end';
        else if (atk.admittedTick != null) atk.outcome = 'in_windup_at_end';
        else atk.outcome = 'open_at_end';
      }
    }
  }

  const finalStateFingerprint = {
    finalTick,
    durationSec: r4((finalTick + 1) * STEP),
    timedOut,
    winner,
    score,
    wide: {
      pos: [r4(wideBot.a.pos.x), r4(wideBot.a.pos.y), r4(wideBot.a.pos.z)],
      vel: [r4(wideBot.a.vel.x), r4(wideBot.a.vel.y), r4(wideBot.a.vel.z)],
      hp: r4(wideBot.a.hp),
      ink: r4(wideBot.a.ink),
      alive: Boolean(wideBot.a.alive),
      splats: wideBot.a.stats.splats,
      deaths: wideBot.a.stats.deaths,
      turf: r3(wideBot.a.stats.turf),
      specials: wideBot.a.stats.specials,
    },
    shooter: {
      pos: [r4(shooterBot.a.pos.x), r4(shooterBot.a.pos.y), r4(shooterBot.a.pos.z)],
      vel: [r4(shooterBot.a.vel.x), r4(shooterBot.a.vel.y), r4(shooterBot.a.vel.z)],
      hp: r4(shooterBot.a.hp),
      ink: r4(shooterBot.a.ink),
      alive: Boolean(shooterBot.a.alive),
      splats: shooterBot.a.stats.splats,
      deaths: shooterBot.a.stats.deaths,
      turf: r3(shooterBot.a.stats.turf),
      specials: shooterBot.a.stats.specials,
    },
  };

  let tickSha256 = null;
  if (obs && task.writeFiles) {
    const matchDir = path.join(task.outDir, 'matches', task.matchId);
    fs.mkdirSync(matchDir, { recursive: true });
    const rawJsonl = tickLines.join('\n') + '\n';
    tickSha256 = createHash('sha256').update(rawJsonl).digest('hex');
    fs.writeFileSync(path.join(matchDir, 'ticks.jsonl.gz'), zlib.gzipSync(Buffer.from(rawJsonl, 'utf8'), { level: 9 }));

    writeCsv(path.join(matchDir, 'attacks.csv'), [
      'attackId', 'role', 'kind', 'intendedMode', 'actualMode', 'outcome',
      'startTick', 'startTime', 'jumpStartTick', 'takeoffTick', 'abortTick', 'abortReason',
      'commitTick', 'fireRisingEdgeTick', 'admittedTick', 'emittedTick', 'windupSec', 'depleted',
      'projSpawned', 'hitCount', 'totalDamage', 'killed', 'firstHitTick', 'firstHitDist',
      'startDist', 'startDistXZ', 'startDy', 'startAimErr', 'startHpFrac', 'startInkFrac',
      'startGrounded', 'startGroundTeam', 'startForm', 'startMode',
      'condEnemyVisible', 'condReactReady', 'condElevated', 'condInVertZone',
      'condInHorizKill', 'condInHorizMax', 'condVertAimOk', 'condHorizAimOk',
      'condCanVertFlick', 'condCanHorizFlick',
      'admittedGrounded', 'admittedVelY', 'admittedDist', 'admittedHpFrac',
    ], attacks);

    writeCsv(path.join(matchDir, 'hits.csv'), [
      'hitId', 'tick', 'time', 'attacker', 'victim', 'attackId', 'attackKind', 'weaponId',
      'rawDamage', 'actualDamage', 'victimHpBefore', 'victimHpAfter', 'killed', 'dist',
      'victimGrounded', 'victimGroundTeam', 'victimForm', 'victimMode', 'victimRollerPhase', 'victimPending',
    ], hits);

    writeCsv(path.join(matchDir, 'deaths.csv'), [
      'deathId', 'tick', 'time', 'victim', 'attacker', 'cause', 'isEnvDeath',
      'killingAttackId', 'killingAttackKind', 'killingDamage', 'victimHpBeforeKillingHit', 'dist',
      'victimX', 'victimY', 'victimZ', 'attackerX', 'attackerY', 'attackerZ',
      'victimGrounded', 'victimGroundTeam', 'victimForm', 'victimInkFrac', 'victimMode',
      'wideWasPending', 'widePendingSwingMode', 'wideWasJumpVert', 'wideWasCommit',
      'respawnTick', 'respawnTime',
    ], deaths);

    writeCsv(path.join(matchDir, 'mode_switches.csv'), [
      'tick', 'time', 'role', 'fromMode', 'toMode', 'reason',
      'hpFrac', 'inkFrac', 'dist', 'enemyVisible', 'seeTimer', 'lostTimer', 'groundTeam', 'grounded',
    ], modeSwitches);

    fs.writeFileSync(path.join(matchDir, 'summary.json'), JSON.stringify({
      matchId: task.matchId,
      seed: task.seed,
      wideTeam: task.wideTeam,
      shooterTeam: task.wideTeam === 0 ? 1 : 0,
      stageId,
      difficulty: 'normal',
      hz: 60,
      targetKills: TARGET_KILLS,
      maxSeconds: task.maxSeconds,
      weaponSpecs,
      tickSha256,
      counts: {
        ticks: tickLines.length,
        attacks: attacks.length,
        hits: hits.length,
        deaths: deaths.length,
        modeSwitches: modeSwitches.length,
      },
      finalState: finalStateFingerprint,
    }, null, 2) + '\n', 'utf8');
  } else if (obs) {
    const rawJsonl = tickLines.join('\n') + '\n';
    tickSha256 = createHash('sha256').update(rawJsonl).digest('hex');
  }

  return {
    matchId: task.matchId,
    seed: task.seed,
    wideTeam: task.wideTeam,
    observationalHooks: obs,
    weaponSpecs,
    tickSha256,
    finalState: finalStateFingerprint,
  };
}

function spawnMatchWorker(task) {
  return new Promise((resolve, reject) => {
    const w = new Worker(__filename, {
      execArgv: ['--experimental-vm-modules'],
      workerData: task,
    });
    let done = false;
    w.on('message', (msg) => {
      done = true;
      resolve(msg);
    });
    w.on('error', (err) => {
      if (!done) reject(err);
    });
    w.on('exit', (code) => {
      if (!done) reject(new Error(`Worker ${task.matchId} exited with code ${code}`));
    });
  });
}

async function runPool(tasks, concurrency) {
  const results = new Array(tasks.length);
  let next = 0;
  async function workerLoop() {
    while (next < tasks.length) {
      const idx = next++;
      const t0 = Date.now();
      const res = await spawnMatchWorker(tasks[idx]);
      const elapsedMs = Date.now() - t0;
      results[idx] = { ...res, wallMs: elapsedMs };
      console.log(
        `[done] ${res.matchId} seed=${res.seed} wideTeam=${res.wideTeam} ` +
        `winner=${res.finalState.winner || 'TIMEOUT'} ` +
        `score=${res.finalState.score.wideOpponentKills}-${res.finalState.score.shooterOpponentKills} ` +
        `env=${res.finalState.score.wideEnvDeaths}/${res.finalState.score.shooterEnvDeaths} ` +
        `ticks=${res.finalState.finalTick + 1} (${res.finalState.durationSec}s) wall=${(elapsedMs / 1000).toFixed(1)}s`
      );
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, tasks.length) }, () => workerLoop()));
  return results;
}

async function main() {
  const { values } = parseArgs({
    options: {
      'out-dir': { type: 'string', default: DEFAULT_OUT_DIR },
      'max-seconds': { type: 'string', default: String(MAX_SIM_SEC) },
      'workers': { type: 'string', default: '3' },
      'smoke': { type: 'boolean', default: false },
    },
  });
  const outDir = path.resolve(values['out-dir']);
  const maxSeconds = Number(values['max-seconds']);
  const workers = Math.max(1, Math.min(4, Number(values.workers)));
  fs.mkdirSync(outDir, { recursive: true });

  const gitSha = spawnSync('git', ['-C', ROOT, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
  const gitBranch = spawnSync('git', ['-C', ROOT, 'branch', '--show-current'], { encoding: 'utf8' }).stdout.trim();

  const seeds = values.smoke ? [101] : [101, 202, 303];
  const matchTasks = [];
  let idx = 0;
  for (const seed of seeds) {
    for (const wideTeam of (values.smoke ? [0] : [0, 1])) {
      idx++;
      matchTasks.push({
        matchId: `m${String(idx).padStart(2, '0')}_seed${seed}_w${wideTeam}`,
        repoRoot: ROOT,
        outDir,
        seed,
        wideTeam,
        maxSeconds,
        observationalHooks: true,
        writeFiles: true,
      });
    }
  }

  console.log(`=== INKWAVE Big Swig Roller vs Splattershot 1v1 Investigation ===`);
  console.log(`SHA: ${gitSha} | Branch: ${gitBranch} | Stage: depot | Target: ${TARGET_KILLS} kills | Cap: ${maxSeconds}s`);
  console.log(`Running ${matchTasks.length} matches in independent VMs (concurrency=${workers})...`);

  const matchResults = await runPool(matchTasks, workers);

  // Verification 1: Zero-perturbation check (bare Worker vs instrumented m01)
  console.log(`\nRunning zero-perturbation verification (bare VM without hooks) on ${matchTasks[0].matchId}...`);
  const bareRes = await spawnMatchWorker({
    ...matchTasks[0],
    matchId: `${matchTasks[0].matchId}_bare_check`,
    observationalHooks: false,
    writeFiles: false,
  });
  const m01 = matchResults[0];
  const zeroPerturbationOk = JSON.stringify(bareRes.finalState) === JSON.stringify(m01.finalState);
  console.log(`Zero-perturbation exact match: ${zeroPerturbationOk ? 'PASS' : 'FAIL'}`);
  if (!zeroPerturbationOk) {
    console.error('BARE:', JSON.stringify(bareRes.finalState));
    console.error('OBS :', JSON.stringify(m01.finalState));
    process.exitCode = 1;
  }

  // Verification 2: Same-seed reproducibility check (independent VM re-run of m01)
  console.log(`Running same-seed reproducibility verification (independent VM) on ${matchTasks[0].matchId}...`);
  const reproRes = await spawnMatchWorker({
    ...matchTasks[0],
    matchId: `${matchTasks[0].matchId}_repro_check`,
    observationalHooks: true,
    writeFiles: false,
  });
  const reproStateOk = JSON.stringify(reproRes.finalState) === JSON.stringify(m01.finalState);
  const reproTickHashOk = reproRes.tickSha256 === m01.tickSha256;
  console.log(`Same-seed reproducibility: state=${reproStateOk ? 'PASS' : 'FAIL'} tickSha256=${reproTickHashOk ? 'PASS' : 'FAIL'} (${m01.tickSha256?.slice(0, 16)}...)`);
  if (!reproStateOk || !reproTickHashOk) {
    process.exitCode = 1;
  }

  const manifest = {
    generatedAt: new Date().toISOString(),
    repo: 'rhgrive3/actions',
    pinnedSha: gitSha,
    branch: gitBranch,
    stageId: 'depot',
    stageName: 'Inkbox Depot (インクボックス倉庫)',
    difficulty: 'normal',
    hz: 60,
    targetKills: TARGET_KILLS,
    maxSeconds,
    seeds,
    weaponSpecs: m01.weaponSpecs,
    verification: {
      targetMatchId: m01.matchId,
      zeroPerturbationOk,
      reproStateOk,
      reproTickHashOk,
      m01TickSha256: m01.tickSha256,
      reproTickSha256: reproRes.tickSha256,
    },
    matches: matchResults.map((r) => ({
      matchId: r.matchId,
      seed: r.seed,
      wideTeam: r.wideTeam,
      shooterTeam: r.wideTeam === 0 ? 1 : 0,
      tickSha256: r.tickSha256,
      wallMs: r.wallMs,
      finalState: r.finalState,
    })),
  };
  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  console.log(`\nManifest written to ${path.join(outDir, 'manifest.json')}`);
}

if (isMainThread) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
} else {
  runWorkerMatch(workerData)
    .then((res) => parentPort.postMessage(res))
    .catch((err) => {
      console.error(`Worker error [${workerData?.matchId}]:`, err);
      process.exit(1);
    });
}
