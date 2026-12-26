import { queueChargerPaintDrop } from './charger-paint-drop.mjs';
import { catalogChargeStage } from './catalog-charge-stages.mjs';
import { installCatalogBlasterGuide } from './catalog-blaster-guide.mjs';

import { traceRollingFloor, isContinuousRollingGround } from './rolling-floor.mjs';
import { toxicMistScale } from './toxic-mist.mjs';
import { brushRollIgnoresEnemyInk } from './brush-roll-ink.mjs';
import { paintCatalogBlasterBurst } from './catalog-blaster-paint.mjs';
import { brellaPelletSpeed, canopyEntry, withProjectileHitGeometry, validProjectileHitGeometry } from './brella-physics.mjs';
import { familyDescription } from './content-language.mjs';
import { usesBucketSlosherSheet } from './projectile-visuals.mjs';
import { constrainMuzzle } from './camera-aim-controls.mjs';
import { showDetachedCanopy, retireDetachedCanopy } from './brella-canopy-visual.mjs';
import { catalogSplashDropSpec, catalogPaintEllipse, catalogFractionalSplashCount, catalogSplashFirst, catalogSplashNearestSlot, catalogSplashRadius } from './catalog-splash-paint.mjs';
import { paintSlosherNearest } from './slosher-nearest-paint.mjs';
import { catalogShooterFloorDepth } from './shooter-impact-paint.mjs';
import { slosherIntermediateSpec } from './slosher-intermediate-paint.mjs';
import { catalogFieldUnitCanDamage, catalogFlickSourceDamage } from './catalog-flick-damage.mjs';
import { catalogDepletionPayment, catalogDepletedUnitCount,
  catalogDepletedUnitSpeed, catalogDepletedDescriptor } from './catalog-depletion.mjs';
import { SPATTER_FOOTPRINT, SPATTER_VOLLEY_FOOTPRINT } from './ink-spatter-masks.mjs';
import { SOURCE_SHOT_PAINT_KIND, SOURCE_SPLASH_PAINT_KIND } from './source-shot-footprint.mjs';
import { mainInkFootprint, mainInkBurstFootprint } from './main-ink-footprints.mjs';
import { installRollerContactPaint, rollerContactDepth, rollerPaintHalfWidth } from './roller-contact-paint.mjs';
import { spawnSplashDrop, paintDistanceFlight, advanceSplashDrops, ownDistanceFlightState, SPLASH_DROP_AIR_RESIST } from './blaster-flight-paint.mjs';
import { rollerVerticalPaintSpec } from './roller-vertical-paint.mjs';
import { resolveWeaponGearCurve, weaponWeight } from './weapon-weight.mjs';
import { validateCanonicalKits } from './canonical-kits.mjs';
import { CANONICAL_KITS } from './canonical-kits-data.mjs';
import { acquireCatalogPiercingRows,catalogPiercingRow,releaseCatalogPiercingRows } from './catalog-piercing-rows.mjs';

import { catalogueAttackRow, withObjectDamageCause } from './sub-resistance.mjs';
import { withRollerMatchContact, withSplatanaMatchAttack } from './match-insights.mjs';
import { catalogChargerPaintParameters } from './catalog-charger-paint.mjs';
import { withBlasterSplashHit } from './audio/blaster-hit.mjs';
import { MAIN_WEAPON_CATALOG } from './main-weapon-catalog-data.mjs';
import { sampleSplatlingSpeed } from './splatling.mjs';
import { capsuleEntry, sweptWorldHit } from './weapons-collision.mjs';
import { coherentMotionStart } from './actor-motion.mjs';
import { hurtboxRadius, hurtboxHeight } from './player-hurtbox.mjs';
import { ShooterAccuracy } from './shooter-accuracy.mjs';
import { withShotBias, accuracyEnvelope, recoveringJumpBias } from './weapon-accuracy.mjs';
import { spreadWeaponRound } from './weapon-edgecases.mjs';
import { advanceShooterNearestSlot } from './shooter-nearest-paint.mjs';
import { rollerSpeedSwerveDegrees, globGrazePaint, startCatalogWallDrop, rollerSpawnBase, addRollerSpawnOffset } from './weapons-fidelity.mjs';
import { CATALOG_WALL_DROP } from './catalog-wall-drop-data.mjs';
import { selectRollerFlickVertical, installActorFreefallHooks } from './roller-freefall.mjs';
import { dashTurnBreakActive } from './movement-physics.mjs';
import { reverseShotRelease } from './shooter-movement.mjs';
import { catalogVisualSpec, updateCatalogVisual, catalogReboundSeparation, catalogBubbleCanBounce, catalogBubbleRadiusScale, catalogBubbleSurfaceNormalY, catalogBubbleLimitGroundNormalSpeed } from './projectile-presentation.mjs';
import { resetBloblobberYawSweep, sampleBloblobberWindupYaw, bloblobberSweepOffset } from './bloblobber-launch-sweep.mjs';
import { catalogRollerSourcePitch, catalogUnitYawBase, catalogSlosherYawScatter,
  catalogSlosherHasSweptAim, catalogBrushNearestDue } from './catalog-source-launch.mjs';
import { installS3ProjectileShapes } from './s3-projectile-shapes.mjs';
import { installSplatanaWavePresentation } from './splatana-wave-presentation.mjs';
import { installCatalogPoseBirth } from './catalog-pose-birth.mjs';
import { addedFamilySplash, brellaSplashPlan, collectBrellaSplashes } from './added-family-paint.mjs';
import { paintDualiesSlide } from './dualies-slide-paint.mjs';
import { CATALOG_DUALIES_DEFAULT_MOVE_DIST, catalogDualiesTurret, writeCatalogDualiesVelocity } from './catalog-dualies-motion.mjs';
import { saberSlashShape, saberSlashContactBasis, saberSlashWallContactBasis, placeSaberSlash } from './saber-melee.mjs';
import { recordSaberStick, saberStepRequested, createSaberStep, saberStepSpeed } from './saber-step.mjs';
import { encodeSaberSwingVisual, decodeSaberSwingVisual } from './saber-presentation.mjs';
import {installNativeMainMeleeDeviceContact,publishNativeMainMeleeFrame} from '../../network-replication/main-melee-device-contact.mjs';

// This interpreter owns added MAIN weapons only. Existing seven implementations
// retain their mature owners. Canonical kit identities use the pinned table.
// Models remain separate work. Extracted numbers do not certify Nintendo engine equivalence.
const EPS = 1e-9, HZ = 60, DT = 1 / HZ, RAD = Math.PI / 180;
const UNMODIFIED_MOVE_FAMILIES=Object.freeze(['roller','brush','splatana']);
const UNMODIFIED_MOVE_FAMILY_SET=new Set(UNMODIFIED_MOVE_FAMILIES);
const SABER_RESERVED_PRESS=Object.freeze({fire:true,firePressed:true,sub:false,subReleased:false});
const SABER_RESERVED_RELEASE=Object.freeze({fire:false,firePressed:false,sub:false,subReleased:false});
const SWING_MODES=Object.freeze(['horizontal','vertical','brush']);
const NEAREST_SPLASH_FAMILIES=Object.freeze(['shooter','splatling','dualies']);
// Owner request 2026-11-07 (visual only): the round splash drops a Splatana's
// horizontal swing throws are drawn at 20% size. The slash wave, paint radius,
// fall and drop count are unchanged.
const SABER_HORIZONTAL_DROP_SCALE=.2;
const SABER_DEVICE_RADIUS_IDS=Object.freeze(['sprinkler','beakon']);
const EMPTY_LOBE_OFFSETS=Object.freeze([]),EMPTY_LOBE_OFFSET=Object.freeze({});
const SOURCE_FOOTPRINT_RECORDS=new WeakSet(MAIN_WEAPON_CATALOG.records);
// Only callbacks created here synchronously copy the borrowed centroid into a drop.
// Replaced diagnostic callbacks retain the collector's fresh-vector contract.
const BRELLA_SYNC_RELEASES=new WeakSet();
function canShareSourceFootprint(record) {
  // Unknown descriptors, getters and proxies keep their per-release reads.
  if(!SOURCE_FOOTPRINT_RECORDS.has(record)||Object.hasOwn(record,'catalogRecord'))return false;
  const family=Object.getOwnPropertyDescriptor(record,'family'),actor=Object.getOwnPropertyDescriptor(record,'sourceActor');
  return !!family&&Object.hasOwn(family,'value')&&(!actor||Object.hasOwn(actor,'value'));
}
const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;
const finite = (v, fallback) => Number.isFinite(v) ? v : fallback;
// Stable INKWAVE body origin, taken from Projectiles._muzzle's existing
// player-centred fallback. It is not an extracted Nintendo muzzle position.
// Tri-Slosher/Dread Wringer's cosmetic low rims otherwise put a horizontal
// camera launch below the aimed line. Keep the same body fallback for both;
// this does not alter sourced speed, lift, range, damage or paint parameters.
const BODY_SLOSHER_ORIGIN=Object.freeze({X:0,Y:1.05,Z:.3});
function playerLocalOrigin(actor,offset,out){
  const yaw=Math.atan2(actor.aimDir.x,actor.aimDir.z),cy=Math.cos(yaw),sy=Math.sin(yaw);
  const x=finite(offset.X,0),z=finite(offset.Z,0);
  return out.set(actor.pos.x+x*cy+z*sy,actor.pos.y+finite(offset.Y,0),actor.pos.z-x*sy+z*cy);
}
function interpolateFields(a,b,q){
  const out={...a,...b};
  for(const key of Object.keys(out))if(Number.isFinite(a?.[key])&&Number.isFinite(b?.[key]))out[key]=lerp(a[key],b[key],q);
  return out;
}
export function insideDamageAt(b,distance) {
  if(distance<=b.DamageMaxDistance)return b.DamageMaxValue/10;
  if(distance<=b.DamageHighDistance)return lerp(b.DamageMaxValue,b.DamageHighValue,clamp((distance-b.DamageMaxDistance)/(b.DamageHighDistance-b.DamageMaxDistance)))/10;
  if(distance<=b.DamageLowDistance)return lerp(b.DamageHighValue,b.DamageLowValue,clamp((distance-b.DamageHighDistance)/(b.DamageLowDistance-b.DamageHighDistance)))/10;
  if(distance<=b.DamageMinDistance)return lerp(b.DamageLowValue,b.DamageMinValue,clamp((distance-b.DamageLowDistance)/(b.DamageMinDistance-b.DamageLowDistance)))/10;
  return 0;
}
const INSTALLED = Symbol.for('inkwave.main-weapon-catalog.v1');
const RECORDS = new Map(MAIN_WEAPON_CATALOG.records.map(r => [r.id, r]));

// Nintendo10.0.0: the post-Splatana-swing sub lock also blocks Clam throws.
// Reuse the existing sourced recovery clock; do not invent a throw delay.
// https://support.nintendo.com/jp/switch/software_support/av5ja/1000.html
export function catalogSplatanaThrowBlocked(actor) {
  const s = actor?.weaponRunner?.catalogState;
  // pending owns the still-cancellable pre-wave swing. Its existing null
  // transition marks wave emission; only the remaining recovery is blocked.
  return actor?.weapon?.catalogRecord?.family === 'splatana' && s?.stop > EPS && !s.pending;
}

// Community 60fps measurements, explicitly v10.0.1, not extracted defaults:
// wikiwiki.jp/splatoon3mix/検証/メインウェポン (Brella table).
const BRELLA_MEASURED = Object.freeze({
  WeaponShelterNormal: { repeat: 29, startup: 10, open: 13, launch: 107, hp: 500, radius: .7 },
  WeaponShelterWide: { repeat: 51, startup: 12, open: 46, launch: 57, hp: 700, radius: 1 },
  WeaponShelterCompact: { repeat: 26, startup: 10, open: 11, launch: Infinity, hp: 200, radius: .7 },
  WeaponShelterFocus: { repeat: 34, startup: 10, open: 11, launch: 27, hp: 150, radius: .7 },
});
// Paint rasterization, omitted simple-bullet defaults and lifetime use the
// established INKWAVE model. These are not relabeled extracted source fields.
export const CATALOG_MODEL_LIMITS = Object.freeze([
  'Sparse defaults: interpreted 60Hz model.',
  'Switch scale/paint parity: unverified.',
  'Brella geometry/damage rates: incomplete.',
  'Wall drips/Slosher spiral: incomplete.',
  'Scope: capability and explicit FOV applied; sparse defaults/transition timing unverified.',
  'Stringer: source-rate local tilt and remote shot snapshots; retail tilt-keep/reset and bone axes unverified.',
  'Model/animation: placeholders.'
]);

function weaponParam(r) {
  const p = r.parameters;
  return p.WeaponParam || p.WeaponSwingParam || p.spl__WeaponShelterShotgunParam ||
    p.spl__WeaponStringerParam?.ChargeParam || p.spl__WeaponSaberParam?.ChargeParam || {};
}
function chargeParam(r) { return weaponParam(r); }
function chargeFrames(r) {
  const p = chargeParam(r);
  return finite(p.ChargeFrameFullCharge, finite(p.ChargeFrame_Second, 60));
}
function inkAt(r, frames) {
  const p = chargeParam(r), q = clamp(frames / chargeFrames(r));
  if (r.family === 'splatling') {
    if(r.sourceActor==='WeaponSpinnerDownpour')return finite(p.InkConsume,.25)*100*q;
    const base=finite(p.RepeatFrame,4),fullRate=finite(r.parameters.WeaponFullChargeParam?.RepeatFrame,base);
    const rounds=Math.floor((shootingFrames(r,frames)+EPS)/(q+EPS>=1?fullRate:base))+1;
    const fullRounds=Math.floor((shootingFrames(r,chargeFrames(r))+EPS)/fullRate)+1;
    return finite(p.InkConsume,.225)*100*Math.min(1,rounds/fullRounds);
  }
  const minF = finite(p.ChargeFrameMinCharge, 8), midF = p.ChargeFrameMidCharge;
  const min = finite(p.InkConsumeMinCharge, .0225), max = finite(p.InkConsumeFullCharge, .18);
  if (midF != null && p.InkConsumeMidCharge != null)
    return 100 * (frames <= midF ? lerp(min, p.InkConsumeMidCharge, clamp((frames-minF)/(midF-minF)))
      : lerp(p.InkConsumeMidCharge, max, clamp((frames-midF)/(chargeFrames(r)-midF))));
  return 100 * lerp(min, max, clamp((frames-minF)/(chargeFrames(r)-minF)));
}
function fundedChargeFrames(r, budget, modifier) {
  const full=chargeFrames(r);
  if(budget+EPS>=inkAt(r,full)*modifier)return full;
  if(budget+EPS<inkAt(r,0)*modifier)return 0;
  let lo=0,hi=full;
  for(let i=0;i<32;i++){const mid=(lo+hi)/2;if(inkAt(r,mid)*modifier<=budget+EPS)lo=mid;else hi=mid;}
  return lo;
}
function stageValue(r, object, stem, frames, fallback = 0) {
  const p = chargeParam(r), minF = finite(p.ChargeFrameMinCharge, 8), fullF = chargeFrames(r);
  const a = finite(object[stem+'Min'], fallback), b = finite(object[stem+'Mid'], a), c = finite(object[stem+'Max'], b);
  const midF = finite(p.ChargeFrameMidCharge, fullF);
  if (object[stem+'Mid'] == null) return lerp(a,c,clamp((frames-minF)/(fullF-minF)));
  return frames <= midF ? lerp(a,b,clamp((frames-minF)/(midF-minF))) : lerp(b,c,clamp((frames-midF)/(fullF-midF)));
}
// Stringer passes three already-normalized numeric values in this exact order.
function stringerArrowDegrees(r, low, middle, high, frames) {
  const p=chargeParam(r),minF=finite(p.ChargeFrameMinCharge,8),fullF=chargeFrames(r);
  const a=finite(low,8),b=finite(middle,a),c=finite(high,b);
  const midF=finite(p.ChargeFrameMidCharge,fullF);
  return frames<=midF?lerp(a,b,clamp((frames-minF)/(midF-minF))):lerp(b,c,clamp((frames-midF)/(fullF-midF)));
}
function shootingFrames(r, frames) {
  const t=chargeParam(r),full=chargeFrames(r),first=finite(t.ChargeFrame_First,48);
  const a=finite(t.MaxShootingFrame_First,80),b=frames+EPS>=full?
    finite(r.parameters.WeaponFullChargeParam?.MaxShootingFrame_Second,finite(t.MaxShootingFrame_Second,160)):finite(t.MaxShootingFrame_Second,160);
  if(r.sourceActor==='WeaponSpinnerDownpour')return b*clamp((frames-8)/(full-8));
  if(r.sourceActor==='WeaponSpinnerSerein'&&frames<=first)return a*clamp((frames-8)/(first-8));
  return frames<=first?a*frames/first:lerp(a,b,(frames-first)/(full-first));
}
function remainingCharge(r,s) {
  const remaining=Math.max(0,(s.streamTime-Math.max(0,s.streamElapsed))*HZ);
  let lo=0,hi=chargeFrames(r);
  for(let i=0;i<32;i++){const mid=(lo+hi)/2;if(shootingFrames(r,mid)<remaining)lo=mid;else hi=mid;}
  return hi;
}
function recordMove(r) {
  return r.parameters.MoveParam || r.parameters.spl__BulletStringerParam?.MoveParam ||
    r.parameters.BulletSaberHorizontalParam?.MoveParam ||
    r.parameters.UnitGroupParam?.Unit?.[0]?.MoveParam || {};
}
function damageMax(r) {
  const p = r.parameters;
  const values = [p.DamageParam?.ValueFullCharge,p.DamageParam?.ValueMax,
    p.spl__BulletShelterShotgunParam?.DamageEffectiveTotalMax,
    p.spl__BulletStringerParam?.DamageParam?.DirectHitDamageMax,
    p.BulletSaberVerticalParam?.DamageParam?.HitDamage,
    p.UnitGroupParam?.Unit?.[0]?.DamageParam?.ValueMax,
    p.SwingUnitGroupParam?.DamageParam?.Inside?.DamageMaxValue,
    p.WideSwingUnitGroupParam?.DamageParam?.Inside?.DamageMaxValue];
  return (values.find(Number.isFinite) ?? 0) / 10;
}
function definition(r, api) {
  const p = r.parameters, t = weaponParam(r), move = recordMove(r), b = BRELLA_MEASURED[r.sourceActor];
  const existing = api.WEAPONS[r.modelKind];
  const charge = ['charger','stringer','splatana','splatling'].includes(r.family);
  const speed = finite(move.SpawnSpeedFullCharge, finite(move.SpawnSpeedMax, finite(move.SpawnSpeed, 1))) * HZ;
  const rate = b?.repeat || finite(t.RepeatFrame, finite(t.SwingFrame, 6));
  const actualRange = finite(move.DistanceFullCharge, finite(p.MainEffectiveRangeUpParam?.BaseDistance, r.matchmakingRange));
  const u = Object.fromEntries((r.ui || []).map(x => [x.Type, clamp(x.Value / 100)]));
  const setting=p.MainWeaponSetting||{};
  const curve=(stem,defaults)=>resolveWeaponGearCurve(setting,stem,defaults);
  const action=p.spl__PlayerGearSkillParam_ActionSpecUp_ReduceJumpSwerveRate;
  const inkTankScale=r.sourceActor==='WeaponShooterFirst'?1.1:1;
  return { id:r.id, name:r.names[api.LANG==='ja'?'ja':'en'], referenceNames:r.names, kind:'catalog', behaviorKind:r.family,
    modelKind:r.modelKind, class:{brush:'Brush',brella:'Brella',stringer:'Stringer',splatana:'Splatana'}[r.family] || existing.class,
    scopedCharge:r.family==='charger' && r.parameters.WeaponScopeParam != null,
    catalogRecord:r, _isAngular:ANGULAR_FAMILIES.has(r.family), _unmodifiedMove:UNMODIFIED_MOVE_FAMILY_SET.has(r.family), weaponWeight:weaponWeight(r.id), sourceMainActor:r.sourceActor, ...CANONICAL_KITS[r.id],
    kitReference:CANONICAL_KITS[r.id].main, kitStatus:'verified-base-kit',
    kitVerifiedSlots:['sub','special'], kitMissingSlots:{},
    blurb:familyDescription(r.family,api.LANG),
    range:Math.max(1, actualRange), rangeMax:Math.max(1,actualRange), rangeMin:finite(move.DistanceMinCharge,1),
    matchmakingRange:r.matchmakingRange, damage:damageMax(r), damageMin:finite(p.DamageParam?.ValueMin,0)/10,
    damageMax:damageMax(r), projSpeed:speed, straightTime:finite(move.GoStraightToBrakeStateFrame,4)/HZ,
    fireInterval:Math.max(1,rate)/HZ, chargeTime:charge?chargeFrames(r)/HZ:0,
    ...(r.family==='stringer'?{firstChargeTime:t.ChargeFrameMidCharge/HZ}:{}),
    ...(r.family==='slosher'?{windup:finite(t.SwingLiftFrame,12)/HZ}:{}),
    moveSpeedFiring:(r.family==='splatana'?finite(p.spl__WeaponSaberParam.SwingParam.WeakSwingMoveVelLimit,.06):finite(t.MoveSpeed, finite(t.SwingMoveSpeed, finite(t.MoveSpeedFullCharge,.072))))*HZ,
    // Saber charge uses DU/frame while simple-family speed fields use source
    // world-units/frame (10 DU/world-unit), hence its separate conversion.
    moveSpeedCharging:finite(t.MoveSpeed_Charge,finite(t.MoveSpeedFullCharge,.04))*(r.family==='splatana'?HZ/10:HZ),
    inkTankScale, inkPerShot:finite(t.InkConsume,.0092)*100/inkTankScale, inkFull:inkAt(r,chargeFrames(r)),
    inkMin:inkAt(r,finite(t.ChargeFrameMinCharge,8)), inkRecoverStop:finite(t.InkRecoverStop,20)/HZ,
    spreadGround:finite(t.Stand_DegSwerve,0), spreadAir:finite(t.Jump_DegSwerve,0),
    runSpeedFiringCurve:curve('Overwrite_MoveVelRt_Shot_',[1,1.125,1.25]), inkSaverMainCurve:curve('Overwrite_ConsumeRt_Main_',[1,.775,.55]),
    actionAirSpreadCurve:action?[finite(action.Low,0),finite(action.Mid,.5),finite(action.High,1)]:undefined,
    impactRadius:finite(p.PaintParam?.WidthHalfNear, .8),
    stats:{range:u.Range??clamp(actualRange/32),damage:u.Power??clamp(damageMax(r)/160),
      rate:u.Blaze??clamp(6/Math.max(1,rate)),mobility:clamp(finite(t.MoveSpeed,.072)/.1),paint:clamp(actualRange/25)},
  };
}

export function registerMainWeaponCatalog(api) {
  const { WEAPONS, WEAPON_ORDER } = api;
  for (const r of MAIN_WEAPON_CATALOG.records) {
    if (r.legacy) {
      Object.assign(WEAPONS[r.id], { referenceNames:r.names, name:r.names[api.LANG==='ja'?'ja':'en'], sourceMainActor:r.sourceActor });
    } else {
      if (WEAPONS[r.id]) throw new Error('Duplicate catalog weapon '+r.id);
      WEAPONS[r.id] = definition(r, api);
      WEAPON_ORDER.push(r.id);
    }
  }
  return MAIN_WEAPON_CATALOG;
}

// The 2024 S3 shot-accuracy study models DegBias as the median angular
// fraction, not as a probability of choosing between two arbitrary cones.
// Reuse the same horizontal / independent Spinner pitch kernel as the seven
// legacy main weapons. Source parameters are read per added main weapon.
const ANGULAR_FAMILIES = new Set(['shooter', 'dualies', 'blaster', 'splatling']);
export function catalogAngularLaunch(projectiles, direction, actor, family, param, accuracy, maximumDegrees, jumpAgeSeconds = actor.weaponRunner?.s3JumpSpreadAge) {
  if (!ANGULAR_FAMILIES.has(family)) {
    // Other source families have no verified common angular law here.
    const chance = accuracy.shot(!!actor.grounded, jumpAgeSeconds ?? (actor.grounded ? null : 0));
    return projectiles._spread(direction, Math.random() < chance ? maximumDegrees : maximumDegrees * .45);
  }
  const spinner = family === 'splatling';
  // Splatlings have no Shooter-style first-shot buildup: each round reads
  // the fixed standing/jumping median and independent vertical median.
  // Sparse unextracted defaults remain neutral (0.5), not invented values.
  const median = spinner
    ? recoveringJumpBias(finite(param.Stand_DegBiasMax, .5), finite(param.Jump_DegBiasMax, .5),
      Number.isFinite(jumpAgeSeconds) ? jumpAgeSeconds * HZ : null, param)
    : accuracy.shot(!!actor.grounded, jumpAgeSeconds);
  return withShotBias(actor, median, spinner ? finite(param.PitchDegBias, .5) : null,
    () => spreadWeaponRound(projectiles, direction, actor,
      {kind:family, spreadPitchGround:spinner ? finite(param.PitchDegSwerve, 0) : null},
      maximumDegrees));
}

// A ledge fall is not a newly admitted jump: source recovery begins only
// after the Actor's native jump serial advances. Recovery keeps running
// across landing, and rendered frame rate does not affect the fixed clock.
export function advanceCatalogJumpClock(state, actor, family, dt) {
  const serial = actor.s3JumpSerial || 0;
  if (state.jumpSerial !== serial) {
    state.jumpSerial = serial;
    state.jumpAge = 0;
  } else if (state.jumpAge != null && Number.isFinite(dt) && dt > 0) state.jumpAge += dt;
  if (state.jumpAge != null && state.jumpAge * HZ + EPS >= state.accuracy.jumpEnd) state.jumpAge = null;
  return state.jumpAge;
}

// #10 S3 Spinner studies: an independent signed biased draw also changes
// launch speed. The extracted 11.3.0 fields are relative amplitude and bias,
// not an extra fixed world-units-per-frame acceleration.
export function catalogSpinnerLaunchSpeed(baseSpeed, move, random = Math.random) {
  const rate = move?.SpawnSpeedRandomRate;
  if (!Number.isFinite(rate) || rate <= 0) return baseSpeed;
  const bias = finite(move.SpawnSpeedRandomBias, .5);
  return sampleSplatlingSpeed(baseSpeed, rate, bias, random());
}

// Source-grounded launch envelope through an admitted jump. Every angular
// family recovers over its own source start/end frame window. The
// established Splatling jump clock is owned by splatling-jump-spread.mjs;
// this catalog only reads it, not advancing a duplicate clock.
const _angularEnvelopeScratch = { spreadGround: 0, spreadAir: 0 };
export function catalogAngularEnvelope(family, grounded, ground, jump, jumpAge, actionReduction = 0, param = {}) {
  _angularEnvelopeScratch.spreadGround = ground;
  _angularEnvelopeScratch.spreadAir = lerp(ground, jump, 1 - clamp(actionReduction));
  return accuracyEnvelope(_angularEnvelopeScratch, grounded, jumpAge, param, HZ);
}

function initialState(r,actor) {
  return { id:r.id, pressed:false, frame:0, pending:null, chargeF:0, paid:0, reserved:0,
    stream:0, streamF:0, streamCharge:0, streamTime:0, rounds:0, burst:0, burstWait:0,
    turret:0, rolls:0, roll:null, lunge:null, melee:null, stored:null, swingCount:0, canopy:null, naked:0,
    accuracy:new ShooterAccuracy(weaponParam(r)), shotSerial:0, stop:0,
    rollingFrames:0, rollingDash:false, bowTilt:0, remoteBowTilt:null, saberShotOrdinal:0,
    isAngular:ANGULAR_FAMILIES.has(r.family), unmodifiedMove:UNMODIFIED_MOVE_FAMILY_SET.has(r.family),
    jumpSerial:actor?.s3JumpSerial || 0, jumpAge:null };
}

export function installMainWeaponCatalogRuntime(api, profile) {
  validateCanonicalKits(api);
  const { WeaponRunner, Projectiles, Actor, THREE, G, PLAYER, Hit, emit, on, WEAPONS } = api;
  const R = WeaponRunner.prototype, P = Projectiles.prototype;
  if (Object.hasOwn(R, INSTALLED)) return;
  Object.defineProperty(R, INSTALLED, { value:true });
  installNativeMainMeleeDeviceContact(api);
  installActorFreefallHooks(api);
  installS3ProjectileShapes(api);
  installSplatanaWavePresentation(api);
  // #1431 presentation-only: connect raw-socket births to the same tick's drawn muzzle.
  const poseBirth = installCatalogPoseBirth(api);
  const legacyUpdate = R.update, legacyReset = R.reset, legacyBusy = R.busy, legacyMove = R.moveSpeed;
  const step = P._step, fresh = P._new, ghost = P.ghostProjectile, clear = P.clear;
  // Receiver-owned probes reuse this very step without becoming live rounds.
  // The WeakMap is deliberately separate from mutable/projectile wire fields.
  const deviceProbes=new WeakMap();
  const defaults = profile.weaponsFidelity;
  const down = new THREE.Vector3(0,-1,0), floorHit = new Hit(), hit = new Hit();
  const paintFallbackUp = down.clone().negate();
  const muzzle = new THREE.Vector3(), dir = new THREE.Vector3(), base = new THREE.Vector3();
  const rollerContactAt = new THREE.Vector3(), rollerContactEye = new THREE.Vector3(), rollerTargetCentre = new THREE.Vector3();
  const splashDirScratch = new THREE.Vector3(), chargerFootAt = new THREE.Vector3();
  const volleyPool = [];

  const heldCanopyActors=new Set();
  function state(runner) {
    const r = runner.a.weapon.catalogRecord;
    if (!runner.catalogState || runner.catalogState.id !== r.id) runner.catalogState = initialState(r,runner.a);
    return runner.catalogState;
  }
  function advanceBowTilt(runner,r,dt) {
    const s=state(runner),shot=r.parameters.spl__WeaponStringerParam.ShotParam;
    s.bowTilt=clamp(s.bowTilt+finite(runner.a.grounded?shot.BowJumpTiltSpeedReverse:shot.BowJumpTiltSpeedForward,
      runner.a.grounded?-12:9)*dt*HZ,0,finite(shot.BowTiltDegreeMax,90));
    s.bowTiltStep=(s.bowTiltStep||0)+1;
  }
  // Body-owned actions can bypass WeaponRunner entirely. The fan still turns
  // while unarmed (S3 verification Wiki, Stringer ground/air action notes).
  // Observe the runner's update serial so a late Super Jump main update cannot
  // advance it twice. The ordinary path retains its post-movement sample.
  const actorUpdate=Actor.prototype.update;
  Actor.prototype.update=function(dt){
    const r=this.weapon?.catalogRecord;
    if(r?.family!=='stringer'||this.remote||!this.alive||!Number.isFinite(dt)||dt<=0)
      return actorUpdate.call(this,dt);
    const runner=this.weaponRunner,s=state(runner),serial=s.bowTiltStep;
    const result=actorUpdate.call(this,dt);
    if(this.alive&&!this.remote&&this.weapon?.catalogRecord===r&&runner.catalogState===s&&s.bowTiltStep===serial)
      advanceBowTilt(runner,r,dt);
    return result;
  };
  function slidePaint(r,s,ending=false){
    const width=r.parameters.SideStepParam?.SplashSlideParam?.PaintWidthHalf;
    if(s.slideRunner&&width>0){
      const adapter=s.slidePaintAdapter||=( {kind:'dualies',rollPaintWidthHalf:width,rollPaintWorldScale:1} );
      adapter.rollPaintWidthHalf=width;paintDualiesSlide(G,s.slideRunner,adapter,ending);
    }
  }
  function canKeepCharge(r, s) {
    const kp = r.parameters.WeaponKeepChargeParam || r.parameters.spl__WeaponStringerParam?.ChargeKeepParam;
    // LACT charge keep: https://www.nintendo.com/jp/character/splatoon/fashion/index.html
    return !!(kp && (s.chargeF > 0 || s.stream > 0 && kp.EnableKeepChargeAnytime) &&
      (kp.EnableKeepChargeAnytime || s.chargeF + EPS >= chargeFrames(r)) &&
      (r.family !== 'stringer' || r.parameters.spl__WeaponStringerParam.IsEnableChargeKeep ||
        (r.sourceActor === 'WeaponStringerShort' && !Object.hasOwn(r.parameters.spl__WeaponStringerParam, 'IsEnableChargeKeep'))));
  }
  function cancel(runner, keep = false) {
    const s = runner.catalogState;
    heldCanopyActors.delete(runner.a);
    if (!s) return;
    resetBloblobberYawSweep(s);
    s.birthEpoch = (s.birthEpoch || 0) + 1;
    const r = RECORDS.get(s.id), kp = r.parameters.WeaponKeepChargeParam || r.parameters.spl__WeaponStringerParam?.ChargeKeepParam;
    if(keep&&s.stream>0&&kp?.EnableKeepChargeAnytime){s.chargeF=remainingCharge(r,s);s.paid=inkAt(r,s.chargeF)*inkMod(runner.a);}
    // Keep capability is shared with Actor's busy admission, including the
    // source-backed LACT sparse-flag exception. No new storage owner or clock.
    if (keep && s.chargeF > 0 && canKeepCharge(r, s))
      s.stored = { frames:s.chargeF, paid:s.paid, remaining:finite(kp.KeepChargeFullFrame,75)/HZ };
    else if (!keep) s.stored = null;
    s.s3SwingMode = null; // interrupted main attacks must not slow unrelated actions
    s.s3SwingInterval = null;
    s.pending = null; s.chargeF = 0; s.paid = 0; s.stream = 0; s.burst = 0; s.rounds = 0; s.saberReserve = null;
    slidePaint(r,s,true);
    s.roll = null; s.slip=null; s.slideRunner = null; s.rollPaint = null; s.lunge=null; s.melee=null; s.turret = 0;s.turretHeld=false;s.rolls=0;
    // A hard-cancelled main never resumes its old recovery after a special,
    // jump or respawn. Ink recovery remains owned by the separate resource timer.
    s.stop=0;
    s.rollingFrames=0;s.rollingDash=false;s.swingBuffer=0;s.rollHoldBroken=false;
    if (s.canopy && !s.canopy.launched) { s.canopy.open = false; s.canopy.age = 0; if (s.canopy.preparing) s.canopy.preparing = false; }
    runner.charging = false; runner.streaming = false; runner.rolling = false; runner.charge = 0;
    runner.chargeStage=0;runner.chargeStageProgress=0;
    runner.s3RollerSuspendedHold = false;
    runner.slosh = -1;
  }
  // Turf TIME UP and the guest host-deadline gate neutralize input through
  // this public hook. The catalogue's deferred pending.fire must obey it too.
  // Keep recovery, prepaid ink and other catalogue state intact.
  const legacyCancelPendingInput = R.cancelPendingInput;
  R.cancelPendingInput = function (...args) {
    const result = legacyCancelPendingInput?.apply(this, args);
    const state = this.a?.weapon?.catalogRecord && this.catalogState;
    if (state) state.swingBuffer = 0;
    if (state?.pending) {
      state.pending = null;
      state.birthEpoch = (state.birthEpoch || 0) + 1;
    }
    return result;
  };
  R.reset = function(...args) { heldCanopyActors.delete(this.a);this.catalogState = null;this.chargeStage=0;this.chargeStageProgress=0;this._spinnerAudioPhase=null;this._spinnerAudioRetryAt=0; return legacyReset.apply(this,args); };
  R.busy = function() {
    if (!this.a.weapon.catalogRecord) return legacyBusy.call(this);
    const s = this.catalogState;
    // A newer Squid press while holding Fire must reach the existing keep
    // transition. Actor still owns input precedence and form selection.
    if (s && this.a.intent?.squid && this.a.intent.fire && !s.roll && !s.lunge &&
      !s.pending && !s.melee && canKeepCharge(this.a.weapon.catalogRecord, s)) return false;
    if (this.a.intent?.squid && !this.a.intent.fire && !s?.roll && !s?.lunge && !s?.pending && !s?.melee && !((this.a.weapon.catalogRecord.family==='splatana'||this.a.weapon.catalogRecord.family==='dualies')&&s?.stop>EPS)) return false;
    return !!(s && (s.pending || s.melee || s.chargeF>0 || s.stream>0 || s.roll || s.lunge || s.stop>EPS));
  };
  // Charger and Stringer export only MoveSpeedFullCharge: the speed at full
  // draw. S3 slows the walk progressively while charging (Splat Charger's Wiki
  // table: 0.96 at the minimum-charge side down to 0.21 just below full; the
  // Ver.4.1.0 Tri-Stringer note separates "charging" from "full charge" speed).
  // Holding MoveSpeedFullCharge from the first charge frame made every
  // catalogue Charger/Stringer crawl at its full-draw speed immediately. The
  // walk now runs from normal run speed through the minimum-charge window
  // down to MoveSpeedFullCharge; the linear interior is a calibration (未確認).
  // Splatlings keep their constant exported MoveSpeed_Charge.
  function catalogChargingMoveSpeed(runner, r, t, s, w, mod) {
    const full = w.moveSpeedCharging * mod;
    if (r.family !== 'charger' && r.family !== 'stringer' || !Number.isFinite(t.MoveSpeedFullCharge)) return full;
    const fullF = chargeFrames(r), minF = Math.min(fullF * .9, finite(t.ChargeFrameMinCharge, 8));
    const frames = Number.isFinite(s?.chargeF) ? s.chargeF : 0;
    if (frames + EPS >= fullF) return full;
    const start = Math.max(full, PLAYER.runSpeed * (runner.a.grounded ? (runner.a.s3?.modifiers?.runSpeed ?? 1) : 1));
    if (frames <= minF) return start;
    return lerp(start, full, clamp((frames - minF) / Math.max(EPS, fullF - minF)));
  }
  function catalogMoveSpeed() {
    const w = this.a.weapon;
    if (!w.catalogRecord) return legacyMove.call(this);
    const s = this.catalogState, r = w.catalogRecord, p = r.parameters, t = weaponParam(r);
    // The catalogue replaces the legacy movement wrapper, so preserve the
    // existing sub-ready owner before selecting main-weapon movement.
    const throwingStorm = this.a.specialActive?.id === 'storm' && this.a.specialActive.phase === 'hold' && this.a.specialActive.subArmed && this.a.intent.sub;
    if (this.a.grounded && (this.aimingSub || throwingStorm)) return profile.bomb.holdMoveSpeed;
    const unmodifiedMove = s && s.id === r.id ? s.unmodifiedMove : (w._unmodifiedMove ?? UNMODIFIED_MOVE_FAMILY_SET.has(r.family));
    const mod = unmodifiedMove ? 1 : this.a.s3?.modifiers?.runSpeedFiring ?? 1;
    if (s?.roll || s?.lunge || s?.turret>EPS && r.sourceActor !== 'WeaponManeuverDual') return 0;
    if (this.rolling) {
      const roll=p.WeaponRollParam||{},normal=finite(roll.SpeedNormal,.132);
      return finite(s?.rollingDash?(dashTurnBreakActive(this.a)?roll.SpeedDashTurnBreak:roll.SpeedDash):normal,normal)*HZ;
    }
    if (s?.canopy?.open && !s.canopy.launched) return finite(t.MoveSpeedCharge,.055)*HZ*mod;
    // The swing's own source row owns movement through recovery as well as
    // startup. firingT is only a short animation hint (0.35 s) and ends before
    // the longer Roller repeat gate, especially the vertical Flingza/Dynamo.
    if (r.family === 'roller' && s?.s3SwingMode && (s.pending || this.cooldown > EPS)) {
      const swing = s.s3SwingMode === 'vertical' ? p.WeaponVerticalSwingParam : p.WeaponWideSwingParam;
      const sourceSpeed = swing?.SwingMoveSpeed;
      return Number.isFinite(sourceSpeed) && sourceSpeed >= 0 ? sourceSpeed * HZ : w.moveSpeedFiring;
    }
    // A 0.35s firingT is an animation/recoil signal, not an exported Shooter
    // walking gate. During reverse-input release, the last admitted round owns
    // a bounded post-shot action tail. PostDelayFrame is the source action
    // delay (2-4F where exported); treating it as the movement tail is an
    // explicit INKWAVE interpretation, NOT a recovered engine rule. In sparse
    // rows retain the established four-frame Splat Shooter calibration.
    // This does not shorten burst streams (reverseShotRelease refuses those).
    if (r.family === 'shooter' && reverseShotRelease(this.a)) {
      const post = Number.isFinite(t.PostDelayFrame) && t.PostDelayFrame >= 0
        ? t.PostDelayFrame : 4;
      const shotGate = Number.isFinite(this.a.lastFire) &&
        this.a.lastFire + EPS < post / HZ;
      return shotGate ? w.moveSpeedFiring * mod
        : PLAYER.runSpeed * (this.a.grounded ? (this.a.s3?.modifiers?.runSpeed ?? 1) : 1);
    }
    if (this.charging) return catalogChargingMoveSpeed(this, r, t, s, w, mod);
    if (r.sourceActor==='WeaponSpinnerDownpour'&&s?.streamElapsed+EPS>=.5)
      return lerp(finite(t.MoveSpeed,.086),finite(p.VariableShotParam?.MoveSpeed,.05),
        clamp((s.streamElapsed*HZ-30)/finite(p.VariableShotParam?.VariableInterpolatedFrame,10)))*HZ*mod;
    return this.firingT>0 || s?.pending || s?.stream>0 ? w.moveSpeedFiring*mod : PLAYER.runSpeed*(this.a.grounded?(this.a.s3?.modifiers?.runSpeed??1):1);
  }
  R.moveSpeed = function() {
    // installAllSubs already wraps the legacy owner. The catalogue replaces
    // that method, so it must apply the same live Mist scale itself, exactly
    // once after selecting its source action speed (including roll/charge).
    if(!this.a.weapon.catalogRecord)return legacyMove.call(this);
    return catalogMoveSpeed.call(this)*toxicMistScale(this.a);
  };
  function pay(runner, amount, recover = runner.a.weapon.inkRecoverStop) {
    const a = runner.a;
    if (!Number.isFinite(amount) || amount<0) throw new Error('Non-finite catalog ink cost');
    if (a.ink+EPS < amount) { runner._empty(); return false; }
    a.ink = Math.max(0,a.ink-amount); a.lastFire=0;
    a.s3 ||= {}; a.s3.recoverStopRemaining = Math.max(a.s3.recoverStopRemaining||0,recover);
    return true;
  }
  const inkMod = a => (a.s3?.modifiers?.inkSaverMain ?? 1)/(a.weapon.inkTankScale||1);
  const catalogHands = [0,1].map(hand => Object.freeze({hand,valueOf(){return 1;}}));
  function notify(a, r, origin, direction, charge = 0, hand = null) {
    const trigger=r.family==='charger'||r.family==='stringer'?'charge_release':'shoot';
    // Added Sloshers initiate their heave when ink is paid. Do not overwrite
    // it with Shooter recoil at the later actual projectile birth.
    if(r.family!=='slosher'){
      if(hand===null)a.character.trigger(trigger);else a.character.trigger(trigger,catalogHands[hand]);
    }
    const event={actor:a,weapon:r.id,muzzle:origin.clone(),dir:direction.clone(),charge};
    if(hand!==null)event.hand=hand;
    emit('weapon:fire',event);
    // A Splatana horizontal swing draws its muzzle droplets at 20% (fx.js 'splatana-h'); Shooters and Dualies have none ('shooter-rod').
    const fxKind=r.family==='charger'?'charger':r.family==='blaster'?'blaster':r.family==='splatana'&&a._s3SaberHorizontalNotify?'splatana-h':r.family==='shooter'||r.family==='dualies'?'shooter-rod':'shooter',wantFx=!!(a.isLocal || a._nearCamera?.());
    a._s3SaberHorizontalNotify=false;
    const wantMuzzle=wantFx&&!usesBucketSlosherSheet(r.id);
    // Raw-socket births defer only the FX request until this tick's pose (#1431).
    const deferred=poseBirth.commit(a,origin,direction,a.color,fxKind,wantMuzzle);
    if (wantFx) {
      G.audio?.play(r.family==='charger'?'shoot_charger':r.family==='blaster'?'shoot_blaster':'shoot_shooter',
        {pos:a.isLocal?undefined:origin,volume:.45});
      if(wantMuzzle&&!deferred)G.fx?.muzzle(origin,direction,a.color,fxKind);
    }
  }
  function origin(a, hand=null, offset=null) {
    // Catalogue Dualies must release the round from the same real hand socket
    // that the native two-pistol renderer and trigger animation own.
    // Splatana offsets are player-local and feet-relative, independent of
    // the rendered weapon socket. Aim from the resulting collision-safe birth.
    if(offset){
      playerLocalOrigin(a,offset,muzzle);
      base.copy(a.pos);base.y+=a.form==='squid'?.4:1.05;
      constrainMuzzle(G.physics,base,muzzle);
    }else if(hand===null)G.projectiles._muzzle(a,muzzle);
    else {
      G.projectiles._muzzleHand(a,hand,muzzle);
      if(hand){base.copy(a.pos);base.y+=a.form==='squid'?.4:1.05;constrainMuzzle(G.physics,base,muzzle);}
    }
    poseBirth.begin(a,hand,muzzle,offset);
    G.projectiles._aimFrom(a,muzzle,dir);
    return muzzle;
  }
  // Feet-relative, same as the native Splat Roller flick birth (Projectiles.fireFlick:
  // 1.0 m + 0.3 m up, 0.6 m forward). INKWAVE convention; S3's swing birth point is not extracted.
  const BRUSH_SWING_ORIGIN=Object.freeze({X:0,Y:1.3,Z:0.6});
  function angle(direction,yaw=0,pitch=0,out=null) {
    const y = Math.atan2(direction.x,direction.z)+yaw*RAD;
    const p = Math.atan2(direction.y,Math.hypot(direction.x,direction.z))+pitch*RAD;
    const sinYaw=Math.sin(y),cosPitch=Math.cos(p);
    return (out||new THREE.Vector3()).set(sinYaw*cosPitch,Math.sin(p),Math.cos(y)*cosPitch);
  }
  const _paintTangent = new THREE.Vector3(), _paintCross = new THREE.Vector3(), _paintCentre = new THREE.Vector3(), _impactHorizDir = new THREE.Vector3();
  // Splat consumers can synchronously reenter this producer. Keep each live
  // callback's vectors leased until it returns; cap retained nesting storage.
  const _paintScratch = [{tangent:_paintTangent,cross:_paintCross,centre:_paintCentre}];
  let _paintDepth = 0;
  function paint(owner, at, radius, depth=1, direction=null, face=-1, footprint=null, seed=null, kind=SOURCE_SHOT_PAINT_KIND) {
    if (!(radius>0) || !owner || owner.remote) return;
    const depthSlot=_paintDepth++;
    try {
    let scratch=_paintScratch[depthSlot];
    if(!scratch){
      scratch={tangent:new THREE.Vector3(),cross:new THREE.Vector3(),centre:new THREE.Vector3()};
      if(depthSlot<8)_paintScratch[depthSlot]=scratch;
    }
    const _paintTangent=scratch.tangent,_paintCross=scratch.cross,_paintCentre=scratch.centre;
    // The recorded paint packet carries this seed; receivers never reroll it.
    const options = {seed:seed??Math.random(),claimOwner:owner,kind,face,footprint};
    let centre=at,paintRadius=radius;
    if (direction) {
      const normal=G.level?.faces?.[face]?.n||paintFallbackUp;
      const tangent=_paintTangent.copy(direction).addScaledVector(normal,-direction.dot(normal));
      // This source depth envelope is interpreted on floor-like contacts only.
      // Wall projection remains unchanged until its separate source law is verified.
      if(Math.abs(normal.y)<.4){options.stretch=direction;options.stretchAmt=Math.max(0,depth-1);}
      else if(tangent.lengthSq()>EPS){
        tangent.normalize();
        // A compressed rolling contact has an independent longitudinal length.
        // Preserve the drum heading and the transverse radius on both sides.
        if(footprint==='ink-contact'&&depth<1){
          options.stretch=tangent;options.stretchAmt=depth-1;
          if(centre===at)centre=_paintCentre.copy(at);
          owner.addTurf(G.paint.splat(centre,paintRadius,owner.team,options));return;
        }
        const ratio=Number.isFinite(depth)&&depth>0?depth:1,rotate=ratio<1;
        paintRadius=rotate?radius*ratio:radius;
        const elongation=rotate?1/ratio:ratio,stretchAmt=1.6*(elongation-1),centreBack=.375*paintRadius*stretchAmt;
        if(rotate)tangent.crossVectors(normal,_paintCross.copy(tangent)).normalize();
        centre=_paintCentre.copy(at).addScaledVector(tangent,-centreBack);
        options.stretch=tangent;options.stretchAmt=stretchAmt;
      }
    }
    // Non-ellipse callers can pass the shared floor-hit point. The native
    // consumer may synchronously reenter another ground query before reading it.
    if(centre===at)centre=_paintCentre.copy(at);
    owner.addTurf(G.paint.splat(centre,paintRadius,owner.team,options));
    } finally { _paintDepth--; }
  }
  function floorPaint(owner, at, radius, depth=1, direction=null, footprint=null, drop=false) {
    // A projected drop is not the round's own grazing impact.
    const kind=drop&&(footprint===SPATTER_FOOTPRINT||footprint===SPATTER_VOLLEY_FOOTPRINT)?SOURCE_SPLASH_PAINT_KIND:SOURCE_SHOT_PAINT_KIND;
    base.copy(at); base.y += .15;
    const h = G.physics.raycast(base,down,Math.max(4,at.y-owner.pos.y+2),floorHit,true);
    if (h.hit) paint(owner,h.point,radius,depth,direction,h.face,footprint,null,kind);
  }

  function chargerLinePaint(system, projectile, at, stripe) {
    const h=G.physics.raycast(at,down,Math.max(3.5,Math.min(512,at.y-PLAYER.waterY+6)),floorHit,true);
    if(h.hit&&h.dist<=3.5) {
      paint(projectile.owner,h.point,stripe.width,stripe.depth/stripe.width,
        projectile.vel,h.face,mainInkFootprint(projectile.catalog.r));
      return;
    }
    // No floor projection from a high shot: hold the real paint claim on the
    // same visible falling bead that Splat Charger uses, until its landing.
    queueChargerPaintDrop(system,{from:at,hit:h,radius:stripe.width,depth:stripe.depth,
      direction:projectile.vel,owner:projectile.owner,team:projectile.team,
      seed:projectile.seed,waterY:PLAYER.waterY});
  }

  // Trace the centre path on actual collision polygons, never paint-chart
  // rectangles. Coalesced intervals and streamed plane crossings follow
  // continuous upper support without a geometry-density cut-off.
  function rollingPaint(owner, at, radius, depth, direction, contact) {
    const hit=traceRollingFloor(owner,at,G.level,G.physics,contact);
    if(hit)paint(owner,hit.point,radius,depth,direction,hit.face,'ink-contact');
  }

  function mode(r, key='normal', unit=0, charge=0) {
    const p = r.parameters;
    let b=p, packet=null, index=0;
    if (key==='blaster-jump') b = {...p, MoveParam:p.MoveJumpParam||p.MoveParam,
      DamageParam:p.DamageJumpParam||p.DamageParam, BlastParam:p.BlastJumpParam||p.BlastParam,
      BlasterBurstParam:p.BlasterBurstJumpParam||p.BlasterBurstParam};
    if (key==='variable') b = { ...p, MoveParam:p.VariableMoveParam||p.MoveParam,
      DamageParam:p.VariableDamageParam||p.DamageParam, CollisionParam:p.VariableCollisionParam||p.CollisionParam,
      PaintParam:p.VariablePaintParam||p.PaintParam, SplashPaintParam:p.VariableSplashPaintParam||p.SplashPaintParam,
      SplashSpawnParam:p.VariableSplashSpawnParam||p.SplashSpawnParam };
    if(key==='variable'&&r.sourceActor==='WeaponSpinnerDownpour'){
      for(const group of ['MoveParam','DamageParam','CollisionParam','PaintParam','SplashPaintParam','SplashSpawnParam'])
        b[group]=interpolateFields(p[group],b[group],charge);
    }
    if (key==='turret') b = { ...p, MoveParam:p.MoveLapOverParam||p.MoveParam,
      DamageParam:p.DamageLapOverParam||p.DamageParam, CollisionParam:p.CollisionLapOverParam||p.CollisionParam,
      SplashSpawnParam:p.SplashSpawnLapOverParam||p.SplashSpawnParam };
    if (SWING_MODES.includes(key)) {
      const group = key==='vertical'?p.VerticalSwingUnitGroupParam:key==='brush'?p.SwingUnitGroupParam:p.WideSwingUnitGroupParam;
      packet = group.Unit[unit]; b = {...packet.UnitParam, DamageParam:group.DamageParam};
    }
    if (key==='slosh') { packet=p.UnitGroupParam.Unit[unit]; b=packet; }
    if (key==='pellet') { packet=p.spl__BulletShelterShotgunParam.GroupParams[unit]; b=packet; }
    if (key==='arrow') b=p.spl__BulletStringerParam;
    if (key==='saber-horizontal'||key==='saber-vertical') b=key.endsWith('vertical')?p.BulletSaberVerticalParam:p.BulletSaberHorizontalParam;
    const m=b.MoveParam||{}, d=b.DamageParam||{}, c=b.CollisionParam||{};
    const frames=charge*chargeFrames(r), full=charge+EPS>=1;
    let speed=finite(m.SpawnSpeed,1)*HZ, damage=finite(d.ValueMax,finite(d.HitDamage,0))/10;
    let life=1.2, range=Infinity;
    if (r.family==='charger') {
      speed=finite(full?m.SpawnSpeedFullCharge:m.SpawnSpeedMaxCharge,finite(m.SpawnSpeedMinCharge,2.4))*HZ;
      const q=clamp((frames-finite(weaponParam(r).ChargeFrameMinCharge,8))/(chargeFrames(r)-finite(weaponParam(r).ChargeFrameMinCharge,8)));
      if (!full) speed=lerp(finite(m.SpawnSpeedMinCharge,2.4),finite(m.SpawnSpeedMaxCharge,4.8),q)*HZ;
      range=full?m.DistanceFullCharge:lerp(m.DistanceMinCharge,m.DistanceMaxCharge,q);
      damage=(full?d.ValueFullCharge:lerp(d.ValueMinCharge,d.ValueMaxCharge,q))/10;
      life=range/speed;
    }
    if (r.family==='splatling') {
      const t=weaponParam(r), first=finite(t.ChargeFrame_First,48);
      speed=lerp(finite(m.SpawnSpeed,1.05),finite(m.SpawnSpeedFirstLastAndSecond,2.1),clamp(frames/first))*HZ;
      if (full && d.ValueFullChargeMax != null) damage=d.ValueFullChargeMax/10;
    }
    if (key==='arrow') { speed=stageValue(r,m,'SpawnSpeed',frames,2.1)*HZ; damage=stageValue(r,d,'DirectHitDamage',frames,300)/10; }
    if (key==='slosh') { speed=finite(packet.SpawnSpeedGround,1)*HZ; }
    // Bloblobber ends on its third floor contact, and walls bounce at 0.8x.
    // Its pinned S3 11.3.0 data does NOT expose a projectile age limit.
    // 240F could still erase high-angle shots fired from elevated terrain
    // midair, before the third contact. Use a deliberately loose, finite 480F
    // *void/degenerate geometry guard*, not an asserted retail lifetime.
    // Ordinary stages retire the projectile on the sourced contact rule.
    if (r.sourceActor==='WeaponSlosherBathtub') life=480/HZ;
    if (packet?.SpawnSpeedBase != null) speed=packet.SpawnSpeedBase*HZ;
    if (r.family==='blaster') life=finite(b.BlasterBurstParam?.BurstFrame,13)/HZ;
    if (key.startsWith('saber-')) life=finite(b.BurstParam?.BurstFrame,6)/HZ;
    const paintParam=b.PaintParam||{}, sloshSplash=b.SplashAndSplashWallHitSpawnPrm?.SplashParam?.[0];
    const splash=b.SplashSpawnParam||sloshSplash?.SpawnParam||{};
    let radius=finite(paintParam.WidthHalfNear,finite(paintParam.WidthHalf,finite(paintParam.WidthHalfMin,.8)));
    if (key==='arrow') radius=stageValue(r,paintParam,'WidthHalf',frames,2.5);
    const chargerPaint=r.family==='charger'?catalogChargerPaintParameters(p,charge):null;
    if (chargerPaint) radius=chargerPaint.impact;
    return {key,unit,index,charge,packet,b,m,d,c,speed,damage,life,range,radius,
      chargerPaint,
      depth:finite(paintParam.DepthScaleMax,finite(paintParam.DepthScaleNear,1)),
      splashDropSpec:catalogSplashDropSpec(b,r.sourceActor,key),
      splashFirst:Math.max(0,finite(splash.SpawnNearestLength,1)),
      splashRadius:finite(b.SplashPaintParam?.WidthHalf,finite(sloshSplash?.DrawSizeCollisionPaintParam?.PaintWidthHalf,.4)),
      splashNearestRadius:finite(b.SplashPaintParam?.WidthHalfNearest,0),
      splashSpacing:finite(splash.DropInterval,finite(splash.SpawnBetweenLength,3)),
      splashCount:Math.max(0,Math.ceil(finite(splash.SplashNumMax,finite(splash.SpawnNum,0)))),
      sloshFall:key==='slosh'?sloshFallSpec(sloshSplash):null};
  }
  // Slosher in-flight splashes fall through the shared fixed-60Hz drop queue
  // (as PR1188 does for the native Sloshers) instead of stamping the floor
  // instantly under the glob. Same schedule/footprint; the drop is visible.
  const sloshFallSpecs=new WeakMap();
  function sloshFallSpec(splash) {
    const draw=splash?.DrawSizeCollisionPaintParam,depth=finite(draw?.PaintDepthScale,0);
    if(!(depth>0))return null;
    const cached=sloshFallSpecs.get(splash);
    if(cached&&cached.draw===draw&&cached.depth===depth&&cached.radius===draw.DrawRadius)return cached.result;
    const result=Object.freeze({drawRadius:finite(draw.DrawRadius,.1),spec:Object.freeze({gravity:.016*3600,drag:SPLASH_DROP_AIR_RESIST,
      depthScaleMax:depth,depthScaleMin:depth,dropHeightMax:0,dropHeightMin:0,surfaceOnly:true,randomVelocity:null})});
    sloshFallSpecs.set(splash,{draw,depth,radius:draw.DrawRadius,result});return result;
  }
  function collisionScratch(p) {
    const scratch=p._catalogCollisionScratch||=( {hit:new Hit(),seen:new Set(),capacity:[],active:[],motionBase:new THREE.Vector3(),motionEnd:new THREE.Vector3()} );
    scratch.seen.clear();scratch.active.length=0;
    const h=scratch.hit;h.hit=false;h.block=h.face=-1;h.dist=0;
    h.point.set(0,0,0);h.normal.set(0,0,0);
    return scratch;
  }
  function attachCatalogChargerBeam(system,actor,p,origin,direction,charge) {
    if(typeof system?._ghostBeam!=='function'||!Array.isArray(system.beams))return null;
    const before=system.beams.length;
    system._ghostBeam(actor,origin,direction,.0001,clamp(charge),false);
    const beam=system.beams.length>before?system.beams[system.beams.length-1]:null;
    if(beam&&p?.catalog)p.catalog.beam=beam;
    return beam;
  }
  function spawn(a,r,descriptor,direction,at,options={}) {
    const system=G.projectiles, p=system._new(),scratch=collisionScratch(p);
    p.catalogVisual=catalogVisualSpec(r,descriptor,options.index||0,true);
    Object.assign(p,{type:'shot',wid:r.id,owner:a,team:a.team,age:0,life:descriptor.life,straight:finite(descriptor.m.GoStraightToBrakeStateFrame,4)/HZ,
      radius:descriptor.radius,damage:descriptor.damage,size:finite(descriptor.c.InitRadiusForPlayer,.2),
      trail:0,trailEvery:0,trailRadius:0,grav:0,drag:0,seed:Math.random(),ghost:!!options.ghost,
      delay:finite(options.delay,0),vis:.1,tail0:.8,tailK:1.3,wob:.02,wobF:26,nose:.3,sats:0,
      inkMeta:{s3Catalog:[1,descriptor.key,descriptor.unit,descriptor.charge,options.index||0]},
      // Splatlings without FreeGravity (projected-splash path) stagger by SplitNum too:
      // a Hydra's 23.5 SpawnBetweenLength otherwise left ~6-19 m dry under sustained fire.
      catalog:{r,_rPlain:r,splashDir:splashDirScratch,descriptor,travel:0,nextSplash:descriptor.splashDropSpec||descriptor.splashStaggered?descriptor.splashFirst:1,dropCount:0,hit:scratch.hit,seen:scratch.seen,collisionScratch:scratch,volley:(options.volley?._pooled&&(options.volley._refs++),options.volley),
        index:options.index||0,phase:0,stuck:false,fuse:0,carry:0,range:descriptor.range,bounces:0,groundBounces:0,sectorYaw:r.family==='roller'&&descriptor.key==='horizontal'?options.sectorYaw:null}});
    if(descriptor.key==='slosh'&&(r.sourceActor==='WeaponSlosherDiffusion'||r.sourceActor==='WeaponSlosherDouble')){
      // Combination.OrderNum selects the emitting glob, not every member of
      // the unit. Reuse the native source resolver and the already drawn seed.
      // These paint-only drops measure horizontal travel, as the native owner.
      const splash=slosherIntermediateSpec({fidelitySloshUnit:descriptor.packet,
        fidelitySloshIndex:p.catalog.index,seed:p.seed});
      p.catalog.descriptor={...descriptor,splashCount:splash?.spawnNum??0,splashHorizontal:true,
        splashRadius:splash?.widthHalf??0,splashSpacing:splash?.spacing??0,
        sloshFall:splash?{drawRadius:splash.drawRadius,spec:splash.drop}:null};
      p.catalog.nextSplash=splash?.targetLength??0;p.catalog.splashTravel=0;
    }else if(descriptor.key==='slosh'&&descriptor.sloshFall){
      const splash=descriptor.packet.SplashAndSplashWallHitSpawnPrm?.SplashParam?.[0]?.SpawnParam;
      const min=splash?.FirstSplashRateForLengthMin,max=splash?.FirstSplashRateForLengthMax;
      // Slosher first-distance fields are rates of SpawnBetweenLength, not
      // Shooter SpawnNearestLength. Reuse the admitted glob seed, as the
      // native Slosher resolver does, without changing the random budget.
      if(Number.isFinite(min)&&Number.isFinite(max)&&min>=0&&max>=min)
        p.catalog.nextSplash=lerp(min,max,clamp(p.seed))*descriptor.splashSpacing;
    }
    // Keep the five-entry catalogue tuple readable by existing peers. Older
    // receivers ignore these named visual-only extensions on the same object.
    if(descriptor.key==='arrow')p.inkMeta.s3StringerTilt=options.bowTilt;
    // A named opt-in field preserves the existing five-slot catalog identity.
    // Ghosts reconstruct source-scaled collision/paint without inferring the
    // depleted state from sparse velocity or mutating source parameter rows.
    if(options.depleted&&(r.family==='roller'||r.family==='brush'))
      p.inkMeta.s3CatalogDepleted=true;
    if(options.saberSwing)p.inkMeta.s3SaberSwing=options.saberSwing;
    p.pos.copy(at);p.prev.copy(at);p.start.copy(at);p.vel.copy(direction).multiplyScalar(options.speed??descriptor.speed);
    p.vel.y += finite(options.lift,0);
    if(!queueCatalogBirth(p,G,muzzle))applyCatalogPlayerVelocity(p);
    updateCatalogVisual(p);
    poseBirth.attach(p,at);
    system._push(p);
    if(r.family==='charger')attachCatalogChargerBeam(system,a,p,p.start,direction,descriptor.charge);
    return p;
  }
  function emitSingle(runner,r,key='normal',charge=0,volley=null) {
    const a=runner.a, s=state(runner), desc=mode(r,key,0,charge);
    const ordinal=s.familyPaintOrdinals?.[key]||0;
    const familySplash=addedFamilySplash(desc.b,r.family,ordinal);
    if(familySplash)Object.assign(desc,{splashDropSpec:familySplash.spec,splashFirst:familySplash.first,
      splashSpacing:familySplash.spacing,splashCount:familySplash.count});
    // INKWAVE's cumulative-floor policy distributes fractional SpawnNum over
    // accepted shots. The pinned value does not establish retail ordering.
    // Shooter budgets also apply to the existing projected-paint fallback;
    // missing physics still yields no detached splash spec or invented gravity.
    const sourceNum=desc.b.SplashSpawnParam?.SpawnNum;
    if ((desc.splashDropSpec || r.family==='shooter' || r.family==='splatling') && (r.family==='shooter'||r.family==='splatling'||r.family==='dualies') &&
        Number.isFinite(sourceNum) && sourceNum >= 0) {
      const ordinal=s.paintShotOrdinal||0;
      desc.splashCount=catalogFractionalSplashCount(sourceNum,ordinal);
      desc.splashNearest=catalogSplashNearestSlot(desc.b.SplashSpawnParam,ordinal);
      desc.splashFirst=catalogSplashFirst(desc.b.SplashSpawnParam,ordinal,desc.splashNearest);
      desc.splashStaggered=true;
      s.paintShotOrdinal=ordinal+1;
    }
    let t=key==='variable'?r.parameters.VariableWeaponParam||r.parameters.VariableShotParam||weaponParam(r):weaponParam(r);
    if(key==='variable'&&r.sourceActor==='WeaponSpinnerDownpour')t=interpolateFields(weaponParam(r),t,charge);
    // Peek without consuming the next hand: denied shots must not rotate it.
    const hand=r.family==='dualies' ? (runner.hand^1) : null;
    // Consume the horizontal side only when a wave is actually emitted; a
    // cancelled windup or an unfunded input must not rotate the next side.
    const horizontal=key==='saber-horizontal',saber=horizontal||key==='saber-vertical';
    const swing=saber?r.parameters.spl__WeaponSaberParam?.SwingParam:null;
    const offset=swing?.[horizontal?(s.saberShotOrdinal%2===0?'ShotBulletOffset_L':'ShotBulletOffset_R'):'ShotBulletOffset_Vertical'];
    origin(a,hand,offset);
    const ground=finite(t.Stand_DegSwerve,0),jump=finite(t.Jump_DegSwerve,ground);
    const jumpAge=r.family==='splatling' && Number.isFinite(a.s3SplatlingJumpAgeFrames)
      ? a.s3SplatlingJumpAgeFrames/HZ : s.jumpAge;
    const angularParam=t===weaponParam(r)?t:{...weaponParam(r),...t};
    const spread=key==='turret'&&r.family==='dualies'
      ? finite(t.LapOver_DegSwerve,0)
      : catalogAngularEnvelope(r.family,!!a.grounded,ground,jump,jumpAge,
        a.s3?.modifiers?.actionAirSpread??0,angularParam);
    const aim=dir.clone();
    if (key==='turret'&&r.family==='dualies') {
      // Post-roll turret has its own sourced cone and must not advance normal
      // Dualies bias; the common S3 Splat Dualies turret cone is exactly zero.
      G.projectiles._spread(aim,spread);
    } else {
      // Variable-charge modes may omit fields present in the base WeaponParam.
      catalogAngularLaunch(G.projectiles,aim,a,r.family,angularParam,s.accuracy,spread,jumpAge);
    }
    runner.spread=spread;
    spawn(a,r,desc,aim,muzzle,{volley,saberSwing:saber?encodeSaberSwingVisual(r,key,s.saberSwing):null,
      speed:r.family==='splatling'?catalogSpinnerLaunchSpeed(desc.speed,desc.m):undefined});
    if(horizontal)s.saberShotOrdinal++;
    if(familySplash){s.familyPaintOrdinals||={};s.familyPaintOrdinals[key]=ordinal+1;}
    if(saber){
      const radius=r.parameters.spl__WeaponSaberParam.FootSplashPaintParam?.WidthHalfNearest;
      // A foot mask requires nearby, visible floor; a high airborne swing
      // cannot stamp a lower storey. Use the actor contact, not the wave muzzle.
      if(radius>0&&a.grounded){
        base.copy(a.pos);base.y+=.15;
        const h=G.physics.raycast(base,down,.4,floorHit,true);
        if(h.hit&&h.normal.y>=.5)paint(a,h.point,radius,1,null,h.face,mainInkFootprint(a.weapon));
      }
    }
    if(r.family==='charger'&&!a.remote&&a.alive!==false){
      const radius=finite(desc.b.SplashPaintParam?.RadiusSpawnNearest,0);
      const minRate=finite(desc.b.SplashSpawnParam?.SpawnNearestChargeRate,0);
      if(radius>0&&charge>=minRate){
        base.set(a.pos.x,a.pos.y+.2,a.pos.z);
        const h=G.physics.raycast(base,down,3.5,floorHit,true);
        if(h.hit&&h.normal.y>=.5&&G.paint?.splat){
          const area=G.paint.splat(chargerFootAt.copy(h.point).addScaledVector(h.normal,.1),radius,a.team,{seed:0,footprint:mainInkFootprint(r),kind:SOURCE_SPLASH_PAINT_KIND,claimOwner:a});
          a.addTurf?.(area);
        }
      }
    }
    // Only an admitted, spawned catalogue round consumes the chosen hand.
    // Hand-specific physics muzzle, network birth and visual trigger agree.
    if(hand!==null){runner.hand=hand;runner.sinceHand[hand]=0;}
    a._s3SaberHorizontalNotify=horizontal;
    notify(a,r,muzzle,aim,charge,hand);
    const splash=desc.b.SplashSpawnParam,nearest=desc.b.SplashPaintParam;
    // Staggered source rounds already own the nearest event in their splash
    // budget. Re-stamping here double-counts feet paint (and bypasses occlusion).
    if(!desc.splashStaggered&&NEAREST_SPLASH_FAMILIES.includes(r.family)&&Number.isInteger(splash?.SplitNum)&&splash.SplitNum>0&&nearest?.WidthHalfNearest>0&&
       advanceShooterNearestSlot(s,{...splash,ForceSpawnNearestAddNumArray:splash.ForceSpawnNearestAddNumArray||[]})){
      const at=a.pos.clone().addScaledVector(a.aimDir.clone().setY(0).normalize(),finite(splash.SpawnNearestLength,0));
      floorPaint(a,at,nearest.WidthHalfNearest,1,null,mainInkFootprint(r));
    }
  }
  function emitUnits(runner,r,key,charge=0,depleted=false) {
    const a=runner.a,p=r.parameters,s=state(runner),group=key==='slosh'?p.UnitGroupParam:
      key==='vertical'?p.VerticalSwingUnitGroupParam:key==='brush'?p.SwingUnitGroupParam:p.WideSwingUnitGroupParam;
    // A brush flings its swing from the body, not from the rendered bristles:
    // the 1F follow-up swings start from the low sweep pose, so the rendered tip
    // dropped every swing's birth from 1.6 m to 0.36 m (owner review 2026-10-18).
    const bodyOrigin=key==='brush'?BRUSH_SWING_ORIGIN:
      key==='slosh'&&(r.sourceActor==='WeaponSlosherDiffusion'||r.sourceActor==='WeaponSlosherDouble')?BODY_SLOSHER_ORIGIN:null;
    origin(a,null,bodyOrigin);
    // Roller swings leave from the shared player-relative base plus each
    // glob's sourced Spawn* offset (weapons-fidelity ROLLER_SPAWN_BASE), as the
    // native Splat Roller does -- not from the drawn drum, which the swing
    // motion puts ~0.15-0.25 m above the floor at release and which ignored
    // SpawnPositionWidth (every Big Swig glob left one point, not a 1.9 m span).
    const swing=r.family==='roller'&&(key==='horizontal'||key==='vertical');
    if(swing){
      base.copy(a.pos);base.y+=1.05;
      constrainMuzzle(G.physics,base,rollerSpawnBase(a,muzzle));
      G.projectiles._aimFrom(a,muzzle,dir);
    }
    const volleyDepth=s.volleyScratchDepth||0;
    const volleys=(s.volleyScratchMaps||=[])[volleyDepth]||=new Map();
    const vecs=(s.volleyScratchVecs||=[])[volleyDepth]||={at:new THREE.Vector3(),direction:new THREE.Vector3(),birth:new THREE.Vector3(),aim:new THREE.Vector3()};
    const at=vecs.at.copy(muzzle), direction=vecs.direction.copy(dir), birth=vecs.birth, aimScratch=vecs.aim;
    // The sourced Slosher launch follows the camera yaw/pitch, not muzzle
    // convergence toward a separately computed reticle intersection.
    // Otherwise a downward 45-degree view may still fire almost horizontally
    // when the shared aimPoint is stale, occluded, or on nearby geometry.
    // Native Sloshers already use aimDir for their launch/shot-guide owner.
    // Retain the collision-safe muzzle and each unit's explicit rotation.
    // The native Roller owner, like Slosher, uses the admitted camera pitch.
    // Holding a stale/nearby world aimPoint must not flatten down-45° flicks.
    // Keep explicit per-unit pitch/yaw offsets below, and the safe muzzle.
    if((key==='slosh'||key==='horizontal'||key==='vertical'||key==='brush')&&
       a.aimDir?.lengthSq()>EPS)
      direction.copy(a.aimDir).normalize();
    // Damage sectors share the admitted central launch heading. Body facing
    // follows aim through a spring and can still lag at release; individual
    // fan pellets must not each redefine the center of the damage sector.
    const sectorYaw=key==='horizontal'?Math.atan2(direction.x,direction.z):null;
    // Mirrors the mature S3 Slosher cumulative firing-interval sweep:
    // the later Bloblobber bubbles are born 5F apart, but their four yaw
    // headings are resolved at admission from the last windup sample.
    // A post-release camera turn must not re-aim already committed bubbles.
    const hasSlosherSweep=key==='slosh'&&catalogSlosherHasSweptAim(weaponParam(r),r.sourceActor);
    let blobSweepOrder=0,blobSweepFrames=0;
    let baseAnglesReady=false,baseYaw,basePitch;
    const brushLeftToRight=key==='brush' && (s.swingCount%2===1);
    s.volleyScratchDepth=volleyDepth+1;
    try {
    group.Unit.forEach((u,j)=> {
      const desc=mode(r,key,j,charge);
      const count=(key==='brush'||key==='horizontal'||key==='vertical')
        ?catalogDepletedUnitCount(u,depleted):finite(u.BulletNum,1);
      // Dread Wringer's second slosh (Unit 1, UnitDelayFrame=8) re-samples the
      // player's live camera aim at its actual 8F release so sweeping mid-swing
      // aims the second volley independently, matching Splatoon 3.
      const liveUnitAim=key==='slosh'&&r.sourceActor==='WeaponSlosherDouble'&&j>0&&finite(u.UnitDelayFrame,0)>0
        ?{resolved:false,baseYaw:0,basePitch:0}:null;
      // Revalidate mutable source fields per pellet; only scaled descriptor
      // templates are cached, and the helper verifies its inputs before reuse.
      const depletionCache=depleted&&count>1?{}:null;
      for(let i=0;i<count;i++) {
        const groupKey=r.sourceActor==='WeaponSlosherBathtub'?j+':'+i:String(u.DamageParam?.GroupNum??0);
        let volley=volleys.get(groupKey);
        if(!volley){volley=volleyPool.length?volleyPool.pop():{hits:new Map(),id:0,cap:undefined,_pooled:true,_refs:0};volley.id=++s.shotSerial;volley.cap=undefined;volley._refs=0;volleys.set(groupKey,volley);}
        const velocity=key==='slosh'?finite(a.grounded?u.SpawnSpeedGround:u.SpawnSpeedAir,1):finite(u.SpawnSpeedBase,1);
        const sampledSpeed=velocity+(Math.random()*2-1)*finite(u.SpawnSpeedRandom,0);
        const speed=(key==='brush'||key==='horizontal'||key==='vertical')
          ?catalogDepletedUnitSpeed(u,i,depleted,sampledSpeed)*HZ
          :(sampledSpeed+finite(u.AfterOffsetSpawnSpeed,0)*i)*HZ;
        // Added horizontal Rollers share the mature owner's sourced fan width
        // and reuse this same speed sample for its calibrated scatter term.
        const wide=finite(u.SpawnWideDegree,0);
        const fan=r.family==='roller'&&key==='horizontal'
          ? rollerSpeedSwerveDegrees(u,i,count,sampledSpeed)
          : (count===1?0:lerp(-wide/2,wide/2,i/(count-1)));
        if(hasSlosherSweep){
          if(blobSweepOrder>0)blobSweepFrames+=finite(u.AfterOffsetDelayFrame,0);
          blobSweepOrder++;
        }
        // Source WeaponParam.FrameOffsetDegreeRate is a *multiplier* for
        // Slosher sweeping angles (Japanese S3 parameter verification Wiki).
        // Bloblobber overrides it to 0.3; other sourced Sloshers keep the
        // existing native policy. The 10-degree per-tick upper bound is
        // applied to the raw camera step before this actor-specific rate.
        const sweepParams=hasSlosherSweep?weaponParam(r):null;
        const yaw=catalogUnitYawBase(u,key,i,brushLeftToRight)+fan+
          (hasSlosherSweep&&!liveUnitAim
            ?bloblobberSweepOffset(s.bloblobberYawStep,blobSweepFrames,
              finite(sweepParams.FrameOffsetDegreeRate,1),
              finite(sweepParams.FrameOffsetMaxDegree,10))/RAD:0)+
          (key==='slosh'?catalogSlosherYawScatter(u,i):0);
        const pitch=key==='vertical'
          ?catalogRollerSourcePitch(u,i,true)
          :finite(u.SpawnRotateXDegree,finite(u.SpawnRotateXDegreeBase,0));
        if(!baseAnglesReady){baseYaw=Math.atan2(direction.x,direction.z);basePitch=Math.atan2(direction.y,Math.hypot(direction.x,direction.z));baseAnglesReady=true;}
        const shotYaw=baseYaw+yaw*RAD,shotPitch=basePitch+pitch*RAD;
        const sinYaw=Math.sin(shotYaw),cosPitch=Math.cos(shotPitch);
        const aim=(aimScratch||new THREE.Vector3()).set(sinYaw*cosPitch,Math.sin(shotPitch),Math.cos(shotYaw)*cosPitch);
        const d=catalogDepletedDescriptor(i===0?desc:{...desc,index:i},u,depleted,depletionCache);
        const sourceLiftRate=finite(u.AddSpawnSpeedYRateByXZ,finite(u.AddSpawnSpeedYRateBySpeed,0));
        // S3 AddSpawnSpeedYRateByXZ scales the HORIZONTAL launch component.
        // All sourced Sloshers, including Washtub/Explosher, share this law:
        // boosting by full 3D speed shifts downward pitches up and makes
        // near-vertical shots unnaturally flat. Retain the resolved lift for
        // the true-birth ground/air speed choice of delayed projectiles.
        const liftRate=key==='slosh'
          ?sourceLiftRate*Math.hypot(aim.x,aim.z):sourceLiftRate;
        birth.copy(at);
        if(swing){
          addRollerSpawnOffset(birth,a,u,i,count,key==='vertical');
          // A glob offset into a wall or below the floor starts at the obstruction.
          constrainMuzzle(G.physics,base,birth);
        }
        const p=spawn(a,r,d,aim,birth,{speed,delay:(finite(u.UnitDelayFrame,0)+i*finite(u.AfterOffsetDelayFrame,0))/HZ,
          index:i,volley,lift:speed*liftRate,depleted,sectorYaw});
        // Like the existing native Slosher owner, select ground/air speed at
        // each glob's actual birth. Retain the admitted direction, per-index
        // offset and speed draw; landing/falling does not reroll the volley.
        if(key==='slosh'&&p?.catalog?.birthPending){
          const sloshDir=(p._catalogSloshAim||=new THREE.Vector3()).copy(aim);
          p.catalog.birthPending.sloshLaunch={direction:sloshDir,sourceBaseSpeed:velocity,speed,liftRate,
            ...(liveUnitAim?{unitAimState:liveUnitAim,yawOffset:yaw,pitchOffset:pitch,sourceLiftRate}:{})};
          if(bodyOrigin)p.catalog.birthPending.originOffset=bodyOrigin;
        }
        // Vertical swing intermediate splashes ride the central Unit 0 glob, as on the native Splat Roller.
        if(r.family==='roller'&&key==='vertical'&&j===0&&i===0&&p&&!p.ghost)configureCatalogRollerFlight(p,group);
      }
    });
    } finally { for(const v of volleys.values())if(v._pooled&&v._refs===0&&volleyPool.length<64){v.hits.clear();volleyPool.push(v);}volleys.clear();s.volleyScratchDepth=volleyDepth; }
    if(r.family==='roller'&&(key==='vertical'||key==='horizontal'))paintCatalogRollerNearest(a,group);
    if(key==='brush')paintCatalogBrushNearest(a,group,s.brushNearestOrdinal);
    // Every added Slosher owns independent NearestParam ground paint in
    // 11.3.0, not just Bloblobber. The native Slosher owner already validates
    // paint-only radius, depth, authority and grounded state.
    if(key==='slosh'&&r.parameters.NearestParam)
      paintSlosherNearest(G,a,r.parameters,1,s.slosherNearestSerial=(s.slosherNearestSerial||0)+1);
    notify(a,r,at,direction,charge);
  }
  // Added Rollers (Dynamo, Carbon, Flingza, Big Swig) used to paint only where
  // each glob landed: the group-level SpawnSplash*/SplashPaintParam (vertical)
  // and SplashNearestParam (both swings) were never read, so a Dynamo vertical
  // swing left the floor from the feet to ~11.75 m dry while the native Splat
  // Roller covered it. Both now use the same sourced owners as the Splat Roller.
  function configureCatalogRollerFlight(p,group) {
    let spec=null;
    try{spec=rollerVerticalPaintSpec(group,1,1);}catch{return;}
    p.catalog.rollerFlight=ownDistanceFlightState({spec,distance:0,index:0,last:p.pos.clone(),sample:p.pos.clone(),
      direction:p.pos.clone(),wallSplash:null});
  }
  function paintCatalogBrushNearest(a,group,serial) {
    if(!catalogBrushNearestDue(group,serial)||a.remote||a.alive===false||a.grounded===false)return;
    const n=group.SplashNearestParam.SpawnParam,o=n?.Offset;
    if(!(n?.PaintWidthHalf>0)||!o)return;
    const ox=o.X,oy=o.Y,oz=o.Z;
    if(!Number.isFinite(ox)||!Number.isFinite(oy)||!Number.isFinite(oz))return;
    const yaw=a.yaw,fx=Math.sin(yaw),fz=Math.cos(yaw),rx=fz,rz=-fx;
    // The source's offset is yaw-local; begin a short query just above the
    // player's grounded feet. No fabricated turf under airborne flicks.
    base.set(a.pos.x+rx*o.X+fx*o.Z,a.pos.y+.25,a.pos.z+rz*o.X+fz*o.Z);
    const h=G.physics.raycast(base,down,Math.abs(o.Y)+.5,floorHit,true);
    if(h.hit&&h.normal.y>=.5)
      paint(a,h.point,n.PaintWidthHalf,finite(n.PaintDepthScale,1),null,h.face,mainInkFootprint(a.weapon));
  }
  function paintCatalogRollerNearest(a,group) {
    const n=group?.SplashNearestParam?.SpawnParam,o=n?.Offset;
    if(!n||!o||a.remote||a.alive===false)return;
    const height=n.MaxHeight,ox=o.X,oy=o.Y,oz=o.Z,width=n.PaintWidthHalf;
    if(!Number.isFinite(height)||!Number.isFinite(ox)||!Number.isFinite(oy)||!Number.isFinite(oz)||!Number.isFinite(width)||!(n.PaintWidthHalf>0))return;
    const yawX=a.yaw,fx=Math.sin(yawX),yawZ=a.yaw,fz=Math.cos(yawZ),rightYaw=a.yaw;
    const rx=Object.is(rightYaw,yawZ)?fz:Math.cos(rightYaw),backYaw=a.yaw,rz=-(Object.is(backYaw,yawX)?fx:Math.sin(backYaw));
    // SplashNearest's downward offset and MaxHeight bound the ground query, so a
    // high airborne swing paints nothing under the player (native foot-paint rule).
    const lift=Math.max(.65,n.MaxHeight);
    base.set(a.pos.x+rx*o.X+fx*o.Z,a.pos.y+lift,a.pos.z+rz*o.X+fz*o.Z);
    const h=G.physics.raycast(base,down,lift+Math.abs(o.Y),floorHit,true);
    if(h.hit&&h.normal.y>=.5)paint(a,h.point,n.PaintWidthHalf,1,null,h.face,mainInkFootprint(a.weapon));
  }
  function emitArrow(runner,r,charge) {
    const a=runner.a,p=r.parameters.spl__WeaponStringerParam,t=p.ShotParam||{}, frames=charge*chargeFrames(r), count=finite(t.ArrowNum,3);
    // Unlike damage/speed, ArrowAngleMax is the uncharged angle; Min is
    // the fully charged angle. The sparse Tri-Stringer zero is a local default.
    const degrees=stringerArrowDegrees(r,finite(t.ArrowAngleMax,8),
      finite(t.ArrowAngleMid,8),finite(t.ArrowAngleMin,0),frames);
    const desc=mode(r,'arrow',0,charge),s=state(runner),flight=addedFamilySplash(desc.b,r.family,s.arrowShotOrdinal||0);
    if(flight)Object.assign(desc,{splashDropSpec:flight.spec,splashFirst:flight.first,
      splashSpacing:flight.spacing,splashCount:flight.count,
      splashNearest:catalogSplashNearestSlot(desc.b.SplashSpawnParam,s.arrowShotOrdinal||0)});
    origin(a);const at=muzzle.clone(), direction=dir.clone();
    const tilt=state(runner).bowTilt*RAD;
    const right=new THREE.Vector3(direction.z,0,-direction.x);
    if(right.lengthSq()<EPS)right.set(1,0,0);else right.normalize();
    const up=new THREE.Vector3().crossVectors(direction,right).normalize();
    const spreadAxis=right.multiplyScalar(Math.cos(tilt)).addScaledVector(up,Math.sin(tilt));
    // Spawn copies these invocation-local vectors before publication.
    let aim,birth;
    for(let i=0;i<count;i++) {
      const off=(i-(count-1)/2)*degrees;
      (aim||=direction.clone()).copy(direction).multiplyScalar(Math.cos(off*RAD)).addScaledVector(spreadAxis,Math.sin(off*RAD));
      (birth||=at.clone()).copy(at).addScaledVector(spreadAxis,(i-(count-1)/2)*finite(t.ArrowMargin,0));
      // Separated nocks must obey the same muzzle obstruction guard.
      constrainMuzzle(G.physics,at,birth);
      spawn(a,r,desc,aim,birth,{index:i,bowTilt:s.bowTilt});
    }
    // Stringer's sourced nearest footprint was never connected: all arrows
    // only carried the staggered intermediate plan. Paint once per admitted
    // grounded volley, using WidthHalfNearest (or the shared WidthHalf).
    // This short support query cannot project ink down from an airborne shot.
    if(a.grounded&&!a.remote&&a.alive!==false){
      base.copy(a.pos);base.y+=.15;
      const h=G.physics.raycast(base,down,.4,floorHit,true),q=desc.b.SplashPaintParam;
      if(h.hit&&h.normal.y>=.5)paint(a,h.point,finite(q?.WidthHalfNearest,q?.WidthHalf),1,null,h.face,mainInkFootprint(r));
    }
    s.arrowShotOrdinal=(s.arrowShotOrdinal||0)+1;
    notify(a,r,at,direction,charge);
  }
  function emitPellets(runner,r) {
    const a=runner.a,s=state(runner),p=r.parameters.spl__BulletShelterShotgunParam;
    origin(a);const at=muzzle.clone(),direction=dir.clone(),volley={hits:new Map(),id:++s.shotSerial,cap:p.DamageEffectiveTotalMax/10};
    const right=new THREE.Vector3(direction.z,0,-direction.x).normalize();
    const up=new THREE.Vector3().crossVectors(direction,right).normalize();
    const plan=brellaSplashPlan(p),flight=plan?{plan,nodes:[],next:0,direction:direction.clone(),seed:Math.random()}:null;
    p.GroupParams.forEach((g,j)=> {
      const count=finite(g.TotalNum,1),d=mode(r,'pellet',j);
      for(let i=0;i<count;i++) {
        const az=2*Math.PI*i/count+finite(g.AddDegree,0)*RAD,cos=Math.cos(az),sin=Math.sin(az);
        const birth=at.clone().addScaledVector(right,cos*finite(g.HorizontalOffset,0))
          .addScaledVector(up,sin*finite(g.VerticalOffset,0));
        constrainMuzzle(G.physics,at,birth);
        // Sparse shotgun groups inherit the volley centre speed, not 1 DU/F.
        const speed=brellaPelletSpeed(g,p.GroupParams[0].MoveParam.SpawnSpeed)*HZ;
        const round=spawn(a,r,d,angle(direction,cos*finite(g.HorizontalDegree,0),sin*finite(g.VerticalDegree,0)),birth,{index:i,volley,speed});
        if(flight){const node={volley:flight,distance:0,ended:false,samples:new Map()};flight.nodes.push(node);round.catalog.brellaFlight=node;}
      }
    });notify(a,r,at,direction);
  }
  function damageBands(bands,distance) {
    if (!bands?.length) return 0;
    if (distance<=bands[0].Distance) return bands[0].Damage/10;
    for(let i=1;i<bands.length;i++)if(distance<=bands[i].Distance) {
      const a=bands[i-1],b=bands[i];return lerp(a.Damage,b.Damage,clamp((distance-a.Distance)/(b.Distance-a.Distance)))/10;
    }return 0;
  }
  function explosion(system,p,descriptor,skip=null,contact=null) {
    const bands=descriptor?.DistanceDamage||[];
    let radius=0;for(const band of bands)radius=Math.max(radius,band.Distance);
    const probe=deviceProbes.get(p);
    if(probe){
      const center=p.pos.clone();if(p.catalog.r.family==='stringer')center.y+=finite(descriptor?.DamageOffsetY,0);
      const area={...p,type:'area'},cause=catalogueAttackRow(area),damageAt=d=>damageBands(bands,d);
      for(const target of [...system._s3SubObjects||[],...system._s3AllSpecialObjects||[],...(system.nativeSprinklerDeviceTargets?.()||[])]){
        const damage=system.nativeSubDeviceAreaContact?.(area,target,center,radius,damageAt)
          ??system.nativeSpecialDeviceAreaContact?.(area,target,center,radius,damageAt);
        if(Number.isFinite(damage)&&damage>0){
          const contact={target,damage,projectile:area,cause};probe.contacts.push(contact);
          if(target===probe.target)probe.result=contact;
        }
      }
      return;
    }
    if(p.ghost){
      // Replicated frozen arrows retain their visible fuse and burst, while
      // damage and paint remain exclusively owned by the originating client.
      if(p.catalog.r.family==='stringer'){
        G.fx?.explosion(p.pos,p.owner.color,radius);
        emit('weapon:impact',{actor:p.owner,weapon:p.wid,pos:p.pos.clone(),normal:down.clone().negate(),team:p.team,kind:'burst',radius});
      }
      return;
    }
    const bpWrap=p.catalog.r.parameters.BlastParam;
    let paintRadius=finite(descriptor?.PaintRadius,0)||finite(p.catalog.descriptor.b.BlasterBurstParam?.SplashDropPaintRadius,0);
    if(bpWrap?.BlastParam===descriptor&&Number.isFinite(bpWrap.PaintRadiusNear)&&Number.isFinite(bpWrap.PaintRadiusFar)){
      const distXZ=Math.hypot(p.pos.x-p.start.x,p.pos.z-p.start.z);
      const dn=finite(bpWrap.DistanceNear,0),df=finite(bpWrap.DistanceFar,dn);
      const t=df>dn?clamp((distXZ-dn)/(df-dn)):0;
      paintRadius=lerp(bpWrap.PaintRadiusNear,bpWrap.PaintRadiusFar,t);
    }
    if(p.catalog.r.family==='blaster'){
      paintCatalogBlasterBurst(G,p,skip!==null||contact!==null,contact);
    }else{
    const inkDirection=p.catalog.inkDirection||p.vel.clone().setY(0).normalize();
    if(p.catalog.r.family==='stringer'){
      // A lodged arrow may be on a wall. A downward-only floor probe discarded
      // its detonation paint there; use the explicit blast centre offset and
      // the existing multi-surface sphere footprint, including nearby floor.
      const centre=p.pos.clone();centre.y+=finite(descriptor?.PaintOffsetY,0);
      paint(p.owner,centre,paintRadius,1,inkDirection,-1,mainInkBurstFootprint(p.catalog.r));
    }else floorPaint(p.owner,p.pos,paintRadius,1,inkDirection,mainInkBurstFootprint(p.catalog.r));
    }
    // Damage and paint offsets are separate source fields. Use the same damage
    // centre for distance, occlusion and every damage recipient; moving p.pos
    // would also move the lodged bolt and its impact/presentation position.
    const damageCentre=p.catalog.r.family==='stringer'?p.pos.clone():p.pos;
    if(p.catalog.r.family==='stringer')damageCentre.y+=finite(descriptor?.DamageOffsetY,0);
    const area={...p,type:'area'},cause=catalogueAttackRow(area);
    const damageAt=d=>damageBands(bands,d);
    // Contact bursts are smaller and half as strong against players. Match
    // the native Blaster's established compressed-band/0.1 HP model; exact
    // retail interior interpolation remains unverified. Object/boss damage
    // retains its independent owner, as in the native implementation.
    const reduced=p.catalog.r.family==='blaster'&&(skip!==null||contact!==null);
    const playerRadiusRate=reduced?finite(p.catalog.descriptor.b.BlasterBurstParam?.ShotCollisionHitRadiusRate,1):1;
    const playerRadius=radius*playerRadiusRate;
    for(const a of G.actors||[])if(a.alive&&a.team!==p.team){
      if(a===skip)continue;
      base.copy(a.pos);base.y+=.7;const distance=base.distanceTo(damageCentre);
      if(distance>playerRadius||!G.physics.los(damageCentre,base))continue;
      const raw=damageBands(bands,distance/playerRadiusRate);
      const damage=reduced?Math.floor((raw*.5+EPS)*10)/10:raw;if(damage>0)withObjectDamageCause(area,()=>withBlasterSplashHit(p.owner,()=>system.applyHit(p.owner,a,damage,p.wid)));
    }
    system.s3DamageSubObjects?.(area,damageCentre,radius,damageAt,cause);
    system.s3DamageSpecialObjects?.(area,damageCentre,radius,damageAt,cause);
    G.boss?.splash(p.owner,damageCentre,radius,bands[0]?.Damage/10||0,0,p.wid);
    G.fx?.explosion(p.pos,p.owner.color,radius);
    emit('weapon:impact',{actor:p.owner,weapon:p.wid,pos:p.pos.clone(),normal:down.clone().negate(),team:p.team,kind:'burst',radius});
  }

  function impactDamage(p,a,impactT=1) {
    const {r,descriptor:d,volley}=p.catalog;
    if((r.family==='roller'||r.family==='brush')&&!catalogFieldUnitCanDamage(d.packet))return 0;
    let amount=d.damage,damage=d.d,frames=Math.floor((p.age-DT+DT*clamp(impactT))*HZ+EPS);
    // Source-tagged Roller/Brush groups keep independent age falloff,
    // damage sectors and paint-only/depleted unit rates.
    if(r.family==='roller'||r.family==='brush'){
      const sourced=catalogFlickSourceDamage(damage,d.packet,d.key,frames,p.pos,p.start,
        p.catalog.sectorYaw,d.depleted===true);
      if(sourced!==null)amount=sourced;
    }
    if(damage.ReduceStartFrame!=null)amount=lerp(amount*10,finite(damage.ValueMin,amount*10),
      clamp((frames-damage.ReduceStartFrame)/(finite(damage.ReduceEndFrame,40)-damage.ReduceStartFrame)))/10;
    if(damage.ReduceStartFallDistance!=null)amount=lerp(damage.ValueMax,damage.ValueMin,
      clamp((Math.max(0,p.start.y-p.pos.y)-damage.ReduceStartFallDistance)/(damage.ReduceEndFallDistance-damage.ReduceStartFallDistance)))/10;
    if(damage.Inside&&r.family!=='roller'&&r.family!=='brush'){
      const b=damage.Inside,dist=p.start.distanceTo(p.pos);
      amount=insideDamageAt(b,dist);
    }
    if (volley) {
      const used=volley.hits.get(a)||0;
      const cap=volley.cap??amount;
      amount=volley.cap!=null?Math.min(amount,Math.max(0,cap-used)):Math.max(0,amount-used);
      volley.hits.set(a,used+amount);
    }
    return Math.max(0,amount);
  }
  function impactPaint(p,hitNormal=null,hitPoint=p.pos) {
    const d=p.catalog.descriptor;
    const q=(d.key==='slosh'&&p.catalog.index>0&&d.b.AfterPaintParam)?d.b.AfterPaintParam:(d.b.PaintParam||{});
    const distance=Math.hypot(p.pos.x-p.start.x,p.pos.z-p.start.z);
    const near=finite(q.WidthHalfNear,d.radius),far=finite(q.WidthHalfFar,near);
    const brush=p.catalog.r.family==='brush';
    const middle=finite(q.WidthHalfMiddle,near),nearDistance=finite(q.DistanceXZNear,brush?finite(q.DistanceNear,1.1):finite(q.DistanceMiddle,1.1));
    const farDistance=finite(q.DistanceXZFar,brush?finite(q.DistanceFar,20):20),t=clamp((distance-nearDistance)/Math.max(EPS,farDistance-nearDistance));
    let width=q.WidthHalfNear!=null?lerp(distance<=nearDistance?near:middle,far,t):d.radius;
    const fall=clamp((Math.max(0,p.start.y-p.pos.y)-finite(q.ScaleStartFallDistance,1.5))/Math.max(EPS,finite(q.ScaleEndFallDistance,12)-finite(q.ScaleStartFallDistance,1.5)));
    const factor=lerp(1,finite(q.WidthDepthScaleFall,1),fall);
    width*=factor;
    let depth=lerp(finite(q.DepthScaleNear,d.depth),finite(q.DepthScaleFar,d.depth),t)*factor;
    if(q.PaintDegreeMax>0&&Number.isFinite(q.DepthScaleMin)&&Number.isFinite(q.DepthScaleMax)){
      const speed=p.vel.length();
      if(speed>EPS){
        const sinA=hitNormal?Math.abs(p.vel.dot(hitNormal))/speed:Math.abs(p.vel.y)/speed;
        const deg=Math.asin(clamp(sinA,0,1))*180/Math.PI;
        depth=lerp(q.DepthScaleMax,q.DepthScaleMin,clamp(deg/q.PaintDegreeMax,0,1))*factor;
      }
    }
    // Shooter PaintParam uses DegreeUseDepthScale* (often sparse/defaulted),
    // not the unrelated PaintDegreeMax field used by the generic path above.
    // Restrict this correction to source-backed floor impacts, preserving
    // other weapon families, wall stamps, width, flight and splash counts.
    if(p.catalog.r.family==='shooter'&&hitNormal?.y>=.5){
      const speed=p.vel.length();
      if(speed>EPS){
        const angle=Math.asin(clamp(Math.abs(p.vel.dot(hitNormal))/speed))*180/Math.PI;
        const height=Math.max(0,(p.catalog.peakY??p.start.y)-hitPoint.y);
        const corrected=catalogShooterFloorDepth(q,angle,p.catalog.phase,height);
        if(corrected!==null)depth=corrected*factor;
      }
    }
    const out=p.catalog.impactFootprint||=( {width:0,depth:0} );
    out.width=width;out.depth=depth;return out;
  }
  function collisionRadius(c,what,frames,index=0,bounces=0) {
    const field=what==='Field',player=what==='Player';
    const init=finite(c[field?'InitRadiusForField':player?'InitRadiusForPlayer':'InitRadiusFor'+what],.2)+finite(c[field?'AfterOffsetInitRadiusForField':player?'AfterOffsetInitRadiusForPlayer':'AfterOffsetInitRadiusFor'+what],0)*index;
    const end=finite(c[field?'EndRadiusForField':player?'EndRadiusForPlayer':'EndRadiusFor'+what],init)+finite(c[field?'AfterOffsetEndRadiusForField':player?'AfterOffsetEndRadiusForPlayer':'AfterOffsetEndRadiusFor'+what],0)*index;
    const radius=Math.max(0,lerp(init,end,clamp(frames/Math.max(1,finite(c[field?'ChangeFrameForField':player?'ChangeFrameForPlayer':'ChangeFrameFor'+what],0)))));
    return bounces===0 ? radius : radius*catalogBubbleRadiusScale(bounces);
  }
  function lobes(p){
    const s=p.catalog,c=s.descriptor.c,params=c.ParamArray||(s.singleLobeParams||=[c]),offsets=c.OffsetArray||EMPTY_LOBE_OFFSETS;
    if(!s.lobes){
      const scratch=s.collisionScratch||=collisionScratch(p),out=scratch.active;
      for(let i=0;i<params.length;i++){
        const q=scratch.capacity[i]||=( {from:new THREE.Vector3(),to:new THREE.Vector3(),hit:new Hit(),paintSeed:null} );
        q.paintSeed=null;q.stop=Infinity;q.hit.hit=false;q.hit.block=q.hit.face=-1;
        out[i]=q;
      }
      out.length=params.length;s.lobes=out;
    }
    // Missing offsets are exact zero displacements. Keep the original path
    // for signed-zero/nonfinite inputs, whose IEEE-754 additions can differ.
    if(!c.OffsetArray && Number.isFinite(p.vel.x) && Number.isFinite(p.vel.z) &&
      Number.isFinite(p.prev.x)&&Number.isFinite(p.prev.y)&&Number.isFinite(p.prev.z)&&
      Number.isFinite(p.pos.x)&&Number.isFinite(p.pos.y)&&Number.isFinite(p.pos.z)&&
      !Object.is(p.prev.x,-0)&&!Object.is(p.prev.y,-0)&&!Object.is(p.prev.z,-0)&&
      !Object.is(p.pos.x,-0)&&!Object.is(p.pos.y,-0)&&!Object.is(p.pos.z,-0)){
      for(let i=0;i<params.length;i++){const q=s.lobes[i];q.from.copy(p.prev);q.to.copy(p.pos);q.param=params[i];}
      return s.lobes;
    }
    const yaw=Math.atan2(p.vel.x,p.vel.z),cy=Math.cos(yaw),sy=Math.sin(yaw);
    for(let i=0;i<params.length;i++){
      const q=s.lobes[i],v=offsets[i]||EMPTY_LOBE_OFFSET,x=finite(v.X,0),y=finite(v.Y,0),z=finite(v.Z,0);
      const ox=x*cy+z*sy,oz=-x*sy+z*cy;
      q.from.set(p.prev.x+ox,p.prev.y+y,p.prev.z+oz);
      q.to.set(p.pos.x+ox,p.pos.y+y,p.pos.z+oz);q.param=params[i];
    }return s.lobes;
  }
  function spiralContactClear(p,q,actor,t,motion,fraction){
    const s=p.catalog;
    // Machine's outer, damage-only units have no terrain radius. A clear
    // central flight path therefore cannot establish visibility to a victim
    // beside it. Test lateral cover at the actual swept capsule contact.
    if(s.r.sourceActor!=='WeaponSlosherLauncher'||s.descriptor.unit===0)return true;
    const c=s.spiralCover||(s.spiralCover={from:new THREE.Vector3(),to:new THREE.Vector3(),hit:new Hit()});
    c.from.lerpVectors(q.from,q.to,t);
    const radius=hurtboxRadius(actor,PLAYER),height=hurtboxHeight(actor,PLAYER);
    const at=t*fraction;
    const x=motion?lerp(motion.x0,actor.pos.x,at):actor.pos.x;
    const y=motion?lerp(motion.y0,actor.pos.y,at):actor.pos.y;
    const z=motion?lerp(motion.z0,actor.pos.z,at):actor.pos.z;
    c.to.set(x,clamp(c.from.y,y+radius,y+Math.max(radius,height-radius)),z);
    const distance=c.from.distanceTo(c.to);
    if(distance<=radius+EPS)return true;
    // End at the nearest capsule surface, rather than at the feet or centre:
    // a low obstacle must not hide an exposed upper-body contact.
    c.to.lerp(c.from,radius/distance);
    return !G.physics.segment(c.from,c.to,c.hit,true).hit;
  }
  function advance(p,presentation=true) {
    const s=p.catalog,d=s.descriptor,m=d.m;
    p.prev.copy(p.pos);p.age+=DT;
    if (s.stuck) return;
    if (p.age*HZ>finite(m.GoStraightToBrakeStateFrame,4)+EPS && s.r.family!=='charger') {
      if(s.phase===0) {
        const cap=m.GoStraightStateEndMaxSpeed;
        if(cap!=null){const length=p.vel.length();if(length>cap*HZ)p.vel.multiplyScalar(1/(length||1)).multiplyScalar(cap*HZ);}
        s.phase=1;
      }
      const free=s.phase===2;
      const drag=free?finite(m.FreeAirResist,defaults.freeDragPerFrame):finite(m.BrakeAirResist,defaults.brakeDragPerFrame);
      const grav=free?finite(m.FreeGravity,defaults.freeGravity/(HZ*HZ)):finite(m.BrakeGravity,defaults.brakeGravity/(HZ*HZ));
      p.vel.multiplyScalar(1-drag);p.vel.y-=grav*HZ;
      if(!free&&(m.BrakeToFreeStateFrame!=null && p.age*HZ-finite(m.GoStraightToBrakeStateFrame,4)>=m.BrakeToFreeStateFrame ||
        Math.hypot(p.vel.x,p.vel.z)<=finite(m.BrakeToFreeVelocityXZ,defaults.brakeToFreeVelocityXZ/HZ)*HZ &&
        p.vel.y<=finite(m.BrakeToFreeVelocityY,defaults.brakeToFreeVelocityY/HZ)*HZ))s.phase=2;
    }
    const before=s.travel;
    p.pos.addScaledVector(p.vel,DT);
    if(presentation)updateCatalogVisual(p);
    let distance=p.prev.distanceTo(p.pos);
    s.travel+=distance;
    if(s.travel>s.range) { const f=clamp((s.range-before)/(s.travel-before));p.pos.lerpVectors(p.prev,p.pos,f);s.travel=s.range;distance=p.prev.distanceTo(p.pos); }
    if(s.r.family==='shooter')s.peakY=Math.max(s.peakY??p.start.y,p.prev.y,p.pos.y);
    return distance;
  }
  // Decode all native catalogue projectile modes. The complete private
  // collision state lets the receiver use the actual lobe/bounce/fuse owner.
  P.restoreCrabletCatalogProbe=function(p,a,e){
    const r=RECORDS.get(e[4]);
    if(!r||r.legacy)return p;
    const meta=e[27]?.s3Catalog;
    if(!Array.isArray(meta)||meta.length!==5||meta[0]!==1||
      !GHOST_CATALOG_SHOT_MODES.includes(meta[1])||!Number.isSafeInteger(meta[2])||
      meta[2]<0||meta[2]>=30||!Number.isFinite(meta[3])||meta[3]<0||meta[3]>1)return null;
    try{
      const source=mode(r,meta[1],meta[2],meta[3]),d=catalogDepletedDescriptor(source,source.packet,
        e[27]?.s3CatalogDepleted===true&&(r.family==='roller'||r.family==='brush'));
      const scratch=collisionScratch(p);p.damage=d.damage;
      p.catalog={r,_rPlain:r,splashDir:splashDirScratch,descriptor:d,travel:0,index:Math.max(0,finite(meta[4],0)),phase:0,
        stuck:false,fuse:0,carry:0,range:d.range,bounces:0,groundBounces:0,
        hit:scratch.hit,seen:scratch.seen,collisionScratch:scratch};
      return p;
    }catch{return null;}
  };
  P.catalogDeviceProbeDamage=(p,target,fraction)=>impactDamage(p,target,fraction);
  P.stepCrabletCatalogProbe=function(p){
    const s=p.catalog,d=s.descriptor;
    const field0=collisionRadius(d.c,'Field',p.age*HZ,s.index,0);
    advance(p,false);
    return {field0,field1:collisionRadius(d.c,'Field',p.age*HZ,s.index,0),
      pad:collisionRadius(d.c,'Player',p.age*HZ,s.index,0),done:p.pos.y<PLAYER.waterY-1.8};
  };
  // Read-only HUD prediction shares these exact catalogue motion owners.
  installCatalogBlasterGuide(api, { mode, advance, collisionRadius,
    applyPlayerVelocity: applyCatalogPlayerVelocity, defaults });
  function finishContact(system,p,h) {
    const s=p.catalog,d=s.descriptor,r=s.r;
    if(p.ghost&&!deviceProbes.has(p)&&r.sourceActor!=='WeaponSlosherBathtub'&&d.key!=='arrow')return true;
    const at=h.point||p.pos;
    if(startCatalogWallDrop(system,p,h,CATALOG_WALL_DROP[r.id]))return true;
    if(r.family==='blaster'){p.pos.copy(at);explosion(system,p,d.b.BlastParam,null,h);return true;}
    if(d.key==='arrow') {
      const det=d.b.DetonationParam,frames=d.charge*chargeFrames(r);
      // The common parameter struct also contains a DetonationParam for LACT,
      // but that actor has no frozen/explosive shots, at any charge level.
      // Nintendo capability, also documented by audio/s3-articulation.mjs:
      // https://www.nintendo.com/jp/switch/av5ja/weapon/index.html
      if(r.sourceActor!=='WeaponStringerShort'&&det&&(d.charge+EPS>=1||det.IsExplosiveBoltMidCharge&&frames+EPS>=finite(chargeParam(r).ChargeFrameMidCharge,30))) {
        // Lodging and detonation are separate paint events. Previously the
        // early return discarded the charge-dependent arrow impact entirely.
        const inkDirection=p.vel.clone().setY(0).normalize();
        if(!p.ghost){
          const footprint=impactPaint(p);
          paint(p.owner,at,footprint.width,footprint.depth,inkDirection,h.face,mainInkFootprint(r));
        }
        s.inkDirection=inkDirection;
        s.stuck=true;s.fuse=finite(det.DetonationFrame,45)/HZ;p.pos.copy(at);p.vel.set(0,0,0);p.life=p.age+s.fuse+DT;
        // The birth packet's flight lifetime precedes lodging. Allow this
        // bounded source fuse when impact is near the end of a remote flight.
        if(p.ghost&&Number.isFinite(p._netMaxSteps))p._netMaxSteps=Math.max(p._netMaxSteps,(p._netSteps||0)+Math.ceil(s.fuse*HZ)+2);
        return false;
      }
    }
    if(r.parameters.BlastParam?.BlastParam){p.pos.copy(at);explosion(system,p,r.parameters.BlastParam.BlastParam);return true;}
    // The rounded collision normal can point upward at a wall's edge.
    // Use the underlying stage face for the *floor count* while preserving
    // the original geometric normal for the bounce direction.
    const bubbleFaceY=r.sourceActor==='WeaponSlosherBathtub'
      ?catalogBubbleSurfaceNormalY(h,G.physics?.level):null;
    if(bubbleFaceY!==null&&h.normal&&catalogBubbleCanBounce(s.groundBounces,bubbleFaceY)) {
      const ground=bubbleFaceY>.35;
      const bounceRows=r.parameters.BounceGroupParam.BounceParam;
      // A bullet's source record and ordinal do not change between contacts.
      // Invalidate when the source array or unit is replaced; use the selected
      // row by reference so changes to its numeric fields remain observable.
      if(s._bounceRows!==bounceRows||s._bounceUnit!==d.unit||!s._bounceParam){
        s._bounceRows=bounceRows;s._bounceUnit=d.unit;
        s._bounceParam=bounceRows.find(b=>(b.UnitOrderNum??0)===d.unit)||{};
      }
      const bp=s._bounceParam;
      // Keep the established paint owner and footprint untouched (lane ③).
      // The source's first-bounce footprint decays by 15% on each later contact.
      // Retain the existing single paint owner and do not duplicate paint events.
      const bounceRadius=(finite(bp.PaintRadiusFirstBounce,d.radius)+finite(bp.AfterOffsetPaintRadiusFirstBnce,0)*s.index)*Math.pow(.85,s.bounces);
      if(!p.ghost)paint(p.owner,at,bounceRadius,1,null,-1,mainInkFootprint(r));
      // Ground bounce begins only when the sourced small FIELD *core* reaches
      // the terrain. Offsetting by the grown radius put the bubble far above
      // the surface, then its next impact happened prematurely on the grown
      // envelope; short downward throws spent all three contacts near the
      // muzzle. Walls continue using the full grown collision envelope.
      const nextScale=s.bounces+1;
      const reboundRadius=ground
        ?collisionRadius(d.c,'Field',0,s.index,nextScale)
        :collisionRadius(d.c,'Field',p.age*HZ,s.index,nextScale);
      const clearance=catalogReboundSeparation(reboundRadius);
      p.pos.copy(at).addScaledVector(h.normal,clearance);
      p.vel.reflect(h.normal);
      if(!ground)p.vel.multiplyScalar(.8); // sourced wall reflection, no wall-bounce cap
      if(!p.ghost&&(p.owner?.isLocal||!G.camera?.position||G.camera.position.distanceToSquared(at)<625))
        G.fx?.burst(at,h.normal,p.owner.color,{count:5,speed:1.8,size:.09,spread:.8,paint:false});
      // Source group 1 sets BounceAfterMaxSpeed=.35. Limit the rebound's
      // NORMAL speed rather than shrinking its forward/tangential component.
      // The old total-vector clamp discarded ~30% of horizontal velocity for
      // downward 45-degree shots, making later bubbles die around 12 m while
      // the first reached 20 m on the same flat floor. Keep the sourced .35
      // ceiling and the wall's independently sourced exact x.8 response.
      // S3 native conditional semantics remain to be checked with retail traces.
      if(ground&&bp.BounceAfterMaxSpeed!=null)
        catalogBubbleLimitGroundNormalSpeed(p.vel,h.normal,bp.BounceAfterMaxSpeed,HZ);
      s.bounces++;if(ground)s.groundBounces++;
      updateCatalogVisual(p);return false;
    }
    if(p.ghost)return true;
    const footprint=impactPaint(p,h.normal,at);
    paint(p.owner,at,footprint.width,footprint.depth,_impactHorizDir.copy(p.vel).setY(0).normalize(),h.face,mainInkFootprint(r));
    if((r.family==='roller'||r.family==='brush'||r.family==='slosher')&&
       (p.owner?.isLocal||!G.camera?.position||G.camera.position.distanceToSquared(at)<625))
      G.fx?.burst(at,h.normal||down,p.owner.color,{count:r.family==='roller'?12:9,speed:2.5,
        size:r.family==='roller'?.14:.11,spread:1.2,paint:false});
    return true;
  }
  const recycle=P._recycle;
  P._recycle=function(p,...args){
    const v=p.catalog?.volley;
    if(v?._pooled&&--v._refs===0){v.hits.clear();if(volleyPool.length<64)volleyPool.push(v);}
    const scratch=p._catalogCollisionScratch;
    if(scratch){scratch.seen.clear();scratch.active.length=0;for(const q of scratch.capacity){q.param=null;q.paintSeed=null;}}
    p.catalog=null;p.catalogVisual=null;
    return recycle.call(this,p,...args);
  };
  P._new=function(){const p=fresh.apply(this,arguments);p.catalog=null;p.catalogVisual=null;return p;};
  function applyPlayerContact(system,p,target,t){
    const s=p.catalog,d=s.descriptor;
    if(p.ghost||target.team===p.team)return;
    const amount=impactDamage(p,target,t);if(!(amount>0))return;
    const owner=p.owner,previous=owner._sourceChargerAudioHit;
    if(s.r.family==='charger')owner._sourceChargerAudioHit={chargerDirect:true,charge:d.charge};
    try{withObjectDamageCause(p,()=>withProjectileHitGeometry(system,p.prev,p.pos,Math.max(0,finite(p.size,.1)),()=>system.applyHit(owner,target,amount,p.wid)));}
    finally{if(s.r.family==='charger')owner._sourceChargerAudioHit=previous;}
  }
  const nativeCatalogStep=P._step=function(p,dt){
    if(!p.catalog)return step.call(this,p,dt);
    const piercingState=p.catalog;let piercingLease=null;
    try {
    if(!releaseCatalogBirth(this,p,G))return true;
    const s=p.catalog,d=s.descriptor,deviceProbe=deviceProbes.get(p);
    const unitCanDamage=(s.r.family!=='roller'&&s.r.family!=='brush')||catalogFieldUnitCanDamage(d.packet);
    // Only an admitted complete fixed step shares the actor's motion window.
    const coherentTick=!p.ghost&&Math.abs(dt-DT)<=EPS&&s.carry<=EPS;
    s.carry+=dt;
    while(s.carry+EPS>=DT){
      s.carry=Math.max(0,s.carry-DT);
      if(s.stuck){s.fuse-=DT;if(s.fuse<=EPS){explosion(this,p,d.b.DetonationParam.BlastParam);return true;}continue;}
      const travelBefore=s.travel;
      if(!deviceProbe)this.projectileVisuals?.beginPhysicsStep(p);
      const len=advance(p,!deviceProbe);
      // The effective segment may be range-clipped inside this fixed tick.
      let motionFraction=1;
      if(coherentTick){const fullDistance=p.vel.length()*DT;motionFraction=fullDistance>EPS?Math.min(1,len/fullDistance):1;}
      const splashBefore=d.splashHorizontal?s.splashTravel:travelBefore;
      const splashLength=d.splashHorizontal?Math.hypot(p.pos.x-p.prev.x,p.pos.z-p.prev.z):len;
      if(d.splashHorizontal)s.splashTravel+=splashLength;
      if(!deviceProbe)this.projectileVisuals?.recordPhysicsPoint(p,p.age-DT);
      const shapes=lobes(p);
      const bounceScale=s.r.sourceActor==='WeaponSlosherBathtub'?s.bounces:0;
      let world=s.hit;world.hit=false;
      // Added Rollers/Sloshers share the native glob graze rule (weapons-fidelity GLOB_GRAZE):
      // any contact of the grown sphere is re-tested with the unit's sourced initial Field radius.
      const bubble=s.r.sourceActor==='WeaponSlosherBathtub';
      const graze=(s.r.family==='roller'||s.r.family==='slosher')&&!bubble;
      // A multi-lobe round (Splatana waves) ends only when its sourced CoreIndex
      // lobe reaches terrain. An outer lobe that meets a wall, pillar or the floor
      // splashes there and removes its outward wing; inner/opposite lobes fly on. q.stop is
      // the fraction of this step a lobe still exists for (-1: already gone).
      const coreLobe=shapes.length>1?Math.max(0,Math.min(shapes.length-1,Math.round(finite(d.c.CoreIndex,0)))):0;
      for(let i=0;i<shapes.length;i++){
        const q=shapes[i];
        if(s.lobeGone?.[i]){q.stop=q.terrainStop=-1;continue;}
        q.stop=q.terrainStop=Infinity;
        const f0=collisionRadius(q.param,'Field',(p.age-DT)*HZ,s.index,bounceScale),f1=collisionRadius(q.param,'Field',p.age*HZ,s.index,bounceScale);
        let candidate=sweptWorldHit(G.physics,q.from,q.to,f0,f1,q.hit,true);
        if(candidate.hit && (graze || bubble && catalogBubbleSurfaceNormalY(candidate,G.physics?.level)>.35)){
          const core=collisionRadius(q.param,'Field',0,s.index,bounceScale);
          // The first step grows from the core radius itself (f0 === core), so
          // compare with the largest swept radius: a level swing born near the
          // floor must not end on its first step when only its edge touched.
          if(core<Math.max(f0,f1)){
            const touch=s.grazeTouch||(s.grazeTouch={point:candidate.point.clone(),normal:candidate.normal.clone()});
            touch.point.copy(candidate.point);touch.normal.copy(candidate.normal);const face=candidate.face;
            candidate=sweptWorldHit(G.physics,q.from,q.to,core,core,q.hit,true);
            // The grazed part splashes where it touched; the rest of the glob flies on.
            if(!candidate.hit && graze)globGrazePaint(G,p,touch.point,touch.normal,f1,face);
          }
        }
        if(!candidate.hit)continue;
        if(i!==coreLobe){
          q.stop=q.terrainStop=candidate.dist/Math.max(EPS,len);
          // Keep the existing candidate-order seed budget, including a later
          // rejected contact. Reserving here avoids shifting subsequent shots;
          // only the reached contact may commit paint or retire the lobe.
          q.paintSeed=!p.ghost&&p.owner&&!p.owner.remote&&f1>0?Math.random():null;
          continue;
        }
        if(!world.hit||candidate.dist<world.dist)world=candidate;
      }
      // Splatana lobes form two ordered wings around CoreIndex. Losing an
      // inner lobe also removes every outward lobe on that side, at the same
      // swept time, even when its own path misses terrain. Do this before
      // Actor admission; only the lobe that actually touches terrain paints.
      // https://wikiwiki.jp/splatoon3mix/ブキ/ワイパー属
      if(s.r.family==='splatana'&&shapes.length>1)for(let side=-1;side<=1;side+=2){
        let cutoff=Infinity;
        for(let i=coreLobe+side;i>=0&&i<shapes.length;i+=side){
          const q=shapes[i];cutoff=Math.min(cutoff,q.stop);q.stop=cutoff;
        }
      }
      let stop=world.hit?world.dist/Math.max(EPS,len):Infinity,target=null,boss=null,defense=unitCanDamage?this.kitDefenseCandidate?.(p):null;
      if(defense&&defense.distance/Math.max(EPS,len)<stop)stop=defense.distance/Math.max(EPS,len);
      else defense=null;
      const piercing=s.r.family==='charger'&&d.charge+EPS>=1&&d.m.ThroughFullCharge!==false;
      const pierced=piercing?(s.piercingHits||=[]):null;
      if(pierced)pierced.length=0;
      // Math.max's -Infinity for an empty list and NaN propagation are kept.
      let pr1=-Infinity;
      let segBoundsReady=false,segMinX=0,segMaxX=0,segMinZ=0,segMaxZ=0;
      if(unitCanDamage)for(let i=0;i<shapes.length;i++){
        const q=shapes[i];
        q.playerRadius0=collisionRadius(q.param,'Player',(p.age-DT)*HZ,s.index,bounceScale);
        q.playerRadius1=collisionRadius(q.param,'Player',p.age*HZ,s.index,bounceScale);
        pr1=Math.max(pr1,q.playerRadius1);
      }
      const collisionActors=G.actors||[];
      if(unitCanDamage)for(const a of collisionActors){
        const friendly=a.team===p.team;
        if(!a.alive||a===p.owner||s.seen.has(a)||friendly&&(a.submerged||d.c.FriendThroughFrameForPlayer==null))continue;
        const motion=coherentTick?coherentMotionStart(a):null;
        if(shapes.length===1){
          if(!segBoundsReady){
            const q0=shapes[0],prMax=Math.max(q0.playerRadius0,q0.playerRadius1);
            if(Number.isFinite(q0.from.x)&&Number.isFinite(q0.from.z)&&Number.isFinite(q0.to.x)&&Number.isFinite(q0.to.z)&&Number.isFinite(prMax)&&prMax>=0){
              segMinX=Math.min(q0.from.x,q0.to.x)-prMax;segMaxX=Math.max(q0.from.x,q0.to.x)+prMax;
              segMinZ=Math.min(q0.from.z,q0.to.z)-prMax;segMaxZ=Math.max(q0.from.z,q0.to.z)+prMax;
              segBoundsReady=true;
            }else segBoundsReady=null;
          }
          if(segBoundsReady&&Number.isFinite(a.pos?.x)&&Number.isFinite(a.pos?.z)){
            // Pre-reject only if the shot cannot reach the actual weapon hurtbox.
            // Terrain radius + 0.25 is too small for the squid bullet radius
            // (0.675 in the current profile) and can suppress a genuine hit.
            const reach=hurtboxRadius(a,PLAYER)+1e-4;
            if(!motion){
              if(a.pos.x<segMinX-reach||a.pos.x>segMaxX+reach||a.pos.z<segMinZ-reach||a.pos.z>segMaxZ+reach)continue;
            }else if(Number.isFinite(motion.x0)&&Number.isFinite(motion.y0)&&Number.isFinite(motion.z0)){
              const padX=Math.abs(a.pos.x-motion.x0)+EPS,padZ=Math.abs(a.pos.z-motion.z0)+EPS;
              if(a.pos.x<segMinX-reach-padX||a.pos.x>segMaxX+reach+padX||a.pos.z<segMinZ-reach-padZ||a.pos.z>segMaxZ+reach+padZ)continue;
            }
          }
        }
        const scratch=s.collisionScratch;
        const base=motion?scratch.motionBase.set(motion.x0,motion.y0,motion.z0):a.pos;
        let entry=null;
        // Lobe dimensions and the actor movement delta are constant per tick.
        // Reuse both without changing the original evaluation arithmetic.
        let bodyRadius,bodyHeight,bodyReady=false,motionX,motionY,motionZ;
        for(const q of shapes){
          if(q.stop<0)continue;
          if(!bodyReady){
            bodyRadius=hurtboxRadius(a,PLAYER);bodyHeight=hurtboxHeight(a,PLAYER);
            if(motion){motionX=(a.pos.x-motion.x0)*motionFraction;motionY=(a.pos.y-motion.y0)*motionFraction;motionZ=(a.pos.z-motion.z0)*motionFraction;}
            bodyReady=true;
          }
          const pr0=q.playerRadius0,radius=q.playerRadius1;
          const end=motion?scratch.motionEnd.set(q.to.x-motionX,
            q.to.y-motionY,q.to.z-motionZ):q.to;
          const reach=bodyRadius+(pr0>radius?pr0:radius)+1e-4;
          const qfx=q.from.x,qfz=q.from.z,qtx=end.x,qtz=end.z;
          const qminX=(qfx<qtx?qfx:qtx)-reach,qmaxX=(qfx>qtx?qfx:qtx)+reach;
          const qminZ=(qfz<qtz?qfz:qtz)-reach,qmaxZ=(qfz>qtz?qfz:qtz)+reach;
          const bx=base.x,bz=base.z;
          if(bx<qminX||bx>qmaxX||bz<qminZ||bz>qmaxZ)continue;
          const contact=capsuleEntry(q.from,end,base,bodyRadius,bodyHeight,pr0,radius);
          // A lobe that splashed on terrain this step cannot reach past it.
          if(contact!=null&&contact>q.stop+EPS)continue;
          if(contact!=null&&!spiralContactClear(p,q,a,contact,motion,motionFraction))continue;
          if(contact!=null&&(entry==null||contact<entry))entry=contact;
        }
        if(friendly&&entry!=null&&((p.age-DT)+DT*entry)*HZ<d.c.FriendThroughFrameForPlayer)continue;
        if(entry!=null&&entry<stop-EPS){
          if(piercing){
            piercingLease ||= acquireCatalogPiercingRows(this);
            let index=pierced.length;
            while(index>0&&pierced[index-1].t>entry){pierced[index]=pierced[index-1];index--;}
            pierced[index]=catalogPiercingRow(piercingLease,a,entry);
          }else{stop=entry;target=a;defense=null;}
        }
      }
      if(unitCanDamage&&G.boss){const b=G.boss.segHit(p.prev,p.pos,pr1);const t=b?p.prev.distanceTo(b.point)/Math.max(EPS,len):Infinity;
        if(t<stop-EPS){stop=t;boss=b;target=null;defense=null;}}
      // Resolve the whole wave's first actor/core/boss/defense contact before
      // committing any peripheral splash. The per-lobe cutoff above still
      // prevents that lobe from hitting an actor beyond its own terrain.
      if(shapes.length>1)for(let i=0;i<shapes.length;i++){
        const q=shapes[i];
        if(i===coreLobe||!Number.isFinite(q.stop)||q.stop<0||q.stop>Math.min(1,stop)+EPS)continue;
        (s.lobeGone||=[])[i]=true;
        if(!p.ghost&&q.terrainStop<=q.stop+EPS)paint(p.owner,q.hit.point,collisionRadius(q.param,'Field',p.age*HZ,s.index,bounceScale),
          1,null,q.hit.face,mainInkFootprint(s.r),q.paintSeed);
      }
      if(!deviceProbe&&s.r.family==='charger'&&s.beam?.mesh) {
        if(travelBefore===0&&s.beam.mesh.position?.copy)s.beam.mesh.position.copy(p.start);
        const beamLen=Math.max(.0001,Math.min(s.travel,s.range,travelBefore+len*clamp(Math.min(1,stop)),
          travelBefore+p.vel.length()*clamp(p.life-(p.age-DT),0,DT)));
        s.beam.mesh.scale.z=beamLen;
        if(s.beam.mesh.material?.uniforms?.uLen)s.beam.mesh.material.uniforms.uLen.value=beamLen;
      }
      if(!p.ghost&&s.r.family==='charger') {
        const stripe=d.chargerPaint;
        if(stripe?.interval>EPS&&len>EPS){
          const endTravel=Math.min(s.travel,s.range,travelBefore+len*clamp(Math.min(1,stop)),
            travelBefore+p.vel.length()*clamp(p.life-(p.age-DT),0,DT));
          s.nextChargerPaint??=stripe.first;
          const sample=s.linePaintSample||=new THREE.Vector3();
          // Carry the source spacing across fixed steps. Re-dividing every
          // segment overpainted short frames and erased Bamboo's SkipNum gaps.
          while(s.nextChargerPaint<endTravel-EPS){
            sample.copy(p.prev).lerp(p.pos,clamp((s.nextChargerPaint-travelBefore)/len));
            chargerLinePaint(this,p,sample,stripe);
            s.nextChargerPaint+=stripe.interval;
          }
        }
      }
      if(!p.ghost&&s.brellaFlight&&s.brellaFlight.volley.next<s.brellaFlight.volley.plan.count){
        const fraction=Math.min(1,clamp(stop),clamp((p.life-(p.age-DT))/DT));
        const end=(s.brellaFlight.clipEnd||=p.prev.clone()).copy(p.prev).lerp(p.pos,fraction);
        let release=s.brellaSplashRelease;
        if(!release){
          release=s.brellaSplashRelease=(from,radius,spec,salt,birthFrame)=>spawnSplashDrop(G,{
            owner:p.owner,team:p.team,seed:s.brellaFlight.volley.seed,salt,from,
            direction:s.brellaFlight.volley.direction,radius,spec,depth:true,footprint:mainInkFootprint(s.r),
            catchUpSeconds:Math.max(0,p.age+s.carry-birthFrame/HZ)});
          BRELLA_SYNC_RELEASES.add(release);
        }
        collectBrellaSplashes(s.brellaFlight,p,end,stop<=1||p.age+EPS>=p.life||s.travel+EPS>=s.range||p.pos.y<PLAYER.waterY-1.8,release,BRELLA_SYNC_RELEASES.has(release));
      }
      // Apply one distance/obstruction/lifetime admission law to detached
      // source splashes and the unsupported-physics projected fallback.
      // Spinners carry spl__BulletSpinnerMoveParam without source FreeGravity;
      // keep their established projected paint rather than inventing gravity.
      // Every crossed source threshold is consumed exactly once, even when
      // multiple fit in a 60Hz frame. A head-contact boundary is exclusive.
      if(!p.ghost&&d.splashCount>0&&s.dropCount<d.splashCount&&splashLength>EPS){
        const lifeTravel=splashBefore+(d.splashHorizontal?splashLength/DT:p.vel.length())*clamp(p.life-(p.age-DT),0,DT);
        const endTravel=Math.min(splashBefore+splashLength,lifeTravel,splashBefore+splashLength*clamp(Math.min(1,stop)));
        let direction,footprint,footprintRecord,footprintReady=false;
        while(s.dropCount<d.splashCount&&s.nextSplash<=endTravel+EPS){
          if(stop<=1&&s.nextSplash>=endTravel-EPS)break;
          direction ||= (s.splashDir ? s.splashDir.copy(p.vel) : p.vel.clone()).setY(0).normalize();
          const from=(s.splashReleasePoint ||= p.prev.clone()).copy(p.prev).lerp(p.pos,clamp((s.nextSplash-splashBefore)/splashLength));
          const radius=catalogSplashRadius(d,s.dropCount);
          if(d.splashDropSpec||d.sloshFall){
            const args=s.splashArgs||={owner:null,team:0,seed:0,salt:0,from:null,direction:null,radius:0,spec:null,depth:true,catchUpSeconds:0,footprint:null};
            const record=s.r;
            if(!footprintReady||record!==footprintRecord){
              footprint=mainInkFootprint(record);footprintRecord=record;
              footprintReady=canShareSourceFootprint(record)&&(s._rPlain===record||Object.getOwnPropertyDescriptor(s,'r')?.value===record);
            }
            args.owner=p.owner;args.team=p.team;args.seed=p.seed;args.salt=s.dropCount;
            args.from=from;args.direction=direction;args.radius=radius;args.spec=d.splashDropSpec||d.sloshFall.spec;
            args.depth=true;args.catchUpSeconds=s.carry;args.footprint=footprint;
            const drop=spawnSplashDrop(G,args);
            if(drop&&d.sloshFall){drop.drawRadius=d.sloshFall.drawRadius;drop.sourceActor=s.r.sourceActor;}
            if(drop&&d.key==='saber-horizontal')drop.visualScale=SABER_HORIZONTAL_DROP_SCALE;
          }else{
            footprintReady=false;
            // Geometry-aware nearest/intermediate fallback. Its centre is the
            // exact crossed release coordinate, not the final frame endpoint.
            floorPaint(p.owner,from,radius,d.depth,direction,mainInkFootprint(s.r),true);
          }
          s.nextSplash+=Math.max(.1,d.splashSpacing);s.dropCount++;
        }
      }
      if(!p.ghost&&s.rollerFlight&&len>EPS)
        paintDistanceFlight(G,p,s.rollerFlight,(s.rollerFlight.clipEnd||=p.prev.clone()).copy(p.prev).lerp(p.pos,clamp(Math.min(1,stop))));
      if(pierced?.length){
        const end=(s.piercingEnd||=new THREE.Vector3()).copy(p.pos);
        try{
          for(const contact of pierced){
            if(contact.t>=stop-EPS)break;
            p.pos.lerpVectors(p.prev,end,contact.t);
            applyPlayerContact(this,p,contact.actor,contact.t);
            s.seen.add(contact.actor);
          }
        }finally{p.pos.copy(end);pierced.length=0;}
      }
      if(stop<=1){
        p.pos.lerpVectors(p.prev,p.pos,stop);
        if(defense){
          // Roller/Brush damage lives in sourced distance/sector/age bands;
          // the shared descriptor has no ValueMax and starts at zero. Resolve
          // that same admitted hit value before a device/shield reads p.damage.
          if(s.r.family==='roller'||s.r.family==='brush'){
            p.damage=impactDamage(p,defense.object||defense.damageTarget||defense,stop);
            if(!deviceProbe)defense.setDamageAtContact?.(p.damage);
          }
          if(deviceProbe){
            const target=defense.object||defense.damageTarget;
            if(target&&p.damage>0){
              const contact={target,damage:p.damage,projectile:p};deviceProbe.contacts.push(contact);
              if(target===deviceProbe.target)deviceProbe.result=contact;
            }
            return true;
          }
          defense.onHit(p);return true;
        }
        if(target){
          applyPlayerContact(this,p,target,stop);
          if(s.r.family==='blaster'&&(!p.ghost||deviceProbe))explosion(this,p,d.b.BlastParam,target);
          if(s.r.parameters.BlastParam?.BlastParam&&(!p.ghost||deviceProbe))explosion(this,p,s.r.parameters.BlastParam.BlastParam);
          return true;
        }
        if(boss){if(!p.ghost)G.boss.hit(p.owner,impactDamage(p,boss.target||G.boss,stop),boss.target,p.wid,p.pos.clone());return true;}
        // A rebound consumed only the travelled portion of this tick. Counting
        // its unused tail shortened the Bloblobber's remaining sourced reach.
        if(s.r.sourceActor==='WeaponSlosherBathtub'&&world.hit)
          s.travel=travelBefore+len*Math.max(0,Math.min(1,stop));
        if(finishContact(this,p,world))return true;
      }
      if(p.age+EPS>=p.life||s.travel+EPS>=s.range){
        if(s.r.family==='blaster')explosion(this,p,d.b.BlastParam);
        if(s.r.family==='splatana'&&!p.ghost){
          const spec=addedFamilySplash(d.b,'splatana',0)?.spec;
          const terminal=spawnSplashDrop(G,{owner:p.owner,team:p.team,seed:p.seed,salt:255,from:p.pos,
            direction:p.vel,radius:d.b.BurstParam?.SplashPaintRadius,spec,depth:false,kind:SOURCE_SHOT_PAINT_KIND,footprint:mainInkBurstFootprint(s.r),catchUpSeconds:s.carry});
          if(terminal){terminal.drawRadius=d.b.BurstParam.SplashDrawRadius;if(d.key==='saber-horizontal')terminal.visualScale=SABER_HORIZONTAL_DROP_SCALE;}
        }
        return true;
      }
      if(p.pos.y<PLAYER.waterY-1.8)return true;
    }return false;
    } finally {
      if(piercingLease){
        if(piercingState.piercingHits)piercingState.piercingHits.length=0;
        releaseCatalogPiercingRows(piercingLease);
      }
    }
  };
  P.nativeCatalogDeviceContact=function(p,target,ageLimit){
    if(!p?.catalog||!p.ghost||deviceProbes.has(p)||!(ageLimit>0))return null;
    const probe={target,result:null,contacts:[]};deviceProbes.set(p,probe);
    try{
      for(let frame=0;frame<Math.min(210,Math.ceil(ageLimit*HZ));frame++){
        if(nativeCatalogStep.call(this,p,DT)||probe.result)break;
      }
      return probe.result?{...probe.result,contacts:probe.contacts}:null;
    }finally{deviceProbes.delete(p);}
  };
  P.ghostProjectile=function(a,e){
    const before=this.list.length,result=ghost.call(this,a,e);
    const p=this.list.length>before?this.list[this.list.length-1]:result;
    const r=RECORDS.get(e[4]),meta=e[27]?.s3Catalog;
    const maxTilt=finite(r?.parameters.spl__WeaponStringerParam?.ShotParam?.BowTiltDegreeMax,90);
    const namedTilt=Object.hasOwn(e[27]||{},'s3StringerTilt');
    const hasTilt=namedTilt||Array.isArray(meta)&&meta.length===6;
    const tilt=namedTilt?e[27].s3StringerTilt:meta?.[5];
    const layout=Array.isArray(meta)&&(meta.length===5||meta.length===6)&&(!hasTilt||
      r?.family==='stringer'&&meta[1]==='arrow'&&Number.isFinite(tilt)&&tilt>=0&&tilt<=maxTilt);
    if(p&&r&&!r.legacy&&layout&&meta[0]===1&&GHOST_CATALOG_SHOT_MODES.includes(meta[1])&&
      Number.isSafeInteger(meta[2])&&meta[2]>=0&&meta[2]<30&&Number.isFinite(meta[3])&&meta[3]>=0&&meta[3]<=1){
      try {
        const source=mode(r,meta[1],meta[2],meta[3]);
        const marker=e[27]?.s3CatalogDepleted===true&&
          (r.family==='roller'||r.family==='brush');
        const d=catalogDepletedDescriptor(source,source.packet,marker),scratch=collisionScratch(p);
        p.catalog={r,_rPlain:r,splashDir:splashDirScratch,descriptor:d,travel:0,nextSplash:d.splashDropSpec?d.splashFirst:1,dropCount:0,
        hit:scratch.hit,seen:scratch.seen,collisionScratch:scratch,index:Math.max(0,finite(meta[4],0)),phase:0,stuck:false,fuse:0,carry:0,range:d.range,bounces:0,groundBounces:0};
        p.catalogVisual=catalogVisualSpec(r,d,p.catalog.index,true);updateCatalogVisual(p);
        if(r.family==='charger'){
          const beamDir=p.vel.lengthSq()>EPS?p.vel.clone().normalize():a.aimDir;
          attachCatalogChargerBeam(this,a,p,p.start,beamDir,d.charge);
        }
        // A remote Splatana consumes generic Shooter recoil in FAMILY_TRIGGER.
        // Feed only validated shot metadata into its presentation clock, never
        // a melee collider, ink payment or lunge. Old/repeated births cannot
        // rewind the visible attack. Projectile/event authority stays upstream.
        if(a.remote&&r.family==='splatana'&&a.weapon?.catalogRecord?.id===r.id&&
          Number.isFinite(e[0])&&meta[1].startsWith('saber-')){
          const s=state(a.weaponRunner);
          const visual=decodeSaberSwingVisual(r,meta[1],meta[3],e[27]?.s3SaberSwing,s.saberShotOrdinal);
          if(visual&&(s.remoteSaberTick==null||e[0]>s.remoteSaberTick)){
            s.remoteSaberTick=e[0];s.saberSwing={serial:(s.saberSwing?.serial||0)+1,...visual};
            if(meta[1]==='saber-horizontal')s.saberShotOrdinal=visual.ordinal+1;
          }
        }
        if(a.remote&&d.key==='arrow'&&a.weapon?.catalogRecord?.id===r.id&&a.weaponRunner)
          state(a.weaponRunner).remoteBowTilt=hasTilt?tilt:null;
      }
      catch { /* malformed visual packet cannot create a gameplay object */ }
    }return result;
  };

  // Emit after the current Character pose, so the ink follows the actual
  // lowered cylinder rather than a shared .6 m body offset. Runner-only
  // simulations without a model retain the existing analytical contact path.
  function continuesRollingStroke(a,stroke){
    return isContinuousRollingGround(G.level,G.physics,stroke.groundPos,stroke.face,stroke.groundNormal,a.pos,a.ground?.face??-1,a.ground?.normal,stroke.contact);
  }
  installRollerContactPaint(api,paintRollingStroke);
  function paintRollingStroke(a,stroke,physical=false){
    const {to,from,heading}=stroke;
    const radius=stroke.radius;
    const contactDepth=physical?stroke.depth:0;
    if(physical){
      // A local player's pose may be owed from undrawn ticks (intermediate-tick-budget.mjs).
      a.character._itbFlush?.();
      const drum=a.character.weapon.drum,geo=a.character.weapon.def.drum;
      if(!geo.boundingBox)geo.computeBoundingBox();
      const bounds=geo.boundingBox;
      // localToWorld below updates the same ancestor path immediately before use.
      // The mesh locates the contact only. PaintParam owns the ink width;
      // changing a display model must never change scored/swimmable turf.
      to.copy(bounds.min).add(bounds.max).multiplyScalar(.5);
      drum.localToWorld(to);
      const m=drum.matrixWorld.elements;
      heading.set(-m[2],0,m[0]).normalize();
      if(heading.x*Math.sin(a.yaw)+heading.z*Math.cos(a.yaw)<0)heading.negate();
      // Depth is independent of WidthHalfMax. Its leading edge still ends
      // at the current drum; widening ink must not lengthen a contact stamp.
      to.addScaledVector(heading,-contactDepth*.5);
    }
    if(stroke.face!==a.ground?.face&&!stroke.contact?.continues?.(a,stroke))stroke.active=false;
    if(!stroke.active)from.copy(to);
    const distance=Math.hypot(to.x-from.x,to.z-from.z);
    // Overlap the filled body, including small rollers at maximum speed.
    // A new stroke never sweeps from the player's feet or an old location.
    const stamps=Math.min(6,Math.max(1,Math.ceil(distance/Math.max(.04,physical?Math.min(radius*.4,contactDepth*.4):radius*.52))));
    const depth=physical?contactDepth/(1.2*radius):1+stroke.speed*stroke.dt/(stamps*Math.max(.1,radius));
    for(let i=1;i<=stamps;i++){
      const t=i/stamps;
      stroke.point.set(from.x+(to.x-from.x)*t,to.y,from.z+(to.z-from.z)*t);
      rollingPaint(a,stroke.point,radius,depth,heading,stroke.contact);
    }
    from.copy(to);stroke.active=true;stroke.face=a.ground?.face;
    if(a.pos)stroke.groundPos?.copy(a.pos);
    if(a.ground?.normal)stroke.groundNormal?.copy(a.ground.normal);else stroke.groundNormal?.set(0,1,0);
  }

  function rolling(runner,r,dt) {
    const a=runner.a,p=r.parameters,roll=p.WeaponRollParam||{},body=p.BodyParam||{};
    const s=state(runner);
    if(!a.grounded){s.rollingFrames=0;s.rollingDash=false;s.rollPaint=null;return;}
    const stick=Math.hypot(a.intent.move?.x||0,a.intent.move?.z||0),speed=stick<=EPS?0:Math.hypot(a.vel.x,a.vel.z);
    // Held ZR alone is not an attack: rolling needs stick input, ground
    // contact and movement. Do not paint, hit or drain ink while stationary.
    if(stick<=EPS||speed<=EPS){s.rollingFrames=0;s.rollingDash=false;s.rollPaint=null;return;}
    const normal=finite(roll.SpeedNormal,.132)*HZ;
    if(s.rollingDash&&speed+EPS<finite(roll.SpeedDashTurnBreak,normal/HZ)*HZ)s.rollingDash=false;
    if(stick>=1-EPS&&speed+EPS>=normal&&!dashTurnBreakActive(a))s.rollingFrames+=dt*HZ;
    else s.rollingFrames=0;
    if(Number.isFinite(roll.DashFrame)&&s.rollingFrames+EPS>=roll.DashFrame)s.rollingDash=true;
    const min=finite(roll.SpeedInkConsumeMin,0)*HZ,max=finite(roll.SpeedInkConsumeMax,.132)*HZ;
    const fraction=max>min?clamp((speed-min)/(max-min)):1;
    const cost=lerp(finite(roll.InkConsumeMinPerFrame,.0001),finite(roll.InkConsumeMaxPerFrame,.001),fraction)*100*HZ*dt*inkMod(a);
    if(!pay(runner,cost,finite(roll.InkRecoverStop,20)/HZ)){runner.rolling=false;s.rollPaint=null;s.rollingFrames=0;s.rollingDash=false;return;}
    const paintParam=body.PaintParam||{},paintMax=finite(paintParam.WidthHalfMax,.9);
    const paintSpeedMin=finite(paintParam.SpeedMin,0)*HZ,paintSpeedMax=finite(paintParam.SpeedMax,max/HZ)*HZ;
    // Rollers share documented sparse defaults with the native runner.
    // Brushes use their own source half-width without a second scale factor.
    const bodyRadius=lerp(finite(paintParam.WidthHalfMin,paintMax),paintMax,
      paintSpeedMax>paintSpeedMin?clamp((speed-paintSpeedMin)/(paintSpeedMax-paintSpeedMin)):1);
    const sourceRadius=r.family==='roller'?rollerPaintHalfWidth(paintParam,speed):bodyRadius;
    // Roller contact ink includes the shared, explicitly visual width
    // calibration. Raw PaintParam remains intact; damage uses bodyRadius.
    // All three Brush source PaintParams use the same world-unit convention.
    // A leftover quarter scale made Inkbrush/Painbrush narrower than Octobrush
    // despite Painbrush's larger explicit half-width (1.3 versus .9).
    const radius=sourceRadius;
    // Drum/brush floor contact follows body yaw, not reticle pitch. An aimed-down
    // camera formerly pushed the ray origin below the floor and lost every mark.
    // Keep the existing 'at' for damage contact; only paint is floor-anchored.
    const stroke=s.rollPaint||(s.rollPaint={
      from:a.pos.clone(),to:a.pos.clone(),point:a.pos.clone(),heading:a.pos.clone(),
      groundPos:a.pos.clone(),groundNormal:a.pos.clone().set(0,1,0),active:false,
      contact:{point:a.pos.clone(),origin:a.pos.clone(),down:a.pos.clone(),hit:new Hit(),continues:continuesRollingStroke},face:-1,
    });
    const heading=stroke.heading.set(Math.sin(a.yaw),0,Math.cos(a.yaw));
    stroke.to.set(a.pos.x+heading.x*.6,a.pos.y+.35,a.pos.z+heading.z*.6);
    stroke.radius=radius;stroke.depth=rollerContactDepth(paintParam);stroke.speed=speed;stroke.dt=dt;
    stroke.pending=r.family==='roller'&&!!a.character?.weapon?.drum&&!!a.character.weapon.def?.drum;
    if(!stroke.pending)paintRollingStroke(a,stroke);
    // Only get/set are consumed; a departed Actor must not be retained by a
    // surviving roller's cooldown state for the rest of the match.
    s.contactTimes ||= new WeakMap();
    // Owner report 2026-10-18: contact follows the body heading like the paint
    // above, and occlusion is tested at body height. The former aimDir point
    // left the floor with the camera pitch, and a floor-level LOS between two
    // foot points could be blocked by the floor itself, so a touching drum
    // dealt no damage. Contact radius and cadence are unchanged.
    const at=rollerContactAt.set(a.pos.x+heading.x*.6,a.pos.y,a.pos.z+heading.z*.6);
    const eye=rollerContactEye.set(at.x,a.pos.y+.35,at.z);
    for(const enemy of G.actors||[])if(enemy.alive&&enemy.team!==a.team&&enemy.pos.distanceTo(at)<bodyRadius+PLAYER.radius&&
      G.time-(s.contactTimes.get(enemy)??-Infinity)>=.4&&G.physics.los(eye,rollerTargetCentre.set(enemy.pos.x,enemy.pos.y+(enemy.form==='squid'?PLAYER.squidHeight:PLAYER.height)*.5,enemy.pos.z))){
      withRollerMatchContact(a, () =>
        withObjectDamageCause({owner:a,type:r.family==='brush'?'brush-body':'roller',catalog:{r}},()=>G.projectiles.applyHit(a,enemy,finite(body.Damage,250)/10,r.id)));
      s.contactTimes.set(enemy,G.time);
    }
  }
  function beginPending(s,frames,fire){s.pending={remaining:frames/HZ,fire};}
  function fireAutoShot(runner,r,s,a,param,variable,burst) {
      if(!pay(runner,finite(param.InkConsume,.0092)*100*inkMod(a))){s.burst=0;runner.cooldown=finite(param.RepeatFrame,6)/HZ;return;}
      const key = r.sourceActor==='WeaponBlasterPrecision'&&!a.grounded?'blaster-jump':r.family==='dualies'&&catalogDualiesTurret(s)?'turret':variable?'variable':'normal';
      emitSingle(runner,r,key);runner.firingT=.35;
      if(burst){if(!s.burst)s.burst=3;s.burst--;s.burstWait=finite(param.RepeatFrame,4)/HZ;
        if(!s.burst)runner.cooldown=(finite(param.TripleShotSpanFrame,8)+finite(param.PostDelayFrame,2))/HZ;}
      else if(r.family!=='blaster') runner.cooldown=finite(param.RepeatFrame,6)/HZ;
  }
  function auto(runner,r,input,s,dt) {
    const a=runner.a,p=r.parameters,t=weaponParam(r);
    if(!input.fire&&!s.burst)return;
    if(s.burst>0){s.burstWait-=dt;if(s.burstWait>EPS)return;}
    else if(runner.cooldown>EPS||s.pending)return;
    const variable=r.sourceActor==='WeaponShooterFlash'&&!input.firePressed&&s.pressed&&s.frame>=finite(t.VariableShotRepeatStartFrame,10);
    const param=variable?p.VariableWeaponParam||t:t;
    const burst=param.TripleShotSpanFrame!=null;
    if(r.family==='blaster'){
      const cost=finite(param.InkConsume,.0092)*100*inkMod(a);
      if(a.ink<cost){runner._empty();return;}
      runner.cooldown=finite(param.RepeatFrame,50)/HZ;
      beginPending(s,finite(param.PreDelayFrame_HumanShot,10),()=>fireAutoShot(runner,r,s,a,param,variable,burst));
    }else fireAutoShot(runner,r,s,a,param,variable,burst);
  }
  function charge(runner,r,input,s,dt) {
    const a=runner.a,p=r.parameters,t=chargeParam(r),full=chargeFrames(r);
    if(s.stream>0 && !(input.fire&&t.EnableRecharge)) {
      s.streamElapsed+=dt;
      s.streamF-=dt;
      if(s.streamElapsed>s.streamTime+EPS){s.stream=0;runner.streaming=false;runner.cooldown=finite(t.PostDelayFrame,4)/HZ;return;}
      if(s.streamF<=EPS){
        if(s.streamUsed>=s.streamLimit){s.stream=0;runner.streaming=false;runner.cooldown=finite(t.PostDelayFrame,4)/HZ;return;}
        const variable=r.sourceActor==='WeaponSpinnerDownpour'&&s.streamElapsed*HZ+EPS>=30;
        const transition=variable?clamp((s.streamElapsed*HZ-30)/finite(p.VariableShotParam?.VariableInterpolatedFrame,10)):s.streamCharge;
        emitSingle(runner,r,variable?'variable':'normal',transition);
        const fullRate=p.WeaponFullChargeParam?.RepeatFrame??t.RepeatFrame;
        s.streamUsed++;s.streamF+=finite(variable?p.VariableShotParam?.RepeatFrame:s.streamCharge+EPS>=1?fullRate:t.RepeatFrame,4)/HZ;
        runner.firingT=.35; a.lastFire=0;
      }return;
    }
    // R-PEN's remaining divided shots share the first shot's release edge.
    // Holding ZR aims the loaded round; it must not emit on the new press.
    if(s.rounds>0){
      if(!input.fire&&s.pressed&&!s.pending&&runner.cooldown<=EPS){
        emitSingle(runner,r,'normal',1);s.rounds--;runner.cooldown=finite(t.PostDelayFrame,15)/HZ;
      }
      return;
    }
    if(input.fire && !s.pending && runner.cooldown<=EPS) {
      if(s.stored){s.chargeF=s.stored.frames;s.paid=s.stored.paid;s.stored=null;}
      if(s.stream>0){
        s.chargeF=remainingCharge(r,s);s.paid=inkAt(r,s.chargeF)*inkMod(a);
        s.stream=0;runner.streaming=false;
      }
      const emptyRate=1/finite(t.InkEmptyChargeTimes,3),mod=inkMod(a);
      const airRate=a.grounded?1:Math.min(1,emptyRate*finite(t.AirChargeRateByInkEmpty,1));
      // Chargers retain their minimum-charge window before the airborne
      // slowdown, as the mature Charger owner does. Squiffer/LACT/Sabers
      // override the airborne multiplier and keep normal air charging.
      const minF=r.family==='charger'?finite(t.ChargeFrameMinCharge,8):0;
      const earlyTime=Math.min(dt,Math.max(0,minF-s.chargeF)/HZ);
      let target=Math.min(full,s.chargeF+Math.min(dt,earlyTime)*HZ+
        Math.max(0,dt-earlyTime)*HZ*airRate),cost=Math.max(0,inkAt(r,target)*mod-s.paid);
      const fundedTarget=target;
      if(a.ink<=EPS)target=Math.min(full,s.chargeF+dt*HZ*Math.min(airRate,emptyRate));
      else if(cost>a.ink+EPS){
        const limit=fundedChargeFrames(r,s.paid+a.ink,mod);
        const earlyFrames=Math.min(Math.max(0,limit-s.chargeF),earlyTime*HZ);
        const fundedTime=Math.min(dt,earlyFrames/HZ+Math.max(0,limit-s.chargeF-earlyFrames)/(HZ*airRate));
        target=Math.min(full,Math.max(s.chargeF,limit)+(dt-fundedTime)*HZ*Math.min(airRate,emptyRate));
      }
      cost=Math.min(Math.max(0,a.ink),Object.is(target,fundedTarget)?cost:Math.max(0,inkAt(r,target)*mod-s.paid));
      if(cost>0){if(!pay(runner,cost))return;s.paid+=cost;}
      s.chargeF=target;
      runner.charging=true;runner.charge=s.chargeF/full;runner.chargeT=runner.charge;a.lastFire=0;
      if(r.family==='stringer'){const phase=catalogChargeStage(a.weapon,runner.charge);runner.chargeStage=phase.stage;runner.chargeStageProgress=phase.progress;}
      return;
    }
    if(s.chargeF>0 && !input.fire && !s.pending) {
      // Empty-ink charge animation may continue; emitted power/ammunition
      // must still be funded. Match the existing owners' no-free-shot policy.
      // Wiper's exported weak swing costs3%, below its3.5% charge
      // reservation. A funded weak attack must remain legal at that edge.
      const minimumPaid=(r.family==='splatana'?Math.min(inkAt(r,0),
        finite(p.spl__WeaponSaberParam.SwingParam.InkConsume,.035)*100):inkAt(r,0))*inkMod(a);
      if(s.paid<=EPS||s.paid+EPS<minimumPaid){cancel(runner);runner._empty();return;}
      const frames=Math.min(s.chargeF,fundedChargeFrames(r,s.paid,inkMod(a))),c=clamp(frames/full),min=finite(t.ChargeFrameMinCharge,r.family==='splatana'?1:8);
      if(frames+1e-6<min && r.family!=='splatling'&&r.family!=='splatana') {
        // A physical tap still completes the source minimum charge, rather than
        // silently discarding a legitimate short click.
        const cost=Math.max(0,inkAt(r,min)*inkMod(a)-s.paid);
        if(cost>0&&!pay(runner,cost)){cancel(runner);return;}
        s.paid+=cost;
        beginPending(s,min-frames,()=>{s.chargeF=min;charge(runner,r,{fire:false,firePressed:false},s,0);});return;
      }
      if(r.family==='splatling'){
        const shooting=shootingFrames(r,frames);
        // MaxShootingFrame is the last eligible emission time, not an ammo
        // count. Include the initial round at t=0 and advance the actual
        // current-mode cadence (Ballpoint switches from 3F to 5F).
        const fullRate=finite(p.WeaponFullChargeParam?.RepeatFrame,finite(t.RepeatFrame,4));
        const fullShooting=shootingFrames(r,full);
        const firstRounds=Math.ceil(30/finite(t.RepeatFrame,3));
        const fullRounds=r.sourceActor==='WeaponSpinnerDownpour'
          ?firstRounds+Math.floor((fullShooting-firstRounds*finite(t.RepeatFrame,3)+EPS)/finite(p.VariableShotParam?.RepeatFrame,5))+1
          :Math.floor((fullShooting+EPS)/fullRate)+1;
        const roundCost=finite(t.InkConsume,.225)*100*inkMod(a)/fullRounds;
        s.streamLimit=Math.max(0,Math.floor(s.paid/roundCost+EPS));
        if(!s.streamLimit){cancel(runner);runner._empty();return;}
        s.stream=1;s.streamTime=shooting/HZ;s.streamCharge=c;s.streamF=DT;s.streamUsed=0;s.streamElapsed=-DT;
        runner.streaming=true;
      }else if(r.family==='stringer')emitArrow(runner,r,c);
      else if(r.family==='splatana') {
        const swing=p.spl__WeaponSaberParam.SwingParam,key=c+EPS>=1?'saber-vertical':'saber-horizontal';
        if(c+EPS<1){
          const amount=finite(swing.InkConsume,.035)*100*inkMod(a),extra=amount-s.paid;
          if(extra>0&&!pay(runner,extra)){cancel(runner);return;}
          if(extra<0)a.ink=a.ink>100?a.ink-extra:Math.min(100,a.ink-extra);
        }
        const stepped=c+EPS>=1&&a.grounded&&saberStepRequested(s,swing);
        if(stepped)s.lunge=createSaberStep(a,swing);
        const delay=c+EPS>=1?(stepped?swing.ChargeSwingStepShotBulletFrame:swing.ChargeSwingShotBulletFrame):swing.WeakSwingShotBulletFrame;
        s.saberSwing={serial:(s.saberSwing?.serial||0)+1,key,ordinal:s.saberShotOrdinal,stepped};
        const meleeDelay=c+EPS>=1?(stepped?swing.ChargeSwingStepShotSlashFrame:swing.ChargeSwingShotSlashFrame):swing.WeakSwingShotSlashFrame;
        const melee=s.melee=beginSaberMelee(runner,r,key,finite(meleeDelay,3),s.saberShotOrdinal);
        beginPending(s,finite(delay,6),()=>withSplatanaMatchAttack(melee.attack,()=>{
          emitSingle(runner,r,key,c);runner.firingT=.35;
        }));
        runner.cooldown=(finite(c+EPS>=1?swing.ChargeSwingFrame:swing.WeakSwingFrame,26)+(stepped?finite(swing.ChargeSwingFrameStepAdd,10):0))/HZ;
        s.saberSwing.duration=runner.cooldown;
        s.stop=(finite(c+EPS>=1?swing.ChargeSwingPostDelayFrame:swing.WeakSwingPostDelayFrame,0)+
          (stepped?finite(swing.ChargeSwingFrameStepAdd,0):0))/HZ;
      }else {
        emitSingle(runner,r,'normal',c);runner.cooldown=finite(t.PostDelayFrame,6)/HZ;
        const n=p.WeaponDivideChargerParam?.FullChargeDivideNum;
        if(c+EPS>=1&&n>1)s.rounds=n-1;
      }
      s.chargeF=0;s.paid=0;runner.charging=false;runner.charge=0;runner.chargeStage=0;runner.chargeStageProgress=0;
      // Endpoints are explicit 1130 fields. Linear recovery between them is
      // the catalogue's interpolation model, not a recovered engine rule.
      if(r.family==='stringer')runner.cooldown=stageValue(r,{
        FreezeMin:finite(t.FreezeFrameMinCharge,15),FreezeMid:finite(t.FreezeFrameMidCharge,15),
        FreezeMax:finite(t.FreezeFrameFullCharge,15)},'Freeze',frames,15)/HZ;
    }
  }
  // Splatana input reservation (先行入力). SwingParam.ReserveAcceptFrame is an
  // exported S3 11.3.0 field (Lite 14F, Normal 11F, Heavy 14F). INKWAVE reads
  // it as "a press during the last N frames of the current swing is kept":
  // that interpretation is not recovered Nintendo code. A reserved press that
  // is still held simply starts the normal charge when the swing ends; a tap
  // released during the swing is replayed as one funded weak swing.
  function saberReserve(runner,r,input,s,dt){
    const swing=r.parameters.spl__WeaponSaberParam?.SwingParam;
    const window=finite(swing?.ReserveAcceptFrame,0)/HZ;
    const busy=runner.cooldown>EPS||!!s.pending;
    if(busy){
      const edge=!!(input.firePressed||input.fire&&!s.pressed);
      if(edge&&window>0&&s.chargeF<=EPS&&runner.cooldown<=window+EPS)s.saberReserve={held:true};
      if(s.saberReserve&&!input.fire)s.saberReserve.held=false;
      charge(runner,r,input,s,dt);return;
    }
    const reserve=s.saberReserve;s.saberReserve=null;
    if(reserve&&!reserve.held&&!input.fire&&s.chargeF<=EPS&&runner.a.form==='kid'){
      charge(runner,r,SABER_RESERVED_PRESS,s,1/HZ);
      if(s.chargeF>EPS)charge(runner,r,SABER_RESERVED_RELEASE,s,0);
      return;
    }
    charge(runner,r,input,s,dt);
  }
  function saberMeleeContact(melee,target,feet,radius,height,mark=true){
    if(melee.seen.has(target)||!feet)return false;
    const shape=melee.shape,bound=shape.bound+radius;
    if(Math.abs(feet.x-melee.origin.x)>bound||Math.abs(feet.z-melee.origin.z)>bound)return false;
    if(!saberSlashContactBasis(shape,melee.origin,melee.cy,melee.sy,feet,radius,height,melee.contact)||
      G.physics.los&&!G.physics.los(melee.origin,melee.contact))return false;
    if(mark)melee.seen.add(target);return true;
  }
  function beginSaberMelee(runner,r,key,delay,ordinal){
    const shape=saberSlashShape(r,key,ordinal),a=runner.a;
    const attack={owner:a,team:a.team,type:'saber-melee',catalog:{r,descriptor:{key}}};
    const melee={age:-delay,shape,attack,cause:catalogueAttackRow(attack),damage:shape.bullet.DamageParam.DamageValue/10,
      origin:new THREE.Vector3(),contact:new THREE.Vector3(),objectFeet:new THREE.Vector3(),seen:new Set(),key,ordinal,yaw:0,cy:1,sy:0,active:false};
    // Allocate device callbacks once per swing. Their existing owners supply
    // actual target geometry and HP/peer authority; do not mistake sphere
    // centres for capsule feet or special blast radii for collider sizes.
    melee.options={shapeContact:(object,point)=>{
      if(melee.seen.has(object)||!object.pos)return false;
      if(object.subId==='splashWall')return saberSlashWallContactBasis(shape,melee.origin,melee.cy,melee.sy,object.pos,
        object.yaw||0,object.spec.wallWidth,object.spec.wallHeight,point);
      const radius=object.kind==='wave'?.72:object.kind==='decoy'?.48:object.subId==='torpedo'?.3:
        SABER_DEVICE_RADIUS_IDS.includes(object.subId)?.42:finite(object.collisionRadius,finite(object.spec?.collisionRadius,0));
      melee.objectFeet.copy(object.pos);melee.objectFeet.y-=radius;
      const hit=saberMeleeContact(melee,object,melee.objectFeet,radius,2*radius,false);
      if(hit)point.copy(melee.contact);return hit;
    }};
    melee.objectDamage=(_distance,object)=>{
      if(!object||melee.seen.has(object))return 0;
      melee.seen.add(object);return melee.damage;
    };
    return melee;
  }
  P.nativeSaberDeviceContacts=function(actor,event){
    const r=actor.weapon?.catalogRecord;if(r?.family!=='splatana')return [];
    const melee=beginSaberMelee({a:actor},r,event.key,0,event.ordinal),contacts=[];
    melee.origin.fromArray(event.muzzle);melee.sy=event.dir[0];melee.cy=event.dir[2];
    for(const target of [...this._s3SubObjects||[],...this._s3AllSpecialObjects||[],...(this.nativeSprinklerDeviceTargets?.()||[])]){
      const damage=this.nativeSubDeviceAreaContact?.(melee.attack,target,melee.origin,melee.shape.bound,melee.objectDamage,melee.options)
        ??this.nativeSpecialDeviceAreaContact?.(melee.attack,target,melee.origin,melee.shape.bound,melee.objectDamage,melee.options);
      if(Number.isFinite(damage)&&damage>0)contacts.push({target,damage,cause:melee.cause});
    }
    return contacts;
  };
  function saberMelee(runner,r,melee,dt) {
    const a=runner.a,shape=melee.shape;
    melee.age+=dt*HZ;
    if(melee.age<-EPS)return;
    // Sample ages 0,1,2,3 for AliveFrame=4. The expired fifth frame must
    // never hit a newly entering actor; each victim/device is hit once.
    if(melee.age+EPS>=finite(shape.bullet.MoveParam?.AliveFrame,0)){state(runner).melee=null;return;}
    if(!melee.active){melee.yaw=placeSaberSlash(a,shape,melee.origin,melee);melee.active=true;}
    publishNativeMainMeleeFrame(api,a,melee,melee.ordinal);
    for(const enemy of G.actors||[])if(enemy!==a&&enemy.alive&&enemy.team!==a.team&&
      saberMeleeContact(melee,enemy,enemy.pos,hurtboxRadius(enemy,PLAYER),hurtboxHeight(enemy,PLAYER)))
      withSplatanaMatchAttack(melee.attack,()=>
        withObjectDamageCause(melee.attack,()=>G.projectiles.applyHit(a,enemy,melee.damage,r.id)));
    // Existing device APIs retain HP authority, object multipliers and network
    // proposals. Their radius query is broad phase only; share the same shape
    // and per-attack ledger across all four collision frames.
    G.projectiles.s3DamageSubObjects?.(melee.attack,melee.origin,shape.bound,melee.objectDamage,melee.cause,melee.options);
    G.projectiles.s3DamageSpecialObjects?.(melee.attack,melee.origin,shape.bound,melee.objectDamage,melee.cause,melee.options);
  }
  function swing(runner,r,input,s,dt) {
    const p=r.parameters,a=runner.a,brush=r.family==='brush',rapidBrush=brush&&!!input.brushRapid;
    if(s.swingBuffer>0)s.swingBuffer=Math.max(0,s.swingBuffer-dt);
    if(s.pending||runner.cooldown>EPS){
      if(!input.fire||rapidBrush)s.rollHoldBroken=true;
      if(input.firePressed)s.swingBuffer=.16;
    }
    const bufferedSwing=runner.cooldown<=EPS&&!s.pending&&(s.swingBuffer||0)>0;
    if((input.firePressed||bufferedSwing||rapidBrush)&&runner.cooldown<=EPS&&!s.pending){
      s.swingBuffer=0;
      if(!input.firePressed&&a.ink<=EPS){
        runner.rolling=false;runner.s3RollerSuspendedHold=false;s.rollPaint=null;s.rollingFrames=0;s.rollingDash=false;
        return;
      }
      const vertical=!brush&&selectRollerFlickVertical(a,runner),key=brush?'brush':vertical?'vertical':'horizontal';
      const t=brush?p.WeaponSwingParam:vertical?p.WeaponVerticalSwingParam:p.WeaponWideSwingParam;
      const fullInk=finite(t.InkConsume,.085)*100*inkMod(a);
      const payment=catalogDepletionPayment(a.ink,fullInk,finite(t.InkConsumeRateDepletion,.5));
      if(!payment){runner._empty();return;}
      if(pay(runner,payment.cost,finite(t.InkRecoverStop,43)/HZ)){
        if (!brush) s.s3SwingMode = key; // immutable mode through post-release recovery
        // Individual Wiki tables v11.0/v11.1: sustained cadence is 7/11/14F,
        // with the first interval one frame shorter. These defaults are sparse.
        const communityRepeat=brush?({WeaponBrushMini:7,WeaponBrushNormal:11,WeaponBrushHeavy:14}[r.sourceActor]):null;
        const windup=brush&&s.swingCount>0?1:finite(t.SwingFrame,vertical?31:21);
        // Commit the depleted attack at admission. No later refill/weapon
        // change can transform a reduced projectile fan into a normal one.
        beginPending(s,windup,()=>{emitUnits(runner,r,key,0,payment.depleted);runner.firingT=.35;});
        // Account for the different first windup: a 23F first Vincent swing
        // must not unlock a 1F follow-up immediately when that first shot emits.
        runner.cooldown=(brush?windup+communityRepeat-(s.swingCount===0?1:0)-1:windup+finite(t.PostDelayFrame,21))/HZ;
        if (!brush) s.s3SwingInterval = runner.cooldown;
        s.rollHoldBroken=rapidBrush;
        runner.rolling=false;runner.s3RollerSuspendedHold=false;s.rollPaint=null;s.rollingFrames=0;s.rollingDash=false;s.swingCount++;
        if(brush)s.brushNearestOrdinal=(s.brushNearestOrdinal||0)+1;
      }
    }else if(input.fire&&!rapidBrush&&!s.rollHoldBroken&&(a.grounded||runner.rolling)&&!s.pending&&runner.cooldown<=EPS){
      // Keep an established brush/roller-down action through a jump or a
      // transient downhill air frame. rolling() independently requires real
      // ground contact before paint, damage or ink cost, and clears the old
      // stripe so landing cannot connect across the airborne path.
      runner.rolling=true;runner.s3RollerSuspendedHold=!a.grounded;rolling(runner,r,dt);
    }
    else {
      runner.rolling=false;runner.s3RollerSuspendedHold=false;s.rollPaint=null;s.rollingFrames=0;s.rollingDash=false;
      if(!input.fire&&!s.pending&&runner.cooldown<=EPS)s.rollHoldBroken=false;
    }
  }
  function slosh(runner,r,input,s) {
    if(!input.fire||runner.cooldown>EPS||s.pending)return;
    const a=runner.a,t=weaponParam(r);
    if(pay(runner,finite(t.InkConsume,.076)*100*inkMod(runner.a))) {
      if(catalogSlosherHasSweptAim(t,r.sourceActor))resetBloblobberYawSweep(s);
      beginPending(s,finite(t.SwingLiftFrame,12),()=>{emitUnits(runner,r,'slosh');runner.firingT=.35;});
      // The source-funded SwingLiftFrame also owns the original Slosher heave.
      runner.slosh=0;runner.firingT=.35;a.fireFacing=.5;
      a.character?.trigger('slosh');
      runner.cooldown=finite(t.RepeatFrame,29)/HZ;
    }
  }
  function dualies(runner,r,input,s,dt) {
    const a=runner.a,t=r.parameters.SideStepParam||{};
    if(s.slideRunner){
      slidePaint(r,s,!s.roll&&!s.slip);
      if(!s.roll&&!s.slip)s.slideRunner=null;
    }
    if(s.slip){s.slip.t=Math.min(s.slip.dur,s.slip.t+dt);if(s.slip.t+EPS>=s.slip.dur){s.slip=null;a.vel.x=a.vel.z=0;}}
    if(s.roll){
      // Explicit SideStep.ChargeFrame is pre-roll anticipation, separate from
      // MoveFrame. Match the existing native startup clock contract; omitted
      // defaults on the other additions remain unchanged.
      if(s.roll.startup>EPS){s.roll.startup=Math.max(0,s.roll.startup-dt);return;}
      const roll=s.roll;roll.remaining-=dt;roll.t=Math.min(roll.dur,roll.t+dt);
      if(roll.remaining<=EPS){
        s.roll=null;s.turret=roll.recovery;s.turretHeld=true;
        // Sparse omitted distances or timing are not fabricated. Only the
        // explicit ground/air distance + frame pair admits a new slip phase.
        const slipDistance=a.grounded?t.SlipMoveDistGnd:t.SlipMoveDistAir;
        if(slipDistance>0&&t.SlipMoveFrame>0)s.slip={t:0,dur:t.SlipMoveFrame/HZ,distance:slipDistance,direction:roll.direction};
        else a.vel.x=a.vel.z=0;
      }else{
        // Tetra may fire while travelling, but those rounds still use the
        // ordinary cone, collision row and cadence. Recovery starts only once
        // the physical movement phase ends, including on chained dodges.
        if(t.IsShootableInMove)auto(runner,r,input,s,dt);
        return;
      }
    }else if(s.turret>0){
      s.turret=Math.max(0,s.turret-dt);if(s.turret<=EPS)s.rolls=0;
    }
    const funded=a.ink+EPS>=finite(weaponParam(r).InkConsume,.0092)*100*inkMod(a);
    if(s.turret>EPS&&input.fire&&funded)s.turretHeld=true;
    if(s.turretHeld&&(!input.fire||s.turret<=EPS&&a.intent.move.lengthSq()>.0001||!funded))s.turretHeld=false;
    const shot=weaponParam(r),ground=finite(shot.Stand_DegSwerve,0);
    runner.spread=catalogDualiesTurret(s)?finite(shot.LapOver_DegSwerve,0)
      :catalogAngularEnvelope('dualies',!!a.grounded,ground,finite(shot.Jump_DegSwerve,ground),s.jumpAge,a.s3?.modifiers?.actionAirSpread??0,shot);
    const old=runner.cooldown;auto(runner,r,input,s,dt);
    if(runner.cooldown>old+EPS&&catalogDualiesTurret(s))runner.cooldown=finite(weaponParam(r).LapOver_RepeatFrame,4)/HZ;
    // The Bot timer follows the actual stance on the same tick it expires.
    // No player inputs, physics, cadence or turret state are changed.
    if(a.isBot&&a.bot?._gaenTurretT>0&&r.sourceActor==='WeaponManeuverLong'&&!s.roll&&!catalogDualiesTurret(s))a.bot._gaenTurretT=0;
  }
  // Catalogue Dualies keep the aiming stance through the roll, the post-roll
  // slide and the turret, exactly as the legacy runner does with dodge/lockT:
  // the body faces the aim instead of swinging toward the roll direction.
  const nativeFiringPose=R.firingPose;
  R.firingPose=function(){
    if(nativeFiringPose.call(this))return true;
    const r=this.a?.weapon?.catalogRecord,s=this.catalogState;
    return r?.family==='dualies'&&!r.legacy&&s?.id===r.id&&!!(s.roll||s.slip||s.turret>EPS);
  };
  const nativeDodge=R.tryDodge,nativeHorizontal=Actor.prototype._horizontal;
  R.tryDodge=function(move){
    const a=this.a,r=a.weapon.catalogRecord;
    if(!r)return nativeDodge?.call(this,move);
    if(r.family!=='dualies'||a.remote||!a.alive||a.form!=='kid'||a.specialActive||a.superJumpState||a.climbing||this.aimingSub||a.intent.sub||!a.intent.fire||!move||move.lengthSq()<=EPS)return false;
    const s=state(this),t=r.parameters.SideStepParam||{};
    if(s.roll||s.rolls>=finite(t.RepeatCnt,2)||!pay(this,finite(t.InkConsume,.07)*100*inkMod(a),finite(t.InkRecoverStop,a.weapon.inkRecoverStop*HZ)/HZ))return false;
    // Flush the previous endpoint before a same-tick chained roll replaces
    // its distance accumulator; otherwise the last fraction of the stroke
    // disappears at turns. Denied rolls never create a new stroke.
    slidePaint(r,s,true);
    const duration=finite(t.MoveFrame,12)/HZ,direction=move.clone().setY(0).normalize(),startup=Math.max(0,finite(t.ChargeFrame,0))/HZ;
    s.slip=null;s.turretHeld=false;
    const moveDist=finite(t.MoveDist,CATALOG_DUALIES_DEFAULT_MOVE_DIST);
    s.roll={remaining:duration,t:0,dur:duration,distance:moveDist,speed:moveDist/duration,
      kd:a.grounded?t.MoveStepKd:t.MoveStepKd_Air,direction,paintStart:a.pos.clone(),startup,startupDur:startup,
      token:this.s3CatalogDodgeSequence=(this.s3CatalogDodgeSequence||0)+1};s.rolls++;
    s.slideRunner={a,dodge:s.roll,_dodgeDir:direction};
    s.roll.recovery=finite(s.rolls===finite(t.RepeatCnt,2)?t.UnrelaxFrameMove_Last:t.UnrelaxFrameMove,32)/HZ;
    s.turret=0;
    s.stop=finite(s.rolls===finite(t.RepeatCnt,2)?t.UnrelaxFrameNoSquid_Last:t.UnrelaxFrameNoSquid,32)/HZ+duration+startup;
    writeCatalogDualiesVelocity(a,DT);
    this.cooldown=finite(t.UnrelaxFrameNoWeapon,0)/HZ;
    // The native Character expects the world move transformed to root space
    // and this weapon's sourced MoveFrame. The gameplay roll above is unchanged.
    const cy=Math.cos(a.yaw),sy=Math.sin(a.yaw);
    a.character.trigger('dodge',{x:direction.x*cy-direction.z*sy,z:direction.x*sy+direction.z*cy,t:duration});
    emit('weapon:dodge',{actor:a,dir:direction.clone()});return true;
  };
  Actor.prototype._horizontal=function(dt,isSquid,onEnemy,extra){
    if(writeCatalogDualiesVelocity(this,dt))return;
    const s=this.weaponRunner?.catalogState,motion=s?.roll||s?.lunge;
    if(this.weapon.catalogRecord&&motion){
      if(motion===s.lunge){saberStepSpeed(motion,dt,this.grounded);motion._horzStepped=true;} // retail slide-ground state is not recovered
      this.vel.x=motion.direction.x*motion.speed;this.vel.z=motion.direction.z*motion.speed;return;}
    if(onEnemy&&brushRollIgnoresEnemyInk(this))onEnemy=false;
    return arguments.length<=3?nativeHorizontal.call(this,dt,isSquid,onEnemy):nativeHorizontal.call(this,dt,isSquid,onEnemy,extra);
  };
  const launchedCanopies = new Set();
  let canopyVisualSerial=0;
  // Read-only, bounded serialization of world-owned purge poses. Remote
  // presentation consumers never receive this Set or enter its simulation.
  P.s3WriteBrellaCanopyPresentation=function(owner,row,offset,max){
    let count=0;
    for(const c of launchedCanopies){
      if(c.owner!==owner||c.remaining<=EPS||c.hp<=0||count>=max)continue;
      const k=offset+count*9;
      row[k]=c.visualSerial;row[k+1]=c.visualWeaponId;row[k+2]=c.remaining;
      row[k+3]=c.pos.x;row[k+4]=c.pos.y;row[k+5]=c.pos.z;
      row[k+6]=c.dir.x;row[k+7]=c.dir.y;row[k+8]=c.dir.z;
      count++;
    }return count;
  };
  function stampCanopyPoint(c,point){
    base.copy(point);base.y+=.15;
    const h=G.physics.raycast(base,down,1.5,floorHit,true);
    if(h.hit&&h.normal.y>=.5)paint(c.owner,h.point,c.paintRadius,1,null,h.face,mainInkFootprint('brella'));
  }
  function canopyTrail(c){
    const spacing=Math.max(.1,c.paintRadius*.5);
    if(!c.paintLast){c.paintLast=c.pos.clone();c.paintCarry=0;stampCanopyPoint(c,c.pos);return;}
    const distance=c.paintLast.distanceTo(c.pos);
    if(distance>EPS){
      for(let d=spacing-c.paintCarry;d<=distance+EPS;d+=spacing)
        stampCanopyPoint(c,(c.paintPoint||=c.pos.clone()).copy(c.paintLast).lerp(c.pos,Math.min(1,d/distance)));
      c.paintCarry=(c.paintCarry+distance)%spacing;
      if(c.paintCarry<EPS||spacing-c.paintCarry<EPS)c.paintCarry=0;
    }
    c.paintLast.copy(c.pos);
  }
  const worldUpdate = P.update;
  P.s3FlushCatalogSplashBirths=function(){advanceSplashDrops(this,0,G,PLAYER.waterY);};
  P.update = function(dt,...args){
    if(Number.isFinite(dt)&&dt>0)for(const c of launchedCanopies){
      // Physics owns one 60Hz clock; 30/120Hz rendering cannot change gravity,
      // terrain contacts, damage cadence or the distance-based paint budget.
      c.carry+=dt;
      while(c.carry+EPS>=DT&&c.remaining>EPS&&c.hp>0){
        c.carry=Math.max(0,c.carry-DT);c.contactTime+=DT;c.prev.copy(c.pos);
        c.velocity.y-=c.gravity*DT;
        c.next.copy(c.pos).addScaledVector(c.velocity,DT);
        const length=c.pos.distanceTo(c.next);let fraction=Infinity;
        // Three reused probes cover center and lateral cloth rim. Do not move
        // the shield centre to a rim hit point. Floor support remains separate.
        for(let side=-1;side<=1;side++){
          c.edgeFrom.copy(c.pos).addScaledVector(c.side,side*c.radius);
          c.edgeTo.copy(c.next).addScaledVector(c.side,side*c.radius);
          const obstruction=G.physics.segment(c.edgeFrom,c.edgeTo,hit,true);
          if(obstruction.hit&&obstruction.normal.y<.5){
            const t=obstruction.dist/Math.max(EPS,length);
            if(t<fraction){fraction=t;c.wallNormal.copy(obstruction.normal);}
          }
        }
        if(fraction<=1){
          c.next.lerpVectors(c.pos,c.next,Math.max(0,fraction)).addScaledVector(c.wallNormal,.02);
          // Slide on a contact plane, retaining gravity on a vertical wall.
          const inward=c.velocity.dot(c.wallNormal);
          if(inward<0)c.velocity.addScaledVector(c.wallNormal,-inward);
        }
        // The local support probe cannot snap from a high ledge to a distant
        // floor. Step allowance is an INKWAVE reconstruction; Nintendo's
        // FootSplashShapeCastOffset is a paint field, not a step-height source.
        c.probe.copy(c.next);c.probe.y+=c.supportStep;
        const floor=G.physics.raycast(c.probe,down,c.clearance+c.supportStep+Math.max(0,c.prev.y-c.next.y),floorHit,true);
        if(floor.hit&&floor.normal.y>=.5&&c.velocity.y<=0&&floor.point.y+c.clearance>=c.next.y-EPS&&floor.point.y<=c.prev.y-c.clearance+c.supportStep+EPS){
          c.next.y=floor.point.y+c.clearance;c.velocity.y=0;c.grounded=true;
        }else c.grounded=false;
        c.pos.copy(c.next);c.remaining=Math.max(0,c.remaining-DT);
        if(c.pos.y<PLAYER.waterY-1.8)c.remaining=0;
        if(c.remaining<=EPS||c.hp<=0)break;
        canopyTrail(c);
        c.contacts ||= new Map();
        for(const enemy of G.actors||[])if(enemy.alive&&enemy.team!==c.owner.team&&c.contactTime-(c.contacts.get(enemy)??-Infinity)+EPS>=30/HZ&&enemy.pos.distanceTo(c.pos)<c.radius+PLAYER.radius&&G.physics.los(c.pos,enemy.pos)){
          withObjectDamageCause({owner:c.owner,type:'canopy',catalog:{r:c.record}},()=>G.projectiles.applyHit(c.owner,enemy,finite(c.record.parameters.spl__BulletShelterCanopyParam.CanopyDamage,300)/10,c.weaponId));c.contacts.set(enemy,c.contactTime);
        }
      }
      if(c.remaining<=EPS||c.hp<=0){retireDetachedCanopy(c);launchedCanopies.delete(c);continue;}
      showDetachedCanopy(api,c.owner,c,c.weaponId);
    }
    return worldUpdate.call(this,dt,...args);
  };
  function heldCanopyFoot(a,canopy,c,measure,wasOpen,dt){
    const radius=c.FootSplashPaintRadius,wait=c.FootSplashWaitFrame,span=c.FootSplashSpanFrame;
    // Connect only complete, explicit source rows. Normal/Wide omit the
    // timing fields; do not invent their type defaults. Zero interval means
    // no wait before the next fixed-frame attempt, not permanent retirement.
    if(!Number.isFinite(radius)||!Number.isFinite(wait)||!Number.isFinite(span)||radius<=0||wait<0||span<0)return;
    if(!canopy.open){canopy.footFrames=0;canopy.footNext=wait;return;}
    canopy.footFrames=wasOpen?(canopy.footFrames||0)+dt*HZ:
      clamp(canopy.age*HZ-measure.open,0,dt*HZ);
    if(!wasOpen)canopy.footNext=wait;
    while(canopy.footFrames+EPS>=(canopy.footNext??wait)){
      canopy.footNext=(canopy.footNext??wait)+Math.max(1,span);
      if(a.grounded&&!a.remote&&a.alive!==false){
        base.copy(a.pos);base.y+=.15;
        const h=G.physics.raycast(base,down,.4,floorHit,true);
        if(h.hit&&h.normal.y>=.5)paint(a,h.point,radius,1,null,h.face,mainInkFootprint(a.weapon));
      }
    }
  }
  function brella(runner,r,input,s,dt) {
    const a=runner.a,p=r.parameters,measure=BRELLA_MEASURED[r.sourceActor],t=weaponParam(r),c=p.spl__BulletShelterCanopyParam||{};
    const canopy=s.canopy;
    if(canopy){
      const wasOpen=canopy.open;
      // Released/closed time cannot fund the next press's opening or purge.
      // A newly admitted shot still supplies its own startup/open clocks.
      canopy.age=input.fire?canopy.age+dt:0;
      {canopy.pos.copy(a.pos).addScaledVector(a.aimDir,measure.radius);canopy.pos.y+=.8;canopy.dir.copy(a.aimDir);
        // Prep belongs to the admitted pre-opening canopy only; do not prolong after input cancellation.
        if(canopy.preparing)canopy.preparing=!!input.fire&&canopy.age*HZ+EPS<measure.open;
        canopy.open=!!input.fire&&canopy.age*HZ+EPS>=measure.open;
        if(canopy.open){
          const total=p.spl__WeaponShelterCanopyParam.InkConsumeUmbrella||0;
          if(!pay(runner,Number.isFinite(measure.launch)?total*100/measure.launch*HZ*dt*inkMod(a):0,finite(t.InkRecoverStopCharge,20)/HZ))canopy.open=false;
        }
        if(canopy.open)heldCanopyActors.add(a);else heldCanopyActors.delete(a);
        heldCanopyFoot(a,canopy,c,measure,wasOpen,dt);
        if(canopy.open&&canopy.age*HZ+EPS>=measure.open+measure.launch&&p.spl__WeaponShelterCanopyParam.IsCanopyShot!==false){
          canopy.launched=true;canopy.remaining=finite(c.CanopyFrame,300)/HZ;
          s.naked=finite(c.CanopyNakedFrame,330)/HZ;
          canopy.owner=a;canopy.weaponId=r.id;canopy.speed=finite(c.CanopyInitSpeed,7.92);canopy.paintRadius=finite(c.CanopyPaintRadius,1);
          // Preserve the existing canopy world-unit speed convention. Gravity is
          // interpreted in the same seconds domain; retail unit conversion and
          // slope friction remain unverified, recorded in the family audit.
          canopy.velocity=canopy.dir.clone().multiplyScalar(canopy.speed);
          const inherit=a.grounded?finite(c.CanopySpeedGroundAddScale,0):finite(c.CanopySpeedAirAddScaleXZ,0);
          canopy.velocity.x+=a.vel.x*inherit;canopy.velocity.z+=a.vel.z*inherit;
          if(a.grounded)canopy.velocity.y+=a.vel.y*inherit;
          canopy.gravity=finite(c.CanopyGravity,0);canopy.carry=0;canopy.contactTime=G.time;canopy.clearance=.8;
          canopy.supportStep=.4; // reconstruction, not an extracted canopy movement default
          canopy.prev=canopy.pos.clone();canopy.next=canopy.pos.clone();canopy.probe=canopy.pos.clone();
          canopy.edgeFrom=canopy.pos.clone();canopy.edgeTo=canopy.pos.clone();canopy.wallNormal=canopy.pos.clone();
          canopy.side=new THREE.Vector3(canopy.dir.z,0,-canopy.dir.x).normalize();
          canopy.visualSerial=++canopyVisualSerial;canopy.visualWeaponId=a.weapon.id;
          heldCanopyActors.delete(a);
          canopy.record=r;canopy.visualSource=a.character?.weapon?.def;launchedCanopies.add(canopy);showDetachedCanopy(api,a,canopy,r.id);s.canopy=null;
          canopyTrail(canopy);
        }}
      if(canopy.open||canopy.launched){
        canopy.contacts ||= new Map();
        for(const enemy of G.actors||[])if(enemy.alive&&enemy.team!==a.team&&G.time-(canopy.contacts.get(enemy)??-Infinity)>=30/HZ&&
          enemy.pos.distanceTo(canopy.pos)<canopy.radius+PLAYER.radius&&G.physics.los(canopy.pos,enemy.pos)){
          withObjectDamageCause({owner:a,type:'canopy',catalog:{r}},()=>G.projectiles.applyHit(a,enemy,finite(c.CanopyDamage,300)/10,r.id));canopy.contacts.set(enemy,G.time);
        }
      }
    }
    const continuous=r.sourceActor==='WeaponShelterCompact';
    if(input.fire&&(input.firePressed||continuous)&&runner.cooldown<=EPS&&!s.pending){
      if(!pay(runner,finite(t.InkConsume,.05)*100*inkMod(a)))return;
      if(s.naked<=EPS&&!s.canopy)s.canopy={hp:finite(c.CanopyHP,measure.hp*10)/10,age:0,open:false,launched:false,
        pos:a.pos.clone(),dir:a.aimDir.clone(),radius:finite(c.CanopyColRadius,measure.radius)};
      if(s.canopy&&!s.canopy.launched&&!continuous){s.canopy.age=-measure.startup/HZ;s.canopy.preparing=true;}
      beginPending(s,measure.startup,()=>{emitPellets(runner,r);runner.firingT=.35;});
      runner.cooldown=measure.repeat/HZ;
    }
  }
  const nativeDefense=P.kitDefenseCandidate;
  function hurtCanopy(a,s,c,damage){
    const raw=(c.record||a.weapon.catalogRecord).parameters.spl__BulletShelterCanopyParam;
    c.hp=Math.max(0,c.hp-damage*(c.launched?finite(raw.CanopyAttackedDamageRate,.5):1));
    if(c.hp<=0){heldCanopyActors.delete(a);if(c.launched){retireDetachedCanopy(c);launchedCanopies.delete(c);}else{s.canopy=null;s.naked=finite(raw.CanopyNakedFrame,330)/HZ;}}
  }
  P.kitDefenseCandidate=function(p){
    let best=nativeDefense?.call(this,p)||null;
    // Keep native defense and active-shield ordering, but avoid all actor scans
    // and segment setup when no held/purged catalogue shield is active.
    if(!heldCanopyActors.size&&!launchedCanopies.size)return best;
    let len=-1;
    if(heldCanopyActors.size){
      for(const a of G.actors||[]){
        const s=a.weaponRunner?.catalogState,c=s?.canopy;
        if(a.team===p.team||!c||!c.launched&&!a.alive||!c.open&&!c.launched||c.hp<=0)continue;
        if(len<0)len=p.prev.distanceTo(p.pos);
        const t=canopyEntry(p.prev,p.pos,c,Math.max(0,finite(p.size,.1)));
        if(t==null||t*len>=(best?.distance??Infinity))continue;
        best={brella:true,damageTarget:c,distance:t*len,point:p.prev.clone().lerp(p.pos,t),onHit:(shot=p)=>{
          if(shot.ghost)return;
          hurtCanopy(a,s,c,finite(shot.damage,finite(shot.catalog?.descriptor.damage,0)));
        }};
      }
    }
    for(const c of launchedCanopies){
      const a=c.owner,s=a.weaponRunner?.catalogState;
      if(a.team===p.team||!c.launched&&!a.alive||!c.open&&!c.launched||c.hp<=0)continue;
      if(len<0)len=p.prev.distanceTo(p.pos);
      const t=canopyEntry(p.prev,p.pos,c,Math.max(0,finite(p.size,.1)));
      if(t==null||t*len>=(best?.distance??Infinity))continue;
      best={brella:true,damageTarget:c,distance:t*len,point:p.prev.clone().lerp(p.pos,t),onHit:(shot=p)=>{
        if(shot.ghost)return;
        hurtCanopy(a,s,c,finite(shot.damage,finite(shot.catalog?.descriptor.damage,0)));
      }};
    }
    return best;
  };
  // Owner-side online defense uses the actual final projectile segment sent
  // with this hit. Missing legacy evidence leaves actor damage to its existing
  // owner; a frontal attacker is never proof of a canopy intersection.
  const nativeApplyHit=P.applyHit;
  P.applyHit=function(attacker,victim,damage,wid,...args){
    const geometry=this.s3IncomingHitGeometry;
    if(G.netm?._applyingHit&&victim&&!victim.remote&&attacker?.remote&&WEAPONS[wid]&&validProjectileHitGeometry(geometry)){
      const from=base.set(geometry[0],geometry[1],geometry[2]),to=dir.set(geometry[3],geometry[4],geometry[5]);
      const probe={owner:attacker,team:attacker.team,prev:from,pos:to,size:geometry[6],damage,ghost:false};
      const candidate=this.kitDefenseCandidate(probe);
      if(candidate?.brella&&candidate.distance<=from.distanceTo(to)+EPS){
        const terrain=G.physics.segment(from,candidate.point,hit,true);
        if(!terrain.hit){candidate.onHit(probe);return 'accepted';}
      }
    }
    return nativeApplyHit.call(this,attacker,victim,damage,wid,...args);
  };
  P.clear=function(...args){for(const c of launchedCanopies)retireDetachedCanopy(c);launchedCanopies.clear();heldCanopyActors.clear();for(const a of G.actors||[])if(a.weaponRunner?.catalogState)cancel(a.weaponRunner);return clear.apply(this,args);};
  const startSpecial=Actor.prototype._startSpecial;
  Actor.prototype._startSpecial=function(...args){const before=this.stats?.specials;const result=startSpecial.apply(this,args);
    if(this.stats?.specials>before&&this.weapon.catalogRecord)cancel(this.weaponRunner);return result;};
  on?.('special:use',({actor})=>{if(actor?.weapon?.catalogRecord)cancel(actor.weaponRunner);});
  const repairCanopy=actor=>{
    const r=actor?.weapon?.catalogRecord;
    if(!actor?.alive||actor.remote||!r?.parameters.spl__WeaponShelterCanopyParam?.IsRecoverCanopyByKill)return;
    const s=state(actor.weaponRunner),c=s.canopy;
    s.naked=0;
    if(c&&!c.launched)c.hp=finite(r.parameters.spl__BulletShelterCanopyParam.CanopyHP,2000)/10;
  };
  on?.('splatted',({victim,attacker})=>{if(attacker&&attacker!==victim&&attacker.team!==victim.team)repairCanopy(attacker);});
  on?.('actor:assist',({actor})=>repairCanopy(actor));

  R.update=function(dt,input){
    const a=this.a,r=a.weapon.catalogRecord;
    if(!r)return legacyUpdate.call(this,dt,input);
    const s=state(this);
    if(s.canopy?.preparing&&(!input.fire||input.sub||a.form!=='kid'||a.remote||!a.alive||a.specialActive||a.superJumpState||this.aimingSub))s.canopy.preparing=false;
    const throwBlocked=r.family==='splatana'&&!!(input.sub||input.subReleased)&&catalogSplatanaThrowBlocked(a);
    // A held sub may cancel a main charge, but not erase an emitted swing's
    // existing recovery. Its preparation starts once that same clock expires.
    if(input.sub&&!throwBlocked||a.specialActive||a.superJumpState||!a.alive||r.family==='dualies'&&a.form==='squid'||r.family==='brella'&&a.form!=='kid')cancel(this);
    if(r.family==='splatana'&&a.form!=='kid'&&(s.pending||s.melee||s.lunge))cancel(this);
    if(r.family==='brush'){
      // Wiki: the foot-paint phase restarts after about 40F without a flick.
      if(input.fire||input.brushRapid||s.pending)s.brushNearestIdle=0;
      else if((s.brushNearestIdle=(s.brushNearestIdle||0)+dt*HZ)>40)
        s.brushNearestOrdinal=0;
    }
    // Rebuild/cure belong to elapsed weapon life, including squid form and
    // sub/special use. Previously both clocks lived behind the kid/fire gate.
    if(r.family==='brella'&&Number.isFinite(dt)&&dt>0&&!a.remote&&a.alive){
      s.naked=Math.max(0,s.naked-dt);
      const canopy=s.canopy,c=r.parameters.spl__BulletShelterCanopyParam;
      if(canopy&&!canopy.open&&!canopy.launched&&(a.submerged||a.climbing))
        canopy.hp=Math.min(finite(c.CanopyHP,BRELLA_MEASURED[r.sourceActor].hp*10)/10,
          canopy.hp+finite(c.CanopyCureHPPerFrame,25)/10*HZ*dt);
    }
    if(a.form==='squid'){
      if(s.chargeF>0||s.stream>0)cancel(this,true);
      if(s.stored){s.stored.remaining-=dt;if(s.stored.remaining<=EPS)s.stored=null;}
    }
    // Native/kit update readers use these four flags for sub-weapon logic.
    // Allocate once per runner instead of per 60 Hz update.
    const subInp=this._catalogSubInput||(this._catalogSubInput={fire:false,firePressed:false,sub:false,subReleased:false});
    subInp.sub=!throwBlocked&&input?.sub;subInp.subReleased=!throwBlocked&&input?.subReleased;
    legacyUpdate.call(this,dt,subInp);
    if(!Number.isFinite(dt)||dt<=0||a.remote||!a.alive||a.specialActive||a.superJumpState){
      if(r.family==='splatling')G.audio?.syncSpinnerCharge?.(this);
      return;
    }
    // Wiki: orientation changes continuously even while swimming/unarmed.
    // Use explicit per-weapon forward/reverse rates; omitted tilt keep/reset
    // semantics remain unverified, rather than inventing a 45F freeze.
    if(r.family==='stringer'){
      advanceBowTilt(this,r,dt);
    }
    if(r.family==='splatana'){
      if(a.form==='kid')recordSaberStick(s,a,dt*HZ,r.parameters.spl__WeaponSaberParam.SwingParam.StepStartStickHistoryFrame);
      else if(s.stepStick){s.stepStick.fill(0);s.stepStickFrames=0;s.stepStickAt=0;}
    }
    s.stop=Math.max(0,s.stop-dt);
    const isAngular=s.isAngular??ANGULAR_FAMILIES.has(r.family);
    if(r.family!=='splatling') {
      s.accuracy.advance(dt);
      if(isAngular)advanceCatalogJumpClock(s,a,r.family,dt);
    }
    // The legacy runner's _spreadDeg returns zero for kind='catalog'.
    // Restore the sourced per-family cone on idle and cooldown frames so the
    // reticle/shot guide does not flicker to perfect accuracy between rounds.
    // The firing branch may still replace this with a mode-specific shot cone.
    if(isAngular){
      const t=weaponParam(r),ground=finite(t.Stand_DegSwerve,0),jump=finite(t.Jump_DegSwerve,ground);
      const age=r.family==='splatling'&&Number.isFinite(a.s3SplatlingJumpAgeFrames)
        ?a.s3SplatlingJumpAgeFrames/HZ:s.jumpAge;
      this.spread=r.family==='dualies'&&catalogDualiesTurret(s)?finite(t.LapOver_DegSwerve,0)
        :catalogAngularEnvelope(r.family,!!a.grounded,ground,jump,age,
          a.s3?.modifiers?.actionAirSpread??0,t);
    }
    if(s.lunge){
      if(s.lunge._horzStepped)s.lunge._horzStepped=false;
      else saberStepSpeed(s.lunge,dt,a.grounded);
      if(s.lunge.remaining<=EPS)s.lunge=null;
    }
    if(s.melee)saberMelee(this,r,s.melee,dt);
    // Snapshot the latest 60Hz aim delta while the admitted Bloblobber
    // swing winds up. This is the same input sample used by native Sloshers;
    // only the later bubble yaw offsets depend on it.
    if(r.family==='slosher'&&s.pending&&catalogSlosherHasSweptAim(weaponParam(r),r.sourceActor))
      sampleBloblobberWindupYaw(s,a.aimDir);
    if(s.pending){s.pending.remaining-=dt;if(s.pending.remaining<=EPS){
      const pending=s.pending;s.pending=null;pending.fire();
      if(r.family==='slosher'&&catalogSlosherHasSweptAim(weaponParam(r),r.sourceActor))
        resetBloblobberYawSweep(s);
    }}
    if(r.family==='slosher')this.slosh=s.pending?Math.max(0,a.weapon.windup-s.pending.remaining):-1;
    if(a.form!=='kid'||input.sub||this.aimingSub){
      this.rolling=false;this.s3RollerSuspendedHold=false;s.rollPaint=null;s.rollingFrames=0;s.rollingDash=false;s.swingBuffer=0;s.rollHoldBroken=false;
      s.pressed=!!input.fire;
      if(r.family==='splatling')G.audio?.syncSpinnerCharge?.(this);
      return;
    }
    if(r.family==='shooter'||r.family==='blaster')auto(this,r,input,s,dt);
    else if(r.family==='dualies')dualies(this,r,input,s,dt);
    else if(r.family==='roller'||r.family==='brush')swing(this,r,input,s,dt);
    else if(r.family==='slosher')slosh(this,r,input,s);
    else if(r.family==='brella')brella(this,r,input,s,dt);
    else if(r.family==='splatana')saberReserve(this,r,input,s,dt);
    else charge(this,r,input,s,dt);
    if(r.family==='splatling')G.audio?.syncSpinnerCharge?.(this);
    s.frame=input.fire?s.frame+dt*HZ:0;s.pressed=!!input.fire;
  };
  return {records:RECORDS.size,limits:CATALOG_MODEL_LIMITS};
}

// Pinned S3 11.3.0: spl__SpawnBulletAdditionMovePlayerParam.
// Apply explicit source axes only. Body-yaw local X/right and Z/forward follow
// the existing native Shooter/Dualies/Roller/Slosher owners; the sparse table
// does not recover Nintendo's omitted defaults or additional clamps.
export function applyCatalogPlayerVelocity(projectile, { guide = false } = {}) {
  const state = projectile?.catalog, actor = projectile?.owner;
  if (!state || state.r?.legacy !== false || !actor || actor.remote || projectile.ghost ||
      state.playerVelocityApplied || !projectile.vel) return false;
  const spec = state.r.parameters?.spl__SpawnBulletAdditionMovePlayerParam;
  state.playerVelocityApplied = true;
  if (!spec) return false;
  const velocity = actor.vel, out = projectile.vel;
  const outX=out.x,outY=out.y,outZ=out.z;
  if (!Number.isFinite(outX)||!Number.isFinite(outY)||!Number.isFinite(outZ)) return false;
  if (Number.isFinite(actor.yaw) && Number.isFinite(velocity?.x) && Number.isFinite(velocity?.z)) {
    const sx = Math.sin(actor.yaw), cz = Math.cos(actor.yaw);
    const x = Number.isFinite(spec.XRate) ? (velocity.x * cz - velocity.z * sx) * spec.XRate : 0;
    const z = Number.isFinite(spec.ZRate) ? (velocity.x * sx + velocity.z * cz) * spec.ZRate : 0;
    out.x += x * cz + z * sx;
    out.z += z * cz - x * sx;
  }
  const y = velocity?.y;
  const rate = y < 0 ? spec.YMinusRate : spec.YPlusRate;
  if (Number.isFinite(y) && Number.isFinite(rate) && !(guide && y < 0 && spec.GuideYMinusZero === true))
    out.y += y * rate;
  return true;
}

// The native queue stores delayed globs before they become live. Record their
// owner/life now, then inherit motion and publish their packet at actual birth.
export function queueCatalogBirth(projectile, game, muzzle) {
  const state = projectile?.catalog, actor = projectile?.owner;
  if (!state || state.r?.legacy !== false || !actor || actor.remote || projectile.ghost ||
      !(projectile.delay > 0)) return false;
  const runnerState = actor.weaponRunner?.catalogState;
  const yaw = Number.isFinite(actor.yaw) ? actor.yaw : 0;
  const sx = Math.sin(yaw), cz = Math.cos(yaw);
  const dx = projectile.pos.x - muzzle.x, dz = projectile.pos.z - muzzle.z;
  state.birthPending = {
    actor, weapon: actor.weapon, runnerState, epoch: runnerState?.birthEpoch || 0,
    nid: actor.nid, peer: actor.owner, inMatch: Array.isArray(game?.actors) && game.actors.includes(actor),
    offsetX: dx * cz - dz * sx, offsetY: projectile.pos.y - muzzle.y, offsetZ: dx * sx + dz * cz,
  };
  return true;
}

// false means an admitted delayed volley was cancelled before this glob existed.
// The caller retires it without damage, paint or a network projectile packet.
export function releaseCatalogBirth(system, projectile, game) {
  const state = projectile?.catalog, birth = state?.birthPending;
  if (!birth) return true;
  const actor = projectile.owner, runnerState = actor?.weaponRunner?.catalogState;
  state.birthPending = null;
  if (!actor || actor !== birth.actor || actor.remote || projectile.ghost || actor.alive === false ||
      (Number.isFinite(actor.hp) && actor.hp <= 0) || actor.specialActive || actor.weapon !== birth.weapon ||
      runnerState !== birth.runnerState || (runnerState?.birthEpoch || 0) !== birth.epoch ||
      actor.nid !== birth.nid || actor.owner !== birth.peer ||
      (birth.inMatch && !game?.actors?.includes(actor))) return false;
  if(birth.originOffset){
    playerLocalOrigin(actor,birth.originOffset,projectile.pos);
    projectile.prev.copy(actor.pos);projectile.prev.y+=actor.form==='squid'?.4:1.05;
    constrainMuzzle(game.physics,projectile.prev,projectile.pos);
  }else system._muzzle(actor, projectile.pos);
  const yaw = Number.isFinite(actor.yaw) ? actor.yaw : 0;
  const sx = Math.sin(yaw), cz = Math.cos(yaw);
  projectile.pos.x += birth.offsetX * cz + birth.offsetZ * sx;
  projectile.pos.y += birth.offsetY;
  projectile.pos.z += birth.offsetZ * cz - birth.offsetX * sx;
  projectile.prev.copy(projectile.pos); projectile.start.copy(projectile.pos);
  projectile.delay = 0;
  const launch = birth.sloshLaunch;
  if (launch) {
    const unit = state.descriptor.packet;
    const baseSpeed = finite(actor.grounded ? unit.SpawnSpeedGround : unit.SpawnSpeedAir, 1);
    const speed = launch.speed + (baseSpeed - launch.sourceBaseSpeed) * HZ;
    if (launch.unitAimState) {
      const uAim = launch.unitAimState;
      if (!uAim.resolved) {
        const d = actor.aimDir;
        if (d && d.lengthSq() > EPS) {
          const inv = 1 / Math.sqrt(d.x * d.x + d.y * d.y + d.z * d.z);
          const dx = d.x * inv, dy = d.y * inv, dz = d.z * inv;
          uAim.baseYaw = Math.atan2(dx, dz);
          uAim.basePitch = Math.atan2(dy, Math.hypot(dx, dz));
        } else {
          const d0 = launch.direction;
          uAim.baseYaw = Math.atan2(d0.x, d0.z) - launch.yawOffset * RAD;
          uAim.basePitch = Math.atan2(d0.y, Math.hypot(d0.x, d0.z)) - launch.pitchOffset * RAD;
        }
        uAim.resolved = true;
      }
      const shotYaw = uAim.baseYaw + launch.yawOffset * RAD;
      const shotPitch = uAim.basePitch + launch.pitchOffset * RAD;
      const cosPitch = Math.cos(shotPitch);
      const ax = Math.sin(shotYaw) * cosPitch, ay = Math.sin(shotPitch), az = Math.cos(shotYaw) * cosPitch;
      const liftRate = launch.sourceLiftRate * Math.hypot(ax, az);
      projectile.vel.set(ax * speed, ay * speed + speed * liftRate, az * speed);
      if (projectile._inkVolumeDirection) projectile._inkVolumeDirection.copy(projectile.vel);
    } else if (baseSpeed !== launch.sourceBaseSpeed) {
      // Keep the admitted volley direction for single-unit sloshers; update
      // only the sourced ground/air launch-speed choice at true birth.
      projectile.vel.copy(launch.direction).multiplyScalar(speed);
      projectile.vel.y += speed * launch.liftRate;
    }
  }
  applyCatalogPlayerVelocity(projectile);
  game?.netm?.recProj?.(projectile);
  return true;
}

// Receiver modes are private immutable validation data, never exposed to callers.
const GHOST_CATALOG_SHOT_MODES=Object.freeze(['normal','blaster-jump','variable','turret','horizontal','vertical','brush','slosh','pellet','arrow','saber-horizontal','saber-vertical']);
