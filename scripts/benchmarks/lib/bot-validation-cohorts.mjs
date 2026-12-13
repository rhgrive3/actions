import { createHash } from 'node:crypto';

export const FALLBACK_LAYOUTS = Object.freeze([
  'tidewater',
  'kelpline',
  'halyard',
  'cargo',
  'scorch',
]);

export const CHARGER_7_IDS = Object.freeze([
  'charger',
  'charger_scope',
  's3-charger-normalscope',
  's3-charger-long',
  's3-charger-longscope',
  's3-charger-light',
  's3-charger-pencil',
]);

export const NONCHARGER_10_IDS = Object.freeze([
  's3-stringer-short',
  's3-stringer-explosion',
  's3-brush-mini',
  's3-brush-normal',
  's3-brush-heavy',
  's3-roller-wide',
  's3-saber-heavy',
  's3-slosher-washtub',
  's3-spinner-hypershort',
  's3-spinner-hyper',
]);

export const WEAK_17_2088_IDS = Object.freeze([
  ...CHARGER_7_IDS,
  ...NONCHARGER_10_IDS,
]);

export const REVERTED_6_2088_IDS = Object.freeze([
  's3-charger-long',
  'charger_scope',
  's3-roller-wide',
  's3-brush-normal',
  's3-stringer-short',
  's3-stringer-explosion',
]);

export const TARGET_RANKED_PAIRS_PER_MODE = 32;

export const EXTERNAL_STAT_INK_REFERENCE = Object.freeze({
  status: 'unpinned_in_repo',
  source: 'stat.ink',
  url: 'https://stat.ink/entire/weapons3',
  seasonReferenceUrl: 'https://stat.ink/entire/weapons3/regular/nawabari?xp=2&season=17',
  gameVersion: 'Splatoon 3 (Season 17 / 2026-12 observed; unpinned in repo)',
  periodStart: '2026-09-01',
  periodEnd: '2026-12-09',
  anchorWeapon: 'Splattershot (1.00x)',
  note: 'External stat.ink reports 3-min human Turf War / 5-min Ranked battles (uploader excluded, 7 players/battle). No numeric stat.ink table is committed in-repo (only a comment in bot-ai-weapon-turf-overrides.mjs:1-2). Strictly separated from INKWAVE 90s headless bot fixed-baseline and dynamic same-match shooter ratios.',
});

export const PRE_REGISTERED_CRITERIA = Object.freeze({
  holdoutNamespace: 'holdout-20261208',
  devNamespace: 'dev',
  targetRankedPairsPerMode: TARGET_RANKED_PAIRS_PER_MODE,
  externalReference: EXTERNAL_STAT_INK_REFERENCE,
  primaryGates: Object.freeze({
    macroDeltaTurfClusterCi95LowGt: 0,
    p25DeltaTurfMin: 0,
    significantlyRegressedWeaponsMax: 0,
    shooterDenominatorAbsDeltaPctMax: 2.0,
    kdSumRatioMinDelta: -0.02,
    winRateMinDelta: -0.02,
    survivalRateMinDelta: -0.02,
    teamOwnedCellsClusterCi95LowGt: 0,
    abbaCpuRegressionPctMax: 2.0,
  }),
  notes: Object.freeze({
    cohort: 'PR #2088 17 weak weapons (7 chargers + 10 non-chargers), distinct from legacy declined17.',
    isolation: 'dev split for tuning/triage; unused holdout namespace (default holdout-20261208, overridable via --holdout-namespace) for final pass/fail gating.',
    referenceSeparation: 'External stat.ink reference (unpinned in repo) is strictly separated from in-game fixed-baseline and dynamic same-match shooter ratios.',
  }),
});

export function resolveNamespace(split, holdoutNamespace = null) {
  if (split === 'holdout') {
    if (holdoutNamespace != null && holdoutNamespace !== '') {
      const trimmed = typeof holdoutNamespace === 'string' ? holdoutNamespace.trim() : '';
      if (!trimmed || trimmed !== holdoutNamespace || trimmed === PRE_REGISTERED_CRITERIA.devNamespace) {
        throw new Error(`Invalid holdoutNamespace "${holdoutNamespace}": must be a trimmed non-empty string distinct from "${PRE_REGISTERED_CRITERIA.devNamespace}"`);
      }
      return trimmed;
    }
    return PRE_REGISTERED_CRITERIA.holdoutNamespace;
  }
  if (split === 'dev') {
    if (holdoutNamespace != null && holdoutNamespace !== '') {
      throw new Error(`holdoutNamespace "${holdoutNamespace}" requires split="holdout" (got split="dev")`);
    }
    return PRE_REGISTERED_CRITERIA.devNamespace;
  }
  throw new Error(`Invalid split "${split}": expected "dev" or "holdout"`);
}

export function deterministicSeed(namespace, cohort, mode, stage, blockIndex) {
  const input = `inkwave-v1:${namespace}:${cohort}:${mode}:${stage}:${blockIndex}`;
  const digest = createHash('sha256').update(input).digest();
  const u32 = digest.readUInt32BE(0) >>> 0;
  return u32 === 0 ? 1 : u32;
}

// Pairwise-distinct difference tuple in Z_17 (differences 1, 2, 3, 4, 6, 7 are all distinct mod 17).
const BASE_Z17_OFFSETS = [0, 1, 3, 7];
const Z17_MULTIPLIERS = [1, 2, 4, 8, 3, 5, 6, 7, 9, 10, 11, 12, 13, 14, 15, 16];

export function buildWeak17PairedSchedule({
  appearancesPerWeapon = 8,
  split = 'dev',
  durationSec = 90,
  pairingMode = 'mixed',
  holdoutNamespace = null,
} = {}) {
  if (!Number.isSafeInteger(appearancesPerWeapon) || appearancesPerWeapon < 8 || appearancesPerWeapon % 8 !== 0) {
    throw new Error(`appearancesPerWeapon must be a multiple of 8 (>= 8), got ${appearancesPerWeapon}`);
  }
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    throw new Error(`durationSec must be > 0, got ${durationSec}`);
  }
  if (pairingMode !== 'mixed' && pairingMode !== 'symmetric') {
    throw new Error(`Invalid pairingMode "${pairingMode}": expected "mixed" or "symmetric"`);
  }

  const namespace = resolveNamespace(split, holdoutNamespace);
  const n = WEAK_17_2088_IDS.length; // 17
  const cycles = appearancesPerWeapon / 8;
  const tasks = [];

  for (let c = 0; c < cycles; c++) {
    const mult = Z17_MULTIPLIERS[c % Z17_MULTIPLIERS.length];
    const shift = Math.floor(c / Z17_MULTIPLIERS.length);
    const offsets = BASE_Z17_OFFSETS.map((o) => ((o + shift) * mult) % n);

    for (let i = 0; i < n; i++) {
      const stage = FALLBACK_LAYOUTS[(i + c) % FALLBACK_LAYOUTS.length];
      const blockIndex = c * n + i;
      const seed = deterministicSeed(namespace, 'weak17', 'turf', stage, blockIndex);
      const blockId = `weak17_turf_${split}_b${String(blockIndex).padStart(4, '0')}_${stage}`;

      let aWeak;
      let bWeak;
      if (pairingMode === 'symmetric') {
        const w = WEAK_17_2088_IDS[i];
        aWeak = [w, w];
        bWeak = [w, w];
      } else {
        const wA1 = WEAK_17_2088_IDS[(i + offsets[0]) % n];
        const wA2 = WEAK_17_2088_IDS[(i + offsets[1]) % n];
        const wB1 = WEAK_17_2088_IDS[(i + offsets[2]) % n];
        const wB2 = WEAK_17_2088_IDS[(i + offsets[3]) % n];
        aWeak = [wA1, wA2];
        bWeak = [wB1, wB2];
      }

      const teamA = pairingMode === 'symmetric'
        ? ['shooter', 'shooter', aWeak[0], aWeak[1]]
        : ['shooter', 'shooter', aWeak[0], aWeak[1]];
      const teamB = pairingMode === 'symmetric'
        ? [bWeak[0], bWeak[1], 'shooter', 'shooter']
        : ['shooter', 'shooter', bWeak[0], bWeak[1]];
      for (const flip of [0, 1]) {
        tasks.push({
          id: `${blockId}_f${flip}`,
          blockId,
          mode: 'turf',
          stage,
          seed,
          flip,
          durationSec,
          split,
          seedNamespace: namespace,
          cohort: 'weak17',
          team0: flip === 0 ? [...teamA] : [...teamB],
          team1: flip === 0 ? [...teamB] : [...teamA],
        });
      }
    }
  }

  return tasks;
}

export function buildCatalog66Schedule({
  catalogIds = [],
  split = 'dev',
  durationSec = 90,
  rounds = 1,
  holdoutNamespace = null,
} = {}) {
  if (!Array.isArray(catalogIds)) {
    throw new Error('catalogIds must be an array');
  }
  if (!Number.isSafeInteger(rounds) || rounds < 1) {
    throw new Error(`rounds must be a positive integer, got ${rounds}`);
  }
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    throw new Error(`durationSec must be > 0, got ${durationSec}`);
  }

  const deduped = [];
  const seen = new Set();
  for (const id of catalogIds) {
    if (typeof id === 'string' && id.length > 0 && !seen.has(id)) {
      seen.add(id);
      deduped.push(id);
    }
  }
  if (!seen.has('charger_scope')) {
    seen.add('charger_scope');
    deduped.push('charger_scope');
  }
  if (deduped.length < 8) {
    throw new Error(`catalogIds must contain at least 8 unique weapons, got ${deduped.length}`);
  }

  const namespace = resolveNamespace(split, holdoutNamespace);
  const n = deduped.length;
  const blocksPerRound = Math.ceil(n / 8);
  const tasks = [];

  for (let r = 0; r < rounds; r++) {
    // Rotate starting offset by remainder each round so padded tail slots rotate fairly across weapons.
    const roundOffset = (r * (blocksPerRound * 8 - n)) % n;
    for (let b = 0; b < blocksPerRound; b++) {
      const baseIdx = (roundOffset + b * 8) % n;
      const lineup = Array.from({ length: 8 }, (_, k) => deduped[(baseIdx + k) % n]);
      const a = lineup.slice(0, 4);
      const bTeam = lineup.slice(4, 8);
      const blockIndex = r * blocksPerRound + b;
      const stage = FALLBACK_LAYOUTS[blockIndex % FALLBACK_LAYOUTS.length];
      const seed = deterministicSeed(namespace, 'catalog66', 'turf', stage, blockIndex);
      const blockId = `catalog66_turf_${split}_b${String(blockIndex).padStart(4, '0')}_${stage}`;

      for (const flip of [0, 1]) {
        tasks.push({
          id: `${blockId}_f${flip}`,
          blockId,
          mode: 'turf',
          stage,
          seed,
          flip,
          durationSec,
          split,
          seedNamespace: namespace,
          cohort: 'catalog66',
          team0: flip === 0 ? [...a] : [...bTeam],
          team1: flip === 0 ? [...bTeam] : [...a],
        });
      }
    }
  }

  return tasks;
}

export const RANKED_SCHEDULE_VERSION = 2;

export const RANKED_COMP_PAIRS = Object.freeze([
  [
    ['shooter', 'shooter', 'charger', 's3-roller-wide'],
    ['shooter', 'shooter', 's3-brush-normal', 's3-stringer-short'],
  ],
  [
    ['shooter', 'dualies', 's3-charger-long', 's3-slosher-washtub'],
    ['shooter', 'roller', 's3-spinner-hyper', 's3-saber-heavy'],
  ],
  [
    ['shooter', 's3-charger-pencil', 's3-brush-mini', 's3-stringer-explosion'],
    ['shooter', 'charger_scope', 's3-brush-heavy', 's3-spinner-hypershort'],
  ],
  [
    ['shooter', 's3-charger-light', 'blaster', 'slosher'],
    ['shooter', 's3-charger-normalscope', 's3-roller-wide', 'splatling'],
  ],
]);

function gcdInt(a, b) {
  let x = Math.abs(Math.trunc(a));
  let y = Math.abs(Math.trunc(b));
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x || 1;
}

export function buildRankedSchedule({
  split = 'dev',
  durationSec = 90,
  modes = ['zones', 'tower', 'rainmaker', 'clams'],
  stages = FALLBACK_LAYOUTS,
  pairsPerMode = 5,
  holdoutNamespace = null,
} = {}) {
  if (!Array.isArray(modes) || modes.length === 0) {
    throw new Error('modes must be a non-empty array');
  }
  if (!Array.isArray(stages) || stages.length === 0) {
    throw new Error('stages must be a non-empty array');
  }
  if (!Number.isSafeInteger(pairsPerMode) || pairsPerMode < 1) {
    throw new Error(`pairsPerMode must be a positive integer, got ${pairsPerMode}`);
  }
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    throw new Error(`durationSec must be > 0, got ${durationSec}`);
  }

  const namespace = resolveNamespace(split, holdoutNamespace);
  const tasks = [];
  let blockIndex = 0;
  const stageCount = stages.length;
  const compCount = RANKED_COMP_PAIRS.length;
  const g = gcdInt(stageCount, compCount);
  const period = (stageCount * compCount) / g;

  for (let modeIdx = 0; modeIdx < modes.length; modeIdx++) {
    const mode = modes[modeIdx];
    for (let p = 0; p < pairsPerMode; p++) {
      const stageShift = pairsPerMode < stageCount ? modeIdx : 0;
      const stageIdx = (p + stageShift) % stageCount;
      const compShift = g > 1 ? Math.floor(p / period) : 0;
      const compIdx = (p + compShift + modeIdx) % compCount;
      const stage = stages[stageIdx];
      const [repA, repB] = RANKED_COMP_PAIRS[compIdx];
      const seed = deterministicSeed(namespace, 'ranked', mode, stage, blockIndex);
      const blockId = `ranked_${mode}_${split}_b${String(blockIndex).padStart(4, '0')}_${stage}`;
      for (const flip of [0, 1]) {
        tasks.push({
          id: `${blockId}_f${flip}`,
          blockId,
          mode,
          stage,
          seed,
          flip,
          durationSec,
          split,
          seedNamespace: namespace,
          cohort: 'ranked',
          scheduleVersion: RANKED_SCHEDULE_VERSION,
          compIndex: compIdx,
          team0: flip === 0 ? [...repA] : [...repB],
          team1: flip === 0 ? [...repB] : [...repA],
        });
      }
      blockIndex++;
    }
  }

  return tasks;
}

export function summarizeScheduleCoverage(tasks = []) {
  const modeSet = new Set();
  const stageSet = new Set();
  const weaponSet = new Set();
  const compIndexSet = new Set();
  const isRanked = tasks.some((t) => t?.cohort === 'ranked');

  for (const t of tasks) {
    if (!t || typeof t !== 'object') continue;
    if (t.mode) modeSet.add(t.mode);
    if (t.stage) stageSet.add(t.stage);
    if (Array.isArray(t.team0)) for (const w of t.team0) weaponSet.add(w);
    if (Array.isArray(t.team1)) for (const w of t.team1) weaponSet.add(w);
    if (Number.isInteger(t.compIndex)) compIndexSet.add(t.compIndex);
  }

  const compIndices = [...compIndexSet].sort((a, b) => a - b);
  const totalCompPairs = isRanked ? RANKED_COMP_PAIRS.length : null;
  const missingComps = isRanked
    ? Array.from({ length: RANKED_COMP_PAIRS.length }, (_, i) => i).filter((i) => !compIndexSet.has(i))
    : [];

  return {
    modes: [...modeSet].sort(),
    stages: [...stageSet].sort(),
    weapons: [...weaponSet].sort(),
    weaponCount: weaponSet.size,
    compIndices,
    totalCompPairs,
    missingComps,
  };
}

export function verifyScheduleIntegrity(tasks) {
  if (!Array.isArray(tasks) || tasks.length === 0) {
    throw new Error('tasks must be a non-empty array');
  }

  const seenIds = new Set();
  const blocks = new Map();
  const seedsBySplit = { dev: new Set(), holdout: new Set() };

  for (const t of tasks) {
    if (!t || typeof t !== 'object') throw new Error('Invalid task entry');
    if (seenIds.has(t.id)) throw new Error(`Duplicate task id: ${t.id}`);
    seenIds.add(t.id);

    if (!Array.isArray(t.team0) || t.team0.length !== 4) {
      throw new Error(`Task ${t.id} team0 must have 4 weapons`);
    }
    if (!Array.isArray(t.team1) || t.team1.length !== 4) {
      throw new Error(`Task ${t.id} team1 must have 4 weapons`);
    }
    if (!Number.isSafeInteger(t.seed) || t.seed <= 0) {
      throw new Error(`Task ${t.id} has invalid non-positive seed: ${t.seed}`);
    }
    // "native:<id>" names an original-source stage loaded from native-prebuilt/.
    if (!FALLBACK_LAYOUTS.includes(t.stage) && (typeof t.stage !== 'string' || !/^native:[a-z0-9]+$/.test(t.stage))) {
      throw new Error(`Task ${t.id} has unknown stage: ${t.stage}`);
    }
    if (t.flip !== 0 && t.flip !== 1) {
      throw new Error(`Task ${t.id} has invalid flip: ${t.flip}`);
    }
    if (t.cohort === 'catalog66' || t.cohort === 'catalog') {
      if (new Set([...t.team0, ...t.team1]).size !== 8) {
        throw new Error(`Task ${t.id} catalog match must use 8 distinct weapons`);
      }
    }

    if (!blocks.has(t.blockId)) blocks.set(t.blockId, []);
    blocks.get(t.blockId).push(t);
  }

  const seenSeedsInSplit = new Map();
  for (const [blockId, pair] of blocks.entries()) {
    if (pair.length !== 2) {
      throw new Error(`Block ${blockId} must contain exactly 2 side-swapped tasks, got ${pair.length}`);
    }
    const f0 = pair.find((x) => x.flip === 0);
    const f1 = pair.find((x) => x.flip === 1);
    if (!f0 || !f1) {
      throw new Error(`Block ${blockId} missing flip 0 or flip 1`);
    }
    if (f0.seed !== f1.seed) {
      throw new Error(`Block ${blockId} side-swap seed mismatch: ${f0.seed} !== ${f1.seed}`);
    }
    if (f0.stage !== f1.stage) {
      throw new Error(`Block ${blockId} side-swap stage mismatch: ${f0.stage} !== ${f1.stage}`);
    }
    if (f0.mode !== f1.mode) {
      throw new Error(`Block ${blockId} side-swap mode mismatch: ${f0.mode} !== ${f1.mode}`);
    }
    if (f0.durationSec !== f1.durationSec) {
      throw new Error(`Block ${blockId} side-swap durationSec mismatch: ${f0.durationSec} !== ${f1.durationSec}`);
    }
    if (f0.split !== f1.split) {
      throw new Error(`Block ${blockId} side-swap split mismatch: ${f0.split} !== ${f1.split}`);
    }
    if (JSON.stringify(f0.team0) !== JSON.stringify(f1.team1) || JSON.stringify(f0.team1) !== JSON.stringify(f1.team0)) {
      throw new Error(`Block ${blockId} side-swap teams are not mirrored`);
    }
    const splitKey = String(f0.split ?? 'default');
    if (!seenSeedsInSplit.has(splitKey)) seenSeedsInSplit.set(splitKey, new Set());
    const splitSet = seenSeedsInSplit.get(splitKey);
    if (splitSet.has(f0.seed)) {
      throw new Error(`Duplicate seed ${f0.seed} across blocks in split ${splitKey} (blockId=${blockId})`);
    }
    splitSet.add(f0.seed);
    if (f0.split === 'dev' || f0.split === 'holdout') {
      seedsBySplit[f0.split].add(f0.seed);
    }
  }

  for (const s of seedsBySplit.dev) {
    if (seedsBySplit.holdout.has(s)) {
      throw new Error(`Seed collision between dev and holdout splits: ${s}`);
    }
  }

  return {
    ok: true,
    taskCount: tasks.length,
    blockCount: blocks.size,
    devSeedCount: seedsBySplit.dev.size,
    holdoutSeedCount: seedsBySplit.holdout.size,
  };
}
