const finite = (value, fallback = 0) => (Number.isFinite(value) ? value : fallback);

function posArray(actorOrPos) {
  const p = actorOrPos?.pos ?? actorOrPos;
  if (Array.isArray(p) && p.length >= 3 && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(p[2])) {
    return p;
  }
  if (p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z)) {
    return [p.x, p.y, p.z];
  }
  return null;
}

function horizDist(a, b) {
  const pa = posArray(a);
  const pb = posArray(b);
  if (!pa || !pb) return Infinity;
  return Math.hypot(pa[0] - pb[0], pa[2] - pb[2]);
}

function safeMeta(weaponMeta, actor) {
  if (typeof weaponMeta === 'function') {
    const m = weaponMeta(actor);
    if (m && typeof m === 'object') return m;
  }
  const range = finite(actor?.weapon?.rangeMax, finite(actor?.weapon?.range, 12));
  const kind = actor?.weapon?.behaviorKind || actor?.weapon?.kind || 'shooter';
  return {
    range,
    isAnchor: kind === 'charger' || kind === 'splatling' || (kind === 'stringer' && range >= 16),
    isShortRange: range <= 10 || kind === 'roller' || kind === 'brush',
    isSupport: kind === 'shooter' || kind === 'brella' || kind === 'slosher',
    family: kind,
  };
}

function attackAxis(ctx, origin) {
  const team = ctx.team === 1 ? 1 : 0;
  const enemy = 1 - team;
  const pads = ctx.G?.level?.spawnPads;
  const ownPad = posArray(pads?.[team]);
  const enemyPad = posArray(pads?.[enemy]);
  if (ownPad && enemyPad) {
    const dx = enemyPad[0] - ownPad[0];
    const dz = enemyPad[2] - ownPad[2];
    const len = Math.hypot(dx, dz);
    if (len > 1e-3) return [dx / len, 0, dz / len];
  }
  const goals = ctx.engine?.stage?.rainmaker?.goals;
  const enemyGoal = posArray(goals?.[team]);
  const orig = posArray(origin);
  if (enemyGoal && orig) {
    const dx = enemyGoal[0] - orig[0];
    const dz = enemyGoal[2] - orig[2];
    const len = Math.hypot(dx, dz);
    if (len > 1e-3) return [dx / len, 0, dz / len];
  }
  return [0, 0, team === 0 ? 1 : -1];
}

function excludeList(planState) {
  if (!planState || typeof planState !== 'object') return [];
  if (!Array.isArray(planState.excludePositions)) planState.excludePositions = [];
  return planState.excludePositions;
}

function pushExclude(exclude, pos) {
  if (Array.isArray(exclude) && Array.isArray(pos) && pos.length >= 3) {
    exclude.push(pos);
  }
}

function snapPlayable(pos, ctx) {
  const p = posArray(pos);
  if (!p) return null;
  const snapped = ctx.navCache?.nearestPlayable?.(p);
  if (Array.isArray(snapped) && snapped.length >= 3 && Number.isFinite(snapped[0]) && Number.isFinite(snapped[1]) && Number.isFinite(snapped[2])) {
    return snapped;
  }
  if (typeof ctx.frame?.floorAt === 'function') {
    const y = ctx.frame.floorAt(p[0], p[2], p[1] + 2.0);
    if (Number.isFinite(y) && Math.abs(y - p[1]) <= 2.5) {
      return [p[0], y, p[2]];
    }
  }
  return p.slice();
}

function zonePaintOffset(zone, slotIdx, team, ctx, exclude = []) {
  const center = posArray(zone?.center);
  if (!center) return null;
  const size = Array.isArray(zone?.size) ? zone.size : [6, 6];
  const offX = Math.max(1.0, Math.min(2.0, finite(size[0], 6) * 0.25));
  const offZ = Math.max(1.0, Math.min(2.0, finite(size[1], 6) * 0.25));
  const quadrants = [
    [offX, offZ],
    [-offX, -offZ],
    [offX, -offZ],
    [-offX, offZ],
  ];
  const paint = ctx.G?.paint;
  const startQ = (Math.trunc(finite(slotIdx, 0)) + team * 2) & 3;
  let bestPos = null;
  let bestScore = -Infinity;
  const scratch = ctx._zonePaintScratch || (ctx._zonePaintScratch = { own: 0, enemy: 0, empty: 1, n: 0 });
  for (let k = 0; k < 4; k++) {
    const qi = (startQ + k) & 3;
    const cx = center[0] + quadrants[qi][0];
    const cz = center[2] + quadrants[qi][1];
    const cand = snapPlayable([cx, center[1], cz], ctx);
    if (!cand || Math.abs(cand[1] - center[1]) > 1.2) continue;
    if (exclude.some(p => Math.hypot(p[0]-cand[0],p[2]-cand[2]) < 1.5)) continue;
    let need = 0.5;
    if (paint && typeof paint.regionStats === 'function') {
      const st = paint.regionStats(cand[0], cand[1], cand[2], 2.0, team, scratch);
      if (st && st.n > 0) {
        const empty = st.empty ?? Math.max(0, 1 - (st.own || 0) - (st.enemy || 0));
        need = empty + (st.enemy || 0) * 1.35;
      }
    }
    const score = need + (k === 0 ? 0.18 : 0);
    if (score > bestScore) {
      bestScore = score;
      bestPos = cand;
    }
  }
  return bestPos || center.slice();
}

function zoneNeedsRepaint(zoneCov, idx, team) {
  const cov = zoneCov?.[idx];
  if (!Array.isArray(cov)) return false;
  const own = finite(cov[team], 0);
  const enm = finite(cov[1 - team], 0);
  if (own + enm <= 0) return false;
  return enm >= 0.15 || own < 0.65;
}

function pickZonesIndex(zones, stateZones, zoneCov, team, slotIdx, role = null) {
  if (!zones.length) return 0;
  if (zones.length === 1) return 0;
  let unowned = [];
  let owned = [];
  for (let i = 0; i < zones.length; i++) {
    if ((stateZones[i]?.team ?? -1) !== team) unowned.push(i);
    else owned.push(i);
  }
  if (unowned.length === 1) {
    // Keep 1 defender (ANCHOR_DEFEND) watching the already-owned zone so enemies cannot silently neutralize it.
    if (owned.length > 0 && role === 'ANCHOR_DEFEND') return owned[0];
    return unowned[0];
  }
  if (unowned.length >= 2) {
    // Sort by lowest own coverage first, then alternate by slotIdx so team splits across both zones.
    unowned.sort((a, b) => finite(zoneCov[a]?.[team], 0) - finite(zoneCov[b]?.[team], 0));
    return unowned[slotIdx % unowned.length];
  }
  // Both owned: rotate the zone keeper to whichever owned zone needs repainting first.
  if (role === 'OBJECTIVE_PRIMARY') {
    let bestIdx = -1;
    let bestUrgency = 0;
    for (let i = 0; i < zones.length; i++) {
      if (!zoneNeedsRepaint(zoneCov, i, team)) continue;
      const own = finite(zoneCov[i]?.[team], 0);
      const enm = finite(zoneCov[i]?.[1 - team], 0);
      const urgency = enm * 1.35 + (1 - own);
      if (urgency > bestUrgency) { bestUrgency = urgency; bestIdx = i; }
    }
    if (bestIdx >= 0) return bestIdx;
  }
  // Both owned & clean: alternate by slotIdx to maintain both zones.
  return slotIdx % zones.length;
}

// Keep the anchor and forward lookout posted. The zone keeper and flanker
// inspect a different lane in alternating windows, then return to their post.
// Choose a short, reversible walk on the actual nav graph; never steer a bot
// around the point by raw offsets across water, drops, walls or other floors.
function zoneInspection(ctx, actor, post, zone, flank, exclude) {
  const { state, engine, G, team } = ctx;
  const nav = G?.nav;
  const center = posArray(zone?.center);
  const phase = (finite(state.controlledSeconds) + (flank ? 3 : 0)) % 6;
  if (phase < 1 || phase >= 3 || engine.overtime
    || !(ctx.allies?.length >= 2) || !Array.isArray(zone?.size) || !center
    || !actor.grounded || actor.groundTeam !== 1 || actor.ground?.grate || actor.climbing
    || actor.bot?.target || actor.lastDamage < 1 || actor.specialActive || actor.superJumpState
    || actor.weaponRunner?.charging || actor.weaponRunner?.streaming || actor.ink < 25
    || horizDist(actor, post) > 4.5 || Math.abs(actor.pos.y - post[1]) > 0.6
    || !nav?.nodes || typeof nav.nearest !== 'function' || typeof G.paint?.regionStats !== 'function') return post;

  const start = nav.nodes[nav.nearest({ x: post[0], y: post[1], z: post[2] }, 0.3)];
  if (!start || horizDist(start, post) > 0.1 || Math.abs(start.y - post[1]) > 0.1) return post;
  // Cross the keeper's quadrant towards the opposite side; the flank check
  // runs inward rather than over-extending further towards the enemy spawn.
  const [cx, , cz] = center;
  const dx = cx - post[0], dz = cz - post[2];
  const alongX = Math.abs(dx) >= Math.abs(dz);
  // If the longer axis is blocked, try the other inward leg with identical checks.
  return inspect(alongX) || inspect(!alongX) || post;

  function inspect(useX) {
    const ux = useX ? Math.sign(dx) : 0, uz = useX ? 0 : Math.sign(dz);
    if (!ux && !uz) return null;
    let node = start;
    const probe = {};
    for (let step = 0; step < 3; step++) {
      const next = node.nb?.find(e => {
        const n = nav.nodes[e.to];
        return e.type === 'walk' && n && !(n.zone >= 0) && n.nativePaintable !== false
          && Math.abs(n.y - node.y) <= 0.24 && Math.abs(n.y - post[1]) <= 0.45
          && (n.x - node.x) * ux + (n.z - node.z) * uz > 0
          && Math.abs((n.x - node.x) * uz - (n.z - node.z) * ux) < 0.05
          && n.nb?.some(back => back.to === node.id && back.type === 'walk');
      });
      if (!next) return null;
      node = nav.nodes[next.to];
      if (!flank && (Math.abs(node.y - center[1]) > finite(zone.heightTolerance, Infinity)
        || Math.abs(node.x - cx) > zone.size[0] / 2 - 0.38
        || Math.abs(node.z - cz) > zone.size[1] / 2 - 0.38)) return null;
      const paint = G.paint.regionStats(node.x, node.y, node.z, 0.6, team, probe);
      if (!(paint?.n > 0 && paint.own >= 0.6 && paint.enemy < 0.08)) return null;
    }
    if (horizDist(node, post) > 3.5 || exclude.some(p => horizDist(node, p) < 2)) return null;
    return [node.x, node.y, node.z];
  }
}

export function getZonesPlan(ctx) {
  const { ROLES, weaponMeta } = ctx;
  const team = ctx.team === 1 ? 1 : 0;
  const enemy = 1 - team;
  const allies = Array.isArray(ctx.allies) ? ctx.allies : [];
  const enemyAliveCount = finite(ctx.enemyAliveCount, 0);
  const n = Math.max(1, allies.length);

  const counts = ctx.engine?.counts || [100, 100];
  const ownCount = finite(counts[team], 100);
  const enemyCount = finite(counts[enemy], 100);
  const overtime = Boolean(ctx.engine?.overtime);
  const timeLeft = finite(ctx.engine?.time, 300);

  const state = ctx.state || {};
  const controllingTeam = state.controllingTeam ?? -1;
  const ownControlled = controllingTeam === team;
  const liveAllies = ctx.allAllies?.length ?? allies.length;
  const disadvantaged = liveAllies < enemyAliveCount && (liveAllies <= 2 || liveAllies + 1 < enemyAliveCount);

  const urgentRecapture = !ownControlled && (enemyCount <= 25 || (!overtime && timeLeft < 20 && ownCount > enemyCount));
  const cautiousRetake = !ownControlled && disadvantaged && !overtime && !urgentRecapture;
  const focusMode = !ownControlled && (overtime || urgentRecapture);

  const slots = [];
  if (focusMode) {
    const primaryCount = overtime || n <= 3 ? n : 3;
    for (let i = 0; i < primaryCount; i++) {
      slots.push({ role: ROLES.OBJECTIVE_PRIMARY, tag: 'zones-focus-paint', slotIndex: i });
    }
    if (n > primaryCount) {
      slots.push({ role: ROLES.ANCHOR_DEFEND, tag: 'zones-focus-anchor', slotIndex: primaryCount });
    }
  } else if (cautiousRetake) {
    // Disadvantaged retake: keep 1 anchor alive on own-side high ground while remaining bots contest safely.
    const anchorCount = n >= 2 ? 1 : 0;
    const primaryCount = n - anchorCount;
    for (let i = 0; i < primaryCount; i++) {
      slots.push({ role: ROLES.OBJECTIVE_PRIMARY, tag: 'zones-retake-paint', slotIndex: i });
    }
    if (anchorCount > 0) {
      slots.push({ role: ROLES.ANCHOR_DEFEND, tag: 'zones-retake-anchor', slotIndex: primaryCount });
    }
  } else if (ownControlled) {
    const template = [
      { role: ROLES.OBJECTIVE_PRIMARY, tag: 'zones-hold-paint' },
      { role: ROLES.VANGUARD_ESCORT, tag: 'zones-front-hold' },
      { role: ROLES.FLANK_PRESSURE, tag: 'zones-flank' },
      { role: ROLES.ANCHOR_DEFEND, tag: 'zones-high-ground' },
    ];
    for (let i = 0; i < Math.min(n, template.length); i++) {
      slots.push({ ...template[i], slotIndex: i });
    }
  } else {
    const template = [
      { role: ROLES.OBJECTIVE_PRIMARY, tag: 'zones-capture-1' },
      { role: ROLES.OBJECTIVE_PRIMARY, tag: 'zones-capture-2' },
      { role: ROLES.VANGUARD_ESCORT, tag: 'zones-front-contest' },
      { role: ROLES.ANCHOR_DEFEND, tag: 'zones-high-ground' },
    ];
    for (let i = 0; i < Math.min(n, template.length); i++) {
      slots.push({ ...template[i], slotIndex: i });
    }
  }

  const zones = Array.isArray(ctx.engine?.stage?.zones) ? ctx.engine.stage.zones : [];
  const stateZones = Array.isArray(state.zones) ? state.zones : [];
  const zoneCov = Array.isArray(ctx.frame?.zoneCoverage) ? ctx.frame.zoneCoverage : [];

  const scoreBonus = (actor, slot) => {
    const meta = safeMeta(weaponMeta, actor);
    if (slot.role === ROLES.ANCHOR_DEFEND) {
      if (meta.isAnchor) return 40;
      if (meta.isShortRange) return -25;
      return 0;
    }
    if (slot.role === ROLES.FLANK_PRESSURE) {
      if (meta.isShortRange) return 25;
      if (meta.isAnchor) return -30;
      return 5;
    }
    if (slot.role === ROLES.VANGUARD_ESCORT) {
      if (meta.isAnchor) return -15;
      return meta.isShortRange ? 15 : 10;
    }
    if (slot.role === ROLES.OBJECTIVE_PRIMARY) {
      if (meta.isSupport) return 20;
      if (meta.isAnchor) return -15;
      return 10;
    }
    return 0;
  };

  const buildGoal = (actor, slot, slotIdx, baseGoal, planState, buildCtx) => {
    const c = buildCtx || ctx;
    const meta = safeMeta(c.weaponMeta, actor);
    const range = finite(meta.range, 12);
    const exclude = excludeList(planState);
    const zIdx = pickZonesIndex(zones, stateZones, zoneCov, team, slotIdx, slot.role);
    const targetZone = zones[zIdx];
    const zoneCenter = posArray(targetZone?.center) || posArray(baseGoal?.pos) || [0, 0, 0];
    const axis = attackAxis(c, zoneCenter);

    if (slot.role === ROLES.ANCHOR_DEFEND) {
      const maxR = Math.max(12, Math.min(24, range * 0.85));
      let hg = c.navCache?.findHighGround?.(zoneCenter, 7, maxR, c.frame, exclude, axis) || null;
      if (!hg) {
        const back = [zoneCenter[0] - axis[0] * 9, zoneCenter[1], zoneCenter[2] - axis[2] * 9];
        hg = snapPlayable(back, c);
      }
      const pos = hg || zoneCenter.slice();
      pushExclude(exclude, pos);
      const dist = horizDist(actor, pos);
      const goal = {
        pos,
        action: 'defend',
      };
      if (dist <= 3.5) {
        goal.aim = [zoneCenter[0], zoneCenter[1] + 0.9, zoneCenter[2]];
      }
      return {
        goal,
        duelMaxDist: Math.max(12, range * 0.95),
        suppressAdvanceDuel: true,
      };
    }

    if (slot.role === ROLES.VANGUARD_ESCORT) {
      const forwardDist = ownControlled ? 9.5 : 2.5;
      const towardPos = [
        zoneCenter[0] + axis[0] * (forwardDist + 4),
        zoneCenter[1],
        zoneCenter[2] + axis[2] * (forwardDist + 4),
      ];
      let choke = c.navCache?.findForwardNode?.(zoneCenter, towardPos, forwardDist, exclude) || null;
      if (!choke) {
        choke = snapPlayable([
          zoneCenter[0] + axis[0] * forwardDist,
          zoneCenter[1],
          zoneCenter[2] + axis[2] * forwardDist,
        ], c);
      }
      const pos = choke || zoneCenter.slice();
      pushExclude(exclude, pos);
      const dist = horizDist(actor, pos);
      const goal = {
        pos,
        action: ownControlled ? 'defend' : 'paint',
      };
      if (!ownControlled && targetZone) {
        goal.zoneCenter = zoneCenter.slice();
        if (Array.isArray(targetZone.size)) goal.zoneSize = targetZone.size.slice();
      }
      if (ownControlled && dist <= 4.0) {
        goal.aim = [pos[0] + axis[0] * 8, pos[1] + 0.8, pos[2] + axis[2] * 8];
      }
      return {
        goal,
        duelMaxDist: 14,
        suppressAdvanceDuel: false,
      };
    }

    if (slot.role === ROLES.FLANK_PRESSURE) {
      const sideSign = (slotIdx % 2 === 0 ? 1 : -1) * (team === 0 ? 1 : -1);
      let flank = c.navCache?.findFlankNode?.(zoneCenter, axis, sideSign, 8, 17, exclude) || null;
      if (!flank) {
        const perpX = -axis[2] * sideSign;
        const perpZ = axis[0] * sideSign;
        flank = snapPlayable([
          zoneCenter[0] + axis[0] * 4 + perpX * 9,
          zoneCenter[1],
          zoneCenter[2] + axis[2] * 4 + perpZ * 9,
        ], c);
      }
      const post = flank || zoneCenter.slice();
      pushExclude(exclude, post);
      const pos = ownControlled ? zoneInspection(c, actor, post, targetZone, true, exclude) : post;
      return {
        goal: { pos, action: 'defend' },
        duelMaxDist: 13,
        suppressAdvanceDuel: false,
      };
    }

    // OBJECTIVE_PRIMARY
    let pos = null;
    if (targetZone) {
      pos = zonePaintOffset(targetZone, slotIdx, team, c, exclude);
    }
    if (!pos) pos = posArray(baseGoal?.pos) || zoneCenter.slice();
    pushExclude(exclude, pos);
    const repaintOwned = ownControlled && zoneNeedsRepaint(zoneCov, zIdx, team);
    if (ownControlled && !repaintOwned) pos = zoneInspection(c, actor, pos, targetZone, false, exclude);
    const goal = {
      pos,
      action: ownControlled && !focusMode && !repaintOwned ? 'defend' : 'paint',
    };
    if (goal.action === 'paint' && targetZone) {
      goal.zoneCenter = zoneCenter.slice();
      if (Array.isArray(targetZone.size)) goal.zoneSize = targetZone.size.slice();
    }
    return {
      goal,
      duelMaxDist: focusMode ? 8 : 12,
      suppressAdvanceDuel: false,
    };
  };

  return {
    slots,
    focusMode,
    needsBaseGoal: zones.length === 0,
    scoreBonus,
    buildGoal,
  };
}

function towerForwardTarget(ctx, towerPos, lookAhead = 10, dirSign = 1) {
  const team = ctx.team === 1 ? 1 : 0;
  const path = ctx.engine?.stage?.tower?.path;
  if (Array.isArray(path) && path.length >= 2) {
    let bestIdx = 0;
    let bestD = Infinity;
    for (let i = 0; i < path.length; i++) {
      const p = path[i];
      if (!Array.isArray(p) || p.length < 3) continue;
      const d = (p[0] - towerPos[0]) ** 2 + (p[2] - towerPos[2]) ** 2;
      if (d < bestD) { bestD = d; bestIdx = i; }
    }
    const dir = (team === 0 ? 1 : -1) * (dirSign < 0 ? -1 : 1);
    let accum = 0;
    let idx = bestIdx;
    while (accum < lookAhead) {
      const next = idx + dir;
      if (next < 0 || next >= path.length) break;
      const a = path[idx];
      const b = path[next];
      accum += Math.hypot(b[0] - a[0], b[2] - a[2]);
      idx = next;
    }
    const target = path[idx];
    if (Array.isArray(target) && target.length >= 3) {
      const dx = target[0] - towerPos[0];
      const dz = target[2] - towerPos[2];
      const len = Math.hypot(dx, dz);
      const baseAxis = attackAxis(ctx, towerPos);
      const axis = len > 1e-3 ? [dx / len, 0, dz / len] : [baseAxis[0] * dirSign, 0, baseAxis[2] * dirSign];
      return { point: target.slice(), axis };
    }
  }
  const baseAxis = attackAxis(ctx, towerPos);
  const axis = [baseAxis[0] * dirSign, 0, baseAxis[2] * dirSign];
  return {
    point: [towerPos[0] + axis[0] * lookAhead, towerPos[1], towerPos[2] + axis[2] * lookAhead],
    axis,
  };
}

function isActorOnTower(actor, towerPos, halfSize) {
  if (actor?.onTower === true || actor?._rankedOnTower === true) return true;
  if (actor?.onTower === false || actor?._rankedOnTower === false) return false;
  const p = posArray(actor);
  if (!p || !towerPos) return false;
  const dy = p[1] - towerPos[1];
  return Math.abs(p[0] - towerPos[0]) <= halfSize
    && Math.abs(p[2] - towerPos[2]) <= halfSize
    && dy >= -0.35 && dy <= 0.5;
}

export function getTowerPlan(ctx) {
  const { ROLES, weaponMeta } = ctx;
  const team = ctx.team === 1 ? 1 : 0;
  const enemy = 1 - team;
  const allies = Array.isArray(ctx.allies) ? ctx.allies : [];
  const enemyAliveCount = finite(ctx.enemyAliveCount, 0);
  const n = Math.max(1, allies.length);

  const state = ctx.state || {};
  const towerPos = posArray(state.position) || [0, 0, 0];
  const riders = Array.isArray(state.riders) ? state.riders : [0, 0];
  const ownRiders = finite(riders[team], 0);
  const enemyRiders = finite(riders[enemy], 0);
  const halfSize = finite(ctx.engine?.stage?.tower?.halfSize, 1.4);

  const cpIdx = Math.trunc(finite(state.checkpointIndex?.[team], 0));
  const cpCleared = Boolean(state.checkpointCleared?.[team]?.[cpIdx]);
  const cpProgress = finite(state.checkpointProgress?.[team]?.[cpIdx], 0);
  const atCheckpoint = ownRiders > 0 && !cpCleared && cpProgress > 0;

  const overtime = Boolean(ctx.engine?.overtime);
  const overtimeTeam = ctx.engine?.overtimeTeam ?? -1;
  const enemyCount = finite(ctx.engine?.counts?.[enemy], 100);
  const focusMode = overtime || (ownRiders === 0 && enemyRiders === 0 && enemyCount <= 20);

  const botRiderCount = allies.filter((a) => isActorOnTower(a, towerPos, halfSize)).length;
  const nonAssignableOwnRiders = Math.max(0, ownRiders - botRiderCount);
  let desiredTotalRiders = 1;
  if (ownRiders === 0 && enemyRiders === 0) {
    desiredTotalRiders = Math.min(2, n);
  } else if (n >= 2 && atCheckpoint && (ctx.allAllies?.length ?? allies.length) > enemyAliveCount) {
    desiredTotalRiders = 2;
  } else if (n >= 2 && overtime && overtimeTeam === team && ownRiders === 0) {
    desiredTotalRiders = 2;
  }
  const rideSlots = Math.max(0, desiredTotalRiders - nonAssignableOwnRiders);

  const slots = [];
  for (let i = 0; i < Math.min(n, rideSlots); i++) {
    slots.push({
      role: ROLES.OBJECTIVE_PRIMARY,
      tag: i === 0 ? 'tower-ride' : (ownRiders === 0 && enemyRiders === 0 ? 'tower-contest-ride' : (atCheckpoint ? 'tower-checkpoint-boost' : 'tower-overtime-ride')),
      slotIndex: i,
    });
  }

  const supportRoles = enemyRiders > 0
    ? [
        { role: ROLES.VANGUARD_ESCORT, tag: 'tower-intercept' },
        { role: ROLES.ANCHOR_DEFEND, tag: 'tower-overwatch-intercept' },
        { role: ROLES.FLANK_PRESSURE, tag: 'tower-flank-intercept' },
      ]
    : [
        { role: ROLES.VANGUARD_ESCORT, tag: 'tower-vanguard' },
        { role: ROLES.FLANK_PRESSURE, tag: 'tower-flank' },
        { role: ROLES.ANCHOR_DEFEND, tag: 'tower-overwatch' },
      ];

  for (let i = 0; slots.length < n && i < supportRoles.length; i++) {
    slots.push({ ...supportRoles[i], slotIndex: slots.length });
  }

  const forward = towerForwardTarget(ctx, towerPos, 10);

  const scoreBonus = (actor, slot) => {
    const meta = safeMeta(weaponMeta, actor);
    const riding = isActorOnTower(actor, towerPos, halfSize);
    if (slot.role === ROLES.OBJECTIVE_PRIMARY) {
      if (riding) return 120;
      let bonus = meta.isAnchor ? -30 : (meta.isSupport ? 25 : 15);
      const d = horizDist(actor, towerPos);
      if (Number.isFinite(d)) bonus += Math.max(0, 20 - d * 0.5);
      return bonus;
    }
    if (riding && ownRiders <= 1) return -80;
    if (slot.role === ROLES.ANCHOR_DEFEND) {
      if (meta.isAnchor) return 45;
      if (meta.isShortRange) return -25;
      return 0;
    }
    if (slot.role === ROLES.FLANK_PRESSURE) {
      if (meta.isShortRange) return 25;
      if (meta.isAnchor) return -25;
      return 5;
    }
    if (slot.role === ROLES.VANGUARD_ESCORT) {
      return meta.isAnchor ? -10 : 15;
    }
    return 0;
  };

  const buildGoal = (actor, slot, slotIdx, baseGoal, planState, buildCtx) => {
    const c = buildCtx || ctx;
    const meta = safeMeta(c.weaponMeta, actor);
    const range = finite(meta.range, 12);
    const exclude = excludeList(planState);
    const liveTowerPos = posArray(c.state?.position) || towerPos;

    if (slot.role === ROLES.OBJECTIVE_PRIMARY) {
      const mounted = isActorOnTower(actor, liveTowerPos, halfSize);
      // Already riding: holdGroundedTowerRider locks deck position, so allow full weapon-range self-defense.
      if (mounted) {
        return {
          goal: {
            pos: liveTowerPos.slice(),
            action: 'ride',
          },
          duelMaxDist: Math.min(16, Math.max(10, range * 0.95)),
          suppressAdvanceDuel: false,
        };
      }
      // When an enemy is on the tower (riders[enemy] > 0), clear them first instead of suiciding under the deck.
      if (enemyRiders > 0) {
        const distToTower = horizDist(actor, liveTowerPos);
        const goal = {
          pos: liveTowerPos.slice(),
          action: 'ride',
        };
        if (distToTower <= Math.max(6, range * 0.9)) {
          goal.aim = [liveTowerPos[0], liveTowerPos[1] + 0.9, liveTowerPos[2]];
        }
        return {
          goal,
          duelMaxDist: Math.min(range * 0.85, 14),
          suppressAdvanceDuel: false,
        };
      }
      return {
        goal: {
          pos: liveTowerPos.slice(),
          action: 'ride',
        },
        duelMaxDist: 5.5,
        suppressAdvanceDuel: false,
      };
    }

    if (slot.role === ROLES.VANGUARD_ESCORT) {
      if (enemyRiders > 0) {
        // Follow reverse rail path toward our spawn so bent rails (e.g. halyard) stay on-stage.
        const enemyAdvance = towerForwardTarget(c, liveTowerPos, 10, -1);
        const interceptDist = 7.0;
        const defensePoint = enemyAdvance.point;
        let pos = c.navCache?.findForwardNode?.(liveTowerPos, defensePoint, interceptDist, exclude) || null;
        if (!pos) pos = snapPlayable(defensePoint, c) || liveTowerPos.slice();
        pushExclude(exclude, pos);
        const distToTower = horizDist(actor, liveTowerPos);
        const goal = { pos, action: 'defend' };
        if (distToTower <= Math.max(7, range * 0.95)) {
          goal.aim = [liveTowerPos[0], liveTowerPos[1] + 0.9, liveTowerPos[2]];
        }
        return {
          goal,
          duelMaxDist: 16,
          suppressAdvanceDuel: false,
        };
      }
      const leadDist = ownRiders > 0 ? 9.5 : 7.0;
      let pos = c.navCache?.findForwardNode?.(liveTowerPos, forward.point, leadDist, exclude) || null;
      if (!pos) {
        pos = snapPlayable([
          liveTowerPos[0] + forward.axis[0] * leadDist,
          liveTowerPos[1],
          liveTowerPos[2] + forward.axis[2] * leadDist,
        ], c) || baseGoal?.pos || liveTowerPos.slice();
      }
      pushExclude(exclude, pos);
      return {
        goal: { pos, action: 'paint' },
        duelMaxDist: 16,
        suppressAdvanceDuel: false,
      };
    }

    if (slot.role === ROLES.FLANK_PRESSURE) {
      const sideSign = (slotIdx % 2 === 0 ? 1 : -1) * (team === 0 ? 1 : -1);
      const anchor = enemyRiders > 0 ? liveTowerPos : forward.point;
      let flank = c.navCache?.findFlankNode?.(anchor, forward.axis, sideSign, 7, 17, exclude) || null;
      if (!flank) {
        const perpX = -forward.axis[2] * sideSign;
        const perpZ = forward.axis[0] * sideSign;
        flank = snapPlayable([
          anchor[0] + perpX * 8,
          anchor[1],
          anchor[2] + perpZ * 8,
        ], c) || baseGoal?.pos || liveTowerPos.slice();
      }
      pushExclude(exclude, flank);
      return {
        goal: { pos: flank, action: 'paint' },
        duelMaxDist: 14,
        suppressAdvanceDuel: false,
      };
    }

    // ANCHOR_DEFEND
    const maxR = Math.max(14, Math.min(26, range * 0.85));
    const anchorEnemyAdvance = enemyRiders > 0 ? towerForwardTarget(c, liveTowerPos, 10, -1) : null;
    const anchorBackAxis = anchorEnemyAdvance
      ? [-anchorEnemyAdvance.axis[0], 0, -anchorEnemyAdvance.axis[2]]
      : forward.axis;
    let hg = c.navCache?.findHighGround?.(liveTowerPos, 7, maxR, c.frame, exclude, anchorBackAxis) || null;
    if (!hg) {
      hg = snapPlayable(anchorEnemyAdvance
        ? anchorEnemyAdvance.point
        : [
          liveTowerPos[0] - forward.axis[0] * 10,
          liveTowerPos[1],
          liveTowerPos[2] - forward.axis[2] * 10,
        ], c) || baseGoal?.pos || liveTowerPos.slice();
    }
    pushExclude(exclude, hg);
    const distToGoal = horizDist(actor, hg);
    const goal = {
      pos: hg,
      action: 'defend',
    };
    if (enemyRiders > 0 && distToGoal <= 4.0) {
      goal.aim = [liveTowerPos[0], liveTowerPos[1] + 0.9, liveTowerPos[2]];
    }
    return {
      goal,
      duelMaxDist: Math.max(14, range * 0.95),
      suppressAdvanceDuel: true,
    };
  };

  return {
    slots,
    focusMode,
    needsBaseGoal: false,
    scoreBonus,
    buildGoal,
  };
}
