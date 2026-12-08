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

export const PRE_REGISTERED_CRITERIA = Object.freeze({
  holdoutNamespace: 'holdout-20261208',
  devNamespace: 'dev',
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
    isolation: 'dev split for tuning/triage; holdout-20261208 split for final pass/fail gating.',
  }),
});

function resolveNamespace(split) {
  if (split === 'holdout') return PRE_REGISTERED_CRITERIA.holdoutNamespace;
  if (split === 'dev') return PRE_REGISTERED_CRITERIA.devNamespace;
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

  const namespace = resolveNamespace(split);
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

      for (const flip of [0, 1]) {
        const team0Weak = flip === 0 ? aWeak : bWeak;
        const team1Weak = flip === 0 ? bWeak : aWeak;
        tasks.push({
          id: `${blockId}_f${flip}`,
          blockId,
          mode: 'turf',
          stage,
          seed,
          flip,
          durationSec,
          split,
          cohort: 'weak17',
          team0: ['shooter', 'shooter', team0Weak[0], team0Weak[1]],
          team1: ['shooter', 'shooter', team1Weak[0], team1Weak[1]],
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

  const namespace = resolveNamespace(split);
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
          cohort: 'catalog66',
          team0: flip === 0 ? [...a] : [...bTeam],
          team1: flip === 0 ? [...bTeam] : [...a],
        });
      }
    }
  }

  return tasks;
}

export function buildRankedSchedule({
  split = 'dev',
  durationSec = 90,
  modes = ['zones', 'tower', 'rainmaker', 'clams'],
} = {}) {
  if (!Array.isArray(modes) || modes.length === 0) {
    throw new Error('modes must be a non-empty array');
  }
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    throw new Error(`durationSec must be > 0, got ${durationSec}`);
  }

  const namespace = resolveNamespace(split);
  const repA = ['shooter', 'shooter', 'charger', 's3-roller-wide'];
  const repB = ['shooter', 'shooter', 's3-brush-normal', 's3-stringer-short'];
  const tasks = [];
  let blockIndex = 0;

  for (const mode of modes) {
    for (const stage of FALLBACK_LAYOUTS) {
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
          cohort: 'ranked',
          team0: flip === 0 ? [...repA] : [...repB],
          team1: flip === 0 ? [...repB] : [...repA],
        });
      }
      blockIndex++;
    }
  }

  return tasks;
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
    if (!FALLBACK_LAYOUTS.includes(t.stage)) {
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
