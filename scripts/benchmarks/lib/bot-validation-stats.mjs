// Statistical aggregation, stage-stratified cluster paired bootstrap,
// and ablation interaction analysis for 4v4 INKWAVE bot validation.
// Pure ESM (Node 18+), zero external dependencies, 100% deterministic.

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function mean(arr) {
  if (!arr || arr.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < arr.length; i++) sum += arr[i];
  return sum / arr.length;
}

function observedMean(values) {
  const valid = values.filter(Number.isFinite);
  return valid.length ? mean(valid) : null;
}

function quantile(sortedAsc, p) {
  if (!sortedAsc || sortedAsc.length === 0) return 0;
  if (sortedAsc.length === 1) return sortedAsc[0];
  const idx = (sortedAsc.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sortedAsc[lo];
  const frac = idx - lo;
  return sortedAsc[lo] * (1 - frac) + sortedAsc[hi] * frac;
}

function median(arr) {
  if (!arr || arr.length === 0) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return quantile(s, 0.5);
}

function stdSample(arr) {
  if (!arr || arr.length <= 1) return 0;
  const m = mean(arr);
  let ss = 0;
  for (let i = 0; i < arr.length; i++) {
    const d = arr[i] - m;
    ss += d * d;
  }
  return Math.sqrt(ss / (arr.length - 1));
}

// Two-sided alpha=0.05, 80% power t-factor: t_{0.975, df} + t_{0.80, df}.
// Exact small-df lookup for df=1..10, Cornish-Fisher / normal approximation for df>10.
const SMALL_DF_TFACTOR = {
  1: 14.082,
  2: 5.365,
  3: 4.160,
  4: 3.718,
  5: 3.491,
  6: 3.353,
  7: 3.260,
  8: 3.194,
  9: 3.145,
  10: 3.106,
};

function tFactor80Power(df) {
  if (df <= 0) return Infinity;
  if (SMALL_DF_TFACTOR[df]) return SMALL_DF_TFACTOR[df];
  // 2.8016 is z_0.975 + z_0.80; finite-df adjustment ~(1 + 1.07 / df) matches t-tables within 0.01
  return 2.8016 * (1 + 1.07 / df);
}

function round4(n) {
  return Number.isFinite(n) ? Math.round(n * 10000) / 10000 : n;
}

function safeFiniteTurf(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function resolveActorMatchResult(match, team) {
  const cells = Array.isArray(match.teamOwnedCells) ? match.teamOwnedCells : [0, 0];
  const ownCells = Number(cells[team] ?? 0);
  const oppCells = Number(cells[1 - team] ?? 0);
  const cellDiff = ownCells - oppCells;

  let winScore = null;
  if (match.mode === 'turf' || !match.mode) {
    winScore = ownCells > oppCells ? 1 : ownCells < oppCells ? 0 : 0.5;
  } else {
    // A ranked receipt is often a truncated 90s observation of a 300s match.
    // Its actual engine result, never the turf-area leader, owns the win.
    const winner = match.ranked && Object.hasOwn(match.ranked,'winner')
      ? match.ranked.winner : null;
    if (winner === 0 || winner === 1) winScore = Number(winner === team);
  }
  return { winScore, cellDiff };
}

function resolveFixedShooterValue(fixedShooterByStage, stage) {
  if (!fixedShooterByStage || !stage) return null;
  const entry = fixedShooterByStage[stage];
  if (typeof entry === 'number' && Number.isFinite(entry) && entry > 0) return entry;
  if (entry && typeof entry === 'object' && Number.isFinite(entry.mean) && entry.mean > 0) return entry.mean;
  return null;
}

function matchSnapshot45Actors(match) {
  const snap = match.snapshot45;
  if (!snap || !Array.isArray(snap.actors)) return null;
  const actors = match.actors || [];
  if (snap.actors.length === actors.length) {
    const aligned = actors.every((a, i) => snap.actors[i] && snap.actors[i].team === a.team && snap.actors[i].weaponId === a.weaponId);
    if (aligned) return snap.actors;
  }
  // Fallback: match by (team, weaponId) occurrence order
  const buckets = new Map();
  for (const sa of snap.actors) {
    const key = `${sa.team}:${sa.weaponId}`;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(sa);
  }
  const cursors = new Map();
  return actors.map((a) => {
    const key = `${a.team}:${a.weaponId}`;
    const idx = cursors.get(key) || 0;
    cursors.set(key, idx + 1);
    const list = buckets.get(key);
    return list && idx < list.length ? list[idx] : null;
  });
}

function computeWeaponAggregate(weaponId, records, shooterAnchorByStage, fixedShooterByStage) {
  const appearances = records.length;
  const blockIds = new Set(records.map((r) => r.blockId));
  const blockCount = blockIds.size;

  if (appearances === 0) {
    return {
      weaponId,
      appearances: 0,
      blockCount: 0,
      turfMean: 0,
      turfMedian: 0,
      turfStd: 0,
      turfTotal: 0,
      fixedShooterRatio: null,
      denominatorType: fixedShooterByStage ? 'fixed-stage-shooter' : 'run-stage-shooter',
      dynamicSameMatchShooterRatio: null,
      sameMatchShooterTurfMean: null,
      killsTotal: 0,
      deathsTotal: 0,
      killsPerMatch: 0,
      deathsPerMatch: 0,
      kdSumRatio: 0,
      kdGeoMean: null,
      kdMedian: 0,
      kdArithmeticMean: 0,
      winRate: null,
      meanCellDiff: 0,
      aliveRate: null,
      effectiveUptimeRate: null,
      turf45Mean: null,
      turf45to90DeltaMean: null,
      byStage: {},
    };
  }

  const turfs = records.map((r) => r.turf);
  const turfTotal = turfs.reduce((s, v) => s + v, 0);
  const turfMean = turfTotal / appearances;
  const turfMedian = median(turfs);
  const turfStd = stdSample(turfs);

  const denominatorType = fixedShooterByStage ? 'fixed-stage-shooter' : 'run-stage-shooter';
  const fixedRatios = [];
  for (const r of records) {
    const denom = fixedShooterByStage
      ? resolveFixedShooterValue(fixedShooterByStage, r.stage)
      : shooterAnchorByStage[r.stage]?.mean ?? null;
    if (denom != null && denom > 0) fixedRatios.push(r.turf / denom);
  }
  const fixedShooterRatio = fixedRatios.length > 0 ? mean(fixedRatios) : null;

  const dynRatios = [];
  const dynDenoms = [];
  for (const r of records) {
    if (r.sameMatchShooterMean != null && r.sameMatchShooterMean > 0) {
      dynRatios.push(r.turf / r.sameMatchShooterMean);
      dynDenoms.push(r.sameMatchShooterMean);
    }
  }
  const dynamicSameMatchShooterRatio = dynRatios.length > 0 ? mean(dynRatios) : null;
  const sameMatchShooterTurfMean = dynDenoms.length > 0 ? mean(dynDenoms) : null;

  const killsTotal = records.reduce((s, r) => s + r.splats, 0);
  const deathsTotal = records.reduce((s, r) => s + r.deaths, 0);
  const killsPerMatch = killsTotal / appearances;
  const deathsPerMatch = deathsTotal / appearances;
  const kdSumRatio = killsTotal / Math.max(1, deathsTotal);

  const logKds = records.map((r) => Math.log((r.splats + 0.5) / (r.deaths + 0.5)));
  const kdGeoMean = Math.exp(mean(logKds));

  const perMatchKds = records.map((r) => r.splats / Math.max(1, r.deaths));
  const kdMedian = median(perMatchKds);
  const kdArithmeticMean = mean(perMatchKds);

  const winRate = observedMean(records.map((r) => r.winScore));
  const meanCellDiff = mean(records.map((r) => r.cellDiff));

  let aliveSum = 0;
  let totalTickSum = 0;
  let hasAlive = false;
  let effSum = 0;
  let effTotalTickSum = 0;
  let hasEff = false;
  for (const r of records) {
    if (Number.isFinite(r.aliveTicks) && Number.isFinite(r.totalTicks) && r.totalTicks > 0) {
      aliveSum += r.aliveTicks;
      totalTickSum += r.totalTicks;
      hasAlive = true;
      if (Number.isFinite(r.effectiveUptimeTicks)) {
        effSum += r.effectiveUptimeTicks;
        effTotalTickSum += r.totalTicks;
        hasEff = true;
      }
    }
  }
  const aliveRate = hasAlive && totalTickSum > 0 ? aliveSum / totalTickSum : null;
  const effectiveUptimeRate = hasEff && effTotalTickSum > 0 ? effSum / effTotalTickSum : null;

  const turf45Vals = records.filter((r) => Number.isFinite(r.turf45)).map((r) => r.turf45);
  const turf45Deltas = records.filter((r) => Number.isFinite(r.turf45)).map((r) => r.turf - r.turf45);
  const turf45Mean = turf45Vals.length > 0 ? mean(turf45Vals) : null;
  const turf45to90DeltaMean = turf45Deltas.length > 0 ? mean(turf45Deltas) : null;

  const byStage = {};
  const stageGroups = new Map();
  for (const r of records) {
    if (!stageGroups.has(r.stage)) stageGroups.set(r.stage, []);
    stageGroups.get(r.stage).push(r);
  }
  for (const [stage, sRecs] of [...stageGroups.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const sTurfs = sRecs.map((x) => x.turf);
    const sKills = sRecs.reduce((s, x) => s + x.splats, 0);
    const sDeaths = sRecs.reduce((s, x) => s + x.deaths, 0);
    byStage[stage] = {
      count: sRecs.length,
      turfMean: mean(sTurfs),
      turfStd: stdSample(sTurfs),
      turfMin: Math.min(...sTurfs),
      turfMax: Math.max(...sTurfs),
      winRate: observedMean(sRecs.map((x) => x.winScore)),
      killsPerMatch: sKills / sRecs.length,
      deathsPerMatch: sDeaths / sRecs.length,
      kdSumRatio: sKills / Math.max(1, sDeaths),
    };
  }

  return {
    weaponId,
    appearances,
    blockCount,
    turfMean,
    turfMedian,
    turfStd,
    turfTotal,
    fixedShooterRatio,
    denominatorType,
    dynamicSameMatchShooterRatio,
    sameMatchShooterTurfMean,
    killsTotal,
    deathsTotal,
    killsPerMatch,
    deathsPerMatch,
    kdSumRatio,
    kdGeoMean,
    kdMedian,
    kdArithmeticMean,
    winRate,
    meanCellDiff,
    aliveRate,
    effectiveUptimeRate,
    turf45Mean,
    turf45to90DeltaMean,
    byStage,
  };
}

export function aggregateRunMetrics(matches, { fixedShooterByStage = null, targetWeaponIds = null } = {}) {
  const list = Array.isArray(matches) ? matches : [];
  const targetSet = targetWeaponIds ? new Set(targetWeaponIds) : null;

  const shooterByStageMap = new Map();
  const shooterAllTurfs = [];
  const weaponRecordsMap = new Map();
  const tickMeans = [];
  const tickMedians = [];
  const tickP95s = [];

  for (const match of list) {
    if (Number.isFinite(match.tickMsMean)) tickMeans.push(match.tickMsMean);
    if (Number.isFinite(match.tickMsMedian)) tickMedians.push(match.tickMsMedian);
    if (Number.isFinite(match.tickMsP95)) tickP95s.push(match.tickMsP95);

    const actors = Array.isArray(match.actors) ? match.actors : [];
    const snapActors = matchSnapshot45Actors(match);
    const shooterTurfsInMatch = [];

    for (const a of actors) {
      if (a.weaponId === 'shooter') {
        const t = safeFiniteTurf(a.engineStatsTurf);
        shooterTurfsInMatch.push(t);
        shooterAllTurfs.push(t);
        if (!shooterByStageMap.has(match.stage)) shooterByStageMap.set(match.stage, []);
        shooterByStageMap.get(match.stage).push(t);
      }
    }
    const sameMatchShooterMean = shooterTurfsInMatch.length > 0 ? mean(shooterTurfsInMatch) : null;

    for (let i = 0; i < actors.length; i++) {
      const a = actors[i];
      if (targetSet && !targetSet.has(a.weaponId)) continue;
      const { winScore, cellDiff } = resolveActorMatchResult(match, a.team);
      const snapA = snapActors ? snapActors[i] : null;
      const rec = {
        matchId: match.id,
        blockId: match.blockId ?? match.id,
        stage: match.stage,
        mode: match.mode,
        team: a.team,
        turf: safeFiniteTurf(a.engineStatsTurf),
        splats: Number(a.splats ?? 0),
        deaths: Number(a.deaths ?? 0),
        specials: Number(a.specials ?? 0),
        aliveTicks: a.aliveTicks,
        totalTicks: a.totalTicks,
        effectiveUptimeTicks: a.effectiveUptimeTicks,
        turf45: snapA && Number.isFinite(snapA.engineStatsTurf) ? Number(snapA.engineStatsTurf) : null,
        winScore,
        cellDiff,
        sameMatchShooterMean,
      };
      if (!weaponRecordsMap.has(a.weaponId)) weaponRecordsMap.set(a.weaponId, []);
      weaponRecordsMap.get(a.weaponId).push(rec);
    }
  }

  const shooterAnchorByStage = {};
  for (const [stage, vals] of [...shooterByStageMap.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    shooterAnchorByStage[stage] = {
      count: vals.length,
      mean: mean(vals),
      median: median(vals),
      std: stdSample(vals),
    };
  }
  const shooterAnchorTurfMean = shooterAllTurfs.length > 0 ? mean(shooterAllTurfs) : null;

  const weaponIds = targetSet
    ? [...targetSet].sort()
    : [...weaponRecordsMap.keys()].sort();

  const byWeapon = {};
  const weapons = [];
  for (const wid of weaponIds) {
    const recs = weaponRecordsMap.get(wid) || [];
    const agg = computeWeaponAggregate(wid, recs, shooterAnchorByStage, fixedShooterByStage);
    byWeapon[wid] = agg;
    weapons.push(agg);
  }

  const activeWeapons = weapons.filter((w) => w.appearances > 0);
  const weaponTurfMeans = activeWeapons.map((w) => w.turfMean).sort((a, b) => a - b);

  const cohortAllRecs = weaponIds.flatMap((wid) => weaponRecordsMap.get(wid) || []);
  const totalKills = activeWeapons.reduce((s, w) => s + w.killsTotal, 0);
  const totalDeaths = activeWeapons.reduce((s, w) => s + w.deathsTotal, 0);

  let cohortAliveSum = 0;
  let cohortTickSum = 0;
  let cohortHasAlive = false;
  let cohortMissingAlive = false;
  for (const r of cohortAllRecs) {
    if (Number.isFinite(r.aliveTicks) && Number.isFinite(r.totalTicks) && r.totalTicks > 0) {
      cohortAliveSum += r.aliveTicks;
      cohortTickSum += r.totalTicks;
      cohortHasAlive = true;
    } else {
      cohortMissingAlive = true;
    }
  }

  const worstWeapons = [...activeWeapons]
    .sort((a, b) => a.turfMean - b.turfMean)
    .slice(0, 5)
    .map((w) => ({
      weaponId: w.weaponId,
      turfMean: w.turfMean,
      kdSumRatio: w.kdSumRatio,
      winRate: w.winRate,
      appearances: w.appearances,
    }));

  const summary = {
    weaponCount: activeWeapons.length,
    matchCount: list.length,
    macroTurfMean: mean(weaponTurfMeans),
    macroTurfMedian: quantile(weaponTurfMeans, 0.5),
    p10Turf: quantile(weaponTurfMeans, 0.1),
    p25Turf: quantile(weaponTurfMeans, 0.25),
    worstWeapons,
    shooterAnchorTurfMean,
    shooterAnchorByStage,
    kdSumRatio: totalKills / Math.max(1, totalDeaths),
    kdGeoMean: cohortAllRecs.length > 0
      ? Math.exp(mean(cohortAllRecs.map((r) => Math.log((r.splats + 0.5) / (r.deaths + 0.5)))))
      : null,
    killsTotal: totalKills,
    deathsTotal: totalDeaths,
    // Both teams run the same AI revision; pooled wins cannot identify a revision effect.
    winRate: null,
    withinRunTeamWinRate: observedMean(cohortAllRecs.map(r => r.winScore)),
    unresolvedRankedMatches: list.filter(m => m.mode && m.mode !== 'turf' && ![0,1].includes(m.ranked?.winner)).length,
    aliveRate: cohortHasAlive && !cohortMissingAlive && cohortTickSum > 0 ? cohortAliveSum / cohortTickSum : null,
    cpuTickMsMean: tickMeans.length > 0 ? mean(tickMeans) : null,
    cpuTickMsMedian: tickMedians.length > 0 ? median(tickMedians) : null,
    cpuTickMsP95: tickP95s.length > 0 ? quantile([...tickP95s].sort((a, b) => a - b), 0.95) : null,
  };

  const byMode = {};
  for (const m of list) {
    const mode = String(m.mode || 'turf');
    if (!byMode[mode]) {
      byMode[mode] = {
        mode,
        matches: 0,
        resolvedMatches: 0,
        unresolvedMatches: 0,
        knockoutCount: 0,
        teamOwnedCellsSum: 0,
        countsSum: 0,
        penaltiesSum: 0,
        rankedMatches: 0,
      };
    }
    const bm = byMode[mode];
    bm.matches++;
    const cells = Array.isArray(m.teamOwnedCells) ? (Number(m.teamOwnedCells[0] || 0) + Number(m.teamOwnedCells[1] || 0)) : 0;
    bm.teamOwnedCellsSum += cells;
    if (m.ranked) {
      bm.rankedMatches++;
      const r = m.ranked;
      if (r.winner === 0 || r.winner === 1) {
        bm.resolvedMatches++;
        if (Number(r.counts?.[0]) === 0 || Number(r.counts?.[1]) === 0) bm.knockoutCount++;
      } else {
        bm.unresolvedMatches++;
      }
      bm.countsSum += Number(r.counts?.[0] ?? 100) + Number(r.counts?.[1] ?? 100);
      bm.penaltiesSum += Number(r.penalties?.[0] ?? 0) + Number(r.penalties?.[1] ?? 0);
    } else if (mode !== 'turf') {
      bm.unresolvedMatches++;
    } else {
      bm.resolvedMatches++;
    }
  }
  for (const bm of Object.values(byMode)) {
    bm.meanTotalTeamOwnedCells = bm.matches > 0 ? round4(bm.teamOwnedCellsSum / bm.matches) : 0;
    bm.meanCombinedCount = bm.rankedMatches > 0 ? round4(bm.countsSum / bm.rankedMatches) : null;
    bm.meanCombinedPenalties = bm.rankedMatches > 0 ? round4(bm.penaltiesSum / bm.rankedMatches) : null;
    delete bm.teamOwnedCellsSum;
    delete bm.countsSum;
    delete bm.penaltiesSum;
  }

  return { weapons, byWeapon, byMode, summary };
}

function summarizeBlockSide(matchesInBlock, targetSet) {
  const byWeapon = new Map();
  let shooterTurfSum = 0;
  let shooterCount = 0;

  for (const m of matchesInBlock) {
    for (const a of m.actors || []) {
      const turf = safeFiniteTurf(a.engineStatsTurf);
      if (a.weaponId === 'shooter') {
        shooterTurfSum += turf;
        shooterCount += 1;
      }
      if (targetSet && !targetSet.has(a.weaponId)) continue;
      if (!byWeapon.has(a.weaponId)) {
        byWeapon.set(a.weaponId, { turfSum: 0, count: 0, kills: 0, deaths: 0, winSum: 0, winCount: 0 });
      }
      const entry = byWeapon.get(a.weaponId);
      const { winScore } = resolveActorMatchResult(m, a.team);
      entry.turfSum += turf;
      entry.count += 1;
      entry.kills += Number(a.splats ?? 0);
      entry.deaths += Number(a.deaths ?? 0);
      if (Number.isFinite(winScore)) { entry.winSum += winScore; entry.winCount++; }
    }
  }
  let teamOwnedCellsSum = 0;
  let teamOwnedCellsCount = 0;
  let rankedProgressSum = 0;
  let rankedProgressCount = 0;
  for (const m of matchesInBlock) {
    if (Array.isArray(m.teamOwnedCells) && m.teamOwnedCells.length >= 2) {
      teamOwnedCellsSum += Number(m.teamOwnedCells[0] || 0) + Number(m.teamOwnedCells[1] || 0);
      teamOwnedCellsCount++;
    }
    if (m.ranked && Array.isArray(m.ranked.counts) && m.ranked.counts.length >= 2) {
      rankedProgressSum += (100 - Number(m.ranked.counts[0] ?? 100)) + (100 - Number(m.ranked.counts[1] ?? 100));
      rankedProgressCount++;
    }
  }
  return { byWeapon, shooterTurfSum, shooterCount, teamOwnedCellsSum, teamOwnedCellsCount, rankedProgressSum, rankedProgressCount };
}

const MIN_BOOTSTRAP_SAMPLES_FOR_CI = 40;

function summarizeBootstrapDist(samples, observedMean) {
  if (!samples || samples.length < MIN_BOOTSTRAP_SAMPLES_FOR_CI) {
    return {
      mean: observedMean,
      ciLow: null,
      ciHigh: null,
      significantPositive: false,
      significantNegative: false,
    };
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const ciLow = quantile(sorted, 0.025);
  const ciHigh = quantile(sorted, 0.975);
  return {
    mean: observedMean,
    ciLow,
    ciHigh,
    significantPositive: ciLow > 0,
    significantNegative: ciHigh < 0,
  };
}

export function clusterPairedBootstrap(
  baseMatches,
  candMatches,
  { iterations = 2000, seed = 20261208, targetWeaponIds = null, denomShiftThresholdPct = 2.0, targetPairsPerMode = 32 } = {},
) {
  const baseList = Array.isArray(baseMatches) ? baseMatches : [];
  const candList = Array.isArray(candMatches) ? candMatches : [];
  const targetSet = targetWeaponIds ? new Set(targetWeaponIds) : null;

  const groupByBlock = (matches) => {
    const map = new Map();
    for (const m of matches) {
      const bid = String(m.blockId ?? m.id);
      if (!map.has(bid)) map.set(bid, []);
      map.get(bid).push(m);
    }
    return map;
  };

  const baseBlocksMap = groupByBlock(baseList);
  const candBlocksMap = groupByBlock(candList);
  const allBlockIds = [...new Set([...baseBlocksMap.keys(), ...candBlocksMap.keys()])].sort();

  const normalizeFlip = (v) => (v === 0 || v === false ? 0 : (v === 1 || v === true ? 1 : null));
  const rosterSig = (m) => JSON.stringify((m.actors ?? m.bots ?? [])
    .map((a) => [a.team, a.slot, a.weaponId]).sort((a, b) => a[0] - b[0] || a[1] - b[1]));
  const teamWeaponsSig = (m, team) => JSON.stringify((m.actors ?? m.bots ?? [])
    .filter((a) => a.team === team)
    .sort((a, b) => a.slot - b.slot)
    .map((a) => a.weaponId));

  const pairingWarnings = [];
  const pairedBlocks = [];
  let missingPairCount = 0;
  let diagnosticOnlyBlockCount = 0;

  for (const bid of allBlockIds) {
    const bArr = baseBlocksMap.get(bid);
    const cArr = candBlocksMap.get(bid);
    if (!bArr || !cArr) {
      missingPairCount++;
      pairingWarnings.push(`Missing ${!bArr ? 'base' : 'cand'} matches for blockId=${bid}`);
      continue;
    }
    const bFlips = new Map();
    const cFlips = new Map();
    let invalidFlip = false;
    for (const m of bArr) {
      const nf = normalizeFlip(m.flip);
      if (nf === null || bFlips.has(nf)) { invalidFlip = true; break; }
      bFlips.set(nf, m);
    }
    for (const m of cArr) {
      const nf = normalizeFlip(m.flip);
      if (nf === null || cFlips.has(nf)) { invalidFlip = true; break; }
      cFlips.set(nf, m);
    }
    if (invalidFlip || bArr.length !== cArr.length || [...bFlips.keys()].some((f) => !cFlips.has(f))) {
      missingPairCount++;
      pairingWarnings.push(`Asymmetric or invalid flip set in blockId=${bid} (base=${bArr.length}, cand=${cArr.length})`);
      continue;
    }
    const stages = new Set([...bArr.map((m) => m.stage), ...cArr.map((m) => m.stage)]);
    const crossMismatch = [...bFlips.entries()].some(([nf, b]) => {
      const c = cFlips.get(nf);
      return !c || b.seed !== c.seed || b.mode !== c.mode
        || b.durationSec !== c.durationSec || rosterSig(b) !== rosterSig(c);
    });
    if (stages.size > 1 || crossMismatch) {
      missingPairCount++;
      pairingWarnings.push(`Stage/seed/mode/duration/roster mismatch in blockId=${bid}`);
      continue;
    }

    // Single-match unflipped blocks (e.g., legacy single-game catalog receipts) are kept for
    // diagnostics only and MUST NOT count as side-swapped paired blocks.
    if (bArr.length === 1) {
      diagnosticOnlyBlockCount++;
      pairingWarnings.push(`Unflipped single-match blockId=${bid} treated as diagnostic-only (excluded from formal pairs)`);
      continue;
    }

    // Formal paired blocks require BOTH flip=0 and flip=1 with identical stage/seed/mode/duration
    // and mirrored team0/team1 weapon rosters.
    const bf0 = bFlips.get(0);
    const bf1 = bFlips.get(1);
    if (!bf0 || !bf1) {
      missingPairCount++;
      pairingWarnings.push(`Incomplete side-swap flips in blockId=${bid} (requires flip=0 and flip=1)`);
      continue;
    }
    const internalMismatch = bf0.seed !== bf1.seed
      || bf0.mode !== bf1.mode
      || bf0.stage !== bf1.stage
      || bf0.durationSec !== bf1.durationSec
      || teamWeaponsSig(bf0, 0) !== teamWeaponsSig(bf1, 1)
      || teamWeaponsSig(bf0, 1) !== teamWeaponsSig(bf1, 0);
    if (internalMismatch) {
      missingPairCount++;
      pairingWarnings.push(`Side-swap condition or roster mirroring mismatch within blockId=${bid}`);
      continue;
    }

    const stage = bf0.stage;
    const mode = String(bf0.mode || 'turf');
    const bSummary = summarizeBlockSide(bArr, targetSet);
    const cSummary = summarizeBlockSide(cArr, targetSet);
    // A ranked win is only comparable when BOTH revisions completed
    // the corresponding match. Keep unfinished games for other metrics.
    const commonWins = [...bFlips.entries()].filter(([nf, b]) => {
      const c = cFlips.get(nf);
      return Number.isFinite(resolveActorMatchResult(b, 0).winScore) &&
        Number.isFinite(resolveActorMatchResult(c, 0).winScore);
    });
    const bWins = summarizeBlockSide(commonWins.map(([, b]) => b), targetSet);
    const cWins = summarizeBlockSide(commonWins.map(([nf]) => cFlips.get(nf)), targetSet);
    for (const [summary, wins] of [[bSummary, bWins], [cSummary, cWins]]) {
      for (const [wid, entry] of summary.byWeapon) {
        entry.winSum = wins.byWeapon.get(wid)?.winSum ?? 0;
        entry.winCount = wins.byWeapon.get(wid)?.winCount ?? 0;
      }
    }
    pairedBlocks.push({ blockId: bid, mode, stage, stratum: `${mode}:${stage}`, base: bSummary, cand: cSummary });
  }

  // Group paired blocks by (mode, stage) for stratified cluster bootstrap.
  // If any (mode, stage) stratum has < 2 blocks (e.g. 5 pairs across 5 stages),
  // fall back to mode-level strata (or pooled) to avoid zero-variance CI collapse.
  const blocksByModeStage = new Map();
  const blocksByMode = new Map();
  for (const blk of pairedBlocks) {
    if (!blocksByModeStage.has(blk.stratum)) blocksByModeStage.set(blk.stratum, []);
    blocksByModeStage.get(blk.stratum).push(blk);
    if (!blocksByMode.has(blk.mode)) blocksByMode.set(blk.mode, []);
    blocksByMode.get(blk.mode).push(blk);
  }
  let resamplingStrataMode = 'mode_stage';
  let stageEntries = [...blocksByModeStage.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  if (stageEntries.some(([, arr]) => arr.length < 2)) {
    const modeEntries = [...blocksByMode.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    if (modeEntries.every(([, arr]) => arr.length >= 2)) {
      resamplingStrataMode = 'mode';
      stageEntries = modeEntries;
    } else {
      resamplingStrataMode = 'pooled';
      stageEntries = pairedBlocks.length > 0 ? [['pooled', pairedBlocks]] : [];
    }
  }

  const observedWeaponSet = new Set(targetSet || []);
  if (!targetSet) {
    for (const blk of pairedBlocks) {
      for (const wid of blk.base.byWeapon.keys()) observedWeaponSet.add(wid);
      for (const wid of blk.cand.byWeapon.keys()) observedWeaponSet.add(wid);
    }
  }
  const weaponIds = [...observedWeaponSet].sort();

  const evalBlocks = (blocks) => {
    const wAcc = new Map();
    for (const wid of weaponIds) {
      wAcc.set(wid, {
        bTurf: 0, cTurf: 0, bN: 0, cN: 0,
        bK: 0, bD: 0, cK: 0, cD: 0,
        bW: 0, cW: 0, bWN: 0, cWN: 0,
      });
    }
    let bShTurf = 0, bShN = 0, cShTurf = 0, cShN = 0;

    for (const blk of blocks) {
      bShTurf += blk.base.shooterTurfSum;
      bShN += blk.base.shooterCount;
      cShTurf += blk.cand.shooterTurfSum;
      cShN += blk.cand.shooterCount;

      for (const [wid, st] of blk.base.byWeapon.entries()) {
        const a = wAcc.get(wid);
        if (!a) continue;
        a.bTurf += st.turfSum;
        a.bN += st.count;
        a.bK += st.kills;
        a.bD += st.deaths;
        a.bW += st.winSum; a.bWN += st.winCount;
      }
      for (const [wid, st] of blk.cand.byWeapon.entries()) {
        const a = wAcc.get(wid);
        if (!a) continue;
        a.cTurf += st.turfSum;
        a.cN += st.count;
        a.cK += st.kills;
        a.cD += st.deaths;
        a.cW += st.winSum; a.cWN += st.winCount;
      }
    }

    const perWeapon = {};
    const macroTurfDeltas = [];
    const macroTurfPcts = [];
    const macroKdDeltas = [];
    const macroWinDeltas = [];

    for (const wid of weaponIds) {
      const a = wAcc.get(wid);
      const present = a.bN > 0 && a.cN > 0;
      const bMean = a.bN > 0 ? a.bTurf / a.bN : 0;
      const cMean = a.cN > 0 ? a.cTurf / a.cN : 0;
      const deltaTurf = present ? (cMean - bMean) : null;
      const deltaTurfPct = present ? (bMean > 0 ? (deltaTurf / bMean) * 100 : 0) : null;
      const bKd = a.bK / Math.max(1, a.bD);
      const cKd = a.cK / Math.max(1, a.cD);
      const deltaKdSumRatio = present ? (cKd - bKd) : null;
      const deltaWinRate = a.bWN > 0 && a.cWN > 0 ? a.cW / a.cWN - a.bW / a.bWN : null;

      perWeapon[wid] = { present, deltaTurf, deltaTurfPct, deltaKdSumRatio, deltaWinRate };
      if (a.bN > 0 && a.cN > 0) {
        macroTurfDeltas.push(deltaTurf);
        macroTurfPcts.push(deltaTurfPct);
        macroKdDeltas.push(deltaKdSumRatio);
        if (Number.isFinite(deltaWinRate)) macroWinDeltas.push(deltaWinRate);
      }
    }

    const bShMean = bShN > 0 ? bShTurf / bShN : 0;
    const cShMean = cShN > 0 ? cShTurf / cShN : 0;
    const shooterDelta = cShMean - bShMean;
    const shooterPct = bShMean > 0 ? (shooterDelta / bShMean) * 100 : 0;

    const hasMacro = macroTurfDeltas.length > 0;
    const hasShooter = bShN > 0 && cShN > 0;
    return {
      perWeapon,
      macro: {
        deltaTurf: hasMacro ? mean(macroTurfDeltas) : null,
        deltaTurfPct: hasMacro ? mean(macroTurfPcts) : null,
        deltaKdSumRatio: hasMacro ? mean(macroKdDeltas) : null,
        deltaWinRate: null,
      },
      shooter: {
        deltaTurf: hasShooter ? shooterDelta : null,
        pct: hasShooter ? shooterPct : null,
      },
    };
  };

  const observed = evalBlocks(pairedBlocks);

  const bootWeapon = {};
  for (const wid of weaponIds) {
    bootWeapon[wid] = { turf: [], pct: [], kd: [], win: [] };
  }
  const bootMacro = { turf: [], pct: [], kd: [], win: [] };
  const bootShooter = { delta: [], pct: [] };

  const rng = mulberry32(seed);
  if (pairedBlocks.length >= 2) {
    for (let it = 0; it < iterations; it++) {
      const sample = [];
      for (let s = 0; s < stageEntries.length; s++) {
        const stageBlocks = stageEntries[s][1];
        const n = stageBlocks.length;
        for (let k = 0; k < n; k++) {
          sample.push(stageBlocks[Math.floor(rng() * n)]);
        }
      }
      const res = evalBlocks(sample);
      for (const wid of weaponIds) {
        const wRes = res.perWeapon[wid];
        if (!wRes.present) continue;
        bootWeapon[wid].turf.push(wRes.deltaTurf);
        bootWeapon[wid].pct.push(wRes.deltaTurfPct);
        bootWeapon[wid].kd.push(wRes.deltaKdSumRatio);
        if (Number.isFinite(wRes.deltaWinRate)) bootWeapon[wid].win.push(wRes.deltaWinRate);
      }
      if (Number.isFinite(res.macro.deltaTurf)) bootMacro.turf.push(res.macro.deltaTurf);
      if (Number.isFinite(res.macro.deltaTurfPct)) bootMacro.pct.push(res.macro.deltaTurfPct);
      if (Number.isFinite(res.macro.deltaKdSumRatio)) bootMacro.kd.push(res.macro.deltaKdSumRatio);
      if (Number.isFinite(res.macro.deltaWinRate)) bootMacro.win.push(res.macro.deltaWinRate);
      if (Number.isFinite(res.shooter.deltaTurf)) bootShooter.delta.push(res.shooter.deltaTurf);
      if (Number.isFinite(res.shooter.pct)) bootShooter.pct.push(res.shooter.pct);
    }
  }

  const byWeapon = {};
  const regressions = [];

  const resolveEffectiveStrata = (blocks) => {
    if (!blocks || blocks.length < 2 || iterations <= 0) {
      return { mode: 'unestimable', strata: [] };
    }
    const byMS = new Map();
    const byM = new Map();
    for (const blk of blocks) {
      if (!byMS.has(blk.stratum)) byMS.set(blk.stratum, []);
      byMS.get(blk.stratum).push(blk);
      if (!byM.has(blk.mode)) byM.set(blk.mode, []);
      byM.get(blk.mode).push(blk);
    }
    const msEntries = [...byMS.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    if (msEntries.every(([, arr]) => arr.length >= 2)) {
      return { mode: 'mode_stage', strata: msEntries.map(([, arr]) => arr) };
    }
    const mEntries = [...byM.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    if (mEntries.every(([, arr]) => arr.length >= 2)) {
      return { mode: 'mode', strata: mEntries.map(([, arr]) => arr) };
    }
    return { mode: 'pooled', strata: [blocks] };
  };

  for (let wi = 0; wi < weaponIds.length; wi++) {
    const wid = weaponIds[wi];
    const obs = observed.perWeapon[wid];

    // Sample adequacy (block-level paired difference variance and MDE at 80% power)
    const weaponBlocks = [];
    const blockDiffs = [];
    const baseBlockMeans = [];
    for (const blk of pairedBlocks) {
      const bSt = blk.base.byWeapon.get(wid);
      const cSt = blk.cand.byWeapon.get(wid);
      if (bSt && cSt && bSt.count > 0 && cSt.count > 0) {
        weaponBlocks.push(blk);
        const bm = bSt.turfSum / bSt.count;
        const cm = cSt.turfSum / cSt.count;
        blockDiffs.push(cm - bm);
        baseBlockMeans.push(bm);
      }
    }
    const K = weaponBlocks.length;
    const weaponStrata = resolveEffectiveStrata(weaponBlocks);
    const wTurfSamples = [];
    const wPctSamples = [];
    const wKdSamples = [];
    if (weaponStrata.mode !== 'unestimable') {
      const wRng = mulberry32(seed + 1009 + wi * 31);
      for (let iter = 0; iter < iterations; iter++) {
        let bTurf = 0, cTurf = 0, bN = 0, cN = 0;
        let bK = 0, bD = 0, cK = 0, cD = 0;
        for (const stratumArr of weaponStrata.strata) {
          const n = stratumArr.length;
          for (let j = 0; j < n; j++) {
            const blk = stratumArr[Math.floor(wRng() * n)];
            const bSt = blk.base.byWeapon.get(wid);
            const cSt = blk.cand.byWeapon.get(wid);
            if (bSt) {
              bTurf += bSt.turfSum;
              bN += bSt.count;
              bK += bSt.kills;
              bD += bSt.deaths;
            }
            if (cSt) {
              cTurf += cSt.turfSum;
              cN += cSt.count;
              cK += cSt.kills;
              cD += cSt.deaths;
            }
          }
        }
        if (bN > 0 && cN > 0) {
          const bMean = bTurf / bN;
          const cMean = cTurf / cN;
          const dTurf = cMean - bMean;
          wTurfSamples.push(dTurf);
          if (bMean > 0) wPctSamples.push((dTurf / bMean) * 100);
          wKdSamples.push((cK / Math.max(1, cD)) - (bK / Math.max(1, bD)));
        }
      }
    }

    const deltaTurf = summarizeBootstrapDist(wTurfSamples, obs.deltaTurf);
    const pctDist = summarizeBootstrapDist(wPctSamples, obs.deltaTurfPct);
    const deltaTurfPct = { mean: pctDist.mean, ciLow: pctDist.ciLow, ciHigh: pctDist.ciHigh };
    const kdDist = summarizeBootstrapDist(wKdSamples, obs.deltaKdSumRatio);
    const deltaKdSumRatio = { mean: kdDist.mean, ciLow: kdDist.ciLow, ciHigh: kdDist.ciHigh };

    const winBlocks = pairedBlocks.filter((blk) =>
      (blk.base.byWeapon.get(wid)?.winCount ?? 0) > 0 && (blk.cand.byWeapon.get(wid)?.winCount ?? 0) > 0
    );
    const winBlockCount = winBlocks.length;
    const winStrata = winBlockCount >= 16 ? resolveEffectiveStrata(winBlocks) : { mode: 'unestimable', strata: [] };
    const wWinSamples = [];
    if (Number.isFinite(obs.deltaWinRate) && winStrata.mode !== 'unestimable') {
      const winRng = mulberry32(seed + 2017 + wi * 37);
      for (let iter = 0; iter < iterations; iter++) {
        let bW = 0, bWN = 0, cW = 0, cWN = 0;
        for (const stratumArr of winStrata.strata) {
          const n = stratumArr.length;
          for (let j = 0; j < n; j++) {
            const blk = stratumArr[Math.floor(winRng() * n)];
            const bSt = blk.base.byWeapon.get(wid);
            const cSt = blk.cand.byWeapon.get(wid);
            if (bSt) { bW += bSt.winSum; bWN += bSt.winCount; }
            if (cSt) { cW += cSt.winSum; cWN += cSt.winCount; }
          }
        }
        if (bWN > 0 && cWN > 0) wWinSamples.push((cW / cWN) - (bW / bWN));
      }
    }
    const winDist = Number.isFinite(obs.deltaWinRate) && winStrata.mode !== 'unestimable'
      ? summarizeBootstrapDist(wWinSamples, obs.deltaWinRate)
      : { mean: obs.deltaWinRate, ciLow: null, ciHigh: null, significantNegative: false };
    const winSampleAdequacy = {
      blockCount: winBlockCount,
      resamplingStrataMode: winStrata.mode,
      inconclusive: winBlockCount < 16,
    };
    const deltaWinRate = { mean: winDist.mean, ciLow: winDist.ciLow, ciHigh: winDist.ciHigh };
    const baseMean = mean(baseBlockMeans);
    const stdD = stdSample(blockDiffs);
    const cvD = baseMean > 0 ? stdD / baseMean : 0;
    const mdeAbs = K >= 2 ? (tFactor80Power(K - 1) * stdD) / Math.sqrt(K) : Infinity;
    const mdeRelPct = baseMean > 0 && Number.isFinite(mdeAbs) ? (mdeAbs / baseMean) * 100 : Infinity;
    const inconclusive = K < 4 || (!deltaTurf.significantPositive && !deltaTurf.significantNegative && mdeRelPct > 10);

    byWeapon[wid] = {
      weaponId: wid,
      deltaTurf,
      deltaTurfPct,
      deltaKdSumRatio,
      deltaWinRate,
      winSampleAdequacy,
      sampleAdequacy: {
        blockCount: K,
        resamplingStrataMode: weaponStrata.mode,
        cvD: round4(cvD),
        mdeAbs: Number.isFinite(mdeAbs) ? round4(mdeAbs) : null,
        mdeRelPct: Number.isFinite(mdeRelPct) ? round4(mdeRelPct) : null,
        inconclusive,
      },
    };

    // Never hide negative regressions
    if ((Number.isFinite(deltaTurf.mean) && deltaTurf.mean < 0) || deltaTurf.significantNegative) {
      regressions.push({ weaponId: wid, metric: 'deltaTurf', delta: deltaTurf.mean, ciLow: deltaTurf.ciLow, ciHigh: deltaTurf.ciHigh, significantNegative: Boolean(deltaTurf.significantNegative) });
    }
    if ((Number.isFinite(deltaKdSumRatio.mean) && deltaKdSumRatio.mean < 0) || kdDist.significantNegative) {
      regressions.push({ weaponId: wid, metric: 'deltaKdSumRatio', delta: deltaKdSumRatio.mean, ciLow: deltaKdSumRatio.ciLow, ciHigh: deltaKdSumRatio.ciHigh, significantNegative: Boolean(kdDist.significantNegative) });
    }
    if ((Number.isFinite(deltaWinRate.mean) && deltaWinRate.mean < 0) || winDist.significantNegative) {
      regressions.push({ weaponId: wid, metric: 'deltaWinRate', delta: deltaWinRate.mean, ciLow: deltaWinRate.ciLow, ciHigh: deltaWinRate.ciHigh, significantNegative: Boolean(winDist.significantNegative) });
    }
  }

  // Cohort-level sample adequacy across paired blocks
  const cohortBlockDiffs = [];
  const cohortBaseMeans = [];
  let shooterBlockCount = 0;
  for (const blk of pairedBlocks) {
    if (blk.base.shooterCount > 0 && blk.cand.shooterCount > 0) shooterBlockCount++;
    let bSum = 0, cSum = 0, nW = 0;
    for (const wid of weaponIds) {
      const bSt = blk.base.byWeapon.get(wid);
      const cSt = blk.cand.byWeapon.get(wid);
      if (bSt && cSt && bSt.count > 0 && cSt.count > 0) {
        bSum += bSt.turfSum / bSt.count;
        cSum += cSt.turfSum / cSt.count;
        nW++;
      }
    }
    if (nW > 0) {
      cohortBaseMeans.push(bSum / nW);
      cohortBlockDiffs.push((cSum - bSum) / nW);
    }
  }
  const cohortK = cohortBlockDiffs.length;

  const macroTurf = summarizeBootstrapDist(cohortK >= 2 ? bootMacro.turf : [], observed.macro.deltaTurf);
  const macroPctDist = summarizeBootstrapDist(cohortK >= 2 ? bootMacro.pct : [], observed.macro.deltaTurfPct);
  const macroKdDist = summarizeBootstrapDist(cohortK >= 2 ? bootMacro.kd : [], observed.macro.deltaKdSumRatio);
  const macroWinDist = { mean: null, ciLow: null, ciHigh: null };

  const shooterDist = summarizeBootstrapDist(shooterBlockCount >= 2 ? bootShooter.delta : [], observed.shooter.deltaTurf);
  const deltaShooterAnchorTurf = {
    mean: shooterDist.mean,
    pct: observed.shooter.pct,
    ciLow: shooterDist.ciLow,
    ciHigh: shooterDist.ciHigh,
    denominatorShifted: Number.isFinite(observed.shooter.pct) && Math.abs(observed.shooter.pct) > denomShiftThresholdPct,
  };
  const cohortBaseMean = mean(cohortBaseMeans);
  const cohortStdD = stdSample(cohortBlockDiffs);
  const cohortCvD = cohortBaseMean > 0 ? cohortStdD / cohortBaseMean : 0;
  const cohortMdeAbs = cohortK >= 2 ? (tFactor80Power(cohortK - 1) * cohortStdD) / Math.sqrt(cohortK) : Infinity;
  const cohortMdeRelPct = cohortBaseMean > 0 && Number.isFinite(cohortMdeAbs) ? (cohortMdeAbs / cohortBaseMean) * 100 : Infinity;

  const blockMeanCellsDelta = (blk) => {
    // Gate evidence requires finite cell counts for BOTH flips in BOTH arms.
    // A formal paired block holds exactly one flip-0 and one flip-1 match per
    // arm, so a count below 2 means that flip's cell data is missing; comparing
    // means over different flip sets would fabricate a gain or loss.
    if (blk.base.teamOwnedCellsCount < 2 || blk.cand.teamOwnedCellsCount < 2) return null;
    const baseMean = blk.base.teamOwnedCellsSum / blk.base.teamOwnedCellsCount;
    const candMean = blk.cand.teamOwnedCellsSum / blk.cand.teamOwnedCellsCount;
    if (!Number.isFinite(baseMean) || !Number.isFinite(candMean)) return null;
    return candMean - baseMean;
  };
  const cellsMetricFor = (blocks, bootSeed) => {
    const complete = blocks.length > 0 && blocks.every((blk) => blockMeanCellsDelta(blk) !== null);
    if (!complete) return { mean: null, ciLow: null, ciHigh: null, significantPositive: false, significantNegative: false };
    return bootstrapPairMetric(blocks, blockMeanCellsDelta, bootSeed);
  };
  const blockMeanTurfDelta = (blk) => {
    let bSum = 0, cSum = 0, nW = 0;
    for (const wid of weaponIds) {
      const bSt = blk.base.byWeapon.get(wid);
      const cSt = blk.cand.byWeapon.get(wid);
      if (bSt && cSt && bSt.count > 0 && cSt.count > 0) {
        bSum += bSt.turfSum / bSt.count;
        cSum += cSt.turfSum / cSt.count;
        nW++;
      }
    }
    return nW > 0 ? (cSum - bSum) / nW : null;
  };
  const blockMeanRankedProgressDelta = (blk) => {
    if (!blk.base.rankedProgressCount || !blk.cand.rankedProgressCount) return null;
    return (blk.cand.rankedProgressSum / blk.cand.rankedProgressCount) - (blk.base.rankedProgressSum / blk.base.rankedProgressCount);
  };

  const bootstrapPairMetric = (blocks, extractor, bootSeed) => {
    const vals = blocks.map(extractor).filter(Number.isFinite);
    if (vals.length === 0) return { mean: null, ciLow: null, ciHigh: null, significantPositive: false, significantNegative: false };
    const obs = mean(vals);
    if (iterations <= 0 || vals.length < 2) {
      return { mean: round4(obs), ciLow: null, ciHigh: null, significantPositive: false, significantNegative: false };
    }
    const r = mulberry32(bootSeed);
    const byS = new Map();
    const byM = new Map();
    for (const blk of blocks) {
      const v = extractor(blk);
      if (!Number.isFinite(v)) continue;
      if (!byS.has(blk.stratum)) byS.set(blk.stratum, []);
      byS.get(blk.stratum).push(v);
      if (!byM.has(blk.mode)) byM.set(blk.mode, []);
      byM.get(blk.mode).push(v);
    }
    let strata = [...byS.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([, arr]) => arr);
    if (strata.some((arr) => arr.length < 2)) {
      const mStrata = [...byM.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([, arr]) => arr);
      strata = mStrata.every((arr) => arr.length >= 2) ? mStrata : [vals];
    }
    const samples = [];
    for (let it = 0; it < iterations; it++) {
      let sum = 0, cnt = 0;
      for (const arr of strata) {
        const m = arr.length;
        for (let k = 0; k < m; k++) {
          sum += arr[Math.floor(r() * m)];
          cnt++;
        }
      }
      if (cnt > 0) samples.push(sum / cnt);
    }
    const d = summarizeBootstrapDist(samples, obs);
    return {
      mean: round4(d.mean),
      ciLow: d.ciLow !== null ? round4(d.ciLow) : null,
      ciHigh: d.ciHigh !== null ? round4(d.ciHigh) : null,
      significantPositive: d.significantPositive,
      significantNegative: d.significantNegative,
    };
  };

  const deltaTeamOwnedCells = cellsMetricFor(pairedBlocks, seed + 101);

  const modesPresent = [...new Set(pairedBlocks.map((b) => b.mode))].sort();
  const byMode = {};
  for (let mi = 0; mi < modesPresent.length; mi++) {
    const mode = modesPresent[mi];
    const modeBlocks = pairedBlocks.filter((b) => b.mode === mode);
    const observedPairs = modeBlocks.length;
    const targetPairs = targetPairsPerMode;
    const shortfall = Math.max(0, targetPairs - observedPairs);
    byMode[mode] = {
      mode,
      observedPairs,
      targetPairs,
      shortfall,
      meetsTarget: observedPairs >= targetPairs,
      deltaTurf: bootstrapPairMetric(modeBlocks, blockMeanTurfDelta, seed + 200 + mi * 17),
      deltaTeamOwnedCells: cellsMetricFor(modeBlocks, seed + 300 + mi * 17),
      deltaRankedProgress: mode === 'turf' ? null : bootstrapPairMetric(modeBlocks, blockMeanRankedProgressDelta, seed + 400 + mi * 17),
    };
  }

  return {
    iterations,
    seed,
    pairedBlockCount: pairedBlocks.length,
    pairedBlockIds: pairedBlocks.map((b) => b.blockId),
    diagnosticOnlyBlockCount,
    resamplingStrataMode,
    missingPairCount,
    pairingWarnings,
    byMode,
    cohort: {
      deltaTurf: macroTurf,
      deltaTurfPct: { mean: macroPctDist.mean, ciLow: macroPctDist.ciLow, ciHigh: macroPctDist.ciHigh },
      deltaTeamOwnedCells,
      deltaKdSumRatio: { mean: macroKdDist.mean, ciLow: macroKdDist.ciLow, ciHigh: macroKdDist.ciHigh },
      deltaWinRate: { mean: macroWinDist.mean, ciLow: macroWinDist.ciLow, ciHigh: macroWinDist.ciHigh },
      deltaShooterAnchorTurf,
      sampleAdequacy: {
        blockCount: cohortK,
        cvD: round4(cohortCvD),
        mdeAbs: Number.isFinite(cohortMdeAbs) ? round4(cohortMdeAbs) : null,
        mdeRelPct: Number.isFinite(cohortMdeRelPct) ? round4(cohortMdeRelPct) : null,
        inconclusive: cohortK < 4 || (!macroTurf.significantPositive && !macroTurf.significantNegative && cohortMdeRelPct > 10),
      },
    },
    byWeapon,
    regressions,
  };
}

export function computeAblationInteraction(baseAgg, aAgg, bAgg, abAgg) {
  const weaponIds = [...new Set([
    ...(baseAgg?.weapons || []).map((w) => w.weaponId),
    ...(aAgg?.weapons || []).map((w) => w.weaponId),
    ...(bAgg?.weapons || []).map((w) => w.weaponId),
    ...(abAgg?.weapons || []).map((w) => w.weaponId),
  ])].sort();

  const metrics = ['turfMean', 'kdSumRatio', 'winRate', 'aliveRate'];
  const byWeapon = {};
  const negativeInteractions = [];
  const negativeCombinedEffects = [];

  for (const wid of weaponIds) {
    const wBase = baseAgg?.byWeapon?.[wid];
    const wA = aAgg?.byWeapon?.[wid];
    const wB = bAgg?.byWeapon?.[wid];
    const wAB = abAgg?.byWeapon?.[wid];

    byWeapon[wid] = {};
    for (const m of metrics) {
      const vBase = wBase?.[m];
      const vA = wA?.[m];
      const vB = wB?.[m];
      const vAB = wAB?.[m];
      if (![wBase, wA, wB, wAB].every(w => w && w.appearances > 0) || ![vBase, vA, vB, vAB].every(Number.isFinite)) {
        byWeapon[wid][m] = null;
        continue;
      }
      const deltaA = vA - vBase;
      const deltaB = vB - vBase;
      const deltaAB = vAB - vBase;
      const interaction = deltaAB - (deltaA + deltaB);
      byWeapon[wid][m] = { deltaA, deltaB, deltaAB, interaction };

      if (interaction < 0) {
        negativeInteractions.push({ weaponId: wid, metric: m, deltaA, deltaB, deltaAB, interaction });
      }
      if (deltaAB < 0) {
        negativeCombinedEffects.push({ weaponId: wid, metric: m, deltaA, deltaB, deltaAB, interaction });
      }
    }
  }

  const summaryMetrics = [
    ['macroTurfMean', 'macroTurfMean'],
    ['kdSumRatio', 'kdSumRatio'],
    ['winRate', 'winRate'],
    ['aliveRate', 'aliveRate'],
  ];
  const cohort = {};
  const allArmsHaveWeapons = [baseAgg, aAgg, bAgg, abAgg].every((agg) => (agg?.summary?.weaponCount ?? 0) > 0);
  for (const [key] of summaryMetrics) {
    const vBase = baseAgg?.summary?.[key];
    const vA = aAgg?.summary?.[key];
    const vB = bAgg?.summary?.[key];
    const vAB = abAgg?.summary?.[key];
    if (!allArmsHaveWeapons || ![vBase, vA, vB, vAB].every(Number.isFinite)) {
      cohort[key] = null;
      continue;
    }
    const deltaA = vA - vBase;
    const deltaB = vB - vBase;
    const deltaAB = vAB - vBase;
    const interaction = deltaAB - (deltaA + deltaB);
    cohort[key] = { deltaA, deltaB, deltaAB, interaction };
  }

  return {
    cohort,
    byWeapon,
    negativeInteractions,
    negativeCombinedEffects,
  };
}

function csvEscape(v) {
  if (v == null) return '';
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function formatMetricsCsv(agg) {
  const headers = [
    'weaponId', 'appearances', 'blockCount',
    'turfMean', 'turfMedian', 'turfStd', 'turfTotal',
    'fixedShooterRatio', 'denominatorType',
    'dynamicSameMatchShooterRatio', 'sameMatchShooterTurfMean',
    'killsTotal', 'deathsTotal', 'killsPerMatch', 'deathsPerMatch',
    'kdSumRatio', 'kdGeoMean', 'kdMedian', 'kdArithmeticMean',
    'winRate', 'meanCellDiff', 'aliveRate', 'effectiveUptimeRate',
    'turf45Mean', 'turf45to90DeltaMean',
  ];
  const rows = [headers.join(',')];
  for (const w of agg?.weapons || []) {
    rows.push(headers.map((h) => csvEscape(w[h])).join(','));
  }
  return rows.join('\n') + '\n';
}

export function formatComparisonCsv(bootstrapResult) {
  const headers = [
    'weaponId',
    'deltaTurfMean', 'deltaTurfCiLow', 'deltaTurfCiHigh', 'significantPositive', 'significantNegative',
    'deltaTurfPctMean', 'deltaTurfPctCiLow', 'deltaTurfPctCiHigh',
    'deltaKdSumRatioMean', 'deltaKdCiLow', 'deltaKdCiHigh',
    'deltaWinRateMean', 'deltaWinRateCiLow', 'deltaWinRateCiHigh',
    'blockCount', 'cvD', 'mdeAbs', 'mdeRelPct', 'inconclusive',
  ];
  const rows = [headers.join(',')];
  const pushRow = (id, entry) => {
    const vals = [
      id,
      entry.deltaTurf.mean, entry.deltaTurf.ciLow, entry.deltaTurf.ciHigh,
      entry.deltaTurf.significantPositive, entry.deltaTurf.significantNegative,
      entry.deltaTurfPct.mean, entry.deltaTurfPct.ciLow, entry.deltaTurfPct.ciHigh,
      entry.deltaKdSumRatio.mean, entry.deltaKdSumRatio.ciLow, entry.deltaKdSumRatio.ciHigh,
      entry.deltaWinRate.mean, entry.deltaWinRate.ciLow, entry.deltaWinRate.ciHigh,
      entry.sampleAdequacy.blockCount, entry.sampleAdequacy.cvD,
      entry.sampleAdequacy.mdeAbs, entry.sampleAdequacy.mdeRelPct, entry.sampleAdequacy.inconclusive,
    ];
    rows.push(vals.map(csvEscape).join(','));
  };
  if (bootstrapResult?.cohort) pushRow('__COHORT__', bootstrapResult.cohort);
  for (const wid of Object.keys(bootstrapResult?.byWeapon || {}).sort()) {
    pushRow(wid, bootstrapResult.byWeapon[wid]);
  }
  return rows.join('\n') + '\n';
}


function extractStrictFlippedBlocks(matches) {
  const normalizeFlip = (v) => (v === 0 || v === false ? 0 : (v === 1 || v === true ? 1 : null));
  const teamWeaponsSig = (m, team) => JSON.stringify((m.actors ?? m.bots ?? [])
    .filter((a) => a.team === team)
    .sort((a, b) => a.slot - b.slot)
    .map((a) => a.weaponId));
  const rosterSig = (m) => JSON.stringify((m.actors ?? m.bots ?? [])
    .map((a) => [a.team, a.slot, a.weaponId]).sort((a, b) => a[0] - b[0] || a[1] - b[1]));

  const byBlock = new Map();
  for (const m of (Array.isArray(matches) ? matches : [])) {
    const bid = String(m.blockId ?? m.id);
    if (!byBlock.has(bid)) byBlock.set(bid, []);
    byBlock.get(bid).push(m);
  }
  const valid = new Map();
  for (const [bid, arr] of byBlock.entries()) {
    if (arr.length !== 2) continue;
    const f0 = arr.find((m) => normalizeFlip(m.flip) === 0);
    const f1 = arr.find((m) => normalizeFlip(m.flip) === 1);
    if (!f0 || !f1) continue;
    if (
      f0.seed !== f1.seed
      || f0.mode !== f1.mode
      || f0.stage !== f1.stage
      || f0.durationSec !== f1.durationSec
      || teamWeaponsSig(f0, 0) !== teamWeaponsSig(f1, 1)
      || teamWeaponsSig(f0, 1) !== teamWeaponsSig(f1, 0)
    ) continue;
    valid.set(bid, {
      blockId: bid,
      mode: String(f0.mode || 'turf'),
      stage: f0.stage,
      stratum: `${String(f0.mode || 'turf')}:${f0.stage}`,
      f0,
      f1,
      sig0: `${f0.stage}|${f0.mode}|${f0.seed}|${f0.durationSec}|${rosterSig(f0)}`,
      sig1: `${f1.stage}|${f1.mode}|${f1.seed}|${f1.durationSec}|${rosterSig(f1)}`,
    });
  }
  return valid;
}

/**
 * Computes 4-way (Base, A, B, AB) win-rate deltas and interaction strictly on the
 * common set of matches that are validly paired across all 4 arms AND resolved in all 4 arms.
 */
export function computeCommon4WayWinRateInteraction(baseMatches, aMatches, bMatches, abMatches, { targetWeaponIds = null } = {}) {
  const targetSet = targetWeaponIds ? new Set(targetWeaponIds) : null;
  const maps = [baseMatches, aMatches, bMatches, abMatches].map(extractStrictFlippedBlocks);
  const [mBase, mA, mB, mAB] = maps;

  const commonBlockIds = [...mBase.keys()].filter((bid) => {
    const b0 = mBase.get(bid);
    const bA = mA.get(bid);
    const bB = mB.get(bid);
    const bAB = mAB.get(bid);
    if (!bA || !bB || !bAB) return false;
    return (
      b0.sig0 === bA.sig0 && b0.sig0 === bB.sig0 && b0.sig0 === bAB.sig0
      && b0.sig1 === bA.sig1 && b0.sig1 === bB.sig1 && b0.sig1 === bAB.sig1
    );
  }).sort();

  const resolvedMatches = [[], [], [], []];
  for (const bid of commonBlockIds) {
    const arms = [mBase.get(bid), mA.get(bid), mB.get(bid), mAB.get(bid)];
    for (const flipKey of ['f0', 'f1']) {
      const quad = arms.map((arm) => arm[flipKey]);
      if (quad.every((m) => Number.isFinite(resolveActorMatchResult(m, 0).winScore))) {
        for (let k = 0; k < 4; k++) resolvedMatches[k].push(quad[k]);
      }
    }
  }

  const commonResolvedMatchCount = resolvedMatches[0].length;
  const sums = resolvedMatches.map((arr) => summarizeBlockSide(arr, targetSet));
  const weaponIds = [...new Set([
    ...(targetSet || []),
    ...sums.flatMap((s) => [...s.byWeapon.keys()]),
  ])].sort();

  const byWeapon = {};
  for (const wid of weaponIds) {
    const entries = sums.map((s) => s.byWeapon.get(wid));
    if (entries.some((e) => !e || !(e.winCount > 0))) {
      byWeapon[wid] = {
        deltaA: null,
        deltaB: null,
        deltaAB: null,
        interaction: null,
        commonResolvedMatchCount: 0,
      };
      continue;
    }
    const rates = entries.map((e) => e.winSum / e.winCount);
    const deltaA = rates[1] - rates[0];
    const deltaB = rates[2] - rates[0];
    const deltaAB = rates[3] - rates[0];
    const interaction = deltaAB - (deltaA + deltaB);
    byWeapon[wid] = {
      deltaA,
      deltaB,
      deltaAB,
      interaction,
      commonResolvedMatchCount: entries[0].winCount,
    };
  }

  return {
    commonBlockCount: commonBlockIds.length,
    commonResolvedMatchCount,
    byWeapon,
  };
}

/**
 * Cluster-paired bootstrap for multi-arm N-way turf interaction:
 * I = Delta(composite vs base) - sum_j Delta(single_j vs base),
 * evaluated simultaneously on the exact same resampled common paired blocks across all arms.
 */
export function bootstrapMultiArmInteraction(
  baseMatches,
  singleMatchesList,
  compositeMatches,
  { iterations = 2000, seed = 20261209, targetWeaponIds = null } = {},
) {
  const targetSet = targetWeaponIds ? new Set(targetWeaponIds) : null;
  const singles = Array.isArray(singleMatchesList) ? singleMatchesList : [];
  if (singles.length === 0 || !compositeMatches) {
    return {
      commonPairedBlockCount: 0,
      resamplingStrataMode: 'unestimable',
      interactionDeltaTurf: null,
      ci95Low: null,
      ci95High: null,
      significantPositive: false,
      significantNegative: false,
    };
  }

  const baseMap = extractStrictFlippedBlocks(baseMatches);
  const singleMaps = singles.map(extractStrictFlippedBlocks);
  const compMap = extractStrictFlippedBlocks(compositeMatches);

  const commonBlockIds = [...baseMap.keys()].filter((bid) => {
    const b0 = baseMap.get(bid);
    const bc = compMap.get(bid);
    if (!bc || b0.sig0 !== bc.sig0 || b0.sig1 !== bc.sig1) return false;
    return singleMaps.every((sm) => {
      const bs = sm.get(bid);
      return bs && b0.sig0 === bs.sig0 && b0.sig1 === bs.sig1;
    });
  }).sort();

  if (commonBlockIds.length === 0) {
    return {
      commonPairedBlockCount: 0,
      resamplingStrataMode: 'unestimable',
      interactionDeltaTurf: null,
      ci95Low: null,
      ci95High: null,
      significantPositive: false,
      significantNegative: false,
    };
  }

  const commonBlocks = commonBlockIds.map((bid) => {
    const b0 = baseMap.get(bid);
    const bc = compMap.get(bid);
    return {
      blockId: bid,
      mode: b0.mode,
      stage: b0.stage,
      stratum: b0.stratum,
      base: summarizeBlockSide([b0.f0, b0.f1], targetSet),
      singles: singleMaps.map((sm) => {
        const bs = sm.get(bid);
        return summarizeBlockSide([bs.f0, bs.f1], targetSet);
      }),
      comp: summarizeBlockSide([bc.f0, bc.f1], targetSet),
    };
  });

  const observedWeapons = new Set(targetSet || []);
  if (!targetSet) {
    for (const blk of commonBlocks) {
      for (const wid of blk.base.byWeapon.keys()) observedWeapons.add(wid);
      for (const wid of blk.comp.byWeapon.keys()) observedWeapons.add(wid);
      for (const s of blk.singles) for (const wid of s.byWeapon.keys()) observedWeapons.add(wid);
    }
  }
  const weaponIds = [...observedWeapons].sort();

  const evalMacroDelta = (blocks, armSelector) => {
    const acc = new Map();
    for (const wid of weaponIds) acc.set(wid, { bSum: 0, bN: 0, cSum: 0, cN: 0 });
    for (const blk of blocks) {
      const arm = armSelector(blk);
      for (const [wid, st] of blk.base.byWeapon) {
        const e = acc.get(wid);
        if (e) { e.bSum += st.turfSum; e.bN += st.count; }
      }
      for (const [wid, st] of arm.byWeapon) {
        const e = acc.get(wid);
        if (e) { e.cSum += st.turfSum; e.cN += st.count; }
      }
    }
    const diffs = [];
    for (const wid of weaponIds) {
      const e = acc.get(wid);
      if (e.bN > 0 && e.cN > 0) diffs.push((e.cSum / e.cN) - (e.bSum / e.bN));
    }
    return diffs.length > 0 ? mean(diffs) : null;
  };

  const evalInteraction = (blocks) => {
    const dComp = evalMacroDelta(blocks, (blk) => blk.comp);
    if (!Number.isFinite(dComp)) return null;
    let sumSingles = 0;
    for (let j = 0; j < singles.length; j++) {
      const dS = evalMacroDelta(blocks, (blk) => blk.singles[j]);
      if (!Number.isFinite(dS)) return null;
      sumSingles += dS;
    }
    return dComp - sumSingles;
  };

  const observedInteraction = evalInteraction(commonBlocks);
  if (!Number.isFinite(observedInteraction)) {
    return {
      commonPairedBlockCount: commonBlocks.length,
      resamplingStrataMode: 'unestimable',
      interactionDeltaTurf: null,
      ci95Low: null,
      ci95High: null,
      significantPositive: false,
      significantNegative: false,
    };
  }

  let resamplingStrataMode = 'unestimable';
  let strata = [];
  if (commonBlocks.length >= 2 && iterations > 0) {
    const byMS = new Map();
    const byM = new Map();
    for (const blk of commonBlocks) {
      if (!byMS.has(blk.stratum)) byMS.set(blk.stratum, []);
      byMS.get(blk.stratum).push(blk);
      if (!byM.has(blk.mode)) byM.set(blk.mode, []);
      byM.get(blk.mode).push(blk);
    }
    const msEntries = [...byMS.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    const mEntries = [...byM.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    if (msEntries.every(([, arr]) => arr.length >= 2)) {
      resamplingStrataMode = 'mode_stage';
      strata = msEntries.map(([, arr]) => arr);
    } else if (mEntries.every(([, arr]) => arr.length >= 2)) {
      resamplingStrataMode = 'mode';
      strata = mEntries.map(([, arr]) => arr);
    } else {
      resamplingStrataMode = 'pooled';
      strata = [commonBlocks];
    }
  }

  const samples = [];
  if (resamplingStrataMode !== 'unestimable') {
    const rng = mulberry32(seed + 4099);
    for (let iter = 0; iter < iterations; iter++) {
      const drawn = [];
      for (const sArr of strata) {
        const n = sArr.length;
        for (let j = 0; j < n; j++) drawn.push(sArr[Math.floor(rng() * n)]);
      }
      const val = evalInteraction(drawn);
      if (Number.isFinite(val)) samples.push(val);
    }
  }

  const dist = summarizeBootstrapDist(samples, observedInteraction);
  return {
    commonPairedBlockCount: commonBlocks.length,
    resamplingStrataMode,
    interactionDeltaTurf: dist.mean,
    ci95Low: dist.ciLow,
    ci95High: dist.ciHigh,
    significantPositive: Boolean(dist.significantPositive),
    significantNegative: Boolean(dist.significantNegative),
  };
}
