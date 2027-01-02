import { adaptIntegratedBotSource } from './bot-integration-2099-adapter.mjs';
import { adaptBubblerMap } from './bubbler-map-adapter.mjs';
import { adaptRollerMaxPaint } from './roller-max-paint-adapter.mjs';
import { adaptHostTeams } from './lobby-host-team-adapter.mjs';
import { adaptLocalBatch01 } from './local-batch-01-adapter.mjs';
import { adaptAssistPresentation } from './assist-presentation-adapter.mjs';
import { adaptMatchHud } from './match-hud-adapter.mjs';
import { adaptChargerSurface } from './charger-surface-adapter.mjs';
import { adaptGearSub } from './gear-sub-adapter.mjs';
import { adaptContactRecovery } from './contact-recovery-adapter.mjs';
import { adaptWeaponPaintInertia } from './weapon-paint-inertia-adapter.mjs';
import { adaptWeaponEdgecases } from './weapon-edgecases-adapter.mjs';
import { adaptWeaponsFidelity } from './weapons-adapter.mjs';
import { adaptMinimapDirty } from './minimap-dirty-adapter.mjs';
import { adaptMinimapBombFuse } from './minimap-bomb-fuse-adapter.mjs';
import { adaptUuidRandom } from './uuid-random-adapter.mjs';
import { adaptRespawnLifecycle } from './respawn-lifecycle-adapter.mjs';
import { adaptStormEffects } from './storm-effects-adapter.mjs';
import { adaptAgent3WeaponPhysics } from './agent3-weapon-physics-adapter.mjs';
import { adaptPadSensitivity } from './pad-sensitivity-adapter.mjs';
import { adaptCombatRange } from './combat-range-adapter.mjs';
import { adaptChargerFieldCollision } from './charger-field-adapter.mjs';
import { adaptKitRescue } from './kit-rescue-adapter.mjs';
import { adaptRollerDepletion } from './roller-depletion-adapter.mjs';
// Apply only to a disposable BUILD tree. Upstream sources are never modified.
// Every connection has a unique exact anchor; missing/duplicated hooks are errors.
import { adaptMovementPhysics } from './movement-physics-adapter.mjs';
import { adaptBrellaGuardFacing } from './brella-guard-facing-adapter.mjs';
import { adaptFireHoldFacing } from './fire-hold-facing-adapter.mjs';
import { adaptSubSpecialFidelity } from './sub-special-adapter.mjs';
import { adaptChargerSightCache } from './charger-sight-cache-adapter.mjs';
import { adaptJuddResult } from './judd-result-adapter.mjs';
import { adaptScoreHud } from './score-hud-adapter.mjs';
import { adaptPaintSplatPool } from './paint-splat-pool-adapter.mjs';
import { adaptPaintOwnership } from './paint-ownership-adapter.mjs';
import { adaptSourcedPaintFootprint } from './source-paint-envelope-adapter.mjs';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { adaptIssue415 } from './enemy-ink-recovery-adapter.mjs';
import { adaptIssueBatch1171 } from './issue-batch-1171-adapter.mjs';
import { adaptTidalSlamGauge } from './tidal-slam-gauge-adapter.mjs';
import { adaptScorchGorge } from './scorch-gorge-adapter.mjs';
import { adaptIssue719Dodge } from './issue-719-dodge-adapter.mjs';
import { adaptWeaponCatalog } from './weapon-catalog-adapter.mjs';
import { adaptWeaponLodMaterialPacking } from './weapon-lod-material-packing-adapter.mjs';
import { adaptBodyProportion } from './body-proportion-adapter.mjs';
export const PATCH_ROOT = path.dirname(fileURLToPath(import.meta.url));
export const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');

export function replaceOnce(source, before, after, label) {
  const first = source.indexOf(before);
  if (first < 0 || source.indexOf(before, first + before.length) >= 0) {
    throw new Error(`INKWAVE patch conflict (${label}): expected exactly one connection. Review upstream changes; site was not built.`);
  }
  return source.slice(0, first) + after + source.slice(first + before.length);
}

export function checkCompatibility(src, patchRoot = PATCH_ROOT) {
  const lock = JSON.parse(fs.readFileSync(path.join(patchRoot, 'upstream-lock.json'), 'utf8'));
  const conflicts = [];
  for (const [file, hash] of Object.entries(lock.files)) {
    const abs = path.join(src, file);
    if (!fs.existsSync(abs) || sha256(fs.readFileSync(abs)) !== hash) conflicts.push(file);
  }
  if (conflicts.length) throw new Error(`INKWAVE patch compatibility review required: ${conflicts.join(', ')}. See patches/splatoon3/README.md. No unpatched fallback is published.`);
  return lock;
}

export function adaptSource(rel, code) {
  code = adaptIntegratedBotSource(rel, code);
  code = adaptWeaponCatalog(rel, code);
  code = adaptWeaponLodMaterialPacking(rel, code);
  if (rel === 'src/game/character.js') {
    code = replaceOnce(code,
      "farGeometry(w.def.body, 700); farGeometry(w.def.ink, 300);",
      "farGeometry(w.def.body, 700); farGeometry(w.def.ink, 300, w.inkFar);",
      "warm native uniform ink far geometry");
    code = replaceOnce(code,
      "x.inkFar.geometry = farT ? farGeometry(x.def.ink, 300) : x.def.ink;",
      "x.inkFar.geometry = farT ? farGeometry(x.def.ink, 300, x.inkFar) : x.def.ink;",
      "reuse warmed native uniform ink far geometry");
  }
  code = adaptBodyProportion(rel, code, replaceOnce);
  if (rel === 'src/game/bots.js') {
    code = replaceOnce(code,
      '    const tgt = this.target;\n    if (tgt && !tgt.alive && !this._targetHidden()) { this.target = null; }\n',
      "    const tgt = this.target;\n    if (tgt && !tgt.alive && !this._targetHidden()) { this.target = null; }\n    if (this.target && this.seeTimer > 1 + 1e-9 && isSegmentBlockedByEnemyScreen(G, this.a, _v.copy(this.a.pos).setY(this.a.pos.y + 1.3), _v2.copy(this.target.pos).setY(this.target.pos.y + (this.target.form === 'squid' ? 0.3 : 1.0)), this.target)) this.seeTimer = Math.min(this.seeTimer, 1.0);\n",
      'bot enemy splattercolor screen LOS gate');
    code = replaceOnce(code,
      '    this.aimYawV += (om * om * angleDiff(this.aimYaw, wantYaw) - 2 * om * this.aimYawV) * dt;\n',
      '    const _s3ScreenAim = botSplattercolorAimDegrade(this, a, G.time, wantYaw, wantPitch);\n    wantYaw = _s3ScreenAim.yaw; wantPitch = clamp(_s3ScreenAim.pitch, -1.1, 1.0);\n    botScreenAvoidSteer(G, a, move);\n    this.aimYawV += (om * om * angleDiff(this.aimYaw, wantYaw) - 2 * om * this.aimYawV) * dt;\n',
      'bot splattercolor aim degrade and screen avoidance steering');
    code = "import { isSegmentBlockedByEnemyScreen } from '../../patches/splatoon3/runtime/bot-cover-perception.mjs';\nimport { botSplattercolorAimDegrade, botScreenAvoidSteer } from '../../patches/splatoon3/runtime/bot-combat-quality.mjs';\n" + code;
  }
  if (rel === 'src/game/motion/source-controller.js') {
    // Owner report 2026-10-18: standing still, the Wii U Attack_BBll clip also lifted the right leg
    // (Splatoon 3's Slosher heave keeps both feet down). The attack overlay stays on the upper body.
    code = replaceOnce(code, 'if(moving)this.mixUpper(this.overlay,weight);else this.pose.mix(this.overlay,weight);this.currentClips.push({name:action,frame:f,weight,upperOnly:moving});',
      'const upperOnly=moving||sourceActionUpperOnly(family,action);if(upperOnly)this.mixUpper(this.overlay,weight);else this.pose.mix(this.overlay,weight);this.currentClips.push({name:action,frame:f,weight,upperOnly});', 'slosher attack overlay keeps the legs');
    code = replaceOnce(code, "this.sourceUpper=!!SOURCE_WEAPONS[c.weaponKind]&&c.weaponKind!=='roller';", "this.sourceUpper=!!SOURCE_WEAPONS[c.weaponKind]&&c.weaponKind!=='roller'&&!nativeWeaponPoseRequired(c,s);", 'native current-weapon attack owns upper body');
    code = replaceOnce(code, "const triggerActive=!!s.firing||Number(s.charge)>0||c.lastShot<0.1;", "const releasedBackpedal=reverseShotRelease(c._owner?.());\n   const triggerActive=!releasedBackpedal&&(!!s.firing||Number(s.charge)>0||c.lastShot<0.1);\n   if(releasedBackpedal)this.shootUntil=this.time;", 'release backpedal source shoot latch');
    code = replaceOnce(code, 'this.shootBlend+=((shooting?1:0)-this.shootBlend)*(1-Math.exp(-12*dt));',
      'this.shootBlend+=((shooting?1:0)-this.shootBlend)*(1-Math.exp(-(releasedBackpedal?24:12)*dt));',
      'release source backpedal blend');
    // S3 shooter carry: lower the non-firing barrel to the right-hip hold before the aim pitch.
    code = replaceOnce(code, 'this.weaponQ.copy(this.pose.wq[i]).multiply(basis).premultiply(this.retarget.aim);', 'this.weaponQ.copy(this.pose.wq[i]).multiply(basis);sourceCarryWeapon(this,this.weaponQ);this.weaponQ.premultiply(this.retarget.aim);', 'source shooter carry posture');
    // A weapon may borrow another family's body clips (Brush: the shooter rest stance).
    code = replaceOnce(code, "const family=SOURCE_WEAPONS[c.weaponKind]||'Nrml';", "const family=c.weaponSourceBody||SOURCE_WEAPONS[c.weaponKind]||'Nrml';", 'weapon source body family');
    code = replaceOnce(code, "this.active=this.enabled&&this.status==='ready'&&!this.disposed&&this.character.weaponKind!=='roller';", "this.active=this.enabled&&this.status==='ready'&&!this.disposed&&(this.character.weaponKind!=='roller'||!!this.character.weaponSourceBody);", 'roller-kind weapon with a source body');
    code = replaceOnce(code, '  this.fitR.copy(this.handP);', '  this.fitR.copy(this.handP);sourceStandGrip(this,this.fitR);', 'source shooter standing grip');
    code = replaceOnce(code, 'c._kidXform(c.limbs.armR.lo,this.armPole,this.parentQ);this.armPole.sub(this.shoulderR);', 'c._kidXform(c.limbs.armR.lo,this.armPole,this.parentQ);this.armPole.sub(this.shoulderR);sourceStandPole(this,this.armPole);', 'source shooter standing elbow');
    // ToHuman/ToSquid own the whole body only for a grounded, stationary change (moving: locomotion steps; air: jump pose).
    code = replaceOnce(code, 'this.formTime=0;this.formEvent=true;', 'this.formTime=0;this.formEvent=true;this.s3FormClipDeclined=false;', 'source form clip admission reset');
    code = replaceOnce(code, 'this.formTime=0;this.formEvent=true;this.s3FormClipDeclined=false;',
      'this.formTime=Math.max(0,dt);this.formEvent=true;this.s3FormClipDeclined=false;this.s3FormSupportRestored=false;', 'form presentation responds on its input tick');
    code = replaceOnce(code, "if(this.formEvent&&this.formTime<(this.bank.clips.get(this.formKid?'ToHuman':'ToSquid').frames/HOST_MOTION.fps)){", "if(this.formEvent&&this.formTime<(this.bank.clips.get(this.formKid?'ToHuman':'ToSquid').frames/HOST_MOTION.fps)&&sourceFormClipAdmitted(this)){", 'source form clip admission');
    code = replaceOnce(code, "this.formTime<(this.bank.clips.get(this.formKid?'ToHuman':'ToSquid').frames/HOST_MOTION.fps)",
      'this.formTime<this.formDuration', 'humanoid form clip ends with the silhouette exchange');
    code = replaceOnce(code, "special={name:this.formKid?'ToHuman':'ToSquid',frame:this.formTime*HOST_MOTION.fps};",
      "special={name:this.formKid?'ToHuman':'ToSquid',frame:sourceFormFrame(this,this.bank.clips.get(this.formKid?'ToHuman':'ToSquid').frames)};", 'humanoid form clip follows exchange');
    code = replaceOnce(code, "this.formTime<this.squidBank.clips.get(this.formKid?'Sqd_ToHuman':'Sqd_ToSquid').frames/HOST_MOTION.fps",
      'this.formTime<this.formDuration', 'squid form clip ends with the silhouette exchange');
    code = replaceOnce(code, "name=this.formKid?'Sqd_ToHuman':'Sqd_ToSquid';frame=this.formTime*HOST_MOTION.fps;",
      "name=this.formKid?'Sqd_ToHuman':'Sqd_ToSquid';frame=sourceFormFrame(this,this.squidBank.clips.get(name).frames);", 'squid form clip follows exchange');
    code = replaceOnce(code, "const groundEnabled=activation>=1&&this.state!=='manual'&&this.state!=='ToHuman'&&this.state!=='ToSquid'&&this.state!=='victory'&&this.state!=='defeat';",
      "const formPlant=this.grounded&&(this.state==='ToHuman'||this.state==='ToSquid');\n  if(formPlant)this.contact.fill(1);\n  const groundEnabled=activation>=1&&this.state!=='manual'&&this.state!=='victory'&&this.state!=='defeat';", 'keep grounded transformation feet supported');
    code = replaceOnce(code, '  const balanceActive=', '  restoreFormSupport(this,HOST_MOTION.transitionSeconds);\n  const balanceActive=', 'retire rejected transform contacts before settled idle');
    code = replaceOnce(code, "if(this.finalState!=='air'){this.airBlendTime=0;", "if(this.finalState!=='air'){this.airBlendTime=sourceAirBlendStart(this,HOST_MOTION.transitionSeconds);", 'airborne form change skips stale dive crossfade');
    // #1116: the Player00 bank stores the Splatling (Glng) jump start only as `Jump_Glngl00_St` (sic; Player01
    // names it `Jump_Glng00_St`, which the regular lookup still prefers). Its last
    // frame continues `Jump_Glng00` frame 0 (0.002 source units, like Nrml/Rllr/BBll _St -> body), so the
    // `${jumpBase}_St` lookup silently skipped the Splatling's own 5F take-off. No other clip is renamed.
    code = replaceOnce(code, "   const st=this.bank.clips.get(jumpBase+'_St');", "   const st=this.bank.clips.get(jumpBase+'_St')||(jumpBase==='Jump_Glng00'?this.bank.clips.get('Jump_Glngl00_St'):undefined);", 'splatling source jump start clip name');
    // #1116: one 'air' state plays the 5F *_St clip and then the jump body. The crossfade length was taken from
    // the clip playing THIS tick, so at the St -> body handover it grew from St/2 (0.042 s) to 0.12 s while the
    // state clock was already 0.083 s: the finished take-off crossfade re-opened and pulled 22% of the pre-jump
    // ground pose back in for two ticks (every family with a start clip). Keep the length chosen on state entry.
    code = replaceOnce(code, '  const blendSeconds=special?Math.min(HOST_MOTION.transitionSeconds,this.bank.clips.get(special.name).frames/HOST_MOTION.fps/2):HOST_MOTION.transitionSeconds;',
      '  if(this.transitionTime===0||this.s3StateBlendSeconds===undefined)this.s3StateBlendSeconds=special?Math.min(HOST_MOTION.transitionSeconds,this.bank.clips.get(special.name).frames/HOST_MOTION.fps/2):HOST_MOTION.transitionSeconds;\n  const blendSeconds=this.s3StateBlendSeconds;',
      'source state crossfade length fixed at state entry');
    return "import { nativeWeaponPoseRequired, sourceActionUpperOnly } from '../../../patches/splatoon3/runtime/source-weapon-owner.mjs';\n" +
      "import { sourceAirBlendStart, sourceFormClipAdmitted, sourceFormDuration, sourceFormFrame, restoreFormSupport } from '../../../patches/splatoon3/runtime/source-form-transition.mjs';\n" +
      "import { reverseShotRelease } from '../../../patches/splatoon3/runtime/shooter-movement.mjs';\n" +
      "import { sourceCarryWeapon, sourceStandGrip, sourceStandPole } from '../../../patches/splatoon3/runtime/source-posture.mjs';\n" + code;
  }
  if (rel === 'src/game/motion/retarget.js') {
    // S3 posture: reduce the Wii U clips' torso/neck lean before the aim pitch; arms keep their solved directions.
    code = replaceOnce(code, '   if(isUpper&&upper)this.q.premultiply(this.aim);', '   sourcePostureBone(this,target,this.q,dir,isUpper&&upper);\n   if(isUpper&&upper)this.q.premultiply(this.aim);', 'source torso/neck posture');
    // S3 gait: lower the Wii U swing-ankle height before leg IK; contacts are solved later in ground().
    code = replaceOnce(code, "   this.v3.add(c.rest['foot'+label]);\n", "   this.v3.add(c.rest['foot'+label]);\n   sourceFootLift(this,this.v3,label);\n", 'source swing foot lift');
    // S3 ready stance: front shin vertical under the pelvis, rear foot back on its toes, and the footage's knee bob.
    code = replaceOnce(code, "   sourceFootLift(this,this.v3,label);\n", "   sourceFootLift(this,this.v3,label);\n   sourceIdleStance(this,this.v3,label);\n", 'source idle stance');
    code = replaceOnce(code, '   this.keepAnkleInLane(this.v3,label);\n', '   this.keepAnkleInLane(this.v3,label);\n   sourceIdleStanceSide(this,this.v3,label);\n', 'source idle stance side');
    code = replaceOnce(code, '   c.bones.hips.position.y-=drop;\n  }\n', '   c.bones.hips.position.y-=drop;\n  }\n  sourceIdleBob(this,c.bones.hips.position);\n', 'source idle bob');
    code = replaceOnce(code, "   this.q.copy(pose.wq[footIdx]).multiply(this.byTarget.get('foot'+label).restSourceQ);\n", "   this.q.copy(pose.wq[footIdx]).multiply(this.byTarget.get('foot'+label).restSourceQ);\n   sourceIdleFoot(this,this.q,label);\n", 'source idle flat front sole');
    return "import { sourcePostureBone, sourceFootLift, sourceIdleStance, sourceIdleStanceSide, sourceIdleBob, sourceIdleFoot } from '../../../patches/splatoon3/runtime/source-posture.mjs';\n" + code;
  }
  code = adaptBubblerMap(rel, code);
  code = adaptIssueBatch1171(rel, code, replaceOnce);
  code = adaptScorchGorge(rel, code, replaceOnce);
  code = adaptIssue719Dodge(rel, code, replaceOnce);
  // The source-guided shooter-family InkFlightRuntime is the authority for
  // head integration and detached paint drops. It does not traverse the
  // patched generic Projectiles._step actor loop. Bridge its actor contact
  // with the SAME sourced teammate-through window installed on each main
  // projectile, rather than silently letting bullets cross an ally.
  if (rel === 'src/game/inkFlightRuntime.js') {
    code = replaceOnce(code,
      '      const length = p.prev.distanceTo(p.pos);\n      const world = this.world(p.prev, p.pos, p.inkProfile.collision.field * INK_LENGTH_SCALE, this.worldHit);',
      '      const reuseLength = !!G.physics.level && this.world === sourceLengthWorld;\n      const fallbackLength = reuseLength ? null : p.prev.distanceTo(p.pos);\n      const world = this.world(p.prev, p.pos, p.inkProfile.collision.field * INK_LENGTH_SCALE, this.worldHit);\n      const length = reuseLength ? (!world.hit ? world.dist : p.prev.distanceTo(p.pos)) : fallbackLength;',
      'ink flight reuses built-in no-hit sweep length');
    code += '\nconst sourceLengthWorld = InkFlightRuntime.prototype.world;\n';
    code = replaceOnce(code,
      '      let first = world.hit ? world.dist / Math.max(EPS, length) : Infinity, target = null, boss = null;',
      '      let first = world.hit ? world.dist / Math.max(EPS, length) : Infinity, target = null, boss = null;\n' +
      '      world.kitDefense = null; p.damage = damageAt(p.inkProfile, p.age);\n' +
      '      const defense = this.system.kitDefenseCandidate?.(p);\n' +
      '      if (defense && defense.distance / Math.max(EPS, length) < first - EPS) {\n' +
      '        first = defense.distance / Math.max(EPS, length);\n' +
      '        if (typeof barrierHit !== "undefined") barrierHit = false;\n' +
      '        world.hit = true; world.dist = defense.distance; world.kitDefense = defense;\n' +
      '      }', 'ink flight shares native kit first-contact defenses');
    code = replaceOnce(code,
      '          this.stats.headImpacts++;',
      '          if (!target && !boss && world.kitDefense) { world.kitDefense.onHit(); return true; }\n          this.stats.headImpacts++;',
      'ink flight settles one selected defense contact');
    // Native shooter-family heads and detached drops bypass the generic
    // projectile impact path, but retain its local late-paint credit owner.
    code = replaceOnce(code,
      'const options = { seed: p.seed, kind, face: hit.face,',
      'const options = { seed: p.seed, kind, face: hit.face, claimOwner: p.owner,',
      'native ink-flight temporal paint owner');
    code = replaceOnce(code,
      'const options = { seed: p.seed, kind, face: hit.face, claimOwner: p.owner,',
      'const options = { seed: p.seed, kind: sourceFlightInkKind(kind), face: hit.face, claimOwner: p.owner,',
      'source WidthHalf uses sourced paint kind, not artificial satellites');
    code = "import { sourceFlightInkKind } from '../../patches/splatoon3/runtime/source-shot-footprint.mjs';\n" + code;
    // PR1188: detached splash drops use the same ellipse mapping as Blaster and
    // Roller splashes: a WidthHalf x (WidthHalf * depth) footprint centred on
    // the landing point (equal length and area on PaintSystem's forward smear).
    code = replaceOnce(code,
      "            this.paint(p, hit, shape, p.heading, p.feet ? 'trail' : 'drop');",
      "            this.paint(p, hit, splashPaintFootprint(shape), p.heading, p.feet ? 'trail' : 'drop');",
      'ink flight splash ellipse footprint');
    code = replaceOnce(code,
      '    if (projected > EPS) this.heading.multiplyScalar(1 / projected);',
      '    if (projected > EPS) this.heading.multiplyScalar(1 / projected);\n    if (projected > EPS && shape.centreBack > 0) this.point.addScaledVector(this.heading, -shape.centreBack);',
      'ink flight splash footprint centred on landing');
    code = replaceOnce(code,
      'this.base.set(actor.pos.x, actor.pos.y + (actor.smoothY || 0), actor.pos.z);',
      'this.base.set(actor.pos.x, actor.pos.y, actor.pos.z);',
      'ink flight contact ignores render-only smoothing');
    // #992: real Dualies heads use InkFlightRuntime.impact, not _impact.
    // Share the retained source width/straight-angle contract with the legacy
    // fallback. Preserve the existing unknown break/free model and drop path.
    code = replaceOnce(code,
      "    this.paint(p, hit, shape, p.vel, 'shot');",
      "    const sourced = fidelityDualiesNativeImpactPaint(p, hit);\n" +
      "    if (sourced) {\n" +
      "      shape.radius = sourced.radius;\n" +
      "      if (sourced.depthScale !== null) shape.stretch = Math.max(0, sourced.depthScale - 1);\n" +
      "    }\n" +
      "    this.paint(p, hit, shape, p.vel, 'shot');",
      'native Dualies retained-source terminal paint owner');
    // Ordinary InkFlight Shooters bypass _impact and thus otherwise miss the
    // same 11.3.0 WidthHalf model already used by generic Shooter projectiles.
    // Keep native paintShape depth: it already interpolates the existing
    // BreakFree height band. A phase-only helper would discard that behavior.
    code = replaceOnce(code,
      "    this.paint(p, hit, shape, p.vel, 'shot');",
      "    const shooter = p.inkKey === 'shooter' ? (p.s3Weapon || p.owner?.weapon) : null;\n" +
      "    if (shooter?.impactPaint && hit.normal?.y >= SHOOTER_FLOOR_NORMAL_Y) {\n" +
      "      const width = shooterImpactRadius(shooter, p, hit.point);\n" +
      "      if (width > 0) shape.radius = width;\n" +
      "    }\n" +
      "    this.paint(p, hit, splashPaintFootprint(shape), p.vel, 'shot');",
      'source Shooter terminal paint width in live InkFlight runtime');
    code = "import { shooterImpactRadius, SHOOTER_FLOOR_NORMAL_Y } from '../../patches/splatoon3/runtime/shooter-impact-paint.mjs';\n" + code;
    code = "import { fidelityDualiesNativeImpactPaint } from '../../patches/splatoon3/runtime/weapons-fidelity.mjs';\n" + code;
    // #385/#604/#597: Source-guided head motion and sourced S3 wall-drop
    // share one collision authority. A wall impact must retain the falling
    // droplet state instead of treating every wall as a terminal head hit.
    code = replaceOnce(code,
      '  stepHead(p, dt) {\n    p.inkCarry += dt;',
      '  stepHead(p, dt) {\n    if (p.fidelityWallDrop) return advanceFidelityWallDrop(this.system, p, dt);\n    p.inkCarry += dt;',
      'ink flight retained S3 wall-drop update');
    code = replaceOnce(code,
      '      if (first <= 1) {\n        p.pos.lerpVectors(p.prev, p.pos, first);',
      '      if (first <= 1) {\n        p.pos.lerpVectors(p.prev, p.pos, first);\n        if (!target && !boss && world.hit && beginFidelityWallDrop(this.system, p, world)) return false;',
      'ink flight first wall contact admits sourced WallDrop phase');
    code = "import { coherentMotionStart } from '../../patches/splatoon3/runtime/actor-motion.mjs';\n" +
      "import { hurtboxRadius, hurtboxHeight } from '../../patches/splatoon3/runtime/player-hurtbox.mjs';\n" +
      "import { beginFidelityWallDrop, advanceFidelityWallDrop } from '../../patches/splatoon3/runtime/weapons-fidelity.mjs';\n" +
      "import { splashPaintFootprint } from '../../patches/splatoon3/runtime/blaster-flight-paint.mjs';\n" + code;
    code = replaceOnce(code,
      '        if (!actor.alive || actor.team === p.team) continue;',
      '        const friendly = actor.team === p.team;\n' +
      '        if (!actor.alive || actor === p.owner || (friendly && (actor.submerged || !Number.isFinite(p.fidelityFriendThrough)))) continue;',
      'ink flight S3 team contact eligibility');
    code = replaceOnce(code,
      '        const t = capsuleEntry(p.prev, p.pos, this.base, PLAYER.radius,\n' +
      '          actor.form === \'squid\' ? PLAYER.squidHeight : PLAYER.height, p.inkPlayerRadius);',
      '        const motion = coherentMotionStart(actor);\n' +
      '        const bodyRadius = hurtboxRadius(actor, PLAYER), bodyHeight = hurtboxHeight(actor, PLAYER);\n' +
      '        let t;\n' +
      '        if (motion) {\n' +
      '          this.base.set(motion.x0, motion.y0, motion.z0);\n' +
      '          this.point.set(p.pos.x - (actor.pos.x - motion.x0), p.pos.y - (actor.pos.y - motion.y0),\n' +
      '            p.pos.z - (actor.pos.z - motion.z0));\n' +
      '          t = capsuleEntry(p.prev, this.point, this.base, bodyRadius, bodyHeight, p.inkPlayerRadius);\n' +
      '        } else t = capsuleEntry(p.prev, p.pos, this.base, bodyRadius, bodyHeight, p.inkPlayerRadius);',
      'ink flight same-tick actor motion and current per-form hurtbox');
    code = replaceOnce(code,
      '        // World wins ties: no wall-through damage, independent of actors order.',
      '        if (friendly && Number.isFinite(t) && (previousAge + INK_DT * t) * INK_HZ + EPS < p.fidelityFriendThrough) continue;\n' +
      '        // World wins ties: no wall-through damage, independent of actors order.',
      'ink flight S3 friend-through at first-contact age');
    // #875: a swept contact chooses the shot's completed fixed 60Hz tick,
    // not a fractional impact time within that tick. The completed (post-advance)
    // side is an INKWAVE model choice; S3 chronology at the boundary is 未確認. This is the same integer
    // damage-age owner used by fidelityDamage for ordinary shooter-family
    // projectiles; collision ordering and contact position remain continuous.
    code = replaceOnce(code,
      '          const damage = damageAt(p.inkProfile, previousAge + INK_DT * first);',
      '          const damage = damageAt(p.inkProfile, p.age);',
      'ink flight integer-frame damage vs continuous swept contact');
    code = replaceOnce(code,
      '            this.system.applyHit(p.owner, target, damage, p.wid || p.inkKey);',
      '            if (target.team !== p.team) this.system.applyHit(p.owner, target, damage, p.wid || p.inkKey);',
      'ink flight never damages a teammate');
    code = replaceOnce(code,
      "            G.fx?.burst(p.pos, this.normal, p.owner.color, { count: 6, speed: 3, size: 0.07 });",
      "            if (target.team !== p.team) G.fx?.burst(p.pos, this.normal, p.owner.color, { count: 6, speed: 3, size: 0.07 });",
      'ink flight friendly contact has no hostile-hit FX');
    code = replaceOnce(code,
      "            emit('weapon:impact', { pos: p.pos.clone(), normal: this.normal.clone(), team: p.team, kind: 'shot', radius: 0.3, victim: target });",
      "            if (target.team !== p.team) emit('weapon:impact', { pos: p.pos.clone(), normal: this.normal.clone(), team: p.team, kind: 'shot', radius: 0.3, victim: target });",
      'ink flight friendly contact has no hostile-hit packet');
    return code;
  }
  code = adaptPadSensitivity(rel, code, replaceOnce);
  code = adaptChargerFieldCollision(rel, code, replaceOnce);
  code = adaptHostTeams(rel, code, replaceOnce);
  code = adaptLocalBatch01(rel, code, replaceOnce);
  code = adaptRollerMaxPaint(rel,code,replaceOnce);
  // Only raw locked sources enter this build-only adapter. Re-applying a
  // completed or partial BUILD tree must reach the exact anchors and fail closed.
  // Storm owns the structural cloud-loop rewrite. Gear/Sub may then refine
  // the terminal frame boundary without hiding Storm's original connection.
  if (rel === 'src/game/weapons.js') code = adaptStormEffects(rel, code);
  code = adaptChargerSurface(rel, code, replaceOnce);
  code = adaptGearSub(rel, code, replaceOnce);
  code = adaptContactRecovery(rel, code, replaceOnce);
  code = adaptMatchHud(rel, code);
  code = adaptScoreHud(rel, code);
  code = adaptMinimapDirty(rel, code, replaceOnce);
  code = adaptMinimapBombFuse(rel, code, replaceOnce);
  code = adaptUuidRandom(rel, code, replaceOnce);
  code = adaptRespawnLifecycle(rel, code, replaceOnce);
  if (rel !== 'src/game/weapons.js') code = adaptStormEffects(rel, code);
  code = adaptAssistPresentation(rel, code, replaceOnce);
  if (rel === 'src/config.js') {
    code = replaceOnce(code,
      '  gyroSens: 0,              // −5..+5, Splatoon 3 scale (0 = 132° of device turn per in-game 360°)',
      '  gyroSens: 0,              // −5..+5; provisional bridge ~1.8x at zero (S3 response unverified)',
      'gyro sensitivity provenance');
    return replaceOnce(code,
      '  minimap: true,', '  minimap: false,', 'optional corner map default');
  }
  if (rel === 'src/ui/menus.js') {
    // The native touch tooltip describes the pre-adapter gyro table. Keep the
    // shared, translated profile description in both settings views.
    code = replaceOnce(code,
      'Same scale as the Switch game: 0 = 132° of device turn per 360°, +5 = 110°, −5 = 278°.',
      'Motion-control aiming sensitivity for the selected profile.',
      'gyro touch tooltip');
    code = replaceOnce(code,
      'const fnv = (str) => { let x = 2166136261;',
      'export const fnv = (str) => { let x = 2166136261;',
      'export fnv');
    code = replaceOnce(code,
      'const tagTitle = (name) => {',
      'export const tagTitle = (name) => {',
      'export tagTitle');
    code = replaceOnce(code,
      'const tagNum = (name) =>',
      'export const tagNum = (name) =>',
      'export tagNum');
    code = replaceOnce(code,
      "    { key: '_howto', label: 'Controls reference', type: 'link', help: 'Every keyboard, mouse and controller binding in one place.' },",
      "    { key: '_howto', label: 'Controls reference', type: 'link', help: 'Every keyboard, mouse and controller binding in one place.' },\n" +
      "    { key: '_connectMotion', label: 'Connect Joy-Con / Pro Controller', type: 'link', linkLabel: 'CONNECT', help: 'Pair a Nintendo Switch Joy-Con (R) or Pro Controller via WebHID for motion gyro aiming.' },",
      'menus _connectMotion link');
    code = replaceOnce(code,
      "          const go = r.key === '_layout'\n" +
      "            ? () => { this._sfx('ui_click'); safeCall(() => this.api.editTouchLayout && this.api.editTouchLayout()); }\n" +
      "            : () => { this._sfx('ui_click'); this._go('howto'); };",
      "          const go = r.key === '_layout'\n" +
      "            ? () => { this._sfx('ui_click'); safeCall(() => this.api.editTouchLayout && this.api.editTouchLayout()); }\n" +
      "            : r.key === '_connectMotion'\n" +
      "            ? () => { const request = safeCall(() => (this.api.connectControllerMotion ? this.api.connectControllerMotion() : (typeof G !== 'undefined' && G.input?.requestWebHID ? G.input.requestWebHID() : null))); this._sfx('ui_click'); if (request?.then) request.then(result => { const state = result?.status, calibration = result?.initResult?.calibration; const message = state === 'bridge-available' ? calibration?.source === 'user' ? 'Controller motion connected using user gyro calibration.' : calibration?.source === 'factory' ? 'Controller motion connected using factory gyro calibration.' : 'Controller motion connected; nominal gyro calibration used (SPI unavailable).' : state === 'unsupported-platform' ? 'WebHID is unavailable in this browser.' : state === 'request-unsupported' ? 'This browser cannot open the WebHID chooser.' : state === 'no-device-selected' ? 'No controller was selected.' : state === 'initialization-failed' ? 'Controller initialization failed. Check WebHID permissions and reconnect.' : state === 'request-error' ? 'Controller connection was denied or failed.' : null; if (message) this.toast(tr(message), { kind: state === 'bridge-available' ? 'good' : state === 'no-device-selected' ? 'info' : 'error' }); }).catch(() => this.toast(tr('Controller connection was denied or failed.'), { kind: 'error' })); }\n" +
      "            : () => { this._sfx('ui_click'); this._go('howto'); };",
      'menus _connectMotion accept handler');
    code = replaceOnce(code,
    "{ key: 'minimap', label: 'Minimap', type: 'toggle', help: 'Show the turf minimap in the corner during matches.' },",
    "{ key: 'minimap', label: 'Corner map (non-S3 aid)', type: 'toggle', help: 'Optional aid outside the S3 baseline. The full Turf Map remains available.' },",
    'optional corner map explanation');
    code = replaceOnce(code,
      "h('div', { class: 'iw-res__foot' }, xpPanel, h('div', { class: 'iw-res__btns' },",
      "h('div', { class: 'iw-res__foot' }, online ? null : xpPanel, h('div', { class: 'iw-res__btns' },",
      'Private Battle result XP panel');
    return replaceOnce(code,
      "h('div', { class: 'iw-res__teams' }, table(0), table(1)),",
      "h('div', { class: 'iw-res__teams' }, table(winTeam), table(1 - winTeam)),",
      'winner-first Turf results order');
  }
  if (rel === 'src/core/gyro.js') {
    // #725: approximate public bridge endpoints, not extracted Nintendo code.
    code = replaceOnce(code,
      'const GYRO_DEG = [[-5, 278], [-2.5, 178], [0, 132], [2.5, 119], [5, 110]];',
      'const GYRO_DEG = [[-5, 360], [0, 200], [5, 120]]; // ~1x / ~1.8x / ~3x public bridge',
      'gyro sensitivity reference endpoints');
    // #725: integrate the low-speed smoother's mean over each sensor interval (zero-order-hold
    // input), not its end value, so one physical rotation gives one camera turn at any sensor
    // period. Smoothing constants and thresholds are unchanged INKWAVE values.
    return replaceOnce(code,
      '    this._sm.y += (yaw - this._sm.y) * k; this._sm.p += (pitch - this._sm.p) * k;\n' +
      '    yaw = yaw * direct + this._sm.y * (1 - direct);\n' +
      '    pitch = pitch * direct + this._sm.p * (1 - direct);',
      '    const lag = dt > 0 ? 0.06 * k / dt : 1;\n' +
      '    const meanY = yaw + (this._sm.y - yaw) * lag, meanP = pitch + (this._sm.p - pitch) * lag;\n' +
      '    this._sm.y += (yaw - this._sm.y) * k; this._sm.p += (pitch - this._sm.p) * k;\n' +
      '    yaw = yaw * direct + meanY * (1 - direct);\n' +
      '    pitch = pitch * direct + meanP * (1 - direct);',
      'gyro smoother interval mean');
  }
  if (rel === 'src/i18n.js') return replaceOnce(code,
    "  'Minimap': 'ミニマップ',",
    "  'Connect Joy-Con / Pro Controller': 'Joy-Con / Proコントローラー接続', 'Pair a Nintendo Switch Joy-Con (R) or Pro Controller via WebHID for motion gyro aiming.': 'WebHID経由でJoy-Con (R) または Proコントローラーを接続し、ジャイロ照準を使用します。',\n  'Controller motion connected using user gyro calibration.': 'ユーザー校正を使ってコントローラーのモーション入力を接続しました。', 'Controller motion connected using factory gyro calibration.': '工場校正を使ってコントローラーのモーション入力を接続しました。', 'Controller motion connected; nominal gyro calibration used (SPI unavailable).': 'SPI校正を取得できないため、公称値でコントローラーのモーション入力を接続しました。', 'WebHID is unavailable in this browser.': 'このブラウザーではWebHIDを利用できません。', 'This browser cannot open the WebHID chooser.': 'このブラウザーではWebHIDデバイス選択を開けません。', 'No controller was selected.': 'コントローラーが選択されませんでした。', 'Controller initialization failed. Check WebHID permissions and reconnect.': 'コントローラーを初期化できませんでした。WebHIDの許可を確認して再接続してください。', 'Controller connection was denied or failed.': 'コントローラーへの接続が拒否されたか失敗しました。',\n  'Corner map (non-S3 aid)': '画面端マップ（本家外の補助）', 'Optional aid outside the S3 baseline. The full Turf Map remains available.': '本家の標準とは異なる任意の補助です。全体マップは引き続き使用できます。',\n  'Minimap': 'ミニマップ',",
    'optional corner map Japanese explanation');
  if (rel === 'src/fx/fx.js') {
    code = adaptChargerSightCache(rel, code, replaceOnce);
    // Owner request 2026-11-07 (visual only): a Splatana horizontal swing's
    // muzzle droplets are drawn at 20% size; glow and puff are unchanged.
    code = replaceOnce(code, "  muzzle(pos, dir, color, kind = 'shooter') {\n",
      "  muzzle(pos, dir, color, kind = 'shooter') {\n    const dropScale = kind === 'splatana-h' ? 0.2 : 1;\n", 'splatana horizontal muzzle drop scale');
    code = replaceOnce(code, 'col, 0.022 + rand() * 0.028, 0.28 + rand() * 0.12, 0.6, 1.4, 0);',
      'col, (0.022 + rand() * 0.028) * dropScale, 0.28 + rand() * 0.12, 0.6, 1.4, 0);', 'splatana horizontal muzzle drop size');
    // A Shooter's round and splash loop already draw its ink; loose drops at
    // every shot trail behind a strafing player, unlike S3 footage.
    code = replaceOnce(code, '    const n = Math.max(2, Math.round(5 * this.q));\n    for (let i = 0; i < n; i++) {\n      coneDir(_v3, 0.28, _v1);',
      "    const n = kind === 'shooter-rod' ? 0 : Math.max(2, Math.round(5 * this.q));\n    for (let i = 0; i < n; i++) {\n      coneDir(_v3, 0.28, _v1);", 'Shooter muzzle without loose drops');
  }
  if (rel === 'src/game/match.js') {
    // The lobby/roster protocol assigns team 0 to Alpha and team 1 to Bravo.
    // Preserve that match-side assignment; never redraw a winner at judgment.
    code = replaceOnce(code,
      'const win = cov[0] === cov[1] ? (Math.random() < 0.5 ? 0 : 1) : cov[0] > cov[1] ? 0 : 1;',
      'const win = cov[0] >= cov[1] ? 0 : 1; // Exact tie belongs to the assigned Alpha side.',
      'deterministic Alpha turf tie');
    // One native presentation-delay owner for RAF and hidden-host completion.
    // Applied after the judge hook so a missing or duplicate judge anchor is reported under its own label (#158, #934).
    const finishDelay = '(this.bossMode ? (this.bossMode.boss.dead ? this.bossCfg.finishWin : this.bossCfg.finishLose) : 2.6)';
    code = replaceOnce(code, 'this.stateT > ' + finishDelay,
      'this.stateT > this.finishDelay()', 'shared native finish delay');
    code = replaceOnce(code, '  _judge() {',
      '  finishDelay() { return ' + finishDelay + '; }\n\n  _judge() {', 'native finish-delay accessor');
    code = replaceOnce(code, '  setState(s) {',
      '  setState(s) {\n    captureTurfFinish(this, s, G.paint, G.netm, G.game?.minimap);', 'Turf deadline snapshot before state listeners');
    code = replaceOnce(code, '    const cov = G.paint.coverage();',
      '    const cov = this.s3FinishCoverage ? [...this.s3FinishCoverage] : G.paint.coverage();', 'Turf judge deadline coverage');
    code = replaceOnce(code, "          if (!this.follower) this.setState('finish');",
      "          if (!this.follower) requestTurfFinish(this); else if (!this.s3DeadlineStep) blockExpiredGuestInput(this);", 'guest local deadline input cancellation');
    // #923: the turf finish/judge state machine and neutral bot intents still
    // advance. Only Actor combat/physics and the pairwise soft-push are skipped.
    // simulateMatchInterval continues ticking projectiles and their distinct
    // post-time special terminal rules; never clear the flight queue at TIME UP.
    code = replaceOnce(code,
      '    const nm = G.netm;\n    for (const a of this.actors) { if (a.remote && nm) nm.applyRemote(a, dt); else a.update(dt); }',
      '    if (!this.attract && !this.bossMode && (this.mode == null || this.mode === \'turf\') && (this.state === \'finish\' || this.state === \'judge\')) return;\n    const nm = G.netm;\n    for (const a of this.actors) { if (a.remote && nm) nm.applyRemote(a, dt); else a.update(dt); }',
      'post-TIME-UP turf actors stop physics while live projectiles continue');
    code = replaceOnce(code, '    if (!this.controller) return;',
      '    if (blockExpiredGuestInput(this, dt) || !this.controller) return;', 'guest deadline controller admission');
    code = replaceOnce(code,
      '        a.pos.x -= (dx / d) * push * ka; a.pos.z -= (dz / d) * push * ka;\n        b.pos.x += (dx / d) * push * kb; b.pos.z += (dz / d) * push * kb;',
      '        softPushActor(G.physics, PLAYER, a, -(dx / d) * push * ka, -(dz / d) * push * ka);\n        softPushActor(G.physics, PLAYER, b, (dx / d) * push * kb, (dz / d) * push * kb);',
      'world-aware actor soft push');
    code = replaceOnce(code,
      '    const pickTeam = (first) => {\n      const pool = [...WEAPON_ORDER];\n      const out = [];\n      if (first) { out.push(first); pool.splice(pool.indexOf(first), 1); }',
      "    const independent = this.mode !== 'boss' && !this.attract;\n    const pickTeam = (first) => {\n      const pool = [...WEAPON_ORDER];\n      const out = [];\n      if (first) { out.push(first); if (!independent) pool.splice(pool.indexOf(first), 1); }",
      'standard Turf weapon draws keep the local weapon');
    code = replaceOnce(code,
      '        out.push(pool.splice((Math.random() * pool.length) | 0, 1)[0]);',
      '        const pick = (Math.random() * pool.length) | 0;\n        out.push(independent ? pool[pick] : pool.splice(pick, 1)[0]);',
      'standard Turf weapon draws allow duplicates');
    // Owner report 2026-11-07: CPU form flicker (runtime/bot-form-stability.mjs).
    code = "import { stabilizeBotForm } from '../../patches/splatoon3/runtime/bot-form-stability.mjs';\n" + code;
    code = replaceOnce(code,
      '        if (live) a.bot.update(dt);\n        else { a.intent.move.set(0, 0, 0); a.intent.fire = a.intent.squid = a.intent.sub = a.intent.jump = a.intent.special = false; }',
      '        if (live) { a.bot._nativeTraversalHandled = false; a.bot.update(dt); stabilizeBotForm(a, dt, !!a.bot._nativeTraversalHandled); }\n        else { if (a._s3BotForm) delete a._s3BotForm; a.intent.move.set(0, 0, 0); a.intent.fire = a.intent.squid = a.intent.sub = a.intent.jump = a.intent.special = false; }',
      'CPU form hold');
    code = "import { softPushActor } from '../../patches/splatoon3/runtime/movement-physics.mjs';\nimport { captureTurfFinish, blockExpiredGuestInput, requestTurfFinish } from '../../patches/splatoon3/runtime/turf-finish.mjs';\n" + code;

    return code;
  }
  if (rel === 'src/game/actor.js' && !code.includes('_s3SlosherBirthEpoch = (this._s3SlosherBirthEpoch || 0) + 1')) {
    code = replaceOnce(code, '  reset() {',
      '  reset() {\n    markActorMotionDiscontinuity(this);\n    this._s3SlosherBirthEpoch = (this._s3SlosherBirthEpoch || 0) + 1;',
      'cancel pending Slosher births when an actor resets');
    code = "import { markActorMotionDiscontinuity } from '../../patches/splatoon3/runtime/actor-motion.mjs';\n" + code;
  }
  if (rel === 'src/game/actor.js') {
    code = replaceOnce(code,
      '    const wasFull = this.ink >= P.inkMax;\n    if (this.submerged || this.climbing) this.ink = Math.min(P.inkMax, this.ink + P.inkRefillSwim * dt);\n    else if (!isSquid && this.lastFire > P.inkRefillDelay && !this.weaponRunner.busy()) this.ink = Math.min(P.inkMax, this.ink + P.inkRefillKid * dt);\n    else if (isSquid) this.ink = Math.min(P.inkMax, this.ink + P.inkRefillKid * 0.5 * dt);',
      '    const wasFull = this.ink >= P.inkMax;\n    const inkRecoveryBlocked = (this.weaponRunner?.s3InkRecoverRemaining || 0) > 1e-10;\n    if (!inkRecoveryBlocked && (this.submerged || this.climbing)) this.ink = Math.min(P.inkMax, this.ink + P.inkRefillSwim * dt);\n    else if (!inkRecoveryBlocked && !isSquid && this.lastFire > P.inkRefillDelay && !this.weaponRunner.busy()) this.ink = Math.min(P.inkMax, this.ink + P.inkRefillKid * dt);\n    else if (!inkRecoveryBlocked && isSquid) this.ink = Math.min(P.inkMax, this.ink + P.inkRefillKid * 0.5 * dt);',
      'Blaster source-backed ink recovery admission');
  }
  if (rel === 'patches/splatoon3/runtime/resources.mjs') return adaptIssue415(rel, code);
  code = adaptMovementPhysics(rel, code, replaceOnce);
  code = adaptBrellaGuardFacing(rel, code, replaceOnce);
  code = adaptFireHoldFacing(rel, code, replaceOnce);
  if (rel === 'src/game/actor.js') {
    code = replaceOnce(code,
      '    if (this.specialActive || this.superJumpState) {\n      if (hs > 0.6) target = Math.atan2(this.vel.x, this.vel.z);\n    }',
      '    if ((this.specialActive && !specialAllowsMainWeapon(this)) || this.superJumpState) {\n      if (hs > 0.6) target = Math.atan2(this.vel.x, this.vel.z);\n    }',
      'aim-facing during specials that allow main weapons');
    code = replaceOnce(code,
      '(this.weapon.behaviorKind === "roller" || this.weapon.behaviorKind === "brush")',
      '(this.weapon.behaviorKind === "roller" || this.weapon.behaviorKind === "brush" || this.weapon.kind === "roller")',
      'base Splat Roller aim-facing');
    code = replaceOnce(code,
      '|| this.intent.sub || heldBrellaGuardFacing(this)',
      '|| (this.intent.sub && specialAllowsSubWeapon(this)) || heldBrellaGuardFacing(this)',
      'sub aim-facing gated by specialAllowsSubWeapon');
  }
  code = adaptSubSpecialFidelity(rel, code, replaceOnce);
  code = adaptPaintSplatPool(rel, code, replaceOnce);
  if (rel !== 'src/game/weapons.js') code = adaptKitRescue(rel, code, replaceOnce);
  if (rel === 'src/world/paint.js') {
    code = replaceOnce(code,
      '  float tn = vGrow.x;',
      '  float tn = vGrow.x;\n  bool bodyOnly = vGrow.z > 1.5;',
      'paint body-only shader mode');
    code = replaceOnce(code,
      '    float grow = mix(0.4, 1.0, tb);',
      '    float grow = mix(0.4, 1.0, tb);',
      'paint native body growth');
    code = replaceOnce(code,
      '  if (vGrow.z < 0.5) {',
      '  if (vGrow.z < 0.5 || bodyOnly) {',
      'paint body visibility');
    code = replaceOnce(code,
      '    // ---- rays: short tapered streaks shot out ahead of the body (the splat\'s "star"), mostly stubby with the odd\n' +
      '    // long one, each ending in a bead where the ink collected as it flew',
      '    if (!bodyOnly) {\n' +
      '    // ---- rays: short tapered streaks shot out ahead of the body (the splat\'s "star"), mostly stubby with the odd\n' +
      '    // long one, each ending in a bead where the ink collected as it flew',
      'paint body-only ancillary effects');
    code = replaceOnce(code,
      '      sd = min(sd, length(p - u * r * (1.3 + 1.2 * h2)) - rad);\n' +
      '    }\n' +
      '  }\n' +
      '  // ---- drips on walls:',
      '      sd = min(sd, length(p - u * r * (1.3 + 1.2 * h2)) - rad);\n' +
      '    }\n' +
      '    }\n' +
      '  }\n' +
      '  // ---- drips on walls:',
      'paint body-only effect boundary');
    code = replaceOnce(code,
      '  if (isWall > 0.5 && fall > 0.3 && ks.w > 0.0) {',
      '  if (!bodyOnly && isWall > 0.5 && fall > 0.3 && ks.w > 0.0) {',
      'paint body-only drip suppression');
    code = replaceOnce(code, '  _emitGrowth(g, tn, dT, dripOnly) {', '  _emitGrowth(g, tn, dT, dripOnly) {', 'paint growth submission');
    code = replaceOnce(code, '  _pushQuad(f, u0, u1, v0, v1, lu, lv, dn, R, team, seed, kind, sdu, sdv, sa, tn, dT, dripOnly) {', '  _pushQuad(f, u0, u1, v0, v1, lu, lv, dn, R, team, seed, kind, sdu, sdv, sa, tn, dT, dripOnly) {', 'paint quad submission');
    code = replaceOnce(code, 'this.growing.push(g);', 'this.growing.push(g);', 'paint deferred growth record');
  }
  if (rel === 'src/game/character.js') {
    code = replaceOnce(code,
      'if (d.dual && d.inHandL) w.left = this._weaponInstance(d, true);',
      'if (d.dual && d.inHandL) w.left = this._weaponInstance(getWeaponDef(kind, true), true);',
      'use the matching left visual for asymmetric dualies');
    // Weapon models outlived every match and every weapon tried in the practice
    // range: 14 matches grew the shapes from 26 to 64 MB, plus the GPU copy.
    code = replaceOnce(code, "import { getWeaponDef, getSubDef,", "import { getWeaponDef, trimWeaponDefs, getSubDef,", 'weapon model budget import');
    code = replaceOnce(code, '    this.weapons[kind] = w;\n    return w;\n', `    // The weapon in hand is replaced after this returns, so it stays held here.
    const spare = Object.keys(this.weapons).filter(k => this.weapons[k] !== this.weapon);
    for (const k of spare.slice(0, Math.max(0, spare.length - 1))) delete this.weapons[k];
    this.weapons[kind] = w;
    trimWeaponDefs(function* () { for (const c of LIVE) yield* Object.values(c.weapons); yield w; });
    return w;
`, 'release weapons this character no longer carries');
    // Share the native weapon LOD decision before contact poses run. Move its
    // existing selection/geometry preparation; do not copy its distance rule.
    code = replaceOnce(code, '  _animWeapon(dt, s, w) {',
      '  // Weapon contact poses also need this frame\'s representation before anchor\n  // application. Keep the native selection and far geometry preparation here.\n  _weaponPresentationNear(w) {', 'weapon presentation decision before contact pose');
    code = replaceOnce(code, '    const st = this._wst;',
      '    return near;\n  }\n\n  _animWeapon(dt, s, w) {\n    const near = this._weaponPresentationNear(w);\n    const st = this._wst;', 'native weapon animation reuses presentation decision');
    // Preserve animated native channels but never submit their authored invisible placeholders.
    code = replaceOnce(code, 'const m = new THREE.Mesh(pd.geo, mat); m.onBeforeRender = partGate;',
      'const m = new THREE.Mesh(pd.geo, mat); m.onBeforeRender = partGate; m.visible = pd.hidden !== true;', 'skip hidden weapon part draws');
    code = replaceOnce(code, 'const PN = _k;', 'const PN = _k;\nexport const CHARACTER_CHANNELS = Object.freeze({ HIPS_P,HIPS,SPINE,CHEST,NECK,HEAD,CLAVL,CLAVR,UARML,UARMR,FARML,FARMR,HANDL,HANDR,FOOTL,FOOTLR,FOOTR,FOOTRR,ANC,ANCR,ANL,ANLR,POLER,POLEL,IKR,IKL,LTGT,LTGTR,LTW,LTROT,KNEEL,KNEER,STAB,WPL,WPR,TIPTOE,AFOLT,AFOLR,MODEL,MODELR,SQY,SQXZ,HLP,HLY });', 'character pose channels');
    code = replaceOnce(code, 'const BALL_Z = 0.11, HEEL_Z = 0.065;', 'const BALL_Z = 0.11, HEEL_Z = 0.065;\nexport const CHARACTER_FOOT_METRICS = Object.freeze({ ANKLE_H, BALL_Z, HEEL_Z });', 'character foot metrics');
    code = replaceOnce(code, 'const TN = _tk;', 'const TN = _tk;\nexport const CHARACTER_TIMERS = Object.freeze({ T_FLICK,T_LEAP,T_SLAM,T_DODGE,T_SPAWN,T_LAND,T_SHOOT,T_SHOOTL,T_THROW,T_SLOSH,T_REL,T_HIT });', 'character timers');
    code = replaceOnce(code, 'const M_GAIT = 0, M_CATCH = 1, M_SETTLE = 2;', 'const M_GAIT = 0, M_CATCH = 1, M_SETTLE = 2;\nexport const CHARACTER_FOOT_MODES = Object.freeze({ M_GAIT,M_CATCH,M_SETTLE });', 'character foot modes');
    const start = code.indexOf('    // ---------------- locomotion\n'), end = code.indexOf('    // ---------------- lean springs:', start);
    if(start<0 || end<0) throw new Error('INKWAVE patch conflict: walking pose');
    code=replaceOnce(code,code.slice(start,end),'    // ---------------- locomotion (independent calibrated motion layer)\n    if (walkActive(this)) applyWalkLocomotion(this, P);\n    else {\n'+code.slice(start,end)+'    }\n\n','walking pose');
    code=replaceOnce(code,'const lp = spr(sp, S_LEANP, clamp(af * 0.0075, -0.36, 0.3) * g, 2.2, 0.4, dt);',"const lp = walkLean(this, 'pitch', af, g, dt) ?? spr(sp, S_LEANP, clamp(af * 0.0075, -0.36, 0.3) * g, 2.2, 0.4, dt);",'walking pitch spring');
    code=replaceOnce(code,'const lr = spr(sp, S_LEANR, clamp(-al * 0.0068, -0.34, 0.34) * g, 2.0, 0.48, dt);',"const lr = walkLean(this, 'roll', al, g, dt) ?? spr(sp, S_LEANR, clamp(-al * 0.0068, -0.34, 0.34) * g, 2.0, 0.48, dt);",'walking roll spring');
    code=replaceOnce(code, '&& f.sw && f.su > 0.02 && f.su < 0.9) continue;', '&& walkSwingUnloaded(this, f)) continue;', 'walking support load');
    code=replaceOnce(code, 'const d = _v5.length(), mxr = this.legReach * 0.97;', 'const d = _v5.length(), mxr = walkFootReach(this, this.feet[i]);', 'walking planted ankle reach');
    code=replaceOnce(code, 'B.hips.position.y -= Math.max(drop * 0.85, this.hipDrop);', 'B.hips.position.y -= walkPelvisDrop(this, Math.max(drop * 0.85, this.hipDrop));', 'walking support pelvis reach');
    code=replaceOnce(code, 'this.tread = this.hs < 0.12 && sv > 0.4 && lml > 0.05 && this.grounded;', 'this.tread = walkTreadAllowed(this, this.hs < 0.12 && sv > 0.4 && lml > 0.05 && this.grounded);', 'walking actual root treadmill');
    code=replaceOnce(code, 'const lock = kid && !dance && this.dual && ((R ? (R.lockT || 0) > 0 || (!!R.dodge && dk > 0.55) : this.tr[T_DODGE] < this.dodgeDur + 0.5) || (dk > 0.55 && dk < 1));', 'const lock = dualiesMotionLock(this, R, kid && !dance && this.dual && ((R ? (R.lockT || 0) > 0 || (!!R.dodge && dk > 0.55) : this.tr[T_DODGE] < this.dodgeDur + 0.5) || (dk > 0.55 && dk < 1)));', 'dualies native pre-aim admission');
    code=replaceOnce(code, 'this.tr[T_DODGE] > this.dodgeDur * 0.86', 'dualiesMotionAllowsFootPlant(this, this.tr[T_DODGE] > this.dodgeDur * 0.86)', 'dualies native foot admission');
    code = replaceOnce(code, 'this.tr[T_LEAP] > 1.9 && this.tr[T_SLAM] > 1.4', 'specialMotionAllowsFootPlant(this, this.tr[T_LEAP] > 1.9 && this.tr[T_SLAM] > 1.4)', 'special foot-plant ownership');
    code = replaceOnce(code, 'st.sinceFlick = this.tr[T_FLICK];', 'st.sinceFlick = this.s3RollerFlick?.elapsed ?? this.tr[T_FLICK];', 'roller weapon elapsed clock');
    code = replaceOnce(code, "    if (tr[T_FLICK] < 0.7 && this.weaponKind === 'roller') this._poseFlick(P, tr[T_FLICK]);", "    if (this.weaponKind === 'roller' && (this.s3RollerFlick ? this.s3RollerFlick.elapsed < this.s3RollerFlick.interval : tr[T_FLICK] < 0.7)) this._poseFlick(P, tr[T_FLICK]);", 'roller recovery pose duration');
    code = replaceOnce(code, "    const aiming = kid && !dance && this.weaponKind !== 'roller' && (!!s.firing || ch > 0.01 || this.lastShot < 0.5 || this.lastRelease < 0.35 || this.lockW > 0.5);", "    const releasedBackpedal = reverseShotRelease(this._owner?.());\n    const aiming = kid && !dance && this.weaponKind !== 'roller' && !releasedBackpedal && (!!s.firing || ch > 0.01 || this.lastShot < 0.5 || this.lastRelease < 0.35 || this.lockW > 0.5);", 'released backpedal native aim');
    code = replaceOnce(code, 'this.wAim = damp(this.wAim, aiming ? 1 : 0, aiming ? 22 : 4.5, dt);',
      'this.wAim = damp(this.wAim, aiming ? 1 : 0, aiming ? 22 : releasedBackpedal ? 18 : 4.5, dt);',
      'released backpedal aim carry fade');
    // Capture actual native pose methods before installers decorate them.
    // Both named source connections are mandatory; no private pose copy.
    for (const [anchor, label] of [['  _poseThrow(P, tt) {', 'native bomb throw pose'], ['  _applyPose(dt, s) {', 'native bomb pose application']])
      code = replaceOnce(code, anchor, anchor, label);
    code += '\nexport const CHARACTER_BOMB_POSE = Object.freeze({ throw: Character.prototype._poseThrow, apply: Character.prototype._applyPose });\n';
    // Roller middle hinge (#916): the native static yoke gains one articulated group
    // that owns the roller-side parts and the drum. Dedicated connection, kept apart
    // from the independent #915 weapon-transform ownership.
    code = replaceOnce(code, '    const muzzle = new THREE.Object3D(); muzzle.position.copy(d.muzzle); off.add(muzzle);',
      '    const muzzle = new THREE.Object3D(); muzzle.position.copy(d.muzzle);\n    const muzzlePart = d.muzzlePart && parts[d.muzzlePart];\n    if (muzzlePart) { muzzle.position.sub(d.parts[d.muzzlePart].pivot); muzzlePart.add(muzzle); } else off.add(muzzle);\n    const fold = attachRollerFold(d, off, parts, drum);', 'roller articulated hinge group and rendered mechanism muzzle');
    code = replaceOnce(code, 'return { def: d, pivot, off, body, ink, bodyFar, inkFar, glow, drum, muzzle, parts, partList, lamps, coil, near: true, pump: 0, trig: 0, left: null, hidden: 0 };',
      'return { def: d, pivot, off, body, ink, bodyFar, inkFar, glow, drum, muzzle, parts, partList, lamps, coil, fold, near: true, pump: 0, trig: 0, left: null, hidden: 0 };', 'roller fold instance handle');
    code = replaceOnce(code, '    pivot.add(off);', '    pivot.add(off);\n    attachWeaponGlass(d, off);', 'independent transparent weapon shell at every LOD');
    // A bow's drawing hand rides its string (weapon-models/stringers.mjs animateBow).
    code = replaceOnce(code, '      _pT.copy(d.handL.pos); if (w.pump) _pT.z -= 0.036 * w.pump;   // blaster: the support hand racks the pump',
      '      _pT.copy(d.handL.pos); if (w.pump) _pT.z -= 0.036 * w.pump;   // blaster: the support hand racks the pump\n      if (w.supportZ) _pT.z += w.supportZ;', 'support hand follows a moving grip');
    // Native ready stance (roller, and any weapon before its source motion loads): the front
    // (left) foot points straight ahead instead of 11 degrees out (owner review 2026-10-17).
    code = replaceOnce(code, 'const STANCE_IDLE = [HIPW + 0.012, 0.014, 0.19, -HIPW - 0.008, -0.01, -0.2];', 'const STANCE_IDLE = [HIPW + 0.012, 0.014, 0, -HIPW - 0.008, -0.01, -0.2];', 'native ready stance front foot forward');
    return "import { reverseShotRelease } from '../../patches/splatoon3/runtime/shooter-movement.mjs';\n" +
      "import { attachWeaponGlass } from '../../patches/splatoon3/runtime/weapon-models/kit.mjs';\nimport { attachRollerFold } from '../../patches/splatoon3/runtime/roller-fold.mjs';\nimport { dualiesMotionLock, dualiesMotionAllowsFootPlant } from '../../patches/splatoon3/runtime/action-admission.mjs';\nimport { specialMotionAllowsFootPlant } from '../../patches/splatoon3/runtime/special-motion.mjs';\nimport { applyWalkLocomotion, walkLean, walkSwingUnloaded, walkFootReach, walkPelvisDrop, walkTreadAllowed, walkActive } from '../../patches/splatoon3/runtime/walk.mjs';\n"+code;
  }
  if (rel === 'styles/hud.css') {
    // Shooter-only placement; preserve the native spread signal and all other reticles.
    code = replaceOnce(code,
      '/* Four outward-facing spread brackets, separate from the eight charge segments. */',
      `/* #871: diagonal strokes at four rectangular corners. Nintendo's 1280x720
   reference images 01/005.jpg and 01/021.jpg measure a ~48px vertical span,
   ~3px stroke and ~14px diagonal length. Horizontal separation alone follows
   the existing projected spread. See shooter-reticle-reference.json. */
.iw-ret--shooter .iw-ret__tick {
  --iw-corner-x: calc(24px + var(--sp, 0) * 1px);
  left: -1.5px; top: -7px; width: 3px; height: 14px;
  background: currentColor; border: 0; border-radius: 2px;
  transform: translate(var(--iw-cx), var(--iw-cy)) rotate(var(--iw-angle));
}
.iw-ret--shooter .iw-ret__tick:nth-child(3) { --iw-cx: calc(0px - var(--iw-corner-x)); --iw-cy: -24px; --iw-angle: 45deg; }
.iw-ret--shooter .iw-ret__tick:nth-child(4) { --iw-cx: var(--iw-corner-x); --iw-cy: -24px; --iw-angle: -45deg; }
.iw-ret--shooter .iw-ret__tick:nth-child(5) { --iw-cx: calc(0px - var(--iw-corner-x)); --iw-cy: 24px; --iw-angle: -45deg; }
.iw-ret--shooter .iw-ret__tick:nth-child(6) { --iw-cx: var(--iw-corner-x); --iw-cy: 24px; --iw-angle: 45deg; }
/* Four outward-facing spread brackets, separate from the eight charge segments. */`,
      'Shooter measured four-corner spread strokes');
    // #1100: Heavy Splatling outer brackets are axis-aligned corners of a frame outside the charge ring.
    // Geometry: patches/splatoon3/reference/splatling-reticle-reference.json (one third-party S3 capture, measured 2026-10-10).
    // The spread rate keeps the existing 1px-per-spread radial scale; the sp=0 envelope and absolute size remain 未確認.
    // 2026-10-30: compress legacy frame geometry by 12/21 alongside the charge circles; preserve the four axis-aligned corners.
    code = replaceOnce(code,
      '.iw-ret--splatling .iw-ret__tick { left: -3px; top: -3px; width: 6px; height: 6px; background: none; border-top: 1.6px solid currentColor; border-left: 1.6px solid currentColor; border-radius: 0; transform: rotate(var(--a)) translateY(calc(-16.5px - var(--sp, 0) * 1px)); }',
      `.iw-ret--splatling .iw-ret__tick {
  --iw-x: calc(33px + var(--sp, 0) * 0.7071px); --iw-y: calc(23px + var(--sp, 0) * 0.7071px);
  left: -6px; top: -6px; width: 12px; height: 12px; box-sizing: border-box; background: none; border: 0 solid currentColor; border-radius: 0;
  transform: translate(var(--iw-cx), var(--iw-cy));
}
.iw-ret--splatling .iw-ret__tick[style*="--a:315deg"] { --iw-cx: calc(6px - var(--iw-x)); --iw-cy: calc(6px - var(--iw-y)); border-top-width: 1.5px; border-left-width: 1.5px; border-top-left-radius: 2px; }
.iw-ret--splatling .iw-ret__tick[style*="--a:45deg"] { --iw-cx: calc(var(--iw-x) - 6px); --iw-cy: calc(6px - var(--iw-y)); border-top-width: 1.5px; border-right-width: 1.5px; border-top-right-radius: 2px; }
.iw-ret--splatling .iw-ret__tick[style*="--a:135deg"] { --iw-cx: calc(var(--iw-x) - 6px); --iw-cy: calc(var(--iw-y) - 6px); border-bottom-width: 1.5px; border-right-width: 1.5px; border-bottom-right-radius: 2px; }
.iw-ret--splatling .iw-ret__tick[style*="--a:225deg"] { --iw-cx: calc(6px - var(--iw-x)); --iw-cy: calc(var(--iw-y) - 6px); border-bottom-width: 1.5px; border-left-width: 1.5px; border-bottom-left-radius: 2px; }`,
      'Heavy Splatling axis-aligned outer corner brackets (#1100)');
  }
  if (rel === 'src/ui/hud.js') {
    // Keep screen projection outside the animated ring. A WAAPI transform on
    // the circle otherwise replaces its SVG translate during each shot.
    code = replaceOnce(code,
      '<circle cx="-10.5" r="6.2" class="iw-ret__ring thin iw-ret__twin l"/><circle cx="10.5" r="6.2" class="iw-ret__ring thin iw-ret__twin r"/>',
      '<g class="iw-ret__dual-camera"><circle cx="-19.5" r="12.8"/><circle cx="19.5" r="12.8"/></g><g class="iw-ret__hand l"><circle cx="-19.5" r="12.8" class="iw-ret__ring thin iw-ret__twin l"/><circle cx="-19.5" r="1.7" class="iw-ret__dual-dot"/></g><g class="iw-ret__hand r"><circle cx="19.5" r="12.8" class="iw-ret__ring thin iw-ret__twin r"/><circle cx="19.5" r="1.7" class="iw-ret__dual-dot"/></g>',
      'Dualies separate guide and shot-kick transform owners');
    code = replaceOnce(code,
      "      this._twin = [r.querySelector('.iw-ret__twin.r'), r.querySelector('.iw-ret__twin.l')];",
      "      this._twin = [r.querySelector('.iw-ret__twin.r'), r.querySelector('.iw-ret__twin.l')];\n      this._twinGuide = [r.querySelector('.iw-ret__hand.r'), r.querySelector('.iw-ret__hand.l')];",
      'Dualies live projection handles rebuilt with their ring DOM');
    code = replaceOnce(code,
      "const TWIN_KICK = [{ transform: 'scale(1.55)', strokeWidth: '2.6px' }, { transform: 'scale(1)', strokeWidth: '1.8px' }];",
      "const TWIN_KICK = [{ opacity: 1 }, { opacity: .65 }];",
      'Dualies shot feedback preserves ring size and aim position');
    // Reticle art was calibrated at 720 CSS pixels high. Keep that geometry
    // on small viewports without scaling the projected impact coordinates.
    code = replaceOnce(code,
      "    const w = f.weapon || 'shooter';",
      `    const w = f.weapon || 'shooter';
    const viewportScale = Math.min(innerHeight / 720, innerWidth / 1280);
    const reticleFamily = WEAPONS[w]?.behaviorKind || (WEAPONS[w]?.kind === 'catalog' ? WEAPONS[w]?.modelKind : WEAPONS[w]?.kind) || w;
    const reticleScale = reticleFamily === 'blaster'
      ? Math.min(3, Math.max(.25, viewportScale))
      : Math.min(1, Math.max(.5, viewportScale));
    if (reticleScale !== L.reticleScale) {
      L.reticleScale = reticleScale;
      this.xh.style.setProperty('--iw-reticle-scale', String(reticleScale));
      L.spread = null; L.dualGuide = false;
    }`, 'reticle artwork follows viewport height');
    code = replaceOnce(code, "this.ret.style.setProperty('--sp', sp.toFixed(1));",
      "this.ret.style.setProperty('--sp', (sp / reticleScale).toFixed(1));",
      'preserve screen-space spread under artwork scaling');
    code = replaceOnce(code,
      '        <circle r="23" class="iw-ret__ring" pathLength="100" style="stroke-dasharray:19 6;stroke-dashoffset:9.5"/><circle r="9" class="iw-ret__ring thin"/></svg>`;',
      '        <circle r="23" class="iw-ret__ring" pathLength="100" style="stroke-dasharray:19 6;stroke-dashoffset:9.5"/><circle r="9" class="iw-ret__ring thin"/></svg><span class="iw-ret__bias" hidden aria-hidden="true"></span>`;',
      'Blaster outer-bias cue element');
    code = replaceOnce(code,
      '// ------------------------------------------------------------------ HUD-only art',
      "// Splatoon 3 drives the charge reticle off the runner's fixed-tick charge clock, never the\n" +
      "// render cadence. The standard Splat Charger keeps the whole reticle off for its profile's\n" +
      "// 5F display delay, then fills (chargeFrames - delay) / (fullChargeFrames - delay), so 6F\n" +
      "// already reads 1/55. `delayed` separates a real charge still inside that dead period from\n" +
      "// an idle runner, so only the former hides the reticle: idle Charger/Splatling visibility is\n" +
      "// a separate owner and is deliberately not gated here. Presentation only: the authoritative\n" +
      "// runner charge, shot damage, range, ink cost and projectile timing are never read back.\n" +
      'function chargerReticleView(runner, w) {\n' +
      '  if (!runner || !runner.charging) return { visible: false, charging: false, delayed: false, gauge: 0 };\n' +
      '  const fullFrames = Math.max(1, Math.round((w.chargeTime || 1) * 60));\n' +
      '  const frames = Math.max(0, +runner.chargeT || 0) * fullFrames;\n' +
      '  const delay = Math.max(0, +w.reticleDelayF || 0);\n' +
      '  if (frames <= delay + 1e-9) return { visible: false, charging: true, delayed: true, gauge: 0 };\n' +
      '  return { visible: true, charging: true, delayed: false, gauge: clamp((frames - delay) / Math.max(1, fullFrames - delay)) };\n' +
      '}\n' +
      '\n' +
      '// ------------------------------------------------------------------ HUD-only art',
      'charger charge-reticle display delay helper');
    code = replaceOnce(code,
      "    if (L.kind === 'charger') {\n      const c = clamp(+f.charge || 0);\n      if (L.charge == null || Math.abs(c - L.charge) > 0.004) {\n        L.charge = c;\n        this._chargeEl.style.strokeDashoffset = (this._chargeC * (1 - c)).toFixed(2);\n        this.ret.style.setProperty('--ch', c.toFixed(3));\n      }\n      const full = c >= 0.999;\n      if (full !== L.full) { L.full = full; this.ret.classList.toggle('is-full', full); if (full) this._restart(this.ret, 'is-flash'); }\n      const charging = c > 0.001;\n      if (charging !== L.charging) { L.charging = charging; this.ret.classList.toggle('is-charging', charging); }\n    } else if",
      "    if (L.kind === 'charger') {\n      const view = chargerReticleView(this._local()?.weaponRunner, WEAPONS[w] || {});\n      const c = view.gauge;\n      if (L.charge !== c) {\n        L.charge = c;\n        this._chargeEl.style.strokeDashoffset = this._chargeC * (1 - c);\n        this.ret.style.setProperty('--ch', c.toFixed(3));\n      }\n      const full = view.visible && c >= 0.999;\n      if (full !== L.full) { L.full = full; this.ret.classList.toggle('is-full', full); if (full) this._restart(this.ret, 'is-flash'); }\n      const charging = view.visible;\n      if (charging !== L.charging) { L.charging = charging; this.ret.classList.toggle('is-charging', charging); }\n      const delayed = view.delayed;\n      if (delayed !== L.chargeDelay) { L.chargeDelay = delayed; this.ret.classList.toggle('is-charge-delay', delayed); }\n      let reachOn = view.visible && !!ch.chargerCurrent && !!ch.chargerFull;\n      if (reachOn) {\n        const cam = G.rig?.gameCam || G.camera;\n        const current = cam ? this._project(cam, ch.chargerCurrent.x, ch.chargerCurrent.y, ch.chargerCurrent.z) : null;\n        const fullReach = cam ? this._project(cam, ch.chargerFull.x, ch.chargerFull.y, ch.chargerFull.z) : null;\n        reachOn = !!current && !!fullReach && current.z >= -1 && current.z <= 1 && fullReach.z >= -1 && fullReach.z <= 1;\n        if (reachOn) {\n          this.ret.style.setProperty('--crx', (current.x * innerWidth * 0.5 / reticleScale).toFixed(1) + 'px');\n          this.ret.style.setProperty('--cry', (-current.y * innerHeight * 0.5 / reticleScale).toFixed(1) + 'px');\n          this.ret.style.setProperty('--cfx', (fullReach.x * innerWidth * 0.5 / reticleScale).toFixed(1) + 'px');\n          this.ret.style.setProperty('--cfy', (-fullReach.y * innerHeight * 0.5 / reticleScale).toFixed(1) + 'px');\n        }\n      }\n      this.ret.classList.toggle('has-reach', reachOn);\n    } else if",
      'charger charge-reticle display delay');
    code = replaceOnce(code,
      '    this._L.spread = null; this._L.charge = null; this._L.full = null;',
      '    this._L.spread = null; this._L.charge = null; this._L.full = null; this._L.charging = null; this._L.scope = null; this._L.chargeDelay = null;\n' +
      '    this._L.streaming = null;\n' +
      "    if (kind === 'splatling') r.classList.toggle('is-first-complete', this._L.splatFirstComplete === true);\n" +
      '    this._L.dualGuide = false; this._L.lock = null; this._L.roll = null;\n' +
      '    this._dualMerged = kind === \'dualies\' ? r.querySelector(\'.iw-ret__merged\') : null;\n' +
      '    if (kind !== \'dualies\') this._twin = null;\n' +
      '    if (kind !== \'dualies\') this._twinGuide = null;\n' +
      '    this._L.blasterCue = null; this._L.blasterCuePhase = null;\n' +
      '    this._blasterBiasEl = kind === \'blaster\' ? r.querySelector(\'.iw-ret__bias\') : null;',
      'reset charge-delay and Blaster bias presentation state');
    code = replaceOnce(code,
      "    if (L.kind === 'slosher') {",
      "    // S3 charge-reticle lifecycle (#594): a charging weapon shows no charge cluster while idle.\n" +
      "    if (L.kind === 'charger' || L.kind === 'splatling') {\n" +
      "      const retIdle = !(+f.charge > 0.001) && !(L.kind === 'splatling' && !!L.streaming);\n" +
      "      this.ret.classList.toggle('is-idle', retIdle);\n" +
      "    }\n" +
      "    if (L.kind === 'slosher') {",
      'idle charge reticle lifecycle');
    // #631: teammate death location is disclosed only by the explicit Ouch signal.
    code = replaceOnce(code, '    if (me && victim.team === me.team) this._allyDown(victim, attacker);\n', '', 'automatic ally-down marker (#631)');
    code = replaceOnce(code,
      "  judge({ colors = ['#ff8a14', '#2f5bff'], percents = [50, 50], names = TEAM_NAMES } = {}) {",
      "  judge({ colors = ['#ff8a14', '#2f5bff'], percents = [50, 50], names = TEAM_NAMES, winner: authoritativeWinner = null } = {}) {",
      'authoritative Turf winner HUD input');
    code = replaceOnce(code,
      '      const winner = Math.abs(pa - pb) < 0.05 ? -1 : pa > pb ? 0 : 1;',
      '      const winner = authoritativeWinner === 0 || authoritativeWinner === 1 ? authoritativeWinner : Math.abs(pa - pb) < 0.05 ? -1 : pa > pb ? 0 : 1;',
      'authoritative Turf winner HUD reveal');
    code = replaceOnce(code, 'const lock = !!(lr && lr.lockT > 0), roll = !!(lr && lr.dodge);',
      'const lock = !!(lr && lr.s3Turret), roll = !!(lr && lr.dodge);', 'Dualies HUD authoritative turret lifetime');
    code = replaceOnce(code,
      `    } else if (kind === 'slosher') {
      // the lob: an arch over the aim point and a landing "bucket" bracket under it
      r.innerHTML = \`<i class="iw-ret__dot"></i><svg class="iw-ret__svg" viewBox="-40 -40 80 80" aria-hidden="true">
        <path class="iw-ret__ring iw-ret__arch" d="M-24 6 Q0 -26 24 6"/><path class="iw-ret__ring thin" d="M-10 13 L-6 18 L6 18 L10 13"/>
        <path class="iw-ret__ring thin" d="M-24 6 L-27 1 M24 6 L27 1"/></svg>\`;
    } else if (kind === 'splatling') {`,
      `    } else if (kind === 'splatling') {`, 'slosher trajectory reticle (#652)');
    code = replaceOnce(code,
      `    if (L.kind === 'slosher') {
      const k = this._kick;
      if (L.bk == null || Math.abs(k - L.bk) > 0.02) { L.bk = k; this.ret.style.setProperty('--kk', k.toFixed(2)); }
    }
    // spawn shield + bomb aim`,
      `    // spawn shield + bomb aim`, 'slosher arch kick writer (#652)');
    code = replaceOnce(code,
      '    const ch = f.crosshair || {};',
      '    const ch = f.crosshair || {};\n    applyShotGuide(this, ch.guide, innerWidth, innerHeight);\n' +
      '    const muzzleBlock = L.kind === \'shooter\' && Number.isFinite(ch.muzzleBlock?.x) && Number.isFinite(ch.muzzleBlock?.y) ? ch.muzzleBlock : null;\n' +
      '    const muzzleBlockKey = muzzleBlock ? `${muzzleBlock.x.toFixed(1)}|${muzzleBlock.y.toFixed(1)}` : \'\';\n' +
      '    if (muzzleBlockKey !== L.muzzleBlock) {\n' +
      '      L.muzzleBlock = muzzleBlockKey;\n' +
      '      if (muzzleBlock) {\n' +
      '        this.xh.style.setProperty(\'--muzzle-hit-x\', `${muzzleBlock.x.toFixed(1)}px`);\n' +
      '        this.xh.style.setProperty(\'--muzzle-hit-y\', `${muzzleBlock.y.toFixed(1)}px`);\n' +
      '      }\n' +
      '    }\n' +
      '    this.xh.classList.toggle(\'is-muzzle-blocked\', !!muzzleBlock);\n' +
      '    const localActor = this._local();\n' +
      '    const jumpState = L.kind === \'blaster\' ? localActor?.weaponRunner?.s3BlasterJumpState?.(localActor.weapon) : null;\n' +
      '    const cueActive = !!(jumpState?.supported && jumpState.active);\n' +
      '    if (this._blasterBiasEl) {\n' +
      '      const percent = cueActive ? Math.round(jumpState.bias * 100) : 0;\n' +
      '      const cuePhase = cueActive ? jumpState.phase : \'idle\';\n' +
      '      const cue = !cueActive ? \'\' : cuePhase === \'held\' ? `BIAS ${percent}%`\n' +
      '        : cuePhase === \'recovering\' ? \'RECOVERING\' : `BIAS ${percent}%`;\n' +
      '      if (cue !== L.blasterCue || cuePhase !== L.blasterCuePhase) {\n' +
      '        L.blasterCue = cue; L.blasterCuePhase = cuePhase;\n' +
      '        this._blasterBiasEl.hidden = !cueActive;\n' +
      '        this._blasterBiasEl.textContent = cue;\n' +
      '        if (this._blasterBiasEl.dataset) this._blasterBiasEl.dataset.phase = cuePhase; else this._blasterBiasEl.setAttribute?.(\'data-phase\', cuePhase);\n' +
      '      }\n' +
      '    }',
      'S3 ShotGuide, muzzle contact and Blaster jump-bias presentation');
    code = replaceOnce(code,
      '    } else if (kind === \'roller\') {\n' +
      '      r.innerHTML = `<i class="iw-ret__dot"></i><svg class="iw-ret__svg wide" viewBox="-80 -40 160 80" aria-hidden="true">\n' +
      '        <path class="iw-ret__ring" d="M-46 -15 L-56 -15 Q-60 -15 -60 -11 L-60 11 Q-60 15 -56 15 L-46 15"/>\n' +
      '        <path class="iw-ret__ring" d="M46 -15 L56 -15 Q60 -15 60 -11 L60 11 Q60 15 56 15 L46 15"/>\n' +
      '        <path class="iw-ret__ring thin" d="M-30 22 Q0 30 30 22"/></svg>`;',
      '    } else if (kind === \'roller\') {\n' +
      '      r.innerHTML = `<i class="iw-ret__dot"></i><svg class="iw-ret__svg" viewBox="-40 -40 80 80" aria-hidden="true">\n' +
      '        <circle r="7.5" class="iw-ret__ring thin"/>\n' +
      '        <path class="iw-ret__ring thin" d="M-25.04 -15.15 L-27.11 -11.04"/>\n' +
      '        <path class="iw-ret__ring thin" d="M27.27 -10.92 L25.23 -15.04"/>\n' +
      '        <path class="iw-ret__ring thin" d="M-27.05 11.04 L-24.98 15.15"/>\n' +
      '        <path class="iw-ret__ring thin" d="M25.04 15.15 L27.11 11.04"/></svg>`;',
      'compact Roller reticle');
    code = replaceOnce(code,
      '    // per-shot kick (recoil events) on top of the live cone the engine reports in screen px (already includes bloom)',
      `    // S3 weapon ShotGuide projection: only aiming feedback moves; tank/sub/status remain centred.
    let guideX = 0, guideY = 0;
    const guideMe = this._local(), guideCam = G.rig?.gameCam || G.camera;
    if (L.kind === 'slosher' || L.kind === 'blaster') {
      const point = guideMe && guideCam && G.projectiles?.s3WeaponGuide?.(guideMe, guideMe.weapon, guideCam, innerWidth, innerHeight);
      const projected = point ? this._project(guideCam, point.x, point.y, point.z) : null;
      if (projected && projected.z < 1) {
        guideX = projected.x * innerWidth * 0.5;
        guideY = -projected.y * innerHeight * 0.5;
      }
    }
    const guideKey = \`\${guideX.toFixed(1)}|\${guideY.toFixed(1)}\`;
    if (guideKey !== L.guide) {
      L.guide = guideKey;
      this.xh.style.setProperty('--gx', \`\${guideX.toFixed(1)}px\`);
      this.xh.style.setProperty('--gy', \`\${guideY.toFixed(1)}px\`);
    }
    if (L.kind === 'dualies') {
      const pair = guideMe && guideCam && G.projectiles?.s3DualiesGuides?.(guideMe, guideMe.weapon, guideCam);
      const turret = !!guideMe?.weaponRunner?.s3Turret;
      this.ret.classList.toggle('is-dual-firing', (guideMe?.weaponRunner?.firingT || 0) > 0);
      if (pair && this._twinGuide) {
        const previous = L.dualGuideValues || (L.dualGuideValues = []);
        for (let i = 0; i < 2; i++) {
          const point = this._project(guideCam, pair[i].x, pair[i].y, pair[i].z);
          const x = point && point.z >= -1 && point.z < 1 ? point.x * innerWidth * .5 - (L.guideX || 0) : 0;
          const y = point && point.z >= -1 && point.z < 1 ? -point.y * innerHeight * .5 - (L.guideY || 0) : 0;
          const keyX = Math.round(x * 10), keyY = Math.round(y * 10);
          if (!L.dualGuide || previous[i * 2] !== keyX || previous[i * 2 + 1] !== keyY || L.dualGuideTurret !== turret || L.dualGuideScale !== reticleScale) {
            previous[i * 2] = keyX; previous[i * 2 + 1] = keyY;
            const baseX = i === 0 ? 19.5 : -19.5;
            this._twinGuide[i]?.setAttribute('transform',
              \`translate(\${(x / reticleScale - baseX).toFixed(2)} \${(y / reticleScale).toFixed(2)})\`);
          }
        }
        L.dualGuide = true; L.dualGuideTurret = turret; L.dualGuideScale = reticleScale;
        const cameraSight = this.ret.querySelector('.iw-ret__dual-camera');
        cameraSight?.setAttribute('transform', \`translate(\${(-(L.guideX || 0) / reticleScale).toFixed(2)} \${(-(L.guideY || 0) / reticleScale).toFixed(2)})\`);
        this.ret.classList.toggle('has-dual-guide', true);
        if (turret && this._dualMerged) {
          const point = this._project(guideCam, pair[0].x, pair[0].y, pair[0].z);
          const x = point && point.z >= -1 && point.z < 1 ? (point.x * innerWidth * .5 - (L.guideX || 0)) / reticleScale : 0;
          const y = point && point.z >= -1 && point.z < 1 ? (-point.y * innerHeight * .5 - (L.guideY || 0)) / reticleScale : 0;
          this._dualMerged.setAttribute('transform', \`translate(\${x.toFixed(2)} \${y.toFixed(2)})\`);
        }
      } else {
        L.dualGuide = false;
        this.ret.classList.toggle('has-dual-guide', false);
        for (const twin of this._twinGuide || []) twin?.removeAttribute('transform');
        this._dualMerged?.removeAttribute('transform');
      }
    } else if (L.dualGuide != null) {
      L.dualGuide = null;
      for (const twin of this._twinGuide || []) twin?.removeAttribute('transform');
    }
    // per-shot kick (recoil events) on top of the live cone the engine reports in screen px (already includes bloom)`,
      'S3 weapon ShotGuide HUD projection');
    code = replaceOnce(code,
      '    const pad = G.level && G.level.spawnPads && G.level.spawnPads[me.team];',
      '    const pad = G.level && (G.level.homeSuperJumpPoints?.[me.team] || G.level.spawnPads?.[me.team]);',
      'home Super Jump HUD target');
    code = replaceOnce(code,
      "    const el = h('div', { class: 'iw-lineup' },\n" +
      "      side(this._myTeam()),\n" +
      "      h('div', { class: 'iw-lu__vs' }, h('span', { class: 'iw-lu__vsplat', html: splatSVG({ seed: 77, fill: '#fff', r: 56, arms: 10, drops: 6 }) }), h('span', { class: 'iw-display' }, 'VS')),\n" +
      "      side(1 - this._myTeam()));",
      "    // Issue #673: Splashtag intro identity.\n" +
      "    // Presentation metadata rides the native style payload (a.style.splashtag) that\n" +
      "    // src/net/session.js already packs as {name, weapon, style}; there is no a.profile\n" +
      "    // or a.tag producer, so nothing else is consulted. Exactly three safe shapes reach\n" +
      "    // the DOM: a numeric banner seed, a trusted in-repo asset key, and plain text.\n" +
      "    // Raw markup is never accepted, so no remote field can smuggle active content\n" +
      "    // into innerHTML through a value that only looks safe.\n" +
      "    const stagOf = (a) => (a && a.style && typeof a.style === 'object' && a.style.splashtag && typeof a.style.splashtag === 'object' && !Array.isArray(a.style.splashtag)) ? a.style.splashtag : null;\n" +
      "    const stagText = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');\n" +
      "    const stagSeed = (v) => {\n" +
      "      if (typeof v === 'number') return Number.isFinite(v) ? v : null;\n" +
      "      if (typeof v === 'string' && /^[0-9]+$/.test(v.trim())) return Number(v.trim());\n" +
      "      return null;\n" +
      "    };\n" +
      "    const renderBadge = (b) => {\n" +
      "      const rec = (b && typeof b === 'object') ? b : null;\n" +
      "      const key = stagText(rec ? (rec.key ?? rec.id) : b, 32);\n" +
      "      if (key) {\n" +
      "        if (typeof GLYPHS !== 'undefined' && Object.hasOwn(GLYPHS, key) && typeof GLYPHS[key] === 'string' && GLYPHS[key]) return h('span', { class: 'iw-stag__badge iw-stag__badge--glyph', title: key, html: GLYPHS[key] });\n" +
      "        if (typeof AWARDS !== 'undefined' && Object.hasOwn(AWARDS, key) && AWARDS[key]) {\n" +
      "          const aw = AWARDS[key];\n" +
      "          return h('span', { class: 'iw-stag__badge iw-stag__badge--award is-' + (aw.metal || 'gold'), title: stagText(aw.label, 48), html: awardIcon(aw.icon) });\n" +
      "        }\n" +
      "        if (typeof AWARD_ICONS !== 'undefined' && Object.hasOwn(AWARD_ICONS, key) && AWARD_ICONS[key]) return h('span', { class: 'iw-stag__badge iw-stag__badge--award', title: key, html: awardIcon(key) });\n" +
      "      }\n" +
      "      const label = stagText(rec ? (rec.label ?? rec.text) : b, 8);\n" +
      "      if (label && /^[A-Za-z0-9_ -]+$/.test(label)) return h('span', { class: 'iw-stag__badge iw-stag__badge--text', title: label }, label.slice(0, 4));\n" +
      "      return null;\n" +
      "    };\n" +
      "    const makeStag = (a, i) => {\n" +
      "      const nm = stagText(a.name, 32) || 'Player';\n" +
      "      const stag = stagOf(a);\n" +
      "      const titleVal = stagText(stag && stag.title, 48) || tagTitle(nm);\n" +
      "      const rawNum = stagText(stag && (stag.num ?? stag.number), 16).replace(/^#/, '');\n" +
      "      const numVal = rawNum ? '#' + rawNum : tagNum(nm);\n" +
      "      const seed = stagSeed(stag && (stag.banner ?? stag.bannerSeed));\n" +
      "      const artHtml = tagArt(seed === null ? fnv(String(nm).toLowerCase()) : seed);\n" +
      "      const rawBadges = stag && stag.badges;\n" +
      "      const badgeEls = Array.isArray(rawBadges) ? rawBadges.slice(0, 3).map(renderBadge).filter(Boolean) : [];\n" +
      "      const card = h('div', { class: 'iw-stag iw-stag--intro' + (a.isLocal ? ' is-self' : ''), style: { '--i': i } },\n" +
      "        h('span', { class: 'iw-stag__art', html: artHtml }),\n" +
      "        h('span', { class: 'iw-stag__w', html: weaponIcon(kindOf(a.weaponId)) }),\n" +
      "        h('span', { class: 'iw-stag__txt' },\n" +
      "          h('span', { class: 'iw-stag__title' }, titleVal),\n" +
      "          h('b', { class: 'iw-stag__name' }, nm)),\n" +
      "        h('span', { class: 'iw-stag__num' }, numVal),\n" +
      "        h('span', { class: 'iw-stag__badges' }, ...badgeEls));\n" +
      "      colorVars(card, 'tc', col(a.team));\n" +
      "      return card;\n" +
      "    };\n" +
      "    const teamSide = (t) => {\n" +
      "      const list = actors.filter((a) => a.team === t);\n" +
      "      return h('div', { class: 'iw-lineup__col iw-lineup__col--' + (t ? 'b' : 'a') },\n" +
      "        list.map((a, i) => makeStag(a, i)));\n" +
      "    };\n" +
      "    const el = h('div', { class: 'iw-lineup iw-lineup--stags' },\n" +
      "      teamSide(0),\n" +
      "      teamSide(1));",
      'intro Splashtags presentation');
    code = replaceOnce(code,
      '  _bindBus() {',
      `  _showSuperJumpTarget(actor) {
    if (!this.el || !actor) return;
    if (!this._sjTargetCue) {
      const cue = document.createElement('div');
      cue.className = 'iw-superjump-target-cue';
      cue.setAttribute('role', 'status');
      cue.setAttribute('aria-live', 'polite');
      Object.assign(cue.style, {
        position: 'absolute', left: '50%', top: '19%', zIndex: '20',
        transform: 'translateX(-50%)', minWidth: '9rem', maxWidth: 'min(80vw, 24rem)',
        padding: '0.65rem 2rem 0.65rem 0.9rem', boxSizing: 'border-box',
        clipPath: 'polygon(0 0, calc(100% - 1.2rem) 0, 100% 50%, calc(100% - 1.2rem) 100%, 0 100%)',
        background: 'linear-gradient(100deg, #26354a 0%, #42647b 100%)',
        color: '#fff', font: '700 1rem/1.2 system-ui, sans-serif', textAlign: 'center',
        textShadow: '0 1px 2px #000', pointerEvents: 'none', opacity: '0',
      });
      const name = document.createElement('span');
      cue.appendChild(name);
      this.el.appendChild(cue);
      this._sjTargetCue = cue;
      this._sjTargetCueName = name;
    }
    this._sjTargetCueName.textContent = String(actor.name || actor.character?.name || 'Teammate');
    this._sjTargetCueAnimation?.cancel?.();
    const cue = this._sjTargetCue;
    cue.style.opacity = '1';
    this._sjTargetCueAnimation = typeof cue.animate === 'function' ? cue.animate(
      [{ opacity: 1, transform: 'translateX(-50%) scale(0.94)' }, { opacity: 1, transform: 'translateX(-50%) scale(1)' }, { opacity: 0, transform: 'translateX(-50%) scale(1)' }],
      { duration: 1200, easing: 'ease-out', fill: 'forwards' }) : null;
    if (!this._sjTargetCueAnimation) cue.style.opacity = '1';
  }
  _bindBus() {`,
      'Super Jump target notification HUD cue');
    code = replaceOnce(code,
      'else ok = me.superJump(tg.actor);',
      `else {
      const ticket = me.selectSuperJumpTarget?.(tg.actor);
      ok = me.superJump(tg.actor, ticket);
    }`,
      'MapRoster Super Jump target selection cue');
    code = replaceOnce(code,
      "    on('superjump', ({ actor, phase, to }) => { if (actor === this._local() && phase === 'charge' && this._live()) this._snd('ui_confirm', { volume: 0.6 }); void to; }),",
      `    on('superjump', ({ actor, phase, to, target }) => {
      const local = this._local();
      if (actor === local && phase === 'charge' && this._live()) this._snd('ui_confirm', { volume: 0.6 });
      if (phase === 'target' && target === local && actor !== local && Number.isFinite(local?.team) && actor?.team === local.team && this._live()) this._showSuperJumpTarget(actor);
      void to;
    }),`,
      'exact recipient Super Jump target event');
    code = adaptJuddResult(rel, code, replaceOnce);
    // #1066 progression mutation is owned by src/main.js after the UI split.

    code = replaceOnce(code,
      "  showSplatted({ by = null, byColor = '#2f5bff', respawn = 5, actor = null } = {}) {",
      "  showSplatted({ by = null, who = null, byColor = '#2f5bff', respawn = 5, actor = null } = {}) {",
      'death card opponent identity input');
    code = replaceOnce(code,
      "          killer && killer.weaponId ? h('div', { class: 'iw-spl__wn' }, (WEAPONS[killer.weaponId] || {}).name || '') : null),",
      "          who ? h('div', { class: 'iw-spl__wn iw-spl__who' }, String(who)) : null),",
      'death card opponent identity line');
    return "import { t as tr } from '../i18n.js';\nimport { applyShotGuide } from '../../patches/splatoon3/runtime/weapons-fidelity.mjs';\nimport { tagArt, AWARDS, AWARD_ICONS, awardIcon } from './menu-art.js';\nimport { fnv, tagTitle, tagNum } from './menus.js';\n" + code;
  }
  if (rel === 'src/ui/ui-icons.js') {
    return replaceOnce(code,
      'return `<div class="iw-logo iw-logo--${size}">',
      'return `<div class="iw-logo iw-logo--${size} notranslate" translate="no">',
      'logo translation lock');
  }
  if (rel === 'index.html') {
    code = replaceOnce(code, '<script type="module" src="./src/main.js"></script>',
      '<script type="module" src="./patches/splatoon3/bootstrap.mjs"></script>', 'entry');
    code = replaceOnce(code, '</head>',
      '<meta name="mobile-web-app-capable" content="yes">\n' +
      '<meta name="apple-mobile-web-app-title" content="ZEVANT">\n' +
      '<link rel="manifest" href="./patches/splatoon3/pwa/manifest.webmanifest">\n' +
      '<link rel="icon" type="image/svg+xml" href="./patches/splatoon3/pwa/icon.svg">\n' +
      '<link rel="apple-touch-icon" sizes="192x192" href="./patches/splatoon3/pwa/icon-192.png">\n' +
      '<link rel="stylesheet" href="./patches/splatoon3/ui.css">\n</head>', 'patch styles and pwa');
    return replaceOnce(code, '</body>',
      '<script>if ("serviceWorker" in navigator && location.protocol === "https:") { addEventListener("load", () => { const root = new URL("./", location.href); navigator.serviceWorker.register(new URL("sw.js", root).href, { scope: root.pathname }).catch(() => {}); }); }</script>\n</body>',
      'pwa service worker');
  }
  if (rel === 'src/game/physics.js') {
    // Actor._resolve and climbing use collideBody; legacy callers still use
    // collideCapsule. Both owners must publish and reset the same identity.
    for (const [method, boundary] of [
      ['collideCapsule', '\n  // Flat-footprint ground probe'],
      ['collideBody', '\n  // Would a body capsule'],
    ]) {
      const start = code.indexOf(`  ${method}(`);
      const end = code.indexOf(boundary, start);
      if (start < 0 || end < start) throw new Error(`INKWAVE patch conflict: ${method} boundary`);
      let body = code.slice(start, end);
      if (!body.includes('c.ceilingBlock = -1;')) {
        const matches = body.match(/c\.wallBlock\s*=\s*-1;/g) || [];
        if (matches.length !== 1) throw new Error(`INKWAVE patch conflict (ceiling contact block identity): expected exactly one wall-block reset in ${method}.`);
        body = body.replace(/c\.wallBlock\s*=\s*-1;/, match => match + ' c.ceilingBlock = -1;');
      }
      if (!body.includes('c.ceilingBlock = b.id;')) {
        const ceilingLine = /else if \(_n\.y < -0\.6\)\s*(?:\{\s*)?c\.ceiling = true;(?:\s*\})?/;
        const matches = body.match(new RegExp(ceilingLine.source, 'g')) || [];
        if (matches.length !== 1) throw new Error(`INKWAVE patch conflict (ceiling contact classification): expected exactly one ceiling contact branch in ${method}.`);
        body = body.replace(ceilingLine, 'else if (_n.y < -0.6) { c.ceiling = true; c.ceilingBlock = b.id; }');
      }
      code = code.slice(0, start) + body + code.slice(end);
    }
    return replaceOnce(code, 'groundBlock: -1, wallBlock: -1 };',
      'groundBlock: -1, wallBlock: -1, ceilingBlock: -1 };', 'initial ceiling contact identity');
  }
  if (rel === 'src/core/input.js') {
    code = replaceOnce(code, '  pollPad() {', `  _liveTouchContact() {
    return this.lastDevice === 'touch' && !!this.mobile?.active && !this.mobile._destroyed &&
      ((this.mobile._ptr?.size || 0) > 0 || (this.mobile._stick?.id ?? -1) >= 0);
  }
  pollPad() {`, 'live touch contact predicate');
    code = replaceOnce(code, '  pollPad() {\n    const pads = navigator.getGamepads ? navigator.getGamepads() : [];',
      "  pollPad() {\n    const previousPad = this.pad, padOwned = !!previousPad && this.lastDevice === 'pad';\n    const pads = navigator.getGamepads ? navigator.getGamepads() : [];",
      'gamepad disconnect ownership snapshot');
    code = replaceOnce(code, '    this.pad = pad;\n    this.padPressed.clear();\n    if (!pad) return;',
      "    this.pad = pad;\n    this.padPressed.clear();\n    if (!pad) {\n      if (padOwned) { this._s3PadCanceled = true; this.padPrev.length = 0; }\n      return;\n    }",
      'gamepad disappearance is cancellation epoch');

    code = replaceOnce(code, '    const ax = pad.axes;', `    const touchContact = this._liveTouchContact();
    const ax = pad.axes;`, 'live touch gesture owns axis arbitration');
    return replaceOnce(code,
      "if (Math.abs(ax[0]) > 0.3 || Math.abs(ax[1]) > 0.3 || Math.abs(ax[2]) > 0.3 || Math.abs(ax[3]) > 0.3) this.lastDevice = 'pad';",
      "if (!touchContact && (Math.abs(ax[0]) > 0.3 || Math.abs(ax[1]) > 0.3 || Math.abs(ax[2]) > 0.3 || Math.abs(ax[3]) > 0.3)) this.lastDevice = 'pad';",
      'held axis cannot cancel live touch');
  }
  if (rel === 'src/boss/bossHazards.js') {
    code = replaceOnce(code, "            const s = chargeDist(p, u1, tele), bx = p.x + Math.sin(p.yaw) * s, bz = p.z + Math.cos(p.yaw) * s;",
      "            const sy = Math.sin(p.yaw), cy = Math.cos(p.yaw);\n            const s = chargeDist(p, u1, tele), bx = p.x + sy * s, bz = p.z + cy * s;", 'Boss charge shared yaw basis 0');
    code = replaceOnce(code, "              const cx = bx + Math.sin(p.yaw) * c.z, cz = bz + Math.cos(p.yaw) * c.z;",
      "              const cx = bx + sy * c.z, cz = bz + cy * c.z;", 'Boss charge shared yaw basis 1');
    code = replaceOnce(code, "                  const side = (a.pos.x - bx) * Math.cos(p.yaw) - (a.pos.z - bz) * Math.sin(p.yaw) >= 0 ? 1 : -1;",
      "                  const side = (a.pos.x - bx) * cy - (a.pos.z - bz) * sy >= 0 ? 1 : -1;", 'Boss charge shared yaw basis 2');
    code = replaceOnce(code, "                  a.vel.x += Math.cos(p.yaw) * side * 9 + Math.sin(p.yaw) * 5; a.vel.z += -Math.sin(p.yaw) * side * 9 + Math.cos(p.yaw) * 5; a.vel.y = 7;",
      "                  a.vel.x += cy * side * 9 + sy * 5; a.vel.z += -sy * side * 9 + cy * 5; a.vel.y = 7;", 'Boss charge shared yaw basis 3');
  }
  if (rel === 'src/game/player.js') {
    code = replaceOnce(code, 'const DEG = Math.PI / 180;',
      'const DEG = Math.PI / 180;\nconst COS_ASSIST_MAX = Math.cos(10 * DEG) - 1e-12;', 'Aim Assist conservative maximum cone');
    code = replaceOnce(code,
      '      const ang = Math.acos(clamp(_v.dot(fwd), -1, 1));',
      '      const dot = _v.dot(fwd);\n      if (dot < COS_ASSIST_MAX) continue;\n      const ang = Math.acos(clamp(dot, -1, 1));', 'Aim Assist skip candidates outside maximum cone');
    code = replaceOnce(code, '  update(dt) {', `  _s3ClearDisabledLook() {
    if (this.padLook) this.padLook.x = this.padLook.y = 0;
    this.edgeT = 0;
    if (this.assist) this.assist.has = false;
  }
  get enabled() { return this._s3Enabled; }
  set enabled(value) {
    if (!value && this._s3Enabled) this._s3ClearDisabledLook();
    this._s3Enabled = value;
  }
  update(dt) {`, 'controller disable neutralizes transient pad look');
    code = replaceOnce(code, '    this.inRange = false;',
      '    this.inRange = false;\n    this.chargerCurrentReach = new THREE.Vector3(); this.chargerFullReach = new THREE.Vector3(); this.chargerReachVisible = false;',
      'Charger dual reach HUD state');
    code = replaceOnce(code, '    const it = a.intent;\n    if (!this.enabled) {',
      `    const it = a.intent;
    if (inp._s3PadCanceled) {
      // #1024: losing the active pad is source cancellation, not RT/RB release.
      inp._s3PadCanceled = false;
      a.weaponRunner?.cancelPendingInput?.();
      if (a.weaponRunner) a.weaponRunner.aimingSub = false;
      if (a._prevIntent) { a._prevIntent.fire = false; a._prevIntent.sub = false; }
      it.fire = false; it.sub = false;
      this.padLook.x = this.padLook.y = 0; this.edgeT = 0;
    }
    if (!this.enabled) {`, 'pad disconnect cancels held release actions');
    code = replaceOnce(code,
      `      // edge boost: holding the stick at the rim speeds yaw up (quick 180s) after a short delay
      if (_stick.mag > 0.93) this.edgeT = Math.min(0.5, this.edgeT + dt); else this.edgeT = Math.max(0, this.edgeT - dt * 3);
      const boost = 1 + 0.55 * clamp((this.edgeT - 0.16) / 0.3, 0, 1);
      const c = _stick.mag > 0 ? lookCurve(_stick.mag) / _stick.mag : 0;`,
      `      this.edgeT = 0;
      const yawRate = boundedPadYawRate(ps);
      const c = _stick.mag > 0 ? lookCurve(_stick.mag) / _stick.mag : 0;`,
      'S3 right-stick steady yaw cap');
    code = replaceOnce(code,
      '      rig.yaw -= this.padLook.x * 3.6 * ps * boost * friction * dt;',
      '      rig.yaw -= this.padLook.x * yawRate * friction * dt;',
      'S3 right-stick yaw rate');

    const start = code.indexOf('    if (this.onTarget && this.onTarget !== G.boss) {');
    const end = code.indexOf('    // is the crosshair point inside', start);
    if (start < 0 || end < start) throw new Error('INKWAVE patch conflict: camera aim connection');
    code = code.slice(0, start) + code.slice(end);
    code = replaceOnce(code, '    this.inRange = a.aimPoint.distanceTo(a.pos) <= range + 0.5;\n  }',
      "    if (w.kind === 'charger') {\n" +
      "      const fullRange = G.projectiles?.chargerReach ? G.projectiles.chargerReach(1, a.weapon) : w.rangeMax;\n" +
      "      const stop = Math.min(range, this.onTarget === G.boss ? a.aimPoint.distanceTo(start) : best);\n" +
      "      this.chargerCurrentReach.copy(start).addScaledVector(fwd, stop);\n" +
      "      this.chargerFullReach.copy(start).addScaledVector(fwd, fullRange);\n" +
      "      this.chargerReachVisible = !!a.weaponRunner?.charging;\n" +
      "    } else this.chargerReachVisible = false;\n" +
      "    this.inRange = a.aimPoint.distanceTo(a.pos) <= range + 0.5;\n" +
      "    updateShotGuide(this);\n" +
      "  }",
      'Charger current/full HUD endpoints');
    code = replaceOnce(code, "it.jump = inp.down('Space')", "it.jump = inp.wasPressed('Space') || inp.padPressed.has(0) || inp.down('Space')", 'latched jump input');
    code = replaceOnce(code, "it.squid = inp.down('ShiftLeft')", "it.squid = inp.wasPressed('ShiftLeft') || inp.wasPressed('ShiftRight') || inp.down('ShiftLeft')", 'latched squid input');
    code = replaceOnce(code, 'it.fire = inp.mouse.left ||', 'it.fire = inp.mouse.leftPressed || inp.mouse.left ||', 'latched fire input');
    code = replaceOnce(code, "it.sub = inp.mouse.right || inp.down('KeyE')", "it.sub = inp.mouse.rightPressed || inp.wasPressed('KeyE') || inp.mouse.right || inp.down('KeyE')", 'latched sub input');
    code = replaceOnce(code, "it.special = inp.down('KeyF')", "it.special = inp.wasPressed('KeyF') || inp.wasPressed('KeyQ') || inp.down('KeyF')", 'latched special input');
    code = replaceOnce(code, "    const range = w.kind === 'charger' ? w.rangeMax : w.kind === 'roller' ? 6 : (w.range || 12);",
      "    const chargeNow = clamp(w.kind === 'splatling' ? (a.weaponRunner?.streaming ? (a.weaponRunner?.fidelitySplatlingCharge ?? a.weaponRunner?.charge ?? 0) : (a.weaponRunner?.charge ?? 0)) : (a.weaponRunner?.s3Stored?.charge ?? a.weaponRunner?.charge ?? 0), 0, 1);\n" +
      "    const range = w.kind === 'charger' ? (G.projectiles?.chargerReach ? G.projectiles.chargerReach(chargeNow, a.weapon) : w.rangeMin + (w.rangeMax - w.rangeMin) * chargeNow) : w.kind === 'splatling' ? (G.projectiles?.splatlingReach ? G.projectiles.splatlingReach(w, chargeNow) : (w.range || 12)) : w.kind === 'roller' ? 6 : w.reticleRange ? (a.grounded ? w.reticleRange.ground : w.reticleRange.air) : (w.range || 12);",
      'Charger and Splatling HUD reach follow charge');
    code = replaceOnce(code,
      '    const pick = (i) => { const o = allies[i]; if (o && o.alive && !o.superJumpState) a.superJump(o); };',
      `    const pick = (i) => {
      const o = allies[i];
      if (o && o.alive && !o.superJumpState) {
        const ticket = a.selectSuperJumpTarget?.(o);
        a.superJump(o, ticket);
      }
    };`,
      'player map Super Jump target selection cue');
    code = adaptCombatRange(rel, code, replaceOnce);
    return "import { updateShotGuide } from '../../patches/splatoon3/runtime/weapons-fidelity.mjs';\n" + code;
  }
  if (rel === 'src/game/weapons.js') {
    // Catalog delayed globs publish their finalized launch velocity at birth.
    code = replaceOnce(code, '    if (nm && !p.ghost) nm.recProj(p);',
      '    if (nm && !p.ghost && !p.catalog?.birthPending) nm.recProj(p);',
      'defer pending catalog projectile packet until birth');
    // #226/#735: count INKWAVE rain candidates, ground contact and owned
    // paint separately. The existing 12-unit ray is an internal consistency
    // bound, not a verified S3-specific HP cutoff or RainNum semantics.
    code = replaceOnce(code,
      '  _updateClouds(dt) {\n    const rainHits = new Map();\n    const sp = SPECIALS.storm;',
      '  _updateClouds(dt) {\n    const rainHits = new Map();\n    const sp = SPECIALS.storm;\n    const inkWaveRainReach = STORM_RAIN_REACH;',
      'finite rain trace');
    code = replaceOnce(code,
      '          const g = G.physics.raycast(_v, DOWN, 12, _hit);',
      '          const g = G.physics.raycast(_v, DOWN, inkWaveRainReach, _hit);\n          const audit = c.s3RainAudit || (c.s3RainAudit = { candidateDrops: 0, groundHits: 0, paintEvents: 0 });\n          audit.candidateDrops++;\n          if (g.hit) audit.groundHits++;\n          if (g.hit && (!c.ghost || !c.owner.remote)) audit.paintEvents++;',
      'count Storm rain candidate/contact/paint separately');
    // #927: native contact and allied recovery share one growth/fade + finite
    // rain-trace predicate (storm-effects.mjs), so recovery cannot drift from damage.
    code = replaceOnce(code,
      '      const grow = clamp(c.t / 0.5, 0, 1), fade = clamp((c.dur - c.t) / 0.6, 0, 1);\n      const s = (0.3 + 0.7 * (1 - Math.pow(1 - grow, 3))) * (0.2 + 0.8 * fade);',
      '      const fade = clamp((c.dur - c.t) / 0.6, 0, 1);\n      const s = stormRainScale(c);',
      'shared native Storm growth and fade');
    code = replaceOnce(code,
      '          const dx = e.pos.x - c.group.position.x, dz = e.pos.z - c.group.position.z;\n          if (dx * dx + dz * dz > (sp.radius * s) ** 2 || e.pos.y > c.group.position.y) continue;',
      '          if (!stormRainContains(c, e, sp.radius, s)) continue;',
      'share finite rain contact with HP recovery');
    code = "import { fidelitySlosherDrawRadius, fidelitySlosherDrawTail } from '../../patches/splatoon3/runtime/weapons-fidelity.mjs';\n" + code;
    code = replaceOnce(code, 'let vis = (p.vis || p.size) * g * (1 + 0.3 * Math.sin(g * Math.PI));',
      'let vis = p.fidelitySloshDraw ? fidelitySlosherDrawRadius(p) : (p.vis || p.size) * g * (1 + 0.3 * Math.sin(g * Math.PI));', 'slosher source draw radius');
    code = replaceOnce(code, 'let tail = (p.tail0 ?? 1) + Math.min(p.tailK ?? 1.2, sp * 0.04) * g;',
      'let tail = p.fidelitySloshDraw ? fidelitySlosherDrawTail(p, sp) : (p.tail0 ?? 1) + Math.min(p.tailK ?? 1.2, sp * 0.04) * g;', 'slosher source tail window');
    code = replaceOnce(code, 'const r0 = p.vis || p.size, spk =',
      'const r0 = p.fidelitySloshDraw ? fidelitySlosherDrawRadius(p) : p.vis || p.size, spk =', 'slosher satellite source radius');
    code = adaptRollerDepletion(rel, code, replaceOnce);
    code = replaceOnce(code, '      c.group.scale.setScalar(s);', '      c.group.scale.setScalar(s * (sp.radius / 3.4));', 'storm cloud mesh scales with gameplay rain radius');
    code = replaceOnce(code, '          c.rainT += 0.045;', '          c.rainT += (Number.isFinite(sp.rainNumReference) && sp.rainNumReference > 0 && Number.isFinite(sp.duration) && sp.duration > 0 ? sp.duration / sp.rainNumReference : 0.045);', 'storm rain paint cadence follows rainNumReference');
    code = replaceOnce(code, 'r = Math.sqrt(Math.random()) * sp.radius;', 'r = Math.sqrt(Math.random()) * (sp.radius * s);', 'storm rain paint active radius');
    code = replaceOnce(code, 'if (g.hit && !c.ghost) c.owner.addTurf(', 'if (g.hit && (!c.ghost || !c.owner.remote)) c.owner.addTurf(', 'adopted Storm owns its remaining paint');
    code = replaceOnce(code, '        if (!c.ghost) G.boss?.rain(', '        if (!c.ghost || !c.owner.remote) G.boss?.rain(', 'adopted Storm owns its remaining Boss rain');
    // #537: preserve INKWAVE's distance rate and apply only the sourced minimum
    // floor from SpeedInkConsumeMin upward, independently of the paint batch.
    code = replaceOnce(code,
      '      if (canRoll) { this.lastRollPos = a.pos.clone(); this.rollDist = 0; }',
      '      if (canRoll) { this.lastRollPos = a.pos.clone(); this.lastRollInkPos = a.pos.clone(); this.rollInkChargedDistance = 0; this.rollDist = 0; }',
      'roller per-update ink distance origin');
    code = replaceOnce(code,
      '    if (moved < 0.28) return;\n    this.lastRollPos.copy(a.pos);\n    a.ink = Math.max(0, a.ink - w.rollInkPerMeter * moved);',
      '    const minS = w.rollInkMinSpeed;\n' +
      '    const hasRollInkFloor = Number.isFinite(w.rollInkMinPerFrame) && Number.isFinite(minS);\n' +
      '    const inkMoved = a.pos.distanceTo(this.lastRollInkPos || this.lastRollPos);\n' +
      '    if (this.lastRollInkPos) this.lastRollInkPos.copy(a.pos); else this.lastRollInkPos = a.pos.clone();\n' +
      '    if (hasRollInkFloor && hs >= minS) {\n' +
      // The sourced value is tank fraction per 60 Hz frame; a.ink is percent.
      // Keep the existing distance charge and raise it only to that minimum.
      '      const floorInk = w.rollInkMinPerFrame * 100 * 60 * dt;\n' +
      '      const distanceInk = w.rollInkPerMeter * inkMoved;\n' +
      '      a.ink = Math.max(0, a.ink - Math.max(distanceInk, floorInk));\n' +
      '      this.rollInkChargedDistance = (this.rollInkChargedDistance || 0) + inkMoved;\n' +
      '    }\n' +
      '    if (moved < 0.28) return;\n' +
      '    this.lastRollPos.copy(a.pos);\n' +
      '    if (!hasRollInkFloor) a.ink = Math.max(0, a.ink - w.rollInkPerMeter * moved);\n' +
      '    else {\n' +
      '      const unchargedDistance = Math.max(0, moved - (this.rollInkChargedDistance || 0));\n' +
      '      if (unchargedDistance > 0) a.ink = Math.max(0, a.ink - w.rollInkPerMeter * unchargedDistance);\n' +
      '      this.rollInkChargedDistance = 0;\n' +
      '    }',
      'roller rolling ink floor and paint batch');
    code = replaceOnce(code, 'if (a.ink < w.rollInk) { this._empty(); return false; }', 'const rollInk = this.inkVacDodgeInkCost?.(w.rollInk) ?? w.rollInk;\n    if (a.ink + 1e-10 < rollInk) { this._empty(); return false; }', 'dualies equipped-cost float boundary');
    code = replaceOnce(code, 'a.ink -= w.rollInk; a.lastFire = 0;', 'a.ink = Math.max(0, a.ink - rollInk); a.lastFire = 0;', 'dualies exact payment nonnegative');
    code = replaceOnce(code,
      'if (!inp.fire) this.bloom = Math.max(0, this.bloom - dt / (w.bloomRecover ?? 0.28));',
      "if (w.kind !== 'splatling' && !inp.fire) this.bloom = Math.max(0, this.bloom - dt / (w.bloomRecover ?? 0.28));",
      'splatling release starts stream without shooter bloom recovery (#940)');
    code = replaceOnce(code, 'Math.max(this.cooldown, 0.22)', 'Math.max(this.cooldown, w.postStreamDelay)', 'splatling sourced post-stream delay');
    code = replaceOnce(code, 'if (this.slosh >= 0) return w.moveSpeedFiring * 0.7;              // slosher heave plants you a little',
      'if (this.slosh >= 0) return w.moveSpeedFiring; // shared sourced firing cap', 'slosher windup sourced move cap');
    code = replaceOnce(code,
      '    if (this.flick >= 0) return lerp(w.moveSpeedFiring, w.moveSpeedFiring * 0.45, clamp(this.flick / w.flickWindup, 0, 1));',
      "    if (this.flick >= 0 && w.kind === 'roller') return w.moveSpeedFiring; // S3 swing target is independent of windup progress\n    if (this.flick >= 0) return lerp(w.moveSpeedFiring, w.moveSpeedFiring * 0.45, clamp(this.flick / w.flickWindup, 0, 1));",
      'roller swing movement target');
    code = replaceOnce(code,
      '    if (this.flickRecover > 0) return lerp(PLAYER.runSpeed, w.moveSpeedFiring * 0.6, this.flickRecover / 0.18);',
      "    if (this.flickRecover > 0) return w.kind === 'roller' ? w.moveSpeedFiring : lerp(PLAYER.runSpeed, w.moveSpeedFiring * 0.6, this.flickRecover / 0.18);",
      'roller recovery movement target');
    code = replaceOnce(code, 'lerp(w.damageMin, w.damageMax * 0.62, charge)',
      'chargerDamage(a, w, charge)', 'charger partial damage curve');
    code = replaceOnce(code, 'a.ink < w.inkFull * 0.2', 'a.ink < w.inkMin', 'charger minimum ink');
    code = replaceOnce(code, 'a.ink - w.inkFull * c', 'a.ink - chargerInkCost(w, c, this.chargeT)', 'charger ink floor');
    code = replaceOnce(code, 'const c = Math.max(0.12, this.charge);', 'const c = this.charge;', 'charger partial charge floor');
    code = replaceOnce(code, "          if (dmg > 0) this.applyHit(p.owner, e, dmg, p.wid || p.type);",
      '          if (dmg > 0) applyProjectileHit(this, p, e, dmg, _v);', 'projectile damage model');
    code = replaceOnce(code, '      this.charge = Math.min(1, this.chargeT / w.chargeTime);',
      '      this.charge = Math.min(1, this.chargeT / w.chargeTime, splatlingChargeCap(a.ink, w));', 'splatling ink charge cap');
    code = replaceOnce(code, "      this.applyHit(b.owner, e, lerp(s.damageMin, s.damageMax, k * k), 'bomb');",
      "      this.applyHit(b.owner, e, distanceDamage(s.damageBands, d, false), d > s.damageBands[0][0] ? 'splat-bomb-far' : 'bomb');", 'bomb damage bands');
    code = replaceOnce(code, "      this.applyHit(p.owner, e, lerp(w.splashDamageMax, w.splashDamageMin, d / w.splashRadius), 'blaster');",
      "      this.applyHit(p.owner, e, distanceDamage(w.damageBands, d), 'blaster');", 'blaster damage bands');
    code = replaceOnce(code, '      if (!G.physics.los(c, _v)) continue;',
      '      if (!blasterBlastExposed(G.physics, c, e, PLAYER, p.s3BurstCollisionHit)) continue;', 'Blaster volume-aware burst cover');
    code = replaceOnce(code, '      b.vel.y -= 24 * dt;', '      b.vel.y -= (b.kind === \'bomb\' ? SUB.bomb.gravity : 24) * dt;', 'bomb gravity');
    code = replaceOnce(code, 'const pos = _v.copy(a.pos); pos.y += 1.35;', 'const pos = _v.copy(a.pos); pos.y += 1.35; bombReleasePosition(a, pos);', 'bomb release origin');
    code = replaceOnce(code, 'const pos = _v.copy(a.pos); pos.y += 1.45;', 'const pos = stormThrowPosition(a, _v);', 'storm release and preview share the special-owned origin');
    code = replaceOnce(code, 'const p = _v.copy(a.pos); p.y += 1.35;', 'const p = _v.copy(a.pos); p.y += 1.35; bombPreviewPosition(a, p);', 'bomb preview origin');
    code = replaceOnce(code, '        vel.y -= 24 * dt;', '        vel.y -= SUB.bomb.gravity * dt;', 'bomb preview gravity');
    code = replaceOnce(code, 'if (b.fuse <= 0) {', 'if (b.fuse <= 1e-10) {', 'bomb fuse frame boundary');
    code = replaceOnce(code, 'if (c.t < c.dur - 0.3) {', 'if (c.t <= c.dur + 1e-10) {', 'storm rain through final reference tick');
    code = replaceOnce(code, "if (b.kind === 'storm') { this._spawnCloud(b);",
      "if (b.kind === 'storm') { b.pos.copy(hit.point).addScaledVector(hit.normal, 0.03); this._spawnCloud(b);",
      'storm cloud begins at the swept contact, before the device crosses the surface');
    // #246: the Ink Storm cloud belongs to the device's first real terrain/object
    // contact. The old `age > 1.1` branch deployed a cloud from elapsed air time
    // alone, so a device that had not hit anything rained mid-air. Keep only a
    // non-gameplay memory guard for a device that never contacts anything; it
    // releases the device without a cloud and is not an S3 timing value.
    code = replaceOnce(code,
      "if (b.kind === 'storm' && b.age > 1.1) { this._spawnCloud(b); if (b.ghost) this.clouds[this.clouds.length - 1].ghost = true; this._releaseBomb(b); this.bombs.splice(i, 1); continue; }",
      "if (b.kind === 'storm' && b.age > 30) { this._releaseBomb(b); this.bombs.splice(i, 1); continue; }",
      'storm airborne deploy');
    if (!code.includes('  _recycle(p) {')) code = replaceOnce(code, '  clear() {',
      '  // Pooled records wait inside the persistent G.projectiles pool across matches;\n' +
      '  // sever the Actor reference before the record is pooled (#622).\n' +
      '  _recycle(p) {\n' +
      '    p.owner = null;\n' +
      '    // These per-shot references can also retain Actors while the pool waits.\n' +
      '    // Detach shared ledgers; clearing them would change still-active sibling rounds.\n' +
      '    p._s3SloshBirthOwner = p.fidelityImpactActor = p.s3DamageGroup = p.vol = null;\n' +
      '    this.pool.push(p);\n' +
      '  }\n\n' +
      '  clear() {', 'projectile owner-severing recycle helper');
    if (!code.includes('for (const p of this.list) this._recycle(p);')) {
      const clearAnchor = code.includes('  clear() {\n    this.inkFlight.clear();\n    for (const p of this.list) this.pool.push(p);')
        ? '  clear() {\n    this.inkFlight.clear();\n    for (const p of this.list) this.pool.push(p);'
        : '  clear() {\n    for (const p of this.list) this.pool.push(p);';
      const clearTarget = clearAnchor.includes('inkFlight.clear')
        ? '  clear() {\n    this.inkFlight.clear();\n    for (const p of this.list) this._recycle(p);'
        : '  clear() {\n    for (const p of this.list) this._recycle(p);';
      code = replaceOnce(code, clearAnchor, clearTarget, 'clear recycles without owners');
    }
    code = replaceOnce(code, '{ list[i] = list[list.length - 1]; list.pop(); this.pool.push(p); } }',
      '{ list[i] = list[list.length - 1]; list.pop(); this._recycle(p); } }',
      'normal completion recycles without owners');
    code = adaptWeaponEdgecases(rel, code, replaceOnce);
    code = adaptChargerSightCache(rel, code, replaceOnce);
    code = adaptWeaponPaintInertia(rel, code, replaceOnce);
    code = adaptWeaponsFidelity(code, replaceOnce);
    code = adaptKitRescue(rel, code, replaceOnce);
    // Fidelity recomputes a main projectile's full damage. Route the special
    // only after that transform so its strongest-contact delta is not reset.
    code = replaceOnce(code, '          if (dmg > 0) applyFidelityProjectileHit(this, p, e, dmg, _v);',
      "          if (dmg > 0) { if (p.wid === 'trizooka') kitTrizookaApplyHit(this, p, e, dmg); else applyFidelityProjectileHit(this, p, e, dmg, _v); }", 'Trizooka shared action direct damage');
    // #1135: S3 standard Slosher has no opponent-damage landing splash record.
    // Keep landing FX/paint, but do not let a zero-damage legacy radius poison
    // the shared volley hit cache or emit false hit feedback.
    code = replaceOnce(code,
      "    const w = WEAPONS[p.wid] || WEAPONS.slosher;\n    for (const e of G.actors) {",
      "    const w = WEAPONS[p.wid] || WEAPONS.slosher;\n    if (w.splashDamage > 0) {\n    for (const e of G.actors) {",
      'Slosher qualifying landing damage gate');
    code = replaceOnce(code,
      "    if (G.boss && direct !== 'boss' && !(p.vol && p.vol.hits.includes(G.boss))) { p.vol?.hits.push(G.boss); G.boss.splash(p.owner, at, w.splashRadius + 0.3, w.splashDamage, w.splashDamage, p.wid || 'slosher'); }\n    if (p.owner.isLocal || G.camera.position.distanceToSquared(at) < 26 * 26) {",
      "    if (G.boss && direct !== 'boss' && !(p.vol && p.vol.hits.includes(G.boss))) { p.vol?.hits.push(G.boss); G.boss.splash(p.owner, at, w.splashRadius + 0.3, w.splashDamage, w.splashDamage, p.wid || 'slosher'); }\n    }\n    if (p.owner.isLocal || G.camera.position.distanceToSquared(at) < 26 * 26) {",
      'Slosher visual-only landing path');

    // #1123: selected kit bombs own one source-shaped explosion paint pass.
    // Generic Splat Bomb keeps the native footprint unchanged.
    code = replaceOnce(code,
      "    let area = G.paint.splat(_v.copy(c).setY(c.y + 0.2), s.paintRadius, b.team, { seed: Math.random() });\n    for (let i = 0; i < 5; i++) {\n      const a = Math.random() * Math.PI * 2, r = s.paintRadius * (0.6 + Math.random() * 0.4);\n      area += G.paint.splat(_v.set(c.x + Math.cos(a) * r, c.y + 0.5, c.z + Math.sin(a) * r), 0.7 + Math.random() * 0.5, b.team, { seed: Math.random() });\n    }\n    b.owner.addTurf(area);",
      "    const kitArea = kitBombExplosionPaint(SUB, b, G.paint);\n    if (kitArea == null) {\n      let area = G.paint.splat(_v.copy(c).setY(c.y + 0.2), s.paintRadius, b.team, { seed: Math.random() });\n      for (let i = 0; i < 5; i++) {\n        const a = Math.random() * Math.PI * 2, r = s.paintRadius * (0.6 + Math.random() * 0.4);\n        area += G.paint.splat(_v.set(c.x + Math.cos(a) * r, c.y + 0.5, c.z + Math.sin(a) * r), 0.7 + Math.random() * 0.5, b.team, { seed: Math.random() });\n      }\n      b.owner.addTurf(area);\n    } else b.owner.addTurf(kitArea);",
      'kit-specific bomb explosion paint');
    // #1118/#1113: arbitrate the native bomb's swept segment against Vac and
    // Big Bubbler before native world-contact mutation. A nearer stage surface
    // wins ties/order; a Vac consumes without detonation, a Bubbler contact
    // detonates exactly once at the contact point.
    code = replaceOnce(code,
      '      const hit = G.physics.segment(_v, b.pos, _hit);',
      `      const hit = G.physics.segment(_v, b.pos, _hit);
      hit.s3Tacticooler = false;
      const s3BombDefense = this.kitBombDefenseCandidate?.(b, _v, b.pos);
      const s3BombStep = _v.distanceTo(b.pos);
      const s3WorldDistance = hit.hit ? _v.distanceTo(hit.point) : Infinity;
      if (s3BombDefense && s3BombDefense.distance < s3WorldDistance - 1e-10) {
        if (s3BombStep > 1e-10) b.pos.copy(_v).lerp(b.pos, Math.max(0, Math.min(1, s3BombDefense.distance / s3BombStep)));
        if (s3BombDefense.kind === 'tacticooler') {
          hit.hit = true; hit.point.copy(s3BombDefense.point || b.pos);
          hit.normal.copy(s3BombDefense.normal); hit.s3Tacticooler = true;
        } else {
        s3BombDefense.onHit();
        if (s3BombDefense.kind === 'bubbler') {
          const nm = G.netm; if (b.ghost && nm) nm.mute++;
          try { this._explodeBomb(b); } finally { if (b.ghost && nm) nm.mute--; }
        }
        this._releaseBomb(b); this.bombs.splice(i, 1); continue;
        }
      }`,
      'native bomb first-contact Vac/Bubbler arbitration');
    // #1060: remove only the generic burst-floor stamp after the kit authority
    // adapter has attached its owner/ghost gate to this exact burst location.
    code = replaceOnce(code,
      "    // paint under the burst\n    const g = G.physics.raycast(_v2.copy(c).setY(c.y + 0.2), DOWN, 3.5, _hit2);\n    if (g.hit) p.owner.addTurf(G.paint.splat(_v3.copy(g.point).addScaledVector(g.normal, 0.1), w.impactRadius, p.team, { seed: Math.random() }));\n",
      "    // paint under the burst\n    if (p.s3Weapon?.kind === 'blaster') {\n      applyFidelityBlasterBurstPaint(this, p, c, direct);\n    } else {\n      const g = G.physics.raycast(_v2.copy(c).setY(c.y + 0.2), DOWN, 3.5, _hit2);\n      if (g.hit) p.owner.addTurf(G.paint.splat(_v3.copy(g.point).addScaledVector(g.normal, 0.1), w.impactRadius, p.team, { seed: Math.random() }));\n    }\n",
      'Blaster source collision-burst paint with timed-burst suppression');
    // #1049: sourced Blaster SplashPaintParam owns the vertical receiving-surface window.
    code = replaceOnce(code,
      '        const g = G.physics.raycast(p.pos, DOWN, 4, _hit2, true);',
      '        const dropProbe = p.type === \'blast\' && Number.isFinite(p.s3SplashDropMax) ? p.s3SplashDropMax : (p.s3Weapon?.flightPaint ? Math.max(20, p.s3Weapon.flightPaint.dropHeightMin) : 4);\n        const g = G.physics.raycast(p.pos, DOWN, dropProbe, _hit2, true);\n        if (g.hit) p.lastDropDist = g.dist;',
      'Blaster flight splash drop-height window');
    code = replaceOnce(code,
      '      if (d > kitBombRadius(SUB, b, s.radius)) continue;',
      '      if (d > Math.max(kitBombRadius(SUB, b, s.radius), kitBombKnockback(SUB, b, s.knockback)?.distance ?? 0)) continue;',
      'Splat Bomb independent knockback radius');
    code = replaceOnce(code,
      "      this.applyHit(b.owner, e, distanceDamage(kitBombDamageBands(SUB, b, s.damageBands), d, false), d > s.damageBands[0][0] ? 'splat-bomb-far' : 'bomb');",
      "      if (d <= kitBombRadius(SUB, b, s.radius)) {\n        this.applyHit(b.owner, e, distanceDamage(kitBombDamageBands(SUB, b, s.damageBands), d, false), d > s.damageBands[0][0] ? 'splat-bomb-far' : 'bomb');\n      }\n      const s3Knock = kitBombKnockback(SUB, b, s.knockback);\n      if (s3Knock && d <= s3Knock.distance) applySplatBombKnockback(b, e, c, _v, d, s3Knock);",
      'Splat Bomb damage and independent knockback');
    code = replaceOnce(code,
      '        const vn = b.vel.dot(hit.normal);\n        b.vel.addScaledVector(hit.normal, -vn * 1.35);\n        b.vel.multiplyScalar(hit.normal.y > 0.6 ? 0.45 : 0.6);',
      '        applySplatBombSurfaceResponse(b, hit.normal, undefined, dt);', 'Splat Bomb sourced ground resistance');
    code = adaptAgent3WeaponPhysics(rel, code, replaceOnce);
    // Apply after contact-recovery and Agent3 have both transformed the source.
    // Otherwise the native pre-LOS condition is gone and the build fails.
    // #1109 permits micro-speed only with actual stick admission.
    code = replaceOnce(code,
      '      if (agent3RollerBodyContact(a, e, hs) && rollerContactClear(a, e, w, G.physics, PLAYER)) {',
      '      if (rollerStickActive(a) && rollerContactCandidate(a, e, w, PLAYER) && agent3RollerBodyContact(a, e, hs, true) && rollerContactClear(a, e, w, G.physics, PLAYER)) {',
      'Roller micro-speed actor contact admission');
    // Both composed admission volumes own their geometry; these native
    // opponent deltas no longer feed the predicate. fx/fz still feed the boss.
    code = replaceOnce(code,
      '      const dx = e.pos.x - a.pos.x, dz = e.pos.z - a.pos.z, dy = e.pos.y - a.pos.y;\n      const fwd = dx * fx + dz * fz, lat = Math.abs(dx * fz - dz * fx);\n',
      '', 'Roller composed contact unused native geometry');
    code = replaceOnce(code,
      '    if (G.boss && hs > 1.0) {',
      '    if (G.boss && rollerStickActive(a)) {',
      'Roller micro-speed boss contact admission');
    // #498: only the gameplay Roller trail stamp consumes the sourced
    // 20/30F->50F width window. The separate #411 unit/near-far impact owner
    // computes its own age-scaled radius in roller-impact-paint.mjs.
    code = replaceOnce(code,
      'fidelityFlightPaintRadius(p), p.team, { seed: Math.random() }',
      'rollerTrailAgeWidth(p, fidelityFlightPaintRadius(p)), p.team, { seed: Math.random() }',
      'Roller native trail age width');
    code = "import { rollerTrailAgeWidth } from '../../patches/splatoon3/runtime/roller-impact-paint.mjs';\n" + code;
    // #574 air-burst force has its own radius; damage keeps the existing
    // terrain-scaled bands and direct targets keep their separate native path.
    code = replaceOnce(code,
      '      if (d > w.splashRadius * blasterPlayerRadiusRate(p, w)) continue;',
      '      const damageRadius = w.splashRadius * blasterPlayerRadiusRate(p, w);\n      if (d > Math.max(damageRadius, p.s3TerrainBurst || p.s3SpecialWeapon ? 0 : BLASTER_KNOCKBACK.distance)) continue;',
      'Blaster independent air-burst knockback radius');
    code = replaceOnce(code,
      "      this.applyHit(p.owner, e, p.s3SpecialWeapon ? distanceDamage(w.splashBands || w.damageBands, d, !kitTrizookaSteppedBands(p)) : blasterBurstDamage(p, w, d, distanceDamage), p.wid || 'blaster');",
      "      if (p.s3SpecialWeapon) kitTrizookaApplyHit(this, p, e, distanceDamage(w.splashBands || w.damageBands, d, !p.s3AllSpecial && !kitTrizookaSteppedBands(p)));\n      else applyBlasterBlastContact(this, p, e, c, _v, d <= damageRadius ? blasterBurstDamage(p, w, d, distanceDamage) : 0, G.netm);",
      'Blaster air-burst authoritative contact');
    code = adaptPaintOwnership(rel, code, replaceOnce);
    return `import { rollerStickActive, rollerContactCandidate } from '../../patches/splatoon3/runtime/roller.mjs';\nimport { kitBombExplosionPaint, kitBombKnockback } from '../../patches/splatoon3/runtime/kit-subs.mjs';\nimport { applyProjectileHit, chargerDamage, chargerInkCost, distanceDamage, splatlingChargeCap } from '../../patches/splatoon3/runtime/weapons.mjs';\nimport { bombReleasePosition, bombPreviewPosition, stormThrowPosition } from '../../patches/splatoon3/runtime/bomb-motion.mjs';\nimport { applySplatBombSurfaceResponse, applySplatBombKnockback, applyBlasterBlastContact, BLASTER_KNOCKBACK } from '../../patches/splatoon3/runtime/sub-special-fidelity.mjs';\nimport { blasterBlastExposed } from '../../patches/splatoon3/runtime/blast-occlusion.mjs';\n` + code;
  }
  if (rel === 'src/fx/swimWake.js') {
    code = replaceOnce(code, "        if (f !== 'swim' && f !== 'climb') continue;",
      "        if ((f !== 'swim' && f !== 'climb') || !swimTrailVisible(a)) continue;", 'sneaking surface trail');
    return `import { swimTrailVisible } from '../../patches/splatoon3/runtime/swim-stealth.mjs';\n` + code;
  }
  if (rel === 'src/fx/fxHooks.js') {
    code = replaceOnce(code, "      const slosh = p.type === 'slosh';",
      "      const slosh = p.type === 'slosh' || bucketSheetProjectile(p);", 'shared Bucket flight droplets');
    code = replaceOnce(code, '      if (slosh && p.head) {', '      if (slosh && bucketSheetHead(p)) {', 'shared Bucket head tracking');
    code = replaceOnce(code, "slosh ? (p.head ? 0.45 : 1.0)", "slosh ? (bucketSheetHead(p) ? 0.45 : 1.0)", 'shared Bucket droplet spacing');
    code = replaceOnce(code, 'p.owner.color, !!p.head); else', 'p.owner.color, bucketSheetHead(p)); else', 'shared Bucket head droplets');
    code = replaceOnce(code, "if (h.stamp === this.stamp && p.type === 'slosh' && p.head) return;",
      "if (h.stamp === this.stamp && (p.type === 'slosh' || bucketSheetProjectile(p)) && bucketSheetHead(p)) return;", 'shared Bucket head retirement');
    code = "import { bucketSheetProjectile, bucketSheetHead } from '../../patches/splatoon3/runtime/projectile-visuals.mjs';\n" + code;
    // Catalogue weapon.kind is 'catalog'; VFX selects the actual family.
    // This preserves the legacy Splatling and covers its five added peers.
    code = replaceOnce(code, "        const wk = a.weapon?.kind ?? 'charger';",
      "        const wk = a.weapon?.behaviorKind ?? a.weapon?.kind ?? 'charger';",
      'catalogue muzzle-charge VFX family');
    code = adaptChargerSightCache(rel, code, replaceOnce);
    // S3 shows a held full-charge keep as a team-colour light on the swimming
    // squid (and on the gun while the kept shot's pre-delay runs after
    // emergence). The keep had no presentation at all before.
    code = replaceOnce(code, "        } else s.full = false;\n",
      "        } else s.full = false;\n" +
      "        if (wk === 'charger' && wr.s3Stored && a.alive) {\n" +
      "          if (form === 'kid') a.character?.getMuzzle?.(_v);\n" +
      "          else _v.set(pos.x, pos.y + 0.3, pos.z);\n" +
      "          if (Number.isFinite(_v.x)) fx.chargeGlow?.(_v, col, form === 'kid' ? 1 : 0.8);\n" +
      "        }\n", 'charger keep glow');
    code = replaceOnce(code, "      if (form === 'swim' && hs > 4.5) {",
      "      if (form === 'swim' && hs > 4.5 && swimSplashVisible(a)) {", 'sneaking turn splash');
    // VFX droplets leave no ink speck on surfaces: a GPU-only mark that looks like
    // paint but is not turf has no Splatoon 3 counterpart. A no-op (not null) keeps
    // FX from substituting its fallback disc decal.
    code = replaceOnce(code,
      "      G.fx.onSpeck = (p, n, col, size) => {\n" +
      "        const P = this.G.paint, t = this._teamOf(col);\n" +
      "        if (!P || t < 0 || size < 0.014) return;\n" +
      "        P.speck(this._sp.copy(p).addScaledVector(n, 0.04), Math.min(0.11, size * 1.7), t);\n" +
      "      };",
      "      G.fx.onSpeck = () => {};   // no paint-like specks from VFX droplets",
      'VFX droplet specks leave no mark');
    return `import { swimSplashVisible } from '../../patches/splatoon3/runtime/swim-stealth.mjs';\n` + code;
  }
  if (rel === 'src/net/netmatch.js') {
    // Rolling also represents a held-down weapon across a jump. The existing
    // grounded flag keeps remote contact audio silent until touchdown.
    code = replaceOnce(code, "h = this._voiceLoop(a, near, 'roll', wr.rolling, 'roll');",
      "h = this._voiceLoop(a, near, 'roll', wr.rolling && a.grounded, 'roll');", 'airborne roller contact voice');
    // The existing firing bit carries the held intake level for Ink Vac.
    // Weapon firingT is deliberately masked while Vac owns the trigger.
    code = replaceOnce(code, '  if (wr.firingT > 0) f |= F.firing;',
      "  if (a.specialActive?.id === 'inkVac' ? !!a._s3InkVacSucking : wr.firingT > 0) f |= F.firing;", 'Ink Vac held intake wire level');
    // #904: replicate the owner-proven wall normal while showing the charge
    // pose, without enabling ordinary remote wall-climb movement.
    code = replaceOnce(code, '  if (a.climbing) f |= F.climb;',
      "  if (a.climbing || (a.superJumpState?.phase === 'charge' && a.superJumpState.wallSupport)) f |= F.climb;", 'wall-start jump visual flag');
    code = replaceOnce(code, '  const n = a.climbing ? a.wallN : null;',
      "  const n = a.superJumpState?.phase === 'charge' && a.superJumpState.wallSupport || (a.climbing ? a.wallN : null);", 'wall-start jump visual normal');

    code = replaceOnce(code,
      'const F = {',
      'const F = {\n  flickVertical: 16777216,',
      'network vertical Roller flag');
    code = replaceOnce(code,
      '  if (wr.flick >= 0) f |= F.flick;',
      '  if (wr.flick >= 0) f |= F.flick;\n  if (wr.s3RollerAttack?.vertical) f |= F.flickVertical;',
      'network vertical Roller owner state');
    code = replaceOnce(code,
      '    wr.flick = f & F.flick ? Math.max(0, wr.flick) : -1;\n    wr.slosh = f & F.slosh ? Math.max(0, wr.slosh) : -1;',
      `    wr.flick = f & F.flick ? Math.max(0, wr.flick) : -1;
    if (a.weapon.kind === 'roller' && (f & F.flickVertical)) {
      const w = a.weapon;
      if (!wr.s3RollerAttack?.networkRemote) wr.s3RollerAttack = {
        networkRemote: true, vertical: true, windup: w.verticalWindup,
        interval: w.verticalInterval ?? w.flickInterval, elapsed: 0, released: false, rolling: false,
      };
      const attack = wr.s3RollerAttack;
      attack.elapsed = Math.min(attack.interval, attack.elapsed + Math.max(0, dt));
      attack.released = !(f & F.flick); attack.rolling = wr.rolling;
      wr.s3FlickVertical = true;
      a.character.s3RollerFlick = attack;
    } else if (wr.s3RollerAttack?.networkRemote) {
      wr.s3RollerAttack = null; wr.s3FlickVertical = false;
      a.character.s3RollerFlick = null;
    }
    wr.slosh = f & F.slosh ? Math.max(0, wr.slosh) : -1;`,
      'network vertical Roller remote state');

    code = replaceOnce(code, '  invuln: 262144, enemy: 524288,',
      '  invuln: 262144, enemy: 524288, quietTrail: 1048576, quietSplash: 2097152, swimVisibility: 4194304,', 'swim visibility wire flags');
    code = replaceOnce(code, '  if (a.onEnemy) f |= F.enemy;',
      '  if (a.onEnemy) f |= F.enemy;\n  f |= F.swimVisibility;\n  if (!swimTrailVisible(a)) f |= F.quietTrail;\n  if (!swimSplashVisible(a)) f |= F.quietSplash;', 'owner swim visibility');
    code = replaceOnce(code, '    a.onEnemy = !!(f & F.enemy);',
      '    a.onEnemy = !!(f & F.enemy);\n    a.s3 ||= {};\n    a.s3.netSwimVisibility = f & F.swimVisibility ? { trail: !(f & F.quietTrail), splash: !(f & F.quietSplash) } : null;', 'proxy swim visibility');
    code = replaceOnce(code, "d: r2(dmg), w: wid", "d: dmg, w: wid, g: victim.s3PendingHitGroup || undefined", 'unrounded hit transport with optional group');
    code = replaceOnce(code, 'G.projectiles?.applyHit(atk, v, d.d, d.w);', 'G.projectiles?.applyHit(atk, v, d.d, d.w, d.g);', 'receive final damage group');
    code = replaceOnce(code, '    victim.alive = false; victim.hp = 0;', '    victim.alive = false; victim.hp = 0; victim.superJumpGround = null;', 'remote jump target death');
    code = replaceOnce(code, '    a.alive = true; a.hp = PLAYER.hp;', '    a.superJumpGround = null;\n    a.alive = true; a.hp = PLAYER.hp;', 'remote jump target respawn');
    // #838: the host clock sample feeds the guest input gate with latency-compensated remaining time.
    code = replaceOnce(code,
      "    if (state === 'playing' && m.state === 'playing' && Math.abs(m.time - time) > 0.2) m.time += (time - m.time) * 0.5;",
      "    if (state === 'playing' && m.state === 'playing' && Math.abs(m.time - time) > 0.2) m.time += (time - m.time) * 0.5;\n    if (state === 'playing' && m.state === 'playing') recordHostDeadline(m, time, this.s.tr?.rtt);",
      'host clock records a latency-compensated input deadline');
    return `import { recordHostDeadline } from '../../patches/splatoon3/runtime/turf-finish.mjs';\nimport { swimTrailVisible, swimSplashVisible } from '../../patches/splatoon3/runtime/swim-stealth.mjs';\n` + code;
  }
  if (rel === 'src/game/actor.js') {
    // One eligible turf point charges one base point before gear and locks.
    code = replaceOnce(code, '      this.special = Math.min(this.specialCost(), this.special + area);',
      '      this.special = Math.min(this.specialCost(), this.special + area * SPECIAL_PAINT_CHARGE_RATE);', 'special gauge paint charge rate');
    code = "import { SPECIAL_PAINT_CHARGE_RATE } from '../../patches/splatoon3/runtime/special-paint-rate.mjs';\n" + code;
    code = replaceOnce(code, 'this.fireBuffer = firePressed ? P.fireBuffer : Math.max(0, this.fireBuffer - dt);',
      'this.fireBuffer = firePressed ? rollerFireBuffer(this, P.fireBuffer, dt) : Math.max(0, this.fireBuffer - dt);', 'roller buffered squid-start press');
    code = replaceOnce(code, 'this.kidT >= P.emergeDelay',
      'this.kidT + 1e-10 >= rollerEmergeDelay(this, P.emergeDelay)', 'roller squid-start admission');

    code = replaceOnce(code, "    if (a.form === 'swim' && hs > 2 && G.fx) {",
      "    if (a.form === 'swim' && hs > 2 && G.fx && swimSplashVisible(this)) {", 'sneaking wake particles');
    code = replaceOnce(code, '    this.hp -= amount;', "    amount = finalWeaponDamage(this, amount, attacker, source);\n    if (amount <= 0) return false;\n    this.hp -= amount;\n    if (Math.abs(this.hp) < 1e-9) this.hp = 0;", 'final weapon HP quantization');
    code = replaceOnce(code, '    this.superJumpState = null;\n    this.yawVel', '    this.superJumpState = null; this.superJumpGround = null;\n    clearPendingLethal(this);\n    this.yawVel', 'reset super jump ground');
    code = replaceOnce(code, '    this.alive = false;\n    this.hp = 0;', '    this.alive = false;\n    clearPendingLethal(this);\n    this.superJumpState = null; this.superJumpGround = null;\n    this.hp = 0;', 'clear dead super jump');
    code = replaceOnce(code, '    if (this.invuln > 0) return false;', "    if (this.invuln > 0 || slamProtected(this) || this.superJumpState?.phase === 'flight') return false;", 'super jump flight damage admission');
    code = replaceOnce(code, '    if (!this.alive || amount <= 0) return false;',
      '    if (!this.alive || amount <= 0) return false;\n    if (hasPendingLethal(this)) return false;', 'pending lethal damage admission');
    code = replaceOnce(code, '    if (this.hp <= 0) { this.splat(attacker, source); return true; }',
      '    if (this.hp <= 0) { scheduleLethal(this, attacker, source, G.time); return true; }', 'one-frame lethal decision delay');
    const actorUpdateHead = code.includes('  update(dt) {\n    advanceStormLock(this, dt);\n    this.anim.time = G.time;')
      ? '  update(dt) {\n    advanceStormLock(this, dt);\n    this.anim.time = G.time;'
      : '  update(dt) {\n    this.anim.time = G.time;';
    code = replaceOnce(code, actorUpdateHead,
      actorUpdateHead.replace('    this.anim.time = G.time;', '    flushPendingLethal(this, G.time);\n    this.anim.time = G.time;'),
      'flush lethal on next fixed tick');
    code = replaceOnce(code, '  _finishFrame(dt) {', '  _finishFrame(dt) {\n    rememberSuperJumpGround(this);', 'record grounded jump destination');
    code = replaceOnce(code, '    this.grounded = grounded;\n    this.airTime', '    this.grounded = grounded;\n    rememberSuperJumpGround(this);\n    this.airTime', 'record resolved jump destination');
    code = replaceOnce(code, 'this.groundN.copy(gh.normal); }\n  }', 'this.groundN.copy(gh.normal); }\n    rememberSuperJumpGround(this);\n  }', 'record spawn jump destination');
    // Issue #1050: the Super Jump-owned branch must run the shared lethal-water
    // owner before and after each jump step so a request or a crossing inside
    // lethal open water commits the owner water splat exactly once instead of
    // being rescued by charge/flight. Dead actors never reach this branch
    // (update() returns earlier), and the owner's own alive guard keeps the
    // splat single-fire for local and remote owners alike.
    code = replaceOnce(code, "    if (this.superJumpState) { this._updateSuperJump(dt); this._finishFrame(dt); return; }", "    if (this.superJumpState) { clearFullCancelCandidate(this); this._checkFallDeath(); if (!this.alive) return; this._updateSuperJump(dt); if (this.alive) { this._checkFallDeath(); if (!this.alive) return; } updateSuperJumpMain(this, dt, firePressed); if (this.alive) this._finishFrame(dt); return; }", 'super jump main input and lethal-water hazard');
    // Issue #744: the Super Jump branch returns before the shared post-movement
    // resource phase. Charge stays damageable (#255 protects flight only), so a
    // tick that starts in charge runs the same phase once. Flight runs HP only.
    code = replaceOnce(code, '    if (this.superJumpState) { clearFullCancelCandidate(this); this._checkFallDeath(); if (!this.alive) return; this._updateSuperJump(dt); if (this.alive) { this._checkFallDeath(); if (!this.alive) return; } updateSuperJumpMain(',
      "    if (this.superJumpState) { clearFullCancelCandidate(this); this._checkFallDeath(); if (!this.alive) return; const superJumpCharge = this.superJumpState.phase === 'charge'; this._updateSuperJump(dt); if (this.alive) { this._checkFallDeath(); if (!this.alive) return; } if (this.alive) { if (superJumpCharge) updateResources(this, dt); else if (!this.remote) updateHealthRecovery(this, dt); } updateSuperJumpMain(",
      'super jump charge resource phase');
    const specialActiveHead = code.includes("    if (stormHolding) updateStormHold(this, dt, G);\n    if (this.specialActive && !isStormHolding(this)) { this._updateSpecial(dt); this._finishFrame(dt); return; }")
      ? "    if (stormHolding) updateStormHold(this, dt, G);\n    if (this.specialActive && !isStormHolding(this)) { this._updateSpecial(dt); this._finishFrame(dt); return; }"
      : "    if (this.specialActive) { this._updateSpecial(dt); this._finishFrame(dt); return; }";
    const specialActiveTarget = specialActiveHead.includes('stormHolding')
      ? "    if (stormHolding) updateStormHold(this, dt, G);\n    if (this.specialActive && !isStormHolding(this)) { clearFullCancelCandidate(this); const activeSpecial = this.specialActive.id, stormResources = activeSpecial === 'storm' || activeSpecial === 'killerWail', slamRecovery = activeSpecial === 'slam', trizookaHealth = activeSpecial === 'trizooka' && !this.remote; this._updateSpecial(dt); if (this.alive) { if (stormResources) updateResources(this, dt); else if (slamRecovery) updateHealthRecovery(this, dt, this.grounded && this.groundTeam === 2 && !this.submerged, this.submerged); else if (trizookaHealth) updateResources(this, dt); else if (!this.remote && activeSpecial !== 'crabTank' && activeSpecial !== 'inkVac') updateSpecialHealthRecovery(this, dt); } if (this.alive) this._finishFrame(dt); return; }"
      : "    if (this.specialActive) { clearFullCancelCandidate(this); const activeSpecial = this.specialActive.id, stormResources = activeSpecial === 'storm' || activeSpecial === 'killerWail', slamRecovery = activeSpecial === 'slam', trizookaHealth = activeSpecial === 'trizooka' && !this.remote; this._updateSpecial(dt); if (this.alive) { if (stormResources) updateResources(this, dt); else if (slamRecovery) updateHealthRecovery(this, dt, this.grounded && this.groundTeam === 2 && !this.submerged, this.submerged); else if (trizookaHealth) updateResources(this, dt); else if (!this.remote && activeSpecial !== 'crabTank' && activeSpecial !== 'inkVac') updateSpecialHealthRecovery(this, dt); } if (this.alive) this._finishFrame(dt); return; }";
    code = replaceOnce(code, specialActiveHead, specialActiveTarget, 'special active resources');
    // Issue #624 residual: activation also returns before ordinary resources.
    // Admit only a live Storm user; other specials retain their resource gates.
    code = replaceOnce(code, "    if (specialPressed && this.specialReady()) { this._startSpecial(); this._finishFrame(dt); return; }",
      "    if (specialPressed && this.specialReady()) { clearFullCancelCandidate(this); this._startSpecial(); if (this.alive) { if (this.specialActive?.id === 'storm') updateResources(this, dt); else if (this.specialActive?.id === 'slam') updateHealthRecovery(this, dt, this.grounded && this.groundTeam === 2 && !this.submerged, this.submerged); else if (this.specialActive?.id === 'trizooka' && !this.remote) updateResources(this, dt); } this._finishFrame(dt); return; }",
      'storm/slam/trizooka activation resources');
    code = replaceOnce(code, "    this.superJumpState = { phase: 'charge',", "    this._checkWaterHazard();\n    if (!this.alive) return false;\n    if (target?.pos?.isVector3 && (target === this || target.team !== this.team)) return false;\n    const destination = new THREE.Vector3();\n    if (!superJumpTarget(target, destination)) return false;\n    target = destination.clone();\n    rememberSuperJumpGround(this);\n    this.superJumpState = { wallSupport: this.climbing ? this.wallN.clone() : null, phase: 'charge', startForm: this.form,", 'lethal water admission, super jump wall support and destination admission');
    code = replaceOnce(code, 'target, from: new THREE.Vector3(), to: new THREE.Vector3(), marker: 0', 'target, from: new THREE.Vector3(), to: destination, marker: 0', 'super jump committed destination');
    code = replaceOnce(code, "      this.vel.set(0, 0, 0);\n      this.form = 'squid';\n      this._probeGround();", '      const supported = prepareSuperJump(this, dt);\n      if (!this.alive) return;', 'super jump preparation physics');
    const targetStart = code.indexOf('        const tgt = s.target;'), targetEnd = code.indexOf("        s.phase = 'flight';", targetStart);
    if (targetStart < 0 || targetEnd < targetStart) throw new Error('INKWAVE patch conflict: super jump destination');
    code = replaceOnce(code, code.slice(targetStart, targetEnd), '        // Destination was committed at admission; target motion/death cannot retarget it.\n        s.from.copy(this.pos);\n', 'super jump last grounded destination');
    code = replaceOnce(code, "this.form = k > 0.82 ? 'kid' : 'squid';", "this.form = k > SUPERJUMP_MAIN_PROGRESS ? 'kid' : 'squid';", 'super jump human main boundary');
    const fallStart = code.indexOf('    // ---- fall into the sea\n'), fallEnd = code.indexOf('    this._finishFrame(dt);', fallStart);
    if (fallStart < 0 || fallEnd < fallStart) throw new Error('INKWAVE patch conflict: super jump environmental death');
    const fallBody = code.slice(fallStart, fallEnd).replace('      return;', '      return true;');
    code = code.slice(0, fallStart) + '    if (this._checkFallDeath()) return;\n\n' + code.slice(fallEnd);
    code = replaceOnce(code, '  _nearCamera() {', '  _checkFallDeath() {\n    const P = PLAYER;\n' + fallBody + '    return false;\n  }\n\n  _nearCamera() {', 'shared environmental death');
    code = replaceOnce(code, "    if (this.specialActive) a.form = 'kid';",
      "    if (this.specialActive && !specialKeepsNativeForm(this.specialActive)) a.form = 'kid';", 'special native swim and climb presentation');
    code = "import { specialKeepsNativeForm, specialAllowsMainWeapon, specialAllowsSubWeapon } from '../../patches/splatoon3/runtime/special-presentation-owner.mjs';\n" + code;
    code = replaceOnce(code, '    this._updateClimb(dt, isSquid);',
      '    this._updateClimb(dt, isSquid, jumpPressed);\n    const actionHandled = beforeActions(this, dt, jumpPressed, { wasSquid, wasSubmerged, wasClimbing, firePressed, fireWins });', 'movement actions');
    code = replaceOnce(code, '  _updateClimb(dt, isSquid) {',
      '  _updateClimb(dt, isSquid, jumpPressed = false) {', 'wall roll input edge');
    code = replaceOnce(code, '    if (into < P.climbDetachDot) {',
      '    if (into < P.climbDetachDot && !wallRollRequested(this, jumpPressed, h.normal)) {', 'wall roll before ordinary detach');
    code = replaceOnce(code, '    if (this.jumpBuffer > 0 && (this.grounded || this.coyote > 0) && !this.climbing) {',
      '    if (!actionHandled && this.jumpBuffer > 0 && (this.grounded || this.coyote > 0) && !this.climbing && (isSquid || this.weapon.kind !== \'dualies\' || !this.weaponRunner.dodge && !(this.weaponRunner.lockT > 0))) {', 'jump action consumption');
    code = replaceOnce(code, '      let jv = this.submerged ? P.swimJumpVel : P.jumpVel;',
      '      let jv = takeFullCancelJumpVelocity(this) ?? (this.submerged ? P.swimJumpVel : P.jumpVel);', 'full-cancel jump launch velocity');
    code = replaceOnce(code, '      if (onEnemy) jv *= 0.72;', '      if (onEnemy) jv = this.s3?.modifiers?.enemyJumpVelocity ?? P.enemyInkJumpVel;', 'enemy ink jump');
    code = replaceOnce(code, '      this.vel.y = jv;', '      this.vel.y = normalJumpVelocity(this, jv);', 'charger full-charge jump');
    code = replaceOnce(code, '    if (!inked) {                                                        // ink ran out under us: let go',
      '    if (!inked && crossSurgeInkGap(this, h, into)) return;\n    if (!inked) {                                                        // ink ran out under us: let go', 'surge unpainted gap');
    code = replaceOnce(code, '      if (s.t > 0.75) {', '      if (supported && s.t + 1e-10 >= this.s3.jumpChargeTime + superJumpStartupTime(this)) {', 'super jump charge');
    code = replaceOnce(code, '        s.dur = 1.15 + Math.min(0.6, s.from.distanceTo(s.to) / 80);', '        s.dur = this.s3.jumpFlightTime + stealthJumpExtraTime(this, s.from, s.to);', 'super jump flight');
    code = replaceOnce(code, '        this.invuln = Math.max(this.invuln, s.dur + 0.2);',
      '        // Super Jump does not grant an extra landing shield.', 'super jump invulnerability');
    code = replaceOnce(code, '      const k = Math.min(1, s.t / s.dur);',
      '      const k = s.t + 1e-10 >= s.dur ? 1 : Math.min(1, s.t / s.dur);', 'super jump frame boundary');
    code = replaceOnce(code, "      if (k >= 1) {\n        this.superJumpState = null;",
      "      if (k >= 1) {\n        this.invuln = 0; // Spawn protection always ends before landing.\n        this.superJumpState = null;", 'super jump landing vulnerability');
    code = replaceOnce(code,
      '        if (!this.grounded) { this.grounded = true; this._resolve(false, this.pos.y, true); if (!this.grounded) this.vel.y = -6; }',
      '        if (!this.grounded) { this.grounded = true; this._resolve(false, this.pos.y, true); if (!this.grounded) this.vel.y = -6; }\n        startDropRoller(this, this.intent.move);',
      'Drop Roller samples the live stick after native Super Jump ground resolution');
    code = replaceOnce(code,
      '        this.addTurf(G.paint.splat(_v.copy(this.pos).setY(this.pos.y + 0.3), 1.4, this.team, { seed: Math.random() }));\n',
      '        // Splatoon 3: Ordinary Super Jump does not leave ink, grant turf points, or charge special at landing.\n',
      'super jump landing paint');
    const swimFormHead = code.includes('    const wantSquid = intent.squid && !intent.sub && !fireWins && !this.weaponRunner.busy() && !chargerSwimLocked(this);')
      ? '    const fireWins = (intent.fire || this.fireBuffer > 0) && this._firePressT >= this._squidPressT;\n' +
        '    const wantSquid = intent.squid && !intent.sub && !fireWins && !this.weaponRunner.busy() && !chargerSwimLocked(this);\n'
      : '    const fireWins = (intent.fire || this.fireBuffer > 0) && this._firePressT >= this._squidPressT;\n' +
        '    const wantSquid = intent.squid && !fireWins && !this.weaponRunner.busy();\n';
    const swimFormTarget = swimFormHead.includes('chargerSwimLocked')
      ? '    const wasSquid = this.form === \'squid\';\n' +
        '    const wasSubmerged = this.submerged;\n' +
        '    const wasClimbing = this.climbing;\n' +
        '    // Sample the last native ground hit before choosing the next movement/collision form.\n' +
        '    this._surface();\n' +
        '    const enemyGrounded = this.grounded && this.groundTeam === 2 && !this.climbing;\n' +
        '    const fireWins = (intent.fire || this.fireBuffer > 0) && this._firePressT >= this._squidPressT;\n' +
        '    const wantSquid = intent.squid && !intent.sub && !fireWins && !hasFullCancelGroundAttack(this) && !this.weaponRunner.busy() && !chargerSwimLocked(this) && !enemyGrounded;\n'
      : '    const wasSquid = this.form === \'squid\';\n' +
        '    const wasSubmerged = this.submerged;\n' +
        '    const wasClimbing = this.climbing;\n' +
        '    // Sample the last native ground hit before choosing the next movement/collision form.\n' +
        '    this._surface();\n' +
        '    const enemyGrounded = this.grounded && this.groundTeam === 2 && !this.climbing;\n' +
        '    const fireWins = (intent.fire || this.fireBuffer > 0) && this._firePressT >= this._squidPressT;\n' +
        '    const wantSquid = intent.squid && !fireWins && !hasFullCancelGroundAttack(this) && !this.weaponRunner.busy() && !enemyGrounded;\n';
    code = replaceOnce(code, swimFormHead, swimFormTarget, 'enemy ink swim-form eligibility');
    code = replaceOnce(code, '      if (wantSquid && this.groundTeam === 1) G.fx?.burst(', '      if (wantSquid && this.grounded && this.groundTeam === 1) G.fx?.burst(', 'no ground-entry spray for mid-air transform');
    code = replaceOnce(code,
      "    // ---- surface under feet (from last frame's ground probe; position hasn't moved since)\n    this._surface();\n",
      '', 'move surface sample before form selection');
    const start = code.indexOf('    // ---- ink / hp\n');
    const end = code.indexOf('    // ---- weapons (', start);
    if (start < 0 || end < start) throw new Error('INKWAVE patch conflict: actor resource connection');
    code = replaceOnce(code, code.slice(start, end), '    updateResources(this, dt);\n\n', 'post-movement resources');
    code = replaceOnce(code, '    this._spawnBarrier();',
      '    // S3 Spawners use stage geometry and spawn protection, not a universal radial body clamp.',
      'S3 universal spawn barrier removal');
    code = replaceOnce(code, "phase: 'rise', armor: true, startY: this.pos.y", "phase: 'rise', armor: false, startY: this.pos.y", 'Slam early action remains damageable');
    code = replaceOnce(code, '      this.invuln = 0.3;', '      // #573: protection ends with the action/landing owner.', 'Slam has no detached post-impact invulnerability');
    code = adaptTidalSlamGauge(rel, code, replaceOnce);
    code = adaptPaintOwnership(rel, code, replaceOnce);
    code = "import { startDropRoller } from '../../patches/splatoon3/runtime/gear.mjs';\n" + code;
    code = replaceOnce(code,
`  _slamImpact(sp) {
    const c = this.pos;
    let area = 0;
    area += G.paint.splat(_v.copy(c).setY(c.y + 0.3), sp.radius * 0.72, this.team, { seed: Math.random(), claimOwner: this, claimMode: 'no-special' });
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2 + Math.random() * 0.3;
      const r = sp.radius * (0.55 + Math.random() * 0.3);
      _v.set(c.x + Math.cos(a) * r, c.y + 0.6, c.z + Math.sin(a) * r);
      area += G.paint.splat(_v, 1.1 + Math.random() * 0.6, this.team, { seed: Math.random(), claimOwner: this, claimMode: 'no-special' });
    }
    this.addTurfNoSpecial(area);
    G.fx?.explosion(_v.copy(c).setY(c.y + 0.3), this.color, sp.radius);
    G.audio?.play('special_slam', { pos: c });
    emit('shake', { pos: c.clone(), amount: 1.0 });
    emit('special:slam', { actor: this, pos: c.clone(), radius: sp.radius });
    rumble(this, 0.9, 0.7, 320);
    for (const a of G.actors) {
      if (a.team === this.team || !a.alive) continue;
      const d = a.pos.distanceTo(c);
      // S3 11.3.0's damage radii (6.4 near / 9.6 far) are independent
      // of the legacy paint radius and its network admission ceiling.
      // Preserve the original fallback for non-S3 special profiles.
      const sourceDamage = Number.isFinite(sp.damageRadius) && Number.isFinite(sp.damageNearRadius)
        && sp.damageRadius > sp.damageNearRadius && sp.damageNearRadius >= 0;
      const damageFar = sourceDamage ? sp.damageRadius : sp.radius;
      const damageNear = sourceDamage ? sp.damageNearRadius : sp.killRadius;
      if (d > damageFar) continue;
      const dmg = sourceDamage
        ? (d <= damageNear ? sp.damageMax
          : sp.damageMax + (sp.damageMin - sp.damageMax) * (d - damageNear) / (damageFar - damageNear))
        : d < sp.killRadius ? sp.damageMax : sp.damageMin + (sp.damageMax - sp.damageMin) * 0.3 * (1 - (d - sp.killRadius) / (sp.radius - sp.killRadius));
      _v.copy(a.pos); _v.y += 0.8;
      if (G.physics.los(_v2.copy(c).setY(c.y + 0.8), _v)) G.projectiles.applyHit(this, a, dmg, 'slam');
    }
  }`,
`  _slamImpact(sp) {
    const c = this.pos;
    const sourceDamage = Number.isFinite(sp.damageRadius) && Number.isFinite(sp.damageNearRadius)
      && sp.damageRadius > sp.damageNearRadius && sp.damageNearRadius >= 0;
    const ap = this.s3?.abilityPoints?.specialPower || 0;
    const spuScale = sourceDamage ? gearCurve(ap, 1, 1.05, 1.1) : 1;
    const paintRadius = sourceDamage ? gearCurve(ap, 10, 11, 12) : sp.radius;
    let area = 0;
    if (sourceDamage) {
      _v2.set(c.x, c.y + 0.12, c.z);
      for (const stamp of tripleSlamFistStamps(paintRadius)) {
        const sx = Math.round((c.x + stamp.dx) * 100) / 100;
        const sz = Math.round((c.z + stamp.dz) * 100) / 100;
        _v.set(sx, Math.round((c.y + 0.12) * 100) / 100, sz);
        if (G.physics?.los && !G.physics.los(_v2, _v)) continue;
        const got = G.paint.splat(_v, FIST_STAMP_RADIUS, this.team, { seed: Math.round(Math.random() * 1000) / 1000, claimOwner: this, claimMode: 'no-special' });
        if (Number.isFinite(got) && got > 0) area += got;
      }
    } else {
      area += G.paint.splat(_v.copy(c).setY(c.y + 0.3), sp.radius * 0.72, this.team, { seed: Math.random(), claimOwner: this, claimMode: 'no-special' });
      for (let i = 0; i < 9; i++) {
        const a = (i / 9) * Math.PI * 2 + Math.random() * 0.3;
        const r = sp.radius * (0.55 + Math.random() * 0.3);
        _v.set(c.x + Math.cos(a) * r, c.y + 0.6, c.z + Math.sin(a) * r);
        area += G.paint.splat(_v, 1.1 + Math.random() * 0.6, this.team, { seed: Math.random(), claimOwner: this, claimMode: 'no-special' });
      }
    }
    this.addTurfNoSpecial(area);
    const fxRadius = sourceDamage ? sp.damageRadius * spuScale : sp.radius;
    G.fx?.explosion(_v.copy(c).setY(c.y + 0.3), this.color, fxRadius);
    G.audio?.play('special_slam', { pos: c });
    emit('shake', { pos: c.clone(), amount: 1.0 });
    emit('special:slam', { actor: this, pos: c.clone(), radius: fxRadius });
    rumble(this, 0.9, 0.7, 320);
    const damageFar = sourceDamage ? sp.damageRadius * spuScale : sp.radius;
    const damageNear = sourceDamage ? sp.damageNearRadius * spuScale : sp.killRadius;
    for (const a of G.actors) {
      if (a.team === this.team || !a.alive) continue;
      const d = a.pos.distanceTo(c);
      if (d > damageFar) continue;
      const dmg = sourceDamage
        ? (d <= damageNear ? sp.damageMax : sp.damageMin)
        : d < sp.killRadius ? sp.damageMax : sp.damageMin + (sp.damageMax - sp.damageMin) * 0.3 * (1 - (d - sp.killRadius) / (sp.radius - sp.killRadius));
      _v.copy(a.pos); _v.y += 0.8;
      if (G.physics.los(_v2.copy(c).setY(c.y + 0.8), _v)) G.projectiles.applyHit(this, a, dmg, 'slam');
    }
  }`, 'legacy slam stepped 220/60 bands, SPU scaling, and 10.0 WU hex-cluster paint');
    return `import { gearCurve } from '../../patches/splatoon3/runtime/gear.mjs';\nimport { tripleSlamFistStamps, FIST_STAMP_RADIUS } from '../../patches/splatoon3/runtime/triple-slam-fists.mjs';\nimport { slamProtected } from '../../patches/splatoon3/runtime/tidal-slam-gauge.mjs';\nimport { beginTidalSlamGauge, updateTidalSlamGauge, completeTidalSlamGauge, queueTidalSlamGaugeFinish, finishTidalSlamGauge, clearTidalSlamGaugeFinish } from '../../patches/splatoon3/runtime/tidal-slam-gauge.mjs';\nimport { rollerEmergeDelay, rollerFireBuffer } from '../../patches/splatoon3/runtime/roller.mjs';\nimport { finalWeaponDamage } from '../../patches/splatoon3/runtime/final-damage.mjs';\nimport { swimSplashVisible } from '../../patches/splatoon3/runtime/swim-stealth.mjs';\nimport { prepareSuperJump, rememberSuperJumpGround, superJumpTarget, superJumpStartupTime, stealthJumpExtraTime, updateSuperJumpMain, SUPERJUMP_MAIN_PROGRESS } from '../../patches/splatoon3/runtime/superjump.mjs';\nimport { beforeActions, wallRollRequested, crossSurgeInkGap, normalJumpVelocity, clearFullCancelCandidate, hasFullCancelGroundAttack, takeFullCancelJumpVelocity } from '../../patches/splatoon3/runtime/movement.mjs';\nimport { updateResources, updateHealthRecovery, updateSpecialHealthRecovery } from '../../patches/splatoon3/runtime/resources.mjs';\nimport { scheduleLethal, flushPendingLethal, clearPendingLethal, hasPendingLethal } from '../../patches/splatoon3/runtime/damage-timing.mjs';\n` + code;
  }
  if (rel === 'src/game/character-weapons.js') {
    code = replaceOnce(code, 'export function animateWeapon(w, st) {', `function sprELiquidPair(S,targetX,targetZ,dt) {
  const hz=2.2,zeta=.16,w=Math.PI*2*hz;
  const wd=w*Math.sqrt(1-zeta*zeta),e=Math.exp(-zeta*w*dt),c=Math.cos(wd*dt),sn=Math.sin(wd*dt);
  for(let i=6;i<=8;i+=2){
    const target=i===6?targetX:targetZ,x0=S[i]-target,v0=S[i+1],B=(v0+zeta*w*x0)/wd;
    const x=e*(x0*c+B*sn),v=e*((-zeta*w*x0+wd*B)*c+(-zeta*w*B-wd*x0)*sn);
    S[i]=x+target;S[i+1]=v;
  }
}
export function animateWeapon(w, st) {`, 'Slosher liquid paired spring coefficients');
    code = replaceOnce(code,
      '      sprE(ps, 6, _av2.x * a, 2.2, 0.16, dt); sprE(ps, 8, _av2.z * a, 2.2, 0.16, dt);',
      '      sprELiquidPair(ps,_av2.x*a,_av2.z*a,dt);', 'Slosher liquid paired state updates');
    code = replaceOnce(code, 'export function getWeaponDef(kind) {\n  if (!_cache.has(kind)) {',
      'const leftWeaponDefs = new Map();\nexport function getWeaponDef(kind, left = false) {\n  kind = weaponModelKey(kind);\n  const distinctLeft = left === true && weaponHasDistinctLeft(kind);\n  const cache = distinctLeft ? leftWeaponDefs : _cache;\n  if (!cache.has(kind)) {', 'per-weapon model cache key including distinct left visual');
    code = replaceOnce(code, 'const d = finishParts((BUILDERS[kind] || buildShooter)());',
      `const d = finishParts(buildWeaponModel(kind, referenceWeaponModel((BUILDERS[weaponModelFamily(kind)] || buildShooter)()), distinctLeft));
    if (d.modelId === 's3-slosher-bathtub') {
      d.body.userData.iwCompactFarVertices = true;
      d.ink.userData.iwCompactFarVertices = true;
    }`, 'base weapon reference silhouettes and per-weapon models');
    code = replaceOnce(code, '    _cache.set(kind, d);\n  }\n  return _cache.get(kind);', '    cache.set(kind, d);\n  }\n  return cache.get(kind);', 'cache the corresponding held weapon definition');
    code = replaceOnce(code, '  return cache.get(kind);\n}', `  const def = cache.get(kind);
  weaponDefUse.set(def, ++weaponDefUses);
  return def;
}
// All 162 models hold 70 MB, and as much again on the GPU. Keep every one that a
// character carries and the most recent others; one takes about 23 ms to rebuild.
// A model dropped while something still draws it only uploads again.
const IDLE_WEAPON_DEFS = 16, weaponDefUse = new WeakMap();
let weaponDefUses = 0;
function* weaponDefShapes(d) {
  for (const v of Object.values(d)) if (v?.isBufferGeometry) yield v;
  for (const p of Object.values(d.parts || {})) if (p?.geo) yield p.geo;
}
export function trimWeaponDefs(instances) {
  if (_cache.size + leftWeaponDefs.size <= IDLE_WEAPON_DEFS) return;
  const held = new Set();
  for (let w of instances()) for (; w; w = w.left) held.add(w.def);
  const idle = [];
  for (const cache of [leftWeaponDefs, _cache]) for (const [key, def] of cache) if (!held.has(def)) idle.push([cache, key, def]);
  idle.sort((a, b) => weaponDefUse.get(a[2]) - weaponDefUse.get(b[2])); // least recently used first
  const drop = idle.slice(0, Math.max(0, idle.length - IDLE_WEAPON_DEFS));
  if (!drop.length) return;
  for (const [cache, key] of drop) cache.delete(key);
  const kept = new Set();
  for (const cache of [leftWeaponDefs, _cache]) for (const def of cache.values()) for (const g of weaponDefShapes(def)) kept.add(g);
  for (const [, , def] of drop) for (const g of weaponDefShapes(def)) if (!kept.has(g)) g.dispose();
}`, 'bounded weapon model cache');
    code = replaceOnce(code, 'export function animateWeapon(w, st) {', 'export function animateWeapon(w, st) {\n  const pose = w.def.parts?.canopy ? { ...st, near: true } : st;\n  animateNativeWeapon(w, pose);\n  if (w.def.animate && pose.near !== false) w.def.animate(w, pose);\n}\nfunction animateNativeWeapon(w, st) {', 'per-weapon part animation after the native family channels');
    code = replaceOnce(code, '    if (ft >= 0.15 && ft - dt < 0.15) w.drumW += 34;', '    const release = st.flickReleaseTime ?? 0.15;\n    if (ft >= release && ft - dt < release) w.drumW += 34;', 'roller drum release impulse');
    code = replaceOnce(code, 'const BUILDERS = { shooter: buildShooter, roller: buildRoller,', 'const BUILDERS = { shooter: buildShooter, roller: () => rollerFoldModel(rollerModel(buildRoller())),', 'roller drum proportions and articulated middle hinge');
    code = replaceOnce(code, 'blaster: buildBlaster,', 'blaster: () => blasterMechanism(buildBlaster()),', 'blaster S3 lever/spring-front mechanism channels');
    return "import { referenceWeaponModel } from '../../patches/splatoon3/runtime/weapon-reference-models.mjs';\nimport { buildWeaponModel, weaponHasDistinctLeft, weaponModelKey, weaponModelFamily } from '../../patches/splatoon3/runtime/weapon-models/registry.mjs';\nimport { rollerModel } from '../../patches/splatoon3/runtime/roller-model.mjs';\nimport { rollerFoldModel } from '../../patches/splatoon3/runtime/roller-fold.mjs';\nimport { blasterMechanism } from '../../patches/splatoon3/runtime/blaster-mechanism-model.mjs';\n" + code;
  }
  if (rel === 'src/audio/music.js') {
    // Match-start Opening cue (issue #605): an original short sting for the pre-GO intro.
    // Distinct id/name/tempo from battle and battle_final (both 150 bpm): at 140 bpm the GO
    // hand-off to the battle track takes the engine's immediate cross-fade path instead of
    // delaying the battle downbeat to the next bar line.
    const OPENING = `  // Splatoon-style match-start Opening cue (issue #605): plays through the pre-GO intro.
  // Original INKWAVE composition; distinct from battle / battle_final (see the GO hand-off).
  opening: {
    name: 'Opening Sting', bpm: 140, swing: 0, key: 'A minor', pump: 0.3,
    inst: { bass: 'punk', chords: 'guitar', arp: 'pluck' },
    mix: { hats: 0.15, arp: 0.12 },
    sections: {
      A: {
        bars: 4, crash: true, chords: ['A5', 'A5', 'C5 D5', 'G5 A5'], riser: 1,
        drums: {
          k: 'X...X...X...X...',
          s: '....X.......X...',
          h: 'x.x.x.x.x.x.x.x.',
        },
        fills: { s: 'x.x.x.x.xxxxXXXX' },
        bass: 'R.R.R.R.R.R.R.R.',
        stabs: 'X-------X-------',
        arp: { rate: 2, pattern: 'up', oct: 1, lo: 64 },
      },
    },
    order: ['A'], loopFrom: 0,
  },

`;
    // Re-applying the adapter to already-patched music must fail closed instead of duplicating the cue.
    if (code.includes("  opening: {\n    name: 'Opening Sting',")) {
      throw new Error('INKWAVE patch conflict (match-start Opening cue): expected exactly one connection. Review upstream changes; site was not built.');
    }
    code = replaceOnce(code, "  results_win: {\n    name: 'Fresh Victory',", OPENING + "  results_win: {\n    name: 'Fresh Victory',", 'match-start Opening cue');
    code = replaceOnce(code,
      '    this.ctx = null; this.players = []; this.current = null; this.intensity = 1; this._want = undefined;',
      '    this.ctx = null; this.players = []; this.current = null; this.intensity = 1; this._want = undefined; this._timerPaused = false;',
      'music visibility state');
    code = replaceOnce(code, '  _startTimer() {\n    const tick = () => this._tick();',
      '  _startTimer() {\n    if (this.offline || this._timerPaused || this.worker || this.timer) return;\n    const tick = () => this._tick();',
      'music timer idempotence');
    code = replaceOnce(code,
      '    const active = this.players.some(p => !(p instanceof StreamedTrack));',
      '    const active = !this._timerPaused && this.players.some(p => !(p instanceof StreamedTrack));',
      'music procedural clock visibility');
    code = replaceOnce(code, '  _tick() {',
      '  _pauseTimer() {\n    if (this.offline) return;\n    this._timerPaused = true;\n    this._proceduralClock = false;\n    if (this.worker) this.worker.postMessage(0);\n    if (this.timer) { clearInterval(this.timer); this.timer = null; }\n  }\n\n  _resumeTimer() {\n    if (this.offline || !this.ctx) return;\n    const paused = this._timerPaused; this._timerPaused = false;\n    this._proceduralClock = false;\n    if (!this.worker && !this.timer) this._startTimer(); else this._syncTimer();\n    if (paused) this._tick();\n  }\n\n  _tick() {',
      'music visibility timer controls');
    code = replaceOnce(code, '    for (const p of this.players) p.dispose();',
      '    this._timerPaused = true;\n    for (const p of this.players) p.dispose();', 'music dispose visibility state');
    return code;
  }
  if (rel === 'src/audio/audio.js') {
    // Build the cached SFX loop noise (white/pink/brown, 2 s each; the first
    // build measured tens of ms on the first-shot frame) right after the
    // context exists, staggered off the input path.
    code = replaceOnce(code,
      "  kick, snare, crash, tom, brass, bell, pad, bass,\n} from './music.js';",
      "  kick, snare, crash, tom, brass, bell, pad, bass, noiseBuffer,\n} from './music.js';",
      'audio noise warm-up import');
    code = replaceOnce(code,
      "    this.ready = true;\n",
      "    this.ready = true;\n    if (!this.offline && typeof setTimeout === 'function') ['white', 'pink', 'brown'].forEach((kind, i) => setTimeout(() => { try { if (this.ctx === ctx) noiseBuffer(ctx, kind); } catch { /* audio unavailable */ } }, 200 + i * 150));\n",
      'audio noise warm-up');
    code = replaceOnce(code,
      "  resume() {\n    const c = this.ctx;\n    if (c && !this.offline && c.state !== 'running' && c.state !== 'closed' && c.resume) c.resume().catch(() => {});\n  }",
      "  resume() {\n    const c = this.ctx;\n    if (!c || this.offline || c.state === 'closed') return;\n    if (c.state === 'running') { this.music?._resumeTimer?.(); return; }\n    if (c.resume) c.resume().then(() => this.music?._resumeTimer?.()).catch(() => {});\n  }",
      'audio lifecycle resume');
    code = replaceOnce(code,
      "    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (!document.hidden) h(); });",
      "    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => {\n      if (document.hidden) {\n        this.music?._pauseTimer?.();\n        const c = this.ctx;\n        if (c && !this.offline && c.state !== 'closed' && c.suspend) c.suspend().catch(() => {});\n      } else h();\n    });",
      'audio visibility suspend');
    return code;
  }
  if (rel === 'src/main.js') {
    // Warm the ScreenFX post pass (and lens ink) on the boot frames rendered
    // behind the loading screen, so the first shot does not compile it.
    code = replaceOnce(code,
      "    this._warmup();\n",
      "    this._warmup();\n    warmScreenFX(this.screenfx);\n",
      'ScreenFX boot warm-up');
    // The menu's attract match never ran _warmCharacters (only real matches do,
    // behind their fade), so each attract kid built its LOD tiers (hair, far
    // decimation) and compiled its variants the first time the orbiting camera
    // saw it: 1-3 s main-thread spikes on the menu. Warm them where the attract
    // match starts — during boot loading, or under the attract restart fade.
    code = replaceOnce(code,
      "    m.setup(); m.start();\n    for (const a of m.actors) { a.respawnTimer = 0; }",
      "    m.setup(); m.start();\n    this._warmCharacters?.(m);\n    for (const a of m.actors) { a.respawnTimer = 0; }",
      'attract match character warm-up');
    code = "import { warmScreenFX } from '../patches/splatoon3/runtime/ui.mjs';\n" + code;
    // #614: Splatoon 3's normal battle HUD has no global text feed naming remote
    // attacker/victim pairs. Drop the two remote-splat feed broadcasts; the local
    // splat confirmation (kind 'kill'), own-death showSplatted, the top roster and
    // WIPEOUT! keep their existing paths. The ally-down audio cue stays because it
    // carries no identity.
    code = replaceOnce(code,
      "        G.audio?.play('ally_splatted', { volume: 0.5 });\n" +
      "        this.hud?.feed({ text: attacker ? t('{victim} was splatted by {attacker}', { victim: victim.name, attacker: attacker.name }) : t('{victim} was splatted', { victim: victim.name }), color: G.teamHex[victim.enemyTeam], kind: 'death' });\n" +
      "      } else if (attacker && attacker.team === local?.team) {\n" +
      "        this.hud?.feed({ text: t('{attacker} splatted {victim}', { attacker: attacker.name, victim: victim.name }), color: G.teamHex[attacker.team], kind: 'ally' });\n" +
      "      }",
      "        // #614: no global text feed naming remote attacker/victim pairs — the top\n" +
      "        // roster (alive/splatted) and WIPEOUT! already carry remote splat state;\n" +
      "        // keep only the non-identifying ally-down audio cue.\n" +
      "        G.audio?.play('ally_splatted', { volume: 0.5 });\n" +
      "      }\n" +
      "      // Remote ally-on-enemy splats (#614) likewise add no text entry: the local\n" +
      "      // confirmation above is the only feed that names a remote player.",
      'splat feed remote-identity gate (#614)');
    code = replaceOnce(code,
      '  _menuApi() {\n    const self = this;\n    const api = (this.api = {\n',
      '  _menuApi() {\n    const self = this;\n    const api = (this.api = {\n      connectControllerMotion: () => (self.input?.requestWebHID ? self.input.requestWebHID() : null),\n',
      'menu api connectControllerMotion');
    code = replaceOnce(code,
      '    this.input = G.input = new Input(this.R.renderer.domElement);',
      '    this.input = G.input = new Input(this.R.renderer.domElement);\n    this.input.attachWebHID?.();',
      'auto attach WebHID on boot');
    // Splatoon 3 turf comes only from the weapon/blast paint the source tables
    // define. Offline, upstream turned landing VFX droplets (explosion, splatted,
    // flick curtain, slosh, dodge, roller spray, slam) into random real turf, while
    // online play never did. Landing droplets paint nothing in either mode.
    code = replaceOnce(code,
      "    G.fx.onDropletLand = (point, normal, color, size) => {\n" +
      "      if (G.netm) return;   // online: turf only comes from replicated splats, never from local-only cosmetic droplets\n" +
      "      const team = this._teamOfColor(color);\n" +
      "      if (team < 0) return;\n" +
      "      G.paint.splat(this._tmpV.copy(point).addScaledVector(normal, 0.05), clamp(size * 2.4, 0.12, 0.45), team, { seed: Math.random() });\n" +
      "    };",
      "    G.fx.onDropletLand = () => {};   // no VFX-droplet turf, offline or online (S3 paint comes from weapon/blast sources only)",
      'VFX droplet landings never paint turf');
    const start = code.indexOf('    G.time += dt;\n', code.indexOf('  _frame(dt) {'));
    const end = code.indexOf('    // A full-frame lobby/showcase completely covers', start);
    if (start < 0 || end < start) throw new Error('INKWAVE patch conflict: fixed simulation connection');
    code = code.slice(0, start)
      + '    const m = this.match;\n'
      + '    const setUp = !!this.showcase?.fullFrame;\n'
      + '    runSimulation(this, dt);\n'
      // #53: RESULT keeps only the stage/GUI animation it actually needs; the
      // paint atlas and gameplay FX stop behind the results screen (offline and
      // online alike). The results stage, GUI, backdrop draw and renderer keep
      // their cadence so the reveal stays visible and rematch/resize resume.
      + "    const resultsQuiet = this.match?.state === 'results';\n"
      + code.slice(end);
    code = replaceOnce(code,
      '      if (!m || !m.paused) G.fx.update(dt, G.camera);\n      if (!m || !m.paused) this.fxHooks?.update?.(dt);',
      '      if (!m || (!m.paused && !resultsQuiet)) G.fx.update(dt, G.camera);\n      if (!m || (!m.paused && !resultsQuiet)) this.fxHooks?.update?.(dt);',
      '#53 gameplay FX behind results');
    code = replaceOnce(code, '      G.paint.flush(dt);', '      if (!resultsQuiet) G.paint.flush(dt);', '#53 paint atlas behind results');
    code = replaceOnce(code,
      '      if (this.swimWake && (!m || !m.paused)) this.swimWake.update(dt, this.levelMat.userData.uniforms, G.camera.position);',
      '      if (this.swimWake && (!m || (!m.paused && !resultsQuiet))) this.swimWake.update(dt, this.levelMat.userData.uniforms, G.camera.position);',
      '#53 swim wakes behind results');
    code = replaceOnce(code, '    dt = Math.min(dt, 1 / 24);\n', '', 'elapsed time');
    code = replaceOnce(code,
      `    // shadows: every frame (half-rate updates made moving shadows — your own, right under the crosshair — judder);
    // only the low preset halves it
    const sm = G.renderer.shadowMap;
    sm.autoUpdate = false;
    this._frameN = (this._frameN || 0) + 1;
    if (!worldHidden && (this.settings.quality !== 'low' || (this._frameN & 1))) sm.needsUpdate = true;`,
      `    // #1026: shadow cadence follows effective device quality. Touch-primary
    // gameplay caps the 2048px sun shadow at 30 Hz; desktop HIGH/ULTRA keeps
    // full cadence and LOW remains half-rate. ShadowCache stays enabled.
    const sm = G.renderer.shadowMap;
    sm.autoUpdate = false;
    this._frameN = (this._frameN || 0) + 1;
    const shadowQuality = effectiveQuality(this.settings, this.mobile);
    const halfRateShadow = !!this.mobile?.touch || shadowQuality.shadowSize <= 1024;
    if (!worldHidden && (!halfRateShadow || (this._frameN & 1))) sm.needsUpdate = true;`,
      'effective mobile shadow cadence');
    code = replaceOnce(code, '    this.input.endFrame();\n', '', 'input consumption');
    {
      const judgeStart = code.indexOf('  async _judge() {');
      const judgeEnd = code.indexOf('\n  _fade(', judgeStart);
      if (judgeStart < 0 || judgeEnd < judgeStart) throw new Error('INKWAVE patch conflict (Private Battle persistent progression): judge boundary');
      let judge = code.slice(judgeStart, judgeEnd);
      if (!judge.includes('const privateBattle = !!G.netm;')) {
        // score-hud runs before this inline composition and may own the exact
        // Turf XP expression. Preserve that expression without coupling this
        // ownership patch to its spelling.
        const gainedPattern = /^(\s*)const gained = ([^\n;]+);/gm;
        const gainedMatches = [...judge.matchAll(gainedPattern)];
        if (gainedMatches.length !== 1) throw new Error(`INKWAVE patch conflict (Private Battle persistent progression): expected one Turf gained line (${gainedMatches.length})`);
        judge = judge.replace(gainedPattern, (_line, indent, rhs) =>
          `${indent}const privateBattle = !!G.netm;\n${indent}const gained = privateBattle ? 0 : ${rhs};`);

        const mutStart = judge.indexOf('    p.xp += gained;');
        const saveLine = "    saveJSON('inkwave.profile', p);";
        const saveStart = judge.indexOf(saveLine, mutStart);
        if (mutStart < 0 || saveStart < mutStart) throw new Error('INKWAVE patch conflict (Private Battle persistent progression): profile mutation block');
        const mutEnd = saveStart + saveLine.length;
        const mutation = judge.slice(mutStart, mutEnd);
        const indented = mutation.split('\n').map(line => '  ' + line).join('\n');
        judge = judge.slice(0, mutStart) + '    if (!privateBattle) {\n' + indented + '\n    }' + judge.slice(mutEnd);
      }
      code = code.slice(0, judgeStart) + judge + code.slice(judgeEnd);
    }
    code = replaceOnce(code,
      '    const judgeP = this.hud?.judge({ colors: [G.teamHex[0], G.teamHex[1]], percents: [cov[0] * 100, cov[1] * 100], names: this.palette.names || TEAM_NAMES });',
      '    const judgeP = this.hud?.judge({ colors: [G.teamHex[0], G.teamHex[1]], percents: [cov[0] * 100, cov[1] * 100], names: this.palette.names || TEAM_NAMES, winner: m.result.winner });',
      'authoritative Turf winner Game to HUD');
    code = replaceOnce(code, 'const game = new Game();', 'installGame(Game);\nconst game = new Game();', 'game installation');
    // Issue #605: the turf intro starts the dedicated Opening cue instead of silence.
    // The boss intro keeps its own _playMusic(null); mode is guarded for a boss match
    // without a resolved entity. Practice Range / attract never reach _intro().
    code = replaceOnce(code,
      "    setTimeout(() => { if (this.match?.state === 'intro') this.hud?.setVisible(true); }, 3000);\n    this._playMusic(null);",
      "    setTimeout(() => { if (this.match?.state === 'intro') this.hud?.setVisible(true); }, 3000);\n    this._playMusic(this.match?.mode === 'boss' ? null : 'opening');   // #605 match-start Opening cue",
      'match-start Opening cue');

    code = replaceOnce(code,
      '    const frame = {\n      time: m.time,',
      `    const muzzleContact = w.kind === 'shooter' ? G.projectiles?.muzzleBlockFeedback?.(a, true) : null;
    let muzzleBlock = null;
    if (muzzleContact) {
      const projectedContact = this._muzzleBlockScreen || (this._muzzleBlockScreen = new THREE.Vector3());
      projectedContact.copy(muzzleContact.point).project(cam);
      if (projectedContact.z >= -1 && projectedContact.z <= 1
        && Math.abs(projectedContact.x) <= 1 && Math.abs(projectedContact.y) <= 1) {
        muzzleBlock = { x: projectedContact.x * W / 2, y: -projectedContact.y * H / 2 };
      }
    }
    const frame = {
      time: m.time,`,
      'projected Shooter muzzle contact');
    code = replaceOnce(code,
      "      crosshair: { spread, onTarget: m.controller?.onTarget ? 'enemy' : null, inRange: m.controller ? m.controller.inRange !== false : true },",
      "      crosshair: { spread, onTarget: m.controller?.onTarget ? 'enemy' : null, inRange: m.controller ? m.controller.inRange !== false : true, guide: projectShotGuide(m.controller?.enabled && m.controller?.a?.alive ? m.controller.shotGuide : null, cam, W, H), muzzleBlock, chargerCurrent: m.controller?.chargerReachVisible ? m.controller.chargerCurrentReach : null, chargerFull: m.controller?.chargerReachVisible ? m.controller.chargerFullReach : null },",
      'S3 ShotGuideFrame and muzzle-contact HUD projection');
    {
      const rawEnemyReveal = "          // enemies only show on the map when visible to your team (not submerged far away)\n          if (o.anim.form === 'swim') continue;";
      const scoreHudEnemyReveal = "          if (!mapActorVisible(o, a, PLAYER.hp, G.time)) continue;";
      const directEnemyReveal = "          // S3 Turf Map: opponents appear only once damaged (>=18) or explicitly marked.\n          if (!enemyRevealedOnMap(o, PLAYER.hp, a, G.time)) continue;";
      const combinedEnemyReveal = "          // S3 Turf Map: preserve timed/team reveal and explicit recon marking; damage >=18 satisfies both.\n          if (!mapActorVisible(o, a, PLAYER.hp, G.time) && !enemyRevealedOnMap(o, PLAYER.hp, a, G.time)) continue;";
      if (code.includes(scoreHudEnemyReveal)) {
        code = replaceOnce(code, scoreHudEnemyReveal, combinedEnemyReveal, 'enemy map reveal after score HUD');
      } else if (code.includes(rawEnemyReveal)) {
        code = replaceOnce(code, rawEnemyReveal, directEnemyReveal, 'enemy map reveal');
      } else {
        const accepted = [directEnemyReveal, combinedEnemyReveal].reduce((n, value) => n + (code.split(value).length - 1), 0);
        if (accepted !== 1) throw new Error('INKWAVE patch conflict (enemy map reveal): expected raw, score-HUD, or composed connection');
      }
    }
    code = replaceOnce(code,
      "        const by = attacker ? attacker.name : t(cause === 'water' ? 'the sea' : 'enemy ink');\n        this.hud?.showSplatted({ by, byColor:",
      "        const card = splatCardText(cause, attacker, t); // SPLATTED BY names the cause; the opponent is a separate line\n        this.hud?.showSplatted({ by: card.cause, who: card.who, byColor:",
      'death card splat cause');
    // #1131: an async Judd reveal belongs to the match/epoch that started it.
    // Quitting/room abort invalidates the epoch synchronously, before the fade,
    // so stale continuation cannot revive results or mutate persistent XP.
    code = replaceOnce(code,
      '  async _judge() {\n    const m = this.match;',
      '  async _judge() {\n    const m = this.match;\n    const judgeEpoch = this._s3JudgeEpoch = (this._s3JudgeEpoch || 0) + 1;',
      'Judd result epoch');
    code = replaceOnce(code,
      '    await (judgeP || new Promise((r) => setTimeout(r, 4000)));',
      '    await (judgeP || new Promise((r) => setTimeout(r, 4000)));\n    if (this._s3JudgeEpoch !== judgeEpoch || this.match !== m || m.state !== \'judge\') return;',
      'Judd stale continuation guard');
    code = replaceOnce(code,
      '  async quitToMenu() {\n    clearTimeout(this._netEndT);',
      '  async quitToMenu() {\n    this._s3JudgeEpoch = (this._s3JudgeEpoch || 0) + 1;\n    clearTimeout(this._netEndT);',
      'menu exit invalidates Judd result');
    return `import { runSimulation, installGame } from '../patches/splatoon3/runtime/clock.mjs';\nimport { projectShotGuide } from '../patches/splatoon3/runtime/weapons-fidelity.mjs';\nimport { enemyRevealedOnMap } from '../patches/splatoon3/runtime/map-reveal.mjs';\nimport { splatCardText } from '../patches/splatoon3/runtime/death-card.mjs';\n` + code;
  }

  if (rel === 'src/game/showcase.js') {
    // Results / loadout framing reads the live DOM boxes. On the touch layout
    // the results screen scrolls: offsets ignored that scroll, and measuring
    // stopped for good 9 s in, so the podium kept framing an old layout while
    // the scoreboard moved over it. Subtract each offset parent's scroll and
    // keep re-reading at a low rate (the camera eases toward new values).
    code = replaceOnce(code,
      '        for (let e = el; e; e = e.offsetParent) { x += e.offsetLeft; y += e.offsetTop; }',
      '        for (let e = el; e; e = e.offsetParent) { x += e.offsetLeft; y += e.offsetTop; const p = e.offsetParent; if (p) { x -= p.scrollLeft || 0; y -= p.scrollTop || 0; } }',
      'results framing follows a scrolled layout');
    code = replaceOnce(code,
      "      U.next = this.t < 0.4 ? this.t + 0.1 : this.t < 1.5 ? this.t + 0.35 : this.t < 9 ? this.t + 0.2 : 1e9;",
      "      U.next = this.t < 0.4 ? this.t + 0.1 : this.t < 1.5 ? this.t + 0.35 : this.t < 9 ? this.t + 0.2 : this.t + 0.5;",
      'results framing keeps measuring');
    // #1119: portrait readback staging targets are lazy resources, not
    // lifetime Showcase allocations. Leaving Locker releases them once async
    // readbacks settle; final dispose also tears down the resolve material/scene.
    code = replaceOnce(code,
      '    this._pq = []; this._pcache = new Map(); this._prt = null; this._prt8 = null; this._pbuf = null; this._pcam = null;',
      '    this._pq = []; this._pcache = new Map(); this._prt = null; this._prt8 = null; this._pbuf = null; this._pcam = null; this._portraitReleasePending = false;',
      'portrait target lifecycle state');
    code = replaceOnce(code,
      '  hide() {\n    if (!this.mode) return;',
      "  hide() {\n    if (!this.mode) return;\n    const leavingPortraitScreen = this.mode === 'locker';",
      'portrait screen exit capture');
    code = replaceOnce(code,
      '    this.mode = null;\n  }\n\n  dispose() {',
      "    this.mode = null;\n    if (leavingPortraitScreen) this._releasePortraitTargets(false);\n  }\n\n  dispose() {",
      'portrait target release on Locker exit');
    code = replaceOnce(code,
      '    this._lobRelease();\n    this._rt?.dispose(); this._rt = null;',
      '    this._lobRelease();\n    this._releasePortraitTargets(true);\n    this._rt?.dispose(); this._rt = null;',
      'portrait target final disposal');
    code = replaceOnce(code,
      '  _renderPortrait(req) {',
      `  _releasePortraitTargets(final = false) {
    if (!final && ((this._pflight || 0) > 0 || this._pq?.some?.((x) => x.cbs?.length))) { this._portraitReleasePending = true; return false; }
    this._portraitReleasePending = false;
    this._prt?.dispose(); this._prt8?.dispose();
    this._prt = this._prt8 = null;
    if (final) {
      this._pres?.dispose(); this._pres = null;
      this._presScene?.clear?.(); this._presScene = null;
      this._pcam = null; this._pbuf = null;
    }
    return true;
  }

  _renderPortrait(req) {`,
      'portrait target release helper');
    code = replaceOnce(code,
      "    read.then((cv) => { this._pflight--; finish(cv); }, (e) => { this._pflight--; console.error('[showcase] portrait read', e); finish(null); });",
      "    const settle = () => { this._pflight--; if (this._portraitReleasePending && this._pflight === 0) this._releasePortraitTargets(false); };\n    read.then((cv) => { settle(); finish(cv); }, (e) => { settle(); console.error('[showcase] portrait read', e); finish(null); });",
      'portrait readback-safe release');
    code = replaceOnce(code,
      '    const job = this._pq.shift();\n    if (!job) return;',
      '    const job = this._pq.shift();\n    if (!job) { if (this._portraitReleasePending && (this._pflight || 0) === 0) this._releasePortraitTargets(false); return; }',
      'portrait empty-queue release');
    return code;
  }

  if (rel === 'src/core/shadowcache.js') {
    // #658: a stage switch must release the previously collected static-caster
    // generation immediately. While Shadows are OFF no shadow-map render runs,
    // so the dirty flag alone never rebuilds `this.static` and the stale array
    // would keep the disposed previous stage (meshes, PropKit atlas) alive.
    code = replaceOnce(code,
      '  setStaticRoots(roots) {\n    this.roots = roots.filter(Boolean);\n    this.dynamic = new WeakSet();\n    this.dirty = true;\n  }',
      '  setStaticRoots(roots) {\n    this.roots = roots.filter(Boolean);\n    this.static.length = 0; // #658: release the previous collected caster generation at the root handoff\n    this.dynamic = new WeakSet();\n    this.dirty = true;\n  }',
      'stage-root static release');
  }


  if (rel === 'src/world/paint.js') {
    code = adaptPaintOwnership(rel, code, replaceOnce);
    // Paint footprint = the source paint radius/width (PaintParam.WidthHalf*,
    // SplashPaintParam.WidthHalf*, BlastParam.PaintRadius ...). Upstream adds
    // decorative satellite droplets (1.1-2.15 R) and spatter (1.3-2.5 R) plus
    // rays up to ~0.57 R past the wobbly edge, so one splat visibly reaches
    // 2-3x its source radius (and #264 counts those pieces as turf). Keep the
    // irregular edge: rays become short edge spikes (<= 0.2 R), satellites and
    // spatter are removed, and the quad reach shrinks to wobble + spikes. The
    // GPU shader and the CPU ownership contract (paint-ownership.mjs, the shapes
    // below) change together so the drawn ink and the turf grid stay the same.
    code = replaceOnce(code, 'const REACH = [2.45, 2.1, 2.7, 2.75, 2.3, 1.9, 1.25, 1.35];',
      'const REACH = [1.75, 1.75, 1.75, 1.75, 1.75, 1.75, 1.25, 1.35];', 'paint quad reach within the source radius');
    for (const [from, to] of [
      ['  if (k < 0.5) return vec4(5.0, 7.0, 8.0, 3.0);     // shot', '  if (k < 0.5) return vec4(5.0, 0.0, 0.0, 3.0);     // shot'],
      ['  if (k < 1.5) return vec4(3.0, 4.0, 5.0, 2.0);     // charger line', '  if (k < 1.5) return vec4(3.0, 0.0, 0.0, 2.0);     // charger line'],
      ['  if (k < 2.5) return vec4(7.0, 9.0, 10.0, 4.0);    // blast', '  if (k < 2.5) return vec4(7.0, 0.0, 0.0, 4.0);    // blast'],
      ['  if (k < 3.5) return vec4(10.0, 12.0, 14.0, 5.0);  // bomb / slam / splat-out', '  if (k < 3.5) return vec4(10.0, 0.0, 0.0, 5.0);  // bomb / slam / splat-out'],
      ['  if (k < 4.5) return vec4(3.0, 4.0, 4.0, 2.0);     // trail drip', '  if (k < 4.5) return vec4(3.0, 0.0, 0.0, 2.0);     // trail drip'],
      ['  if (k < 5.5) return vec4(2.0, 2.0, 0.0, 1.0);     // droplet paint', '  if (k < 5.5) return vec4(2.0, 0.0, 0.0, 1.0);     // droplet paint'],
      ['      float len = r * (0.07 + (big ? 0.5 : 0.4) * h2 * h2 * h2) * tsp;', '      float len = r * (0.04 + 0.16 * h2 * h2 * h2) * tsp;'],
    ]) code = replaceOnce(code, from, to, 'paint shape within the source radius');
    code = adaptSourcedPaintFootprint(rel, code, replaceOnce);
    return "import { installIssue570PaintPresentation } from '../../patches/splatoon3/runtime/render.mjs';\n" +
      "import { installIssue264PaintOwnership } from '../../patches/splatoon3/runtime/paint-ownership.mjs';\n" +
      code + '\ninstallIssue570PaintPresentation(PaintSystem);\n' +
      'installIssue264PaintOwnership(PaintSystem, { kind: K, reach: REACH, dripReach: DRIP_REACH, shapes: [[5, 0, 0, 3], [3, 0, 0, 2], [7, 0, 0, 4], [10, 0, 0, 5], [3, 0, 0, 2], [2, 0, 0, 1], [0, 0, 0, 0], [0, 0, 0, 0]] });\n';
  }
  code = adaptPaintOwnership(rel, code, replaceOnce);
  return code;
}

export function writeBuildIdentity(src, out, patchRoot = PATCH_ROOT, build = {}) {
  const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(d => d.isDirectory() ? walk(path.join(dir, d.name)) : [path.join(dir, d.name)]);
  const files = {};
  for (const root of [src, patchRoot]) for (const file of walk(root).sort()) {
    if (file.includes('/tests/') || file.endsWith('.md')) continue;
    files[(root === src ? 'upstream/' : 'patch/') + path.relative(root, file)] = sha256(fs.readFileSync(file));
  }
  const inputHash = sha256(JSON.stringify(files));
  const artifacts = {};
  for (const file of walk(out).sort()) {
    const rel = path.relative(out, file);
    if (rel !== 'inkwave-build.json') artifacts[rel] = sha256(fs.readFileSync(file));
  }
  const contentHash = sha256(JSON.stringify(artifacts));
  const identity = { schema: 1, patch: 'splatoon3', contentHash, inputHash, build, files, artifacts };
  fs.writeFileSync(path.join(out, 'inkwave-build.json'), JSON.stringify(identity, null, 2) + '\n');
  return identity;
}
