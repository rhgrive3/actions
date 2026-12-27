import {buildPointBlocks,pointBlockMinimum} from './point-block-minimum.mjs';
import { createKrakenJumpObserver, advanceKrakenJumpMotion } from './kraken-jump-motion.mjs';
import { createWailSpeakerBatch, updateWailSpeakerBatch, retireWailSpeakerBatch } from './wail-speaker-batch.mjs';
// Presentation for the thirteen all-specials actions (special-models.mjs):
// the device each kid carries or rides while the special is active, the
// models of their deployed objects and of their projectiles.
//
// Observer only: it never steps gameplay, changes a timer, authors a hit,
// paint or network row. The all-specials runtime keeps its own primitive
// meshes (it moves and scales them); this layer hides them and draws the
// model at the same place. Character visibility changes (main weapon hidden
// while a device is held, kid hidden inside the Crab Tank ball / as the
// Kraken) are re-applied after every native Character.update, which itself
// re-derives the kid's visibility each frame.

import { prepareMatchCaches } from './match-warmup.mjs';
import { buildSubModel, prepareSubModel, poseSubModel, subModelUsesSpeed, isSharedGeometry } from './sub-models.mjs';
import { buildScreenSheet, INKSTRIKE_LID_OPEN, CRAB_TANK_GRIPS, REEFSLIDER_GRIPS } from './special-models.mjs';
import { specialPresentationToken } from './special-presentation-owner.mjs';
import { WAIL_SPEAKER_POSITIONS } from './wail-speakers.mjs';
import { CRAB_TANK_RIG, crabTankShotGeometry } from './crab-tank-aim.mjs';

const INSTALL = Symbol.for('inkwave.s3.special-models.install.v1');
const OBJECTS = Symbol('inkwave.s3.special-models.objects'), ROUNDS = Symbol('inkwave.s3.special-models.rounds');
const clamp01 = x => Math.max(0, Math.min(1, x));
const smooth = x => { x = clamp01(x); return x * x * (3 - 2 * x); };
const easeIn = x => { x = clamp01(x); return x * x * x; };
const easeOut = x => 1 - Math.pow(1 - clamp01(x), 3);
const easeOutBack = x => { x = clamp01(x); const c = 1.9; return 1 + (c + 1) * Math.pow(x - 1, 3) + c * Math.pow(x - 1, 2); };
const kick = (age, rate = 18) => (age >= 0 && age < 2 ? Math.exp(-age * rate) : 0);   // 1 at the event, decaying
// Compose the existing 60 Hz blend over elapsed presentation time. Repeated
// zero-dt draws cannot advance a pose, and 30/60/120 Hz share its response.
const response60 = (rate, dt) => 1 - Math.pow(1 - rate / 60, Math.max(0, dt) * 60);

// Device motion keyed to the special's real events (local state or replayed
// presentation marks, actor._s3SpecialMarks). INKWAVE calibration against the
// Splatoon 3 footage cited in reference/special-vfx.md; not Nintendo curves.
export const SPECIAL_DEVICE_MOTION = Object.freeze({
  stamp: { rest: 0, raised: -1.35, strike: 1.2, windup: 6 / 60, hold: 4 / 60, recover: 0.2, throwBack: -1.9 },
  speakers: { deploy: 0.38, recoil: 0.07 },
  kraken: { emerge: 0.55, charge: 35 / 60 },
  status: 'presentation calibration (INKWAVE); original joint/device curves are not public',
});

// Device per special while it is active, and where it is attached.
//  host: 'kid' (kid space, feet at origin, +Z forward), 'chest' (chest bone),
//  'model' (the character model root, kid and squid both hidden).
export const SPECIAL_DEVICES = Object.freeze({
  // Grip under the small crate (S2 promo render); pos keeps the right hand where
  // it was before the grip moved there; the left hand steadies the small crate.
  tentaMissiles: [{ model: 'spTentaLauncher', host: 'kid', pos: [-0.31, 1.27, -0.07], rot: [-0.55, 0, 0.12], scale: 0.9, hideWeapon: true, hands: { R: [0.065, -0.34, 0.07], L: [0.16, -0.15, 0.15] }, handRot: { R: [-Math.PI / 2, 0, 0] } }],
  inkjet: [{ model: 'spInkjetPack', host: 'chest', pos: [0, -0.02, -0.21], rot: [0, 0, 0], scale: 0.62 },
    { model: 'spInkjetCannon', host: 'kid', pos: [-0.12, 0.98, 0.32], rot: [0, 0, 0], scale: 0.9, aim: true, hideWeapon: true, hands: { R: [0, -0.11, 0.02], L: [0, -0.085, 0.25] }, handRot: { R: [-Math.PI / 2, 0, 0] } }],
  // Preserve the floating sphere's overhead silhouette. Bringing it into the
  // native standing arm reach embeds it in the head; that needs a body pose.
  booyahBomb: [{ model: 'spBooyahBall', host: 'kid', pos: [0, 1.95, 0.05], rot: [0, 0, 0], scale: 1, charge: true, hideWeapon: true, fitHands: false, hands: { R: [0.12, -0.33, 0.02], L: [-0.12, -0.33, 0.02] } }],
  // Held by the handle end at the hands, head up in front (S3 screenshot);
  // the swing pivots about the grip.
  ultraStamp: [{ model: 'spUltraStamp', host: 'kid', pos: [0, 0.88, 0.33], rot: [2.88, 0, 0], scale: 0.85, swing: true, grip: [0, -0.66, -1.15], hideWeapon: true, hands: { R: [0, 0.63, 1.085], L: [0, 0.48, 0.77] }, handRot: { R: [-Math.atan2(0.15, 0.315), 0, 0], L: [-Math.atan2(0.15, 0.315), 0, 0] } }],
  killerWail: [{ model: 'spKillerSpeaker', host: 'kid', speakers: true, scale: 1, hideWeapon: true }],
  // Ground rig and launch sockets stay at the physical feet. Rider posture
  // belongs to special-motion; the hands wrap the two control bars here.
  crabTank: [{ model: 'spCrabTank', host: 'root', pos: CRAB_TANK_RIG.offset, rot: [0, 0, 0], scale: CRAB_TANK_RIG.scale, hideWeapon: true, crab: true, hands: CRAB_TANK_GRIPS, handRot: { R: [0, Math.PI / 2, 0], L: [0, Math.PI / 2, 0] } }],
  reefslider: [{ model: 'spReefShark', host: 'root', pos: [0, -0.1, 0.12], rot: [0, 0, 0], scale: 1, hideWeapon: true, hands: REEFSLIDER_GRIPS }],
  // Worn on the back with the lid shut, tray down and lid outward (S3 promo
  // image); the free hand throws the markers.
  tripleInkstrike: [{ model: 'spInkstrikeCase', host: 'chest', pos: [0, 0.05, -0.15], rot: [-Math.PI / 2, Math.PI, 0], scale: 0.85, hideWeapon: true, lidClosed: true }],
  // Held in front in both hands by the yoke arms, the globe tipped forward on
  // its pivots (the S3 Promotional 3D Render shows it turned in the yoke).
  superChump: [{ model: 'spChumpLauncher', host: 'kid', pos: [0.1, 0.66, 0.34], rot: [0.2, 0, 0], scale: 0.78, tilt: 0.45, hideWeapon: true, hands: { R: [-0.13, 0.21, 0.03], L: [0.13, 0.21, 0.03] }, handRot: { R: [-Math.PI / 2, 0, 0], L: [-Math.PI / 2, 0, 0] } }],
  krakenRoyale: [{ model: 'spKraken', host: 'model', pos: [0, 0, 0], rot: [0, 0, 0], scale: 1, hideKid: true }],
  splattercolorScreen: [{ model: 'spScreenJar', host: 'kid', pos: [0.15, 0.85, 0.3], rot: [0, 0, 0], scale: 0.9, hideWeapon: true, hands: { R: [-0.1, 0.1, 0.02], L: [0.15, 0.12, 0] } }],
  waveBreaker: [{ model: 'spWaveBreaker', host: 'kid', pos: [0.2, 0.62, 0.32], rot: [0.25, 0, 0], scale: 0.55, hideWeapon: true, hands: { R: [0.13, 0.3, 0], L: [-0.2, 0.62, 0] }, handRot: { R: [-Math.PI / 2, 0, 0] } }],
  zipcaster: [{ inkCoat: true, line: true }],
});
// Projectile models. hideBlob: the model replaces the native round's drawn ink blob (S3 175.9-179.9s: Tenta
// Missiles fly as missiles with smoke, not as ink drops; the thrown Ultra Stamp is the stamp itself). The round's
// flight, hits and paint are untouched; only its draw radius (p.vis, read by Projectiles._draw alone) is shrunk.
export const SPECIAL_PROJECTILE_MODELS = Object.freeze({
  tentaMissiles: { model: 'spTentaMissile', scale: 1.4, along: true, hideBlob: true },
  booyahBomb: { model: 'spBooyahBall', scale: 1.25, along: false, spin: true },
  ultraStamp: { model: 'spUltraStamp', scale: 0.85, along: true, tumble: true, hideBlob: true },
});
function projectileInkMaterial(THREE,color) {
  return new THREE.MeshStandardMaterial({ color, emissive:color, emissiveIntensity:.08, roughness:.42, metalness:.1 });
}
export function buildSpecialProjectileModel(THREE,id,color) {
  const spec = SPECIAL_PROJECTILE_MODELS[id];
  if (!spec) return null;
  const model = buildSubModel(THREE,spec.model,projectileInkMaterial(THREE,color));
  model?.root.scale.setScalar(spec.scale);
  return model;
}
// Models of the objects a special leaves in the world (objectModel below).
const SPECIAL_OBJECT_MODELS = Object.freeze({
  superChump: ['spChumpDecoy'], tripleInkstrike: ['spInkstrikeBeacon', 'spInkstrikeTornado'],
  waveBreaker: ['spWaveBreaker', 'spWaveRing'], splattercolorScreen: ['spScreenJar'], crabTank: ['spCrabBall'],
});
/** Shared models this kit can show. Each is built once per thread; without this the first use builds it mid-match. */
export function buildWailTailSpeaker(THREE,color) {
  return buildSubModel(THREE,'spKillerSpeaker',projectileInkMaterial(THREE,color));
}
export function retireWailTailSpeaker(mesh) { disposeModel(mesh); }
export function createZipTether(THREE,color) {
  const mesh=new THREE.Mesh(new THREE.CylinderGeometry(.035,.05,1,8,1,true).translate(0,.5,0),
    new THREE.MeshStandardMaterial({color,roughness:.15}));
  mesh.name='zipcaster-tether';
  return mesh;
}
export function kitModelIds(weapon) {
  const special = weapon?.special, sub = weapon?.sub;
  const ids = (SPECIAL_DEVICES[special] || []).map(d => d.model);
  ids.push(SPECIAL_PROJECTILE_MODELS[special]?.model, ...(SPECIAL_OBJECT_MODELS[special] || []), sub);
  if (sub === 'toxicMist') ids.push('toxicMistCloud');
  return [...new Set(ids.filter(Boolean))];
}
export function prepareKitModels(THREE, actor) { for (const id of kitModelIds(actor?.weapon)) prepareSubModel(THREE, id); }
// Six speakers in a hexagon round the kid (S3 promo screenshot 02).
const SPEAKER_RING = WAIL_SPEAKER_POSITIONS;

function disposeModel(group) {
  group?.removeFromParent?.();
  const state=disposeModel._scratch ||= {depth:0,slots:[]};
  const slot=state.depth++,work=state.slots[slot] ||= {geometries:new Set(),materials:new Set(),textures:new Set()};
  const {geometries,materials,textures}=work;
  try {
    group?.traverse?.(o => {
      if (o.geometry && !o.userData?.s3BorrowedGeometry && !isSharedGeometry(o.geometry)) geometries.add(o.geometry);
      if(Array.isArray(o.material)) {
        for(const m of o.material){if(!m||m.userData?.s3SharedInk)continue;if(m.map)textures.add(m.map);materials.add(m);}
      } else {const m=o.material;if(m&&!m.userData?.s3SharedInk){if(m.map)textures.add(m.map);materials.add(m);}}
    });
    for (const g of geometries) g.dispose?.();
    for (const t of textures) t.dispose?.();
    for (const m of materials) m.dispose?.();
  } finally {geometries.clear();materials.clear();textures.clear();state.depth--;}
}

// Ultra Stamp: hold → wind up overhead → slam to the source swing frame → recover for the next
// (local: the next swing time is known; remote: the replayed swing mark drives the follow-through).
function stampArc(a, s, state, t, dt) {
  const M = SPECIAL_DEVICE_MOTION.stamp, marks = a._s3SpecialMarks || {};
  const last = Math.max(marks.swing ?? -99, marks.jumpSwing ?? -99), since = t - last;
  const holding = state ? !!state.stampHolding : since < 0.5;
  // Preserve the old 60 Hz response, but render frequency and pause must not
  // advance the wind-back. This is cosmetic; throw admission stays native.
  if (state?.phase === 'aimThrow') { s.stampArc = (s.stampArc ?? 0) + (M.throwBack - (s.stampArc ?? 0)) * response60(15, dt); return s.stampArc; }
  let arc;
  if (since >= 0 && since < M.hold) arc = M.strike;
  else if (since >= M.hold && since < M.hold + M.recover) arc = M.strike + (holding ? M.raised - M.strike : M.rest - M.strike) * smooth((since - M.hold) / M.recover);
  else arc = holding ? M.raised : M.rest;
  // An admitted airborne swing owns jumpStampAt; nextSwing is the later
  // grounded-repeat lockout, not the impending jump contact. Observe only.
  const nextStamp = Number.isFinite(state?.jumpStampAt) ? state.jumpStampAt : state?.nextSwing;
  if (state && holding && Number.isFinite(nextStamp) && Number.isFinite(state.t)) {
    const toNext = nextStamp - state.t;                                   // anticipate the authoritative swing frame
    if (toNext >= 0 && toNext < M.windup) arc = M.strike + (M.raised - M.strike) * (1 - easeIn(1 - toNext / M.windup));
  }
  s.stampArc = arc;
  return arc;
}
// Model-space vertex sample of the Kraken (rest pose), cached on the model, for floor contact.
function krakenPoints(m) {
  if (m.userData?.krakenPts) return m.userData.krakenPts;
  const root = m.root, out = [];
  root.updateWorldMatrix(true, true);
  const inv = root.matrixWorld.clone().invert(), M = root.matrixWorld.clone(), v = root.position.clone();
  root.traverse((o) => {
    const pos = o.isMesh && o.geometry?.attributes?.position; if (!pos) return;
    M.multiplyMatrices(inv, o.matrixWorld);
    // Sample the same triangle corners even when vertices are shared.
    const index = o.geometry.index, count = index?.count ?? pos.count;
    const step = Math.max(1, Math.floor(count / 600));
    for (let i = 0; i < count; i += step) { v.fromBufferAttribute(pos, index ? index.getX(i) : i).applyMatrix4(M); out.push(v.x, v.y, v.z); }
  });
  // points are in the root's own (unscaled model) frame: the per-frame squash is applied by the caller
  (m.userData ||= {}).krakenPts = new Float32Array(out);
  return m.userData.krakenPts;
}

// Presentation calibration only: the mantle leads and arms trail in the
// reference silhouettes. Do not turn world speed into an unbounded alternating
// up/down kick. A shared stroke clock and mirrored lateral sweep keep both arms
// streaming behind the body, with small living motion even at rest.
export function advanceKrakenArms(s, speed, phase, dt) {
  const travel=clamp01(Math.max(0,Number.isFinite(speed)?speed:0)/11.52);
  const step=Math.max(0,Number.isFinite(dt)?dt:0);
  s.krakenArmClock=((s.krakenArmClock||0)+step*(2.4+travel*2))%(Math.PI*2);
  const dash=phase==='dash',charge=phase==='charge',wave=Math.sin(s.krakenArmClock);
  const targetX=(dash?-.12:charge?-.04:-.025)+wave*(dash?.012:.025);
  const targetZ=.035+wave*(dash?.018:.045)*(1-.35*travel);
  const alpha=1-Math.exp(-12*step);
  s.krakenArmX=(s.krakenArmX||0)+(targetX-(s.krakenArmX||0))*alpha;
  s.krakenArmZ=(s.krakenArmZ||0)+(targetZ-(s.krakenArmZ||0))*alpha;
  return s;
}

function animateDevice(a, s, d, spec, state, t, dt) {
  const marks = a._s3SpecialMarks || {}, age = t - s.startedAt, g = d.model.groups || {};
  const id = s.id, base = d.basePos ||= d.holder.position.clone();
  if (id === 'tentaMissiles') {
    // a kick per missile leaving the crate, the launcher tipping up while the salvo goes
    const idx = state?.missileIndex ?? -1;
    if (idx !== s.launched) { if (idx > s.launched && s.launched >= 0) s.launchAt = t; s.launched = idx; }
    const k = kick(t - s.launchAt, 20), salvo = state?.phase === 'launching' ? 1 : 0;
    s.salvo = (s.salvo ?? 0) + (salvo - (s.salvo ?? 0)) * response60(10, dt);
    d.holder.position.set(base.x, base.y + 0.05 * s.salvo, base.z - 0.07 * k);
    d.holder.rotation.x = spec.rot[0] - 0.25 * s.salvo + 0.08 * k;
  } else if (id === 'inkjet') {
    if (g.flame) { const f = 0.85 + 0.15 * Math.sin(t * 53) + 0.1 * Math.sin(t * 31); g.flame.scale.set(f, 0.8 + 0.4 * f, f); }
    if (spec.aim) {
      const k = kick(t - (marks.shot ?? -99), 14), rig = d.aimRig;
      // The bore follows world aim, including yaw while the body catches up.
      // Recoil then travels back along that bore, in the holder parent's frame.
      rig.direction.copy(a.aimDir || rig.forward);
      if (!Number.isFinite(rig.direction.lengthSq()) || rig.direction.lengthSq() < 1e-12) rig.direction.copy(rig.forward);
      rig.direction.normalize();
      d.holder.parent.getWorldQuaternion(rig.parentQ).invert();
      rig.direction.applyQuaternion(rig.parentQ);
      d.holder.quaternion.setFromUnitVectors(rig.forward, rig.direction);
      d.holder.position.copy(base).addScaledVector(rig.direction, -0.12 * k);
    }
  } else if (id === 'booyahBomb') {
    const c = clamp01(state?.charge || 0), pulse = 1 + 0.035 * Math.sin(t * (8 + 16 * c));
    d.holder.scale.multiplyScalar(pulse);
    d.holder.position.set(base.x, base.y + 0.25 * c + 0.03 * Math.sin(t * 5), base.z);
    d.holder.rotation.y += dt * (0.6 + 2.5 * c);
  } else if (id === 'crabTank') {
    // The shooter and cannon are distinct guns. Their own accepted emission
    // marks retract them along the aimed bore, without kicking the chassis or
    // changing the other gun. Curves are INKWAVE presentation calibration.
    d.holder.position.copy(base);
    // Actor.root carries the pilot's visual step smoothing. The ground rig
    // and shared launch sockets use the actor's physical feet instead.
    d.holder.position.y -= a.smoothY || 0;
    d.holder.rotation.set(...spec.rot);
    const rig = d.crabRig;
    d.model.root.getWorldQuaternion(rig.parentQ).invert();
    for (const mode of ['shooter', 'cannon']) {
      const gun = CRAB_TANK_RIG[mode], part = g[gun.group];
      if (!part) continue;
      crabTankShotGeometry(a, mode, rig.origin, rig.direction);
      const yaw = Math.atan2(rig.direction.x, rig.direction.z), pitch = Math.atan2(rig.direction.y, Math.hypot(rig.direction.x, rig.direction.z));
      rig.euler.set(-pitch, yaw, 0, 'YXZ');
      rig.aimQ.setFromEuler(rig.euler);
      part.quaternion.copy(rig.parentQ).multiply(rig.aimQ);
      rig.axis.copy(rig.direction).applyQuaternion(rig.parentQ);
      const recoil = mode === 'shooter' ? 0.06 * kick(t - (marks.shot ?? -99), 26) : 0.16 * kick(t - (marks.cannon ?? -99), 9);
      part.position.copy(part.userData.rest).addScaledVector(rig.axis, -recoil);
    }
  } else if (id === 'reefslider') {
    // the shark surfaces out of the ink, then bucks and rolls with the ride; brakes shudder before the burst
    const phase = state?.phase ?? a.specialActive?.phase, up = easeOutBack(age / 0.35);
    const ride = phase === 'dash' ? 1 : 0, brake = phase === 'brake' ? 1 : 0;
    d.holder.position.set(base.x + (brake ? 0.02 * Math.sin(t * 70) : 0), base.y - 0.35 * (1 - clamp01(up)) + 0.04 * Math.sin(t * 11) * ride, base.z);
    d.holder.rotation.set(spec.rot[0] - 0.12 * ride * (0.5 + 0.5 * Math.sin(t * 6)), spec.rot[1], spec.rot[2] + 0.07 * Math.sin(t * 5) * (ride + brake));
    d.holder.scale.setScalar(spec.scale * (0.7 + 0.3 * clamp01(up)) * (1 + 0.04 * brake * Math.sin(t * 40)));
  } else if (id === 'tripleInkstrike') {
    if (g.lid) { const open = smooth((t - (marks.marker ?? -99) + 0.25) / 0.12) * (1 - smooth((t - (marks.marker ?? -99) - 0.25) / 0.2));
      const throwing = state && Number.isFinite(state.throwAt) ? 1 : 0; s.lid = (s.lid ?? 0) + (Math.max(open, throwing) - (s.lid ?? 0)) * response60(14, dt);
      g.lid.rotation.x = INKSTRIKE_LID_OPEN * (1 - s.lid); }
  } else if (id === 'superChump') {
    const k = kick(t - (marks.balloon ?? -99), 7);
    if (g.globe) { s.spin = (s.spin ?? 0) + dt * (1.2 + 22 * k); g.globe.rotation.set(spec.tilt || 0, s.spin, 0); }
    d.holder.position.set(base.x, base.y, base.z - 0.1 * k);
    d.holder.rotation.x = spec.rot[0] - 0.35 * k;
  } else if (id === 'krakenRoyale') {
    // S3 footage (83.0–94.9s): Kraken Royale is not upright. The giant squid lies along the floor, mantle
    // and fins leading, eyes on top, the two arms trailing, and swims with its arms; it crouches while
    // charging, stretches along the dash and noses up on a jump. The model is authored upright (mantle +Y,
    // face +Z), so the holder lays it down: Rx(-90°) turns the mantle backward with the face up, Ry(180°)
    // turns it to lead. In model space afterwards: x = side, y = length (mantle forward), z = up.
    const M = SPECIAL_DEVICE_MOTION.kraken, speed = Math.hypot(a.vel?.x || 0, a.vel?.z || 0), vy = a.vel?.y || 0, air = a.grounded === false;
    const phase = state?.phase ?? a.specialActive?.phase ?? remoteKrakenPhase(a);
    // Integrate body phase, as for the arms: multiplying absolute match time by
    // changing speed rephases the mantle and its contact lift even at dt=0.
    s.krakenBodyClock = ((s.krakenBodyClock || 0) + Math.max(0, dt) * (5 + speed * 0.8)) % (Math.PI * 2);
    const bodyWave = Math.sin(s.krakenBodyClock);
    const emerge = easeOutBack(age / M.emerge), e = Math.max(0.01, emerge);
    let sx = 1, len = 1, up = 1;
    if (phase === 'charge') { const k = smooth((state?.chargeT || 0) / M.charge); len = 1 - 0.18 * k; sx = 1 + 0.12 * k; up = 1 + 0.1 * k + 0.02 * Math.sin(t * 40) * k; }
    else if (phase === 'dash') { len = 1.28; sx = 0.88; up = 0.86; }
    else if (phase === 'finish') { const k = smooth((age - (state?.duration ?? age)) / 0.8); sx = up = 1 - 0.55 * k; len = 1 - 0.6 * k; }
    else { const b = bodyWave * 0.04; up += b; len -= b * 0.5; }
    // The gameplay jump (including a jump while charging), not the jump
    // button or optional particle director, owns the body turn. Landing is a
    // separate contact transition; the old 'land' pulse ran at takeoff only.
    advanceKrakenJumpMotion(s, a, state, phase, dt, t, d.krakenJumpMark);
    const squash = 0.28 * s.krakenTakeoff + 0.16 * s.krakenLanding;
    up -= squash; sx += squash * (4 / 7); len += squash * (5 / 14);
    const pitchTarget = air ? clamp01((vy + 6) / 14) * 0.8 - 0.25 : 0;
    s.krakenPitch = (s.krakenPitch ?? 0) + (pitchTarget - (s.krakenPitch ?? 0)) * response60(air ? 10 : 12, Math.max(0, dt));
    const roll = Math.sin(t * 3.1) * 0.05 + (phase === 'dash' ? Math.sin(t * 22) * 0.06 : 0);
    const rx = -Math.PI / 2 + (s.krakenPitch || 0);
    d.holder.rotation.set(rx, Math.PI, roll, 'YXZ');
    // The authored mantle is +Y. Rotate around that LOCAL longitudinal axis
    // after laying it down, not world yaw or the sideways Euler-Z wobble.
    // Its air lift below intentionally ignores roll: rotating fins must not
    // pump the whole body up/down as if they were walking on an invisible floor.
    if (s.krakenSpin) d.holder.rotateY(s.krakenSpin);
    d.holder.scale.setScalar(spec.scale * e);
    d.model.root.scale.set(sx, len, up);
    // Rest the belly on the floor: the lowest model point under this frame's rotation and squash sits at the
    // host origin (the actor's feet). A fixed lift left the Kraken hovering about 0.2 above the ground.
    const pts = krakenPoints(d.model), cx = Math.cos(rx), ry0 = cx * Math.sin(roll), ry1 = cx * Math.cos(roll), ry2 = -Math.sin(rx);
    let minY = Infinity;
    if(pts.length<384){
      for (let i = 0; i < pts.length; i += 3) { const y = ry0 * sx * pts[i] + ry1 * len * pts[i + 1] + ry2 * up * pts[i + 2]; if (y < minY) minY = y; }
    } else {
      let blocks=d.model.userData.krakenPointBlocks;
      if(blocks?.points!==pts)blocks=d.model.userData.krakenPointBlocks=buildPointBlocks(pts);
      minY=pointBlockMinimum(blocks,ry0*sx,ry1*len,ry2*up);
    }
    const lift = Number.isFinite(minY) ? -minY * spec.scale * e : 0.25 * up * e;
    d.holder.position.set(0, lift + 0.025 * Math.abs(bodyWave) * (air ? 0 : 1), -1.15 * len * e);
    advanceKrakenArms(s,speed,phase,dt);
    if (g.legL) g.legL.rotation.set(s.krakenArmX,0,s.krakenArmZ);
    if (g.legR) g.legR.rotation.set(s.krakenArmX,0,-s.krakenArmZ);
  } else if (id === 'waveBreaker' || id === 'splattercolorScreen') {
    // raised ready to throw while the sub is held
    const ready = a.intent?.sub ? 1 : 0; s.ready = (s.ready ?? 0) + (ready - (s.ready ?? 0)) * response60(12, dt);
    d.holder.position.set(base.x, base.y + 0.35 * s.ready, base.z - 0.15 * s.ready);
    d.holder.rotation.x = spec.rot[0] - 0.6 * s.ready;
  }
}

// The network carries a remote Kraken's special flag but not its charge/dash phase. The dash is unmistakable
// in the replicated velocity (18 units/s against 11.52 moving and 1.152–2.304 charging), so a remote Kraken over 12 m/s is drawn
// dashing; its charge cannot be told from standing still and is not drawn.
export function remoteKrakenPhase(a) {
  if (!a?.remote || a.specialActive?.id !== 'krakenRoyale') return null;
  return Math.hypot(a.vel?.x || 0, a.vel?.z || 0) > 12 ? 'dash' : null;
}

export function installSpecialModels(api) {
  const { THREE, G, Character, Projectiles } = api;
  if (!THREE || !Projectiles?.prototype?.update) return api;
  if (Projectiles.prototype[INSTALL]) return api;
  Object.defineProperty(Projectiles.prototype, INSTALL, { value: true });
  // These native proxies are hidden by this installed replacement path before
  // rendering. Keep their transform/material scalar contract without GPU assets.
  api.specialWorldProxy=kind=>{
    if(kind!=='decoy'&&kind!=='marker'&&kind!=='strike'&&kind!=='wave'&&kind!=='screen')return null;
    const group=new THREE.Group();group.visible=false;group.material={emissiveIntensity:0,opacity:0};
    group.userData.s3SpecialProxy=true;return group;
  };
  // Device recoil must survive an absent/disabled FX director. Local rows
  // reach this observer only after gameplay emits; remote callers must route
  // through their accepted replay envelope before invoking this callback.
  const crabEmission = e => {
    if (e?.id !== 'crabTank' || !e.actor || (e.action !== 'shot' && e.action !== 'cannon')) return;
    (e.actor._s3SpecialMarks ||= {})[e.action] = G.time || 0;
  };
  api.on?.('all:special', e => { if (!e?.actor?.remote) crabEmission(e); });
  api.crabTankPresentationEvent = crabEmission;
  const krakenJumps = createKrakenJumpObserver(G);
  api.on?.('all:special', e => { if (!e?.actor?.remote) krakenJumps.observe(e); });
  const colorOf = (owner, team) => owner?.color || G.teamColors?.[owner?.team ?? team] || 0xffcc33;
  const inkMat = (color) => new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.08, roughness: 0.42, metalness: 0.1 });
  const v = new THREE.Vector3(), q = new THREE.Quaternion(), fwd = new THREE.Vector3(0, 0, 1), grip = new THREE.Vector3(), pole = new THREE.Vector3();
  const keep = new THREE.Matrix4(), inv = new THREE.Matrix4();
  const up = new THREE.Vector3(0, 1, 0), tailSpeakers = new Map(),speakerSeen=new Set();
  const roundSeen=new WeakMap(), worldLiveness=new WeakMap();
  let speakerMarks = new WeakMap();
  // observeSpeaker is the only producer of these private marks. Keep accepted
  // local marks too: an actor may become remote before its short tail expires.
  const speakerCandidates = new Set();
  let speakerClockCeiling = -Infinity;
  function observeSpeaker(e) {
    if (e?.id === 'killerWail' && e.actor && e.action === 'activate') { speakerMarks.delete(e.actor); speakerCandidates.delete(e.actor); return; }
    if (e?.id !== 'killerWail' || !e.actor || e.action !== 'laser' || !Number.isInteger(e.index) || e.index < 0 || e.index > 5
      || !Array.isArray(e.pos) || e.pos.length !== 3 || !e.pos.every(Number.isFinite)
      || !Array.isArray(e.target) || e.target.length !== 3 || !e.target.every(Number.isFinite)) return;
    let marks = speakerMarks.get(e.actor);
    if (!marks || marks.activation !== e.activation) { marks = { activation: e.activation, entries: [] }; speakerMarks.set(e.actor, marks); }
    marks.entries[e.index] = { origin: new THREE.Vector3(...e.pos), target: new THREE.Vector3(...e.target), at: G.time || 0 };
    speakerCandidates.add(e.actor);
  }
  api.on?.('all:special', e => { if (!e?.actor?.remote) observeSpeaker(e); });
  Projectiles.prototype.observeWorkerWailVisual=observeSpeaker;
  Projectiles.prototype.workerWailEndpoint=function(actor,activation,index){
    const row=speakerMarks.get(actor);
    return row?.activation===activation?row.entries[index]?.target:null;
  };
  // Called only after the network replay owner accepts the event, including
  // when optional FX are absent or disabled.
  api.specialModelsReplay = e => { observeSpeaker(e); krakenJumps.observe(e); };
  function syncTailSpeakers(system) {
    const seen = speakerSeen;seen.clear();
    const draw = (actor, activation, index, origin, target) => {
      let slots = tailSpeakers.get(actor);
      if (!slots) { slots = new Map(); tailSpeakers.set(actor, slots); }
      let record = slots.get(index);
      if (record && record.activation !== activation) { disposeModel(record.holder); slots.delete(index); record = null; }
      if (!record) {
        const model = buildWailTailSpeaker(THREE,colorOf(actor)), holder = new THREE.Group();
        holder.name = 'killer-wail-surviving-speaker'; holder.add(model.root); G.scene?.add?.(holder);
        record = { activation, holder }; slots.set(index, record);
      }
      record.holder.position.copy(origin); v.copy(target).sub(origin);
      if (v.lengthSq() > 1e-8) record.holder.quaternion.setFromUnitVectors(fwd, v.normalize());
      seen.add(record);
    };
    for (const tail of system._s3WailTails || []) for (const pair of tail.state.beamPairs || []) {
      if (tail.state.t >= pair.until) continue;
      for (let i = 0; i < pair.origins.length; i++) {
        const mark = speakerMarks.get(tail.actor)?.entries[pair.index * 2 + i];
        draw(tail.actor, tail.state.serial, pair.index * 2 + i, pair.origins[i], mark?.target || v.copy(pair.origins[i]).add(pair.direction));
      }
    }
    const now = G.time || 0, rewinding = now < speakerClockCeiling;
    if (now > speakerClockCeiling) speakerClockCeiling = now;
    for (const actor of speakerCandidates) {
      const marks = speakerMarks.get(actor);
      if (!marks?.entries.some(mark => mark && (now < mark.at || now - mark.at <= 5 / 60 + .1))) speakerCandidates.delete(actor);
    }
    // Preserve roster order while marks exist. An absent actor can rejoin
    // within the 11-frame tail, so expire by time rather than roster membership.
    // A rewound clock uses the original scan until it catches up: WeakMap marks
    // that expired before the rewind may become recent again in that interval.
    if (speakerCandidates.size || rewinding) for (const actor of G.actors || []) {
      if (!actor.remote || actor.alive && actor.specialActive?.id === 'killerWail') continue;
      const marks = speakerMarks.get(actor);
      for (const [i, mark] of (marks?.entries || []).entries()) if (mark && (G.time || 0) >= mark.at && (G.time || 0) - mark.at <= 5 / 60 + .1)
        draw(actor, marks.activation, i, mark.origin, mark.target);
    }
    for (const [actor, slots] of tailSpeakers) {
      for (const [i, record] of slots) if (!seen.has(record)) { disposeModel(record.holder); slots.delete(i); }
      if (!slots.size) tailSpeakers.delete(actor);
    }
  }

  // ---- deployed objects and projectiles --------------------------------------
  function objectModel(o) {
    if(o.kind!=='decoy'&&o.kind!=='marker'&&o.kind!=='strike'&&o.kind!=='wave'&&o.kind!=='screen')return null;
    const color = colorOf(o.owner, o.team), group = new THREE.Group();
    group.userData.s3SpecialObject = o.kind;
    const add = (id) => { const m = buildSubModel(THREE, id, inkMat(color)); if (m) group.add(m.root); return m; };
    const pres = { group, kind: o.kind, models: {} };
    if (o.kind === 'decoy') pres.models.main = add('spChumpDecoy');
    else if (o.kind === 'marker' || o.kind === 'strike') { pres.models.main = add('spInkstrikeBeacon'); pres.models.tornado = add('spInkstrikeTornado'); }
    else if (o.kind === 'wave') { pres.models.main = add('spWaveBreaker'); pres.rings = []; }
    else if (o.kind === 'screen') {
      pres.sheet = buildScreenSheet(THREE, color, o.width || 15, o.height || 9); group.add(pres.sheet);
      // S3 footage: the curtain rises out of the thrown jar, which stays at its foot.
      pres.models.jar = add('spScreenJar');
      if (pres.models.jar) pres.models.jar.root.scale.setScalar(1.1);
    }
    else return null;
    (G.scene || null)?.add?.(group);
    return pres;
  }
  function poseObject(o, pres, dt) {
    const g = pres.group, m = pres.models;
    const flight = o.phase === 'flight', age = Math.max(0, o.age - (o.landedAt || 0));
    if (o.mesh) o.mesh.visible = false;
    if (o.kind === 'screen') {
      // Unfurl over the existing startup; fade upright during the existing close.
      // Guide capture frames330-365 (30000/1001 recording fps) retain the
      // silhouette as it disappears. This does not calibrate gameplay timing.
      const H = o.height || 9, dur = o.dur || 680 / 60;
      const rise = flight ? 0 : clamp01(age / 1), fold = clamp01((age - (dur - 1)) / 1);
      const k = 1 - Math.pow(1 - rise, 3), fade = 1 - fold * fold, wob = 1 + 0.04 * Math.sin(o.age * 9) * (1 - rise);
      g.position.copy(o.pos);
      g.rotation.set(0, Math.atan2(o.normal.x, o.normal.z), 0);
      pres.sheet.scale.set(0.35 + 0.65 * k * wob, Math.max(0.001, k), 1);
      pres.sheet.position.y = H / 2 * Math.max(0.001, k);
      pres.sheet.visible = !flight && k > 0.002 && fade > 0;
      const mat = pres.sheet.userData.s3ScreenSheet;
      mat.mat.opacity = (0.8 + 0.06 * Math.sin(o.age * 7)) * fade;
      // The separate white silhouette rim must disappear with the marbling.
      for (const child of pres.sheet.children || []) if (child.material && child.material !== mat.mat)
        child.material.opacity = 0.18 * fade;
      if (mat.mat.uniforms?.uTime) mat.mat.uniforms.uTime.value = o.age;
      mat.tex.offset.x += dt * 0.02; mat.tex.offset.y += dt * 0.01;
      if (m.jar) { m.jar.root.rotation.y = o.age * 2.4; m.jar.root.position.y = 0.05 + 0.1 * Math.abs(Math.sin(o.age * 6)) * (1 - rise); poseSubModel(m.jar, { dt }); }
      return;
    }
    g.position.copy(o.pos);
    if (o.kind === 'decoy') { g.rotation.set(0, (o.index || 0) * 0.8, 0); if (o.phase === 'flight') g.position.y -= 0.6; poseSubModel(m.main, { dt }); return; }
    if (o.kind === 'marker' || o.kind === 'strike') {
      const strike = o.kind === 'strike';
      if (strike) g.position.copy(o.target || o.pos);
      m.main.root.rotation.y += dt * (strike ? 0 : 9);
      m.tornado.root.visible = strike;
      if (strike) {
        const r = Math.max(0.3, (o.currentRadius || 0.5) * 0.42);
        m.tornado.root.scale.set(r, 7, r);
        m.tornado.root.rotation.y += dt * 5;
      }
      return;
    }
    if (o.kind === 'wave') {
      g.rotation.set(0, 0, 0);
      const color = colorOf(o.owner, o.team);
      for (const [i, w] of (o.waves || []).entries()) {
        if (!pres.rings[i]) { const r = buildSubModel(THREE, 'spWaveRing', inkMat(color)); pres.rings[i] = r; g.add(r.root); }
        const waveAge = Math.max(0, age - w.started), r = w.radius * clamp01(waveAge / (o.maxWaveFrame || 3)), ring = pres.rings[i];
        ring.root.visible = !flight && r > 0.05 && waveAge <= (o.maxWaveFrame || 3) + 0.25;
        ring.root.scale.set(Math.max(0.05, r), 1, Math.max(0.05, r));
      }
    }
  }
  function syncPlacedModels(system, live, dt, shown = (system[OBJECTS] ||= new Map())) {
    for (const o of live) {
      if (!o || o.dead) continue;
      let pres = shown.get(o);
      if (!pres) { pres = objectModel(o); if (!pres) continue; shown.set(o, pres); }
      poseObject(o, pres, dt);
    }
    let liveness=worldLiveness.get(system);
    if(!liveness){liveness={set:new Set(),busy:false};worldLiveness.set(system,liveness);}
    const nested=liveness.busy,liveObjects=nested?new Set():liveness.set;
    if(!nested)liveness.busy=true;
    try {
      for(const o of live)liveObjects.add(o);
      // Disposal dispatches Object3D events. After the first disposal, preserve
      // includes()'s live-list semantics if a listener mutates or re-enters it.
      let disposed=false;
      for(const [o,pres] of shown)if(o.dead||(disposed?!live.includes(o):!liveObjects.has(o))){disposeModel(pres.group);shown.delete(o);disposed=true;}
    } finally {liveObjects.clear();if(!nested)liveness.busy=false;}
  }
  Projectiles.prototype.presentWorkerPlacedSpecialModels = function (list,dt,shown) { syncPlacedModels(this,list,dt,shown); };
  function syncWorld(system, dt) {
    syncTailSpeakers(system);
    syncPlacedModels(system,system._s3AllSpecialObjects || [],dt);
  }
  function syncSpecialProjectileModels(system,dt,workerOwner) {
    // Projectiles (pooled records: key on identity + activation seed).
    const list = system.list ?? [];
    let rounds = system[ROUNDS];
    if (!rounds && !list.some(p=>Object.hasOwn(SPECIAL_PROJECTILE_MODELS,p?.wid))) return;
    if (!rounds) system[ROUNDS] = rounds = new Map();
    let seen=roundSeen.get(system);if(!seen){seen=new Set();roundSeen.set(system,seen);}seen.clear();
    for (const p of list) {
      const spec = SPECIAL_PROJECTILE_MODELS[p?.wid];
      if (!spec?.model || !p.pos) continue;
      let r = rounds.get(p);
      const changed=!r||r.identityWid!==p.wid||r.identitySeed!==p.seed||r.identitySpecialSeed!==p.s3AllSpecialSeed;
      const tag=changed?`${p.wid}:${p.s3AllSpecialSeed ?? p.seed}`:r.tag;
      if (r && (r.tag !== tag || r.workerOwner !== workerOwner)) { disposeModel(r.group); rounds.delete(p); r = null; }
      if (!r) {
        const m = buildSpecialProjectileModel(THREE,p.wid,colorOf(p.owner,p.team));
        if (!m) continue;
        r = { group: new THREE.Group(), model: m, tag, spin: 0 };
        r.group.userData.s3SpecialRound = p.wid;
        r.group.add(m.root); G.scene?.add?.(r.group); rounds.set(p, r);
      }
      r.identityWid=p.wid;r.identitySeed=p.seed;r.identitySpecialSeed=p.s3AllSpecialSeed;
      seen.add(p);
      r.workerOwner = workerOwner;
      if (workerOwner) {
        r.group.visible = !p._viewHidden && !(p.delay > 0);
        if (!r.group.visible) continue;
      } else {
        r.group.visible = true;
        if (spec.hideBlob) { p.vis = 1e-4; p.sats = 0; }
      }
      r.group.position.copy(p.pos);
      if (spec.along && p.vel?.lengthSq?.() > 1e-6) { v.copy(p.vel).normalize(); r.group.quaternion.setFromUnitVectors(fwd, v); }
      if (spec.tumble) {
        r.spin = workerOwner ? Math.max(0,p.age || 0) * 9 : r.spin + dt * 9;
        r.model.root.rotation.x = r.spin;
      }
      if (spec.spin && r.model.groups.ribbons) {
        const rotation = r.model.groups.ribbons.rotation;
        rotation.y = workerOwner ? Math.max(0,p.age || 0) * 6 : rotation.y + dt * 6;
      }
    }
    for (const [p, r] of rounds) if (!seen.has(p)) { disposeModel(r.group); rounds.delete(p); }
    seen.clear();
  }
  Projectiles.prototype.syncWorkerSpecialRounds = function (owner) {
    if (owner) syncSpecialProjectileModels(this,0,owner);
  };
  Projectiles.prototype.retireWorkerSpecialRounds = function (owner) {
    const rounds = this[ROUNDS];
    if (!owner || !rounds) return;
    for (const [p,r] of rounds) if (r.workerOwner===owner) { disposeModel(r.group); rounds.delete(p); }
  };
  const update = Projectiles.prototype.update;
  Projectiles.prototype.update = function (dt, ...args) {
    const out = update.call(this, dt, ...args);
    if (dt > 0) { syncWorld(this,dt); syncSpecialProjectileModels(this,dt,false); }
    return out;
  };
  const clear = Projectiles.prototype.clear;
  if (clear) Projectiles.prototype.clear = function (...args) {
    for (const slots of tailSpeakers.values()) for (const r of slots.values()) disposeModel(r.holder);
    tailSpeakers.clear();
    speakerMarks = new WeakMap(); speakerCandidates.clear(); speakerClockCeiling = -Infinity;
    krakenJumps.clear();
    for (const map of [this[OBJECTS], this[ROUNDS]]) if (map) { for (const r of map.values()) disposeModel(r.group); map.clear(); }
    return clear.apply(this, args);
  };

  // ---- devices on the kid ----------------------------------------------------
  if (!Character?.prototype?.update) return api;
  const states = new WeakMap(), coatKeepers = new WeakMap(), retiredCharacters = new WeakSet();
  function releaseWeapon(s) {
    if (!s.weapon) return;
    s.weapon.pivot.visible = s.weaponVisible;
    if (s.weapon.left) s.weapon.left.pivot.visible = s.leftVisible;
    s.weapon = null;
  }
  function retire(ch) {
    const s = states.get(ch);
    if (!s) return;
    if (s.wailBatch) retireWailSpeakerBatch(s.wailBatch, disposeModel);
    for (const d of s.devices) disposeModel(d.holder);
    // Keep the character-owned coat material linked across activations. Its
    // hidden meshes stay detached while idle, avoiding scene traversal work.
    if (s.coatGroup) { s.coatGroup.visible = false; s.coatGroup.removeFromParent(); }
    disposeModel(s.line); disposeModel(s.ball?.root?.parent);
    releaseWeapon(s);
    if (s.id === 'krakenRoyale') krakenJumps.forget(ch.actor, s.activation);
    states.delete(ch);
  }
  function hostOf(ch, host) {
    if (host === 'root') return ch.root;
    if (host === 'chest') return ch.bones?.chest || ch.kid;
    if (host === 'model') return ch.model || ch.kid?.parent;
    return ch.kid;
  }
  function begin(ch, id) {
    retire(ch);
    const s = { id, devices: [], weapon: null, swing: -1, swingAt: -1, startedAt: G.time || 0, launched: -1, launchAt: -99, shotAt: -99, shots: -1 };
    const color = ch.color || colorOf(ch.actor);
    for (const spec of SPECIAL_DEVICES[id] || []) {
      if (spec.inkCoat) { s.coat = true; continue; }
      if (spec.speakers) {
        for (const [x, y, z] of SPEAKER_RING) {
          const m = buildSubModel(THREE, spec.model, inkMat(color)), holder = new THREE.Group();
          holder.add(m.root); holder.position.set(x, y, z); G.scene?.add?.(holder);
          s.devices.push({ spec, holder, model: m, base: [x, y, z], speakerIndex: s.devices.length });
        }
        s.wailBatch = createWailSpeakerBatch(THREE, G.scene, s.devices);
        continue;
      }
      const m = buildSubModel(THREE, spec.model, inkMat(color));
      if (!m) continue;
      const holder = new THREE.Group();
      holder.add(m.root); holder.position.set(...spec.pos); holder.rotation.set(...spec.rot); holder.scale.setScalar(spec.scale);
      if (spec.grip) m.root.position.set(...spec.grip);
      if (spec.lidClosed && m.groups.lid) m.groups.lid.rotation.x = INKSTRIKE_LID_OPEN;
      if (spec.tilt && m.groups.globe) m.groups.globe.rotation.x = spec.tilt;
      hostOf(ch, spec.host)?.add(holder);
      const d = { spec, holder, model: m };
      if (spec.crab) d.crabRig = { origin: new THREE.Vector3(), direction: new THREE.Vector3(), axis: new THREE.Vector3(), parentQ: new THREE.Quaternion(), aimQ: new THREE.Quaternion(), euler: new THREE.Euler() };
      if (spec.aim) d.aimRig = { direction: new THREE.Vector3(), forward: new THREE.Vector3(0, 0, 1), parentQ: new THREE.Quaternion() };
      if (spec.hands) {
        // Character._solveLimb targets the wrist, while the model sockets mark
        // the hole enclosed by the fingers (character-geo.js HAND.hole).
        d.handRig = { kidQ: new THREE.Quaternion(), modelQ: new THREE.Quaternion(), shift: new THREE.Vector3(), delta: new THREE.Vector3(), shoulderQ: new THREE.Quaternion(), sides: [] };
        for (const side of ['R', 'L']) if (spec.hands[side]) d.handRig.sides.push({
          side, wrist: new THREE.Vector3(), shoulder: new THREE.Vector3(), q: new THREE.Quaternion(),
          localQ: new THREE.Quaternion().setFromEuler(new THREE.Euler(...(spec.handRot?.[side] || [0, 0, 0]))),
          hole: new THREE.Vector3(side === 'R' ? 0.0255 : -0.0255, -0.0525, 0),
        });
      }
      s.devices.push(d);
    }
    states.set(ch, s);
    return s;
  }
  function coatFor(ch) {
    let s = coatKeepers.get(ch);
    const tiers = ch.lodSets;
    if (s && s.coatPairs.every(([source, twin]) => source.geometry === twin.geometry && source.skeleton === twin.skeleton)
        && (!tiers || tiers.every((tier, i) => tier === s.tiers[i]))) return s;
    if (s) disposeModel(s.coatGroup);
    s = { tiers: tiers?.slice() || [] };
    // Zipcaster's real skinned twins borrow the native geometry and skeleton.
    // A generic plane would compile a different program without skinning.
    s.coatGroup = new THREE.Group(); s.coatGroup.name = 'zipcaster-ink-coat';
    s.coatGroup.visible = false;
    s.coatMat = new THREE.MeshStandardMaterial({ color: ch.color || colorOf(ch.actor), roughness: 0.08, metalness: 0.1,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
    s.coatPairs = [];
    ch.kid.traverse(o => {
      if (!o.isSkinnedMesh || !/^kid:/.test(o.name || '') || /eye|iris|pupil|tooth|mouth|brow/i.test(o.name)) return;
      const twin = new THREE.SkinnedMesh(o.geometry, s.coatMat);
      twin.userData.s3BorrowedGeometry = true;
      twin.bind(o.skeleton, o.bindMatrix); twin.frustumCulled = false; twin.renderOrder = (o.renderOrder || 0) + 1;
      s.coatGroup.add(twin); s.coatPairs.push([o, twin]);
    });
    coatKeepers.set(ch, s);
    return s;
  }
  function inkCoat(ch, s, on) {
    if (on) {
      const coat = coatFor(ch);
      s.coatGroup = coat.coatGroup; s.coatMat = coat.coatMat; s.coatPairs = coat.coatPairs;
      s.coatMat.color.set(ch.color || colorOf(ch.actor));
      if (s.coatGroup.parent !== ch.kid) ch.kid.add(s.coatGroup);
    }
    if (s.coatGroup) {
      s.coatGroup.visible = on;
      // The coat only reads its own group and the paired body meshes. The
      // renderer still updates skeletons and unrelated descendants normally.
      // Retain the original whole-kid path if a model rebuild/reparent makes
      // the captured pair hierarchy no longer owned by this kid.
      let selective = s.coatGroup.parent === ch.kid;
      if (selective) for (const [o] of s.coatPairs) {
        let parent = o.parent;
        while (parent && parent !== ch.kid) parent = parent.parent;
        if (!parent) { selective = false; break; }
      }
      ch.kid.updateWorldMatrix(true, !selective);
      if (selective) s.coatGroup.updateWorldMatrix(false, false);
      inv.copy(s.coatGroup.matrixWorld).invert();
      for (const [o, twin] of s.coatPairs) {
        if (selective) o.updateWorldMatrix(o.parent !== ch.kid, false);
        twin.visible = on && o.visible;
        keep.multiplyMatrices(inv, o.matrixWorld); keep.decompose(twin.position, twin.quaternion, twin.scale);
      }
    }
  }
  function zipLine(ch, s, state, on) {
    if (!s.line && on) {
      s.line = createZipTether(THREE,ch.color || colorOf(ch.actor));
      G.scene?.add?.(s.line);
    }
    if (!s.line) return;
    s.line.visible = on;
    if (!on) return;
    const hand = ch.bones?.handR, from = v; (hand ? hand.getWorldPosition(from) : from.copy(ch.actor.pos).setY(ch.actor.pos.y + 1));
    const to = (s.zipLineTarget ||= new THREE.Vector3()).copy(state.zipTarget);
    if (state.phase === 'hookFlight') to.lerpVectors(from, to, clamp01((state.hookFlightT || 0) / Math.max(1e-6, state.hookFlightDuration || 0)));
    const d = to.sub(from), len = d.length();
    s.line.position.copy(from); s.line.scale.set(1, Math.max(0.01, len), 1);
    if (len > 1e-6) s.line.quaternion.setFromUnitVectors(up, d.divideScalar(len));
  }
  function pose(ch, s, dt) {
    const lease=s.poseOptionLease||=( {depth:0,frames:[]} ),depth=lease.depth++;
    const poseOptions=lease.frames[depth]||{dt:0,speed:0};if(depth<8)lease.frames[depth]=poseOptions;
    poseOptions.dt=dt;poseOptions.speed=0;
    try {
    const a = ch.actor, state = a._s3AllSpecialState?.id === s.id ? a._s3AllSpecialState :
      s.id === 'zipcaster' ? a.specialActive?.workerZip : null, t = G.time || 0;
    let hideWeapon = false, hideKid = false;
    let speedReady = false;
    let speakerDeployAge = NaN, speakerDeploy = 0, speakerYaw, speakerSin = 0, speakerCos = 1, speakerGlow;
    for (const d of s.devices) {
      const spec = d.spec;
      // Fitting is a per-frame correction, not a new attachment rest point.
      if (!spec.speakers) d.holder.position.set(...spec.pos);
      if (spec.hideWeapon && (s.id !== 'killerWail' || (state?.t ?? t - s.startedAt) < 40 / 60 - 1e-8)) hideWeapon = true;
      if (spec.hideKid) hideKid = true;
      if (!speedReady && subModelUsesSpeed(d.model.id)) { poseOptions.speed = Math.hypot(a.vel?.x || 0, a.vel?.z || 0); speedReady = true; }
      poseSubModel(d.model, poseOptions);
      if (spec.charge) {
        const c = clamp01(state?.charge || 0);
        d.holder.scale.setScalar(spec.scale * (0.55 + 0.75 * c));
        if (d.model.groups.ribbons) d.model.groups.ribbons.rotation.y += dt * (4 + 6 * c);
      }
      if (spec.swing) d.holder.rotation.x = spec.rot[0] + stampArc(a, s, state, t, dt);
      if (spec.speakers) {
        // Deploy: the six speakers fly out of the kid's back and pop to size, then bob;
        // each laser tick kicks the cone back (S3 footage, Killer Wail 5.1 activation).
        const M = SPECIAL_DEVICE_MOTION.speakers, age = t - s.startedAt, i = d.speakerIndex;
        const deployAge = age / M.deploy;
        if (deployAge !== speakerDeployAge) { speakerDeployAge = deployAge; speakerDeploy = easeOutBack(deployAge); }
        const k = speakerDeploy;
        const laserAge = t - (a._s3SpecialMarks?.laser ?? -99), firing = a.specialActive?.phase === 'laser' || laserAge < 0.2;
        const recoil = kick(laserAge - (i % 3) * 0.012, 22) * M.recoil;
        const pairIndex = Math.floor(i / 2), indexedPair = state?.beamPairs?.[pairIndex];
        const pair = indexedPair?.index === pairIndex ? indexedPair : state?.beamPairs?.find(p => p.index === pairIndex);
        const beam = speakerMarks.get(a), mark = !state || beam?.activation === state.serial ? beam?.entries[i] : null;
        const origin = pair?.origins?.[i % 2] || mark?.origin;
        if (origin) {
          d.holder.position.copy(origin);
          const end = mark?.target;
          v.copy(end || origin).sub(origin);
          if (v.lengthSq() < 1e-8) v.copy(pair?.direction || a.aimDir);
          d.holder.quaternion.setFromUnitVectors(fwd, v.normalize());
          d.holder.visible = pair ? (state.t <= pair.until + 1e-8) : t - mark.at <= 5 / 60 + .1;
        } else {
          v.set(d.base[0] * k, 1.1 + (d.base[1] - 1.1) * k + Math.sin(t * 3 + d.base[0] * 2) * .05 * k, d.base[2] - .25 * (1 - k) - recoil);
          // Equal inputs within this pose share the two trig results. Restore
          // all quaternion components at use, even after a nested model call.
          const yaw = a.aimYaw ?? a.yaw ?? 0;
          if (!Object.is(yaw, speakerYaw)) { speakerYaw = yaw; speakerSin = Math.sin(yaw / 2); speakerCos = Math.cos(yaw / 2); }
          v.applyQuaternion(q.set(up.x * speakerSin, up.y * speakerSin, up.z * speakerSin, speakerCos));
          d.holder.position.copy(a.pos).add(v);
          d.holder.rotation.set(-(a.aimPitch || 0) + recoil * 2, (a.yaw || 0) + (1 - clamp01(k)) * (d.base[0] > 0 ? 1.2 : -1.2), 0);
          d.holder.visible = true;
        }
        d.holder.scale.setScalar(spec.scale * (0.15 + 0.85 * clamp01(k)) * (1 + recoil * 1.2));
        const m = d.model.materials?.get('ink'); if (m?.emissiveIntensity != null) m.emissiveIntensity = firing ? (speakerGlow ??= 0.5 + 0.4 * Math.sin(t * 30)) : 0.08 + 0.5 * kick(age, 4);
      }
      if (s.id === 'krakenRoyale') d.krakenJumpMark = krakenJumps.get(a);
      animateDevice(a, s, d, spec, state, t, dt);
      if (spec.crab) {
        const ball = a.specialActive?.pose === 'ball' || state?.ballMode;
        d.holder.visible = !ball;
        if (ball) {
          hideKid = true;
          if (!s.ball) { s.ball = buildSubModel(THREE, 'spCrabBall', inkMat(ch.color || colorOf(a))); const g = new THREE.Group(); g.add(s.ball.root); G.scene?.add?.(g); }
          const g = s.ball.root.parent; g.visible = true; g.position.copy(a.pos); g.position.y += 0.78;
          s.ballRoll = (s.ballRoll || 0) + dt * Math.hypot(a.vel?.x || 0, a.vel?.z || 0) / 0.75;
          g.rotation.set(s.ballRoll, a.yaw || 0, 0, 'YXZ');
          if (state?.ballMesh) state.ballMesh.visible = false;
        } else if (s.ball) s.ball.root.parent.visible = false;
      }
    }
    if (s.wailBatch) updateWailSpeakerBatch(s.wailBatch);
    // Body/rider posture belongs to special-motion. Fit only a hand-carried
    // device to arm reach; moving a vehicle here would move its ground rig.
    // The wrist orientation makes the fingers surround the model socket.
    if (ch.limbs && ch._solveLimb && ch.kid?.visible !== false) for (const d of s.devices) {
      const hands = d.spec.hands, rig = d.handRig;
      if (!hands || !rig || !d.holder.visible) continue;
      d.holder.updateWorldMatrix(true, true);
      ch.kid.getWorldQuaternion(rig.kidQ).invert();
      d.model.root.getWorldQuaternion(rig.modelQ);
      for (const hand of rig.sides) {
        const limb = hand.side === 'L' ? ch.limbs.armL : ch.limbs.armR;
        hand.q.copy(rig.kidQ).multiply(rig.modelQ).multiply(hand.localQ);
        hand.wrist.set(...hands[hand.side]); d.model.root.localToWorld(hand.wrist); ch.kid.worldToLocal(hand.wrist);
        hand.wrist.sub(grip.copy(hand.hole).applyQuaternion(hand.q));
        if (ch._kidXform) {
          ch._kidXform(limb.up.parent, hand.shoulder, rig.shoulderQ);
          hand.shoulder.add(grip.copy(limb.up.position).applyQuaternion(rig.shoulderQ));
        }
      }
      rig.shift.set(0, 0, 0);
      if (d.spec.fitHands !== false && d.holder.parent === ch.kid && ch._kidXform) {
        for (let i = 0; i < 20; i++) {
          let changed = false;
          for (const hand of rig.sides) {
            const limb = hand.side === 'L' ? ch.limbs.armL : ch.limbs.armR;
            rig.delta.copy(hand.wrist).add(rig.shift).sub(hand.shoulder);
            const dist = rig.delta.length(), reach = (limb.a + limb.b) * 0.999;
            if (dist > reach) { rig.shift.addScaledVector(rig.delta, -(dist - reach) / dist); changed = true; }
          }
          if (!changed) break;
        }
        d.holder.position.add(rig.shift);
      }
      for (const hand of rig.sides) {
        const side = hand.side;
        hand.wrist.add(rig.shift);
        pole.set(side === 'L' ? 0.8 : -0.8, -0.5, -0.22);
        ch._solveLimb(side === 'L' ? ch.limbs.armL : ch.limbs.armR, hand.wrist, pole, hand.q, 1, side === 'L' ? 0 : 1);
      }
    }
    if (s.coat) { inkCoat(ch, s, true); zipLine(ch, s, state || {}, (state?.phase === 'zip' || state?.phase === 'hookFlight') && !!state.zipTarget); }
    if (s.weapon && (!hideWeapon || s.weapon !== ch.weapon)) releaseWeapon(s);
    if (hideWeapon && ch.weapon?.pivot) {
      if (!s.weapon) { s.weapon = ch.weapon; s.weaponVisible = ch.weapon.pivot.visible; s.leftVisible = ch.weapon.left?.pivot.visible; }
      ch.weapon.pivot.visible = false; if (ch.weapon.left) ch.weapon.left.pivot.visible = false;
    }
    if (hideKid) { if (ch.kid) ch.kid.visible = false; if (ch.squidRoot) ch.squidRoot.visible = false; }
    } finally { lease.depth=depth; }
  }
  const cp = Character.prototype, chUpdate = cp.update, dispose = cp.dispose, setVisible = cp.setVisible;
  const warmAll = cp.warmAll;
  if (typeof warmAll === 'function') {
    cp.warmAll = async function (renderer = G.renderer, camera = G.camera, target = G.scene, ...rest) {
      if (retiredCharacters.has(this) || this._sourceMotionDisposed) return false;
      // The first warm runs before any update has linked character.actor.
      const owner = G.match?.attract ? null : G.actors?.find(a => a.character === this);
      prepareKitModels(THREE, owner);
      if (!renderer?.compileAsync || !camera || !target) return warmAll.call(this, renderer, camera, target, ...rest);
      if (this._sourceMotionLoader) await this._sourceMotionLoader;
      if (owner) await prepareMatchCaches(THREE, owner, G);
      if (retiredCharacters.has(this) || this._sourceMotionDisposed) return false;
      for (let tier = 0; tier < 3; tier++) this._tierSet?.(tier);
      const coat = coatFor(this);
      if (coat.coatGroup.parent !== this.kid) this.kid.add(coat.coatGroup);
      try {
        const done = warmAll.call(this, renderer, camera, target, ...rest);
        let film;
        try { film = target === G.scene ? G.fx?.warmSwimSurface?.(renderer, camera, target) : null; }
        catch (error) { film = Promise.reject(error); }
        // A failed film compile must not detach the coat while the native
        // character compile is still waiting for its source motion loader.
        const results = await Promise.allSettled([done, film]);
        for (const result of results) if (result.status === 'rejected') throw result.reason;
        return results[0].value;
      } finally {
        if (states.get(this)?.coatGroup !== coat.coatGroup) coat.coatGroup.removeFromParent();
      }
    };
    Object.defineProperty(cp.warmAll, Symbol.for('inkwave.characterWarmParent'), { value: warmAll });
  }
  // Native dead actors stop calling Character.update. In particular, speakers
  // now live in world space: hiding the body must release its held/unfired
  // models immediately, leaving only the attack-owned fired tails.
  if (setVisible) cp.setVisible = function (visible, ...args) {
    if (!visible) retire(this);
    return setVisible.call(this, visible, ...args);
  };
  cp.update = function (dt, ...args) {
    const out = chUpdate.call(this, dt, ...args), a = this.actor;
    const token = a?.alive && this.root?.visible !== false && !a.superJumpState ? specialPresentationToken(a) : null;
    const id = token?.id;
    let s = states.get(this);
    if (!id || !SPECIAL_DEVICES[id]) { if (s) retire(this); return out; }
    // A new Kraken activation must not inherit a previous landing, emergence
    // clock or half-turn when no untransformed frame was drawn between lives.
    if (!s || s.id !== id || (id === 'krakenRoyale' && s.activation !== token)) {
      s = begin(this, id); s.activation = token;
    }
    pose(this, s, Number.isFinite(dt) ? Math.max(0, dt) : 0);
    return out;
  };
  if (dispose) cp.dispose = function (...args) {
    retiredCharacters.add(this); retire(this);
    const coat = coatKeepers.get(this);
    if (coat) { disposeModel(coat.coatGroup); coatKeepers.delete(this); }
    return dispose.apply(this, args);
  };
  // Read-only view of the live device holders, for presentation layers that anchor effects to them.
  if (!cp.s3SpecialDevices) cp.s3SpecialDevices = function () { return states.get(this)?.devices || null; };
  return api;
}
export default installSpecialModels;
