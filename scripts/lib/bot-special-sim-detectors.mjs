import { isJustifiedStall, isValidOutput } from './bot-special-sim-contracts.mjs';

export function createDetectors(G) {
  const work = { raycast: 0, segment: 0, los: 0, groundHeight: 0, regionStats: 0 };
  const episodes = [];
  const activeByActor = new Map();
  const projOrigin = new WeakMap();
  const botTimingsMs = [];

  // Wrap physics & level work counters idempotently
  if (G) {
    G._simWorkTarget = work;
    if (!G._simWrapped) {
      G._simWrapped = true;
      if (G.physics) {
        const p = G.physics;
        const origRay = p.raycast.bind(p);
        const origSeg = p.segment.bind(p);
        const origLos = p.los.bind(p);
        p.raycast = (...args) => { G._simWorkTarget.raycast++; return origRay(...args); };
        p.segment = (...args) => { G._simWorkTarget.segment++; return origSeg(...args); };
        p.los = (...args) => { G._simWorkTarget.los++; return origLos(...args); };
      }
      if (G.level?.groundHeight) {
        const lv = G.level;
        const origGh = lv.groundHeight.bind(lv);
        lv.groundHeight = (...args) => { G._simWorkTarget.groundHeight++; return origGh(...args); };
      }
    }
  }

  function snapshotWork() {
    return { ...work };
  }

  function getOrStartEpisode(actor, specialId, timeSec) {
    let ep = activeByActor.get(actor);
    if (ep && ep.special === specialId && !ep.closed) return ep;
    if (ep && !ep.closed) finalizeEpisode(actor, ep, timeSec, 'replaced');
    ep = {
      actorId: actor.id ?? actor.slot ?? 0,
      special: specialId,
      startTime: timeSec,
      endTime: null,
      closed: false,
      recoverDeadline: null,
      originPos: actor.pos ? { x: actor.pos.x, y: actor.pos.y, z: actor.pos.z } : null,
      prevPos: actor.pos ? { x: actor.pos.x, y: actor.pos.y, z: actor.pos.z } : null,
      travelDist: 0,
      maxSpeed: 0,
      ticks: 0,
      expectedMoveTicks: 0,
      stallTicks: 0,
      curStallSec: 0,
      maxStallSec: 0,
      prevHeading: null,
      reversals: 0,
      projectiles: 0,
      mainShotsDuringSpecial: 0,
      stormThrown: 0,
      coolersCreated: 0,
      supportObjectsCreated: 0,
      domesCreated: 0,
      inhaleFrames: 0,
      stampFrames: 0,
      actions: [],
      events: [],
      obstructedShots: 0,
      totalShotsChecked: 0,
      earlyWallImpacts: 0,
      consecutiveWallShots: 0,
      maxConsecutiveWallShots: 0,
      waterDeaths: 0,
      interruptedByEnemy: false,
      nanCount: 0,
      blindTrackViolations: 0,
      yawErrors: [],
      hung: false,
      returnFailure: false,
      rayTicks: [],
      ghTicks: [],
      trace: [],
      lastDamageTime: -999,
      lastVisibleTargetPos: null,
      wasLost: false,
      wasTargetVisible: false,
    };
    activeByActor.set(actor, ep);
    episodes.push(ep);
    return ep;
  }

  function finalizeEpisode(actor, ep, timeSec, reason) {
    if (ep.closed) return;
    ep.closed = true;
    ep.endTime = timeSec;
    ep.endReason = reason;
    // Check return distance for inkjet / zipcaster
    if ((ep.special === 'inkjet' || ep.special === 'zipcaster') && ep.originPos && actor.alive && !ep.interruptedByEnemy) {
      const d = Math.hypot(actor.pos.x - ep.originPos.x, actor.pos.z - ep.originPos.z);
      ep.returnDistance = d;
      if (d > 2.0 && actor.superJumpState && (reason !== 'sim-end' || timeSec - ep.startTime >= 15.0)) {
        ep.returnFailure = true;
      }
    }
    if (ep.special === 'tacticooler' && (G?.projectiles?._s3SupportCoolers?.some(c => c.owner === actor || c.team === actor.team) || G?.projectiles?._s3SupportCoolerThrows?.some(c => c.owner === actor || c.team === actor.team))) ep.coolersCreated = Math.max(ep.coolersCreated, 1);
    ep.validOutput = isValidOutput(ep.special, ep);
    ep.zeroOutput = !ep.interruptedByEnemy && !ep.validOutput && !(reason === 'sim-end' && (timeSec - ep.startTime) < 0.45);
  }

  function recordShotCheck(actor, specialId, origin, dir, targetEnemy) {
    const ep = activeByActor.get(actor);
    if (!ep || ep.closed) return;
    if (specialId === 'zipcaster' || specialId === 'tentaMissiles' || specialId === 'killerWail') return;
    if (!G?.physics?.raycast || !origin || !dir) return;
    ep.totalShotsChecked++;
    const hit = G.physics.raycast(origin, dir, 4.0);
    const isWall = hit?.hit && Math.abs(hit.normal?.y ?? 1) < 0.5 && hit.distance < 1.8;
    const enemyDist = targetEnemy?.pos ? Math.hypot(targetEnemy.pos.x - origin.x, targetEnemy.pos.z - origin.z) : Infinity;
    if (isWall && hit.distance < enemyDist * 0.65) {
      ep.obstructedShots++;
      ep.consecutiveWallShots++;
      if (ep.consecutiveWallShots > ep.maxConsecutiveWallShots) {
        ep.maxConsecutiveWallShots = ep.consecutiveWallShots;
      }
    } else {
      ep.consecutiveWallShots = 0;
    }
  }

  function onStormThrow(actor, bomb) {
    const ep = activeByActor.get(actor);
    if (!ep || ep.closed) return;
    ep.stormThrown++;
    if (bomb?.vel) recordShotCheck(actor, 'storm', bomb.pos, bomb.vel, actor.bot?.target);
  }
  function onProjectilePush(p) {
    if (!p?.owner) return;
    const ep = activeByActor.get(p.owner);
    if (!ep || ep.closed) return;
    if (p.pos) {
      projOrigin.set(p, { x: p.pos.x, y: p.pos.y, z: p.pos.z, actor: p.owner, special: ep.special });
    }
    if (p.s3AllSpecial || p.wid === 'trizooka' || p.wid === 'inkVac' || p.s3SpecialWeapon?.id === 'trizooka' || p.s3SpecialWeapon?.id === 'inkVac') {
      ep.projectiles++;
      recordShotCheck(p.owner, ep.special, p.pos, p.vel ? { x: p.vel.x, y: p.vel.y, z: p.vel.z } : p.owner.aimDir, p.owner.bot?.target);
    } else if (ep.special === 'zipcaster' || ep.special === 'killerWail') {
      ep.mainShotsDuringSpecial++;
    }
  }

  function onProjectileImpact(p, hit) {
    const meta = projOrigin.get(p);
    if (!meta) return;
    const ep = activeByActor.get(meta.actor);
    if (!ep) return;
    if (meta.special === 'zipcaster' || meta.special === 'tentaMissiles' || meta.special === 'killerWail') return;
    if (hit?.hit && Math.abs(hit.normal?.y ?? 1) < 0.5 && p.pos) {
      const dist = Math.hypot(p.pos.x - meta.x, p.pos.y - meta.y, p.pos.z - meta.z);
      if (dist < 2.2) {
        ep.earlyWallImpacts++;
      }
    }
  }

  function onSpecialEvent(e) {
    const actor = e?.actor;
    if (!actor) return;
    let ep = activeByActor.get(actor);
    if ((!ep || ep.closed) && e.event === 'kit:bubbler:deploy') {
      ep = getOrStartEpisode(actor, 'bubbler', actor.world?.time ?? 0);
      ep.domesCreated = Math.max(ep.domesCreated, 1);
      ep.events.push({ event: e.event, special: 'bubbler', action: 'deploy' });
      finalizeEpisode(actor, ep, ep.startTime, 'instant-deploy');
      return;
    }
    if (!ep || ep.closed) return;
    ep.events.push({ event: e.event || 'all:special', special: e.special, action: e.action });
    if (e.action) ep.actions.push(e.action);
  }

  function onActorSplatted(actor, cause, timeSec) {
    const ep = activeByActor.get(actor);
    if (!ep) return;
    const isWaterOrFall = cause === 'water' || cause === 'fall' || cause === 'outOfBounds';
    if (isWaterOrFall) {
      // Attribute if active or within 1.5s post-special
      if (!ep.closed || (ep.endTime !== null && timeSec - ep.endTime <= 1.5)) {
        ep.waterDeaths++;
      }
    } else if (!ep.closed) {
      ep.interruptedByEnemy = true;
      finalizeEpisode(actor, ep, timeSec, 'splatted');
    }
  }

  function stepActorTick(actor, dt, timeSec, tickWorkDelta) {
    const sa = actor.specialActive;
    let ep = activeByActor.get(actor);
    if (sa && actor.alive) {
      const spId = sa.id || actor.weapon?.special;
      ep = getOrStartEpisode(actor, spId, timeSec);
    } else if (ep && !ep.closed) {
      // Wait for superJump return (inkjet/zipcaster) up to 2.0s before closing
      if (actor.superJumpState && timeSec - ep.startTime < 15.0) {
        // still returning
      } else {
        finalizeEpisode(actor, ep, timeSec, 'ended');
      }
    }

    if (!ep || ep.closed) return;

    ep.ticks++;
    ep.rayTicks.push(tickWorkDelta.raycast + tickWorkDelta.segment + tickWorkDelta.los);
    ep.ghTicks.push(tickWorkDelta.groundHeight);

    const phase = sa?.phase || 'active';
    if (ep.special === 'inkVac' && phase === 'inhale') ep.inhaleFrames++;
    if (ep.special === 'ultraStamp' && actor.intent?.fire && phase !== 'aimThrow') ep.stampFrames++;
    if (ep.special === 'tacticooler' && (G?.projectiles?._s3SupportCoolers?.some(c => c.owner === actor || c.team === actor.team) || G?.projectiles?._s3SupportCoolerThrows?.some(c => c.owner === actor || c.team === actor.team))) ep.coolersCreated = Math.max(ep.coolersCreated, 1);
    if (ep.special === 'bubbler' && G?.projectiles?._s3BigBubblerDomes?.some(d => d.owner === actor || d.team === actor.team)) ep.domesCreated = Math.max(ep.domesCreated, 1);

    // NaN checks
    if (!Number.isFinite(actor.aimYaw) || !Number.isFinite(actor.aimPitch) ||
        !Number.isFinite(actor.pos.x) || !Number.isFinite(actor.pos.y) || !Number.isFinite(actor.pos.z)) {
      ep.nanCount++;
    }

    // Water / Fall check directly on physics position
    if (G?.level && actor.pos.y < -1.2) {
      const gh = G.level.groundHeight(actor.pos.x, actor.pos.z, actor.pos.y + 0.6);
      if (gh === -Infinity) {
        ep.waterDeaths++;
      }
    }

    // Movement / stall / oscillation check
    const dx = actor.pos.x - ep.prevPos.x;
    const dz = actor.pos.z - ep.prevPos.z;
    const stepD = Math.hypot(dx, dz);
    ep.travelDist += stepD;
    const spd = stepD / Math.max(1e-4, dt);
    if (spd > ep.maxSpeed) ep.maxSpeed = spd;
    ep.prevPos.x = actor.pos.x; ep.prevPos.y = actor.pos.y; ep.prevPos.z = actor.pos.z;

    const justified = isJustifiedStall(ep.special, phase, timeSec - ep.startTime, sa);
    if (!justified) {
      ep.expectedMoveTicks++;
      if (stepD < 0.015) {
        ep.stallTicks++;
        ep.curStallSec += dt;
        if (ep.curStallSec > ep.maxStallSec) ep.maxStallSec = ep.curStallSec;
      } else {
        ep.curStallSec = 0;
        const hd = Math.atan2(dx, dz);
        if (ep.prevHeading !== null) {
          let diff = Math.abs(hd - ep.prevHeading);
          if (diff > Math.PI) diff = 2 * Math.PI - diff;
          if (diff > 2.35) ep.reversals++;
        }
        ep.prevHeading = hd;
      }
    } else {
      ep.curStallSec = 0;
    }

    // Aim deviation & blind-track check
    const target = actor.bot?.target;
    if (target && target.alive && target.pos && actor.bot?.seeTimer > 0) {
      const vis = G.physics ? G.physics.los(
        { x: actor.pos.x, y: actor.pos.y + 1.1, z: actor.pos.z },
        { x: target.pos.x, y: target.pos.y + 0.85, z: target.pos.z }
      ) : true;
      if (vis) {
        ep.wasTargetVisible = true;
        ep.lastVisibleTargetPos = { x: target.pos.x, y: target.pos.y, z: target.pos.z };
        const tx = target.pos.x - actor.pos.x, tz = target.pos.z - actor.pos.z;
        if (tx * tx + tz * tz > 0.25) {
          const wantYaw = Math.atan2(tx, tz);
          let err = Math.abs(actor.aimYaw - wantYaw);
          if (err > Math.PI) err = 2 * Math.PI - err;
          if (actor.intent?.fire || actor.intent?.sub) ep.yawErrors.push(err);
        }
      } else if (ep.wasTargetVisible && ep.lastVisibleTargetPos && (ep.special === 'killerWail' || ep.special === 'trizooka' || ep.special === 'crabTank' || ep.special === 'inkjet')) {
        // Check if bot aim tracks the occluded live target instead of last seen position
        const liveYaw = Math.atan2(target.pos.x - actor.pos.x, target.pos.z - actor.pos.z);
        const lastYaw = Math.atan2(ep.lastVisibleTargetPos.x - actor.pos.x, ep.lastVisibleTargetPos.z - actor.pos.z);
        let sep = Math.abs(liveYaw - lastYaw);
        if (sep > Math.PI) sep = 2 * Math.PI - sep;
        if (sep > 0.45) {
          let errLive = Math.abs(actor.aimYaw - liveYaw);
          if (errLive > Math.PI) errLive = 2 * Math.PI - errLive;
          let errLast = Math.abs(actor.aimYaw - lastYaw);
          if (errLast > Math.PI) errLast = 2 * Math.PI - errLast;
          if (errLive < 0.12 && errLast > 0.35 && (actor.intent?.fire || actor.intent?.sub)) {
            ep.blindTrackViolations++;
          }
        }
      }
    }

    // Hang check (> 16s active)
    if (timeSec - ep.startTime > 16.0) {
      ep.hung = true;
      finalizeEpisode(actor, ep, timeSec, 'hung');
    }

    // Ring buffer trace (last 60 ticks)
    if (ep.trace.length >= 60) ep.trace.shift();
    ep.trace.push({
      t: Number(timeSec.toFixed(3)),
      phase,
      pos: [Number(actor.pos.x.toFixed(2)), Number(actor.pos.y.toFixed(2)), Number(actor.pos.z.toFixed(2))],
      yaw: Number(actor.aimYaw.toFixed(3)),
      fire: !!actor.intent?.fire,
      sub: !!actor.intent?.sub,
      ray: tickWorkDelta.raycast + tickWorkDelta.segment,
    });
  }

  function closeAll(timeSec) {
    for (const [actor, ep] of activeByActor.entries()) {
      if (!ep.closed) finalizeEpisode(actor, ep, timeSec, 'sim-end');
    }
  }

  return {
    work,
    episodes,
    botTimingsMs,
    snapshotWork,
    onStormThrow,
    onProjectilePush,
    onProjectileImpact,
    onSpecialEvent,
    onActorSplatted,
    stepActorTick,
    closeAll,
  };
}
