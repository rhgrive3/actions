// 847: Roller-body terrain contact through the canonical current composition.
// The pinned source fixture runs native Actor/Physics/Projectiles/PaintSystem/NetMatch.
// Fault controls below are counterfactual current-source mutations, not old main.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { ALL_31_PRS_FIXTURE_SHA256 } from '../../../scripts/lib/inkwave-31pr-paint-source-pair.mjs';
import { rollerDrumSupport, rollerStickActive } from '../runtime/roller.mjs';
import { traceRollingFloor } from '../runtime/rolling-floor.mjs';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const SRC = path.join(ROOT, 'inkwave-public');
const FROZEN_B34_SHA256 = '52e587f60d6211054c2bad04f746471e85ebdb0295e051f797b41a0019847eb7';
const adaptProductionSource = adaptBuildSource;
// The 2026-10-25 motion fix retains the admitted lowered pose without drum
// support. Contact paint/damage/ink admission and all three counterfactual
// anchors stay guarded; this pin includes the reviewed pose-only continuation.
// Keep the prior scratch epoch checked against its immutable fixture below.
// Prior #1726 input: 449b10b1eb3127fc86b302115698058aa166b617dc0a9bc35d48e0c73eaed2fb.
const HISTORICAL_ROLLER_SHA256 = '4332009c699ebbabf9ac1f701ed46e932fe293d47254d0e4530712c0d6bfd973';
const QUEUE_20261030_ROLLER_INVERSE = Object.freeze([["// A vertical mode is already a private ordinary data record. Later overlays\n// can define its data fields directly instead of copying the whole weapon a\n// second/third time. DefineProperty keeps spread's own-property semantics even\n// when Object.prototype has a setter; no source config or getter is cached.\nconst MODE_FIELD={value:null,writable:true,enumerable:true,configurable:true};\nfunction setModeField(mode,key,value){\n  MODE_FIELD.value=value;\n  try{Object.defineProperty(mode,key,MODE_FIELD);}finally{MODE_FIELD.value=null;}\n}\n","","queue-optimization-0"],["    if (state) {\n      if(mode===w)mode={...mode,flickWindup:state.windup,flickInterval:state.interval};\n      else {setModeField(mode,'flickWindup',state.windup);setModeField(mode,'flickInterval',state.interval);}\n    }\n","    if (state) mode = { ...mode, flickWindup: state.windup, flickInterval: state.interval };\n","queue-optimization-1"],["      if (drops !== null) {\n        setModeField(mode,'s3Depletion',true);setModeField(mode,'s3DepletionDrops',drops);setModeField(mode,'flickDrops',drops);\n      }\n","      if (drops !== null) mode = { ...mode, s3Depletion: true, s3DepletionDrops: drops, flickDrops: drops };\n","queue-optimization-2"]]);
// Preserve the current main's two exact roller clamp optimizations and
// separately verify they restore the entire prior #847 source without drift.
const BEFORE_MAIN_CLAMP_SHA256 = '9f672b542dfd9cf1b2820ac29009afdaebfea3f98d3591342a1dc449b7c37ce3';
const MAIN_ROLLER_CLAMP_REVERSE = Object.freeze([
  ["        const unclampedDistance = delta.length();\n    if (unclampedDistance > reachR) target.copy(rightOrigin).add(delta.divideScalar(unclampedDistance || 1).multiplyScalar(reachR));", "        if (delta.length() > reachR) target.copy(rightOrigin).add(delta.setLength(reachR));", 'main-clamp-left'],
  ["    const unclampedDistance = delta.length();\n    if (unclampedDistance > reachR) target.copy(rightOrigin).add(delta.divideScalar(unclampedDistance || 1).multiplyScalar(reachR));", "    if (delta.length() > reachR) target.copy(rightOrigin).add(delta.setLength(reachR));", 'main-clamp-right'],
]);
const ROLLER_RUNTIME_PATH = "patches/splatoon3/runtime/roller.mjs";
const COUNTERFACTUAL_INPUT_SHA256 = Object.freeze({
  [ROLLER_RUNTIME_PATH]: "bed6bacba0be2f7d541d70fbc69718a6966fe2fab9906f0ae9f428b46339cb38",
  "patches/splatoon3/runtime/roller-contact-paint.mjs": "d97b5a60bc979223678f227f21d0acd01913c31662ce454312f5cc2eb8dec3e7"
});
const headlessPaintRenderer = () => ({
  capabilities: { getMaxAnisotropy: () => 1 }, target: null,
  getRenderTarget() { return this.target; },
  getClearColor(out) { return out.setRGB(0, 0, 0); },
  getClearAlpha() { return 0; },
  setRenderTarget(target) { this.target = target; },
  setClearColor() {}, clear() {}, render() {}, // GPU surface stub; native CPU paint/contact still run
});
const apis = new Map();
// Runner-only calls do not refresh physical support or commit pose-owned paint.
// Keep pinned movement, but execute the real ground query and frame completion.
function finishNativeFrame(f,a) {
  f.G.physics.groundProbe(a.pos.x,a.pos.y,a.pos.z,f.PLAYER.stepUp,f.PLAYER.stepDown,f.PLAYER.footRadius,a.ground,false);
  a._finishFrame(1/60);
}

function frozenRollerSource() {
  // Preserve the historical single-module identity, including shallow CI checkouts.
  // Its former whole-main paint claim is invalid after independent admission guards.
  const source = fs.readFileSync(new URL('./fixtures/roller.b34a8aaf.source.txt', import.meta.url), 'utf8');
  assert.equal(createHash('sha256').update(source).digest('hex'), FROZEN_B34_SHA256);
  return source;
}
function exactFault(source, needle, replacement, name) {
  assert.equal(source.split(needle).length-1,1,'counterfactual anchor '+name);
  return source.replace(needle,replacement);
}
// #2068 (5dd0d892) adds the vertical-flick leg/pelvis pose. Recover the
// previously sealed contact epoch by reversing these three authored hunks,
// but keep the live vertical pose in the VM input used by fault controls.
const VERTICAL_LEG_MOTION_SHA256 = '672f00af630a68eaabb6a6a64326138578ac66ea71998a59a34fb2a839b408a9';
const VERTICAL_LEG_MOTION_REVERSE = Object.freeze([
  ["import { createVerticalRollerLegScratch, sampleVerticalRollerLegPose, applyVerticalRollerLegPose } from './roller-vertical-leg-motion.mjs';\n", "", "vertical-leg-motion-import"],
  ["    const swingInterval = state.swingInterval ?? state.interval;\n    const p = verticalRollerPose(state.elapsed, state.windup, swingInterval, state.swingShape, state.holdRoll === true), w = p.weight * (state.released && state.rolling ? 1 - this.wRoll : 1) * releaseFade;\n", "    const p = verticalRollerPose(state.elapsed, state.windup, state.swingInterval ?? state.interval, state.swingShape, state.holdRoll === true), w = p.weight * (state.released && state.rolling ? 1 - this.wRoll : 1) * releaseFade;\n", "vertical-leg-motion-interval"],
  ["    if (this.s3RollerVerticalLegMotionEnabled !== false) {\n      const legScratch = this._s3VerticalLegScratch || (this._s3VerticalLegScratch = createVerticalRollerLegScratch());\n      const legRollFade = state.released && state.rolling ? 1 - (Number.isFinite(this.wRoll) ? this.wRoll : 0) : 1;\n      sampleVerticalRollerLegPose(state.elapsed, state.windup, swingInterval, state.swingShape, releaseFade * legRollFade, legScratch);\n      applyVerticalRollerLegPose(P, C, this, legScratch);\n    } else {\n      P[C.HIPS_P + 1] -= (.025 * p.coil + .045 * p.whip) * w;\n    }\n", "    P[C.HIPS_P + 1] -= (.025 * p.coil + .045 * p.whip) * w;\n", "vertical-leg-motion-pelvis-and-legs"],
]);
function beforeVerticalLegMotion(source) {
  for (const [after, before, name] of VERTICAL_LEG_MOTION_REVERSE)
    source = exactFault(source, after, before, name);
  assert.equal(createHash('sha256').update(source).digest('hex'), COUNTERFACTUAL_INPUT_SHA256[ROLLER_RUNTIME_PATH],
    'vertical leg motion inverse preserves the previously pinned roller input');
  return source;
}
// #2204 scopes admitted roller-body hits for result statistics. Reverse only
// these two edits for the provenance check; the VM still executes live source.
const RESULT_CONTACT_SHA256 = '29d14b64ace039a7e5f7d8cd5e5c4ce1409face127b40bb7c1d5dd0321a48d91';
const RESULT_CONTACT_REVERSE = Object.freeze([
  ["import { withRollerMatchContact } from './match-insights.mjs';\n", "", "result-contact-import"],
  ["        const bodyContact = attacker === a && args[1] === 'roller';\n        const admission = bodyContact\n          ? withRollerMatchContact(a, () => applyHit.call(this, attacker, victim, ...args))\n          : applyHit.call(this, attacker, victim, ...args);\n        if (bodyContact) {\n", "        const admission = applyHit.call(this, attacker, victim, ...args);\n        if (attacker === a && args[1] === 'roller') {\n", "result-contact-scope"],
]);
function beforeResultContact(source) {
  for (const [after, before, name] of RESULT_CONTACT_REVERSE)
    source = exactFault(source, after, before, name);
  assert.equal(createHash('sha256').update(source).digest('hex'), VERTICAL_LEG_MOTION_SHA256,
    'result contact inverse preserves the previously pinned roller input');
  return source;
}
function verifiedRollerContactEpoch(raw) {
  const actual = createHash('sha256').update(raw).digest('hex');
  // Exact pre-#2068 branch builds remain valid while the PR is rebased.
  if (actual === COUNTERFACTUAL_INPUT_SHA256[ROLLER_RUNTIME_PATH]) return raw;
  if (actual === RESULT_CONTACT_SHA256) return beforeVerticalLegMotion(beforeResultContact(raw));
  assert.equal(actual, VERTICAL_LEG_MOTION_SHA256, 'counterfactual input '+ROLLER_RUNTIME_PATH);
  return beforeVerticalLegMotion(raw);
}
// 2026-11-04: on source (native) stages the drum tests exact source triangles
// and only moving blocks; chart rectangles and whole-object boxes were false
// walls/floors. Undo that one hunk to recover the previously pinned input.
const NATIVE_TRIANGLE_SUPPORT_REVERSE = Object.freeze(["  let floor = false, wall = false;\n  // Source stages: level.blocks are chart rectangles and whole-object boxes\n  // (bookkeeping, not solids). Test the drum capsule against the exact source\n  // triangles and keep the oriented-box test for genuinely moving blocks only.\n  const world = level.native ? level.triangleWorld : null;\n  if (world && typeof world.capsuleContacts === 'function') {\n    const end = scratch.end ||= { x: 0, y: 0, z: 0 };\n    end.x = endX; end.y = start.y + delta.y; end.z = endZ;\n    const normals = world.normals;\n    let nearestWall = Infinity;\n    world.capsuleContacts(start, end, radius + Math.sqrt(CONTACT_EPS), (id, distance, point) => {\n      const ny = normals[id * 3 + 1];\n      if (ny >= WALL_BAND) floor = true;\n      else if (Math.abs(ny) < WALL_BAND && distance < nearestWall) {\n        wall = true; nearestWall = distance;\n        scratch.wallPoint.x = point.x; scratch.wallPoint.y = point.y; scratch.wallPoint.z = point.z;\n      }\n    });\n  }\n  const ids = world && typeof level.queryDynamicBlocks === 'function'\n    ? level.queryDynamicBlocks(Math.min(start.x, endX) - radius, Math.min(start.z, endZ) - radius,\n      Math.max(start.x, endX) + radius, Math.max(start.z, endZ) + radius, scratch.ids)\n    : level.queryBlocks(Math.min(start.x, endX) - radius, Math.min(start.z, endZ) - radius,\n      Math.max(start.x, endX) + radius, Math.max(start.z, endZ) + radius, scratch.ids);\n", "  const ids = level.queryBlocks(Math.min(start.x, endX) - radius, Math.min(start.z, endZ) - radius,\n    Math.max(start.x, endX) + radius, Math.max(start.z, endZ) + radius, scratch.ids);\n  let floor = false, wall = false;\n", 'native-triangle-drum-support']);
const BEFORE_NATIVE_TRIANGLE_SUPPORT_SHA256 = 'be669b23402d1639d4d00451c0ae84dbf1cf3d7ac209fee8e87abffe072e0f5e';
// 2026-11-25: spawner-aim ready carry pose, rapid-tap input buffering, and
// non-rolling recovery cleanup leave drum-contact admission intact.
const ROLLER_SPAWN_AND_TAP_REVERSE = Object.freeze([["const DRY_INK = 0.5;\nconst ROLLER_TAP_BUFFER = 0.16;\n", "const DRY_INK = 0.5;\n", "roller-tap-buffer-const"], ["    if (this.a.weapon?.kind !== 'roller' || this.a.form !== 'kid' || input.sub || this.aimingSub) {\n      this.s3RollerFlickBuffer = 0;\n    } else if (this.s3RollerFlickBuffer > 0) {\n      this.s3RollerFlickBuffer = Math.max(0, this.s3RollerFlickBuffer - dt);\n    }\n    if (this.s3FlickPostSub > 0 && (input.sub || input.subReleased)) input = { ...input, sub: false, subReleased: false };\n    if (locks && this.a.weapon?.kind === 'roller') {\n      const blocked = rollStopBlocks(now, locks);\n      if (blocked.main || blocked.sub) {\n        input = { ...input };\n        if (blocked.main && !armed) {\n          if (inp.firePressed) this.s3RollerFlickBuffer = ROLLER_TAP_BUFFER;\n          input.fire = false; input.firePressed = false;\n        }\n        if (blocked.sub) { input.sub = false; input.subReleased = false; }\n      }\n    }", "    if (this.s3FlickPostSub > 0 && (input.sub || input.subReleased)) input = { ...input, sub: false, subReleased: false };\n    if (locks && this.a.weapon?.kind === 'roller') {\n      const blocked = rollStopBlocks(now, locks);\n      if (blocked.main || blocked.sub) {\n        input = { ...input };\n        if (blocked.main && !armed) { input.fire = false; input.firePressed = false; }\n        if (blocked.sub) { input.sub = false; input.subReleased = false; }\n      }\n    }", "roller-update-tap-buffer"], ["  WeaponRunner.prototype.cancelPendingInput = function (...args) {\n    this.s3RollerFlickBuffer = 0;\n", "  WeaponRunner.prototype.cancelPendingInput = function (...args) {\n", "roller-cancel-tap-buffer"], ["    this.s3RollerSuspendedHold = false;\n    this.s3RollerFlickBuffer = 0;\n", "    this.s3RollerSuspendedHold = false;\n", "roller-reset-tap-buffer"], ["    if (inp.firePressed && (this.flick >= 0 || this.cooldown > EPS)) {\n      this.s3RollerFlickBuffer = ROLLER_TAP_BUFFER;\n    } else if (this.flick < 0 && this.cooldown <= EPS && this.s3RollerFlickBuffer > 0 &&\n        !(this.s3RollStop && rollStopBlocks(G.time, this.s3RollStop).main)) {\n      this.s3RollerFlickBuffer = 0;\n      if (!inp.firePressed && a.ink > EPS) {\n        inp = { ...inp, fire: true, firePressed: true };\n      }\n    }\n    const fullCancelGroundAttack = hasFullCancelGroundAttack(a);", "    const fullCancelGroundAttack = hasFullCancelGroundAttack(a);", "roller-flick-tap-buffer"], ["      this.s3RollerFlickBuffer = 0;\n      this.s3RollerAttack = {\n        vertical: this.s3FlickVertical, windup, interval: mode.flickInterval,\n        elapsed: 0, released: false, rolling: false, depleted,\n        groundedStart: !this.s3FlickVertical && !!a.grounded && !groundedCancel,\n        jumpConverted: false, rollHoldBroken: false,\n      };", "      this.s3RollerAttack = {\n        vertical: this.s3FlickVertical, windup, interval: mode.flickInterval,\n        elapsed: 0, released: false, rolling: false, depleted,\n        groundedStart: !this.s3FlickVertical && !!a.grounded && !groundedCancel,\n        jumpConverted: false,\n      };", "roller-attack-roll-hold-broken"], ["    if (state && !inp.fire) state.rollHoldBroken = true;\n    // Presentation only: a held ZR keeps the released drum down until the roll.\n    if (state) state.holdRoll = inp.fire === true && !state.rollHoldBroken;", "    // Presentation only: a held ZR keeps the released drum down until the roll.\n    if (state) state.holdRoll = inp.fire === true;", "roller-hold-roll-guard"], ["      if (postRelease + EPS < rollDelay || state.rollHoldBroken) rollInp = fireIn.fire ? { ...fireIn, fire: false } : fireIn;", "      if (postRelease + EPS < rollDelay) rollInp = fireIn.fire ? { ...fireIn, fire: false } : fireIn;", "roller-roll-inp-guard"], ["      } else if (state.elapsed + EPS >= Math.max(state.interval, state.windup + rollDelay)) {", "      } else if (state.elapsed + EPS >= Math.max(state.interval, state.windup + rollDelay) && !a.grounded) {", "roller-attack-cleanup"], ["    const spawnerAim = !available && this.weaponKind === 'roller' && this.kidForm && !this.dance && this.wSub <= .01 &&\n      this.actor?.character === this && this.actor?.s3?.squidSpawn?.phase === 'aim';\n    // #263: once native contact/stripe authority is admitted, use the existing\n    // settled ground-contact target, not another raised-carry blend. Keep wRoll\n    // itself unchanged: gameplay cleanup and drum-spin blending read that clock.\n    // The same target also owns an admitted vertical-flick-to-roll handoff.\n    // Airborne/recovery poses remain active until native rolling is admitted.\n    const contact = available && this.grounded && !!s.rolling && !this._runner(s)?.s3RollerSuspendedHold, previous = this.wRoll;\n    this._s3RollerContactPose = contact;\n    // Follow the existing roll clock into/out of the hold; a new flick or an\n    // unavailable action owns its pose instead. This is not another clock.\n    this._s3RollerGripBlend = available && (contact || !this.s3RollerFlick) ? previous : 0;\n    let result;\n    try { if (contact) this.wRoll = 1; result = weaponPose.call(this, dt, s); }\n    finally { this.wRoll = previous; }\n    if (!available && !spawnerAim) return result;\n    // Official footage carries the raised drum behind the shoulder, then lowers\n    // it only to roll. These targets are rig calibration, not Nintendo joints.\n    const P = this.P, roll = spawnerAim ? 0 : (contact ? 1 : this.wRoll);\n    for (let i = 0; i < 3; i++) {\n      P[C.ANC + i] = mix(READY_ANCHOR[i], ROLL_ANCHOR[i], roll);\n      P[C.ANCR + i] = mix(READY_ROTATION[i], ROLL_ROTATION[i], roll);\n    }\n    if (spawnerAim) return result;", "    // #263: once native contact/stripe authority is admitted, use the existing\n    // settled ground-contact target, not another raised-carry blend. Keep wRoll\n    // itself unchanged: gameplay cleanup and drum-spin blending read that clock.\n    // The same target also owns an admitted vertical-flick-to-roll handoff.\n    // Airborne/recovery poses remain active until native rolling is admitted.\n    const contact = available && this.grounded && !!s.rolling && !this._runner(s)?.s3RollerSuspendedHold, previous = this.wRoll;\n    this._s3RollerContactPose = contact;\n    // Follow the existing roll clock into/out of the hold; a new flick or an\n    // unavailable action owns its pose instead. This is not another clock.\n    this._s3RollerGripBlend = available && (contact || !this.s3RollerFlick) ? previous : 0;\n    let result;\n    try { if (contact) this.wRoll = 1; result = weaponPose.call(this, dt, s); }\n    finally { this.wRoll = previous; }\n    if (!available) return result;\n    // Official footage carries the raised drum behind the shoulder, then lowers\n    // it only to roll. These targets are rig calibration, not Nintendo joints.\n    const P = this.P, roll = contact ? 1 : this.wRoll;\n    for (let i = 0; i < 3; i++) {\n      P[C.ANC + i] = mix(READY_ANCHOR[i], ROLL_ANCHOR[i], roll);\n      P[C.ANCR + i] = mix(READY_ROTATION[i], ROLL_ROTATION[i], roll);\n    }", "roller-spawner-aim-pose"]]);
const BEFORE_SPAWN_AND_TAP_SHA256 = '1688fe40eb482084f9e4d7b0315cd08eaf99433fe448ee9466528a02e16c20ca';
// 2026-11-26: simultaneous-main specials and Dynamo swing sync leave drum-contact admission intact.
const ROLLER_SPECIAL_AND_DYNAMO_REVERSE = Object.freeze([["    if (state && !inp.fire) state.rollHoldBroken = true;\n    // Presentation only: a held ZR keeps the released drum down until the roll.\n    if (state) state.holdRoll = inp.fire === true;","    if (state && !inp.fire) state.rollHoldBroken = true;\n    // Presentation only: a held ZR keeps the released drum down until the roll.\n    if (state) state.holdRoll = inp.fire === true && !state.rollHoldBroken;","roller-hold-roll-repress"],["      const releaseFade = state.swingShape === 'heavy' && Number.isFinite(state.releaseFadeAt) ? 1 - ease((state.elapsed - state.releaseFadeAt) / HEAVY_ROLLER_SWING.ret) : 1;\n      const weight = ease(state.elapsed / (3 / 60)) * (state.released && state.rolling ? 1 - this.wRoll : 1) * releaseFade;\n      for (let i = 0; i < P.length; i++) P[i] = mix(base[i], P[i], weight);\n      }finally{this._s3FlickPoseDepth=depth;}\n      return;\n    }\n    const releaseFade = state.swingShape === 'heavy' && Number.isFinite(state.releaseFadeAt) ? 1 - ease((state.elapsed - state.releaseFadeAt) / HEAVY_ROLLER_SWING.ret) : 1;\n    const p = verticalRollerPose(state.elapsed, state.windup, state.swingInterval ?? state.interval, state.swingShape, state.holdRoll === true), w = p.weight * (state.released && state.rolling ? 1 - this.wRoll : 1) * releaseFade;","      const weight = ease(state.elapsed / (3 / 60)) * (state.released && state.rolling ? 1 - this.wRoll : 1);\n      for (let i = 0; i < P.length; i++) P[i] = mix(base[i], P[i], weight);\n      }finally{this._s3FlickPoseDepth=depth;}\n      return;\n    }\n    const p = verticalRollerPose(state.elapsed, state.windup, state.swingInterval ?? state.interval, state.swingShape, state.holdRoll === true), w = p.weight * (state.released && state.rolling ? 1 - this.wRoll : 1);","roller-dynamo-release-fade"],["import { specialMotionAllowsAction, specialAllowsMainWeapon } from './action-admission.mjs';","import { specialMotionAllowsAction } from './action-admission.mjs';","roller-special-import"],["      runner.aimingSub || a.form === 'squid' || !specialAllowsMainWeapon(a) || a.superJumpState ||","      runner.aimingSub || a.form === 'squid' || a.specialActive || a.superJumpState ||","roller-swing-move-speed-special"],["      if (!this.alive || !specialAllowsMainWeapon(this) || this.superJumpState) r.s3RollerSquidPressT = null;","      if (!this.alive || this.specialActive || this.superJumpState) r.s3RollerSquidPressT = null;","roller-squid-press-special"],["export function heavyHorizontalTorsoAge(elapsed, windup, interval, held = false) {\n  const H = HEAVY_ROLLER_SWING, release = Math.max(1e-6, windup);\n  const whip = Math.min(H.whip, release * .5), hold = release - whip;\n  const coilAt = Math.min(H.coilAt, hold * .9);\n  const restEnd = Math.max(release + H.rest, interval);\n  const end = restEnd + H.ret;\n  const t = Math.max(0, Math.min(end, elapsed));\n  if (t <= coilAt) return (t / Math.max(1e-6, coilAt)) * .15;\n  if (t <= hold) return .15;\n  if (t <= release) return .15 + ((t - hold) / Math.max(1e-6, whip)) * .08;\n  if (t <= restEnd) return .23 + ((t - release) / Math.max(1e-6, restEnd - release)) * (.42 - .23);\n  if (held) return .42;\n  return .42 + ((t - restEnd) / Math.max(1e-6, end - restEnd)) * (.68 - .42);\n}\n","","roller-heavy-horizontal-torso-age"],["  // Dynamo vertical swing uses HEAVY_ROLLER_SWING phase timing with prompt low follow-through settlement.\n  if (shape === 'heavy') {\n    const H = HEAVY_ROLLER_SWING, release = Math.max(1e-6, windup);\n    const whip = Math.min(H.whip, release * .5), hold = release - whip;\n    const coilAt = Math.min(H.coilAt, hold * .9);\n    let restEnd, end, settle;\n    if (held) {\n      end = Math.max(release + 2 / 60, interval);\n      settle = release + Math.min(H.verticalSettle, (end - release) * .35);\n      restEnd = Math.max(settle + (end - settle) * .1, release + (end - release) * .5);\n    } else {\n      restEnd = Math.max(release + H.rest, interval);\n      end = restEnd + H.ret;\n      settle = release + Math.min(H.verticalSettle, (restEnd - release) * .5);\n    }\n    const follow = { a: VERTICAL_GRIPS[3].a, r: [H.verticalFollowPitch, 0, Math.PI / 2] };\n    const k = [VERTICAL_GRIPS[0], VERTICAL_GRIPS[1], VERTICAL_GRIPS[1], VERTICAL_GRIPS[2], follow, follow, held ? ROLL_GRIP : VERTICAL_GRIPS[4]];\n    const times = [0, coilAt, hold, release, settle, restEnd, end];\n    const t = Math.max(0, Math.min(end, elapsed));\n    const { anchor, rotation } = hermiteKeys(k, times, t);\n    return { anchor, rotation, weight: ease(t / (2 / 60)) * (held ? 1 : 1 - ease((t - restEnd) / (end - restEnd))),\n      coil: ease(t / coilAt) * (1 - ease((t - hold) / whip)),\n      whip: ease((t - hold) / whip) * (1 - ease((t - restEnd) / (end - restEnd))) };\n  }","  // Keep the separately calibrated Dynamo path until its vertical footage is measured.\n  if (shape === 'heavy') return s3SwingPose(elapsed, windup, interval, VERTICAL_GRIPS, true, held);","roller-dynamo-vertical-settle"],["        specialAllowsMainWeapon(this.actor) && orientation && weight > .999 && this.P[C.LTW] < .001 &&","        !this.actor?.specialActive && orientation && weight > .999 && this.P[C.LTW] < .001 &&","roller-arm-l-special"],["      this.kidForm && !this.dance && specialAllowsMainWeapon(this.actor) && !!orientation && weight > .999 && !this.P[C.SPIN];","      this.kidForm && !this.dance && !this.actor?.specialActive && !!orientation && weight > .999 && !this.P[C.SPIN];","roller-arm-r-special"],["      const swingInterval = state.swingInterval ?? state.interval;\n      const age = state.swingShape === 'heavy'\n        ? heavyHorizontalTorsoAge(state.elapsed, state.windup, swingInterval, state.holdRoll === true)\n        : state.elapsed < state.windup\n          ? state.elapsed / state.windup * .23\n          : .23 + (state.elapsed - state.windup) / Math.max(1 / 60, state.interval - state.windup) * .45;","      const age = state.elapsed < state.windup\n        ? state.elapsed / state.windup * .23\n        : .23 + (state.elapsed - state.windup) / Math.max(1 / 60, state.interval - state.windup) * .45;","roller-dynamo-horizontal-age"],["    const available = this.weaponKind === 'roller' && this.kidForm && !this.dance && this.wSub <= .01 &&\n      specialAllowsMainWeapon(this.actor) &&\n      (!T || (specialMotionAllowsAction(this,this.tr[T.T_LEAP] >= 1.9 && this.tr[T.T_SLAM] >= 1.4) &&","    const available = this.weaponKind === 'roller' && this.kidForm && !this.dance && this.wSub <= .01 &&\n      (!T || (specialMotionAllowsAction(this,this.tr[T.T_LEAP] >= 1.9 && this.tr[T.T_SLAM] >= 1.4) &&","roller-pose-weapon-special"]]);
const BEFORE_SPECIAL_AND_DYNAMO_SHA256 = '1f32ce135083028b142bff94ffddfb3377a7a956dcde863fa693a4b7c9d9eabf';
// 2026-12-05: contact-oriented drum support normal (bests - point) and visual-only
// continuous 1-DOF pitch / groundN damping preserve drum-contact admission invariants.
const ROLLER_CONTACT_NORMAL_AND_SOLVER_REVERSE = Object.freeze([["    world.capsuleContacts(start, end, radius + Math.sqrt(CONTACT_EPS), (id, distance, point, bests) => {\n      let ny = normals[id * 3 + 1];\n      if (bests) {\n        const sepX = bests.x - point.x, sepY = bests.y - point.y, sepZ = bests.z - point.z;\n        if (normals[id * 3] * sepX + ny * sepY + normals[id * 3 + 2] * sepZ < 0) ny = -ny;\n      }","    world.capsuleContacts(start, end, radius + Math.sqrt(CONTACT_EPS), (id, distance, point) => {\n      const ny = normals[id * 3 + 1];","roller-contact-oriented-normal"],["        const n=this._s3RollerGroundN||this.actor?.groundN,cy=contactCy,sy=contactSy;","        const n=this.actor?.groundN,cy=contactCy,sy=contactSy;","roller-visual-groundn-use"],["    const prevContactAxis = contacting && prevValid && prevAxis === 0 && prevSign !== 0;\n    const needSearch = neededGround && (bestGroundError > .003 || (prevContactAxis && (bestGroundError > .0015 || prevA > .015)));\n    if (needSearch) {\n      let bestCost = bestGroundError*30 + switchCost(-1, 0, 0);\n      baseQ.copy(shaftPose || orientation);\n      let lastErr = 0;\n      const evalAngle = (axisIndex, sign, a) => {\n        candidateQ.copy(trialQ.setFromAxisAngle(searchAxis, sign * a)).multiply(baseQ);\n        const floorError = evaluate(candidateQ);\n        lastErr = floorError;\n        const cost = floorError * 30 + a * .06 + switchCost(axisIndex, sign, a);\n        if (cost < bestCost) {\n          bestCost = cost; bestGroundError = floorError; bestQ.copy(candidateQ);\n          if (contacting) bestPoint.copy(target);\n          chosenAxis = axisIndex; chosenSign = sign; chosenA = a;\n        }\n        return cost;\n      };\n      const tryRefine = (axisIndex, sign, loA, hiA, iters) => {\n        const [x,y,z] = SEARCH_AXES[axisIndex];\n        searchAxis.set(x,y,z);\n        let lo = Math.max(0, loA), hi = Math.min(1.5, hiA);\n        for (let r = 0; r < iters; r++) {\n          const mid = (lo + hi) * .5;\n          evalAngle(axisIndex, sign, mid);\n          if (lastErr <= .003) hi = mid;\n          else lo = mid;\n        }\n      };\n      const refineLocal = (axisIndex, sign, centerA, radius, iters) => {\n        const [x,y,z] = SEARCH_AXES[axisIndex];\n        searchAxis.set(x,y,z);\n        let c = Math.max(0, Math.min(1.5, centerA));\n        let cCost = evalAngle(axisIndex, sign, c);\n        let step = radius * .5;\n        for (let r = 0; r < iters; r++) {\n          const left = Math.max(0, c - step), right = Math.min(1.5, c + step);\n          const cL = evalAngle(axisIndex, sign, left);\n          const cR = evalAngle(axisIndex, sign, right);\n          if (cL < cCost && cL <= cR) { c = left; cCost = cL; }\n          else if (cR < cCost) { c = right; cCost = cR; }\n          step *= .5;\n        }\n      };\n      const scanAxis = (axisIndex, refineIters) => {\n        const [x,y,z] = SEARCH_AXES[axisIndex];\n        searchAxis.set(x,y,z);\n        for(let sign=-1;sign<=1;sign+=2) {\n          let bracketHi = -1, bestLocalA = -1, bestLocalCost = Infinity;\n          for(let step=1;step<=30;step++){\n            const a=step*.05;\n            const cost=evalAngle(axisIndex, sign, a);\n            if(cost<bestLocalCost){bestLocalCost=cost;bestLocalA=a;}\n            if(lastErr<=.003){bracketHi=a;break;}\n          }\n          if(refineIters>0){\n            if(bracketHi>0) tryRefine(axisIndex, sign, Math.max(0, bracketHi - .05), bracketHi, refineIters);\n            else if(bestLocalA>0) refineLocal(axisIndex, sign, bestLocalA, .05, refineIters);\n          }\n        }\n      };\n      if (contacting) {\n        // Grounded roll: alignLeft already owns the cross-floor axle; track\n        // continuous 1-DOF pitch around X from previous angle to avoid\n        // boundary chatter (-1 <-> 0) and 0.05 rad rescan jumps.\n        if (prevContactAxis) {\n          refineLocal(0, prevSign, prevA, .06, 7);\n          if (bestGroundError > .003) scanAxis(0, 7);\n        } else {\n          scanAxis(0, 7);\n        }\n        if (bestGroundError > .003) {\n          for (let axisIndex = 1; axisIndex < SEARCH_AXES.length; axisIndex++) scanAxis(axisIndex, 4);\n        }\n      } else {\n        for (let axisIndex = 0; axisIndex < SEARCH_AXES.length; axisIndex++) scanAxis(axisIndex, 4);\n      }\n    }","    if (neededGround && bestGroundError > .003) {\n      let bestCost = bestGroundError*30 + switchCost(-1, 0, 0);\n      baseQ.copy(shaftPose || orientation);\n      for(let axisIndex=0;axisIndex<SEARCH_AXES.length;axisIndex++)for(let sign=-1;sign<=1;sign+=2) {\n        const [x,y,z] = SEARCH_AXES[axisIndex];\n        searchAxis.set(x,y,z);\n        for(let step=1;step<=30;step++){\n          const a=step*.05;\n          candidateQ.copy(trialQ.setFromAxisAngle(searchAxis,sign*a)).multiply(baseQ);\n          const floorError=evaluate(candidateQ);\n          const cost=floorError*30+a*.06+switchCost(axisIndex,sign,a);\n          if(cost<bestCost){bestCost=cost;bestGroundError=floorError;bestQ.copy(candidateQ);if(contacting)bestPoint.copy(target);chosenAxis=axisIndex;chosenSign=sign;chosenA=a;}\n          if(floorError<=.003)break;\n        }\n      }\n    }","roller-continuous-1dof-solver"],["    this._s3RollerGripBlend = 0;\n    this._s3RollerGroundN = null;\n","    this._s3RollerGripBlend = 0;\n","roller-cancel-groundn-reset"],["    const rawN = this.actor?.groundN;\n    if (this.weaponKind === 'roller' && rawN && this.grounded && Number.isFinite(rawN.x + rawN.y + rawN.z)) {\n      const gn = this._s3RollerGroundN;\n      if (!gn) this._s3RollerGroundN = rawN.clone();\n      else if (Number.isFinite(dt) && dt > 0) {\n        const k = 1 - Math.exp(-18 * dt);\n        gn.x += (rawN.x - gn.x) * k; gn.y += (rawN.y - gn.y) * k; gn.z += (rawN.z - gn.z) * k;\n        if (gn.lengthSq() > 1e-12) gn.normalize(); else gn.copy(rawN);\n      }\n    } else if (this._s3RollerGroundN) {\n      this._s3RollerGroundN.set(0, 1, 0);\n    }\n    const contact = available && this.grounded && !!s.rolling && !this._runner(s)?.s3RollerSuspendedHold, previous = this.wRoll;","    const contact = available && this.grounded && !!s.rolling && !this._runner(s)?.s3RollerSuspendedHold, previous = this.wRoll;","roller-visual-groundn-damping"]]);
const BEFORE_CONTACT_NORMAL_AND_SOLVER_SHA256 = 'bbd2d2ab8a23ed861dce2e9191e4234ef82d182dc59d9cc5de2d384975b0dcd9';
function beforeContactNormalAndSolver(source) {
  for (const [after, before, name] of ROLLER_CONTACT_NORMAL_AND_SOLVER_REVERSE) source = exactFault(source, after, before, name);
  assert.equal(createHash('sha256').update(source).digest('hex'), BEFORE_CONTACT_NORMAL_AND_SOLVER_SHA256,
    'contact-normal and solver inverse preserves the previously pinned roller input');
  return source;
}
function beforeSpecialAndDynamo(source) {
  for (const [after, before, name] of ROLLER_SPECIAL_AND_DYNAMO_REVERSE) source = exactFault(source, after, before, name);
  assert.equal(createHash('sha256').update(source).digest('hex'), BEFORE_SPECIAL_AND_DYNAMO_SHA256,
    'special-and-dynamo inverse preserves the previously pinned roller input');
  return source;
}
function beforeSpawnAndTap(source) {
  source = beforeSpecialAndDynamo(source);
  for (const [after, before, name] of ROLLER_SPAWN_AND_TAP_REVERSE) source = exactFault(source, after, before, name);
  assert.equal(createHash('sha256').update(source).digest('hex'), BEFORE_SPAWN_AND_TAP_SHA256,
    'spawn-pose and rapid-tap inverse preserves the previously pinned roller input');
  return source;
}
function beforeNativeTriangleSupport(source) {
  const [after, before, name] = NATIVE_TRIANGLE_SUPPORT_REVERSE;
  source = exactFault(source, after, before, name);
  assert.equal(createHash('sha256').update(source).digest('hex'), BEFORE_NATIVE_TRIANGLE_SUPPORT_SHA256,
    'native triangle drum support inverse preserves the previously pinned roller input');
  return source;
}
function beforeMainClamp(source) {
  for (const [after,before,name] of MAIN_ROLLER_CLAMP_REVERSE) source=exactFault(source,after,before,name);
  assert.equal(createHash('sha256').update(source).digest('hex'), BEFORE_MAIN_CLAMP_SHA256,
    'main roller clamp inverse preserves the exact complete previous source');
  return source;
}
const ROLLER_PERFORMANCE_REVERSE_EDITS = Object.freeze([
  ["    if (runner.s3RollStop) {\n      const live = rollStopBlocks(now, runner.s3RollStop);\n      if (live.main || live.sub || live.squid) return false;\n    }\n    if (!rollWillStop(runner, fire)) return false;", "    const live = rollStopBlocks(now, runner.s3RollStop);\n    if ((live.main || live.sub || live.squid) || !rollWillStop(runner, fire)) return false;", "performance-owner-1"],
  ["    const blockSquid = !!runner.s3RollStop && rollStopBlocks(now, runner.s3RollStop).squid;", "    const blockSquid = rollStopBlocks(now, runner.s3RollStop).squid;", "performance-owner-2"],
  ["    const coldIdle = !inp.fire && !wasHeld && !this.rolling && !this.s3RollerSuspendedHold;\n    const sup = onFlickPath || coldIdle ? null : rollerDrumSupport(a, G, scratch);", "    const sup = onFlickPath ? null : rollerDrumSupport(a, G, scratch);", "performance-owner-3"],
  ["    // Actor yaw and the fixed shaft angle are constant during this IK search.\n    const contactYaw = this.actor?.yaw || 0, contactCy = Math.cos(contactYaw), contactSy = Math.sin(contactYaw);\n    const shaftCy = Math.cos(ROLL_ROTATION[1]), shaftSy = Math.sin(ROLL_ROTATION[1]);\n", "", "performance-owner-4"],
  ["        const n=this.actor?.groundN,cy=contactCy,sy=contactSy;", "        const n=this.actor?.groundN,yaw=this.actor?.yaw||0,cy=Math.cos(yaw),sy=Math.sin(yaw);", "performance-owner-5"],
  ["        delta.set(shaftCy,0,-shaftSy);", "        delta.set(Math.cos(ROLL_ROTATION[1]),0,-Math.sin(ROLL_ROTATION[1]));", "performance-owner-6"],
  ["      if (penetration > .00001 && Number.isFinite(scale.x) && Math.abs(scale.x) > 1e-4 && Number.isFinite(scale.y) && Math.abs(scale.y) > 1e-4 && Number.isFinite(scale.z) && Math.abs(scale.z) > 1e-4) {", "      if (penetration > .00001 && [scale.x, scale.y, scale.z].every(v => Number.isFinite(v) && Math.abs(v) > 1e-4)) {", "performance-owner-7"],
]);
function withoutReviewedDownhillSupport(source) {
  return exactFault(exactFault(source,
        "import { traceRollingFloor } from './rolling-floor.mjs';\n",'', 'downhill-import'),
        "  // The lowered drum follows continuous floor, including a descending ramp.\n  // A fixed world-height tolerance mistakes the ramp's forward drop for a\n  // ledge. Reuse the paint path's collision intervals: missing floor or an\n  // actual height discontinuity still rejects support.\n  if (!floor && a.grounded && a.ground?.hit) {\n    const contact=scratch.floorContact||=( {point:a.pos.clone(),origin:a.pos.clone(),down:a.pos.clone()} );\n    const at=contact.target||=(a.pos.clone());at.set(cx,a.pos.y,cz);\n    if(traceRollingFloor(a,at,level,G.physics,contact,false))floor=true;\n  }\n",'', 'downhill-continuous-support');
}
function counterfactualSources(read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8')) {
  // Fail before creating/linking any VM modules: an unreviewed input must not
  // strand dependent link promises and reject again after the test has ended.
  const sources = new Map();
  for (const [rel, hash] of Object.entries(COUNTERFACTUAL_INPUT_SHA256)) {
    const raw = read(rel);
    assert.equal(typeof raw, 'string', 'counterfactual input '+rel);
    if (rel !== ROLLER_RUNTIME_PATH) assert.equal(createHash('sha256').update(raw).digest('hex'), hash, 'counterfactual input '+rel);
    if(rel===ROLLER_RUNTIME_PATH){
      // The reviewed follow-through and floor-search changes leave contact
      // admission intact. Recover the exact prior input before checking its
      // sealed history; fault controls below still execute the current source.
      const followThroughBytes=fs.readFileSync(new URL('./fixtures/roller-follow-through-20261030-reviewed-delta.json',import.meta.url));
      assert.equal(createHash('sha256').update(followThroughBytes).digest('hex'),
        '359dc78dfdf663069f20e6a2ea5d35a1d7e68661e78763737c94a82a77d2ab25');
      const followThrough=JSON.parse(followThroughBytes);let beforeFollowThrough=beforeMainClamp(beforeNativeTriangleSupport(beforeSpawnAndTap(beforeContactNormalAndSolver(verifiedRollerContactEpoch(raw)))));
      for(const [after,before,name] of QUEUE_20261030_ROLLER_INVERSE)
        beforeFollowThrough=exactFault(beforeFollowThrough,after,before,name);
      assert.equal(createHash('sha256').update(beforeFollowThrough).digest('hex'),
        '577593bdc59ebb155e022b9ce4f57328ad82c05130ee67105d86aa635cf7d4fe','reviewed queue 20261030 roller baseline');
      for(const [index,change]of followThrough.changes.entries())
        beforeFollowThrough=exactFault(beforeFollowThrough,change.after,change.before,'follow-through-'+index);
      assert.equal(createHash('sha256').update(beforeFollowThrough).digest('hex'),
        'da13f7a173b2c62986a4b278bca94e6133163ffe4d7ff172973eea6031e2ff82',
        'reviewed roller input before #1943 follow-through changes');
      // The queue only replaces the ephemeral [-1,1] loop with the same two
      // scalar signs. Prove exact recovery of the complete prior input before
      // applying the older, separately sealed downhill support reversals.
      const beforeScalarSign=exactFault(beforeFollowThrough,
        'for(let axisIndex=0;axisIndex<SEARCH_AXES.length;axisIndex++)for(let sign=-1;sign<=1;sign+=2)',
        'for(let axisIndex=0;axisIndex<SEARCH_AXES.length;axisIndex++)for(const sign of [-1,1])',
        'queue-scalar-sign-loop');
      assert.equal(createHash('sha256').update(beforeScalarSign).digest('hex'),
        '27ff1b15e10c10e7d969dde7d35915dd04d890aa26aa0a7e59aae74cbcc0467a',
        'Drive-verified 031426fc queue input');
      // The incoming baseline itself also contained six reviewed optimization
      // hunks absent from this test's older pin. Retain both Drive digests and
      // reverse only those exact hunks before the earlier history checks.
      const deltaBytes=fs.readFileSync(new URL('./fixtures/queue-roller-031426fc-reviewed-delta.json',import.meta.url));
      assert.equal(createHash('sha256').update(deltaBytes).digest('hex'),
        'ca0d84694c66b330cf208530b2c7bc10362108259ba666982349b0d5b8735461');
      const delta=JSON.parse(deltaBytes);let beforeBaselineOptimizations=beforeScalarSign;
      for(const [index,change]of delta.changes.entries())
        beforeBaselineOptimizations=exactFault(beforeBaselineOptimizations,change.after,change.before,'baseline-optimization-'+index);
      assert.equal(createHash('sha256').update(beforeBaselineOptimizations).digest('hex'),
        'f80e6a5f736ef6411dadcf2c0929fd902cd4ee090ee493613940622e4281fb39',
        'previous reviewed #847 input before incoming baseline optimizations');
      // Independently replay the current owner's seven exact reverse edits
      // from the preserved pre-scalar-sign epoch. Both reviewed history paths
      // must converge, and the owner epoch without downhill support stays pinned.
      let reviewed=beforeScalarSign;
      for(const [before,after,name] of ROLLER_PERFORMANCE_REVERSE_EDITS)reviewed=exactFault(reviewed,before,after,name);
      assert.equal(createHash('sha256').update(reviewed).digest('hex'),
        'f80e6a5f736ef6411dadcf2c0929fd902cd4ee090ee493613940622e4281fb39','previous #847 performance-owner input');
      assert.equal(reviewed,beforeBaselineOptimizations,'independent reviewed baseline and performance owner inversions agree');
      assert.equal(createHash('sha256').update(withoutReviewedDownhillSupport(beforeScalarSign)).digest('hex'),
        'dc67c95c5e99e398f994fa5c621c56739ee0b73b7686ba1b3395f31bffba0f96','reviewed #847 performance epoch without downhill support');
      const previous=withoutReviewedDownhillSupport(reviewed);
      assert.equal(createHash('sha256').update(previous).digest('hex'),
        '121d3ae7bb692ff351fecfe65a77704934dccb2ecde87f46ac6187b125c3a6d3', 'previous reviewed #847 roller input');
    } else {
      // 2026-12-05: continuous rolling ground bridge across paint chart seams
      // preserves contact-paint stick and motion admission invariants.
      let beforeContinuousBridge = raw;
      for (const [after, before, name] of [["import { ROLLER_CONTACT_WIDTH_SCALE } from './roller-paint-calibration.mjs';\nimport { isContinuousRollingGround } from './rolling-floor.mjs';\nlet context = null;\nfunction continuesRollingContact(actor, stroke) {\n  return isContinuousRollingGround(\n    context?.G?.level, context?.G?.physics,\n    stroke.groundPos, stroke.face, stroke.groundNormal,\n    actor.pos, actor.ground?.face ?? -1, actor.ground?.normal,\n    stroke.contact\n  );\n}\n","import { ROLLER_CONTACT_WIDTH_SCALE } from './roller-paint-calibration.mjs';\nlet context = null;\n","contact-paint-continuous-ground-import"],["  context = { Hit: api.Hit, G: api.G };","  context = { Hit: api.Hit };","contact-paint-context-g"],["      heading: a.pos.clone(),\n      groundPos: a.pos.clone(),\n      groundNormal: a.pos.clone().set(0, 1, 0),\n      active: false,","      heading: a.pos.clone(),\n      active: false,","contact-paint-ground-fields"],["        hit: new context.Hit(),\n        continues: continuesRollingContact,\n      },","        hit: new context.Hit(),\n      },","contact-paint-continues-callback"]])
        beforeContinuousBridge = exactFault(beforeContinuousBridge, after, before, name);
      assert.equal(createHash('sha256').update(beforeContinuousBridge).digest('hex'),
        'a4af2a6a78adafe886a291a3dab0a6d15f65c84999e74dcc6e28317f49f50b2d',
        'continuous-ground bridge inverse preserves the previously pinned contact-paint input');
      // The queue removes the rest-argument allocation and the empty-stroke
      // loop only. Reverse that exact reviewed wrapper before validating every
      // byte of the previously admitted contact source; faults still run raw.
      const beforeAllocation=exactFault(beforeContinuousBridge,
        '  api.Actor.prototype._finishFrame = function (dt) {\n    const result = arguments.length===1?finish.call(this,dt):finish.apply(this,arguments),\n      runner = this.weaponRunner;\n    if(!runner?.catalogState?.rollPaint&&!runner?.s3ContactPaint)return result;\n',
        '  api.Actor.prototype._finishFrame = function (...args) {\n    const result = finish.apply(this, args),\n      runner = this.weaponRunner;\n','contact-wrapper-allocation');
      assert.equal(createHash('sha256').update(beforeAllocation).digest('hex'),
        'e108b807923cb68da28673afad22e633cb1aa6345b7832b26cf29cd8d9c0cdf3','reviewed contact input before queue allocation edit');
      // Incoming main only replaces the two numeric no-motion predicates.
      // Undo those exact edits and retain the entire pre-merge contact pin.
      const previous=exactFault(exactFault(exactFault(beforeAllocation,
        'function negligiblePlanarMotion(x, z) {\n  if (x === 0 && z === 0) return true;\n  if (Math.abs(x) > 1e-9 || Math.abs(z) > 1e-9) return false;\n  return Math.hypot(x, z) <= 1e-9;\n}\n','', 'contact-motion-helper'),
        'negligiblePlanarMotion(a.intent?.move?.x || 0, a.intent?.move?.z || 0)',
        'Math.hypot(a.intent?.move?.x || 0, a.intent?.move?.z || 0) <= 1e-9','contact-stick-predicate'),
        'negligiblePlanarMotion(a.vel.x, a.vel.z)',
        'Math.hypot(a.vel.x, a.vel.z) <= 1e-9','contact-velocity-predicate');
      assert.equal(createHash('sha256').update(previous).digest('hex'),
        'e6e06374bc3a0a2bd6dcceafbbe16b4882b8e8d8f9e6ff39f5aeda3dc12ec64d','previous reviewed #847 contact input');
    }
    let source = adaptProductionSource(rel, raw);
    if (rel === ROLLER_RUNTIME_PATH) {
      source=exactFault(source,'return !!mv && Math.hypot(mv.x, mv.z) > STICK_EPS;','return true;','roller-stick');
      source=exactFault(source,'const sup = onFlickPath || coldIdle ? null : rollerDrumSupport(a, G, scratch);','const sup = onFlickPath || coldIdle ? null : {floor:a.grounded,wall:false,supported:a.grounded};','roller-support');
    } else {
      source=exactFault(source,'    negligiblePlanarMotion(a.intent?.move?.x || 0, a.intent?.move?.z || 0) ||\n','','physical-paint-stick');
    }
    sources.set(rel, source);
  }
  return sources;
}
async function production({ counterfactual = false } = {}) {
  const cacheKey = counterfactual ? 'counterfactual' : 'current';
  if (apis.has(cacheKey)) return apis.get(cacheKey);
  const faults = counterfactual ? counterfactualSources() : null;
  const context = vm.createContext({ console, performance, URL, innerHeight: 720 });
  const modules = new Map();
  const load = (requested) => {
    let file = requested.startsWith(path.join(SRC, 'patches') + path.sep)
      ? path.join(ROOT, path.relative(SRC, requested)) : requested;
    if (file.startsWith(path.join(ROOT, 'src') + path.sep)) file = path.join(SRC, path.relative(ROOT, file));
    if (modules.has(file)) return modules.get(file);
    const rel = file.startsWith(SRC + path.sep) ? path.relative(SRC, file) : path.relative(ROOT, file);
    // Faults were hash/anchor-checked before linking. Production stays untouched.
    const source = faults?.get(rel) ?? adaptProductionSource(rel.split(path.sep).join('/'), fs.readFileSync(file, 'utf8'));
    const mod = new vm.SourceTextModule(source,
      { context, identifier: file, initializeImportMeta(meta) { meta.url = pathToFileURL(file).href; } });
    modules.set(file, mod); return mod;
  };
  const entry = new vm.SourceTextModule(`
    export { install } from './patches/splatoon3/runtime/install.mjs';
    export { Level } from './inkwave-public/src/world/level.js';
    export { NetMatch } from './inkwave-public/src/net/netmatch.js';
  `, { context, identifier: path.join(ROOT, 'cl8-847-test-entry.mjs') });
  await entry.link((spec, from) => load(spec === 'three' ? path.join(SRC, 'vendor/three/build/three.module.js')
    : spec.startsWith('three/addons/') ? path.join(SRC, 'vendor/three/jsm', spec.slice(13))
      : path.resolve(path.dirname(from.identifier), spec)));
  await entry.evaluate();
  const profile = JSON.parse(fs.readFileSync(path.join(ROOT, 'patches/splatoon3/profile.json')));
  const installed = { ...entry.namespace.install(profile), ...entry.namespace, profile };
  const { G, THREE, Physics, Level } = installed;
  // Compact native stage: flat pad at z=-5, wall at z=2, and a separate ledge below.
  const level = new Level({ bounds: { minX: -4, maxX: 4, minZ: -7, maxZ: 4 }, spawnPads: [[-3, 0, 0], [3, 0, 0]],
    spawnBarrier: 0, half: [],
    single: [
      { kind: 'box', min: [-4, -.5, -7], max: [4, 0, 4] },
      { kind: 'box', min: [-4, 0, 2], max: [4, 3, 2.5] },
    ] });
  Object.assign(G, { scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), settings: { quality: 'high' },
    actors: [], time: 0, level, physics: new Physics(level), mode: 'match',
    teamColors: [new THREE.Color('#ff8a14'), new THREE.Color('#2f5bff')],
    match: { playing: () => true, canRespawn: () => false },
    paint: new installed.PaintSystem(headlessPaintRenderer(), level, { atlasSize: 512, maxDensity: 2 }) });
  G.projectiles = new installed.Projectiles(G.scene);
  apis.set(cacheKey, installed); return installed;
}

test('847 flat rolling unchanged on full production composition', async () => {
  const f = await production();
  const a = new f.Actor({ team: 0, name: 'r847flat', isLocal: true, weapon: 'roller', CharacterClass: f.Character, style: { hair: 0, skin: 2, outfit: 0, eyes: 0 } });
  a.character.onEvent = null; f.G.actors = [a];
  a.pos.set(0, 0, -5); a.yaw = 0; a.aimYaw = 0; a.grounded = true; a.ink = 100; a.vel.set(0, 0, 3);
  const paintBefore = f.G.paint.version;
  a.intent.move.set(0, 0, 1); a.intent.fire = true;
  f.G.time += 1 / 60; a.weaponRunner.update(1 / 60, { fire: true, firePressed: false, sub: false, subReleased: false }); finishNativeFrame(f,a);
  a.pos.z += 0.35;
  f.G.time += 1 / 60; a.weaponRunner.update(1 / 60, { fire: true, firePressed: false, sub: false, subReleased: false }); finishNativeFrame(f,a);
  assert.equal(a.weaponRunner.rolling, true, 'flat + stick + fire keeps rolling');
  assert.ok(Math.hypot(a.vel.x, a.vel.z) > 1.0, 'roll speed preserved');
  assert.ok(a.ink < 100, 'native roll consumes ink while moving');
  assert.ok(f.G.paint.version > paintBefore, 'native paint system receives the roll stripe');
  f.G.actors = [];
});

test('847 no-stick residual keeps the drum down but stops native paint, ink drain, and damage without changing velocity', async () => {
  const f = await production();
  const a = new f.Actor({ team: 0, name: 'r847stick', isLocal: true, weapon: 'roller', CharacterClass: f.Character, style: { hair: 0, skin: 2, outfit: 0, eyes: 0 } });
  a.character.onEvent = null;
  const v = new f.Actor({ team: 1, name: 'r847victim', isLocal: false, weapon: 'shooter', CharacterClass: f.Character, style: { hair: 0, skin: 0, outfit: 0, eyes: 0 } });
  v.character.onEvent = null;
  f.G.actors = [a];
  a.pos.set(0, 0, -5); a.yaw = 0; a.aimYaw = 0; a.grounded = true; a.ink = 100; a.vel.set(0, 0, 3);
  a.intent.move.set(0, 0, 1); a.intent.fire = true;
  f.G.time += 1 / 60; a.weaponRunner.update(1 / 60, { fire: true, firePressed: false, sub: false, subReleased: false }); finishNativeFrame(f,a);
  assert.equal(a.weaponRunner.rolling, true);
  assert.ok(Math.hypot(a.vel.x, a.vel.z) > 1.0, 'residual speed present');
  v.pos.set(a.pos.x, a.pos.y, a.pos.z + 0.8); v.hp = 500; v.alive = true; v.invuln = 0;
  f.G.actors = [a, v];
  a.intent.move.set(0, 0, 0); a.intent.fire = true;
  const inkBefore = a.ink, paintBefore = f.G.paint.version;
  a.pos.z += 0.35; a.vel.set(0, 0, 3);
  f.G.time += 1 / 60;
  a.weaponRunner.update(1 / 60, { fire: true, firePressed: false, sub: false, subReleased: false }); finishNativeFrame(f,a);
  assert.equal(v.hp, 500, 'no Left Stick input admits no roll damage despite residual speed');
  // Owner report 2026-10-18: releasing Left Stick keeps the drum down while ZR is held.
  assert.equal(a.weaponRunner.rolling, true, 'held ZR keeps the roll state without Left Stick');
  assert.equal(a.ink, inkBefore, 'residual displacement does not drain rolling ink');
  assert.equal(f.G.paint.version, paintBefore, 'residual displacement does not paint a roller stripe');
  assert.deepEqual([a.vel.x, a.vel.y, a.vel.z], [0, 0, 3], 'roller admission leaves native velocity intact');
  f.G.actors = [];
});

test('847 airborne wall drum contact preserves rolling', async () => {
  const f = await production();
  const a = new f.Actor({ team: 0, name: 'r847wall', isLocal: true, weapon: 'roller', CharacterClass: f.Character, style: { hair: 0, skin: 2, outfit: 0, eyes: 0 } });
  a.character.onEvent = null; f.G.actors = [a];
  a.ink = 100; a.yaw = 0; a.aimYaw = 0; a.intent.move.set(0, 0, 1); a.intent.fire = true;
  // Just outside the authoritative 0.4 m radius must not count as contact.
  a.yaw = 0; a.aimYaw = 0; a.intent.move.set(0, 0, 1); a.intent.fire = true;
  a.pos.set(0, 1.4, 0.8); a.grounded = false; a.vel.set(0, 0, 1);
  f.G.time += 1 / 60;
  a.weaponRunner.update(1 / 60, { fire: true, firePressed: false, sub: false, subReleased: false }); finishNativeFrame(f,a);
  assert.equal(a.weaponRunner.rolling, false, 'a nearby wall outside the body volume does not support rolling');
  // The actual Roller body reaches the wall at z=2 with its center at z=1.6.
  a.pos.set(0, 1.4, 0.85); a.vel.set(0, 0, 1);
  const wallHit = new f.Hit();
  f.G.physics.raycast(new f.THREE.Vector3(0, 1.8, 1.6), new f.THREE.Vector3(0, 0, 1), 0.4, wallHit, false);
  assert.equal(wallHit.hit, true, 'native physics confirms contact within the body radius');
  f.G.time += 1 / 60;
  a.weaponRunner.update(1 / 60, { fire: true, firePressed: false, sub: false, subReleased: false }); finishNativeFrame(f,a);
  assert.equal(a.grounded, false, 'actor stays airborne while pinned');
  assert.equal(a.weaponRunner.rolling, true, 'wall drum contact keeps the S3-valid roll while airborne');
  assert.deepEqual([a.vel.x, a.vel.y, a.vel.z], [0, 0, 1], 'wall admission does not overwrite airborne velocity');
  f.G.actors = [];
});

test('847 ledge drum void suspends contact while retaining the held lowered pose', async () => {
  const f = await production();
  // Same realm, ledge stage: floor only at x<0. Fresh actor per stage.
  const ledge = new f.Level({ bounds: { minX: -4, maxX: 4, minZ: -7, maxZ: 4 }, spawnPads: [[-3, 0, 0], [3, 0, 0]],
    spawnBarrier: 0, half: [], single: [{ kind: 'box', min: [-4, -.5, -7], max: [0, 0, 4] }] });
  const keep = { level: f.G.level, physics: f.G.physics, projectiles: f.G.projectiles, paint: f.G.paint };
  f.G.level = ledge; f.G.physics = new f.Physics(ledge);
  f.G.projectiles = new f.Projectiles(f.G.scene);
  f.G.paint = new f.PaintSystem(headlessPaintRenderer(), ledge, { atlasSize: 512, maxDensity: 2 });
  try {
    const a = new f.Actor({ team: 0, name: 'r847ledge', isLocal: true, weapon: 'roller', CharacterClass: f.Character, style: { hair: 0, skin: 2, outfit: 0, eyes: 0 } });
    a.character.onEvent = null; f.G.actors = [a];
    a.pos.set(-1.5, 0, 0); a.yaw = Math.PI / 2; a.aimYaw = Math.PI / 2; a.grounded = true; a.ink = 100;
    a.intent.move.set(1, 0, 0); a.intent.fire = true;
    f.G.time += 1 / 60; a.weaponRunner.update(1 / 60, { fire: true, firePressed: false, sub: false, subReleased: false }); finishNativeFrame(f,a);
    assert.equal(a.weaponRunner.rolling, true, 'roll establishes on the ledge floor');
    // Pin feet at x=-0.25 (floor under feet) facing +x: drum center x=0.5 over void.
    a.pos.set(-0.25, 0, 0); a.vel.set(0, 0, 0); a.grounded = true;
    const inkBefore = a.ink, paintBefore = f.G.paint.version;
    f.G.time += 1 / 60; a.weaponRunner.update(1 / 60, { fire: true, firePressed: false, sub: false, subReleased: false }); finishNativeFrame(f,a);
    assert.equal(a.grounded, true, 'feet stay grounded at the edge while pinned');
    assert.equal(a.weaponRunner.rolling, true, 'held lowered pose survives the unsupported drum');
    assert.equal(a.weaponRunner.s3RollerSuspendedHold, true, 'unsupported drum suspends contact behavior at the ledge');
    assert.equal(a.ink, inkBefore, 'unsupported drum does not drain ink');
    assert.equal(f.G.paint.version, paintBefore, 'unsupported drum does not paint');
  } finally {
    f.G.level = keep.level; f.G.physics = keep.physics; f.G.projectiles = keep.projectiles; f.G.paint = keep.paint;
    f.G.actors = [];
  }
});

test('847 support probe falls back to feet grounding without stage collision', () => {
  const stubG = { physics: {} };
  const scratch = { ids: [], start: {}, delta: {}, contactPoint:{}, wallPoint:{} };
  const a = { grounded: true, yaw: 0, pos: { x: 0, y: 0, z: 0 }, intent: { move: { x: 0, z: 0 } }, remote: false };
  const sup = rollerDrumSupport(a, stubG, scratch);
  assert.equal(sup.supported, true, 'stub physics keeps the previous feet-grounded admission');
  assert.equal(rollerStickActive(a), false, 'zero stick reads inactive for the owner');
  assert.equal(rollerStickActive({ ...a, intent: { move: { x: 0, z: 1 } } }), true);
  assert.equal(rollerStickActive({ ...a, remote: true }), true, 'remote proxies defer to owner authority');
});

test('847 owner and remote share native contact; NetMatch drops remote damage and native hit updates survive', async () => {
  const f = await production();
  const owner = new f.Actor({ team: 0, name: 'r847owner', isLocal: true, weapon: 'roller', CharacterClass: f.Character, style: { hair: 0, skin: 2, outfit: 0, eyes: 0 } });
  const remote = new f.Actor({ team: 0, name: 'r847remote', isLocal: false, weapon: 'roller', CharacterClass: f.Character, style: { hair: 0, skin: 2, outfit: 0, eyes: 0 } });
  const victim = new f.Actor({ team: 1, name: 'r847netvictim', isLocal: false, weapon: 'shooter', CharacterClass: f.Character, style: { hair: 0, skin: 0, outfit: 0, eyes: 0 } });
  for (const actor of [owner, remote, victim]) actor.character.onEvent = null;
  owner.pos.set(0, 0, -5); remote.pos.copy(owner.pos); victim.pos.set(0, 0, -4.2);
  owner.yaw = remote.yaw = 0; owner.grounded = remote.grounded = true;
  remote.remote = true; remote.owner = 'peer-2';
  const ownerContact = rollerDrumSupport(owner, f.G, { ids: [], start: {}, delta: {}, contactPoint:{}, wallPoint:{} });
  const remoteContact = rollerDrumSupport(remote, f.G, { ids: [], start: {}, delta: {}, contactPoint:{}, wallPoint:{} });
  assert.deepEqual(ownerContact, remoteContact, 'stage contact depends only on the shared actor pose and stage collision');
  assert.equal(ownerContact.supported, true);

  const net = new f.NetMatch({ myId: 'peer-1', isHost: false }, { map: 'standard' });
  f.G.netm = net; f.G.actors = [owner, remote, victim];
  victim.hp = 500; victim.alive = true; owner.ink = remote.ink = 100;
  owner.vel.set(0, 0, 2); remote.vel.set(0, 0, 2);
  owner.intent.move.set(0, 0, 1); remote.intent.move.set(0, 0, 0);
  let hitEvents = 0;
  const off = f.on('hit', () => { hitEvents++; owner.vel.x = 2.25; });
  try {
    f.G.time += 1 / 60;
    owner.weaponRunner.update(1 / 60, { fire: true, firePressed: false, sub: false, subReleased: false }); finishNativeFrame(f,owner);
    assert.ok(victim.hp < 500, 'the owner applies the native Roller contact hit');
    assert.equal(hitEvents, 1, 'native hit event still dispatches once');
    assert.equal(owner.vel.x, 2.25, 'a synchronous native event velocity update is not restored over');

    const hpAfterOwner = victim.hp;
    assert.equal(net.shouldApplyHit(remote, victim), 'drop', 'the receiver remains authoritative for its actor');
    f.G.time += 0.6;
    remote.weaponRunner.update(1 / 60, { fire: true, firePressed: false, sub: false, subReleased: false }); finishNativeFrame(f,remote);
    assert.equal(victim.hp, hpAfterOwner, 'a remote roller never applies its own contact damage');
    assert.equal(hitEvents, 1, 'the dropped remote hit emits no local hit event');
  } finally {
    off(); f.G.netm = null; f.G.actors = [];
  }
});

test('847 frozen b34 roller source retains its recorded single-module identity', () => {
  frozenRollerSource();
});

test('847 prior scratch epoch retains its historical hash independently of current source', () => {
  const packed = fs.readFileSync(new URL('../../../scripts/fixtures/inkwave-31pr-paint-source-pair.json.gz', import.meta.url));
  assert.equal(createHash('sha256').update(packed).digest('hex'), ALL_31_PRS_FIXTURE_SHA256);
  const source = JSON.parse(gunzipSync(packed)).post30Pose['patches/splatoon3/runtime/roller.mjs'];
  assert.equal(createHash('sha256').update(source).digest('hex'), HISTORICAL_ROLLER_SHA256);
});

test('847 rejects missing or modified fault inputs before VM linking and keeps exact fault anchors', () => {
  const inputs = new Map(Object.keys(COUNTERFACTUAL_INPUT_SHA256).map(rel => [rel, fs.readFileSync(path.join(ROOT, rel), 'utf8')]));
  for (const rel of inputs.keys()) for (const missing of [false, true]) {
    const drift = new Map(inputs);
    if (missing) drift.delete(rel); else drift.set(rel, drift.get(rel)+' ');
    assert.throws(() => counterfactualSources(p => drift.get(p)), /counterfactual input/);
  }
  assert.throws(() => exactFault('anchor anchor', 'anchor', '', 'duplicate'), /counterfactual anchor/);
  assert.throws(() => exactFault('other', 'anchor', '', 'missing'), /counterfactual anchor/);
  const rawRoller = inputs.get(ROLLER_RUNTIME_PATH);
  const hasResultContact = createHash('sha256').update(rawRoller).digest('hex') === RESULT_CONTACT_SHA256;
  const verticalSource = hasResultContact ? beforeResultContact(rawRoller) : rawRoller;
  if (hasResultContact) {
    for (const [after, , name] of RESULT_CONTACT_REVERSE) {
      assert.throws(() => beforeResultContact(rawRoller.replace(after, '')), /counterfactual anchor/, 'missing ' + name);
      assert.throws(() => beforeResultContact(rawRoller + after), /counterfactual anchor/, 'duplicate ' + name);
    }
    assert.throws(() => beforeResultContact(rawRoller + ' '), /previously pinned roller input/);
    assert.equal(verifiedRollerContactEpoch(verticalSource), beforeVerticalLegMotion(verticalSource));
  }
  const current = verifiedRollerContactEpoch(rawRoller);
  if (current !== rawRoller) {
    for (const [after, , name] of VERTICAL_LEG_MOTION_REVERSE) {
      assert.throws(() => beforeVerticalLegMotion(verticalSource.replace(after, '')), /counterfactual anchor/, 'missing ' + name);
      assert.throws(() => beforeVerticalLegMotion(verticalSource + after), /counterfactual anchor/, 'duplicate ' + name);
    }
    assert.throws(() => beforeVerticalLegMotion(verticalSource + ' '), /previously pinned roller input/);
    assert.equal(verifiedRollerContactEpoch(current), current, 'exact predecessor is still admitted');
  }
  for (const [after, , name] of ROLLER_CONTACT_NORMAL_AND_SOLVER_REVERSE) {
    assert.throws(() => beforeContactNormalAndSolver(current.replace(after, '')), /counterfactual anchor/, 'missing ' + name);
    assert.throws(() => beforeContactNormalAndSolver(current + after), /counterfactual anchor/, 'duplicate ' + name);
  }
  const beforeContact = beforeContactNormalAndSolver(current);
  assert.throws(() => beforeNativeTriangleSupport(beforeContact.replace(NATIVE_TRIANGLE_SUPPORT_REVERSE[0], '')), /counterfactual anchor/);
  assert.throws(() => beforeNativeTriangleSupport(beforeContact + NATIVE_TRIANGLE_SUPPORT_REVERSE[0]), /counterfactual anchor/);
  for (const [after, , name] of ROLLER_SPECIAL_AND_DYNAMO_REVERSE) {
    assert.throws(() => beforeSpecialAndDynamo(beforeContact.replace(after, '')), /counterfactual anchor/, 'missing ' + name);
    assert.throws(() => beforeSpecialAndDynamo(beforeContact + after), /counterfactual anchor/, 'duplicate ' + name);
  }
  const roller = beforeNativeTriangleSupport(beforeSpawnAndTap(beforeContact));
  for (const [before, after, name] of ROLLER_PERFORMANCE_REVERSE_EDITS) {
    assert.throws(() => exactFault(roller.replace(before,''), before, after, name), /counterfactual anchor/);
    assert.throws(() => exactFault(roller+before, before, after, name), /counterfactual anchor/);
  }
  // One four-space clamp is also a substring of the eight-space variant.
  // Validate the *entire* reversible pair, not a single substring match.
  for (const [after] of MAIN_ROLLER_CLAMP_REVERSE) {
    assert.throws(() => beforeMainClamp(roller.replace(after,'')));
    assert.throws(() => beforeMainClamp(roller+after));
  }
  let reviewed = beforeMainClamp(roller);
  for (const [before, after, name] of ROLLER_PERFORMANCE_REVERSE_EDITS) reviewed=exactFault(reviewed,before,after,name);
  const downhillImport = "import { traceRollingFloor } from './rolling-floor.mjs';\n";
  for (const epoch of [roller, reviewed]) {
    assert.throws(() => withoutReviewedDownhillSupport(epoch.replace(downhillImport,'')), /counterfactual anchor downhill-import/);
    assert.throws(() => withoutReviewedDownhillSupport(epoch+downhillImport), /counterfactual anchor downhill-import/);
  }
  const faults = counterfactualSources(p => inputs.get(p));
  assert.equal(faults.size, 2);
  for (const rel of inputs.keys()) assert.notEqual(faults.get(rel), adaptProductionSource(rel, inputs.get(rel)));
  if (current !== rawRoller)
    for (const [after, , name] of VERTICAL_LEG_MOTION_REVERSE)
      assert.equal(faults.get(ROLLER_RUNTIME_PATH).split(after).length, 2, 'fault fixture still executes #2068 ' + name);
  if (hasResultContact)
    for (const [after, , name] of RESULT_CONTACT_REVERSE)
      assert.equal(faults.get(ROLLER_RUNTIME_PATH).split(after).length, 2, 'fault fixture still executes #2204 ' + name);
});

test('847 explicit current-source admission faults expose the guarded regressions', async () => {
  const f = await production({ counterfactual:true });
  const a = new f.Actor({ team: 0, name: 'r847main', isLocal: true, weapon: 'roller', CharacterClass: f.Character, style: { hair: 0, skin: 2, outfit: 0, eyes: 0 } });
  const v = new f.Actor({ team: 1, name: 'r847mainvictim', isLocal: false, weapon: 'shooter', CharacterClass: f.Character, style: { hair: 0, skin: 0, outfit: 0, eyes: 0 } });
  a.character.onEvent = v.character.onEvent = null;
  a.pos.set(0, 0, -5); a.yaw = 0; a.grounded = true; a.ink = 100; a.vel.set(0, 0, 2);
  a.intent.fire = true; a.intent.move.set(0, 0, 1); f.G.actors = [a];
  a.weaponRunner.update(1 / 60, { fire: true, firePressed: false, sub: false, subReleased: false }); finishNativeFrame(f,a);
  assert.equal(a.weaponRunner.rolling, true, 'counterfactual retains flat contact');
  v.pos.set(a.pos.x, a.pos.y, a.pos.z + 0.8); v.hp = 500; v.alive = true;
  const inkBefore = a.ink, paintBefore = f.G.paint.version;
  a.intent.move.set(0, 0, 0); a.pos.z += 0.35; a.vel.set(0, 0, 3); f.G.actors = [a, v];
  f.G.time += 1 / 60;
  a.weaponRunner.update(1 / 60, { fire: true, firePressed: false, sub: false, subReleased: false }); finishNativeFrame(f,a);
  assert.ok(v.hp < 500, 'counterfactual permits residual-speed damage without Left Stick');
  assert.ok(a.ink < inkBefore, 'counterfactual drains ink from residual displacement');
  assert.ok(f.G.paint.version > paintBefore, 'counterfactual paints from residual displacement');

  const ledge = new f.Level({ bounds: { minX: -4, maxX: 4, minZ: -7, maxZ: 4 }, spawnPads: [[-3, 0, 0], [3, 0, 0]],
    spawnBarrier: 0, half: [], single: [{ kind: 'box', min: [-4, -.5, -7], max: [0, 0, 4] }] });
  f.G.level = ledge; f.G.physics = new f.Physics(ledge);
  const feet = { hit: false, y: 0, normal: new f.THREE.Vector3(), block: -1, face: -1, u: 0, v: 0, center: false, grate: false };
  f.G.physics.groundProbe(-0.25, 0, 0, f.PLAYER.stepUp, f.PLAYER.stepDown, f.PLAYER.footRadius, feet, false);
  assert.equal(feet.hit, true, 'native feet remain grounded at the ledge');
  const ledgeActor = new f.Actor({ team: 0, name: 'r847mainledge', isLocal: true, weapon: 'roller', CharacterClass: f.Character, style: { hair: 0, skin: 2, outfit: 0, eyes: 0 } });
  ledgeActor.pos.set(-0.25, 0, 0); ledgeActor.yaw = Math.PI / 2; ledgeActor.grounded = true;
  ledgeActor.intent.move.set(1, 0, 0); ledgeActor.intent.fire = true;
  ledgeActor.weaponRunner.update(1 / 60, { fire: true, firePressed: false, sub: false, subReleased: false }); finishNativeFrame(f,ledgeActor);
  assert.equal(ledgeActor.weaponRunner.rolling, true, 'counterfactual feet-only support admits the drum over void');

  f.G.level = new f.Level({ bounds: { minX: -4, maxX: 4, minZ: -7, maxZ: 4 }, spawnPads: [[-3, 0, 0], [3, 0, 0]],
    spawnBarrier: 0, half: [], single: [
      { kind: 'box', min: [-4, -.5, -7], max: [4, 0, 4] },
      { kind: 'box', min: [-4, 0, 2], max: [4, 3, 2.5] },
    ] });
  f.G.physics = new f.Physics(f.G.level);
  const airborne = new f.Actor({ team: 0, name: 'r847mainwall', isLocal: true, weapon: 'roller', CharacterClass: f.Character, style: { hair: 0, skin: 2, outfit: 0, eyes: 0 } });
  airborne.pos.set(0, 1.4, 0.85); airborne.yaw = 0; airborne.grounded = false; airborne.intent.move.set(0, 0, 1);
  const wallHit = new f.Hit();
  f.G.physics.raycast(new f.THREE.Vector3(0, 1.8, 1.6), new f.THREE.Vector3(0, 0, 1), 0.4, wallHit, false);
  assert.equal(wallHit.hit, true, 'native stage collision confirms actual Roller-body wall contact');
  airborne.weaponRunner.update(1 / 60, { fire: true, firePressed: false, sub: false, subReleased: false }); finishNativeFrame(f,airborne);
  assert.equal(airborne.weaponRunner.rolling, false, 'counterfactual feet-only support rejects airborne drum wall contact');
  f.G.actors = [];
});

// Direct helper CPU controls: no browser/GPU or retail-equivalence claim.
test('847 incoming no-motion shortcut preserves the exact numeric contact threshold',()=>{
  const raw=fs.readFileSync(path.join(ROOT,'patches/splatoon3/runtime/roller-contact-paint.mjs'),'utf8');
  const source=raw.match(/function negligiblePlanarMotion\(x, z\) \{[\s\S]*?\n\}/)?.[0];assert.ok(source);
  const negligible=new Function(source+';return negligiblePlanarMotion;')();
  const values=[0,-0,1e-12,-1e-12,.7e-9,-.7e-9,.8e-9,-.8e-9,1e-9,-1e-9,1.0000001e-9,-1.0000001e-9,1,-1,Infinity,-Infinity,NaN];
  for(const x of values)for(const z of values)assert.equal(negligible(x,z),Math.hypot(x,z)<=1e-9);
});

test('847 shared floor trace retains nested leases and clears pooled references on early returns and errors',async()=>{
  const f=await production(),V=(x=0,y=0,z=0)=>new f.THREE.Vector3(x,y,z);
  const owner={pos:V(),ground:{hit:true,face:0}},at=V(0,0,.75);
  const contact={point:V(),origin:V(),down:V(),hit:new f.Hit()};
  const face={paintable:true,n:V(0,1,0),origin:V(-2,0,-2),u:V(1,0,0),v:V(0,0,1),su:4,sv:4};
  const level={faces:[face],blocks:[{solid:true,grate:false,faces:[0]}]};
  const physics={raycast(_origin,_down,_length,hit){hit.hit=true;hit.face=0;hit.point.copy(at);return hit;}};
  const buffers=[];let inside=false,fail=false,reenter=true;
  level.queryBlocks=(_x,_z,_mx,_mz,ids)=>{
    assert.deepEqual(ids,[]);ids.push(0);buffers.push(ids);
    if(reenter&&!inside){inside=true;try{assert.ok(traceRollingFloor(owner,at,level,physics,contact));}finally{inside=false;}assert.deepEqual(ids,[0]);}
    if(fail)throw Error('floor-query-fault');
  };
  assert.ok(traceRollingFloor(owner,at,level,physics,contact));
  assert.notEqual(buffers[0],buffers[1],'nested invocations cannot borrow the outer ids');
  const leases=contact.rollScratch.slice();assert.equal(leases.length,2);
  const clean=()=>{assert.equal(contact.rollScratchDepth,0);for(const lease of leases){assert.deepEqual(lease.ids,[]);assert.deepEqual(lease.triangle,[null,null,null]);}};
  clean();assert.ok(traceRollingFloor(owner,at,level,physics,contact));assert.equal(buffers[0],buffers[2]);assert.deepEqual(contact.rollScratch,leases);clean();
  fail=true;assert.throws(()=>traceRollingFloor(owner,at,level,physics,contact),/floor-query-fault/);fail=false;clean();
  reenter=false;level.blocks[0].grate=true;assert.equal(traceRollingFloor(owner,at,level,physics,contact),undefined);clean();
  const triangle={a:V(-3,0,-3),b:V(3,0,-3),c:V(0,0,3)};
  level.triangleWorld={flags:[0],normals:[0,1,0],queryBox(_min,_max,visit){visit(0);},triangle:()=>triangle};level.data={triangleFace:[0]};
  level.queryDynamicBlocks=(_x,_z,_mx,_mz,ids)=>{assert.deepEqual(contact.rollScratch[0].triangle,[triangle.a,triangle.b,triangle.c]);ids.push(0);throw Error('native-query-fault');};
  assert.throws(()=>traceRollingFloor(owner,at,level,physics,contact),/native-query-fault/);clean();
});
