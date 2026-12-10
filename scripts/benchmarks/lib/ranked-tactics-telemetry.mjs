// Opt-in, low-allocation telemetry for 4v4 Ranked Tactics validation.
// Zero-mutation, zero-PRNG, zero-Three.js-allocation read-only observer.
// Never instantiate when --trace is false.

const STEP = 1 / 60;
const SAMPLE_INTERVAL_TICKS = 15; // 0.25s at 60Hz
const CLUMP_DIST_SQ = 4.5 * 4.5;
const GOAL_SAME_DIST_SQ = 3.0 * 3.0;

const KNOWN_ROLES = [
  'OBJECTIVE_PRIMARY',
  'VANGUARD_ESCORT',
  'FLANK_PRESSURE',
  'ANCHOR_DEFEND',
];

const KNOWN_SWITCH_REASONS = [
  'timer',
  'ally-delta',
  'objective-shift',
  'overtime',
  'crisis',
];

function round2(n) { return Math.round(n * 100) / 100; }
function round4(n) { return Math.round(n * 10000) / 10000; }

function goalPosOf(brain) {
  if (brain?.mode !== 'ranked') return null;
  const g = brain?._rankedGoalPos;
  if (g && Number.isFinite(g.x) && Number.isFinite(g.z)) return g;
  return null;
}

export function createRankedTacticsTracer({ actors = [], brains = [], G, onEvent, mode = 'zones', durationSec = 90 } = {}) {
  const nActors = actors.length;
  const actorMap = new Map();
  const states = [];

  for (let i = 0; i < nActors; i++) {
    const a = actors[i];
    if (!a) continue;
    const b = brains[i] || a.bot || null;
    const st = {
      actor: a,
      brain: b,
      team: a.team ?? 0,
      slot: a.slot ?? i,
      weaponId: a.weaponId || a.weapon?.id || 'unknown',
      prevRole: b?._rankedRole || 'UNASSIGNED',
      roleSwitches: 0,
      switchReasons: {
        timer: 0,
        'ally-delta': 0,
        'objective-shift': 0,
        overtime: 0,
        crisis: 0,
        other: 0,
      },
      roleTicks: {
        OBJECTIVE_PRIMARY: 0,
        VANGUARD_ESCORT: 0,
        FLANK_PRESSURE: 0,
        ANCHOR_DEFEND: 0,
        UNASSIGNED: 0,
      },
      sampleCount: 0,
      walkingSamples: 0,
      firingSamples: 0,
      swimmingSamples: 0,
      stalledSamples: 0,
      ridingSamples: 0,
      prevSampleX: a.pos?.x || 0,
      prevSampleZ: a.pos?.z || 0,
      combatDeaths: 0,
      nonCombatDeaths: 0,
      towerRiderTicks: 0,
      rainmakerCarryTicks: 0,
    };
    actorMap.set(a, st);
    states.push(st);
  }

  const teamStats = [0, 1].map(() => ({
    sampleTicks: 0,
    roleOverlapSamples: 0,
    nonFocusClumpOpportunities: 0,
    nonFocusClumpSamples: 0,
    focusClumpOpportunities: 0,
    focusClumpSamples: 0,
  }));

  const rankedEventCounts = {
    zoneCapture: 0,
    towerCapture: 0,
    rainmakerPop: 0,
    rainmakerPickup: 0,
    rainmakerShot: 0,
    rainmakerDrop: 0,
    rainmakerFallDrop: 0,
    rainmakerTimeoutDrop: 0,
    checkpoint: 0,
    clamPickup: 0,
    clamPowerCreate: 0,
    clamThrow: 0,
    clamPass: 0,
    clamScore: 0,
    clamBasketOpen: 0,
    clamMiss: 0,
  };

  let unsubs = [];
  let totalTicksObserved = 0;

  function attach() {
    if (typeof onEvent !== 'function') return () => {};
    detach();
    const u1 = onEvent('splatted', (ev) => {
      const victim = ev?.victim ? actorMap.get(ev.victim) : null;
      if (!victim) return;
      const att = ev?.attacker;
      if (att && att !== ev.victim && att.team !== ev.victim.team) {
        victim.combatDeaths++;
      } else {
        victim.nonCombatDeaths++;
      }
    });
    unsubs = [u1].filter((fn) => typeof fn === 'function');
    return detach;
  }

  function detach() {
    for (let i = 0; i < unsubs.length; i++) unsubs[i]();
    unsubs = [];
  }

  function onRankedEvents(events) {
    if (!Array.isArray(events) || events.length === 0) return;
    for (let i = 0; i < events.length; i++) {
      const e = events[i];
      if (!e || typeof e.kind !== 'string') continue;
      switch (e.kind) {
        case 'zone-capture': rankedEventCounts.zoneCapture++; break;
        case 'tower-capture': rankedEventCounts.towerCapture++; break;
        case 'rainmaker-pop': rankedEventCounts.rainmakerPop++; break;
        case 'rainmaker-pickup': rankedEventCounts.rainmakerPickup++; break;
        case 'rainmaker-shot': rankedEventCounts.rainmakerShot++; break;
        case 'rainmaker-drop':
          rankedEventCounts.rainmakerDrop++;
          if (e.reason === 'fall') rankedEventCounts.rainmakerFallDrop++;
          else if (e.reason === 'timeout') rankedEventCounts.rainmakerTimeoutDrop++;
          break;
        case 'checkpoint': rankedEventCounts.checkpoint++; break;
        case 'clam-pickup': rankedEventCounts.clamPickup++; break;
        case 'clam-power-create': rankedEventCounts.clamPowerCreate++; break;
        case 'clam-throw': rankedEventCounts.clamThrow++; break;
        case 'clam-pass': rankedEventCounts.clamPass++; break;
        case 'clam-score': rankedEventCounts.clamScore++; break;
        case 'clam-barrier-open':
        case 'clam-basket-open':
          rankedEventCounts.clamBasketOpen++;
          break;
        case 'clam-goal-blocked':
        case 'clam-miss':
        case 'clam-collision':
        case 'clam-wall-bounce':
          rankedEventCounts.clamMiss++;
          break;
        default: break;
      }
    }
  }

  function afterTick(tick) {
    totalTicksObserved++;
    const engine = G?.match?.ranked;
    const world = G?.match?.rankedWorld;
    const towerBlockId = world?.towerBlockId ?? -1;
    const rmCarrierId = mode === 'rainmaker' ? (engine?.rule?.state?.carrier ?? null) : null;

    // Lightweight per-tick role switch & objective occupancy tracking (zero alloc)
    for (let i = 0; i < states.length; i++) {
      const st = states[i];
      const a = st.actor;
      const b = st.brain || a.bot;
      if (!a.alive) {
        st.prevRole = 'UNASSIGNED';
        continue;
      }
      const role = b?._rankedRole || 'UNASSIGNED';
      if (role !== st.prevRole && st.prevRole !== 'UNASSIGNED' && role !== 'UNASSIGNED') {
        st.roleSwitches++;
        const reason = b?._rankedRoleSwitchReason || 'other';
        if (KNOWN_SWITCH_REASONS.includes(reason)) st.switchReasons[reason]++;
        else st.switchReasons.other++;
      }
      st.prevRole = role;
      if (Object.prototype.hasOwnProperty.call(st.roleTicks, role)) {
        st.roleTicks[role]++;
      } else {
        st.roleTicks.UNASSIGNED++;
      }

      if (mode === 'tower' && towerBlockId >= 0 && a.grounded && a.ground?.hit && a.ground.block === towerBlockId) {
        st.towerRiderTicks++;
      }
      if (rmCarrierId !== null && String(a.nid ?? `${a.team}:${a.slot}`) === String(rmCarrierId)) {
        st.rainmakerCarryTicks++;
      }
    }

    // 0.25s (15-tick) sampled movement, role overlap, and true clumping metrics
    if (tick % SAMPLE_INTERVAL_TICKS !== 0) return;

    const sampleWindowSec = SAMPLE_INTERVAL_TICKS * STEP;
    for (let i = 0; i < states.length; i++) {
      const st = states[i];
      const a = st.actor;
      const px = a.pos?.x || 0;
      const pz = a.pos?.z || 0;
      const dist = Math.hypot(px - st.prevSampleX, pz - st.prevSampleZ);
      st.prevSampleX = px;
      st.prevSampleZ = pz;
      if (!a.alive) continue;

      const speed = dist / sampleWindowSec;
      const riding = mode === 'tower' && towerBlockId >= 0 && a.grounded && a.ground?.hit && a.ground.block === towerBlockId;
      const it = a.intent;
      const firing = Boolean(it?.fire);
      const swimming = Boolean(it?.squid || a.form === 'squid') && !firing;
      const stalled = speed < 0.35 && !riding && !a.superJumpState;
      const walking = !swimming && !firing && speed > 0.5;

      st.sampleCount++;
      if (riding) st.ridingSamples++;
      if (stalled) st.stalledSamples++;
      if (firing) st.firingSamples++;
      else if (swimming) st.swimmingSamples++;
      else if (walking) st.walkingSamples++;
    }

    // Team-level role overlap and true clumping
    for (let team = 0; team < 2; team++) {
      const ts = teamStats[team];
      ts.sampleTicks++;

      let objCount = 0;
      let vanCount = 0;
      let flkCount = 0;
      let ancCount = 0;
      let focusActive = false;
      let hasAlivePair = false;
      let pairClumped = false;

      for (let i = 0; i < states.length; i++) {
        const s1 = states[i];
        if (s1.team !== team || !s1.actor.alive) continue;
        const r1 = s1.brain?._rankedRole || 'UNASSIGNED';
        if (s1.brain?._rankedFocusMode === true) focusActive = true;
        if (r1 === 'OBJECTIVE_PRIMARY') objCount++;
        else if (r1 === 'VANGUARD_ESCORT') vanCount++;
        else if (r1 === 'FLANK_PRESSURE') flkCount++;
        else if (r1 === 'ANCHOR_DEFEND') ancCount++;

        for (let j = i + 1; j < states.length; j++) {
          const s2 = states[j];
          if (s2.team !== team || !s2.actor.alive) continue;
          hasAlivePair = true;
          const dx = (s1.actor.pos?.x || 0) - (s2.actor.pos?.x || 0);
          const dz = (s1.actor.pos?.z || 0) - (s2.actor.pos?.z || 0);
          if (dx * dx + dz * dz < CLUMP_DIST_SQ) {
            const g1 = goalPosOf(s1.brain);
            const g2 = goalPosOf(s2.brain);
            const sameRole = r1 !== 'UNASSIGNED' && r1 === (s2.brain?._rankedRole || 'UNASSIGNED');
            const sameGoal = Boolean(g1 && g2 && ((g1.x - g2.x) ** 2 + (g1.z - g2.z) ** 2 < GOAL_SAME_DIST_SQ));
            if (sameRole || sameGoal) pairClumped = true;
          }
        }
      }

      if (objCount >= 2 || vanCount >= 2 || flkCount >= 2 || ancCount >= 2) {
        ts.roleOverlapSamples++;
      }
      if (hasAlivePair) {
        if (focusActive) {
          ts.focusClumpOpportunities++;
          if (pairClumped) ts.focusClumpSamples++;
        } else {
          ts.nonFocusClumpOpportunities++;
          if (pairClumped) ts.nonFocusClumpSamples++;
        }
      }
    }
  }

  function finalize() {
    detach();
    const matchMin = Math.max(1 / 60, (totalTicksObserved * STEP) / 60);

    const roleTickTotals = {
      OBJECTIVE_PRIMARY: 0,
      VANGUARD_ESCORT: 0,
      FLANK_PRESSURE: 0,
      ANCHOR_DEFEND: 0,
      UNASSIGNED: 0,
    };
    const switchReasonsTotal = {
      timer: 0,
      'ally-delta': 0,
      'objective-shift': 0,
      overtime: 0,
      crisis: 0,
      other: 0,
    };
    let totalSwitches = 0;
    let totalSamples = 0;
    let walkSum = 0;
    let fireSum = 0;
    let swimSum = 0;
    let stallSum = 0;
    let rideSum = 0;
    let combatDeaths = 0;
    let nonCombatDeaths = 0;
    let towerRiderTicks = 0;
    let rainmakerCarryTicks = 0;

    const perActor = states.map((st) => {
      for (const k of Object.keys(roleTickTotals)) roleTickTotals[k] += st.roleTicks[k];
      for (const k of Object.keys(switchReasonsTotal)) switchReasonsTotal[k] += st.switchReasons[k];
      totalSwitches += st.roleSwitches;
      totalSamples += st.sampleCount;
      walkSum += st.walkingSamples;
      fireSum += st.firingSamples;
      swimSum += st.swimmingSamples;
      stallSum += st.stalledSamples;
      rideSum += st.ridingSamples;
      combatDeaths += st.combatDeaths;
      nonCombatDeaths += st.nonCombatDeaths;
      towerRiderTicks += st.towerRiderTicks;
      rainmakerCarryTicks += st.rainmakerCarryTicks;

      const sN = Math.max(1, st.sampleCount);
      return {
        team: st.team,
        slot: st.slot,
        weaponId: st.weaponId,
        roleSwitchesPerMin: round2(st.roleSwitches / matchMin),
        switchReasons: { ...st.switchReasons },
        walkingRate: round4(st.walkingSamples / sN),
        firingRate: round4(st.firingSamples / sN),
        swimmingRate: round4(st.swimmingSamples / sN),
        stallRate: round4(st.stalledSamples / sN),
        combatDeaths: st.combatDeaths,
        nonCombatDeaths: st.nonCombatDeaths,
        towerRiderTicks: st.towerRiderTicks,
        rainmakerCarryTicks: st.rainmakerCarryTicks,
      };
    });

    const roleSum = Math.max(1, Object.values(roleTickTotals).reduce((a, b) => a + b, 0));
    const roleShare = {};
    for (const k of [...KNOWN_ROLES, 'UNASSIGNED']) {
      roleShare[k] = round4(roleTickTotals[k] / roleSum);
    }

    const totalSamplesDenom = Math.max(1, totalSamples);
    const ts0 = teamStats[0];
    const ts1 = teamStats[1];
    const teamSampleDenom = Math.max(1, ts0.sampleTicks + ts1.sampleTicks);
    const nonFocusDenom = Math.max(1, ts0.nonFocusClumpOpportunities + ts1.nonFocusClumpOpportunities);
    const focusDenom = Math.max(1, ts0.focusClumpOpportunities + ts1.focusClumpOpportunities);

    return {
      schema: 1,
      totalTicksObserved,
      roleDistribution: roleShare,
      teamRoleOverlapRate: round4((ts0.roleOverlapSamples + ts1.roleOverlapSamples) / teamSampleDenom),
      nonFocusClumpRate: round4((ts0.nonFocusClumpSamples + ts1.nonFocusClumpSamples) / nonFocusDenom),
      focusClumpRate: (ts0.focusClumpOpportunities + ts1.focusClumpOpportunities) > 0
        ? round4((ts0.focusClumpSamples + ts1.focusClumpSamples) / focusDenom)
        : null,
      roleSwitchesPerMinPerBot: round2(totalSwitches / (Math.max(1, states.length) * matchMin)),
      switchReasonTotals: switchReasonsTotal,
      timerSwitchShare: totalSwitches > 0 ? round4(switchReasonsTotal.timer / totalSwitches) : 0,
      movementRates: {
        walkingRate: round4(walkSum / totalSamplesDenom),
        firingRate: round4(fireSum / totalSamplesDenom),
        swimmingRate: round4(swimSum / totalSamplesDenom),
        stallRate: round4(stallSum / totalSamplesDenom),
        ridingRate: round4(rideSum / totalSamplesDenom),
      },
      deathBreakdown: {
        combatDeaths,
        nonCombatDeaths,
      },
      objectiveOccupancy: {
        towerRiderTicks,
        rainmakerCarryTicks,
      },
      rankedEvents: { ...rankedEventCounts },
      actors: perActor,
    };
  }

  return {
    attach,
    detach,
    onRankedEvents,
    afterTick,
    finalize,
  };
}
