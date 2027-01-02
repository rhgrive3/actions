import { controllerMotionDelta } from './controller-motion.mjs';
import { boundedPadYawRate, s3PadMultiplier } from './pad-sensitivity.mjs';

// The match Worker owns the view angles and the charge, and its answers land
// one or more displayed frames after the input, at uneven moments. Showing only
// the answer makes the reticle, the laser and the charge ring stand still and
// then jump. Draw instead the last answer plus the look input it has not used
// yet. Start a confirmed local charge at the weapon rate, then track its
// measured speed (including low ink and time in the air).
// Presentation only: every answer overwrites these values, and nothing written
// here is sent back as the player's aim or charge.
const TICK = 1 / 60;
const PITCH_MIN = -1.05, PITCH_MAX = 1.15;
// A wrong guess (aim assist, a turn made by the match) fades out with this time.
const SETTLE_S = 0.05;
// A larger difference is a camera cut or a new view, not a wrong guess.
const CUT_RAD = 0.35;
// The longest queue of unanswered steps (MAX_OUTSTANDING_TICKS in
// match-owner.mjs). Longer waits are a stall, and the charge stops there.
const MAX_AHEAD = 12;
// A shown charge that is behind catches up at this multiple of its speed.
const CATCH_UP = 3;
const CHARGING = 1, STREAMING = 2;
// Only the Worker may complete a charge. Its flash and sound start together.
const ALMOST_FULL = 0.998;

const wrap = v => v - Math.PI * 2 * Math.round(v / (Math.PI * 2));
const clampPitch = v => Math.max(PITCH_MIN, Math.min(PITCH_MAX, v));
// integrateLookAxis() of camera-aim-controls.mjs for a stick already in -1..1.
// That module needs three.js, which the owner of the match does not load.
const integrate = (state, axis, target, dt) => {
  const old = state[axis], k = -Math.expm1(-60 * dt);
  state[axis] = old + (target - old) * k;
  return target * dt + ((old - target) * k) / 60;
};
const lookCurve = m => (m < 0.75 ? 0.62 * Math.pow(m / 0.75, 1.6) : 0.62 + ((m - 0.75) / 0.25) * 0.38);

/**
 * What PlayerController.update() will add to the view for one input sample.
 * `steps` are the controller updates (seconds each) that hold a pad stick.
 * match-aim-view.test.mjs compares this with the real controller.
 */
export function lookDelta(input, sample, settings, friction, padLook, steps, out) {
  let yaw = 0, pitch = 0;
  const dev = sample._dev, touch = dev === 'touch' ? sample.mobile : null, pad = dev === 'pad' && sample.pad;
  if (sample.mouse?.dx || sample.mouse?.dy) {
    const sens = 0.0021 * (settings.sensitivity ?? 1) * (settings.aimAssistMouse ? friction : 1);
    yaw -= sample.mouse.dx * sens;
    pitch -= sample.mouse.dy * sens;
  }
  if (touch) {
    yaw -= touch.lookDX * friction;
    pitch -= touch.lookDY * friction;
    if (touch.gyro) {
      const k = 1 + (friction - 1) * 0.6;
      yaw += (touch.gyro.yaw || 0) * k;
      pitch += (touch.gyro.pitch || 0) * k;
    }
  }
  if (!pad) padLook.x = padLook.y = 0;
  else {
    const motion = settings.gyro !== false && sample.pad.connected ? sample.motion : null;
    let next = 0;
    if (motion) padLook.y = 0;
    const stick = input.padStick(2, 3, out.stick, 0.11, 0.96) || out.stick;
    const gain = s3PadMultiplier(settings.padSensitivity, settings.padLegacyGain);
    const c = stick.mag > 0 ? lookCurve(stick.mag) / stick.mag : 0;
    const yawRate = boundedPadYawRate(gain) * friction * (settings.padInvertX ? -1 : 1) * (settings.invertX ? -1 : 1);
    const pitchRate = 2.4 * gain * friction * (settings.invertY ? -1 : 1);
    for (const dt of steps) {
      const report = motion?.[next];
      if (report) {
        if (motion.length - next > 1 || report.sampleSeconds !== undefined) next++;
        if (report.padIndex === undefined || report.padIndex === sample.pad.index) {
          const d = controllerMotionDelta(report, dt, settings.gyroSens ?? 0, settings.gyroInvertY, settings.gyroInvertX);
          if (d.available) {
            yaw += d.yaw;
            pitch += d.pitch;
          }
        }
      }
      yaw -= integrate(padLook, 'x', stick.x * c, dt) * yawRate;
      if (!motion) pitch -= integrate(padLook, 'y', stick.y * c, dt) * pitchRate;
    }
  }
  out.yaw = Number.isFinite(yaw) ? yaw : 0;
  out.pitch = Number.isFinite(pitch) ? pitch : 0;
  return out;
}

const resetsView = s =>
  !!(s?.pressed?.has('KeyV') || s?.mobile?.pressed?.has('cameraReset') || (s?.pad?.mapping === 'standard' && s?.padPressed?.has(2)));

const holdsFire = s => {
  const p = s.pad?.buttons?.[7];
  return !!(s.mouse?.left || s.mouse?.leftPressed || p?.pressed || p?.value > 0.3 || s.padPressed?.has(7) ||
    s.mobile?.held?.some(k => k === 'fire' || k === 'brushFire') || s.mobile?.pressed?.has('fire') || s.mobile?.pressed?.has('brushFire'));
};

// A batch can cover much of a short charge. Waiting for two batches to
// measure a slope leaves the first arc stationary. Only seed after the
// Worker has actually begun charging. chargeT is seconds on the original
// Splatling and normalized on Chargers and catalogue weapons.
function initialChargeRate(actor, values, steps) {
  const time = actor.weapon?.chargeTime;
  if (!(time > 0 && Number.isFinite(time) && values.charge > 0 && values.chargeT > 0)) return null;
  let rate = TICK / time;
  if (actor.grounded === false || actor.ink <= 0) {
    rate = Math.min(rate, values.charge / Math.max(1, steps));
  }
  return { charge: rate, chargeT: rate * (values.chargeT / values.charge) };
}

export function createAimView(G, m, input) {
  const waiting = [], charges = [];
  const padLook = { x: 0, y: 0 }, padAhead = { x: 0, y: 0 };
  const delta = { yaw: 0, pitch: 0, stick: { x: 0, y: 0, mag: 0 } };
  const live = { mouse: null, mobile: null, pad: null, _dev: null };
  const liveTouch = { lookDX: 0, lookDY: 0, gyro: null }, liveGyro = { yaw: 0, pitch: 0 };
  const part = [0];
  let answer = null, offYaw = 0, offPitch = 0, friction = 1, written = false, last = null, released = null;

  // The same conditions under which the Worker's controller turns the camera.
  function steers() {
    const c = m.controller, rig = G.rig;
    return m.state === 'playing' && !m.paused && !!m.local?.alive && !!c?.enabled && !c.mapHeld && !c.menuBlocked &&
      !c.orientationBlocked && !c._respawnNavigationActive && rig?.mode === 'follow' && !(rig.mapK > 0.05);
  }

  function chargeRecord(tick) {
    for (let i = 0; i < m.actors.length; i++) {
      const a = m.actors[i], r = a.weaponRunner, s = (charges[i] ??= { mode: 0, tick: -1 });
      if (s.actor !== a || s.life !== a.netLife || s.weapon !== a.weaponId) {
        s.mode = 0;
        s.rate = null; // charge per step of this weapon, once seen
      }
      const mode = !a.alive || !Number.isFinite(r?.charge) ? 0 : r.charging && Number.isFinite(r.chargeT) ? CHARGING : r.streaming ? STREAMING : 0;
      // The two rows of an actor take turns, so an answer builds none.
      const steps = tick - s.tick, old = s.values, values = s.spare ?? { charge: 0, chargeT: 0, burstT: 0, elapsed: 0 };
      values.charge = r?.charge;
      values.chargeT = r?.chargeT;
      values.burstT = r?.burstT;
      values.elapsed = r?.catalogState?.streamElapsed;
      if (mode !== s.mode || (mode === CHARGING && values.charge < old.charge)) {
        const initial = mode === CHARGING && a === m.local && initialChargeRate(a, values, steps);
        s.speed = initial || (mode === CHARGING ? s.rate : null);
        s.starting = !!initial;
        // Start from what this charge brought along: a recharge during a
        // stream or a stored charge did not begin empty.
        s.shown = mode === CHARGING ? Math.max(0, values.charge - (s.rate?.charge ?? 0) * Math.max(0, steps)) : null;
      } else if (mode && steps > 0) {
        const speed = {};
        for (const key in values) speed[key] = Number.isFinite(values[key] - old[key]) ? (values[key] - old[key]) / steps : 0;
        s.speed = speed;
        if (mode === CHARGING && speed.charge > 0) s.rate = speed;
      }
      s.mode = mode;
      s.tick = tick;
      s.actor = a;
      s.life = a.netLife;
      s.weapon = a.weaponId;
      s.spare = old;
      s.values = values;
    }
  }

  function chargeApply(s, steps) {
    const r = s.actor.weaponRunner, v = s.values, d = s.speed;
    r.charge = v.charge + d.charge * steps;
    if (s.mode === CHARGING) r.chargeT = Math.max(0, v.chargeT + d.chargeT * steps);
    else {
      if (d.burstT < 0) r.burstT = Math.max(0, v.burstT + d.burstT * steps);
      if (r.catalogState && d.elapsed > 0) r.catalogState.streamElapsed = v.elapsed + d.elapsed * steps;
    }
  }

  function chargeWrite(now, frameSteps) {
    for (let i = 0; i < charges.length; i++) {
      const s = charges[i], a = m.actors[i], speed = s.speed;
      if (!s.mode || a !== s.actor || !a.weaponRunner) continue;
      // The player's own charge ends at the step that already let go.
      const end = s.mode === CHARGING && a === m.local && released !== null ? Math.min(now, released) : now;
      let steps = m.paused ? 0 : Math.max(0, Math.min(MAX_AHEAD, end - s.tick));
      if (s.mode === STREAMING) {
        // The end of a stream belongs to the Worker as well.
        if (speed?.charge < 0) steps = Math.min(steps, Math.max(0, s.values.charge - 0.002) / -speed.charge);
        if (speed) chargeApply(s, steps);
        continue;
      }
      if (!(speed?.charge > 0) || s.values.charge >= ALMOST_FULL) {
        s.shown = s.values.charge;
        continue;
      }
      const congested = a === m.local && released === null && steps >= MAX_AHEAD - 3;
      steps = Math.min(steps, (ALMOST_FULL - s.values.charge) / speed.charge);
      const goal = s.values.charge + speed.charge * steps;
      // Multiple replies may arrive before the first draw. Start at the
      // latest estimate once, without a burst of triple-speed frames.
      let shown = goal;
      if (!s.starting) {
        // Near the queue limit the simulation clock may stop for several
        // draws. Spread the last few available steps over those draws,
        // never extrapolating beyond the budget or the release step.
        if (congested && goal > s.shown) {
          shown = s.shown + (goal - s.shown) * -Math.expm1(-frameSteps / 2);
        }
        const catchUp = a === m.local && a.weapon?.chargeTime > 0 ? 1.5 : CATCH_UP;
        shown = Math.min(shown, s.shown + catchUp * speed.charge * frameSteps);
      }
      s.starting = false;
      if (shown < s.shown && s.shown - shown < 0.1) shown = s.shown;
      s.shown = shown;
      chargeApply(s, (shown - s.values.charge) / speed.charge);
    }
  }

  return {
    // One packet as the Worker will use it. `updates` counts controller updates.
    sent(packet, consumed, updates) {
      const row = { id: packet.id, yaw: 0, pitch: 0, cut: false };
      waiting.push(row);
      if (!consumed || !packet.input) return;
      row.cut = resetsView(packet.input);
      if (released === null && !holdsFire(packet.input)) released = packet.baseTick;
      if (!steers() || row.cut) {
        padLook.x = padLook.y = 0;
        return;
      }
      const steps = packet.sample ? [packet.dt] : Array(Math.max(0, updates)).fill(TICK);
      lookDelta(input, packet.input, G.settings, friction, padLook, steps, delta);
      row.yaw = delta.yaw;
      row.pitch = delta.pitch;
    },
    // Call right after an answer has been applied.
    record(id, tick, data) {
      let yaw = answer?.yaw, pitch = answer?.pitch, cut = !answer;
      while (waiting.length && waiting[0].id <= id) {
        const row = waiting.shift();
        cut ||= row.cut;
        yaw += row.yaw;
        if (row.pitch) pitch = clampPitch(pitch + row.pitch);
      }
      const dy = wrap(yaw - data.yaw), dp = pitch - data.pitch;
      if (cut || !(Math.abs(dy) < CUT_RAD && Math.abs(dp) < CUT_RAD)) offYaw = offPitch = 0;
      else {
        offYaw += dy;
        offPitch += dp;
      }
      answer = { yaw: data.yaw, pitch: data.pitch };
      friction = Number.isFinite(data.lookFriction) ? data.lookFriction : 1;
      if (released !== null && tick > released) released = null;
      chargeRecord(tick);
    },
    // `now` is the main clock in steps, including the part of the next one.
    draw(now, dt = 0) {
      if (!answer) return;
      const passed = last === null ? 0 : Math.max(0, now - last);
      last = now;
      chargeWrite(now, Math.max(passed, dt / TICK));
      if (!steers()) {
        // Leave every other camera exactly as the answer placed it.
        if (written) {
          G.rig.yaw = answer.yaw;
          G.rig.pitch = answer.pitch;
        }
        written = false;
        offYaw = offPitch = 0;
        return;
      }
      const fade = Math.exp(-passed * TICK / SETTLE_S);
      offYaw *= fade;
      offPitch *= fade;
      let yaw = answer.yaw, pitch = answer.pitch;
      for (const row of waiting) {
        yaw += row.yaw;
        if (row.pitch) pitch = clampPitch(pitch + row.pitch);
      }
      // Input of this frame that no packet carries yet (90/120 Hz, full queue).
      const t = input.mobile?.active && input.mobile.root ? input.mobile : null;
      live._dev = input.lastDevice;
      live.mouse = input.mouse;
      live.pad = input.pad;
      live.mobile = t && liveTouch;
      if (t) {
        liveTouch.lookDX = t.lookDX || 0;
        liveTouch.lookDY = t.lookDY || 0;
        liveTouch.gyro = t.gyro?.enabled ? liveGyro : null;
        liveGyro.yaw = t.gyro?.dYaw || 0;
        liveGyro.pitch = t.gyro?.dPitch || 0;
      }
      padAhead.x = padLook.x;
      padAhead.y = padLook.y;
      part[0] = Math.min(1, now - Math.floor(now)) * TICK;
      // A controller with motion keeps pitch away from the stick.
      live.motion = input.s3ControllerMotionReader ? [] : null;
      lookDelta(input, live, G.settings, friction, padAhead, part, delta);
      yaw += delta.yaw;
      if (delta.pitch) pitch = clampPitch(pitch + delta.pitch);
      G.rig.yaw = yaw + offYaw;
      G.rig.pitch = offPitch ? clampPitch(pitch + offPitch) : pitch;
      written = true;
    },
    // Leave the exact last answer behind for whoever owns the match next.
    settle() {
      if (written && answer) {
        G.rig.yaw = answer.yaw;
        G.rig.pitch = answer.pitch;
      }
      written = false;
      waiting.length = 0;
      for (const s of charges) if (s.mode && s.speed && s.actor.weaponRunner && m.actors.includes(s.actor)) chargeApply(s, 0);
    },
  };
}
