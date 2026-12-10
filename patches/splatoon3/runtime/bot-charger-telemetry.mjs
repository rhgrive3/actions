// Zero-overhead opt-in behavioral telemetry for Charger Bot AI audits (Phase 3).
// Strict zero-impact contract:
//   - When `sink` is null/undefined, every entry point returns immediately (`if (!sink) return;`).
//   - Never calls Math.random or any engine RNG.
//   - Never mutates `actor`, `brain`, `weapon`, `runner`, or `intent`.
//   - All per-slot history is stored inside `sink._slots` (never attached to actor/brain).

export const CHARGE_HIST_LABELS = Object.freeze([
  '[0,0.10)',
  '[0.10,0.25)',
  '[0.25,0.65)',
  '[0.65,0.95)',
  '[0.95,1.00]',
]);

function chargeBinIndex(charge) {
  const c = Number.isFinite(charge) ? charge : 0;
  if (c < 0.10) return 0;
  if (c < 0.25) return 1;
  if (c < 0.65) return 2;
  if (c < 0.95) return 3;
  return 4;
}

function createCounterBucket() {
  return {
    ticks: 0,
    aliveTicks: 0,
    fireIntentTicks: 0,
    chargeTicks: 0,
    canFireNotFiringTicks: 0,
    wastedChargeCount: 0,
    releaseHoldStomped: 0,
    pendingStomped: 0,
    combatRangeHookCancelled: 0,
    outOfRangeCombatTicks: 0,
    detectToAttackLatencySamples: [],
    lowInkTicks: 0,
    inkEmptyTicks: 0,
    squidTicks: 0,
    stallTicks: 0,
    modeSwitches: 0,
    retreatCount: 0,
    reengageCount: 0,
    shotsFired: 0,
    chargeSumAtRelease: 0,
    chargeHist: [0, 0, 0, 0, 0],
    modeTicks: {
      paint: 0,
      fight: 0,
      refill: 0,
      retreat: 0,
      other: 0,
    },
    events: Object.create(null),
  };
}

function createSlotState(slotKey, weaponId) {
  return {
    slotKey,
    weaponId,
    counters: createCounterBucket(),
    // Previous-tick observation state (stored strictly inside sink, never on actor/brain)
    prevCharging: false,
    prevCharge: 0,
    prevCooldown: 0,
    prevPostShot: 0,
    prevRounds: 0,
    prevMode: null,
    hadRetreat: false,
    // Last strictly-seen target position (seeTimer>1); the only position
    // telemetry may use for distance-derived counters (m7 F1 / p4fix).
    lastSeenX: null,
    lastSeenZ: null,
    pendingReleaseCharge: null,
    // Detect-to-attack latency state
    detectTargetRef: null,
    detectElapsedSec: 0,
    detectAwaitingAttack: false,
  };
}

function getOrCreateWeaponBucket(sink, weaponId) {
  const key = typeof weaponId === 'string' && weaponId.length > 0 ? weaponId : 'unknown';
  let bucket = sink.byWeapon.get(key);
  if (!bucket) {
    bucket = createCounterBucket();
    sink.byWeapon.set(key, bucket);
  }
  return bucket;
}

const MAX_LATENCY_SAMPLES = 4096;

function resetSlotTransientState(slot) {
  slot.prevCharging = false;
  slot.prevCharge = 0;
  slot.prevCooldown = 0;
  slot.prevPostShot = 0;
  slot.prevRounds = 0;
  slot.pendingReleaseCharge = null;
  slot.prevMode = null;
  slot.hadRetreat = false;
  slot.lastSeenX = null;
  slot.lastSeenZ = null;
  slot.detectTargetRef = null;
  slot.detectElapsedSec = 0;
  slot.detectAwaitingAttack = false;
}

export function resetChargerTelemetryMatchState(sink) {
  if (!sink || !sink._slots) return;
  for (const slot of sink._slots.values()) {
    resetSlotTransientState(slot);
  }
}

function getOrCreateSlotState(sink, slotKey, weaponId) {
  let slot = sink._slots.get(slotKey);
  if (!slot) {
    slot = createSlotState(slotKey, weaponId);
    sink._slots.set(slotKey, slot);
  } else if (slot.weaponId !== weaponId) {
    slot.weaponId = weaponId;
    resetSlotTransientState(slot);
  }
  return slot;
}

function resolveSlotKey(actor, weaponId) {
  if (actor?.nid !== undefined && actor.nid !== null) return String(actor.nid);
  if (actor?.team !== undefined && actor?.slot !== undefined) return `${actor.team}:${actor.slot}`;
  if (actor?.id !== undefined && actor.id !== null) return `id:${actor.id}`;
  return `weapon:${weaponId}`;
}

function resolveInkFrac(actor) {
  if (!actor) return 1;
  const ink = Number.isFinite(actor.ink) ? actor.ink : 100;
  const inkMax = Number.isFinite(actor.inkMax) && actor.inkMax > 0 ? actor.inkMax : 100;
  return ink / inkMax;
}

function resolveEffectiveRange(weapon, brain) {
  if (brain && typeof brain._range === 'function') {
    const r = brain._range();
    if (Number.isFinite(r) && r > 0) return r;
  }
  if (Number.isFinite(weapon?.rangeMax) && weapon.rangeMax > 0) return weapon.rangeMax;
  if (Number.isFinite(weapon?.range) && weapon.range > 0) return weapon.range;
  return 22;
}

function addShot(slotCounters, weaponCounters, chargeVal) {
  const c = Number.isFinite(chargeVal) ? Math.max(0, Math.min(1, chargeVal)) : 0;
  const bin = chargeBinIndex(c);
  slotCounters.shotsFired++;
  slotCounters.chargeSumAtRelease += c;
  slotCounters.chargeHist[bin]++;
  weaponCounters.shotsFired++;
  weaponCounters.chargeSumAtRelease += c;
  weaponCounters.chargeHist[bin]++;
}

function addWastedCharge(slotCounters, weaponCounters) {
  slotCounters.wastedChargeCount++;
  weaponCounters.wastedChargeCount++;
}

/**
 * Creates a fresh opt-in telemetry sink.
 * Pass `null` or `undefined` to disable telemetry with zero overhead.
 */
export function createChargerTelemetrySink() {
  return {
    byWeapon: new Map(),
    _slots: new Map(),
    globalEvents: Object.create(null),
  };
}

/**
 * Records a custom named event (e.g., 'combatRangeHookCancelled', 'releaseHoldStomped', 'pendingStomped').
 * Zero overhead when `sink` is falsy.
 */
export function recordChargerTelemetryEvent(sink, weaponId, eventName, count = 1) {
  if (!sink) return;
  if (typeof eventName !== 'string' || eventName.length === 0) return;
  const delta = Number.isFinite(count) ? count : 1;
  if (delta === 0) return;

  const wBucket = getOrCreateWeaponBucket(sink, weaponId);
  wBucket.events[eventName] = (wBucket.events[eventName] || 0) + delta;
  sink.globalEvents[eventName] = (sink.globalEvents[eventName] || 0) + delta;

  if (
    eventName === 'combatRangeHookCancelled' ||
    eventName === 'releaseHoldStomped' ||
    eventName === 'pendingStomped' ||
    eventName === 'wastedChargeCount'
  ) {
    wBucket[eventName] += delta;
  }
}

/**
 * Records one simulation tick of pure behavioral observation for an actor.
 * Strictly read-only on all actor/brain/weapon/runner/intent inputs.
 */
export function recordChargerTelemetryTick(sink, actor, brain, weapon, runner, intent, dt) {
  if (!sink) return;
  if (!actor) return;

  const w = weapon || actor.weapon || null;
  const wr = runner || actor.weaponRunner || null;
  const it = intent || actor.intent || null;
  const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 1 / 60;
  const weaponId = typeof w?.id === 'string' && w.id.length > 0 ? w.id : 'unknown';
  const slotKey = resolveSlotKey(actor, weaponId);

  const slot = getOrCreateSlotState(sink, slotKey, weaponId);
  const sc = slot.counters;
  const wc = getOrCreateWeaponBucket(sink, weaponId);

  sc.ticks++;
  wc.ticks++;

  const alive = actor.alive !== false;
  if (!alive) {
    // Finalize any pending 1-tick legacy release as wasted if actor died before firing
    if (slot.pendingReleaseCharge !== null) {
      if (slot.pendingReleaseCharge > 0.15) addWastedCharge(sc, wc);
      slot.pendingReleaseCharge = null;
    }
    slot.prevCharging = false;
    slot.prevCharge = 0;
    slot.prevCooldown = 0;
    slot.prevPostShot = 0;
    slot.prevRounds = 0;
    slot.prevMode = null;
    slot.hadRetreat = false;
    slot.detectTargetRef = null;
    slot.detectElapsedSec = 0;
    slot.detectAwaitingAttack = false;
    return;
  }

  sc.aliveTicks++;
  wc.aliveTicks++;

  const fire = Boolean(it?.fire);
  const squid = Boolean(it?.squid) || actor.form === 'squid';
  const charging = Boolean(wr?.charging);
  const charge = Number.isFinite(wr?.charge) ? wr.charge : 0;
  const cooldown = Number.isFinite(wr?.cooldown) ? wr.cooldown : 0;
  const postShot = Number.isFinite(wr?.s3ChargerPostShot) ? wr.s3ChargerPostShot : 0;
  const rounds = Number.isFinite(wr?.catalogState?.rounds) ? wr.catalogState.rounds : 0;
  const inkFrac = resolveInkFrac(actor);
  const mode = typeof brain?.mode === 'string' ? brain.mode : 'other';
  const enemyVisible = Boolean(brain?.target && (brain.seeTimer === undefined || brain.seeTimer > 0));
  // Track the last strictly-seen target position; distance-derived counters
  // below must use this tracked position, never the live target pos (m7 F1).
  if (brain?.target?.pos && (brain.seeTimer === undefined || brain.seeTimer > 1) &&
      Number.isFinite(brain.target.pos.x) && Number.isFinite(brain.target.pos.z)) {
    slot.lastSeenX = brain.target.pos.x;
    slot.lastSeenZ = brain.target.pos.z;
  }

  if (fire) {
    sc.fireIntentTicks++;
    wc.fireIntentTicks++;
  }
  if (charging) {
    sc.chargeTicks++;
    wc.chargeTicks++;
  }
  if (squid) {
    sc.squidTicks++;
    wc.squidTicks++;
  }
  if (inkFrac < 0.20) {
    sc.lowInkTicks++;
    wc.lowInkTicks++;
  }
  if (inkFrac <= 0.05) {
    sc.inkEmptyTicks++;
    wc.inkEmptyTicks++;
  }

  // Mode shares & transitions (modeSwitches, retreatCount, reengageCount)
  const modeKey = mode === 'paint' || mode === 'fight' || mode === 'refill' || mode === 'retreat' ? mode : 'other';
  sc.modeTicks[modeKey]++;
  wc.modeTicks[modeKey]++;
  if (slot.prevMode !== null && slot.prevMode !== mode) {
    sc.modeSwitches++;
    wc.modeSwitches++;
    if (mode === 'retreat') {
      sc.retreatCount++;
      wc.retreatCount++;
      slot.hadRetreat = true;
    } else if (mode === 'fight' && (slot.prevMode === 'retreat' || slot.hadRetreat)) {
      sc.reengageCount++;
      wc.reengageCount++;
      slot.hadRetreat = false;
    }
  }
  slot.prevMode = mode;

  // Release-hold / pending stomped by squid intent
  if (wr?.s3ReleaseHold && Boolean(it?.squid)) {
    sc.releaseHoldStomped++;
    wc.releaseHoldStomped++;
  }
  if (wr?.catalogState?.pending && Boolean(it?.squid)) {
    sc.pendingStomped++;
    wc.pendingStomped++;
  }

  // Can fire yet not firing (human form, sufficient ink, enemy visible or painting, no cooldown/charge)
  const canFire = !squid && !actor.superJumpState && !actor.climbing && inkFrac >= 0.20 && cooldown <= 1e-6 && !charging;
  if (canFire && !fire && (enemyVisible || mode === 'paint')) {
    sc.canFireNotFiringTicks++;
    wc.canFireNotFiringTicks++;
  }

  // Movement stall (speed < 0.3 m/s while alive, non-charging, non-squid)
  const vx = Number.isFinite(actor.vel?.x) ? actor.vel.x : 0;
  const vz = Number.isFinite(actor.vel?.z) ? actor.vel.z : 0;
  const speed = Math.hypot(vx, vz);
  if (speed < 0.3 && !charging && !squid) {
    sc.stallTicks++;
    wc.stallTicks++;
  }

  // Out-of-range combat ticks
  let inCombatRange = false;
  if (enemyVisible && slot.lastSeenX !== null && actor.pos) {
    const dx = slot.lastSeenX - actor.pos.x;
    const dz = slot.lastSeenZ - actor.pos.z;
    const dist = Math.hypot(dx, dz);
    if (Number.isFinite(dist)) {
      const effRange = resolveEffectiveRange(w, brain);
      if (dist > effRange) {
        sc.outOfRangeCombatTicks++;
        wc.outOfRangeCombatTicks++;
      } else {
        inCombatRange = true;
      }
    }
  }

  // Shot release & wasted charge tracking (supports catalog immediate release, R-PEN rounds, and 1-tick legacy s3ReleaseHold)
  let firedThisTick = false;

  // 1. Resolve pending 1-tick legacy release from prior tick
  if (slot.pendingReleaseCharge !== null) {
    const legacyFired = (postShot > slot.prevPostShot + 1e-4) || (cooldown > slot.prevCooldown + 1e-4);
    if (legacyFired) {
      addShot(sc, wc, slot.pendingReleaseCharge);
      firedThisTick = true;
    } else if (slot.pendingReleaseCharge > 0.15) {
      addWastedCharge(sc, wc);
    }
    slot.pendingReleaseCharge = null;
  }

  // 2. R-PEN / buffered rounds consumption (distinguish real shot vs squid/sub/special magazine cancel)
  if (rounds < slot.prevRounds) {
    const roundShot = (cooldown > slot.prevCooldown + 1e-4) || (postShot > slot.prevPostShot + 1e-4);
    if (roundShot) {
      addShot(sc, wc, 1.0);
      firedThisTick = true;
    } else {
      addWastedCharge(sc, wc);
    }
  }

  // 3. Charge-end transition
  if (slot.prevCharging && !charging) {
    const immediateShot = (postShot > slot.prevPostShot + 1e-4) || (cooldown > slot.prevCooldown + 1e-4);
    const loadedMagazine = rounds > slot.prevRounds;
    if (immediateShot) {
      addShot(sc, wc, slot.prevCharge);
      firedThisTick = true;
    } else if (loadedMagazine) {
      // Magazine load completed cleanly (shots counted as rounds are fired)
    } else if (!w?.catalogRecord && (wr?.s3ReleaseHold || (wr?.firingT || 0) > 0.2)) {
      // Legacy charger 1-tick delayed release: confirm on next tick
      slot.pendingReleaseCharge = slot.prevCharge;
    } else if (slot.prevCharge > 0.15) {
      addWastedCharge(sc, wc);
    }
  }

  // Detect-to-attack latency (target acquisition -> first shot or attack fire onset)
  if (enemyVisible && brain?.target) {
    if (slot.detectTargetRef !== brain.target) {
      slot.detectTargetRef = brain.target;
      slot.detectElapsedSec = 0;
      slot.detectAwaitingAttack = true;
    } else if (slot.detectAwaitingAttack) {
      slot.detectElapsedSec += safeDt;
    }
    if (slot.detectAwaitingAttack && (firedThisTick || (fire && inCombatRange && !charging))) {
      if (sc.detectToAttackLatencySamples.length < MAX_LATENCY_SAMPLES) {
        sc.detectToAttackLatencySamples.push(slot.detectElapsedSec);
      }
      if (wc.detectToAttackLatencySamples.length < MAX_LATENCY_SAMPLES) {
        wc.detectToAttackLatencySamples.push(slot.detectElapsedSec);
      }
      slot.detectAwaitingAttack = false;
    }
  } else {
    slot.detectTargetRef = null;
    slot.detectElapsedSec = 0;
    slot.detectAwaitingAttack = false;
  }

  slot.prevCharging = charging;
  slot.prevCharge = charge;
  slot.prevCooldown = cooldown;
  slot.prevPostShot = postShot;
  slot.prevRounds = rounds;
}

function summarizeBucket(b) {
  const alive = Math.max(1, b.aliveTicks);
  const samples = b.detectToAttackLatencySamples;
  let latMean = 0;
  let latP50 = 0;
  if (samples.length > 0) {
    let sum = 0;
    for (let i = 0; i < samples.length; i++) sum += samples[i];
    latMean = sum / samples.length;
    const sorted = samples.slice().sort((a, c) => a - c);
    const mid = Math.floor(sorted.length / 2);
    latP50 = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }
  return {
    ticks: b.ticks,
    aliveTicks: b.aliveTicks,
    fireRate: b.fireIntentTicks / alive,
    chargeTimeFrac: b.chargeTicks / alive,
    canFireNotFiringTicks: b.canFireNotFiringTicks,
    canFireNotFiringFrac: b.canFireNotFiringTicks / alive,
    wastedChargeCount: b.wastedChargeCount,
    releaseHoldStomped: b.releaseHoldStomped,
    pendingStomped: b.pendingStomped,
    combatRangeHookCancelled: b.combatRangeHookCancelled,
    outOfRangeCombatTicks: b.outOfRangeCombatTicks,
    outOfRangeCombatFrac: b.outOfRangeCombatTicks / alive,
    detectToAttackLatency: {
      count: samples.length,
      meanSec: latMean,
      p50Sec: latP50,
    },
    lowInkTicks: b.lowInkTicks,
    lowInkFrac: b.lowInkTicks / alive,
    inkEmptyTicks: b.inkEmptyTicks,
    inkEmptyFrac: b.inkEmptyTicks / alive,
    squidTicks: b.squidTicks,
    squidFrac: b.squidTicks / alive,
    stallTicks: b.stallTicks,
    stallFrac: b.stallTicks / alive,
    modeSwitches: b.modeSwitches,
    retreatCount: b.retreatCount,
    reengageCount: b.reengageCount,
    modeShares: {
      paint: b.modeTicks.paint / alive,
      fight: b.modeTicks.fight / alive,
      refill: b.modeTicks.refill / alive,
      retreat: b.modeTicks.retreat / alive,
      other: b.modeTicks.other / alive,
    },
    shotsFired: b.shotsFired,
    avgChargeAtRelease: b.shotsFired > 0 ? b.chargeSumAtRelease / b.shotsFired : 0,
    chargeHist: b.chargeHist.slice(),
    chargeHistLabels: CHARGE_HIST_LABELS,
    events: { ...b.events },
  };
}

/**
 * Produces a serializable per-weapon and per-slot summary from a telemetry sink.
 */
export function summarizeChargerTelemetry(sink) {
  if (!sink) {
    return { byWeapon: {}, bySlot: {}, globalEvents: {} };
  }
  const byWeapon = {};
  for (const [weaponId, bucket] of sink.byWeapon.entries()) {
    byWeapon[weaponId] = summarizeBucket(bucket);
  }
  const bySlot = {};
  for (const [slotKey, slot] of sink._slots.entries()) {
    bySlot[slotKey] = {
      weaponId: slot.weaponId,
      ...summarizeBucket(slot.counters),
    };
  }
  return {
    byWeapon,
    bySlot,
    globalEvents: { ...sink.globalEvents },
  };
}
