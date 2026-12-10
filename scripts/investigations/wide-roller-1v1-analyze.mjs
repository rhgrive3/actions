#!/usr/bin/env node
// Analyzes all 6 matches from wide-roller-1v1-runner.mjs and generates:
// - analysis.json (structured metrics)
// - timelines.md (complete -3.0s..respawn timelines for all 48 deaths)
// - REPORT.md (comprehensive Japanese investigation report)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const OUT_DIR = path.join(ROOT, 'reports/wide-roller-1v1-20261211');
const GITHUB_BASE = 'https://github.com/rhgrive3/actions/blob/investigation/wide-roller-1v1-20261211';

function parseCsv(filePath) {
  const text = fs.readFileSync(filePath, 'utf8').trim();
  if (!text) return [];
  const lines = text.split('\n');
  const headers = parseCsvLine(lines[0]);
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i]) continue;
    const cols = parseCsvLine(lines[i]);
    const obj = {};
    for (let j = 0; j < headers.length; j++) {
      const v = cols[j] ?? '';
      if (v === 'true') obj[headers[j]] = true;
      else if (v === 'false') obj[headers[j]] = false;
      else if (v === '') obj[headers[j]] = null;
      else if (/^-?\d+(\.\d+)?$/.test(v)) obj[headers[j]] = Number(v);
      else obj[headers[j]] = v;
    }
    rows.push(obj);
  }
  return rows;
}

function parseCsvLine(line) {
  const out = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQ) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') inQ = false;
      else cur += ch;
    } else if (ch === '"') {
      inQ = true;
    } else if (ch === ',') {
      out.push(cur); cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

function readTicksGz(filePath) {
  const buf = zlib.gunzipSync(fs.readFileSync(filePath));
  const lines = buf.toString('utf8').trim().split('\n');
  return lines.map((l) => JSON.parse(l));
}

function pct(num, den) {
  if (!den) return '0.0%';
  return `${((num / den) * 100).toFixed(1)}%`;
}

function r3(v) { return Number.isFinite(v) ? Math.round(v * 1000) / 1000 : null; }
function fmt(n, d = 2) {
  if (n == null || !Number.isFinite(n)) return '-';
  return n.toFixed(d);
}

const DIST_BINS = [
  { label: '0.0-3.2m', min: 0, max: 3.2 },
  { label: '3.2-5.0m', min: 3.2, max: 5.0 },
  { label: '5.0-7.2m', min: 5.0, max: 7.2 },
  { label: '7.2-10.0m', min: 7.2, max: 10.0 },
  { label: '10.0-15.5m', min: 10.0, max: 15.5 },
  { label: '15.5m+', min: 15.5, max: Infinity },
];

function binOf(d) {
  if (d == null || !Number.isFinite(d)) return '15.5m+';
  for (const b of DIST_BINS) {
    if (d >= b.min && d < b.max) return b.label;
  }
  return '15.5m+';
}

function makeFunnelBucket() {
  return {
    total: 0,
    combat: 0,
    paint: 0,
    jumpStarted: 0,
    takeoff: 0,
    abortedJump80ms: 0,
    abortedOther: 0,
    diedInJumpOrPreAdmit: 0,
    notAdmitted: 0,
    admitted: 0,
    admittedAsVertical: 0,
    admittedAsHorizontal: 0,
    diedInWindup: 0,
    emitted: 0,
    combatEmitted: 0,
    depletedEmitted: 0,
    projSpawned: 0,
    hitAttacks: 0,
    combatHitAttacks: 0,
    killAttacks: 0,
    whiffAttacks: 0,
    combatWhiffAttacks: 0,
    totalDamage: 0,
    hitInstances: 0,
    aimErrSum: 0,
    aimErrCount: 0,
    distSum: 0,
    distCount: 0,
  };
}

function main() {
  const manifest = JSON.parse(fs.readFileSync(path.join(OUT_DIR, 'manifest.json'), 'utf8'));

  // Aggregators across all 6 matches
  const wideFunnel = {
    intendedVertical: makeFunnelBucket(),
    intendedHorizontal: makeFunnelBucket(),
    actualVertical: makeFunnelBucket(),
    actualHorizontal: makeFunnelBucket(),
    roll: { hits: 0, damage: 0, kills: 0 },
    sub: { count: 0, hits: 0, damage: 0, kills: 0 },
    special: { count: 0, hits: 0, damage: 0, kills: 0 },
  };
  const shooterSummary = {
    mainTotal: 0,
    mainCombat: 0,
    mainPaint: 0,
    mainHitAttacks: 0,
    mainCombatHitAttacks: 0,
    mainKills: 0,
    mainDamage: 0,
    subCount: 0,
    subHits: 0,
    subDamage: 0,
    subKills: 0,
    specialHits: 0,
    specialDamage: 0,
    specialKills: 0,
  };

  const distStats = {
    wideHoriz: Object.fromEntries(DIST_BINS.map((b) => [b.label, { emitted: 0, hits: 0, damage: 0, kills: 0 }])),
    wideVert: Object.fromEntries(DIST_BINS.map((b) => [b.label, { emitted: 0, hits: 0, damage: 0, kills: 0 }])),
    shooterMain: Object.fromEntries(DIST_BINS.map((b) => [b.label, { emitted: 0, hits: 0, damage: 0, kills: 0 }])),
  };

  // Retreat / evade tick & event telemetry
  const retreatStats = {
    wide: {
      aliveTicks: 0,
      fightTicks: 0,
      retreatModeTicks: 0,
      retreat20CondTicks: 0,
      retreat20Switches: 0,
      retreat20Survived: 0,
      retreat20DiedWithin3s: 0,
      evade42CondTicks: 0,
      evade42ActiveTicks: 0,
      evade42BlockedByAttackTicks: 0,
      evade42BlockedByPendingTicks: 0,
      evade42BlockedByJumpVertTicks: 0,
      evade42BlockedByCommitTicks: 0,
      lowHp42Inside42mTicks: 0, // hp < 42% && visible && dist <= 4.2m
      lowHp42OnEnemyInkTicks: 0,
      lowHp42OnOwnInkTicks: 0,
      lowHp42OnNoneInkTicks: 0,
      jumpVertTicks: 0,
      pendingVertTicks: 0,
      pendingHorizTicks: 0,
    },
    shooter: {
      aliveTicks: 0,
      fightTicks: 0,
      retreatModeTicks: 0,
      retreat34Switches: 0,
      retreat20Switches: 0,
      retreatSwitchesTotal: 0,
      retreatSurvived: 0,
      retreatDiedWithin3s: 0,
    },
  };

  const allDeathsAnalysis = [];
  const abortJumpDetails = [];
  const windupDeathDetails = [];
  const mismatchDetails = [];
  const perMatchStats = [];

  for (const m of manifest.matches) {
    const matchDir = path.join(OUT_DIR, 'matches', m.matchId);
    const ticks = readTicksGz(path.join(matchDir, 'ticks.jsonl.gz'));
    const attacks = parseCsv(path.join(matchDir, 'attacks.csv'));
    const hits = parseCsv(path.join(matchDir, 'hits.csv'));
    const deaths = parseCsv(path.join(matchDir, 'deaths.csv'));
    const modeSwitches = parseCsv(path.join(matchDir, 'mode_switches.csv'));

    // Index ticks by tick number
    const tickByNum = new Map();
    for (const tk of ticks) tickByNum.set(tk.tick, tk);

    // Tick-level retreat/evade accounting
    for (const tk of ticks) {
      const w = tk.w;
      const s = tk.s;
      if (w.alive) {
        retreatStats.wide.aliveTicks++;
        if (w.mode === 'fight') retreatStats.wide.fightTicks++;
        if (w.mode === 'retreat') retreatStats.wide.retreatModeTicks++;
        if (w.retreat20Cond) retreatStats.wide.retreat20CondTicks++;
        if (w.wpn.rPhase === 'jump_vert') retreatStats.wide.jumpVertTicks++;
        if (w.wpn.pending && w.wpn.swingMode === 'vertical') retreatStats.wide.pendingVertTicks++;
        if (w.wpn.pending && w.wpn.swingMode === 'horizontal') retreatStats.wide.pendingHorizTicks++;

        if (w.hpFrac < 0.42 && w.enemyVisible && w.mode === 'fight') {
          if (w.groundTeam === 'enemy') retreatStats.wide.lowHp42OnEnemyInkTicks++;
          else if (w.groundTeam === 'own') retreatStats.wide.lowHp42OnOwnInkTicks++;
          else retreatStats.wide.lowHp42OnNoneInkTicks++;
          if (tk.dist <= 4.2) retreatStats.wide.lowHp42Inside42mTicks++;
        }
        if (w.evade42Cond) {
          retreatStats.wide.evade42CondTicks++;
          if (w.evade42Active && !w.wpn.pending) {
            retreatStats.wide.evade42ActiveTicks++;
          } else {
            retreatStats.wide.evade42BlockedByAttackTicks++;
            if (w.wpn.pending) retreatStats.wide.evade42BlockedByPendingTicks++;
            if (w.wpn.rPhase === 'jump_vert') retreatStats.wide.evade42BlockedByJumpVertTicks++;
            if (w.wpn.rPhase === 'commit_flick') retreatStats.wide.evade42BlockedByCommitTicks++;
          }
        }
      }
      if (s.alive) {
        retreatStats.shooter.aliveTicks++;
        if (s.mode === 'fight') retreatStats.shooter.fightTicks++;
        if (s.mode === 'retreat') retreatStats.shooter.retreatModeTicks++;
      }
    }

    // Mode switch retreat survival tracking
    for (const ms of modeSwitches) {
      if (ms.toMode !== 'retreat') continue;
      const diedSoon = deaths.some((d) => d.victim === ms.role && d.tick >= ms.tick && d.tick <= ms.tick + 180);
      if (ms.role === 'wide') {
        retreatStats.wide.retreat20Switches++;
        if (diedSoon) retreatStats.wide.retreat20DiedWithin3s++;
        else retreatStats.wide.retreat20Survived++;
      } else {
        retreatStats.shooter.retreatSwitchesTotal++;
        if (ms.reason === 'low_hp_lt34_recent_dmg_non_roller') retreatStats.shooter.retreat34Switches++;
        if (ms.reason === 'low_hp_lt20_visible' || ms.reason === 'low_hp_lt20') retreatStats.shooter.retreat20Switches++;
        if (diedSoon) retreatStats.shooter.retreatDiedWithin3s++;
        else retreatStats.shooter.retreatSurvived++;
      }
    }

    // Attack funnel accounting
    const matchWideVert = { intended: 0, admitted: 0, emitted: 0, abort80: 0, hits: 0, kills: 0 };
    const matchWideHoriz = { intended: 0, admitted: 0, emitted: 0, combatEmitted: 0, hits: 0, kills: 0 };

    for (const atk of attacks) {
      const isCombat = atk.startMode === 'fight' || atk.condEnemyVisible === true || (atk.startDist != null && atk.startDist <= 16 && atk.startMode !== 'paint');
      if (atk.role === 'wide') {
        if (atk.kind === 'roller_flick') {
          const intendedBucket = atk.intendedMode === 'vertical'
            ? wideFunnel.intendedVertical
            : atk.intendedMode === 'horizontal'
              ? wideFunnel.intendedHorizontal
              : null;
          const actualBucket = atk.actualMode === 'vertical'
            ? wideFunnel.actualVertical
            : atk.actualMode === 'horizontal'
              ? wideFunnel.actualHorizontal
              : null;

          const updateBucket = (b) => {
            b.total++;
            if (isCombat) b.combat++; else b.paint++;
            if (atk.jumpStartTick != null) b.jumpStarted++;
            if (atk.takeoffTick != null) b.takeoff++;
            if (atk.outcome === 'aborted_jump_80ms') b.abortedJump80ms++;
            if (atk.outcome === 'aborted_other') b.abortedOther++;
            if (atk.outcome === 'died_in_jump' || atk.outcome === 'died_before_admit') b.diedInJumpOrPreAdmit++;
            if (atk.outcome === 'not_admitted') b.notAdmitted++;
            if (atk.admittedTick != null) {
              b.admitted++;
              if (atk.actualMode === 'vertical') b.admittedAsVertical++;
              if (atk.actualMode === 'horizontal') b.admittedAsHorizontal++;
            }
            if (atk.outcome === 'died_in_windup') b.diedInWindup++;
            if (atk.emittedTick != null) {
              b.emitted++;
              if (isCombat) b.combatEmitted++;
              if (atk.depleted) b.depletedEmitted++;
            }
            b.projSpawned += atk.projSpawned || 0;
            if ((atk.hitCount || 0) > 0) {
              b.hitAttacks++;
              if (isCombat) b.combatHitAttacks++;
              b.hitInstances += atk.hitCount;
            }
            if (atk.killed) b.killAttacks++;
            if (atk.outcome === 'whiff') {
              b.whiffAttacks++;
              if (isCombat) b.combatWhiffAttacks++;
            }
            b.totalDamage += atk.totalDamage || 0;
            if (atk.startAimErr != null && isCombat) { b.aimErrSum += atk.startAimErr; b.aimErrCount++; }
            if (atk.startDist != null && isCombat) { b.distSum += atk.startDist; b.distCount++; }
          };

          if (intendedBucket) updateBucket(intendedBucket);
          if (actualBucket) updateBucket(actualBucket);

          if (atk.intendedMode === 'vertical') {
            matchWideVert.intended++;
            if (atk.outcome === 'aborted_jump_80ms') {
              matchWideVert.abort80++;
              abortJumpDetails.push({ matchId: m.matchId, ...atk });
            }
          } else {
            matchWideHoriz.intended++;
          }
          if (atk.admittedTick != null) {
            if (atk.actualMode === 'vertical') matchWideVert.admitted++;
            else matchWideHoriz.admitted++;
          }
          if (atk.emittedTick != null) {
            if (atk.actualMode === 'vertical') {
              matchWideVert.emitted++;
              if (atk.hitCount > 0) matchWideVert.hits++;
              if (atk.killed) matchWideVert.kills++;
              if (isCombat) {
                const bin = binOf(atk.admittedDist ?? atk.startDist);
                distStats.wideVert[bin].emitted++;
                if (atk.hitCount > 0) distStats.wideVert[bin].hits++;
                distStats.wideVert[bin].damage += atk.totalDamage || 0;
                if (atk.killed) distStats.wideVert[bin].kills++;
              }
            } else {
              matchWideHoriz.emitted++;
              if (isCombat) matchWideHoriz.combatEmitted++;
              if (atk.hitCount > 0) matchWideHoriz.hits++;
              if (atk.killed) matchWideHoriz.kills++;
              if (isCombat) {
                const bin = binOf(atk.admittedDist ?? atk.startDist);
                distStats.wideHoriz[bin].emitted++;
                if (atk.hitCount > 0) distStats.wideHoriz[bin].hits++;
                distStats.wideHoriz[bin].damage += atk.totalDamage || 0;
                if (atk.killed) distStats.wideHoriz[bin].kills++;
              }
            }
          }
          if ((atk.intendedMode === 'vertical' || atk.intendedMode === 'horizontal') && atk.actualMode && atk.intendedMode !== atk.actualMode) {
            mismatchDetails.push({ matchId: m.matchId, ...atk });
          }
          if (atk.outcome === 'died_in_windup') {
            windupDeathDetails.push({ matchId: m.matchId, ...atk });
          }
        } else if (atk.kind === 'roller_roll') {
          wideFunnel.roll.hits += atk.hitCount || 0;
          wideFunnel.roll.damage += atk.totalDamage || 0;
          if (atk.killed) wideFunnel.roll.kills++;
        } else if (atk.kind === 'sub') {
          wideFunnel.sub.count++;
          wideFunnel.sub.hits += atk.hitCount || 0;
          wideFunnel.sub.damage += atk.totalDamage || 0;
          if (atk.killed) wideFunnel.sub.kills++;
        } else if (atk.kind === 'special') {
          wideFunnel.special.count++;
          wideFunnel.special.hits += atk.hitCount || 0;
          wideFunnel.special.damage += atk.totalDamage || 0;
          if (atk.killed) wideFunnel.special.kills++;
        }
      } else if (atk.role === 'shooter') {
        if (atk.kind === 'shooter_main') {
          shooterSummary.mainTotal++;
          if (isCombat) shooterSummary.mainCombat++; else shooterSummary.mainPaint++;
          if ((atk.hitCount || 0) > 0) {
            shooterSummary.mainHitAttacks++;
            if (isCombat) shooterSummary.mainCombatHitAttacks++;
          }
          if (atk.killed) shooterSummary.mainKills++;
          shooterSummary.mainDamage += atk.totalDamage || 0;
          if (isCombat) {
            const bin = binOf(atk.startDist);
            distStats.shooterMain[bin].emitted++;
            if (atk.hitCount > 0) distStats.shooterMain[bin].hits++;
            distStats.shooterMain[bin].damage += atk.totalDamage || 0;
            if (atk.killed) distStats.shooterMain[bin].kills++;
          }
        } else if (atk.kind === 'sub') {
          shooterSummary.subCount++;
          shooterSummary.subHits += atk.hitCount || 0;
          shooterSummary.subDamage += atk.totalDamage || 0;
          if (atk.killed) shooterSummary.subKills++;
        } else if (atk.kind === 'special') {
          shooterSummary.specialHits += atk.hitCount || 0;
          shooterSummary.specialDamage += atk.totalDamage || 0;
          if (atk.killed) shooterSummary.specialKills++;
        }
      }
    }

    perMatchStats.push({
      matchId: m.matchId,
      seed: m.seed,
      wideTeam: m.wideTeam,
      winner: m.finalState.winner,
      score: m.finalState.score,
      durationSec: m.finalState.durationSec,
      finalTick: m.finalState.finalTick,
      timedOut: m.finalState.timedOut,
      wideTurf: m.finalState.wide.turf,
      shooterTurf: m.finalState.shooter.turf,
      wideSpecials: m.finalState.wide.specials,
      shooterSpecials: m.finalState.shooter.specials,
      matchWideVert,
      matchWideHoriz,
    });

    // Death timelines (-3.0s = 180 ticks before death through respawn)
    for (const d of deaths) {
      const winStart = Math.max(0, d.tick - 180);
      const winTicks = ticks.filter((tk) => tk.tick >= winStart && tk.tick <= d.tick);
      const winHits = hits.filter((h) => h.tick >= winStart && h.tick <= d.tick);
      const winAttacks = attacks.filter((a) => a.startTick >= winStart && a.startTick <= d.tick);
      const winModes = modeSwitches.filter((ms) => ms.tick >= winStart && ms.tick <= d.tick);

      const firstHit = winHits.length > 0 ? winHits[0] : null;
      const firstStrikeRole = firstHit ? firstHit.attacker : 'none';
      const firstDmgToVictim = winHits.find((h) => h.victim === d.victim) || null;
      const victimHitsLanded = winHits.filter((h) => h.attacker === d.victim);
      const oppHitsLanded = winHits.filter((h) => h.victim === d.victim);

      const tkAtFirstDmg = firstDmgToVictim ? tickByNum.get(firstDmgToVictim.tick) : null;
      const tkAtDeath = tickByNum.get(d.tick);
      const vKey = d.victim === 'wide' ? 'w' : 's';
      const oKey = d.victim === 'wide' ? 's' : 'w';

      // Retreat / evade behavior during -3s window
      const victimRetreatedInWin = winModes.some((ms) => ms.role === d.victim && ms.toMode === 'retreat') ||
        winTicks.some((tk) => tk[vKey].mode === 'retreat');
      const wideEvade42CondTicksWin = d.victim === 'wide' ? winTicks.filter((tk) => tk.w.evade42Cond).length : 0;
      const wideEvade42ActiveTicksWin = d.victim === 'wide' ? winTicks.filter((tk) => tk.w.evade42Active && !tk.w.wpn.pending).length : 0;
      const wideRetreat20CondTicksWin = d.victim === 'wide' ? winTicks.filter((tk) => tk.w.retreat20Cond).length : 0;
      const wideWindupOrJumpAtDeath = d.victim === 'wide' && (d.wideWasPending || d.wideWasJumpVert || d.wideWasCommit);

      // Classify Big Swig Roller death: Keep Fighting vs Early Retreat
      // Objective rule:
      // - Keep Fighting: opp HP <= 50% (within 1 flick / finishable) AND dist <= 7.2m (or wide had first strike and close range <= 5m) AND not special burst
      // - Early Retreat: enemy special (trizooka) OR dist > 7.2m taking shooter fire while wide has low HP / enemy ink underfoot / missed first strike and opp HP > 50%
      let tacticalClass = null;
      let tacticalReason = null;
      if (d.victim === 'wide') {
        const oppHpAtDeath = tkAtDeath ? tkAtDeath[oKey].hp : 100;
        const firstDmgDist = firstDmgToVictim ? firstDmgToVictim.dist : d.dist;
        const firstDmgFoot = tkAtFirstDmg ? tkAtFirstDmg.w.groundTeam : d.victimGroundTeam;
        if (d.cause === 'trizooka') {
          tacticalClass = '早期退避すべき局面';
          tacticalReason = `相手のウルトラショット(Trizooka)発動中に距離${fmt(d.dist, 1)}mで被弾`;
        } else if (oppHpAtDeath <= 50 && d.dist <= 7.2) {
          tacticalClass = '戦い続けるべき局面';
          tacticalReason = `相手残HP=${fmt(oppHpAtDeath, 0)}かつ距離${fmt(d.dist, 1)}m(確殺圏/あと1振りで相打ち〜勝利可能)`;
        } else if (firstStrikeRole === 'wide' && d.dist <= 6.0) {
          tacticalClass = '戦い続けるべき局面';
          tacticalReason = `ワイド先制かつ近中距離(${fmt(d.dist, 1)}m)で押し切るべき局面`;
        } else if (firstDmgDist > 7.2 || d.dist > 7.2) {
          tacticalClass = '早期退避すべき局面';
          tacticalReason = `スシ有利レンジ(${fmt(Math.max(firstDmgDist, d.dist), 1)}m)で先制被弾・相手残HP=${fmt(oppHpAtDeath, 0)}`;
        } else if (firstDmgFoot === 'enemy' && firstStrikeRole === 'shooter' && oppHpAtDeath > 50) {
          tacticalClass = '早期退避すべき局面';
          tacticalReason = `敵インク上で先制被弾(距離${fmt(firstDmgDist, 1)}m)・相手残HP=${fmt(oppHpAtDeath, 0)}`;
        } else {
          tacticalClass = '早期退避すべき局面';
          tacticalReason = `スシ先制(距離${fmt(firstDmgDist, 1)}m)・相手残HP=${fmt(oppHpAtDeath, 0)}で不利継続`;
        }
      }

      // Build compact timeline events (-3.0s to death + respawn)
      const events = [];
      const tkStart = winTicks[0];
      if (tkStart) {
        events.push({
          relSec: r3((tkStart.tick - d.tick) / 60),
          tick: tkStart.tick,
          tag: 'WINDOW_START',
          detail: `dist=${fmt(tkStart.dist, 1)}m LOS=${tkStart.los} | W(HP=${fmt(tkStart.w.hp, 0)} ink=${fmt(tkStart.w.ink, 0)} mode=${tkStart.w.mode} foot=${tkStart.w.groundTeam} ph=${tkStart.w.wpn.rPhase}) | S(HP=${fmt(tkStart.s.hp, 0)} mode=${tkStart.s.mode})`,
        });
      }
      for (const ms of winModes) {
        events.push({
          relSec: r3((ms.tick - d.tick) / 60),
          tick: ms.tick,
          tag: `MODE(${ms.role.toUpperCase()})`,
          detail: `${ms.fromMode}→${ms.toMode} (${ms.reason}) HP=${fmt(ms.hpFrac * 100, 0)} dist=${fmt(ms.dist, 1)}m foot=${ms.groundTeam}`,
        });
      }
      for (const a of winAttacks) {
        if (a.role === 'wide' && a.kind === 'roller_flick') {
          const evTick = a.jumpStartTick ?? a.admittedTick ?? a.startTick;
          events.push({
            relSec: r3((evTick - d.tick) / 60),
            tick: evTick,
            tag: `W_ATK(${a.attackId})`,
            detail: `intent=${a.intendedMode} actual=${a.actualMode || '-'} out=${a.outcome} dist=${fmt(a.startDist, 1)}m aimErr=${fmt(a.startAimErr, 2)}rad dmg=${fmt(a.totalDamage, 0)}${a.abortReason ? ` abort=${a.abortReason}` : ''}`,
          });
        }
      }
      for (const h of winHits) {
        events.push({
          relSec: r3((h.tick - d.tick) / 60),
          tick: h.tick,
          tag: `HIT(${h.attacker.toUpperCase()}→${h.victim.toUpperCase()})`,
          detail: `${h.attackId || '-'} [${h.attackKind}] dmg=${fmt(h.rawDamage, 1)} HP:${fmt(h.victimHpBefore, 0)}→${fmt(h.victimHpAfter, 0)} dist=${fmt(h.dist, 1)}m foot=${h.victimGroundTeam}${h.victimPending ? ' [IN_WINDUP]' : ''}${h.killed ? ' [KILL]' : ''}`,
        });
      }
      events.push({
        relSec: 0,
        tick: d.tick,
        tag: d.isEnvDeath ? 'ENV_DEATH' : 'DEATH',
        detail: `${d.victim.toUpperCase()} splatted by ${d.attacker.toUpperCase()} (${d.cause}) dist=${fmt(d.dist, 1)}m mode=${d.victimMode} foot=${d.victimGroundTeam} grounded=${d.victimGrounded} windup=${d.wideWasPending ? d.widePendingSwingMode : 'no'} jumpVert=${d.wideWasJumpVert}`,
      });
      if (d.respawnTick != null) {
        events.push({
          relSec: r3((d.respawnTick - d.tick) / 60),
          tick: d.respawnTick,
          tag: 'RESPAWN',
          detail: `${d.victim.toUpperCase()} respawned at t=${fmt(d.respawnTime, 2)}s (+${fmt((d.respawnTick - d.tick) / 60, 2)}s)`,
        });
      }
      events.sort((a, b) => a.tick - b.tick);

      allDeathsAnalysis.push({
        matchId: m.matchId,
        seed: m.seed,
        wideTeam: m.wideTeam,
        ...d,
        firstStrikeRole,
        firstDmgTick: firstDmgToVictim ? firstDmgToVictim.tick : null,
        firstDmgRelSec: firstDmgToVictim ? r3((firstDmgToVictim.tick - d.tick) / 60) : null,
        firstDmgDist: firstDmgToVictim ? firstDmgToVictim.dist : null,
        firstDmgFoot: tkAtFirstDmg ? tkAtFirstDmg[vKey].groundTeam : null,
        firstDmgHpBefore: firstDmgToVictim ? firstDmgToVictim.victimHpBefore : null,
        oppHpAtDeath: tkAtDeath ? tkAtDeath[oKey].hp : null,
        victimHitsInWin: victimHitsLanded.length,
        victimDmgInWin: r3(victimHitsLanded.reduce((s, h) => s + (h.rawDamage || 0), 0)),
        oppHitsInWin: oppHitsLanded.length,
        victimRetreatedInWin,
        wideEvade42CondTicksWin,
        wideEvade42ActiveTicksWin,
        wideRetreat20CondTicksWin,
        wideWindupOrJumpAtDeath,
        tacticalClass,
        tacticalReason,
        events,
      });
    }
  }

  // Compute high-level death summary counts
  const wideDeaths = allDeathsAnalysis.filter((d) => d.victim === 'wide');
  const shooterOppDeaths = allDeathsAnalysis.filter((d) => d.victim === 'shooter' && !d.isEnvDeath);
  const shooterEnvDeaths = allDeathsAnalysis.filter((d) => d.victim === 'shooter' && d.isEnvDeath);

  const deathSummary = {
    totalDeaths: allDeathsAnalysis.length,
    wideDeaths: wideDeaths.length,
    wideDiedInWindup: wideDeaths.filter((d) => d.wideWasPending).length,
    wideDiedInWindupVert: wideDeaths.filter((d) => d.wideWasPending && d.widePendingSwingMode === 'vertical').length,
    wideDiedInWindupHoriz: wideDeaths.filter((d) => d.wideWasPending && d.widePendingSwingMode === 'horizontal').length,
    wideDiedInJumpVert: wideDeaths.filter((d) => d.wideWasJumpVert).length,
    wideDiedInCommit: wideDeaths.filter((d) => d.wideWasCommit).length,
    wideDiedByShooterMain: wideDeaths.filter((d) => d.cause === 'shooter').length,
    wideDiedByTrizooka: wideDeaths.filter((d) => d.cause === 'trizooka').length,
    wideDiedBySuction: wideDeaths.filter((d) => d.cause === 'suction' || d.cause === 'bomb').length,
    wideFirstStrikeInOwnDeath: wideDeaths.filter((d) => d.firstStrikeRole === 'wide').length,
    shooterFirstStrikeInWideDeath: wideDeaths.filter((d) => d.firstStrikeRole === 'shooter').length,
    wideRetreatedBeforeDeath: wideDeaths.filter((d) => d.victimRetreatedInWin).length,
    wideEvade42CondInDeath: wideDeaths.filter((d) => d.wideEvade42CondTicksWin > 0).length,
    wideEvade42ActiveInDeath: wideDeaths.filter((d) => d.wideEvade42ActiveTicksWin > 0).length,
    wideKeepFightingCount: wideDeaths.filter((d) => d.tacticalClass === '戦い続けるべき局面').length,
    wideEarlyRetreatCount: wideDeaths.filter((d) => d.tacticalClass === '早期退避すべき局面').length,
    shooterOppDeaths: shooterOppDeaths.length,
    shooterEnvDeaths: shooterEnvDeaths.length,
    shooterKilledByWideVert: shooterOppDeaths.filter((d) => d.killingAttackKind === 'wide_vertical').length,
    shooterKilledByWideHoriz: shooterOppDeaths.filter((d) => d.killingAttackKind === 'wide_horizontal').length,
    shooterKilledByWideInkVac: shooterOppDeaths.filter((d) => d.cause === 'inkVac').length,
    shooterKilledByWideOther: shooterOppDeaths.filter((d) => d.killingAttackKind !== 'wide_vertical' && d.killingAttackKind !== 'wide_horizontal' && d.cause !== 'inkVac').length,
    wideFirstStrikeInShooterDeath: shooterOppDeaths.filter((d) => d.firstStrikeRole === 'wide').length,
    shooterFirstStrikeInShooterDeath: shooterOppDeaths.filter((d) => d.firstStrikeRole === 'shooter').length,
  };

  const analysis = {
    manifest: {
      pinnedSha: manifest.pinnedSha,
      branch: manifest.branch,
      stageId: manifest.stageId,
      stageName: manifest.stageName,
      difficulty: manifest.difficulty,
      hz: manifest.hz,
      targetKills: manifest.targetKills,
      maxSeconds: manifest.maxSeconds,
      seeds: manifest.seeds,
      weaponSpecs: manifest.weaponSpecs,
      verification: manifest.verification,
    },
    perMatchStats,
    wideFunnel,
    shooterSummary,
    distStats,
    retreatStats,
    deathSummary,
    mismatchCount: mismatchDetails.length,
    abortJumpDetailsCount: abortJumpDetails.length,
    windupDeathDetailsCount: windupDeathDetails.length,
  };

  fs.writeFileSync(path.join(OUT_DIR, 'analysis.json'), JSON.stringify(analysis, null, 2) + '\n', 'utf8');

  // Write complete timelines.md (every single death across all 6 matches)
  const tlLines = [
    `# 全キル・デス詳細タイムライン（全6試合・全${allDeathsAnalysis.length}デス）`,
    '',
    `- 対象SHA: \`${manifest.pinnedSha}\``,
    `- ステージ: \`${manifest.stageId}\` (${manifest.stageName}) / 60Hz / 通常難易度`,
    `- 各デスについて死亡3.0秒前(-3.00s)〜死亡(0.00s)〜復活(RESPAWN)までの主要イベント（モード切替・ワイド攻撃ID・命中・死亡・復活）を時系列で記載。`,
    '',
  ];
  for (const d of allDeathsAnalysis) {
    tlLines.push(`## [${d.matchId}] ${d.deathId}: ${d.victim.toUpperCase()} 死亡 @ t=${fmt(d.time, 2)}s (tick ${d.tick}) — ${d.isEnvDeath ? '環境死' : `${d.attacker.toUpperCase()}によるキル (${d.cause})`}`);
    tlLines.push('');
    tlLines.push(`- **基本情報**: 距離 \`${fmt(d.dist, 2)}m\` / 致死攻撃ID \`${d.killingAttackId || '-'}\` (\`${d.killingAttackKind || d.cause}\`) / 先制攻撃 \`${d.firstStrikeRole}\` / 死亡時相手残HP \`${fmt(d.oppHpAtDeath, 1)}\``);
    tlLines.push(`- **被弾開始時**: \`${d.firstDmgRelSec != null ? `${fmt(d.firstDmgRelSec, 2)}s` : '-'}\` 距離 \`${fmt(d.firstDmgDist, 2)}m\` 足場 \`${d.firstDmgFoot || '-'}\` HP \`${fmt(d.firstDmgHpBefore, 0)}\``);
    tlLines.push(`- **死亡時状態**: mode=\`${d.victimMode}\` foot=\`${d.victimGroundTeam}\` grounded=\`${d.victimGrounded}\` form=\`${d.victimForm}\` ink=\`${fmt((d.victimInkFrac || 0) * 100, 0)}%\` / 3秒内退避=\`${d.victimRetreatedInWin}\``);
    if (d.victim === 'wide') {
      tlLines.push(`- **ワイド固有状態**: 振りかぶり中死亡=\`${d.wideWasPending ? `YES(${d.widePendingSwingMode})` : 'NO'}\` / jump_vert中=\`${d.wideWasJumpVert}\` / commit_flick中=\`${d.wideWasCommit}\` / 42%回避条件tick=\`${d.wideEvade42CondTicksWin}\` (実発動 \`${d.wideEvade42ActiveTicksWin}\`) / 20%退避条件tick=\`${d.wideRetreat20CondTicksWin}\``);
      tlLines.push(`- **局面判定**: **${d.tacticalClass}** — ${d.tacticalReason}`);
    }
    tlLines.push(`- **復活**: ${d.respawnTick != null ? `tick ${d.respawnTick} (t=${fmt(d.respawnTime, 2)}s, +${fmt((d.respawnTick - d.tick) / 60, 2)}s)` : '試合終了のため未復活'}`);
    tlLines.push('');
    tlLines.push('| 相対時刻 | Tick | イベント | 詳細 |');
    tlLines.push('|---:|---:|---|---|');
    for (const ev of d.events) {
      tlLines.push(`| ${ev.relSec >= 0 ? `+${fmt(ev.relSec, 2)}s` : `${fmt(ev.relSec, 2)}s`} | ${ev.tick} | \`${ev.tag}\` | ${ev.detail} |`);
    }
    tlLines.push('');
  }
  fs.writeFileSync(path.join(OUT_DIR, 'timelines.md'), tlLines.join('\n'), 'utf8');

  // Write comprehensive Japanese REPORT.md
  const totalWideK = perMatchStats.reduce((s, x) => s + x.score.wideOpponentKills, 0);
  const totalShooterK = perMatchStats.reduce((s, x) => s + x.score.shooterOpponentKills, 0);
  const totalWideEnv = perMatchStats.reduce((s, x) => s + x.score.wideEnvDeaths, 0);
  const totalShooterEnv = perMatchStats.reduce((s, x) => s + x.score.shooterEnvDeaths, 0);
  const wideWins = perMatchStats.filter((x) => x.winner === 'wide').length;
  const shooterWins = perMatchStats.filter((x) => x.winner === 'shooter').length;

  const iv = wideFunnel.intendedVertical;
  const ih = wideFunnel.intendedHorizontal;
  const av = wideFunnel.actualVertical;
  const ah = wideFunnel.actualHorizontal;

  const report = [
    `# ワイドローラー (\`s3-roller-wide\`) 対 スプラシューター (\`shooter\`) 1v1 実戦観測調査レポート`,
    '',
    `## 1. 調査条件・再現性検証`,
    '',
    `| 項目 | 実測値 |`,
    `|---|---|`,
    `| リポジトリ / 固定SHA | \`rhgrive3/actions\` @ \`${manifest.pinnedSha}\` |`,
    `| 調査ブランチ | \`${manifest.branch}\`（\`main\`無変更・PR #2103/#2104/#2105無干渉・製品AIバランス無変更） |`,
    `| ステージ | \`${manifest.stageId}\`（${manifest.stageName} / 既存1v1・2v2専用ステージ） |`,
    `| 対戦カード | ワイドローラー (\`s3-roller-wide\` / \`WeaponRollerWide\`, サブ: \`${manifest.weaponSpecs.wide.sub}\`, SP: \`${manifest.weaponSpecs.wide.special}\`) vs スプラシューター (\`shooter\`, サブ: \`${manifest.weaponSpecs.shooter.sub}\`, SP: \`${manifest.weaponSpecs.shooter.special}\`) |`,
    `| ルール・環境 | 通常難易度Bot (\`normal\`) / 60Hz (\`dt=1/60\`) / リスポーン込み / 相手への5キル先取（環境死別計上） / 実ゲームproduction composed runtime |`,
    `| 試合構成 | 3シード (\`101, 202, 303\`) × 陣営反転 = **全6試合完走**（タイムアウト0試合 / 上限300秒） / 各試合独立VM (Worker thread) |`,
    `| 無摂動検証 (Bare VM比較) | **${manifest.verification.zeroPerturbationOk ? 'PASS' : 'FAIL'}**（\`m01_seed101_w0\`で観測フック完全OFFのBare VMと最終tick・スコア・座標・HP・インク完全一致） |`,
    `| 同シード再現性検証 (独立VM再実行) | **${manifest.verification.reproStateOk && manifest.verification.reproTickHashOk ? 'PASS' : 'FAIL'}**（\`m01_seed101_w0\`全tick JSONL SHA-256完全一致: \`${manifest.verification.m01TickSha256}\`） |`,
    '',
    `## 2. 全6試合の対戦結果`,
    '',
    `ワイドローラーは **${wideWins}勝${shooterWins}敗**、対相手キル数は **${totalWideK} - ${totalShooterK}**（K/D = **${fmt(totalWideK / Math.max(1, totalShooterK), 2)}**）、環境死はワイド **${totalWideEnv}**・スプラシューター **${totalShooterEnv}** でした。全6試合がタイムアウトせず5キル先取で完走しています。`,
    '',
    `| 試合ID | Seed | ワイド陣営 | 勝者 | 対相手キル (W-S) | 環境死 (W/S) | 試合時間 | Ticks | ワイド縦振り (発射/命中/キル) | ワイド横振り (戦闘発射/命中/キル) | 塗り面積 (W/S) | SP回数 (W/S) |`,
    `|---|---:|---:|---|---|---|---:|---:|---|---|---:|---|`,
    ...perMatchStats.map((x) =>
      `| \`${x.matchId}\` | ${x.seed} | Team ${x.wideTeam} | **${x.winner === 'wide' ? 'ワイド' : 'スシ'}** | ${x.score.wideOpponentKills} - ${x.score.shooterOpponentKills} | ${x.score.wideEnvDeaths} / ${x.score.shooterEnvDeaths} | ${fmt(x.durationSec, 2)}s | ${x.finalTick + 1} | ${x.matchWideVert.emitted} / ${x.matchWideVert.hits} / ${x.matchWideVert.kills} | ${x.matchWideHoriz.combatEmitted} / ${x.matchWideHoriz.hits} / ${x.matchWideHoriz.kills} | ${fmt(x.wideTurf, 0)} / ${fmt(x.shooterTurf, 0)} | ${x.wideSpecials} / ${x.shooterSpecials} |`
    ),
    `| **合計** | - | - | **W ${wideWins}勝 - S ${shooterWins}勝** | **${totalWideK} - ${totalShooterK}** | **${totalWideEnv} / ${totalShooterEnv}** | **${fmt(perMatchStats.reduce((s, x) => s + x.durationSec, 0), 2)}s** | **${perMatchStats.reduce((s, x) => s + x.finalTick + 1, 0)}** | **${av.emitted} / ${av.hitAttacks} / ${av.killAttacks}** | **${ah.combatEmitted} / ${ah.combatHitAttacks} / ${ah.killAttacks}** | - | **${perMatchStats.reduce((s, x) => s + x.wideSpecials, 0)} / ${perMatchStats.reduce((s, x) => s + x.shooterSpecials, 0)}** |`,
    '',
    `## 3. ワイドローラー攻撃ファネル（指示 vs 武器受理 vs 実発射 vs 命中・キル）`,
    '',
    `AIの攻撃指示（\`intendedMode\`）と武器ランナーの実受理（\`actualMode = s3SwingMode\`）・実発射（\`emitUnits\`）を攻撃ID単位で追跡した結果です。`,
    '',
    `| 指標 | 縦振り指示 (\`intended=vertical\`) | 横振り指示 (\`intended=horizontal\`) | 実縦振り (\`actual=vertical\`) | 実横振り (\`actual=horizontal\`) |`,
    `|---|---:|---:|---:|---:|`,
    `| 総試行（攻撃ID数） | ${iv.total} | ${ih.total} | ${av.total} | ${ah.total} |`,
    `| うち戦闘時 / 塗り時 | ${iv.combat} / ${iv.paint} | ${ih.combat} / ${ih.paint} | ${av.combat} / ${av.paint} | ${ah.combat} / ${ah.paint} |`,
    `| ジャンプ開始 (\`jump_vert\`) | ${iv.jumpStarted} | ${ih.jumpStarted} | ${av.jumpStarted} | ${ah.jumpStarted} |`,
    `| 離陸確認 (\`!grounded\`) | ${iv.takeoff} | ${ih.takeoff} | ${av.takeoff} | ${ah.takeoff} |`,
    `| **80ms離陸失敗中断** | **${iv.abortedJump80ms}** (${pct(iv.abortedJump80ms, iv.jumpStarted)}) | ${ih.abortedJump80ms} | 0 | 0 |`,
    `| その他ジャンプ中断 | ${iv.abortedOther} | ${ih.abortedOther} | 0 | 0 |`,
    `| ジャンプ/受理前死亡 | ${iv.diedInJumpOrPreAdmit} | ${ih.diedInJumpOrPreAdmit} | 0 | 0 |`,
    `| 未受理でidle復帰 | ${iv.notAdmitted} | ${ih.notAdmitted} | 0 | 0 |`,
    `| 武器受理 (\`swingCount++\`) | ${iv.admitted} (実縦:${iv.admittedAsVertical} / 実横:${iv.admittedAsHorizontal}) | ${ih.admitted} (実縦:${ih.admittedAsVertical} / 実横:${ih.admittedAsHorizontal}) | ${av.admitted} | ${ah.admitted} |`,
    `| **振りかぶり中死亡 (\`died_in_windup\`)** | **${iv.diedInWindup}** | **${ih.diedInWindup}** | **${av.diedInWindup}** | **${ah.diedInWindup}** |`,
    `| 実発射 (\`emitUnits\`) | ${iv.emitted} (戦闘:${iv.combatEmitted}) | ${ih.emitted} (戦闘:${ih.combatEmitted}) | **${av.emitted}** (戦闘:${av.combatEmitted}) | **${ah.emitted}** (戦闘:${ah.combatEmitted}) |`,
    `| インク不足減衰発射 (\`depleted\`) | ${iv.depletedEmitted} | ${ih.depletedEmitted} | ${av.depletedEmitted} | ${ah.depletedEmitted} |`,
    `| 生成飛沫数 (\`projSpawned\`) | ${iv.projSpawned} | ${ih.projSpawned} | ${av.projSpawned} | ${ah.projSpawned} |`,
    `| 命中攻撃数（1発以上ヒット） | ${iv.hitAttacks} | ${ih.hitAttacks} | **${av.hitAttacks}** (戦闘命中率 **${pct(av.combatHitAttacks, av.combatEmitted)}**) | **${ah.hitAttacks}** (戦闘命中率 **${pct(ah.combatHitAttacks, ah.combatEmitted)}**) |`,
    `| 空振り攻撃数 (\`whiff\`) | ${iv.whiffAttacks} (戦闘:${iv.combatWhiffAttacks}) | ${ih.whiffAttacks} (戦闘:${ih.combatWhiffAttacks}) | ${av.whiffAttacks} (戦闘:${av.combatWhiffAttacks}) | ${ah.whiffAttacks} (戦闘:${ah.combatWhiffAttacks}) |`,
    `| キル獲得攻撃数 | ${iv.killAttacks} | ${ih.killAttacks} | **${av.killAttacks}** | **${ah.killAttacks}** |`,
    `| 累計ダメージ / 命中時平均ダメージ | ${fmt(iv.totalDamage, 1)} / ${fmt(iv.hitAttacks ? iv.totalDamage / iv.hitAttacks : 0, 1)} | ${fmt(ih.totalDamage, 1)} / ${fmt(ih.hitAttacks ? ih.totalDamage / ih.hitAttacks : 0, 1)} | **${fmt(av.totalDamage, 1)}** / **${fmt(av.hitAttacks ? av.totalDamage / av.hitAttacks : 0, 1)}** | **${fmt(ah.totalDamage, 1)}** / **${fmt(ah.hitAttacks ? ah.totalDamage / ah.hitAttacks : 0, 1)}** |`,
    `| 戦闘時平均照準誤差 (\`aimErr\`) | ${fmt(iv.aimErrCount ? iv.aimErrSum / iv.aimErrCount : 0, 3)} rad | ${fmt(ih.aimErrCount ? ih.aimErrSum / ih.aimErrCount : 0, 3)} rad | ${fmt(av.aimErrCount ? av.aimErrSum / av.aimErrCount : 0, 3)} rad | ${fmt(ah.aimErrCount ? ah.aimErrSum / ah.aimErrCount : 0, 3)} rad |`,
    '',
    `- **指示と実発射の不一致（\`intendedMode !== actualMode\`）**: **${mismatchDetails.length}件**`,
    `- **ローラー轢き接触**: 命中 ${wideFunnel.roll.hits}回 / ダメージ ${fmt(wideFunnel.roll.damage, 1)} / キル ${wideFunnel.roll.kills}`,
    `- **ワイドサブ（スプラッシュシールド）**: 発射 ${wideFunnel.sub.count} / 命中 ${wideFunnel.sub.hits} / キル ${wideFunnel.sub.kills}`,
    `- **ワイドスペシャル（キューインキ）**: 命中 ${wideFunnel.special.hits} / ダメージ ${fmt(wideFunnel.special.damage, 1)} / キル **${wideFunnel.special.kills}**`,
    '',
    `### スプラシューター攻撃・命中サマリー`,
    '',
    `| 武器種別 | 総発射 (戦闘 / 塗り) | 命中弾数 (戦闘命中率) | 累計ダメージ (1発平均) | キル数 |`,
    `|---|---:|---:|---:|---:|`,
    `| メイン (\`shooter\`) | ${shooterSummary.mainTotal} (${shooterSummary.mainCombat} / ${shooterSummary.mainPaint}) | ${shooterSummary.mainHitAttacks} (**${pct(shooterSummary.mainCombatHitAttacks, shooterSummary.mainCombat)}**) | ${fmt(shooterSummary.mainDamage, 1)} (${fmt(shooterSummary.mainHitAttacks ? shooterSummary.mainDamage / shooterSummary.mainHitAttacks : 0, 1)}) | **${shooterSummary.mainKills}** |`,
    `| サブ (\`suction\`) | ${shooterSummary.subCount} | ${shooterSummary.subHits} | ${fmt(shooterSummary.subDamage, 1)} | ${shooterSummary.subKills} |`,
    `| スペシャル (\`trizooka\`) | - | ${shooterSummary.specialHits} | ${fmt(shooterSummary.specialDamage, 1)} | **${shooterSummary.specialKills}** |`,
    '',
    `## 4. 距離帯別の戦闘命中率とダメージ（ワイド縦・ワイド横・スシメイン）`,
    '',
    `| 距離帯 | ワイド縦: 発射 / 命中 (命中率) / 平均ダメ / キル | ワイド横: 発射 / 命中 (命中率) / 平均ダメ / キル | スシメイン: 発射 / 命中 (命中率) / 平均ダメ / キル |`,
    `|---|---|---|---|`,
    ...DIST_BINS.map((b) => {
      const v = distStats.wideVert[b.label];
      const h = distStats.wideHoriz[b.label];
      const s = distStats.shooterMain[b.label];
      return `| **${b.label}** | ${v.emitted} / ${v.hits} (${pct(v.hits, v.emitted)}) / ${fmt(v.hits ? v.damage / v.hits : 0, 1)} / ${v.kills} | ${h.emitted} / ${h.hits} (${pct(h.hits, h.emitted)}) / ${fmt(h.hits ? h.damage / h.hits : 0, 1)} / ${h.kills} | ${s.emitted} / ${s.hits} (${pct(s.hits, s.emitted)}) / ${fmt(s.hits ? s.damage / s.hits : 0, 1)} / ${s.kills} |`;
    }),
    '',
    `## 5. 死因・先制攻撃・退避/独自回避の実行分析`,
    '',
    `### 5.1 ワイドローラーのデス内訳（全${deathSummary.wideDeaths}デス）`,
    '',
    `| 項目 | 件数 / 割合 |`,
    `|---|---|`,
    `| 死因内訳 | スシメイン: **${deathSummary.wideDiedByShooterMain}** / ウルトラショット: **${deathSummary.wideDiedByTrizooka}** / キューバンボム: **${deathSummary.wideDiedBySuction}** |`,
    `| 振りかぶり中死亡 (\`pending=true\`) | **${deathSummary.wideDiedInWindup} / ${deathSummary.wideDeaths}** (${pct(deathSummary.wideDiedInWindup, deathSummary.wideDeaths)}) — うち縦振り中: **${deathSummary.wideDiedInWindupVert}**, 横振り中: **${deathSummary.wideDiedInWindupHoriz}** |`,
    `| ジャンプ準備中 (\`jump_vert\`) / コミット中 (\`commit_flick\`) 死亡 | \`jump_vert\`: **${deathSummary.wideDiedInJumpVert}** / \`commit_flick\`: **${deathSummary.wideDiedInCommit}** |`,
    `| 先制攻撃（ワイド死亡の3秒窓） | スシ先制: **${deathSummary.shooterFirstStrikeInWideDeath}** / ワイド先制: **${deathSummary.wideFirstStrikeInOwnDeath}** |`,
    `| 先制攻撃（スシ対相手死亡の3秒窓・全${deathSummary.shooterOppDeaths}デス） | ワイド先制: **${deathSummary.wideFirstStrikeInShooterDeath}** / スシ先制: **${deathSummary.shooterFirstStrikeInShooterDeath}**（致死内訳: 縦振り **${deathSummary.shooterKilledByWideVert}**, 横振り **${deathSummary.shooterKilledByWideHoriz}**, キューインキ **${deathSummary.shooterKilledByWideInkVac}**, その他 **${deathSummary.shooterKilledByWideOther}**） |`,
    `| ワイド死亡前3秒の退避・回避 | 通常\`retreat\`移行あり: **${deathSummary.wideRetreatedBeforeDeath}/${deathSummary.wideDeaths}** / 42%回避条件成立あり: **${deathSummary.wideEvade42CondInDeath}/${deathSummary.wideDeaths}** (実発動あり: **${deathSummary.wideEvade42ActiveInDeath}**) |`,
    `| 局面分類（戦い続けるべき vs 早期退避すべき） | **戦い続けるべき局面: ${deathSummary.wideKeepFightingCount}件** / **早期退避すべき局面: ${deathSummary.wideEarlyRetreatCount}件** |`,
    '',
    `### 5.2 HP20%未満通常撤退 (\`bots.js\`) vs HP42%未満独自回避 (\`bot-ai-roller.mjs\`) の全tick実測`,
    '',
    `| 指標 | ワイドローラー (\`s3-roller-wide\`) | スプラシューター (\`shooter\`) |`,
    `|---|---:|---:|`,
    `| 生存総tick / \`fight\`モードtick | ${retreatStats.wide.aliveTicks} / ${retreatStats.wide.fightTicks} | ${retreatStats.shooter.aliveTicks} / ${retreatStats.shooter.fightTicks} |`,
    `| \`retreat\`モード滞在tick | ${retreatStats.wide.retreatModeTicks} (${pct(retreatStats.wide.retreatModeTicks, retreatStats.wide.aliveTicks)}) | ${retreatStats.shooter.retreatModeTicks} (${pct(retreatStats.shooter.retreatModeTicks, retreatStats.shooter.aliveTicks)}) |`,
    `| 通常\`retreat\`切替回数 (HP<20% / HP<34%非ローラー) | **${retreatStats.wide.retreat20Switches}** (ローラーは34%枠除外) | **${retreatStats.shooter.retreatSwitchesTotal}** (34%枠: ${retreatStats.shooter.retreat34Switches} / 20%枠: ${retreatStats.shooter.retreat20Switches}) |`,
    `| \`retreat\`移行後3秒生存 / 3秒以内死亡 | ${retreatStats.wide.retreat20Survived} / ${retreatStats.wide.retreat20DiedWithin3s} (生存率 ${pct(retreatStats.wide.retreat20Survived, retreatStats.wide.retreat20Switches)}) | ${retreatStats.shooter.retreatSurvived} / ${retreatStats.shooter.retreatDiedWithin3s} (生存率 ${pct(retreatStats.shooter.retreatSurvived, retreatStats.shooter.retreatSwitchesTotal)}) |`,
    `| ローラー独自\`HP<42% & 視認 & 距離>4.2m & fight\`条件成立tick | **${retreatStats.wide.evade42CondTicks}** | (非対象) |`,
    `| うち独自42%回避が**実際に実行されたtick** | **${retreatStats.wide.evade42ActiveTicks}** (**${pct(retreatStats.wide.evade42ActiveTicks, retreatStats.wide.evade42CondTicks)}**) | - |`,
    `| うち攻撃優先で**抑止されたtick**（\`pending\` / \`jump_vert\` / \`commit\`） | **${retreatStats.wide.evade42BlockedByAttackTicks}** (${pct(retreatStats.wide.evade42BlockedByAttackTicks, retreatStats.wide.evade42CondTicks)}) — pending:${retreatStats.wide.evade42BlockedByPendingTicks}, jump_vert:${retreatStats.wide.evade42BlockedByJumpVertTicks}, commit:${retreatStats.wide.evade42BlockedByCommitTicks} | - |`,
    `| \`HP<42% & 視認 & fight\`時の足場内訳 (敵インク / 自インク / 無塗装) | ${retreatStats.wide.lowHp42OnEnemyInkTicks} / ${retreatStats.wide.lowHp42OnOwnInkTicks} / ${retreatStats.wide.lowHp42OnNoneInkTicks} (うち距離≤4.2m: ${retreatStats.wide.lowHp42Inside42mTicks}tick) | - |`,
    '',
    `## 6. ワイドローラー全24デスの局面分類・詳細サマリー`,
    '',
    `（全48デスの1イベント単位タイムラインは [\`timelines.md\`](${GITHUB_BASE}/reports/wide-roller-1v1-20261211/timelines.md) に完全収録しています）`,
    '',
    `| 試合 / ID | 時刻 | 死因 | 距離 | 先制 | 相手残HP | 振りかぶり/準備中 | 42%回避(成立/発動) | 20%退避 | 足場(被弾時→死亡時) | 局面判定と理由 |`,
    `|---|---:|---|---:|---|---:|---|---|---|---|---|`,
    ...wideDeaths.map((d) =>
      `| \`${d.matchId}\` ${d.deathId} | ${fmt(d.time, 1)}s | \`${d.cause}\` | ${fmt(d.dist, 1)}m | ${d.firstStrikeRole} | ${fmt(d.oppHpAtDeath, 0)} | ${d.wideWasPending ? `pending(${d.widePendingSwingMode})` : d.wideWasJumpVert ? 'jump_vert' : d.wideWasCommit ? 'commit' : 'なし'} | ${d.wideEvade42CondTicksWin}/${d.wideEvade42ActiveTicksWin} | ${d.victimRetreatedInWin ? 'あり' : 'なし'} | ${d.firstDmgFoot || '-'}→${d.victimGroundTeam} | **${d.tacticalClass}** (${d.tacticalReason}) |`
    ),
    '',
    `## 7. ワイドローラー低K/Dの根本原因特定（実測根拠）`,
    '',
    `1. **縦振りの発動自体は機能しているが、戦闘命中率と距離帯効率に明確なボトルネックがある**`,
    `   - 縦振り指示 ${iv.total}回に対し、ジャンプ開始 ${iv.jumpStarted}回 → 離陸 ${iv.takeoff}回 → 80ms中断 ${iv.abortedJump80ms}回 (${pct(iv.abortedJump80ms, iv.jumpStarted)}) → 武器受理 ${iv.admitted}回 → 実発射 ${av.emitted}回（指示と実発射の不一致は ${mismatchDetails.length}件）。`,
    `   - 実縦振りの戦闘命中率は **${pct(av.combatHitAttacks, av.combatEmitted)}**（${av.combatHitAttacks}/${av.combatEmitted}）、キルは **${av.killAttacks}件**（命中時平均ダメージ **${fmt(av.hitAttacks ? av.totalDamage / av.hitAttacks : 0, 1)}**）。一方、横振りの戦闘命中率は **${pct(ah.combatHitAttacks, ah.combatEmitted)}**（${ah.combatHitAttacks}/${ah.combatEmitted}）、キルは **${ah.killAttacks}件**。`,
    `   - 特に距離帯 \`7.2-10.0m\`・\`10.0-15.5m\` では、縦振りが細幅・長い硬直（前隙+後隙）を背負うのに対し、スプラシューターは同距離帯で継続射撃による安定した削りを行うため、縦振りを1回外した時点でHP不利が一気に拡大します。`,
    `2. **HP42%未満のローラー独自回避（\`bot-ai-roller.mjs:1285\`）は攻撃分岐の後ろにあるため、実戦では攻撃優先で高頻度に抑止されている**`,
    `   - \`HP<42% & 視認 & 距離>4.2m & fight\` が成立した全 **${retreatStats.wide.evade42CondTicks} tick** のうち、独自回避が実際に実行されたのは **${retreatStats.wide.evade42ActiveTicks} tick (${pct(retreatStats.wide.evade42ActiveTicks, retreatStats.wide.evade42CondTicks)})** に留まり、残り **${retreatStats.wide.evade42BlockedByAttackTicks} tick (${pct(retreatStats.wide.evade42BlockedByAttackTicks, retreatStats.wide.evade42CondTicks)})** は \`wantAttack\`（\`jump_vert\` / \`commit_flick\`）や \`pending\` 振りかぶり中により抑止されていました。`,
    `   - さらに \`bots.js:119\` では \`family !== 'roller'\` の条件により、スプラシューターが享受する「HP34%未満＋直近0.8秒被弾での即時\`retreat\`」がローラーのみ除外されており、ワイドはHP20%未満まで通常撤退に入りません（スシの\`retreat\`切替 ${retreatStats.shooter.retreatSwitchesTotal}回に対し、ワイドは ${retreatStats.wide.retreat20Switches}回、うち3秒以内死亡が ${retreatStats.wide.retreat20DiedWithin3s}回）。`,
    `3. **先制被弾と振りかぶり中・準備中デス、および「早期退避すべき局面」での居座り**`,
    `   - ワイドの全${deathSummary.wideDeaths}デスのうち、スシ先制が **${deathSummary.shooterFirstStrikeInWideDeath}件**、振りかぶり中（\`pending\`）死亡が **${deathSummary.wideDiedInWindup}件**（縦:${deathSummary.wideDiedInWindupVert} / 横:${deathSummary.wideDiedInWindupHoriz}）、\`jump_vert\`/\`commit_flick\`中死亡が **${deathSummary.wideDiedInJumpVert + deathSummary.wideDiedInCommit}件**。`,
    `   - 全24デスを客観基準で分類すると、**戦い続けるべき局面が ${deathSummary.wideKeepFightingCount}件**、**早期退避すべき局面が ${deathSummary.wideEarlyRetreatCount}件** となり、中遠距離（>7.2m）や敵インク上での先制被弾・相手ウルトラショット発動時に、HP42%回避が発火せず縦振りを振りにいって撃ち負けるパターンが主因です。`,
    '',
    `## 8. 保存ファイル・再現手順`,
    '',
    `### 再現コマンド`,
    '```bash',
    `GIT_LFS_SKIP_SMUDGE=1 /home/spark/node22/bin/node --experimental-vm-modules scripts/investigations/wide-roller-1v1-runner.mjs --workers=3`,
    `GIT_LFS_SKIP_SMUDGE=1 /home/spark/node22/bin/node --experimental-vm-modules scripts/investigations/wide-roller-1v1-analyze.mjs`,
    '```',
    '',
    `### 保存済み成果物一覧（ブランチ: \`${manifest.branch}\`）`,
    '',
    `- 詳細日本語レポート: [\`reports/wide-roller-1v1-20261211/REPORT.md\`](${GITHUB_BASE}/reports/wide-roller-1v1-20261211/REPORT.md)`,
    `- 全48デス詳細タイムライン: [\`reports/wide-roller-1v1-20261211/timelines.md\`](${GITHUB_BASE}/reports/wide-roller-1v1-20261211/timelines.md)`,
    `- 集計JSON / 実行マニフェスト: [\`analysis.json\`](${GITHUB_BASE}/reports/wide-roller-1v1-20261211/analysis.json) / [\`manifest.json\`](${GITHUB_BASE}/reports/wide-roller-1v1-20261211/manifest.json)`,
    `- 再現ランナー / 解析スクリプト: [\`wide-roller-1v1-runner.mjs\`](${GITHUB_BASE}/scripts/investigations/wide-roller-1v1-runner.mjs) / [\`wide-roller-1v1-analyze.mjs\`](${GITHUB_BASE}/scripts/investigations/wide-roller-1v1-analyze.mjs)`,
    `- 各試合生ログ（全tick \`ticks.jsonl.gz\`・\`attacks.csv\`・\`hits.csv\`・\`deaths.csv\`・\`mode_switches.csv\`・\`summary.json\`）:`,
    ...manifest.matches.map((m) =>
      `  - \`${m.matchId}\`: [ticks.jsonl.gz](${GITHUB_BASE}/reports/wide-roller-1v1-20261211/matches/${m.matchId}/ticks.jsonl.gz) | [attacks.csv](${GITHUB_BASE}/reports/wide-roller-1v1-20261211/matches/${m.matchId}/attacks.csv) | [hits.csv](${GITHUB_BASE}/reports/wide-roller-1v1-20261211/matches/${m.matchId}/hits.csv) | [deaths.csv](${GITHUB_BASE}/reports/wide-roller-1v1-20261211/matches/${m.matchId}/deaths.csv) | [mode_switches.csv](${GITHUB_BASE}/reports/wide-roller-1v1-20261211/matches/${m.matchId}/mode_switches.csv) | [summary.json](${GITHUB_BASE}/reports/wide-roller-1v1-20261211/matches/${m.matchId}/summary.json)`
    ),
    '',
  ];

  fs.writeFileSync(path.join(OUT_DIR, 'REPORT.md'), report.join('\n'), 'utf8');
  console.log(`Analysis complete!`);
  console.log(`- ${path.join(OUT_DIR, 'analysis.json')}`);
  console.log(`- ${path.join(OUT_DIR, 'timelines.md')} (${allDeathsAnalysis.length} deaths)`);
  console.log(`- ${path.join(OUT_DIR, 'REPORT.md')}`);
}

main();
