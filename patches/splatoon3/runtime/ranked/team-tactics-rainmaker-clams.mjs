// Rainmaker & Clams tactical role plans for team-tactics.mjs.
// Uses strictly legal information: navCache, paint/geometry, weapon metadata,
// own-team state, visible/last-seen threats (via caller), and rule-public
// objective markers (Rainmaker carrier/barrier, Clams Power Clam markers).

const finite = (n, fallback = 0) => (Number.isFinite(n) ? n : fallback);

function pos3(value) {
  if (Array.isArray(value) && value.length >= 3
    && Number.isFinite(value[0]) && Number.isFinite(value[1]) && Number.isFinite(value[2])) {
    return [value[0], value[1], value[2]];
  }
  if (value && Number.isFinite(value.x) && Number.isFinite(value.y) && Number.isFinite(value.z)) {
    return [value.x, value.y, value.z];
  }
  return null;
}

function actorId(actor) {
  if (actor?.id != null) return String(actor.id);
  return String(actor?.nid ?? `${actor?.team ?? 0}:${actor?.slot ?? 0}`);
}

function distXZ(a, b) {
  if (!a || !b) return Infinity;
  return Math.hypot(a[0] - b[0], a[2] - b[2]);
}

function dist3(a, b) {
  if (!a || !b) return Infinity;
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function dirXZ(from, to) {
  if (!from || !to) return [0, 0, 1];
  const dx = to[0] - from[0];
  const dz = to[2] - from[2];
  const len = Math.hypot(dx, dz);
  return len > 1e-4 ? [dx / len, 0, dz / len] : [0, 0, 1];
}

function lerpXZ(a, b, t) {
  if (!a) return b;
  if (!b) return a;
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

function pushUsed(usedPositions, p) {
  if (p) usedPositions.push(p);
  return p;
}

function resolveRainmakerObjective(rule, state, team, fromPos) {
  const passed = !!state?.checkpoint?.passed?.[team];
  const checkpoints = rule?.checkpoints?.[team];
  if (!passed && Array.isArray(checkpoints) && checkpoints.length > 0) {
    let best = null;
    let bestDist = Infinity;
    for (const cp of checkpoints) {
      const p = pos3(cp);
      if (!p) continue;
      const d = fromPos ? dist3(fromPos, p) : 0;
      if (d < bestDist) {
        bestDist = d;
        best = p;
      }
    }
    if (best) return best;
  }
  return pos3(rule?.goals?.[team]) || pos3(state?.pos);
}

// ============================================================================
// Rainmaker Tactical Plan
// ============================================================================
export function getRainmakerPlan(ctx) {
  const { team, engine, rule, state, frame, navCache, weaponMeta, ROLES } = ctx;
  const enemyTeam = 1 - team;
  const rmPos = pos3(state?.pos) || pos3(rule?.center) || [0, 0, 0];
  const barrier = state?.barrier || {};
  const barrierActive = barrier.active === true;
  const carrierId = state?.carrier ?? null;
  const carrierTeam = state?.carrierTeam ?? null;
  const allyCarrying = carrierId !== null && carrierTeam === team;
  const enemyCarrying = carrierId !== null && carrierTeam === enemyTeam;

  const ownGoal = pos3(rule?.goals?.[team] || engine?.stage?.rainmaker?.goals?.[team]);       // Enemy pedestal (our attack target)
  const defendGoal = pos3(rule?.goals?.[enemyTeam] || engine?.stage?.rainmaker?.goals?.[enemyTeam]); // Own pedestal (our defense target)
  const ownCount = finite(engine?.counts?.[team], 100);
  const enemyCount = finite(engine?.counts?.[enemyTeam], 100);
  const isOvertime = !!state?.overtime?.active || !!engine?.overtime;

  // 1. Barrier active phase
  if (barrierActive) {
    const enemyWinningBarrier = barrier.team === enemyTeam && finite(barrier.health, 1000) < 350;
    const focusMode = isOvertime || enemyCount <= 25 || (barrier.team === team && finite(barrier.health, 1000) < 350);
    const slots = [
      { role: ROLES.OBJECTIVE_PRIMARY, tag: 'barrier-break', slotIndex: 0 },
      { role: ROLES.OBJECTIVE_PRIMARY, tag: 'barrier-break', slotIndex: 1 },
      { role: ROLES.VANGUARD_ESCORT, tag: 'barrier-skirmish', slotIndex: 2 },
      { role: ROLES.ANCHOR_DEFEND, tag: 'barrier-anchor', slotIndex: 3 },
    ];

    return {
      slots,
      focusMode,
      scoreBonus(actor, slot) {
        const wm = weaponMeta?.(actor) || {};
        if (slot.role === ROLES.ANCHOR_DEFEND) {
          if (wm.isAnchor) return 28;
          if (finite(wm.range, 10) >= 8) return 12;
          return -15;
        }
        if (slot.role === ROLES.OBJECTIVE_PRIMARY) {
          if (wm.isAnchor) return -22;
          if (wm.isShortRange || wm.family === 'splatling' || wm.family === 'shooter') return 15;
          return 4;
        }
        if (slot.role === ROLES.VANGUARD_ESCORT) {
          if (wm.isAnchor) return -12;
          if (wm.isShortRange || wm.isSupport) return 14;
          return 2;
        }
        return 0;
      },
      buildGoal(actor, slot, slotIdx, baseGoal, planState) {
        const used = planState.usedPositions || (planState.usedPositions = []);
        const wm = weaponMeta?.(actor) || {};
        const range = Math.max(5, finite(wm.range, 12));
        const axisToOwn = dirXZ(rmPos, defendGoal || rmPos);
        const axisToEnemy = dirXZ(rmPos, ownGoal || rmPos);
        const sideSign = slotIdx % 2 === 0 ? 1 : -1;

        // If enemy is about to pop the barrier (POP_RADIUS=7, POP_DAMAGE=900):
        // long-range weapons (range >= 7.5) keep shooting barrier safely from >= 8.2m,
        // while short-range weapons pull back outside blast radius.
        if (enemyWinningBarrier) {
          const safeMinR = 8.2;
          const actorPos = pos3(actor?.pos);
          const insideBlast = actorPos ? distXZ(actorPos, rmPos) < safeMinR : false;
          const canSafeShoot = !insideBlast && range * 0.80 >= safeMinR;
          const safeMaxR = canSafeShoot ? Math.max(safeMinR + 1.2, range * 0.80) : 12.0;
          const chosenPos = (canSafeShoot ? navCache?.findHighGround?.(rmPos, safeMinR, safeMaxR, frame, used, axisToEnemy) : null)
            || navCache?.findFlankNode?.(rmPos, axisToOwn, sideSign, safeMinR, safeMaxR, used)
            || navCache?.findForwardNode?.(rmPos, defendGoal || rmPos, safeMinR, used, 7.0)
            || defendGoal
            || [rmPos[0] + axisToOwn[0] * 9.0, rmPos[1], rmPos[2] + axisToOwn[2] * 9.0];
          // ext10 (4869992728): never hand the bot a destination inside the
          // 7 m blast radius (900 damage on pop); the synthetic 9 m point is
          // the last-resort fallback when no chain entry qualifies.
          const safePos = pushUsed(used, distXZ(chosenPos, rmPos) >= 7.0 ? chosenPos
            : [rmPos[0] + axisToOwn[0] * 9.0, rmPos[1], rmPos[2] + axisToOwn[2] * 9.0]);
          if (canSafeShoot) {
            return {
              goal: { pos: safePos, action: 'barrier', aim: rmPos.slice(), _tacticalStandOff: true },
              duelMaxDist: Math.max(14, range * 0.95),
              suppressAdvanceDuel: true,
            };
          }
          // Evacuate outside 7m blast radius first without freezing in place to duel.
          return {
            goal: { pos: safePos, action: 'defend', aim: rmPos.slice(), _tacticalEvacuate: true },
            duelMaxDist: 0,
            suppressAdvanceDuel: false,
          };
        }

        if (slot.role === ROLES.ANCHOR_DEFEND) {
          const maxR = Math.max(6.0, range * 0.80);
          const minR = Math.min(Math.max(5.0, range * 0.68), maxR - 0.8);
          const anchorPos = pushUsed(used,
            navCache?.findHighGround?.(rmPos, minR, maxR, frame, used, axisToEnemy)
            || navCache?.findFlankNode?.(rmPos, axisToOwn, sideSign, minR, maxR, used)
            || navCache?.findForwardNode?.(rmPos, defendGoal || rmPos, minR, used)
            || baseGoal?.pos
            || rmPos);
          return {
            goal: { pos: anchorPos, action: 'barrier', aim: rmPos.slice(), _tacticalStandOff: true },
            duelMaxDist: Math.max(14, range * 0.95),
            suppressAdvanceDuel: !!wm.isAnchor,
          };
        }

        if (slot.role === ROLES.VANGUARD_ESCORT) {
          const skirmishPos = pushUsed(used,
            navCache?.findForwardNode?.(rmPos, ownGoal || rmPos, 5.5, used)
            || navCache?.findFlankNode?.(rmPos, axisToEnemy, sideSign, 4.5, 7.5, used)
            || baseGoal?.pos
            || rmPos);
          return {
            goal: { pos: skirmishPos, action: 'defend', aim: (ownGoal || rmPos).slice() },
            duelMaxDist: 15,
            suppressAdvanceDuel: false,
          };
        }

        // OBJECTIVE_PRIMARY: break barrier within rainmakerBarrierApproach reach (<= 0.80 * range)
        const maxBreakR = Math.max(5.2, range * 0.80);
        const minBreakR = Math.min(Math.max(4.2, range * 0.66), maxBreakR - 0.6);
        const breakPos = pushUsed(used,
          navCache?.findFlankNode?.(rmPos, axisToOwn, sideSign, minBreakR, maxBreakR, used)
          || navCache?.findForwardNode?.(rmPos, defendGoal || rmPos, minBreakR, used)
          || navCache?.nearestPlayable?.(rmPos)
          || baseGoal?.pos
          || rmPos);
        return {
          goal: { pos: breakPos, action: 'barrier', aim: rmPos.slice(), _tacticalStandOff: true },
          duelMaxDist: 11,
          suppressAdvanceDuel: false,
        };
      },
    };
  }

  // 2. Ally carrying Rainmaker
  if (allyCarrying) {
    const carrierKey = String(carrierId);
    const attackTarget = resolveRainmakerObjective(rule, state, team, rmPos) || ownGoal || rmPos;
    const axis = dirXZ(rmPos, attackTarget);
    const focusMode = ownCount <= 25 || isOvertime;
    const slots = [
      { role: ROLES.OBJECTIVE_PRIMARY, tag: 'rm-carrier', slotIndex: 0 },
      { role: ROLES.VANGUARD_ESCORT, tag: 'rm-vanguard', slotIndex: 1 },
      { role: ROLES.FLANK_PRESSURE, tag: 'rm-flank', slotIndex: 2 },
      { role: ROLES.ANCHOR_DEFEND, tag: 'rm-anchor', slotIndex: 3 },
    ];

    return {
      slots,
      focusMode,
      scoreBonus(actor, slot) {
        if (actorId(actor) === carrierKey) {
          return slot.role === ROLES.OBJECTIVE_PRIMARY ? 10000 : -10000;
        }
        const wm = weaponMeta?.(actor) || {};
        if (slot.role === ROLES.VANGUARD_ESCORT) {
          if (wm.isAnchor) return -20;
          if (wm.isShortRange || wm.family === 'shooter' || wm.family === 'dualies' || wm.family === 'roller') return 20;
          return 5;
        }
        if (slot.role === ROLES.ANCHOR_DEFEND) {
          if (wm.isAnchor) return 25;
          if (wm.isShortRange) return -15;
          return 5;
        }
        if (slot.role === ROLES.FLANK_PRESSURE) {
          if (wm.isShortRange || wm.family === 'slosher' || wm.family === 'blaster') return 15;
          return 0;
        }
        return 0;
      },
      buildGoal(actor, slot, slotIdx, baseGoal, planState) {
        const used = planState.usedPositions || (planState.usedPositions = []);
        const wm = weaponMeta?.(actor) || {};
        const range = Math.max(5, finite(wm.range, 12));

        // Carrier keeps rule-owned carry goal & charge/shoot contract intact
        if (actorId(actor) === carrierKey) {
          const carryGoal = baseGoal?.action === 'carry'
            ? baseGoal
            : { pos: attackTarget.slice(), action: 'carry', aim: attackTarget.slice() };
          return {
            goal: carryGoal,
            duelMaxDist: 0,
            suppressAdvanceDuel: true,
          };
        }

        if (slot.role === ROLES.VANGUARD_ESCORT) {
          // Lead 7-11m ahead of carrier toward objective, painting the forward path
          const aheadPos = pushUsed(used,
            navCache?.findForwardNode?.(rmPos, attackTarget, 9.0, used)
            || navCache?.findForwardNode?.(rmPos, attackTarget, 6.5, used)
            || attackTarget);
          return {
            goal: { pos: aheadPos, action: 'paint', aim: attackTarget.slice() },
            duelMaxDist: 14,
            suppressAdvanceDuel: false,
          };
        }

        if (slot.role === ROLES.FLANK_PRESSURE) {
          const flankCenter = lerpXZ(rmPos, attackTarget, 0.25);
          const sideSign = slotIdx % 2 === 0 ? 1 : -1;
          const flankPos = pushUsed(used,
            navCache?.findFlankNode?.(flankCenter, axis, sideSign, 6.0, 12.0, used)
            || navCache?.findForwardNode?.(rmPos, attackTarget, 7.5, used)
            || attackTarget);
          return {
            goal: { pos: flankPos, action: 'defend', aim: attackTarget.slice() },
            duelMaxDist: 15,
            suppressAdvanceDuel: false,
          };
        }

        // ANCHOR_DEFEND: high ground / cover behind or beside carrier
        const anchorPos = pushUsed(used,
          navCache?.findHighGround?.(rmPos, 5.0, 13.0, frame, used)
          || navCache?.findFlankNode?.(rmPos, axis, -1, 5.0, 9.0, used)
          || navCache?.nearestPlayable?.(rmPos)
          || rmPos);
        return {
          goal: { pos: anchorPos, action: 'defend', aim: attackTarget.slice() },
          duelMaxDist: Math.max(14, range * 0.95),
          suppressAdvanceDuel: true,
        };
      },
    };
  }

  // 3. Enemy carrying Rainmaker (Defense / Interception using public carrier marker)
  if (enemyCarrying) {
    const enemyTarget = resolveRainmakerObjective(rule, state, enemyTeam, rmPos) || defendGoal || rmPos;
    const axis = dirXZ(rmPos, enemyTarget);
    const focusMode = enemyCount <= 25 || isOvertime;
    const slots = [
      { role: ROLES.OBJECTIVE_PRIMARY, tag: 'rm-intercept-direct', slotIndex: 0 },
      { role: ROLES.VANGUARD_ESCORT, tag: 'rm-intercept-choke', slotIndex: 1 },
      { role: ROLES.FLANK_PRESSURE, tag: 'rm-intercept-flank', slotIndex: 2 },
      { role: ROLES.ANCHOR_DEFEND, tag: 'rm-intercept-high', slotIndex: 3 },
    ];

    return {
      slots,
      focusMode,
      scoreBonus(actor, slot) {
        const wm = weaponMeta?.(actor) || {};
        if (slot.role === ROLES.ANCHOR_DEFEND) return wm.isAnchor ? 24 : -10;
        if (slot.role === ROLES.OBJECTIVE_PRIMARY) return wm.isShortRange ? 15 : 0;
        return 0;
      },
      buildGoal(actor, slot, slotIdx, baseGoal, planState) {
        const used = planState.usedPositions || (planState.usedPositions = []);
        const wm = weaponMeta?.(actor) || {};
        const range = Math.max(5, finite(wm.range, 12));

        if (slot.role === ROLES.OBJECTIVE_PRIMARY) {
          const directPos = pushUsed(used, navCache?.nearestPlayable?.(rmPos) || rmPos);
          return {
            goal: { pos: directPos, action: 'defend', aim: rmPos.slice() },
            duelMaxDist: 16,
            suppressAdvanceDuel: false,
          };
        }
        if (slot.role === ROLES.VANGUARD_ESCORT) {
          // Cut off the path ahead of the enemy carrier toward our pedestal
          const chokePos = pushUsed(used,
            navCache?.findForwardNode?.(rmPos, enemyTarget, 6.5, used)
            || navCache?.nearestPlayable?.(rmPos)
            || rmPos);
          return {
            goal: { pos: chokePos, action: 'defend', aim: rmPos.slice() },
            duelMaxDist: 16,
            suppressAdvanceDuel: false,
          };
        }
        if (slot.role === ROLES.FLANK_PRESSURE) {
          const sideSign = slotIdx % 2 === 0 ? 1 : -1;
          const flankPos = pushUsed(used,
            navCache?.findFlankNode?.(rmPos, axis, sideSign, 5.0, 10.0, used)
            || navCache?.findForwardNode?.(rmPos, enemyTarget, 4.5, used)
            || rmPos);
          return {
            goal: { pos: flankPos, action: 'defend', aim: rmPos.slice() },
            duelMaxDist: 16,
            suppressAdvanceDuel: false,
          };
        }
        // ANCHOR_DEFEND: position between enemy carrier and our own pedestal
        const interceptCenter = enemyTarget
          ? [rmPos[0] + (enemyTarget[0] - rmPos[0]) * 0.35, rmPos[1], rmPos[2] + (enemyTarget[2] - rmPos[2]) * 0.35]
          : rmPos;
        const axisToEnemyCarrier = dirXZ(defendGoal || interceptCenter, rmPos);
        const highPos = pushUsed(used,
          navCache?.findHighGround?.(interceptCenter, 6.0, 15.0, frame, used, axisToEnemyCarrier)
          || navCache?.findForwardNode?.(rmPos, defendGoal || enemyTarget, 8.5, used)
          || rmPos);
        return {
          goal: { pos: highPos, action: 'defend', aim: rmPos.slice() },
          duelMaxDist: Math.max(16, range * 0.95),
          suppressAdvanceDuel: true,
        };
      },
    };
  }

  // 3.5. Barrier respawning window (3s unpickable after drop): pre-position safely instead of suiciding on rmPos
  if (finite(state?.respawnRemaining, 0) > 0) {
    const axisToOwn = dirXZ(rmPos, defendGoal || rmPos);
    const axisToEnemy = dirXZ(rmPos, ownGoal || rmPos);
    return {
      slots: [
        { role: ROLES.OBJECTIVE_PRIMARY, tag: 'rm-respawn-ready', slotIndex: 0 },
        { role: ROLES.VANGUARD_ESCORT, tag: 'rm-respawn-front', slotIndex: 1 },
        { role: ROLES.FLANK_PRESSURE, tag: 'rm-respawn-flank', slotIndex: 2 },
        { role: ROLES.ANCHOR_DEFEND, tag: 'rm-respawn-anchor', slotIndex: 3 },
      ],
      focusMode: false,
      scoreBonus(actor, slot) {
        const wm = weaponMeta?.(actor) || {};
        if (slot.role === ROLES.ANCHOR_DEFEND) return wm.isAnchor ? 25 : -10;
        if (slot.role === ROLES.OBJECTIVE_PRIMARY) return wm.isAnchor ? -15 : 10;
        return 0;
      },
      buildGoal(actor, slot, slotIdx, baseGoal, planState) {
        const used = planState.usedPositions || (planState.usedPositions = []);
        const wm = weaponMeta?.(actor) || {};
        const range = Math.max(5, finite(wm.range, 12));
        const sideSign = slotIdx % 2 === 0 ? 1 : -1;
        if (slot.role === ROLES.ANCHOR_DEFEND) {
          const hg = pushUsed(used,
            navCache?.findHighGround?.(rmPos, 7.0, Math.max(10.0, range * 0.85), frame, used, axisToEnemy)
            || navCache?.findForwardNode?.(rmPos, defendGoal || rmPos, 8.0, used)
            || defendGoal || rmPos);
          return { goal: { pos: hg, action: 'defend', aim: rmPos.slice() }, duelMaxDist: Math.max(14, range * 0.95), suppressAdvanceDuel: true };
        }
        if (slot.role === ROLES.VANGUARD_ESCORT) {
          const front = pushUsed(used,
            navCache?.findForwardNode?.(rmPos, ownGoal || rmPos, 7.5, used)
            || navCache?.findFlankNode?.(rmPos, axisToEnemy, sideSign, 6.0, 10.0, used)
            || rmPos);
          return { goal: { pos: front, action: 'defend', aim: (ownGoal || rmPos).slice() }, duelMaxDist: 15, suppressAdvanceDuel: false };
        }
        if (slot.role === ROLES.FLANK_PRESSURE) {
          const fl = pushUsed(used,
            navCache?.findFlankNode?.(rmPos, axisToEnemy, sideSign, 6.5, 12.0, used)
            || rmPos);
          return { goal: { pos: fl, action: 'defend', aim: rmPos.slice() }, duelMaxDist: 15, suppressAdvanceDuel: false };
        }
        const readyR = Math.max(6.0, Math.min(9.5, range * 0.72));
        const readyPos = pushUsed(used,
          navCache?.findFlankNode?.(rmPos, axisToOwn, sideSign, readyR - 1.0, readyR + 1.5, used)
          || navCache?.findForwardNode?.(rmPos, defendGoal || rmPos, readyR, used)
          || rmPos);
        return { goal: { pos: readyPos, action: 'defend', aim: rmPos.slice() }, duelMaxDist: 14, suppressAdvanceDuel: false };
      },
    };
  }

  // 4. Dropped / Unclaimed Rainmaker (no active barrier, no carrier)
  const attackTarget = resolveRainmakerObjective(rule, state, team, rmPos) || ownGoal || rmPos;
  const axis = dirXZ(rmPos, attackTarget);
  return {
    slots: [
      { role: ROLES.OBJECTIVE_PRIMARY, tag: 'rm-pickup', slotIndex: 0 },
      { role: ROLES.VANGUARD_ESCORT, tag: 'rm-escort-ahead', slotIndex: 1 },
      { role: ROLES.FLANK_PRESSURE, tag: 'rm-flank-cover', slotIndex: 2 },
      { role: ROLES.ANCHOR_DEFEND, tag: 'rm-anchor-cover', slotIndex: 3 },
    ],
    focusMode: isOvertime,
    scoreBonus(actor, slot) {
      const wm = weaponMeta?.(actor) || {};
      const aPos = pos3(actor.pos);
      const d = aPos ? distXZ(aPos, rmPos) : 20;
      if (slot.role === ROLES.OBJECTIVE_PRIMARY) {
        return (wm.isAnchor ? -30 : 10) - d * 1.2;
      }
      if (slot.role === ROLES.ANCHOR_DEFEND) return wm.isAnchor ? 25 : -10;
      return 0;
    },
    buildGoal(actor, slot, slotIdx, baseGoal, planState) {
      const used = planState.usedPositions || (planState.usedPositions = []);
      const wm = weaponMeta?.(actor) || {};
      const range = Math.max(5, finite(wm.range, 12));

      if (slot.role === ROLES.OBJECTIVE_PRIMARY) {
        const pickPos = pushUsed(used, navCache?.nearestPlayable?.(rmPos) || rmPos);
        return {
          goal: { pos: pickPos, action: 'carry', aim: rmPos.slice() },
          duelMaxDist: 7,
          suppressAdvanceDuel: false,
        };
      }
      if (slot.role === ROLES.VANGUARD_ESCORT) {
        const aheadPos = pushUsed(used,
          navCache?.findForwardNode?.(rmPos, attackTarget, 7.0, used)
          || attackTarget);
        return {
          goal: { pos: aheadPos, action: 'paint', aim: attackTarget.slice() },
          duelMaxDist: 14,
          suppressAdvanceDuel: false,
        };
      }
      if (slot.role === ROLES.FLANK_PRESSURE) {
        const sideSign = slotIdx % 2 === 0 ? 1 : -1;
        const flankPos = pushUsed(used,
          navCache?.findFlankNode?.(rmPos, axis, sideSign, 5.0, 10.0, used)
          || rmPos);
        return {
          goal: { pos: flankPos, action: 'defend', aim: rmPos.slice() },
          duelMaxDist: 15,
          suppressAdvanceDuel: false,
        };
      }
      const highPos = pushUsed(used,
        navCache?.findHighGround?.(rmPos, 6.0, 13.0, frame, used)
        || rmPos);
      return {
        goal: { pos: highPos, action: 'defend', aim: rmPos.slice() },
        duelMaxDist: Math.max(14, range * 0.95),
        suppressAdvanceDuel: true,
      };
    },
  };
}

// ============================================================================
// Clams Tactical Plan
// ============================================================================
function findPublicEnemyPowerThreat(state, frame, enemyTeam, defendGoal) {
  if (!defendGoal) return null;
  const inventories = state?.inventories || {};
  let bestPos = null;
  let bestDist = 26;
  for (const id of Object.keys(inventories)) {
    const inv = inventories[id];
    if (!inv || inv.team !== enemyTeam || inv.power !== true) continue;
    // Public Power Clam marker position (legal rule-public information)
    let p = pos3(state.actorPositions?.[id]);
    if (!p && Array.isArray(frame?.actors)) {
      const row = frame.actors.find(a => a && String(a.id) === id && a.alive !== false);
      p = pos3(row?.pos);
    }
    if (!p) continue;
    const d = distXZ(p, defendGoal);
    if (d <= bestDist) {
      bestDist = d;
      bestPos = p;
    }
  }
  return bestPos;
}

function selectDistributedClam(actor, aPos, clams, team, claimedClams, usedPositions, role, smallCount, attackGoal, defendGoal, frame, navCache = null) {
  if (!Array.isArray(clams) || !clams.length) return null;
  const prevClamId = actor?._rankedClamId ?? null;
  const roleWeightScale = smallCount >= 6 ? 0.25 : 1.0;
  const ranked = [];
  for (let i = 0; i < clams.length; i++) {
    const clam = clams[i];
    if (!clam || !clam.grounded) continue;
    if (clam.kind !== 'small' && clam.team !== team) continue;
    if (claimedClams.has(clam.id)) continue;
    const cPos = pos3(clam.pos);
    if (!cPos) continue;
    let score = distXZ(aPos, cPos);
    if (prevClamId !== null && clam.id === prevClamId) score -= 3.0; // Hysteresis against 0.30s oscillation
    if (clam.kind === 'power' && clam.team === team) score -= 12;
    if (role === 'ANCHOR_DEFEND' && defendGoal) score += distXZ(cPos, defendGoal) * 0.30 * roleWeightScale;
    else if (role === 'VANGUARD_ESCORT' && attackGoal) score += distXZ(cPos, attackGoal) * 0.22 * roleWeightScale;
    else if (role === 'FLANK_PRESSURE' && attackGoal) score += distXZ(cPos, attackGoal) * 0.14 * roleWeightScale;
    for (let j = 0; j < usedPositions.length; j++) {
      if (distXZ(cPos, usedPositions[j]) < 3.0) score += 8.0;
    }
    ranked.push({ clam, cPos, score });
  }
  const hasRoute = typeof frame?.botGoalRoute === 'function';
  // Match ClamsRule.botGoal: 8th clam requires explicit botGoalRoute verification.
  if (smallCount >= 8 || (smallCount === 7 && !hasRoute)) {
    return null;
  }
  if (!ranked.length) return null;
  // Sort best-first so raycast / A* route check terminates on the first valid clam.
  ranked.sort((a, b) => a.score - b.score);
  const canBlock = typeof frame?.blocked === 'function';
  const requireFinalRoute = smallCount === 7 && hasRoute;
  const id = actorId(actor);
  const MAX_ROUTE_CHECKS = 8;
  let actorRow = null;
  let routeChecks = 0;
  const getActorRow = () => {
    if (!actorRow) {
      actorRow = frame.actors?.find(a => a && String(a.id) === id) || { id, team, pos: aPos };
    }
    return actorRow;
  };
  const checkRoute = (cPos, near, requireNearMesh) => {
    if (requireNearMesh && navCache && (!near || Math.hypot(near[0] - cPos[0], near[1] - cPos[1], near[2] - cPos[2]) > 1.2)) {
      return false;
    }
    if (routeChecks >= MAX_ROUTE_CHECKS) return false;
    routeChecks++;
    try {
      return frame.botGoalRoute(getActorRow(), cPos) === true;
    } catch {
      return false;
    }
  };
  for (let i = 0; i < ranked.length; i++) {
    const { clam, cPos } = ranked[i];
    let isBlocked = false;
    if (canBlock) {
      try {
        isBlocked = frame.blocked([aPos[0], aPos[1] + 0.45, aPos[2]], [cPos[0], cPos[1] + 0.45, cPos[2]]) === true;
      } catch {
        continue;
      }
    }
    if (isBlocked) {
      // Negative O(1) pre-filter: skip off-mesh clams before spending an A* route check.
      const near = navCache?.nearestPlayable?.(cPos);
      if (hasRoute) {
        if (checkRoute(cPos, near, true)) return clam;
      } else if (near && Math.hypot(near[0] - cPos[0], near[1] - cPos[1], near[2] - cPos[2]) <= 1.2) {
        return clam;
      }
      continue;
    }
    if (requireFinalRoute) {
      const near = navCache?.nearestPlayable?.(cPos);
      if (!checkRoute(cPos, near, false)) continue;
    }
    return clam;
  }
  return null;
}

// Do not replace a donor while the receiver is aligning or an earlier
// pass is still in flight. A moving recipient accepted a specific Bot's
// offer; keep checking both participants even after the speed gate opens.
function allowsClamRendezvous(donor, recipient, engine) {
  const now = engine?.elapsed;
  const receiving = recipient.bot?._rankedReceive;
  if (receiving && now >= receiving.start && now - receiving.start < 1.5
      && receiving.from !== actorId(donor)) return false;
  const offer = recipient.bot?._rankedBrakeOffer;
  if (!offer || !(now >= offer.start && now - offer.start < 1.5)) return true;
  if (offer.from !== actorId(donor) || recipient.groundTeam !== 1) return false;
  for (const a of [donor, recipient]) {
    if (a.bot?.a !== a || a.remote || a.isLocal || !(a.lastDamage >= 1)
        || !a.grounded || a.climbing || a.specialActive || a.superJumpState
        || a.bot.target || a.bot._perception?.hasTarget
        || a.bot.mode === 'refill' || a.bot.mode === 'retreat') return false;
  }
  return true;
}

export function revalidateClamPassGoal(actor, goal, baseGoal, engine, G) {
  if (!goal?.pass) return goal;
  const passPoint = pos3(goal.pos);
  const recipient = G?.actors?.find(a => a?.alive && a !== actor && a.team === actor.team && (
    goal.passTo != null
      ? actorId(a) === String(goal.passTo)
      : (passPoint && pos3(a.pos) && distXZ(pos3(a.pos), passPoint) < 0.01)
  ));
  const inventories = engine?.rule?.state?.inventories;
  const selfInv = inventories?.[actorId(actor)];
  const inv = recipient && inventories?.[actorId(recipient)];
  const v = recipient?.vel;
  const vx = v?.x ?? v?.[0], vz = v?.z ?? v?.[2];
  const rPos = pos3(recipient?.pos);
  const aPos = pos3(actor?.pos);
  const dist = (rPos && aPos) ? distXZ(aPos, rPos) : Infinity;
  if (!selfInv || selfInv.power || finite(selfInv.small, 0) < 1 ||
      !recipient || recipient === actor || !inv || inv.power || inv.small < 6 || inv.small > 7 ||
      !allowsClamRendezvous(actor, recipient, engine) ||
      !Number.isFinite(vx) || !Number.isFinite(vz) || Math.hypot(vx, vz) > 0.6 || dist < 3 || dist > 10) {
    if (baseGoal && !baseGoal.pass) return baseGoal;
    // Safe fallback instead of null when baseGoal is also a pass: move toward nearest grounded clam.
    const clams = engine?.rule?.state?.clams;
    if (aPos && Array.isArray(clams)) {
      let bestPos = null, bestD = Infinity;
      for (let i = 0; i < clams.length; i++) {
        const c = clams[i];
        if (!c || !c.grounded || (c.kind !== 'small' && c.team !== actor.team)) continue;
        const cp = pos3(c.pos);
        if (!cp) continue;
        const d = distXZ(aPos, cp);
        if (d < bestD) { bestD = d; bestPos = cp; }
      }
      if (bestPos) return { pos: bestPos, action: 'collect', aim: bestPos.slice() };
    }
    return null;
  }
  return { ...goal, pos: rPos, aim: rPos };
}

function findPassTarget(actor, aPos, smallCount, allies, inventories, frame, engine, claimedReceivers) {
  if (smallCount < 1 || smallCount > 3) return null;
  const selfId = actorId(actor);
  let best = null;
  let bestScore = Infinity;
  for (const ally of allies || []) {
    if (!ally || ally.alive === false) continue;
    const allyKey = actorId(ally);
    if (allyKey === selfId || claimedReceivers?.has(allyKey)) continue;
    const inv = inventories[allyKey];
    if (!inv || inv.power || inv.small < 6 || inv.small > 7) continue;
    const allyPos = pos3(ally.pos);
    if (!allyPos) continue;
    const d = distXZ(aPos, allyPos);
    if (d < 3.0 || d > 10.0) continue;
    if (!allowsClamRendezvous(actor, ally, engine)) continue;
    // Only pass to an ally currently waiting; no speculative interception.
    const vel = ally.vel;
    if (!vel || !Number.isFinite(vel.x ?? vel[0]) || !Number.isFinite(vel.z ?? vel[2]) || Math.hypot(vel.x ?? vel[0],vel.z ?? vel[2]) > 0.6) continue;
    if (typeof frame?.blocked === 'function') {
      try {
        if (frame.blocked([aPos[0], aPos[1] + 1.15, aPos[2]], [allyPos[0], allyPos[1] + 0.9, allyPos[2]]) === true) {
          continue;
        }
      } catch { continue; }
    }
    const score = d - (inv.small === 7 ? 3.5 : 0);
    if (score < bestScore) {
      bestScore = score;
      best = { id: allyKey, pos: allyPos };
    }
  }
  return best;
}

export function getClamsPlan(ctx) {
  const { team, engine, rule, state, frame, navCache, weaponMeta, ROLES } = ctx;
  const allies = ctx.allAllies || ctx.allies;
  const enemyTeam = 1 - team;
  const inventories = state?.inventories || {};
  const attackBasket = state?.baskets?.[team] || {};
  const ownBasket = state?.baskets?.[enemyTeam] || {};

  const attackGoal = pos3(attackBasket.goal || rule?.goals?.[team]);
  const defendGoal = pos3(ownBasket.goal || rule?.goals?.[enemyTeam]);
  const enemyTucked = !!attackBasket.tucked || finite(attackBasket.cooldown, 0) > 0;
  const enemyOpen = !!attackBasket.barrierOpen && !enemyTucked;
  const enemyBreaking = !!attackBasket.pendingBreak && !enemyTucked;
  const ownTucked = !!ownBasket.tucked || finite(ownBasket.cooldown, 0) > 0;
  const ownGoalThreatened = (!!ownBasket.barrierOpen || !!ownBasket.pendingBreak) && !ownTucked;

  const enemyPowerThreat = findPublicEnemyPowerThreat(state, frame, enemyTeam, defendGoal);
  const needDefense = ownGoalThreatened || !!enemyPowerThreat;
  const enemyCount = finite(engine?.counts?.[enemyTeam], 100);
  const isOvertime = !!state?.overtime?.active || !!engine?.overtime;
  const defenseUrgent = needDefense && (
    enemyCount <= 25 || isOvertime || ownGoalThreatened
    || Boolean(enemyPowerThreat && defendGoal && distXZ(enemyPowerThreat, defendGoal) <= 18)
  );

  let allyHasPower = false;
  for (const ally of allies || []) {
    if (inventories[actorId(ally)]?.power === true) {
      allyHasPower = true;
      break;
    }
  }

  let slots;
  let focusMode = false;
  if (enemyOpen || enemyBreaking) {
    focusMode = true;
    if (needDefense) {
      // Only assignable bots consume role slots; human teammates cannot fill them.
      const assignable = ctx.allies || allies || [];
      const nAllies = assignable.length;
      if (nAllies === 1) {
        const soloInv = inventories[actorId(assignable[0])];
        const soloCanScore = Boolean(soloInv?.power || finite(soloInv?.small, 0) > 0);
        slots = [soloCanScore
          ? { role: ROLES.OBJECTIVE_PRIMARY, tag: 'clam-dunk', slotIndex: 0 }
          : { role: ROLES.ANCHOR_DEFEND, tag: 'clam-defend', slotIndex: 0 }];
      } else {
        const attackCount = nAllies >= 2 ? Math.min(3, nAllies - 1) : 1;
        slots = [];
        for (let i = 0; i < attackCount; i++) {
          slots.push({ role: ROLES.OBJECTIVE_PRIMARY, tag: 'clam-dunk', slotIndex: i });
        }
        if (nAllies >= 2) {
          slots.push({ role: ROLES.ANCHOR_DEFEND, tag: 'clam-defend', slotIndex: slots.length });
        }
      }
    } else {
      slots = [
        { role: ROLES.OBJECTIVE_PRIMARY, tag: 'clam-dunk', slotIndex: 0 },
        { role: ROLES.OBJECTIVE_PRIMARY, tag: 'clam-dunk', slotIndex: 1 },
        { role: ROLES.OBJECTIVE_PRIMARY, tag: 'clam-dunk', slotIndex: 2 },
        { role: ROLES.VANGUARD_ESCORT, tag: 'clam-escort', slotIndex: 3 },
      ];
    }
  } else if (needDefense) {
    focusMode = defenseUrgent;
    slots = [
      { role: ROLES.ANCHOR_DEFEND, tag: 'clam-defend', slotIndex: 0 },
      { role: ROLES.OBJECTIVE_PRIMARY, tag: 'clam-attack', slotIndex: 1 },
      { role: ROLES.VANGUARD_ESCORT, tag: 'clam-intercept', slotIndex: 2 },
      { role: ROLES.FLANK_PRESSURE, tag: 'clam-flank-collect', slotIndex: 3 },
    ];
  } else if (allyHasPower) {
    focusMode = isOvertime;
    slots = [
      { role: ROLES.OBJECTIVE_PRIMARY, tag: 'clam-power', slotIndex: 0 },
      { role: ROLES.VANGUARD_ESCORT, tag: 'clam-escort', slotIndex: 1 },
      { role: ROLES.FLANK_PRESSURE, tag: 'clam-flank', slotIndex: 2 },
      { role: ROLES.ANCHOR_DEFEND, tag: 'clam-anchor', slotIndex: 3 },
    ];
  } else {
    slots = [
      { role: ROLES.OBJECTIVE_PRIMARY, tag: 'clam-collect-top', slotIndex: 0 },
      { role: ROLES.VANGUARD_ESCORT, tag: 'clam-mid', slotIndex: 1 },
      { role: ROLES.FLANK_PRESSURE, tag: 'clam-flank-collect', slotIndex: 2 },
      { role: ROLES.ANCHOR_DEFEND, tag: 'clam-home', slotIndex: 3 },
    ];
  }

  return {
    slots,
    focusMode,
    needsBaseGoal: !(Array.isArray(state?.clams) && state.clams.length > 0),
    scoreBonus(actor, slot) {
      const inv = inventories[actorId(actor)];
      const small = finite(inv?.small, 0);
      const power = !!inv?.power;
      const wm = weaponMeta?.(actor) || {};

      if (power) {
        if (slot.role === ROLES.OBJECTIVE_PRIMARY) return 500;
        if (slot.role === ROLES.ANCHOR_DEFEND) return -200;
        return -50;
      }
      if (slot.role === ROLES.OBJECTIVE_PRIMARY) {
        return small * 12 + (enemyOpen && small >= 1 ? 60 : 0) + (wm.isShortRange ? 8 : 0);
      }
      if (slot.role === ROLES.FLANK_PRESSURE) {
        return (wm.isShortRange ? 18 : 0) + (wm.isAnchor ? -18 : 0);
      }
      if (slot.role === ROLES.ANCHOR_DEFEND) {
        return (wm.isAnchor ? 25 : 0) - small * 4 - (enemyOpen && small >= 1 ? 40 : 0);
      }
      if (slot.role === ROLES.VANGUARD_ESCORT) {
        return (wm.isShortRange || wm.isSupport ? 14 : 0) + (wm.isAnchor ? -14 : 0);
      }
      return 0;
    },
    buildGoal(actor, slot, slotIdx, baseGoal, planState) {
      const used = planState.usedPositions || (planState.usedPositions = []);
      const claimedClams = planState.claimedClams || (planState.claimedClams = new Set());
      const id = actorId(actor);
      const inv = inventories[id] || { small: 0, power: false };
      const small = finite(inv.small, 0);
      const power = !!inv.power;
      const aPos = pos3(actor.pos) || [0, 0, 0];
      const wm = weaponMeta?.(actor) || {};
      const range = Math.max(5, finite(wm.range, 12));

      // 1. Power Clam carrier: never fall back to turf paint when baseGoal is null
      if (power && attackGoal) {
        actor._rankedClamId = null;
        if (enemyTucked) {
          const axis = dirXZ(attackGoal, defendGoal || aPos);
          const holdPos = pushUsed(used,
            navCache?.findFlankNode?.(attackGoal, axis, slotIdx % 2 ? 1 : -1, 11.5, 15.0, used)
            || navCache?.findHighGround?.(attackGoal, 11.0, 15.5, frame, used)
            || navCache?.nearestPlayable?.(attackGoal)
            || attackGoal);
          return {
            goal: { pos: holdPos, action: 'carry', aim: attackGoal.slice() },
            duelMaxDist: 12,
            suppressAdvanceDuel: false,
          };
        }
        // Wait out the 1.2s pendingBreak drill so a second Power Clam does not reflect off the drilling barrier.
        if (enemyBreaking && !enemyOpen) {
          return {
            goal: { pos: attackGoal.slice(), action: 'carry', aim: attackGoal.slice() },
            duelMaxDist: 12,
            suppressAdvanceDuel: false,
          };
        }
        // A scoring throw must target the actual basket, never a nearby
        // floor/nav node or a teammate selected by the native pass policy.
        const throwPos = attackGoal.slice();
        // bots.mjs already suppresses combat when clamThrowAim(...).reachable === true; keep self-defense when unreachable.
        return {
          goal: { pos: throwPos, action: 'throw', aim: attackGoal.slice() },
          duelMaxDist: 12,
          suppressAdvanceDuel: false,
        };
      }

      // 2. Active basket break / open window: small-clam holders rush to dunk
      if ((enemyOpen || enemyBreaking) && small > 0 && attackGoal && !(needDefense && slot.role === ROLES.ANCHOR_DEFEND)) {
        actor._rankedClamId = null;
        const dunkPos = attackGoal.slice();
        const dGoal = distXZ(aPos, attackGoal);
        return {
          goal: { pos: dunkPos, action: enemyOpen ? 'throw' : 'carry', aim: attackGoal.slice() },
          duelMaxDist: enemyOpen && dGoal <= 16 ? 6 : 12,
          suppressAdvanceDuel: false,
        };
      }

      // 3. Defense against open own basket or public enemy Power Clam marker
      if (needDefense && defendGoal && (slot.role === ROLES.ANCHOR_DEFEND || (defenseUrgent && slot.role === ROLES.VANGUARD_ESCORT))) {
        actor._rankedClamId = null;
        const threat = enemyPowerThreat || defendGoal;
        const interceptPos = enemyPowerThreat
          ? pushUsed(used,
            navCache?.findForwardNode?.(enemyPowerThreat, defendGoal, 4.5, used)
            || navCache?.findHighGround?.(defendGoal, 4.5, 12.0, frame, used)
            || navCache?.nearestPlayable?.(enemyPowerThreat)
            || enemyPowerThreat)
          : pushUsed(used,
            navCache?.findHighGround?.(defendGoal, 4.0, 11.0, frame, used)
            || navCache?.nearestPlayable?.(defendGoal)
            || defendGoal);
        return {
          goal: { pos: interceptPos, action: 'defend', aim: threat.slice() },
          duelMaxDist: Math.max(16, range * 0.95),
          suppressAdvanceDuel: !!wm.isAnchor,
        };
      }

      // 4. Legitimate pass logic: proactive safe pass from 1-3 clam holder to nearby 6-7 clam teammate
      if (slot.role !== ROLES.ANCHOR_DEFEND) {
        const passTarget = findPassTarget(actor, aPos, small, allies, inventories, frame, engine, planState.claimedReceivers);
        if (passTarget) {
          (planState.claimedReceivers ||= new Set()).add(passTarget.id);
          actor._rankedClamId = null;
          return {
            goal: {
              pos: passTarget.pos.slice(),
              action: 'throw',
              aim: passTarget.pos.slice(),
              pass: true,
              passTo: passTarget.id,
            },
            duelMaxDist: 6,
            suppressAdvanceDuel: false,
          };
        }
      }

      // 5. Pre-goal vanguard & flank support when ally holds a Power Clam
      if (allyHasPower && attackGoal) {
        if (slot.role === ROLES.VANGUARD_ESCORT) {
          actor._rankedClamId = null;
          const axis = dirXZ(attackGoal, defendGoal || aPos);
          const leadPos = pushUsed(used,
            navCache?.findForwardNode?.(aPos, attackGoal, 10.0, used)
            || navCache?.findFlankNode?.(attackGoal, axis, 1, 9.0, 15.0, used)
            || navCache?.nearestPlayable?.(attackGoal)
            || attackGoal);
          return {
            goal: { pos: leadPos, action: 'paint', aim: attackGoal.slice() },
            duelMaxDist: 15,
            suppressAdvanceDuel: false,
          };
        }
        if (slot.role === ROLES.FLANK_PRESSURE) {
          actor._rankedClamId = null;
          const axis = dirXZ(defendGoal || aPos, attackGoal);
          const sideSign = slotIdx % 2 === 0 ? 1 : -1;
          const flankPos = pushUsed(used,
            navCache?.findFlankNode?.(attackGoal, axis, sideSign, 8.0, 16.0, used)
            || navCache?.findForwardNode?.(aPos, attackGoal, 9.0, used)
            || navCache?.nearestPlayable?.(attackGoal)
            || attackGoal);
          return {
            goal: { pos: flankPos, action: 'paint', aim: attackGoal.slice() },
            duelMaxDist: 15,
            suppressAdvanceDuel: false,
          };
        }
      }

      // 6. Distributed clam collection with hysteresis (prevents duplicate chasing & 0.30s oscillation;
      //    also overrides reversed 6-7 clam pass from ClamsRule.botGoal)
      const roleKey = slot.role === ROLES.ANCHOR_DEFEND
        ? 'ANCHOR_DEFEND'
        : slot.role === ROLES.FLANK_PRESSURE
          ? 'FLANK_PRESSURE'
          : slot.role === ROLES.VANGUARD_ESCORT ? 'VANGUARD_ESCORT' : 'OBJECTIVE_PRIMARY';
      const clam = selectDistributedClam(
        actor, aPos, state?.clams, team, claimedClams, used, roleKey, small, attackGoal, defendGoal, frame, navCache,
      );
      if (clam) {
        actor._rankedClamId = clam.id;
        claimedClams.add(clam.id);
        const cPos = pos3(clam.pos);
        pushUsed(used, cPos);
        return {
          goal: { pos: cPos, action: 'collect', aim: cPos.slice() },
          duelMaxDist: 15,
          suppressAdvanceDuel: false,
        };
      }

      actor._rankedClamId = null;

      // 7. No grounded clams left on field: cancel reversed 6-7 pass and hold/advance
      if (baseGoal && !baseGoal.pass) {
        return {
          goal: baseGoal,
          duelMaxDist: 15,
          suppressAdvanceDuel: !!wm.isAnchor,
        };
      }

      if (small >= 6 && attackGoal) {
        const carryPos = navCache?.nearestPlayable?.(attackGoal) || attackGoal;
        return {
          goal: { pos: carryPos, action: 'carry', aim: attackGoal.slice() },
          duelMaxDist: 14,
          suppressAdvanceDuel: false,
        };
      }

      if (slot.role === ROLES.FLANK_PRESSURE && attackGoal) {
        const axis = dirXZ(defendGoal || aPos, attackGoal);
        const sideSign = slotIdx % 2 === 0 ? 1 : -1;
        const flankPos = pushUsed(used,
          navCache?.findFlankNode?.(attackGoal, axis, sideSign, 8.0, 16.0, used)
          || navCache?.nearestPlayable?.(attackGoal)
          || attackGoal);
        return {
          goal: { pos: flankPos, action: 'paint', aim: attackGoal.slice() },
          duelMaxDist: 15,
          suppressAdvanceDuel: false,
        };
      }

      if (slot.role === ROLES.ANCHOR_DEFEND && defendGoal) {
        const holdPos = navCache?.findHighGround?.(defendGoal, 5.0, 14.0, frame, used)
          || navCache?.nearestPlayable?.(defendGoal) || defendGoal;
        return {
          goal: { pos: holdPos, action: 'defend', aim: (attackGoal || defendGoal).slice() },
          duelMaxDist: Math.max(15, range * 0.95),
          suppressAdvanceDuel: true,
        };
      }

      const fallbackTarget = attackGoal || defendGoal || aPos;
      const midPos = navCache?.findForwardNode?.(aPos, fallbackTarget, 8.0, used)
        || navCache?.nearestPlayable?.(fallbackTarget)
        || fallbackTarget;
      return {
        goal: { pos: midPos, action: 'paint', aim: fallbackTarget.slice() },
        duelMaxDist: 15,
        suppressAdvanceDuel: false,
      };
    },
  };
}
