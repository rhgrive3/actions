#!/usr/bin/env node
// Independent comparison, ablation, and interaction analysis CLI for INKWAVE bot validation.
// Consumes JSON receipts from bot-validation-harness / bot-4v4-paint without touching product AI.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs as parseCliArgs } from 'node:util';
import {
  aggregateRunMetrics,
  bootstrapMultiArmInteraction,
  clusterPairedBootstrap,
  computeAblationInteraction,
  computeCommon4WayWinRateInteraction,
  formatComparisonCsv,
} from './lib/bot-validation-stats.mjs';

import { EXTERNAL_STAT_INK_REFERENCE, WEAK_17_2088_IDS, PRE_REGISTERED_CRITERIA, TARGET_RANKED_PAIRS_PER_MODE } from './lib/bot-validation-cohorts.mjs';

const DENOM_SHIFT_THRESHOLD_PCT = PRE_REGISTERED_CRITERIA.primaryGates.shooterDenominatorAbsDeltaPctMax;
export const MIN_PAIRS_FOR_CONCLUSIVE = 16;

function round4(n) {
  return Number.isFinite(n) ? Math.round(n * 10000) / 10000 : null;
}

function round2(n) {
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

function quantile(sorted, q) {
  if (!sorted.length) return null;
  if (sorted.length === 1) return sorted[0];
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  const frac = pos - lo;
  return sorted[lo] * (1 - frac) + sorted[hi] * frac;
}

function mean(arr) {
  if (!arr.length) return null;
  return arr.reduce((s, v) => s + v, 0) / arr.length;
}

function stddev(arr) {
  if (arr.length < 2) return 0;
  const m = mean(arr);
  const v = arr.reduce((s, x) => s + (x - m) ** 2, 0) / (arr.length - 1);
  return Math.sqrt(v);
}

function readReceipt(filePath) {
  const abs = path.resolve(filePath);
  return JSON.parse(fs.readFileSync(abs, 'utf8'));
}

function writeOut(filePath, content) {
  if (!filePath) return;
  const abs = path.resolve(filePath);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
}

function normalizeActor(a) {
  const turf = a.engineStatsTurf ?? a.turf ?? 0;
  const aliveTicks = Number.isFinite(a.aliveTicks)
    ? a.aliveTicks
    : (Number.isFinite(a.aliveSec) ? Math.round(a.aliveSec * 60) : undefined);
  return {
    ...a,
    engineStatsTurf: Number.isFinite(turf) ? turf : 0,
    splats: Number.isFinite(a.splats) ? a.splats : 0,
    deaths: Number.isFinite(a.deaths) ? a.deaths : 0,
    specials: Number.isFinite(a.specials) ? a.specials : 0,
    ...(aliveTicks !== undefined ? { aliveTicks } : {}),
  };
}

function normalizeMatch(m, idx) {
  const rawActors = Array.isArray(m.actors) ? m.actors : (Array.isArray(m.bots) ? m.bots : []);
  const durationSec = Number(m.durationSec ?? m.requestedSec ?? 90);
  const ticksRun = Number.isFinite(m.ticksRun) ? m.ticksRun : Math.round(durationSec * 60);
  const actors = rawActors.map((a) => ({
    ...normalizeActor(a),
    totalTicks: Number.isFinite(a.totalTicks) ? a.totalTicks : ticksRun,
  }));

  const rawSnap = m.snapshot45 ?? m.snapshot45s ?? null;
  let snapshot45 = null;
  if (rawSnap && typeof rawSnap === 'object') {
    const snapList = Array.isArray(rawSnap.actors) ? rawSnap.actors : (Array.isArray(rawSnap.bots) ? rawSnap.bots : null);
    if (snapList) {
      snapshot45 = {
        ...rawSnap,
        actors: snapList.map(normalizeActor),
      };
    }
  }

  const stage = m.stage ?? m.stageId ?? 'unknown';
  const id = m.id ?? m.taskId ?? `m_${idx}`;
  const blockId = m.blockId ?? (typeof m.taskId === 'string' ? m.taskId.replace(/_[01]$/, '') : id);
  const msPerTick = m.msPerTick ?? m.tickMsMean ?? m.cpuMsPerTick ?? null;

  return {
    ...m,
    id,
    blockId,
    stage,
    mode: m.mode ?? 'turf',
    durationSec,
    ticksRun,
    flip: m.flip ?? (typeof m.taskId === 'string' && m.taskId.endsWith('_1') ? 1 : 0),
    ...(Number.isFinite(msPerTick) ? { msPerTick, tickMsMean: m.tickMsMean ?? msPerTick } : {}),
    actors,
    ...(snapshot45 ? { snapshot45 } : {}),
  };
}

function normalizeReceipt(receipt) {
  const matches = (Array.isArray(receipt?.matches) ? receipt.matches : []).map(normalizeMatch);
  const label = receipt?.meta?.cohort ?? receipt?.label ?? 'run';
  const sha = receipt?.meta?.gitSha ?? receipt?.sha ?? null;
  return { ...receipt, label, sha, matches };
}

function buildStageVariance(baseAgg, candAgg) {
  const stageSet = new Set();
  for (const w of baseAgg.weapons) for (const s of Object.keys(w.byStage || {})) stageSet.add(s);
  for (const w of candAgg.weapons) for (const s of Object.keys(w.byStage || {})) stageSet.add(s);
  const stageIds = [...stageSet].sort();

  const perStage = stageIds.map((sid) => {
    const bVals = baseAgg.weapons.map((w) => w.byStage?.[sid]?.turfMean).filter(Number.isFinite);
    const cVals = candAgg.weapons.map((w) => w.byStage?.[sid]?.turfMean).filter(Number.isFinite);
    const bMean = mean(bVals);
    const cMean = mean(cVals);
    return {
      stageId: sid,
      baseTurfMean: round2(bMean),
      candTurfMean: round2(cMean),
      deltaTurf: bMean !== null && cMean !== null ? round2(cMean - bMean) : null,
      candTurfStddev: round2(stddev(cVals)),
    };
  });

  const stageDeltas = perStage.map((s) => s.deltaTurf).filter(Number.isFinite);
  return {
    perStage,
    deltaTurfStddevAcrossStages: round2(stddev(stageDeltas)),
  };
}

function buildDurationComparison(baseReceipt, candReceipt, baseAgg, candAgg, targetWeaponIds) {
  const eligible = m => m.durationSec === 90 && m.ticksRun >= 5400 && m.snapshot45;
  const completeSnapshots = baseReceipt.matches.length > 0 && candReceipt.matches.length > 0
    && baseReceipt.matches.every(eligible) && candReceipt.matches.every(eligible);
  // 1) Embedded 45s midpoint snapshots inside 90s matches
  const base45 = baseAgg.weapons.map((w) => w.turf45Mean).filter(Number.isFinite);
  const cand45 = candAgg.weapons.map((w) => w.turf45Mean).filter(Number.isFinite);
  const base90 = baseAgg.weapons.filter((w) => Number.isFinite(w.turf45Mean)).map((w) => w.turfMean);
  const cand90 = candAgg.weapons.filter((w) => Number.isFinite(w.turf45Mean)).map((w) => w.turfMean);

  if (completeSnapshots && base45.length > 0 && cand45.length > 0) {
    const d45 = round2(mean(cand45) - mean(base45));
    const d90 = round2(mean(cand90) - mean(base90));
    const baseGain = mean(baseAgg.weapons.map((w) => w.turf45to90DeltaMean).filter(Number.isFinite));
    const candGain = mean(candAgg.weapons.map((w) => w.turf45to90DeltaMean).filter(Number.isFinite));
    return {
      source: 'snapshot45',
      deltaTurf45s: d45,
      deltaTurf90s: d90,
      base45to90Gain: round2(baseGain),
      cand45to90Gain: round2(candGain),
      flippedNegativeAt90s: d45 > 0 && d90 <= 0,
    };
  }

  // Different ranked modes may deliberately use different durations; only
  // homogeneous turf receipts support this cross-duration comparison.
  if ([...baseReceipt.matches, ...candReceipt.matches].some(m => m.mode !== 'turf')) return null;
  // 2) Separate 45s and 90s matches in the same receipts
  const splitMean = (receipt, dur) => {
    const ms = receipt.matches.filter((m) => m.durationSec === dur && m.ticksRun >= dur * 60);
    if (!ms.length) return null;
    const turfs = ms.flatMap((m) => m.actors.filter(a => !targetWeaponIds || targetWeaponIds.includes(a.weaponId)).map((a) => a.engineStatsTurf));
    return mean(turfs);
  };
  const b45 = splitMean(baseReceipt, 45);
  const c45 = splitMean(candReceipt, 45);
  const b90 = splitMean(baseReceipt, 90);
  const c90 = splitMean(candReceipt, 90);
  if (b45 !== null && c45 !== null && b90 !== null && c90 !== null) {
    const d45 = round2(c45 - b45);
    const d90 = round2(c90 - b90);
    return {
      source: 'separate_durations',
      deltaTurf45s: d45,
      deltaTurf90s: d90,
      flippedNegativeAt90s: d45 > 0 && d90 <= 0,
    };
  }
  return null;
}

/**
 * Compares two benchmark receipts (base vs cand).
 * Supports both `runCompare(baseReceipt, candReceipt, opts)` and
 * `runCompare({ basePath, candPath, base, cand, outJson, outCsv, outMd, ... })`.
 */
function validateAndExtractAbbaCpu(abbaCpu, { baseReceipt, candReceipt, baseRaw = null, candRaw = null, baseCohort, baseModes, thresholdPct }) {
  const audit = {
    provided: Boolean(abbaCpu),
    valid: false,
    metricUsed: 'deltaCpuAuxPct',
    cpuAuxDeltaPct: null,
    recomputedCpuAuxDeltaPct: null,
    wallDeltaPct: null,
    thresholdPct,
    passed: null,
    repoASha: null,
    repoBSha: null,
    config: null,
    errors: [],
  };
  if (!abbaCpu || typeof abbaCpu !== 'object') {
    return audit;
  }

  const meta = abbaCpu.meta && typeof abbaCpu.meta === 'object' ? abbaCpu.meta : null;
  const abba = abbaCpu.abba && typeof abbaCpu.abba === 'object' ? abbaCpu.abba : null;
  if (!meta || !abba) {
    audit.errors.push('missing_abba_meta_or_payload');
    return audit;
  }

  const cpuAuxDeltaPct = Number.isFinite(abba.deltaCpuAuxPct) ? abba.deltaCpuAuxPct : null;
  const wallDeltaPct = Number.isFinite(abba.deltaPct) ? abba.deltaPct : null;
  audit.cpuAuxDeltaPct = cpuAuxDeltaPct;
  audit.wallDeltaPct = wallDeltaPct;
  audit.repoASha = abba.repoA?.gitSha ?? null;
  audit.repoBSha = abba.repoB?.gitSha ?? null;
  audit.config = {
    mode: meta.mode ?? null,
    cohort: meta.cohort ?? null,
    split: meta.split ?? null,
    modes: meta.modes ?? null,
    stages: meta.stages ?? null,
    durationSec: meta.durationSec ?? null,
    rankedPairsPerMode: meta.rankedPairsPerMode ?? null,
    abbaRounds: abba.abbaRounds ?? null,
    workers: meta.workers ?? null,
    trace: meta.trace ?? null,
    smoke: meta.smoke ?? null,
  };

  if (cpuAuxDeltaPct === null) audit.errors.push('missing_deltaCpuAuxPct');
  if (meta.mode !== 'abba-cpu') audit.errors.push(`invalid_mode:${meta.mode ?? 'missing'}`);
  if (meta.workers !== 1) audit.errors.push(`invalid_workers:${meta.workers ?? 'missing'}`);
  if (meta.freshEnginePerMatch !== true) audit.errors.push('missing_match_isolation');
  if (meta.trace !== false) audit.errors.push(`invalid_trace:${meta.trace ?? 'missing'}`);
  if (meta.smoke !== false) audit.errors.push(`invalid_smoke:${meta.smoke ?? 'missing'}`);
  if (!Number.isSafeInteger(abba.abbaRounds) || abba.abbaRounds < 1) {
    audit.errors.push(`invalid_abba_rounds:${abba.abbaRounds ?? 'missing'}`);
  }
  if (!Number.isFinite(meta.durationSec) || meta.durationSec <= 0) {
    audit.errors.push(`invalid_duration:${meta.durationSec ?? 'missing'}`);
  }

  const baseSha = typeof baseReceipt.sha === 'string' && baseReceipt.sha.trim().length > 0 ? baseReceipt.sha.trim() : null;
  const candSha = typeof candReceipt.sha === 'string' && candReceipt.sha.trim().length > 0 ? candReceipt.sha.trim() : null;
  if (!baseSha || !candSha) {
    audit.errors.push('missing_comparison_git_sha');
  } else {
    if (abba.repoA?.gitSha !== baseSha) {
      audit.errors.push(`repoA_sha_mismatch:${abba.repoA?.gitSha ?? 'missing'}!=${baseSha}`);
    }
    if (abba.repoB?.gitSha !== candSha) {
      audit.errors.push(`repoB_sha_mismatch:${abba.repoB?.gitSha ?? 'missing'}!=${candSha}`);
    }
  }
  if (abba.repoA?.gitDirty !== false) audit.errors.push('repoA_dirty_or_unverified');
  if (abba.repoB?.gitDirty !== false) audit.errors.push('repoB_dirty_or_unverified');

  const expectedLegs = Number.isSafeInteger(abba.abbaRounds) && abba.abbaRounds >= 1 ? abba.abbaRounds * 4 : 0;
  if (!Array.isArray(abba.legs) || abba.legs.length !== expectedLegs || expectedLegs === 0) {
    audit.errors.push(`invalid_legs_count:${Array.isArray(abba.legs) ? abba.legs.length : 'missing'}`);
  } else {
    const pattern = ['A', 'B', 'B', 'A'];
    for (let i = 0; i < abba.legs.length; i++) {
      const leg = abba.legs[i];
      const expectedSide = pattern[i % 4];
      const expectedSha = expectedSide === 'A' ? abba.repoA?.gitSha : abba.repoB?.gitSha;
      if (!leg || leg.side !== expectedSide) {
        audit.errors.push(`leg_${i}_side_mismatch:${leg?.side ?? 'missing'}!=${expectedSide}`);
        break;
      }
      if (leg.gitSha !== expectedSha) {
        audit.errors.push(`leg_${i}_sha_mismatch`);
        break;
      }
      if (leg.gitDirty !== false) {
        audit.errors.push(`leg_${i}_dirty`);
        break;
      }
      if (!(Number(leg.totalMatches) > 0)) {
        audit.errors.push(`leg_${i}_empty_matches`);
        break;
      }
    }
  }

  // Recompute the tick-weighted CPU delta from raw leg matches. The summary
  // deltaCpuAuxPct alone is not admission evidence (it can be stale while the
  // legs show a regression); receipts without sufficient raw leg evidence are
  // unmeasured.
  let recomputedCpuAuxDeltaPct = null;
  if (Array.isArray(abba.legs) && abba.legs.length > 0) {
    const weighted = { A: { w: 0, t: 0 }, B: { w: 0, t: 0 } };
    let rawOk = true;
    for (const leg of abba.legs) {
      const side = leg?.side === 'A' || leg?.side === 'B' ? leg.side : null;
      const legMatches = Array.isArray(leg?.matches) ? leg.matches : null;
      if (!side || !legMatches || legMatches.length === 0 || legMatches.length !== Number(leg.totalMatches)) {
        rawOk = false;
        break;
      }
      for (const m of legMatches) {
        const ticks = Number(m?.ticksRun);
        const cpu = m?.cpuAuxMsPerTick;
        if (m?.freshEnginePerMatch !== true || !(ticks > 0) || !Number.isFinite(cpu) || !(cpu > 0)) { rawOk = false; break; }
        weighted[side].w += cpu * ticks;
        weighted[side].t += ticks;
      }
      if (!rawOk) break;
    }
    if (rawOk && weighted.A.t > 0 && weighted.B.t > 0) {
      const wA = weighted.A.w / weighted.A.t;
      const wB = weighted.B.w / weighted.B.t;
      recomputedCpuAuxDeltaPct = wA > 0 ? round2(((wB - wA) / wA) * 100) : null;
    }
    if (recomputedCpuAuxDeltaPct === null) {
      audit.errors.push('missing_raw_leg_match_evidence');
    }
  }
  audit.recomputedCpuAuxDeltaPct = recomputedCpuAuxDeltaPct;

  const declaredCohorts = new Set(['weak17', 'catalog', 'ranked']);
  if (declaredCohorts.has(baseCohort) && meta.cohort !== baseCohort) {
    audit.errors.push(`cohort_mismatch:${meta.cohort ?? 'missing'}!=${baseCohort}`);
  }
  const byMode = abba.byMode && typeof abba.byMode === 'object' ? abba.byMode : null;
  if (!byMode) {
    audit.errors.push('missing_abba_byMode');
  } else {
    for (const m of baseModes) {
      if (!(Number(byMode[m]?.matchesPerSide) > 0)) {
        audit.errors.push(`missing_mode_coverage:${m}`);
      }
    }
    for (const [m, entry] of Object.entries(byMode)) {
      if (Number(entry?.matchesPerSide) > 0 && !baseModes.includes(m)) {
        audit.errors.push(`extra_mode_in_abba:${m}`);
      }
    }
  }

  const baseScheduleVersion = baseRaw?.meta?.scheduleVersion ?? (baseCohort === 'ranked' ? 1 : null);
  const candScheduleVersion = candRaw?.meta?.scheduleVersion ?? (baseCohort === 'ranked' ? 1 : null);
  const expectedScheduleVersion = baseScheduleVersion ?? candScheduleVersion;
  if (expectedScheduleVersion !== null) {
    const abbaScheduleVersion = meta.scheduleVersion ?? null;
    if (abbaScheduleVersion !== expectedScheduleVersion) {
      audit.errors.push(`schedule_version_mismatch:${abbaScheduleVersion ?? 'missing'}!=${expectedScheduleVersion}`);
    }
  }

  const baseHarnessSha = typeof baseRaw?.meta?.harnessBundleSha256 === 'string' && baseRaw.meta.harnessBundleSha256.trim().length > 0
    ? baseRaw.meta.harnessBundleSha256.trim()
    : null;
  const candHarnessSha = typeof candRaw?.meta?.harnessBundleSha256 === 'string' && candRaw.meta.harnessBundleSha256.trim().length > 0
    ? candRaw.meta.harnessBundleSha256.trim()
    : null;
  if (baseHarnessSha && candHarnessSha && baseHarnessSha !== candHarnessSha) {
    audit.errors.push('comparison_harness_bundle_sha_mismatch');
  } else {
    const expectedHarnessSha = baseHarnessSha ?? candHarnessSha;
    if (expectedHarnessSha) {
      const abbaHarnessSha = typeof meta.harnessBundleSha256 === 'string' && meta.harnessBundleSha256.trim().length > 0
        ? meta.harnessBundleSha256.trim()
        : null;
      if (abbaHarnessSha !== expectedHarnessSha) {
        audit.errors.push(`harness_bundle_sha_mismatch:${abbaHarnessSha ?? 'missing'}!=${expectedHarnessSha}`);
      }
    }
  }

  if (audit.errors.length === 0) {
    audit.valid = true;
    audit.passed = recomputedCpuAuxDeltaPct !== null && recomputedCpuAuxDeltaPct <= thresholdPct;
  }
  return audit;
}


const VALID_MATCH_MODES = new Set(['turf', 'zones', 'tower', 'rainmaker', 'clams']);

function normalizeFlipStrict(v) {
  if (v === 0 || v === false) return 0;
  if (v === 1 || v === true) return 1;
  return null;
}

function isDevLikeNamespace(ns) {
  const lower = ns.toLowerCase();
  const devNs = String(PRE_REGISTERED_CRITERIA.devNamespace || 'dev').toLowerCase();
  return lower === devNs || /^dev(?:[-_:/]|$)/i.test(ns);
}

function extractRosterFromTeams(raw) {
  if (!Array.isArray(raw) || raw.length !== 2) return null;
  const out = [];
  for (let t = 0; t < 2; t++) {
    const team = raw[t];
    if (!Array.isArray(team) || team.length !== 4) return null;
    const weapons = [];
    for (const w of team) {
      if (typeof w !== 'string' || w.trim() === '') return null;
      weapons.push(w);
    }
    out.push(weapons);
  }
  return out;
}

function extractRosterFromActors(raw) {
  if (!Array.isArray(raw) || raw.length !== 8) return null;
  const byTeam = [[], []];
  for (const a of raw) {
    if (!a || (a.team !== 0 && a.team !== 1)) return null;
    if (!Number.isSafeInteger(a.slot) || a.slot < 0 || a.slot > 3) return null;
    if (typeof a.weaponId !== 'string' || a.weaponId.trim() === '') return null;
    byTeam[a.team].push({ slot: a.slot, weaponId: a.weaponId });
  }
  const out = [];
  for (let t = 0; t < 2; t++) {
    if (byTeam[t].length !== 4) return null;
    byTeam[t].sort((a, b) => a.slot - b.slot);
    if (byTeam[t].some((x, i) => x.slot !== i)) return null;
    out.push(byTeam[t].map((x) => x.weaponId));
  }
  return out;
}

function resolveHeadToHeadCandTeam(m, baseSha, candSha) {
  const hasCandTeam = m.candTeam !== undefined && m.candTeam !== null;
  const candTeamVal = hasCandTeam ? m.candTeam : null;
  if (hasCandTeam && candTeamVal !== 0 && candTeamVal !== 1) {
    return { candTeam: null, error: 'invalid_candTeam' };
  }
  if (m.baseTeam !== undefined && m.baseTeam !== null) {
    if (m.baseTeam !== 0 && m.baseTeam !== 1) return { candTeam: null, error: 'invalid_baseTeam' };
    if (candTeamVal !== null && m.baseTeam !== 1 - candTeamVal) {
      return { candTeam: null, error: 'baseTeam_candTeam_conflict' };
    }
  }

  let derived = null;
  if (m.teamRevisions !== undefined && m.teamRevisions !== null) {
    if (!Array.isArray(m.teamRevisions) || m.teamRevisions.length !== 2) {
      return { candTeam: null, error: 'invalid_teamRevisions' };
    }
    const roles = m.teamRevisions.map((r) => {
      if (r === candSha || r === 'cand') return 'cand';
      if (r === baseSha || r === 'base') return 'base';
      return null;
    });
    if (roles[0] === 'cand' && roles[1] === 'base') derived = 0;
    else if (roles[0] === 'base' && roles[1] === 'cand') derived = 1;
    else return { candTeam: null, error: 'invalid_teamRevisions_pair' };
  }

  if (candTeamVal !== null && derived !== null && candTeamVal !== derived) {
    return { candTeam: null, error: 'candTeam_teamRevisions_mismatch' };
  }
  const finalTeam = candTeamVal ?? derived ?? (m.baseTeam === 0 || m.baseTeam === 1 ? 1 - m.baseTeam : null);
  if (finalTeam !== null && m.baseTeam !== undefined && m.baseTeam !== null && m.baseTeam !== 1 - finalTeam) {
    return { candTeam: null, error: 'baseTeam_candTeam_conflict' };
  }
  return finalTeam === null
    ? { candTeam: null, error: 'missing_candTeam_and_teamRevisions' }
    : { candTeam: finalTeam, error: null };
}

function resolveHeadToHeadWinner(m, mode, candTeam, baseSha, candSha) {
  const hasTeam = Object.hasOwn(m, 'winnerTeam') && m.winnerTeam !== undefined;
  const hasRev = Object.hasOwn(m, 'winnerRevision') && m.winnerRevision !== undefined;
  if (!hasTeam && !hasRev) return { winnerTeam: null, error: 'missing_winner' };

  let wt = hasTeam ? m.winnerTeam : undefined;
  if (hasTeam) {
    const validTurf = wt === 0 || wt === 1 || wt === -1;
    const validRanked = wt === 0 || wt === 1 || wt === null;
    if ((mode === 'turf' && !validTurf) || (mode !== 'turf' && !validRanked)) {
      return { winnerTeam: null, error: `invalid_winnerTeam:${wt}` };
    }
  }

  let wtFromRev;
  if (hasRev) {
    const wr = m.winnerRevision;
    if (wr === null) wtFromRev = null;
    else if (wr === 'draw') wtFromRev = -1;
    else if (wr === candSha || wr === 'cand') wtFromRev = candTeam;
    else if (wr === baseSha || wr === 'base') wtFromRev = 1 - candTeam;
    else return { winnerTeam: null, error: `invalid_winnerRevision:${wr}` };
    if (mode === 'turf' && wtFromRev === null) return { winnerTeam: null, error: 'unresolved_turf_match' };
    if (mode !== 'turf' && wtFromRev === -1) return { winnerTeam: null, error: 'invalid_ranked_draw' };
  }

  if (hasTeam && hasRev && wt !== wtFromRev) {
    return { winnerTeam: null, error: 'winnerTeam_winnerRevision_mismatch' };
  }
  const winnerTeam = hasTeam ? wt : wtFromRev;

  if (mode === 'turf' && Array.isArray(m.teamOwnedCells) && m.teamOwnedCells.length === 2
      && Number.isFinite(m.teamOwnedCells[0]) && Number.isFinite(m.teamOwnedCells[1])) {
    const expected = m.teamOwnedCells[0] > m.teamOwnedCells[1] ? 0
      : (m.teamOwnedCells[1] > m.teamOwnedCells[0] ? 1 : -1);
    if (winnerTeam !== expected) return { winnerTeam: null, error: 'winnerTeam_cells_mismatch' };
  }
  if (mode !== 'turf' && m.ranked && typeof m.ranked === 'object' && Object.hasOwn(m.ranked, 'winner')) {
    const expected = (m.ranked.winner === 0 || m.ranked.winner === 1) ? m.ranked.winner : null;
    if (winnerTeam !== expected) return { winnerTeam: null, error: 'winnerTeam_ranked_mismatch' };
  }

  return { winnerTeam, error: null };
}

export function validateAndComputeRevisionWinRate(
  revWin,
  {
    baseReceipt,
    candReceipt,
    baseCohort = null,
    baseModes = [],
    candModes = null,
    baseSeedNamespace = null,
    candSeedNamespace = null,
    thresholdMinDelta = PRE_REGISTERED_CRITERIA.primaryGates.winRateMinDelta,
    minPairsPerMode = MIN_PAIRS_FOR_CONCLUSIVE,
  } = {},
) {
  const audit = {
    provided: Boolean(revWin),
    valid: false,
    source: null,
    metricUsed: 'candWinRateMinusParity',
    candWinRate: null,
    baseWinRate: null,
    deltaWinRate: null,
    thresholdMinDelta,
    minPairsPerMode,
    passed: null,
    baseSha: null,
    candSha: null,
    config: { split: null, seedNamespace: null, cohort: null },
    counts: {
      totalMatches: 0,
      validMatches: 0,
      invalidMatches: 0,
      totalBlocks: 0,
      validPairedBlocks: 0,
      resolvedPairedBlocks: 0,
      unresolvedBlocks: 0,
      partialUnresolvedBlocks: 0,
      unresolvedMatches: 0,
      invalidBlocks: 0,
    },
    byMode: {},
    reported: { deltaWinRate: null, byModePairedBlockCount: null },
    errors: [],
  };

  if (!revWin || typeof revWin !== 'object' || Array.isArray(revWin)) {
    if (revWin !== null && revWin !== undefined) audit.errors.push('invalid_receipt_type');
    return audit;
  }

  const meta = revWin.meta && typeof revWin.meta === 'object' && !Array.isArray(revWin.meta) ? revWin.meta : null;
  const pickMeta = (key) => {
    const a = meta && meta[key] !== undefined ? meta[key] : undefined;
    const b = revWin[key] !== undefined ? revWin[key] : undefined;
    if (a !== undefined && b !== undefined && a !== b) {
      audit.errors.push(`conflicting_meta_${key}`);
    }
    return a !== undefined ? a : b;
  };

  const directBaseSha = pickMeta('baseSha');
  const nestedBaseSha = meta?.repoA?.gitSha;
  if (directBaseSha !== undefined && nestedBaseSha !== undefined && directBaseSha !== nestedBaseSha) {
    audit.errors.push('conflicting_base_sha_repoA');
  }
  const directCandSha = pickMeta('candSha');
  const nestedCandSha = meta?.repoB?.gitSha;
  if (directCandSha !== undefined && nestedCandSha !== undefined && directCandSha !== nestedCandSha) {
    audit.errors.push('conflicting_cand_sha_repoB');
  }
  const revBaseSha = directBaseSha ?? nestedBaseSha ?? null;
  const revCandSha = directCandSha ?? nestedCandSha ?? null;
  const split = pickMeta('split') ?? null;
  const seedNamespace = pickMeta('seedNamespace') ?? null;
  const cohort = pickMeta('cohort') ?? null;
  const smoke = pickMeta('smoke');
  if (smoke === true) audit.errors.push('smoke_receipt_not_allowed');

  audit.baseSha = typeof revBaseSha === 'string' && revBaseSha.trim() === revBaseSha && revBaseSha.length > 0
    ? revBaseSha : null;
  audit.candSha = typeof revCandSha === 'string' && revCandSha.trim() === revCandSha && revCandSha.length > 0
    ? revCandSha : null;
  audit.config = { split, seedNamespace, cohort };
  audit.reported.deltaWinRate = Number.isFinite(revWin.deltaWinRate) ? revWin.deltaWinRate : null;

  const targetModes = Array.isArray(baseModes) ? [...new Set(baseModes)].sort() : [];
  const targetModeSet = new Set(targetModes);
  if (targetModes.length === 0) {
    audit.errors.push('missing_base_modes');
  }
  if (Array.isArray(candModes)) {
    const sortedCand = [...new Set(candModes)].sort();
    if (JSON.stringify(sortedCand) !== JSON.stringify(targetModes)) {
      audit.errors.push(`base_cand_modes_mismatch:${targetModes.join(',')}!=${sortedCand.join(',')}`);
    }
  }

  if (revWin.byMode !== undefined && revWin.byMode !== null) {
    if (typeof revWin.byMode !== 'object' || Array.isArray(revWin.byMode)) {
      audit.errors.push('invalid_reported_byMode');
    } else {
      const map = {};
      for (const k of Object.keys(revWin.byMode)) {
        if (!targetModeSet.has(k)) {
          audit.errors.push(`out_of_scope_byMode:${k}`);
        }
        const v = revWin.byMode[k];
        if (v && Number.isSafeInteger(v.pairedBlockCount)) map[k] = v.pairedBlockCount;
      }
      if (Object.keys(map).length > 0) audit.reported.byModePairedBlockCount = map;
    }
  }

  const baseSha = typeof baseReceipt?.sha === 'string' && baseReceipt.sha.trim() === baseReceipt.sha && baseReceipt.sha.length > 0
    ? baseReceipt.sha : null;
  const candSha = typeof candReceipt?.sha === 'string' && candReceipt.sha.trim() === candReceipt.sha && candReceipt.sha.length > 0
    ? candReceipt.sha : null;
  if (!baseSha || !candSha) {
    audit.errors.push('missing_comparison_git_sha');
  } else {
    if (baseSha === candSha) audit.errors.push('identical_comparison_git_sha');
    if (audit.baseSha !== baseSha) audit.errors.push(`base_sha_mismatch:${audit.baseSha ?? 'missing'}!=${baseSha}`);
    if (audit.candSha !== candSha) audit.errors.push(`cand_sha_mismatch:${audit.candSha ?? 'missing'}!=${candSha}`);
  }

  const directBaseDirty = pickMeta('baseGitDirty');
  const nestedBaseDirty = meta?.repoA?.gitDirty;
  if (directBaseDirty !== undefined && nestedBaseDirty !== undefined && directBaseDirty !== nestedBaseDirty) {
    audit.errors.push('conflicting_base_git_dirty_repoA');
  }
  const directCandDirty = pickMeta('candGitDirty');
  const nestedCandDirty = meta?.repoB?.gitDirty;
  if (directCandDirty !== undefined && nestedCandDirty !== undefined && directCandDirty !== nestedCandDirty) {
    audit.errors.push('conflicting_cand_git_dirty_repoB');
  }
  const baseDirty = directBaseDirty ?? nestedBaseDirty;
  const candDirty = directCandDirty ?? nestedCandDirty;
  if (baseDirty !== false) audit.errors.push('base_dirty_or_unverified');
  if (candDirty !== false) audit.errors.push('cand_dirty_or_unverified');

  if (split !== 'holdout') audit.errors.push(`invalid_split:${split ?? 'missing'}`);
  if (
    typeof seedNamespace !== 'string'
    || seedNamespace.trim() === ''
    || seedNamespace.trim() !== seedNamespace
    || /\s/.test(seedNamespace)
    || isDevLikeNamespace(seedNamespace)
  ) {
    audit.errors.push(`invalid_seed_namespace:${seedNamespace ?? 'missing'}`);
  } else {
    const nsLower = seedNamespace.toLowerCase();
    if (typeof baseSeedNamespace === 'string' && baseSeedNamespace.trim() !== ''
        && nsLower === baseSeedNamespace.trim().toLowerCase()) {
      audit.errors.push(`seed_namespace_collides_with_base:${seedNamespace}`);
    }
    if (typeof candSeedNamespace === 'string' && candSeedNamespace.trim() !== ''
        && nsLower === candSeedNamespace.trim().toLowerCase()) {
      audit.errors.push(`seed_namespace_collides_with_cand:${seedNamespace}`);
    }
  }

  const declaredCohorts = new Set(['weak17', 'catalog', 'ranked']);
  if (declaredCohorts.has(baseCohort) && cohort !== null && cohort !== baseCohort) {
    audit.errors.push(`cohort_mismatch:${cohort}!=${baseCohort}`);
  }

  if (!Array.isArray(revWin.matches) || revWin.matches.length === 0) {
    audit.errors.push('missing_raw_matches');
    return audit;
  }
  audit.source = 'raw_matches';
  audit.counts.totalMatches = revWin.matches.length;

  const blocks = new Map();
  const seenBlockFlip = new Set();
  const seenSeedKey = new Set();
  const effectiveBaseSha = audit.baseSha ?? baseSha;
  const effectiveCandSha = audit.candSha ?? candSha;

  for (let i = 0; i < revWin.matches.length; i++) {
    const m = revWin.matches[i];
    const matchErrors = [];
    if (!m || typeof m !== 'object' || Array.isArray(m)) {
      audit.counts.invalidMatches++;
      audit.errors.push(`match_${i}_not_object`);
      continue;
    }

    if (m.error || m.aborted || (m.status !== undefined && m.status !== 'ok')) {
      matchErrors.push('match_errored_or_aborted');
    }
    if (m.split !== undefined && m.split !== 'holdout') matchErrors.push(`match_invalid_split:${m.split}`);
    if (m.seedNamespace !== undefined && m.seedNamespace !== seedNamespace) {
      matchErrors.push(`match_seedNamespace_mismatch:${m.seedNamespace}`);
    }

    const blockId = typeof m.blockId === 'string' && m.blockId.trim() === m.blockId && m.blockId.length > 0
      ? m.blockId : null;
    if (!blockId) matchErrors.push('missing_blockId');

    const mode = typeof m.mode === 'string' && VALID_MATCH_MODES.has(m.mode) ? m.mode : null;
    if (!mode) {
      matchErrors.push(`invalid_mode:${m.mode ?? 'missing'}`);
    } else if (!targetModeSet.has(mode)) {
      matchErrors.push(`out_of_scope_mode:${mode}`);
    }

    const stage = typeof m.stage === 'string' && m.stage.trim() ? m.stage.trim()
      : (typeof m.stageId === 'string' && m.stageId.trim() ? m.stageId.trim() : null);
    if (!stage) matchErrors.push('missing_stage');
    if (m.stage && m.stageId && m.stage !== m.stageId) matchErrors.push('stage_stageId_mismatch');

    if (!Number.isSafeInteger(m.seed)) matchErrors.push('invalid_seed');
    const flip = normalizeFlipStrict(m.flip);
    if (flip === null) matchErrors.push('invalid_flip');
    if (!Number.isFinite(m.durationSec) || m.durationSec <= 0) matchErrors.push('invalid_durationSec');

    const { candTeam, error: teamErr } = resolveHeadToHeadCandTeam(m, effectiveBaseSha, effectiveCandSha);
    if (teamErr) matchErrors.push(teamErr);

    const { winnerTeam, error: winErr } = mode && candTeam !== null
      ? resolveHeadToHeadWinner(m, mode, candTeam, effectiveBaseSha, effectiveCandSha)
      : { winnerTeam: null, error: null };
    if (winErr) matchErrors.push(winErr);

    const explicitRoster = m.teams !== undefined
      ? extractRosterFromTeams(m.teams)
      : (m.rosters !== undefined ? extractRosterFromTeams(m.rosters) : null);
    const actorRoster = (m.actors !== undefined || m.bots !== undefined)
      ? extractRosterFromActors(m.actors ?? m.bots) : null;
    if ((m.teams !== undefined || m.rosters !== undefined) && !explicitRoster) matchErrors.push('invalid_teams_roster');
    if ((m.actors !== undefined || m.bots !== undefined) && !actorRoster) matchErrors.push('invalid_actors_roster');
    if (explicitRoster && actorRoster && JSON.stringify(explicitRoster) !== JSON.stringify(actorRoster)) {
      matchErrors.push('roster_actors_mismatch');
    }
    const rosters = explicitRoster ?? actorRoster;
    if (!rosters) matchErrors.push('missing_roster');

    if (blockId && flip !== null) {
      const bfKey = `${blockId}|${flip}`;
      if (seenBlockFlip.has(bfKey)) matchErrors.push(`duplicate_block_flip:${bfKey}`);
      seenBlockFlip.add(bfKey);
    }
    if (mode && stage && Number.isSafeInteger(m.seed) && flip !== null) {
      const seedKey = `${mode}|${stage}|${m.seed}|${flip}`;
      if (seenSeedKey.has(seedKey)) matchErrors.push(`duplicate_seed_flip:${seedKey}`);
      seenSeedKey.add(seedKey);
    }

    if (matchErrors.length > 0) {
      audit.counts.invalidMatches++;
      audit.errors.push(`match_${i}:${matchErrors.join(',')}`);
      continue;
    }

    audit.counts.validMatches++;
    if (!blocks.has(blockId)) blocks.set(blockId, []);
    blocks.get(blockId).push({
      blockId,
      mode,
      stage,
      seed: m.seed,
      flip,
      durationSec: m.durationSec,
      candTeam,
      winnerTeam,
      rosters,
    });
  }

  audit.counts.totalBlocks = blocks.size;
  const ensureModeBucket = (mode) => {
    if (!audit.byMode[mode]) {
      audit.byMode[mode] = {
        mode,
        validPairedBlocks: 0,
        resolvedPairedBlocks: 0,
        unresolvedBlocks: 0,
        partialUnresolvedBlocks: 0,
        unresolvedMatches: 0,
        candWins: 0,
        baseWins: 0,
        draws: 0,
        candWinRate: null,
        baseWinRate: null,
        deltaWinRate: null,
        meetsMinPairs: false,
      };
    }
    return audit.byMode[mode];
  };

  let pooledCandScore = 0;
  let pooledResolvedMatches = 0;
  let pooledResolvedBlocks = 0;

  for (const [blockId, legs] of [...blocks.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (legs.length !== 2) {
      audit.counts.invalidBlocks++;
      audit.errors.push(`block_${blockId}_invalid_leg_count:${legs.length}`);
      continue;
    }
    const f0 = legs.find((x) => x.flip === 0);
    const f1 = legs.find((x) => x.flip === 1);
    if (!f0 || !f1) {
      audit.counts.invalidBlocks++;
      audit.errors.push(`block_${blockId}_missing_flip_pair`);
      continue;
    }
    if (f0.mode !== f1.mode || f0.stage !== f1.stage || f0.seed !== f1.seed || f0.durationSec !== f1.durationSec) {
      audit.counts.invalidBlocks++;
      audit.errors.push(`block_${blockId}_condition_mismatch`);
      continue;
    }
    if (f0.candTeam === f1.candTeam) {
      audit.counts.invalidBlocks++;
      audit.errors.push(`block_${blockId}_same_candTeam:${f0.candTeam}`);
      continue;
    }
    if (
      JSON.stringify(f0.rosters[0]) !== JSON.stringify(f1.rosters[0])
      || JSON.stringify(f0.rosters[1]) !== JSON.stringify(f1.rosters[1])
    ) {
      audit.counts.invalidBlocks++;
      audit.errors.push(`block_${blockId}_unbalanced_rosters_across_flips`);
      continue;
    }

    audit.counts.validPairedBlocks++;
    const bm = ensureModeBucket(f0.mode);
    bm.validPairedBlocks++;

    const scoreOf = (leg) => (
      leg.winnerTeam === null ? null
        : leg.winnerTeam === -1 ? 0.5
          : (leg.winnerTeam === leg.candTeam ? 1 : 0)
    );
    const s0 = scoreOf(f0);
    const s1 = scoreOf(f1);

    if (s0 === null || s1 === null) {
      const unresLegs = (s0 === null ? 1 : 0) + (s1 === null ? 1 : 0);
      audit.counts.unresolvedBlocks++;
      audit.counts.unresolvedMatches += unresLegs;
      bm.unresolvedBlocks++;
      bm.unresolvedMatches += unresLegs;
      if (unresLegs === 1) {
        audit.counts.partialUnresolvedBlocks++;
        bm.partialUnresolvedBlocks++;
      }
      continue;
    }

    bm.resolvedPairedBlocks++;
    for (const s of [s0, s1]) {
      if (s === 1) bm.candWins++;
      else if (s === 0) bm.baseWins++;
      else bm.draws++;
    }

    if (targetModeSet.has(f0.mode)) {
      pooledCandScore += s0 + s1;
      pooledResolvedMatches += 2;
      pooledResolvedBlocks++;
    }
  }

  audit.counts.resolvedPairedBlocks = pooledResolvedBlocks;

  for (const bm of Object.values(audit.byMode)) {
    const denom = bm.resolvedPairedBlocks * 2;
    if (denom > 0) {
      const cwr = (bm.candWins + 0.5 * bm.draws) / denom;
      bm.candWinRate = round4(cwr);
      bm.baseWinRate = round4(1 - cwr);
      bm.deltaWinRate = round4(cwr - 0.5);
    }
    bm.meetsMinPairs = bm.resolvedPairedBlocks >= minPairsPerMode;
  }

  if (pooledResolvedMatches > 0) {
    const cwr = pooledCandScore / pooledResolvedMatches;
    audit.candWinRate = round4(cwr);
    audit.baseWinRate = round4(1 - cwr);
    audit.deltaWinRate = round4(cwr - 0.5);
  }

  for (const mode of targetModes) {
    const count = audit.byMode[mode]?.resolvedPairedBlocks ?? 0;
    if (count < minPairsPerMode) {
      audit.errors.push(`insufficient_resolved_pairs:${mode}=${count}<${minPairsPerMode}`);
    }
  }

  if (audit.reported.deltaWinRate !== null && audit.deltaWinRate !== null
      && Math.abs(audit.reported.deltaWinRate - audit.deltaWinRate) > 1e-4) {
    audit.errors.push(`reported_delta_mismatch:${audit.reported.deltaWinRate}!=${audit.deltaWinRate}`);
  }
  if (audit.reported.byModePairedBlockCount) {
    for (const [mode, repCount] of Object.entries(audit.reported.byModePairedBlockCount)) {
      const actual = audit.byMode[mode]?.resolvedPairedBlocks ?? 0;
      if (repCount !== actual) {
        audit.errors.push(`reported_pair_count_mismatch:${mode}=${repCount}!=${actual}`);
      }
    }
  }

  if (audit.errors.length === 0 && pooledResolvedMatches > 0 && audit.deltaWinRate !== null) {
    audit.valid = true;
    audit.passed = pooledCandScore >= (0.5 + thresholdMinDelta) * pooledResolvedMatches;
  }
  return audit;
}

export function runCompare(arg1, arg2, arg3 = {}) {
  let baseRaw;
  let candRaw;
  let opts;

  if (arg1 && typeof arg1 === 'object' && ('basePath' in arg1 || 'candPath' in arg1 || 'base' in arg1 || 'cand' in arg1)) {
    opts = arg1;
    baseRaw = opts.base ?? readReceipt(opts.basePath);
    candRaw = opts.cand ?? readReceipt(opts.candPath);
  } else {
    baseRaw = arg1;
    candRaw = arg2;
    opts = arg3 || {};
  }

  const seed = Number.isFinite(opts.seed) ? opts.seed : 20261208;
  const iterations = Number.isFinite(opts.iterations ?? opts.bootstrap) ? (opts.iterations ?? opts.bootstrap) : 1000;
  const baseReceipt = normalizeReceipt(baseRaw);
  const candReceipt = normalizeReceipt(candRaw);
  const baseCohort = baseRaw?.meta?.cohort;
  const candCohort = candRaw?.meta?.cohort;
  const declaredCohorts = new Set(['weak17','catalog','ranked']);
  if ((declaredCohorts.has(baseCohort) || declaredCohorts.has(candCohort)) && baseCohort !== candCohort) {
    throw new Error('comparison cohort mismatch');
  }
  if (baseCohort === 'ranked' || candCohort === 'ranked') {
    const baseScheduleVersion = baseRaw?.meta?.scheduleVersion ?? 1;
    const candScheduleVersion = candRaw?.meta?.scheduleVersion ?? 1;
    if (baseScheduleVersion !== candScheduleVersion) {
      throw new Error(`comparison ranked scheduleVersion mismatch (${baseScheduleVersion} vs ${candScheduleVersion})`);
    }
  }
  const baseSplit = baseRaw?.meta?.split ?? null;
  const candSplit = candRaw?.meta?.split ?? null;
  const baseSeedNamespace = baseRaw?.meta?.seedNamespace ?? null;
  const candSeedNamespace = candRaw?.meta?.seedNamespace ?? null;
  if (baseSplit !== null && candSplit !== null && baseSplit !== candSplit) {
    throw new Error(`comparison split mismatch (${baseSplit} vs ${candSplit})`);
  }
  if (baseSeedNamespace !== null && candSeedNamespace !== null && baseSeedNamespace !== candSeedNamespace) {
    throw new Error(`comparison seedNamespace mismatch (${baseSeedNamespace} vs ${candSeedNamespace})`);
  }
  // Sweep receipts record gitSha and gitDirty separately: a sweep run dirty
  // can share the SHA of clean runs collected after the edit is reverted.
  // Admission evidence requires verified clean source on BOTH sweeps; dirty
  // sweeps stay available for diagnostics only.
  // Pre-isolation receipts can contain history-dependent results even with
  // clean SHA and matching seeds. Keep them diagnostic-only; a missing or
  // mixed isolation receipt never proves an improvement.
  const isolated = raw => raw?.meta?.freshEnginePerMatch === true
    && Array.isArray(raw.matches) && raw.matches.length > 0
    && raw.matches.every(m => m?.freshEnginePerMatch === true);
  const matchIsolationVerified = isolated(baseRaw) && isolated(candRaw);
  const holdoutEligible = baseSplit === 'holdout'
    && candSplit === 'holdout'
    && baseRaw?.meta?.gitDirty === false
    && candRaw?.meta?.gitDirty === false
    && typeof baseSeedNamespace === 'string'
    && baseSeedNamespace.trim().length > 0
    && baseSeedNamespace === baseSeedNamespace.trim()
    && baseSeedNamespace !== PRE_REGISTERED_CRITERIA.devNamespace
    && baseSeedNamespace === candSeedNamespace;
  const targetWeaponIds = baseCohort === 'weak17'
    ? WEAK_17_2088_IDS : (opts.targetWeaponIds ?? null);
  if (baseCohort === 'weak17' && opts.targetWeaponIds &&
      JSON.stringify([...new Set(opts.targetWeaponIds)].sort()) !== JSON.stringify([...WEAK_17_2088_IDS].sort())) {
    throw new Error('weak17 comparison must use the registered target IDs');
  }

  const baseAgg = aggregateRunMetrics(baseReceipt.matches, { targetWeaponIds });
  const candAgg = aggregateRunMetrics(candReceipt.matches, {
    fixedShooterByStage: baseAgg.summary.shooterAnchorByStage,
    targetWeaponIds,
  });

  const libBoot = clusterPairedBootstrap(baseReceipt.matches, candReceipt.matches, {
    iterations,
    seed,
    targetWeaponIds,
  });

  // Denominator shift check (H1)
  const baseShooter = baseAgg.summary.shooterAnchorTurfMean;
  const candShooter = candAgg.summary.shooterAnchorTurfMean;
  const shooterDeltaPct = (baseShooter && candShooter && baseShooter > 0)
    ? round4(((candShooter - baseShooter) / baseShooter) * 100)
    : (Number.isFinite(libBoot?.cohort?.deltaShooterAnchorTurf?.pct) ? round4(libBoot.cohort.deltaShooterAnchorTurf.pct) : null);
  const denominatorShifted = Boolean(
    libBoot?.cohort?.deltaShooterAnchorTurf?.denominatorShifted
    || (shooterDeltaPct !== null && Math.abs(shooterDeltaPct) > DENOM_SHIFT_THRESHOLD_PCT),
  );

  const allWeaponIds = [...new Set([
    ...Object.keys(baseAgg.byWeapon),
    ...Object.keys(candAgg.byWeapon),
  ])].sort();

  const perWeapon = [];
  const missingWeapons = [];
  const regressions = [];

  for (const wid of allWeaponIds) {
    const bw = baseAgg.byWeapon[wid];
    const cw = candAgg.byWeapon[wid];
    if (!bw || !cw || bw.appearances === 0 || cw.appearances === 0) {
      missingWeapons.push({
        weaponId: wid,
        presentInBase: Boolean(bw && bw.appearances > 0),
        presentInCand: Boolean(cw && cw.appearances > 0),
      });
      continue;
    }

    const bootW = libBoot.byWeapon?.[wid] ?? null;
    const deltaTurf = round2(cw.turfMean - bw.turfMean);
    const deltaTurfPct = bw.turfMean > 0 ? round4(((cw.turfMean - bw.turfMean) / bw.turfMean) * 100) : null;

    const fixedRatioBase = bw.fixedShooterRatio !== null ? round4(bw.fixedShooterRatio) : null;
    const fixedRatioCand = cw.fixedShooterRatio !== null ? round4(cw.fixedShooterRatio) : null;
    const deltaFixedRatio = fixedRatioBase !== null && fixedRatioCand !== null
      ? round4(fixedRatioCand - fixedRatioBase)
      : null;

    const dynRatioBase = bw.dynamicSameMatchShooterRatio !== null ? round4(bw.dynamicSameMatchShooterRatio) : null;
    const dynRatioCand = cw.dynamicSameMatchShooterRatio !== null ? round4(cw.dynamicSameMatchShooterRatio) : null;
    const deltaDynRatio = dynRatioBase !== null && dynRatioCand !== null
      ? round4(dynRatioCand - dynRatioBase)
      : null;

    const deltaKdSum = round4(cw.kdSumRatio - bw.kdSumRatio);
    const deltaKdGeo = round4(cw.kdGeoMean - bw.kdGeoMean);
    const deltaKdMedian = round4(cw.kdMedian - bw.kdMedian);
    const deltaKdArith = round4(cw.kdArithmeticMean - bw.kdArithmeticMean);
    const deltaWinRate = bootW && Number.isFinite(bootW.deltaWinRate?.mean) ? round4(bootW.deltaWinRate.mean) : null;
    const deltaSurvival = bw.aliveRate !== null && cw.aliveRate !== null
      ? round4(cw.aliveRate - bw.aliveRate)
      : null;

    const row = {
      weaponId: wid,
      baseTurf: round2(bw.turfMean),
      candTurf: round2(cw.turfMean),
      deltaTurf,
      deltaTurfPct,
      fixedRatioBase,
      fixedRatioCand,
      deltaFixedRatio,
      dynRatioBase,
      dynRatioCand,
      deltaDynRatio,
      baseSplats: bw.killsTotal,
      candSplats: cw.killsTotal,
      baseDeaths: bw.deathsTotal,
      candDeaths: cw.deathsTotal,
      baseKdSum: round4(bw.kdSumRatio),
      candKdSum: round4(cw.kdSumRatio),
      deltaKdSum,
      deltaKdGeo,
      deltaKdMedian,
      deltaKdArith,
      baseWinRate: round4(bw.winRate),
      candWinRate: round4(cw.winRate),
      deltaWinRate,
      baseSurvival: bw.aliveRate !== null ? round4(bw.aliveRate) : null,
      candSurvival: cw.aliveRate !== null ? round4(cw.aliveRate) : null,
      deltaSurvival,
      turf45MeanCand: cw.turf45Mean !== null ? round2(cw.turf45Mean) : null,
      turf45to90DeltaCand: cw.turf45to90DeltaMean !== null ? round2(cw.turf45to90DeltaMean) : null,
      ci95Low: bootW?.deltaTurf?.ciLow !== undefined ? round4(bootW.deltaTurf.ciLow) : null,
      ci95High: bootW?.deltaTurf?.ciHigh !== undefined ? round4(bootW.deltaTurf.ciHigh) : null,
      inconclusive: bootW?.sampleAdequacy?.inconclusive ?? null,
    };
    perWeapon.push(row);

    const negReasons = [];
    if (deltaTurf < 0) negReasons.push(`turf:${deltaTurf}`);
    if (deltaFixedRatio !== null && deltaFixedRatio < 0) negReasons.push(`fixedShooterRatio:${deltaFixedRatio}`);
    if (deltaKdSum < 0) negReasons.push(`kdSum:${deltaKdSum}`);
    if (deltaKdGeo < 0) negReasons.push(`kdGeo:${deltaKdGeo}`);
    if (deltaWinRate !== null && deltaWinRate < 0) negReasons.push(`winRate:${deltaWinRate}`);
    if (deltaSurvival !== null && deltaSurvival < 0) negReasons.push(`survival:${deltaSurvival}`);
    if (negReasons.length > 0) {
      regressions.push({ weaponId: wid, reasons: negReasons, ...row });
    }
  }

  const turfDeltas = perWeapon.map((r) => r.deltaTurf).filter(Number.isFinite).sort((a, b) => a - b);
  const turfPctDeltas = perWeapon.map((r) => r.deltaTurfPct).filter(Number.isFinite).sort((a, b) => a - b);
  const worstWeapons = [...perWeapon]
    .sort((a, b) => (a.deltaTurf ?? 0) - (b.deltaTurf ?? 0))
    .slice(0, 5);

  const quantiles = {
    deltaTurfMean: round2(mean(turfDeltas)),
    deltaTurfP10: round2(quantile(turfDeltas, 0.1)),
    deltaTurfP25: round2(quantile(turfDeltas, 0.25)),
    deltaTurfP50: round2(quantile(turfDeltas, 0.5)),
    deltaTurfPctMean: round4(mean(turfPctDeltas)),
    deltaTurfPctP25: round4(quantile(turfPctDeltas, 0.25)),
    deltaTurfPctP50: round4(quantile(turfPctDeltas, 0.5)),
  };

  const durationComparison = libBoot.missingPairCount ? null
    : buildDurationComparison(baseReceipt, candReceipt, baseAgg, candAgg, targetWeaponIds);
  const stageVariance = buildStageVariance(baseAgg, candAgg);

  const cohortBoot = libBoot.cohort;
  const pairedBlockCount = libBoot.pairedBlockCount ?? 0;
  const byMode = libBoot.byMode ?? {};
  // byMode lists only modes with formal paired blocks. The per-mode floor
  // applies to every mode the sweep compares: a mode present in either
  // receipt with only diagnostic rows counts as zero formal pairs.
  const comparedModes = [...new Set([
    ...baseReceipt.matches.map((m) => String(m.mode || 'turf')),
    ...candReceipt.matches.map((m) => String(m.mode || 'turf')),
  ])].sort();
  const modePairCounts = comparedModes.map((mode) => ({
    mode,
    observedPairs: Number(byMode[mode]?.observedPairs) || 0,
  }));
  const multiModeShortfall = modePairCounts.length > 1
    ? modePairCounts.some((m) => m.observedPairs < MIN_PAIRS_FOR_CONCLUSIVE)
    : false;
  const hasEnoughPairs = pairedBlockCount >= MIN_PAIRS_FOR_CONCLUSIVE && !multiModeShortfall;
  const ciLow = cohortBoot?.deltaTurf?.ciLow ?? null;
  const ciHigh = cohortBoot?.deltaTurf?.ciHigh ?? null;
  const crossesZero = ciLow !== null && ciHigh !== null && ciLow <= 0 && ciHigh >= 0;
  const libInconclusive = Boolean(cohortBoot?.sampleAdequacy?.inconclusive);

  // Keep full-match baseAgg/candAgg for diagnostics, but exclude diagnostic-only
  // single-match blocks from verdict & admission gates when present.
  let gateBaseAgg = baseAgg;
  let gateCandAgg = candAgg;
  let gateDeltaTurfP25 = quantiles.deltaTurfP25;
  let gateDenominatorShifted = denominatorShifted;
  if ((libBoot.diagnosticOnlyBlockCount ?? 0) > 0 && Array.isArray(libBoot.pairedBlockIds) && libBoot.pairedBlockIds.length > 0) {
    const pairedIdSet = new Set(libBoot.pairedBlockIds);
    const pairedBaseMatches = baseReceipt.matches.filter((m) => pairedIdSet.has(String(m.blockId ?? m.id)));
    const pairedCandMatches = candReceipt.matches.filter((m) => pairedIdSet.has(String(m.blockId ?? m.id)));
    gateBaseAgg = aggregateRunMetrics(pairedBaseMatches, { targetWeaponIds });
    gateCandAgg = aggregateRunMetrics(pairedCandMatches, {
      fixedShooterByStage: gateBaseAgg.summary.shooterAnchorByStage,
      targetWeaponIds,
    });
    const pBaseShooter = gateBaseAgg.summary.shooterAnchorTurfMean;
    const pCandShooter = gateCandAgg.summary.shooterAnchorTurfMean;
    const pShooterDeltaPct = (pBaseShooter && pCandShooter && pBaseShooter > 0)
      ? round4(((pCandShooter - pBaseShooter) / pBaseShooter) * 100)
      : (Number.isFinite(libBoot?.cohort?.deltaShooterAnchorTurf?.pct) ? round4(libBoot.cohort.deltaShooterAnchorTurf.pct) : null);
    gateDenominatorShifted = Boolean(
      libBoot?.cohort?.deltaShooterAnchorTurf?.denominatorShifted
      || (pShooterDeltaPct !== null && Math.abs(pShooterDeltaPct) > DENOM_SHIFT_THRESHOLD_PCT),
    );
    const pWeaponIds = [...new Set([...Object.keys(gateBaseAgg.byWeapon), ...Object.keys(gateCandAgg.byWeapon)])];
    const pTurfDeltas = [];
    for (const wid of pWeaponIds) {
      const bw = gateBaseAgg.byWeapon[wid];
      const cw = gateCandAgg.byWeapon[wid];
      if (bw && cw && bw.appearances > 0 && cw.appearances > 0) {
        pTurfDeltas.push(round2(cw.turfMean - bw.turfMean));
      }
    }
    pTurfDeltas.sort((a, b) => a - b);
    gateDeltaTurfP25 = round2(quantile(pTurfDeltas, 0.25));
  }

  let verdict = 'inconclusive';
  if (libBoot.missingPairCount > 0 || !hasEnoughPairs || crossesZero || libInconclusive || ciLow === null) {
    verdict = 'inconclusive';
  } else if (ciHigh < 0) {
    verdict = 'regressed';
  } else if (gateDenominatorShifted) {
    verdict = 'denominator_contaminated';
  } else if (ciLow > 0 && (gateDeltaTurfP25 ?? 0) >= 0) {
    verdict = 'improved';
  } else {
    verdict = 'mixed_with_regressions';
  }

  const diagnosticVerdict = verdict;
  const gates = PRE_REGISTERED_CRITERIA.primaryGates;
  const failedGates = [];
  const unmeasuredGates = [];
  const deferredGates = [];
  if (!holdoutEligible) unmeasuredGates.push('holdoutSplit');
  if (!matchIsolationVerified) unmeasuredGates.push('matchIsolation');
  if (gateCandAgg.summary.kdSumRatio - gateBaseAgg.summary.kdSumRatio < gates.kdSumRatioMinDelta) failedGates.push('kdSumRatio');
  if (Number.isFinite(gateBaseAgg.summary.aliveRate) && Number.isFinite(gateCandAgg.summary.aliveRate)) {
    if (gateCandAgg.summary.aliveRate - gateBaseAgg.summary.aliveRate < gates.survivalRateMinDelta) failedGates.push('survivalRate');
  } else {
    // aliveRate null (either sweep omits alive counts) is unmeasured evidence,
    // not a pass: admission needs the registered survival floor measured.
    unmeasuredGates.push('survivalRate');
  }
  if (libBoot.regressions.some((r) => Number.isFinite(r.ciHigh) && r.ciHigh < 0)) failedGates.push('significantWeaponRegression');

  const cellsBoot = cohortBoot?.deltaTeamOwnedCells ?? null;
  if (cellsBoot && Number.isFinite(cellsBoot.ciLow)) {
    if (cellsBoot.ciLow <= gates.teamOwnedCellsClusterCi95LowGt) failedGates.push('teamOwnedCellsClusterCi95');
  } else {
    unmeasuredGates.push('teamOwnedCellsClusterCi95');
  }

  const baseModes = [...new Set(baseReceipt.matches.map((m) => String(m.mode || 'turf')))].sort();
  const abbaAudit = validateAndExtractAbbaCpu(opts.abbaCpu ?? null, {
    baseReceipt,
    candReceipt,
    baseRaw,
    candRaw,
    baseCohort,
    baseModes,
    thresholdPct: gates.abbaCpuRegressionPctMax,
  });
  if (abbaAudit.valid) {
    if (!abbaAudit.passed) failedGates.push('independentAbbaCpu');
  } else {
    unmeasuredGates.push('independentAbbaCpu');
  }

  // Direct revision-vs-revision evidence is a preregistered primary gate,
  // not a disposable follow-up. Self-play paint/wins cannot substitute for it.
  const candModes = [...new Set(candReceipt.matches.map((m) => String(m.mode || 'turf')))].sort();
  const revisionWinRateAudit = validateAndComputeRevisionWinRate(opts.revisionVsRevisionWinRate ?? null, {
    baseReceipt,
    candReceipt,
    baseCohort,
    baseModes,
    candModes,
    baseSeedNamespace,
    candSeedNamespace,
    thresholdMinDelta: gates.winRateMinDelta,
    minPairsPerMode: MIN_PAIRS_FOR_CONCLUSIVE,
  });
  if (revisionWinRateAudit.valid) {
    if (!revisionWinRateAudit.passed) failedGates.push('revisionVsRevisionWinRate');
  } else {
    unmeasuredGates.push('revisionVsRevisionWinRate');
    deferredGates.push('revisionVsRevisionWinRate');
  }

  const admissionPassed = diagnosticVerdict === 'improved'
    && failedGates.length === 0
    && unmeasuredGates.length === 0;
  if (verdict === 'improved') {
    verdict = failedGates.length ? 'mixed_with_regressions' : (unmeasuredGates.length ? 'inconclusive' : 'improved');
  }

  const baseKdArithMean = round4(mean(perWeapon.map((r) => baseAgg.byWeapon[r.weaponId].kdArithmeticMean)));
  const candKdArithMean = round4(mean(perWeapon.map((r) => candAgg.byWeapon[r.weaponId].kdArithmeticMean)));
  const baseKdMedian = round4(quantile(perWeapon.map((r) => baseAgg.byWeapon[r.weaponId].kdMedian).sort((a, b) => a - b), 0.5));
  const candKdMedian = round4(quantile(perWeapon.map((r) => candAgg.byWeapon[r.weaponId].kdMedian).sort((a, b) => a - b), 0.5));

  const report = {
    mode: 'compare',
    baseLabel: baseReceipt.label,
    candLabel: candReceipt.label,
    baseSha: baseReceipt.sha,
    candSha: candReceipt.sha,
    verdict,
    diagnosticVerdict,
    admission: { passed: admissionPassed, failedGates, unmeasuredGates, deferredGates },
    splitAudit: {
      baseSplit,
      candSplit,
      baseSeedNamespace,
      candSeedNamespace,
      holdoutEligible,
      matchIsolationVerified,
    },
    abbaAudit,
    revisionWinRateAudit,
    inconclusiveReason: libBoot.missingPairCount > 0
      ? 'unmatched_or_inconsistent_pairs'
      : (pairedBlockCount === 0 && (libBoot.diagnosticOnlyBlockCount ?? 0) > 0)
      ? 'diagnostic_only_unflipped_blocks'
      : multiModeShortfall
      ? `insufficient_pairs_by_mode:${modePairCounts.filter((m) => m.observedPairs < MIN_PAIRS_FOR_CONCLUSIVE).map((m) => `${m.mode}=${m.observedPairs}<${MIN_PAIRS_FOR_CONCLUSIVE}`).join(',')}`
      : !hasEnoughPairs
      ? `insufficient_pairs:${pairedBlockCount}<${MIN_PAIRS_FOR_CONCLUSIVE}`
      : (crossesZero ? 'ci95_crosses_zero' : (libInconclusive ? 'low_statistical_power_mde' : (verdict === 'inconclusive' ? (!holdoutEligible ? 'non_holdout_split' : 'unmeasured_primary_gates') : null))),
    byMode,
    referenceSeparation: {
      externalReference: EXTERNAL_STAT_INK_REFERENCE,
      inGameShooterRatio: {
        fixedBaselineNote: 'Stage-stratified fixed baseline shooter anchor (baseAgg.summary.shooterAnchorByStage).',
        dynamicSameMatchNote: 'Same-match shooter mean; vulnerable to denominator contamination when shooter shifts.',
        baseShooterMeanTurf: round2(baseShooter),
        candShooterMeanTurf: round2(candShooter),
        shooterDeltaPct,
      },
    },
    denominatorAudit: {
      baseShooterMeanTurf: round2(baseShooter),
      candShooterMeanTurf: round2(candShooter),
      shooterDeltaPct,
      thresholdPct: DENOM_SHIFT_THRESHOLD_PCT,
      denominatorShifted,
      gateDenominatorShifted,
    },
    overallKd: {
      baseSplats: baseAgg.summary.killsTotal,
      candSplats: candAgg.summary.killsTotal,
      baseDeaths: baseAgg.summary.deathsTotal,
      candDeaths: candAgg.summary.deathsTotal,
      baseKdSumRatio: round4(baseAgg.summary.kdSumRatio),
      candKdSumRatio: round4(candAgg.summary.kdSumRatio),
      deltaKdSumRatio: round4(candAgg.summary.kdSumRatio - baseAgg.summary.kdSumRatio),
      baseKdGeoMean: baseAgg.summary.kdGeoMean !== null ? round4(baseAgg.summary.kdGeoMean) : null,
      candKdGeoMean: candAgg.summary.kdGeoMean !== null ? round4(candAgg.summary.kdGeoMean) : null,
      baseKdMedian,
      candKdMedian,
      baseKdArithMean,
      candKdArithMean,
    },
    overallCpuMs: {
      baseMean: baseAgg.summary.cpuTickMsMean !== null ? round4(baseAgg.summary.cpuTickMsMean) : null,
      candMean: candAgg.summary.cpuTickMsMean !== null ? round4(candAgg.summary.cpuTickMsMean) : null,
      candMedian: candAgg.summary.cpuTickMsMedian !== null ? round4(candAgg.summary.cpuTickMsMedian) : null,
      candP95: candAgg.summary.cpuTickMsP95 !== null ? round4(candAgg.summary.cpuTickMsP95) : null,
    },
    quantiles,
    worstWeapons,
    durationComparison,
    stageVariance,
    bootstrap: {
      nPairs: pairedBlockCount,
      diagnosticOnlyBlockCount: libBoot.diagnosticOnlyBlockCount ?? 0,
      missingPairCount: libBoot.missingPairCount,
      pairingWarnings: libBoot.pairingWarnings,
      meanDeltaTurf: round4(cohortBoot?.deltaTurf?.mean),
      ci95Low: round4(ciLow),
      ci95High: round4(ciHigh),
      sampleAdequacy: cohortBoot?.sampleAdequacy ?? null,
    },
    libBoot,
    baseAgg,
    candAgg,
    missingWeaponCount: missingWeapons.length,
    missingWeapons,
    regressionCount: regressions.length,
    regressions,
    perWeapon,
  };

  if (opts.outJson) writeOut(opts.outJson, JSON.stringify(report, null, 2) + '\n');
  if (opts.outCsv) writeOut(opts.outCsv, formatComparisonCsv(libBoot));
  if (opts.outMd) writeOut(opts.outMd, renderMarkdownReport(report));

  return report;
}

/**
 * Runs 2x2 ablation & interaction analysis: Base, A (charger), B (non-charger), AB (combined).
 * Supports both `runAblation(baseReceipt, aReceipt, bReceipt, abReceipt, opts)` and
 * `runAblation({ basePath, aPath, bPath, abPath, outJson, outCsv, outMd, ... })`.
 */
export function runAblation(arg1, arg2, arg3, arg4, arg5 = {}) {
  let baseRaw;
  let aRaw;
  let bRaw;
  let abRaw;
  let opts;

  if (arg1 && typeof arg1 === 'object' && ('basePath' in arg1 || 'aPath' in arg1 || 'base' in arg1 || 'a' in arg1)) {
    opts = arg1;
    baseRaw = opts.base ?? readReceipt(opts.basePath);
    aRaw = opts.a ?? readReceipt(opts.aPath);
    bRaw = opts.b ?? readReceipt(opts.bPath);
    abRaw = opts.ab ?? readReceipt(opts.abPath);
  } else {
    baseRaw = arg1;
    aRaw = arg2;
    bRaw = arg3;
    abRaw = arg4;
    opts = arg5 || {};
  }

  const compareOpts = {
    seed: opts.seed,
    iterations: opts.iterations ?? opts.bootstrap,
    targetWeaponIds: opts.targetWeaponIds,
  };
  const cmpA = runCompare(baseRaw, aRaw, compareOpts);
  const cmpB = runCompare(baseRaw, bRaw, compareOpts);
  const cmpAB = runCompare(baseRaw, abRaw, compareOpts);

  const baseNorm = normalizeReceipt(baseRaw);
  const aNorm = normalizeReceipt(aRaw);
  const bNorm = normalizeReceipt(bRaw);
  const abNorm = normalizeReceipt(abRaw);
  const interactionAvailable = [cmpA, cmpB, cmpAB].every((c) => c.bootstrap.nPairs > 0 && c.bootstrap.missingPairCount === 0);
  const libInteraction = interactionAvailable
    ? computeAblationInteraction(cmpA.baseAgg, cmpA.candAgg, cmpB.candAgg, cmpAB.candAgg)
    : { byWeapon: {}, reason: 'unmatched_or_inconsistent_pairs' };
  const effectiveTargetWeaponIds = baseNorm.meta?.cohort === 'weak17'
    ? WEAK_17_2088_IDS
    : (opts.targetWeaponIds ?? null);
  const common4WayWin = interactionAvailable
    ? computeCommon4WayWinRateInteraction(baseNorm.matches, aNorm.matches, bNorm.matches, abNorm.matches, {
      targetWeaponIds: effectiveTargetWeaponIds,
    })
    : { commonBlockCount: 0, commonResolvedMatchCount: 0, byWeapon: {} };

  const combinedAvailable = cmpAB.bootstrap.nPairs > 0 && cmpAB.bootstrap.missingPairCount === 0;
  const combinedByWeapon = new Map(combinedAvailable ? cmpAB.perWeapon.map((w) => [w.weaponId, w]) : []);
  const weaponIds = [...new Set([
    ...Object.keys(libInteraction.byWeapon || {}),
    ...Object.keys(common4WayWin.byWeapon || {}),
    ...combinedByWeapon.keys(),
  ])].sort();
  const perWeaponInteraction = [];
  const negativeInteractions = [];
  const negativeCombined = [];

  for (const wid of weaponIds) {
    const entry = libInteraction.byWeapon[wid] || {};
    const t = entry.turfMean;
    const k = entry.kdSumRatio;
    const w4 = interactionAvailable ? (common4WayWin.byWeapon[wid] || null) : null;
    const s = entry.aliveRate;
    const combined = combinedByWeapon.get(wid);

    const row = {
      weaponId: wid,
      deltaA_turf: t ? round2(t.deltaA) : null,
      deltaB_turf: t ? round2(t.deltaB) : null,
      deltaAB_turf: combined ? combined.deltaTurf : null,
      interaction_turf: t ? round2(t.interaction) : null,
      deltaA_kdSum: k ? round4(k.deltaA) : null,
      deltaB_kdSum: k ? round4(k.deltaB) : null,
      deltaAB_kdSum: combined ? combined.deltaKdSum : null,
      interaction_kdSum: k ? round4(k.interaction) : null,
      deltaA_winRate: w4 && w4.deltaA !== null ? round4(w4.deltaA) : null,
      deltaB_winRate: w4 && w4.deltaB !== null ? round4(w4.deltaB) : null,
      deltaAB_winRate: interactionAvailable
        ? (w4 && w4.deltaAB !== null ? round4(w4.deltaAB) : null)
        : (combined ? combined.deltaWinRate : null),
      interaction_winRate: w4 && w4.interaction !== null ? round4(w4.interaction) : null,
      commonResolvedWinMatchCount: w4 ? w4.commonResolvedMatchCount : 0,
      interaction_aliveRate: s ? round4(s.interaction) : null,
    };
    perWeaponInteraction.push(row);

    const negIntReasons = [];
    if (row.interaction_turf !== null && row.interaction_turf < 0) negIntReasons.push(`turf_I:${row.interaction_turf}`);
    if (row.interaction_kdSum !== null && row.interaction_kdSum < 0) negIntReasons.push(`kdSum_I:${row.interaction_kdSum}`);
    if (row.interaction_winRate !== null && row.interaction_winRate < 0) negIntReasons.push(`winRate_I:${row.interaction_winRate}`);
    if (row.interaction_aliveRate !== null && row.interaction_aliveRate < 0) negIntReasons.push(`aliveRate_I:${row.interaction_aliveRate}`);
    if (negIntReasons.length > 0) {
      negativeInteractions.push({ weaponId: wid, reasons: negIntReasons, ...row });
    }

    const negCombReasons = [];
    if (row.deltaAB_turf !== null && row.deltaAB_turf < 0) negCombReasons.push(`deltaAB_turf:${row.deltaAB_turf}`);
    if (row.deltaAB_kdSum !== null && row.deltaAB_kdSum < 0) negCombReasons.push(`deltaAB_kdSum:${row.deltaAB_kdSum}`);
    if (row.deltaAB_winRate !== null && row.deltaAB_winRate < 0) negCombReasons.push(`deltaAB_winRate:${row.deltaAB_winRate}`);
    if (negCombReasons.length > 0) {
      negativeCombined.push({ weaponId: wid, reasons: negCombReasons, ...row });
    }
  }

  const report = {
    mode: 'ablation',
    labels: {
      base: cmpA.baseLabel,
      a: cmpA.candLabel,
      b: cmpB.candLabel,
      ab: cmpAB.candLabel,
    },
    compareA: cmpA,
    compareB: cmpB,
    compareAB: cmpAB,
    libInteraction,
    interactionAvailable,
    combinedAvailable,
    perWeaponInteraction,
    negativeInteractionCount: negativeInteractions.length,
    negativeInteractions,
    negativeCombinedCount: negativeCombined.length,
    negativeCombined,
  };

  if (opts.outJson) writeOut(opts.outJson, JSON.stringify(report, null, 2) + '\n');
  if (opts.outCsv) writeOut(opts.outCsv, formatAblationCsv(perWeaponInteraction));
  if (opts.outMd) writeOut(opts.outMd, renderMarkdownReport(report));

  return report;
}

function formatAblationCsv(rows) {
  if (!rows.length) return '';
  const cols = Object.keys(rows[0]);
  const esc = (v) => {
    const s = v == null ? '' : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n') + '\n';
}

export function renderMarkdownReport(report) {
  if (report.mode === 'multi-ablation') {
    const lines = [
      `# Multi-PR Integration & Ablation Report`,
      `- Base: \`${report.baseLabel}\` (\`${report.baseSha ?? 'unknown'}\`) | Target Ranked Pairs/Mode: ${report.targetRankedPairsPerMode}`,
      ``,
      `## Individual Candidates`,
      `| Candidate | SHA | Diagnostic | Verdict | Decision | ΔTurf | 95% CI | Failed Gates | Unmeasured Gates |`,
      `|---|---|---|---|---|---:|---|---|---|`,
      ...report.singles.map((s) =>
        `| ${s.id} | \`${(s.sha ?? 'N/A').slice(0, 9)}\` | ${s.diagnosticVerdict} | ${s.verdict} | **${s.adoptDecision}** | ${s.deltaTurf ?? 'N/A'} | [${s.ci95Low ?? 'N/A'}, ${s.ci95High ?? 'N/A'}] | ${s.failedGates?.length ? s.failedGates.join(', ') : 'none'} | ${s.unmeasuredGates?.length ? s.unmeasuredGates.join(', ') : 'none'} |`),
    ];
    if (report.composite) {
      const c = report.composite;
      const inter = report.interaction;
      lines.push(
        ``,
        `## Composite & Interaction`,
        `- Composite: \`${c.id}\` (\`${(c.sha ?? 'N/A').slice(0, 9)}\`) | Diagnostic: **${c.diagnosticVerdict}** | Verdict: **${c.verdict}** | ΔTurf: ${c.deltaTurf ?? 'N/A'} | 95% CI: [${c.ci95Low ?? 'N/A'}, ${c.ci95High ?? 'N/A'}]`,
        `- Interaction Available: **${inter?.interactionAvailable ?? false}** | Sum(Singles): ${inter?.sumOfSingleDeltas ?? 'N/A'} | Composite: ${inter?.compositeDelta ?? 'N/A'} | Interaction: ${inter?.interactionDeltaTurf ?? 'N/A'} (95% CI: [${inter?.ci95Low ?? 'N/A'}, ${inter?.ci95High ?? 'N/A'}]) | Significant Negative Interference: **${inter?.significantNegativeInterference ?? false}** (pointEstimate<0: ${inter?.negativePointEstimate ?? false})`,
      );
    }
    return lines.join('\n') + '\n';
  }
  if (report.mode === 'ablation') {
    const lines = [
      `# Bot Validation Ablation & Interaction Report`,
      `- Base: \`${report.labels.base}\` | A: \`${report.labels.a}\` | B: \`${report.labels.b}\` | AB: \`${report.labels.ab}\``,
      `- AB Verdict: **${report.compareAB.verdict}** (Pairs: ${report.compareAB.bootstrap?.nPairs ?? 0})`,
      `- Negative Interactions: **${report.negativeInteractionCount}** | Negative Combined Outcomes: **${report.negativeCombinedCount}**`,
      ``,
      `## Negative Interactions (I = AB - (A + B))`,
    ];
    if (!report.negativeInteractions.length) {
      lines.push(`None.`);
    } else {
      lines.push(`| Weapon | ΔA Turf | ΔB Turf | ΔAB Turf | I(Turf) | I(K/D Sum) | Reasons |`);
      lines.push(`|---|---:|---:|---:|---:|---:|---|`);
      for (const r of report.negativeInteractions) {
        lines.push(`| ${r.weaponId} | ${r.deltaA_turf} | ${r.deltaB_turf} | ${r.deltaAB_turf} | ${r.interaction_turf} | ${r.interaction_kdSum} | ${r.reasons.join(', ')} |`);
      }
    }
    lines.push(``, `## All Regressed Combined Outcomes (AB vs Base)`);
    if (!report.negativeCombined.length) {
      lines.push(`None.`);
    } else {
      for (const r of report.negativeCombined) {
        lines.push(`- \`${r.weaponId}\`: ${r.reasons.join(', ')}`);
      }
    }
    return lines.join('\n') + '\n';
  }

  const d = report.denominatorAudit;
  const kd = report.overallKd;
  const q = report.quantiles;
  const lines = [
    `# Bot Validation Comparison Report: ${report.baseLabel} -> ${report.candLabel}`,
    `- Verdict: **${report.verdict}**${report.inconclusiveReason ? ` (${report.inconclusiveReason})` : ''}`,
    `- Pairs: ${report.bootstrap?.nPairs ?? 0} | Mean ΔTurf: ${report.bootstrap?.meanDeltaTurf ?? 'N/A'} | 95% CI: [${report.bootstrap?.ci95Low ?? 'N/A'}, ${report.bootstrap?.ci95High ?? 'N/A'}]`,
    `- Denominator Audit (Shooter): ${d.baseShooterMeanTurf} -> ${d.candShooterMeanTurf} (${d.shooterDeltaPct ?? 'N/A'}%) | **denominatorShifted=${d.denominatorShifted}**`,
    `- K/D (Splats ${kd.baseSplats}->${kd.candSplats}, Deaths ${kd.baseDeaths}->${kd.candDeaths}): SumRatio ${kd.baseKdSumRatio}->${kd.candKdSumRatio} | GeoMean ${kd.baseKdGeoMean ?? 'N/A'}->${kd.candKdGeoMean ?? 'N/A'} | Median ${kd.baseKdMedian ?? 'N/A'}->${kd.candKdMedian ?? 'N/A'} | ArithMean ${kd.baseKdArithMean ?? 'N/A'}->${kd.candKdArithMean ?? 'N/A'}`,
    `- Turf Quantiles (Δpt): Mean=${q.deltaTurfMean}, P10=${q.deltaTurfP10}, P25=${q.deltaTurfP25}, P50=${q.deltaTurfP50}`,
    `- CPU (ms/tick): Base=${report.overallCpuMs?.baseMean ?? 'N/A'} | Cand=${report.overallCpuMs?.candMean ?? 'N/A'} (P95=${report.overallCpuMs?.candP95 ?? 'N/A'})`,
  ];
  if (report.durationComparison) {
    const dc = report.durationComparison;
    lines.push(`- 45s vs 90s (${dc.source}): Δ45s=${dc.deltaTurf45s}, Δ90s=${dc.deltaTurf90s}, flippedNegativeAt90s=${dc.flippedNegativeAt90s}`);
  }
  if (report.missingWeaponCount > 0) {
    lines.push(`- **Missing Weapons Warning (${report.missingWeaponCount})**: ${report.missingWeapons.map((m) => m.weaponId).join(', ')}`);
  }
  lines.push(
    ``,
    `## Worst 5 Weapons (ΔTurf)`,
    `| Weapon | Base Turf | Cand Turf | ΔTurf | ΔFixedRatio | ΔDynRatio | ΔK/D Sum | ΔWinRate |`,
    `|---|---:|---:|---:|---:|---:|---:|---:|`,
    ...report.worstWeapons.map((w) =>
      `| ${w.weaponId} | ${w.baseTurf} | ${w.candTurf} | ${w.deltaTurf} | ${w.deltaFixedRatio ?? 'N/A'} | ${w.deltaDynRatio ?? 'N/A'} | ${w.deltaKdSum} | ${w.deltaWinRate ?? 'N/A'} |`),
    ``,
    `## All Negative Results / Regressions (${report.regressionCount} weapons)`,
  );
  if (!report.regressions.length) {
    lines.push(`None.`);
  } else {
    for (const r of report.regressions) {
      lines.push(`- \`${r.weaponId}\`: ${r.reasons.join(', ')}`);
    }
  }
  return lines.join('\n') + '\n';
}

export function printHelp() {
  console.log([
    'Usage: node scripts/benchmarks/bot-validation-ablation.mjs [options]',
    '',
    'Options:',
    '  --mode <compare|ablation|multi-ablation>  Analysis mode (default: compare)',
    '  --base <path>                              Base receipt JSON',
    '  --cand <path>                              Candidate receipt JSON (compare mode)',
    '  --abba-cpu <path>                          Independent ABBA CPU JSON (compare mode)',
    '  --revision-win-rate <path>                 Independent head-to-head holdout evidence (compare mode)',
    '  --a <path> --b <path> --ab <path>          2x2 ablation arm receipt JSONs (ablation mode)',
    '  --manifest <path>                          Multi-ablation manifest JSON (multi-ablation mode)',
    '  --bootstrap <n> / --iterations <n>         Bootstrap iterations (default: 1000)',
    '  --seed <n>                                 Deterministic bootstrap seed (default: 20261208)',
    '  --out-json <path>                          Write JSON report',
    '  --out-csv <path>                           Write CSV report (compare mode)',
    '  --out-md <path>                            Write Markdown report',
    '  -h, --help                                 Show help',
  ].join('\n'));
}

export function parseArgs(args = process.argv.slice(2)) {
  const { values } = parseCliArgs({
    args,
    options: {
      mode: { type: 'string', default: 'compare' },
      base: { type: 'string' },
      cand: { type: 'string' },
      'abba-cpu': { type: 'string' },
      'revision-win-rate': { type: 'string' },
      a: { type: 'string' },
      b: { type: 'string' },
      ab: { type: 'string' },
      manifest: { type: 'string' },
      'out-json': { type: 'string' },
      'out-csv': { type: 'string' },
      'out-md': { type: 'string' },
      seed: { type: 'string', default: '20261208' },
      bootstrap: { type: 'string' },
      iterations: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });

  if (values.bootstrap !== undefined && values.iterations !== undefined
      && Number(values.bootstrap) !== Number(values.iterations)) {
    throw new Error(`Conflicting --bootstrap (${values.bootstrap}) and --iterations (${values.iterations})`);
  }
  const iterationsRaw = values.iterations ?? values.bootstrap ?? '1000';
  const iterations = Number(iterationsRaw);
  const seed = Number(values.seed);
  if (!Number.isFinite(iterations) || iterations < 0) {
    throw new Error(`Invalid bootstrap iterations: ${iterationsRaw}`);
  }
  if (!Number.isFinite(seed)) {
    throw new Error(`Invalid seed: ${values.seed}`);
  }

  return {
    help: Boolean(values.help),
    mode: values.mode,
    base: values.base,
    cand: values.cand,
    abbaCpuPath: values['abba-cpu'],
    revisionWinRatePath: values['revision-win-rate'],
    a: values.a,
    b: values.b,
    ab: values.ab,
    manifest: values.manifest,
    outJson: values['out-json'],
    outCsv: values['out-csv'],
    outMd: values['out-md'],
    seed,
    iterations,
  };
}

function loadManifestReceipt(baseDir, ref) {
  if (!ref) return null;
  if (typeof ref === 'string') {
    const resolved = path.isAbsolute(ref) ? ref : path.resolve(baseDir, ref);
    return readReceipt(resolved);
  }
  return ref;
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed.help) {
    printHelp();
    return;
  }

  const opts = {
    seed: parsed.seed,
    iterations: parsed.iterations,
    outJson: parsed.outJson,
    outCsv: parsed.outCsv,
    outMd: parsed.outMd,
  };

  if (parsed.mode === 'compare') {
    if (!parsed.base || !parsed.cand) throw new Error('--mode compare requires --base and --cand');
    const abbaCpu = parsed.abbaCpuPath ? readReceipt(parsed.abbaCpuPath) : null;
    const revisionVsRevisionWinRate = parsed.revisionWinRatePath ? readReceipt(parsed.revisionWinRatePath) : null;
    runCompare({ basePath: parsed.base, candPath: parsed.cand, abbaCpu, revisionVsRevisionWinRate, ...opts });
    return;
  }

  if (parsed.mode === 'ablation') {
    if (!parsed.base || !parsed.a || !parsed.b || !parsed.ab) {
      throw new Error('--mode ablation requires --base, --a, --b, and --ab');
    }
    runAblation({ basePath: parsed.base, aPath: parsed.a, bPath: parsed.b, abPath: parsed.ab, ...opts });
    return;
  }

  if (parsed.mode === 'multi-ablation') {
    if (!parsed.manifest) {
      throw new Error('--mode multi-ablation requires --manifest <path>');
    }
    const manifestPath = path.resolve(parsed.manifest);
    const manifestDir = path.dirname(manifestPath);
    const manifest = readReceipt(manifestPath);
    const base = loadManifestReceipt(manifestDir, manifest.base);
    if (!base) throw new Error('multi-ablation manifest missing base receipt');
    const singles = (Array.isArray(manifest.singles) ? manifest.singles : []).map((s) => ({
      id: s.id,
      receipt: loadManifestReceipt(manifestDir, s.receipt),
      abbaCpu: s.abbaCpu ? loadManifestReceipt(manifestDir, s.abbaCpu) : null,
      revisionVsRevisionWinRate: loadManifestReceipt(manifestDir, s.revisionVsRevisionWinRate),
    }));
    const composite = manifest.composite
      ? {
        id: manifest.composite.id,
        receipt: loadManifestReceipt(manifestDir, manifest.composite.receipt),
        abbaCpu: manifest.composite.abbaCpu ? loadManifestReceipt(manifestDir, manifest.composite.abbaCpu) : null,
        revisionVsRevisionWinRate: loadManifestReceipt(manifestDir, manifest.composite.revisionVsRevisionWinRate),
      }
      : null;
    const report = runMultiAblation({
      base,
      singles,
      composite,
      seed: parsed.seed,
      iterations: parsed.iterations,
      targetWeaponIds: manifest.targetWeaponIds ?? null,
    });
    if (opts.outJson) writeOut(opts.outJson, JSON.stringify(report, null, 2) + '\n');
    if (opts.outMd) writeOut(opts.outMd, renderMarkdownReport(report));
    return;
  }

  throw new Error(`Unknown --mode: ${parsed.mode}`);
}

const isEntry = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isEntry) {
  await main();
}


export function runMultiAblation({
  base,
  singles = [],
  composite = null,
  seed = 20261209,
  iterations = 1000,
  targetWeaponIds = null,
} = {}) {
  const singleReports = singles.map((item) => {
    const cmp = runCompare(base, item.receipt, { seed, iterations, targetWeaponIds, abbaCpu: item.abbaCpu ?? null, revisionVsRevisionWinRate: item.revisionVsRevisionWinRate ?? null });
    const b = cmp.bootstrap ?? {};
    const meanVal = Number.isFinite(b.meanDeltaTurf) ? b.meanDeltaTurf : null;
    const ciLow = Number.isFinite(b.ci95Low) ? b.ci95Low : null;
    const ciHigh = Number.isFinite(b.ci95High) ? b.ci95High : null;
    const validPairing = (b.nPairs ?? 0) > 0 && (b.missingPairCount ?? 0) === 0;
    const isUnderpowered = String(cmp.inconclusiveReason || '').startsWith('insufficient_pairs');
    let adoptDecision = 'inconclusive';
    if (!validPairing) {
      adoptDecision = 'invalid_pairing';
    } else if (
      cmp.diagnosticVerdict === 'regressed'
      || cmp.admission.failedGates.includes('significantWeaponRegression')
      || cmp.admission.failedGates.includes('independentAbbaCpu')
    ) {
      adoptDecision = 'reject_regression';
    } else if (cmp.diagnosticVerdict === 'denominator_contaminated' || (cmp.denominatorAudit?.gateDenominatorShifted ?? cmp.denominatorAudit?.denominatorShifted)) {
      adoptDecision = 'reject_denominator_shift';
    } else if (
      cmp.diagnosticVerdict === 'mixed_with_regressions'
      || cmp.admission.failedGates.some((g) => g !== 'teamOwnedCellsClusterCi95')
    ) {
      adoptDecision = 'reject_mixed_regression';
    } else if (
      cmp.verdict === 'improved'
      && cmp.admission.passed === true
      && ciLow !== null
      && ciLow > 0
    ) {
      adoptDecision = 'adopt_candidate';
    } else if (!isUnderpowered && meanVal !== null && meanVal <= 0) {
      adoptDecision = 'reject_no_gain';
    }
    return {
      id: item.id,
      sha: item.receipt?.sha ?? item.receipt?.meta?.gitSha ?? null,
      diagnosticVerdict: cmp.diagnosticVerdict,
      verdict: cmp.verdict,
      admissionPassed: cmp.admission.passed,
      adoptDecision,
      deltaTurf: meanVal,
      ci95Low: ciLow,
      ci95High: ciHigh,
      byMode: cmp.byMode,
      failedGates: cmp.admission.failedGates,
      unmeasuredGates: cmp.admission.unmeasuredGates,
      deferredGates: cmp.admission.deferredGates,
      report: cmp,
    };
  });

  let compositeSummary = null;
  let interaction = null;
  if (composite) {
    const compCmp = runCompare(base, composite.receipt, { seed, iterations, targetWeaponIds, abbaCpu: composite.abbaCpu ?? null, revisionVsRevisionWinRate: composite.revisionVsRevisionWinRate ?? null });
    const cb = compCmp.bootstrap ?? {};
    const interactionAvailable = (cb.nPairs ?? 0) > 0
      && (cb.missingPairCount ?? 0) === 0
      && singleReports.length > 0
      && singleReports.every((x) => (x.report.bootstrap?.nPairs ?? 0) > 0 && (x.report.bootstrap?.missingPairCount ?? 0) === 0);
    const deltaAll = interactionAvailable && Number.isFinite(cb.meanDeltaTurf) ? round4(cb.meanDeltaTurf) : null;
    const sumSingles = interactionAvailable && singleReports.every((x) => Number.isFinite(x.deltaTurf))
      ? round4(singleReports.reduce((acc, x) => acc + x.deltaTurf, 0))
      : null;

    const baseNorm = normalizeReceipt(base);
    const baseCohort = baseNorm.meta?.cohort ?? null;
    const effectiveTargetWeaponIds = baseCohort === 'weak17'
      ? WEAK_17_2088_IDS
      : (targetWeaponIds ?? null);
    const singleNorms = singles.map((s) => normalizeReceipt(s.receipt));
    const compNorm = normalizeReceipt(composite.receipt);
    const interBoot = interactionAvailable
      ? bootstrapMultiArmInteraction(
        baseNorm.matches,
        singleNorms.map((s) => s.matches),
        compNorm.matches,
        { iterations, seed, targetWeaponIds: effectiveTargetWeaponIds },
      )
      : {
        commonPairedBlockCount: 0,
        resamplingStrataMode: 'unestimable',
        interactionDeltaTurf: null,
        ci95Low: null,
        ci95High: null,
        significantPositive: false,
        significantNegative: false,
      };
    const interactionDeltaTurf = interactionAvailable && Number.isFinite(interBoot.interactionDeltaTurf)
      ? round4(interBoot.interactionDeltaTurf)
      : (interactionAvailable && deltaAll !== null && sumSingles !== null ? round4(deltaAll - sumSingles) : null);
    const negativePointEstimate = interactionDeltaTurf !== null && interactionDeltaTurf < 0;
    const significantNegativeInterference = Boolean(interBoot.significantNegative);

    compositeSummary = {
      id: composite.id,
      sha: composite.receipt?.sha ?? composite.receipt?.meta?.gitSha ?? null,
      diagnosticVerdict: compCmp.diagnosticVerdict,
      verdict: compCmp.verdict,
      admissionPassed: compCmp.admission.passed,
      deltaTurf: Number.isFinite(cb.meanDeltaTurf) ? round4(cb.meanDeltaTurf) : null,
      ci95Low: Number.isFinite(cb.ci95Low) ? cb.ci95Low : null,
      ci95High: Number.isFinite(cb.ci95High) ? cb.ci95High : null,
      byMode: compCmp.byMode,
      failedGates: compCmp.admission.failedGates,
      unmeasuredGates: compCmp.admission.unmeasuredGates,
      deferredGates: compCmp.admission.deferredGates,
      report: compCmp,
    };
    interaction = {
      interactionAvailable: interactionAvailable && interBoot.commonPairedBlockCount > 0,
      reason: interactionAvailable && interBoot.commonPairedBlockCount > 0 ? null : 'unmatched_or_inconsistent_pairs',
      commonPairedBlockCount: interBoot.commonPairedBlockCount,
      resamplingStrataMode: interBoot.resamplingStrataMode,
      sumOfSingleDeltas: sumSingles,
      compositeDelta: deltaAll,
      interactionDeltaTurf,
      ci95Low: round4(interBoot.ci95Low),
      ci95High: round4(interBoot.ci95High),
      negativePointEstimate,
      significantNegativeInterference,
      // Only statistically significant negative interference (95% CI upper bound < 0) triggers rejection;
      // a negative point estimate alone is diagnostic only.
      negativeInterference: significantNegativeInterference,
    };
  }

  return {
    mode: 'multi-ablation',
    baseLabel: base?.label ?? 'base',
    baseSha: base?.sha ?? base?.meta?.gitSha ?? null,
    targetRankedPairsPerMode: TARGET_RANKED_PAIRS_PER_MODE,
    singles: singleReports,
    composite: compositeSummary,
    interaction,
  };
}
