// Read-only audit of bot movement that a human player would not produce.
//
// INKWAVE-internal heuristics, not Splatoon 3 frame data: each counter marks a
// pattern that reads as "bot" when watched (back-and-forth dithering, circling
// on the spot, squid/human flicker, needless jumps, walking where a player would
// swim, look-around spins, walking backwards, pushing into walls). The audit
// never writes to actors, brains or the PRNG, and runs only with --trace.
//
// Per-actor output: counters (ticks or events), a per-brain-mode split and
// `ctx`, a small map of "<pattern>:<context>" -> count used to locate causes.

const TWO_PI = Math.PI * 2;
const wrap = (r) => {
  let x = r % TWO_PI;
  if (x > Math.PI) x -= TWO_PI; else if (x < -Math.PI) x += TWO_PI;
  return x;
};

export const MOTION_AUDIT_THRESHOLDS = Object.freeze({
  moveSpeed: 1.0,          // m/s: below this the heading is noise
  reverseDeg: 135,         // heading change that counts as a reversal
  reverseLagSec: 0.3,      // compare against the heading this long ago
  ditherWindowSec: 1.5,    // >= 3 reversals in this window = dithering
  loopWindowSec: 3.0,      // path vs. net displacement window
  loopPathM: 6.0,
  loopNetM: 1.5,
  idleSpeed: 0.3,
  idleMinSec: 1.0,
  squidFlickerSec: 0.15,   // a squid/human state held shorter than this
  walkTravelSpeed: 2.0,
  spinRadPerSec: 6.0,      // ~344 deg/s without a target
  faceAwayDeg: 100,
  flatJumpDy: 0.3,
  swimWobbleRadPerSec: 1.5,
  microHopSec: 0.1,
});

function fresh() {
  return {
    controllableTicks: 0,
    reversals: 0,
    reversalsFight: 0,
    ditherTicks: 0,
    ditherTicksFight: 0,
    loopTicks: 0,
    idleTicks: 0,
    squidToggles: 0,
    squidFlickers: 0,
    jumps: 0,
    flatJumps: 0,
    walkOwnInkTicks: 0,
    walkEnemyInkTicks: 0,
    spinTicks: 0,
    faceAwayTicks: 0,
    wallPushTicks: 0,
    swimTicks: 0,
    swimWobbles: 0,
    microHops: 0,
    byMode: {},
    ctx: {},
  };
}

const bump = (map, key) => { map[key] = (map[key] || 0) + 1; };

export function createBotMotionAudit({ actors = [], brains = [], stepSec = 1 / 60 } = {}) {
  const T = MOTION_AUDIT_THRESHOLDS;
  const lagTicks = Math.max(1, Math.round(T.reverseLagSec / stepSec));
  const loopTicks = Math.max(1, Math.round(T.loopWindowSec / stepSec));
  const cosReverse = Math.cos(T.reverseDeg * Math.PI / 180);
  const faceAwayRad = T.faceAwayDeg * Math.PI / 180;
  const states = actors.map((actor, i) => ({
    actor,
    brain: brains[i] || actor?.bot || null,
    c: fresh(),
    headX: new Float32Array(lagTicks), headZ: new Float32Array(lagTicks), headOk: new Uint8Array(lagTicks), headI: 0,
    posX: new Float32Array(loopTicks), posZ: new Float32Array(loopTicks), stepLen: new Float32Array(loopTicks), posI: 0, posN: 0, pathSum: 0,
    revTimes: [], lastReverseT: -Infinity,
    idleStreak: 0,
    squid: null, squidSince: 0,
    prevGrounded: true, jumpStartY: NaN, jumpFlatCandidate: false, jumpWhy: '',
    prevYaw: NaN, prevX: NaN, prevZ: NaN,
    prevHeading: NaN, prevHeadRate: 0,
    airSince: NaN, airCtx: '', lastGroundTeam: 0,
    prevJumpCd: NaN, prevDodgeCd: NaN, cdSetT: -Infinity, cdSrc: '',
  }));

  function controllable(a) {
    return a && a.alive !== false && !a.superJumpState && !a.specialActive && !a.climbing
      && !((a.invuln || 0) > 0 && !a.grounded);
  }

  // An excluded stretch (death, super jump, special, climb) breaks every rolling
  // window: headings, positions and jump/dodge cooldown history start over.
  function reset(st) {
    st.prevX = NaN; st.prevYaw = NaN; st.idleStreak = 0; st.posN = 0; st.posI = 0; st.pathSum = 0; st.revTimes.length = 0;
    st.lastReverseT = -Infinity; st.headOk.fill(0); st.headI = 0;
    st.squid = null; st.prevGrounded = true; st.jumpStartY = NaN; st.prevHeading = NaN; st.prevHeadRate = 0; st.airSince = NaN;
    st.prevJumpCd = NaN; st.prevDodgeCd = NaN; st.cdSetT = -Infinity; st.cdSrc = '';
  }

  function pathBand(b) {
    if (!b?.path) return 'nopath';
    const rem = typeof b._pathRemaining === 'function' ? b._pathRemaining() : NaN;
    return !Number.isFinite(rem) ? 'nopath' : rem > 5 ? 'far' : rem > 1.5 ? 'mid' : 'near';
  }

  function afterTick(tick) {
    const now = tick * stepSec;
    for (const st of states) {
      const a = st.actor, b = st.brain, c = st.c;
      if (!controllable(a) || !a.pos) { reset(st); continue; }
      c.controllableTicks++;
      const modeKey = String(b?.mode || 'none');
      const m = c.byMode[modeKey] || (c.byMode[modeKey] = {
        ticks: 0, reversals: 0, ditherTicks: 0, loopTicks: 0, squidToggles: 0, squidFlickers: 0, walkOwnInkTicks: 0, flatJumps: 0, wallPushTicks: 0,
      });
      m.ticks++;
      const it = a.intent || {};
      const wr = a.weaponRunner;
      const fight = b?.mode === 'fight' && !!b?.target && (b.seeTimer || 0) > 1 + 1e-9;
      const vx = a.vel?.x || 0, vz = a.vel?.z || 0;
      const speed = Math.hypot(vx, vz);
      // A roller/brush flick or a slosher swing is a firing action too.
      const firing = !!it.fire || !!wr?.charging || !!wr?.streaming
        || (Number.isFinite(wr?.flick) && wr.flick >= 0) || (Number.isFinite(wr?.slosh) && wr.slosh >= 0);
      // The realized form after Actor.update: a squid request refused while the
      // weapon is busy leaves the actor visibly in kid form.
      const squid = a.form === 'squid';

      // Heading reversals; three inside ditherWindowSec is dithering.
      const k = st.headI;
      const okNow = speed >= T.moveSpeed;
      if (okNow && st.headOk[k]) {
        const dot = (vx * st.headX[k] + vz * st.headZ[k]) / speed;
        if (dot <= cosReverse && now - st.lastReverseT >= T.reverseLagSec) {
          st.lastReverseT = now;
          c.reversals++; m.reversals++;
          if (fight) c.reversalsFight++;
          st.revTimes.push(now);
        }
      }
      st.headX[k] = okNow ? vx / speed : 0; st.headZ[k] = okNow ? vz / speed : 0; st.headOk[k] = okNow ? 1 : 0;
      st.headI = (k + 1) % lagTicks;
      while (st.revTimes.length && now - st.revTimes[0] > T.ditherWindowSec) st.revTimes.shift();
      if (st.revTimes.length >= 3) {
        c.ditherTicks++; m.ditherTicks++;
        if (fight) c.ditherTicksFight++;
        bump(c.ctx, `dither:${modeKey},${squid ? 'squid' : 'human'},${firing ? 'fire' : 'nofire'},${pathBand(b)}${(b?.noProg || 0) > 0.7 ? ',stuck' : ''}`);
      }

      // Circling: a long path with little net displacement, outside a visible fight.
      const stepLen = Number.isFinite(st.prevX) ? Math.hypot(a.pos.x - st.prevX, a.pos.z - st.prevZ) : 0;
      const j = st.posI;
      if (st.posN === loopTicks) st.pathSum -= st.stepLen[j];
      const oldX = st.posX[j], oldZ = st.posZ[j];
      st.posX[j] = a.pos.x; st.posZ[j] = a.pos.z; st.stepLen[j] = stepLen; st.pathSum += stepLen;
      st.posI = (j + 1) % loopTicks;
      if (st.posN < loopTicks) st.posN++;
      else if (!fight && st.pathSum >= T.loopPathM && Math.hypot(a.pos.x - oldX, a.pos.z - oldZ) <= T.loopNetM) {
        c.loopTicks++; m.loopTicks++;
      }
      st.prevX = a.pos.x; st.prevZ = a.pos.z;

      // Standing in human form with nothing to do.
      if (speed < T.idleSpeed && !firing && !fight && !(squid && a.submerged) && b?.mode !== 'refill') {
        st.idleStreak++;
        if (st.idleStreak * stepSec >= T.idleMinSec) c.idleTicks++;
      } else st.idleStreak = 0;

      // Squid/human toggles; a state held under squidFlickerSec is a flicker.
      if (st.squid === null) { st.squid = squid; st.squidSince = now; }
      else if (squid !== st.squid) {
        c.squidToggles++; m.squidToggles++;
        if (now - st.squidSince < T.squidFlickerSec) {
          c.squidFlickers++; m.squidFlickers++;
          bump(c.ctx, `flicker:${st.squid ? 'brief-squid' : 'brief-human'},g${a.groundTeam},${firing ? 'fire' : 'nofire'},${modeKey}`);
        }
        st.squid = squid; st.squidSince = now;
      }

      // Which brain timer was just re-armed: names the source of a jump on this tick.
      const jcd = b?.jumpCd, dcd = b?.dodgeCd;
      if (Number.isFinite(jcd) && Number.isFinite(st.prevJumpCd) && jcd > st.prevJumpCd + 1e-6) {
        st.cdSetT = now;
        st.cdSrc = Math.abs(jcd - 0.6) < 0.02 ? 'edge' : Math.abs(jcd - 1.0) < 0.02 ? 'unstick' : `cd${jcd.toFixed(1)}`;
      } else if (Number.isFinite(dcd) && Number.isFinite(st.prevDodgeCd) && dcd > st.prevDodgeCd + 1e-6) {
        st.cdSetT = now; st.cdSrc = 'dodge';
      }
      st.prevJumpCd = jcd; st.prevDodgeCd = dcd;

      // Jumps, and out-of-fight jumps that land at the take-off height with no wall to clear.
      if (st.prevGrounded && !a.grounded && (a.vel?.y || 0) > 1) {
        c.jumps++;
        st.jumpStartY = a.pos.y;
        st.jumpFlatCandidate = !fight && !a.contacts?.wall;
        st.jumpWhy = [(b?.noProg || 0) > 0.7 ? 'stuck' : '', (a.lastDamage ?? 9) < 0.3 ? 'hit' : '', firing ? 'fire' : '', squid ? 'squid' : '']
          .filter(Boolean).join('+') || 'other';
        st.jumpWhy += `,${now - st.cdSetT <= 2 * stepSec + 1e-9 ? st.cdSrc : 'ext'}`;
      } else if (!st.prevGrounded && a.grounded && Number.isFinite(st.jumpStartY)) {
        if (st.jumpFlatCandidate && Math.abs(a.pos.y - st.jumpStartY) < T.flatJumpDy) {
          c.flatJumps++; m.flatJumps++;
          bump(c.ctx, `flatJump:${modeKey},${st.jumpWhy}`);
        }
        st.jumpStartY = NaN;
      }
      if (!a.grounded && a.contacts?.wall) st.jumpFlatCandidate = false;
      st.prevGrounded = !!a.grounded;

      // Micro-hops: airborne for at most microHopSec without a jump input.
      if (a.grounded) st.lastGroundTeam = a.groundTeam;
      if (!a.grounded && !Number.isFinite(st.airSince)) {
        st.airSince = it.jump ? -1 : now;
        st.airCtx = `${squid ? 'squid' : 'human'},g${st.lastGroundTeam},${modeKey}`;
      } else if (a.grounded && Number.isFinite(st.airSince)) {
        if (st.airSince >= 0 && now - st.airSince <= T.microHopSec + 1e-9) {
          c.microHops++;
          bump(c.ctx, `microHop:${st.airCtx}`);
        }
        st.airSince = NaN;
      }

      // Walking where a player would swim, and loitering in enemy ink.
      if (!fight && !firing && !squid && a.grounded && speed >= T.walkTravelSpeed && a.groundTeam === 1) {
        c.walkOwnInkTicks++; m.walkOwnInkTicks++;
        const form = a._s3BotForm;
        const why = [form && !form.squid && form.t < 0.3 ? 'formHold' : '', b?._turfHoldKid ? 'holdKid' : '',
          (wr?.cooldown || 0) > 0 ? 'cooldown' : ''].filter(Boolean).join('+') || 'none';
        bump(c.ctx, `walkOwn:${modeKey},${pathBand(b)},${why}`);
      }
      if (!fight && !firing && a.grounded && a.groundTeam === 2) c.walkEnemyInkTicks++;

      // Look-around spin with no target, and walking backwards.
      const yaw = Number.isFinite(b?.aimYaw) ? b.aimYaw : a.yaw;
      if (Number.isFinite(st.prevYaw) && Number.isFinite(yaw) && !b?.target
        && Math.abs(wrap(yaw - st.prevYaw)) / stepSec >= T.spinRadPerSec) c.spinTicks++;
      st.prevYaw = yaw;
      if (!fight && !firing && !squid && speed >= T.walkTravelSpeed && Number.isFinite(yaw)
        && Math.abs(wrap(Math.atan2(vx, vz) - yaw)) >= faceAwayRad) c.faceAwayTicks++;

      // Zig-zag swim: heading-rate sign flips while submerged and fast.
      if (a.submerged && speed >= 4) {
        c.swimTicks++;
        const h = Math.atan2(vx, vz);
        if (Number.isFinite(st.prevHeading)) {
          const rate = wrap(h - st.prevHeading) / stepSec;
          if (Math.abs(rate) >= T.swimWobbleRadPerSec) {
            if (st.prevHeadRate && Math.sign(rate) !== Math.sign(st.prevHeadRate)) c.swimWobbles++;
            st.prevHeadRate = rate;
          }
        }
        st.prevHeading = h;
      } else { st.prevHeading = NaN; st.prevHeadRate = 0; }

      // Pushing into a wall.
      const mv = it.move;
      if (mv && Math.hypot(mv.x || 0, mv.z || 0) > 0.2 && a.contacts?.wall && speed < 0.5) { c.wallPushTicks++; m.wallPushTicks++; }
    }
  }

  function finalize() {
    return states.map((st) => ({ ...st.c, byMode: structuredClone(st.c.byMode), ctx: { ...st.c.ctx }, stepSec }));
  }

  return { afterTick, finalize };
}

/**
 * Pools per-actor audit rows into rates: events per controllable minute and
 * tick counters as a share of controllable time.
 */
export function summarizeMotionAudit(rows) {
  const list = rows.filter(Boolean);
  const ticks = list.reduce((s, r) => s + (r.controllableTicks || 0), 0);
  const step = list[0]?.stepSec || 1 / 60;
  const minutes = ticks * step / 60;
  const sum = (k) => list.reduce((s, r) => s + (r[k] || 0), 0);
  const perMin = (k) => (minutes > 0 ? sum(k) / minutes : 0);
  const share = (k) => (ticks > 0 ? sum(k) / ticks : 0);
  const swimSec = sum('swimTicks') * step;
  return {
    actors: list.length,
    controllableMinutes: minutes,
    reversalsPerMin: perMin('reversals'),
    ditherShare: share('ditherTicks'),
    loopShare: share('loopTicks'),
    idleShare: share('idleTicks'),
    squidTogglesPerMin: perMin('squidToggles'),
    squidFlickersPerMin: perMin('squidFlickers'),
    jumpsPerMin: perMin('jumps'),
    flatJumpsPerMin: perMin('flatJumps'),
    microHopsPerMin: perMin('microHops'),
    walkOwnInkShare: share('walkOwnInkTicks'),
    walkEnemyInkShare: share('walkEnemyInkTicks'),
    spinShare: share('spinTicks'),
    faceAwayShare: share('faceAwayTicks'),
    wallPushShare: share('wallPushTicks'),
    swimWobblesPerSwimSec: swimSec > 0 ? sum('swimWobbles') / swimSec : 0,
  };
}
