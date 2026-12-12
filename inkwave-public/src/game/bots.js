// Bot brain: picks turf to claim, paths there (swimming through its own ink), paints on the move, spots and
// fights enemies with human-ish reaction time and aim error, refills ink, throws bombs and uses specials.
// Motion: aim is a critically-damped spring with a turn-rate cap and a smoothly wandering error (plus an
// acquisition over/undershoot that settles), shots follow the bot's *actual* aim ray, the move command slews its
// heading (no twitch at waypoint switches / strafe flips), strafes ease, bots dodge-hop when hit, swim in to close
// distance and retreat through own ink to heal when they're losing a duel.
import * as THREE from 'three';
import { G, clamp, angleDiff } from '../core/ctx.js';
import { PLAYER, DIFFICULTY, SUB } from '../config.js';

const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();
const _stats = { own: 0, enemy: 0, empty: 0, n: 0 };
// Pure per-tick aim wobble shared by ordinary and boss bot logic.
const botAimWander = (x) => Math.sin(x) * 0.6 + Math.sin(x * 2.27 + 1.3) * 0.4;
// Per-graph memo of the exact nearest() answer at a known node position.
// Lazy verification handles duplicate/multilevel positions with no guesswork.
const _nodeGoalLookup = new WeakMap();

const botBehaviorKind = (weapon) => {
  // Catalogue firing family, not the shared `kind: 'catalog'` rendering key.
  // Keep legacy Brush/Roller and Brella/Shooter decisions unchanged.
  const family = weapon?.behaviorKind || (weapon?.kind === 'catalog' ? weapon?.modelKind : weapon?.kind);
  if (family === 'brush') return 'roller';
  if (family === 'brella') return 'shooter';
  return family; // Do not fold Stringer/Splatana into Charger: both release on Fire-up.
};

import { TARGET_CHARGER_7_IDS } from '../../patches/splatoon3/runtime/bot-charger-targets.mjs';

const botReadyPress = a => a.weaponRunner.cooldown <= 1e-6 && !a.weaponRunner.catalogState?.pending && !a._prevIntent?.fire;

export class BotBrain {
  constructor(actor, difficulty = 'normal') {
    this.a = actor;
    this.setDifficulty(difficulty);
    this.reset();
  }
  setDifficulty(d) { this.diff = DIFFICULTY[d] || DIFFICULTY.normal; }
  reset() {
    this.path = null; this.pi = 0; this.goal = -1; this.repath = 0; this.goalTimer = 0;
    this._chargerDropGroundY = NaN;
    this.target = null; this.seeTimer = 0; this.react = 0; this.lostTimer = 0;
    // Where the current target was when the latest perception tick saw it (see _trackedTarget).
    this.lastSeenPos = this.lastSeenPos ? this.lastSeenPos.set(0, 0, 0) : new THREE.Vector3(); this.hasLastSeen = false; this._lastSeenForm = 'kid';
    this.stuck = 0; this.lastPos = new THREE.Vector3(); this.jumpCd = 0; this.bestD = Infinity; this.noProg = 0;
    this.mode = 'paint';
    this.sweep = Math.random() * 10;
    this.aimYaw = this.a.yaw; this.aimPitch = 0;
    this.errYaw = 0; this.errPitch = 0; this.errT = 0;
    this.strafe = Math.random() < 0.5 ? 1 : -1; this.strafeT = 0;
    this.bombCd = 3 + Math.random() * 4;
    this.fireHold = 0;
    this.think = Math.random() * 0.2;
    this.refillUntil = 0;
    this.chargeRelease = 0.95 + Math.random() * 0.05;
    this.paintPause = 0;
    this._footPaintTime = 0; this._footPaintCooldown = 0; this._footPaint = false;
    this._chargeAimWait = 0;
    this.aimYawV = 0; this.aimPitchV = 0;
    this.acqT = 9; this.acqSignY = 0; this.acqSignP = 0;
    this.ph1 = Math.random() * 20; this.ph2 = Math.random() * 20; this.t = Math.random() * 10;
    this.strafeS = 0; this.strafeAmp = 1;
    this.mvYaw = this.a.yaw; this.mvMag = 0;
    this.dodgeCd = 1 + Math.random() * 2;
    this.retreatT = 0; this._firing = false;
  }

  update(dt) {
    const a = this.a;
    const it = a.intent;
    if (!a.alive) { it.move.set(0, 0, 0); it.fire = it.squid = it.sub = it.jump = it.special = false; this.path = null; this.target = null; this.hasLastSeen = false; this._wasDead = true; this.mvMag = 0; return; }
    if (this._wasDead && G.match && G.match.playing()) {
      // just respawned: face the way the body faces, then sometimes super jump to the teammate furthest up the field
      this._wasDead = false;
      this.aimYaw = a.yaw; this.aimPitch = 0; this.aimYawV = 0; this.aimPitchV = 0;
      if (Math.random() < 0.5) {
        const enemyPad = G.level.spawnPads[1 - a.team];
        let best = null, bd = Infinity;
        for (const o of G.actors) {
          if (o === a || o.team !== a.team || !o.alive || o.superJumpState) continue;
          const d = o.pos.distanceTo(enemyPad);
          if (d < bd && o.pos.distanceTo(a.pos) > 18) { bd = d; best = o; }
        }
        if (best && a.superJump(best)) { this.path = null; this.goalTimer = 0; }
      }
    }
    if (a.superJumpState) { it.move.set(0, 0, 0); it.fire = it.squid = it.sub = it.jump = it.special = false; this.mvMag = 0; return; }
    if (!G.match || !G.match.playing()) { it.move.set(0, 0, 0); it.fire = it.squid = it.sub = it.jump = it.special = false; this.mvMag = 0; return; }
    this.think -= dt; this.jumpCd -= dt; this.bombCd -= dt; this.strafeT -= dt; this.paintPause -= dt; this.dodgeCd -= dt;
    this.acqT += dt; this.t += dt;
    if (G.boss) { this._bossTick(dt); return; }   // Boss Battle: a different job (below)

    // ---------------- perception
    if (this.think <= 0) {
      this.think = 0.15 + Math.random() * 0.1;
      this._perceive();
    }
    const tgt = this.target;
    if (tgt && !tgt.alive && !this._targetHidden()) { this.target = null; }
    // seeTimer is a 1.2 s memory of a sighting, but only a value above 1 means the latest perception tick had a line
    // of sight. Remember where the enemy was then; once it breaks cover the Bot works from that spot, not from the
    // enemy's live position behind the wall (no see-through aim, strafing or pursuit).
    if (this.target && this.seeTimer > 1 + 1e-9) { this.lastSeenPos.copy(this.target.pos); this.hasLastSeen = true; this._lastSeenForm = this.target.form; }
    else if (!this.target) this.hasLastSeen = false;

    // ---------------- mode selection (retreat = break line of sight and heal in own ink when losing a duel)
    const inkFrac = a.ink / PLAYER.inkMax;
    const hpFrac = a.hp / PLAYER.hp;
    const w = a.weapon, family = botBehaviorKind(w);
    // Brush flicks and the divided charger need press/release edges.
    const brush = w.catalogRecord?.family === 'brush';
    const pencil = w.sourceMainActor === 'WeaponChargerPencil';
    const fastPaint = !pencil && (w.sourceMainActor === 'WeaponChargerKeeper' ||
      w.sourceMainActor === 'WeaponStringerShort' ||
      (family === 'charger' || family === 'stringer') && a.groundTeam !== 1);
    if (this.mode === 'retreat') {
      this.retreatT -= dt;
      if (hpFrac > 0.85 || this.retreatT <= 0 || (!this.target && hpFrac > 0.6)) { this.mode = 'paint'; this.path = null; this.goalTimer = 0; }
    } else if (this.target && this.seeTimer > 0 && ((hpFrac < 0.34 && family !== 'roller' && a.lastDamage < 0.8) || hpFrac < 0.2) && Math.random() < 0.6 * dt * 60 * this.diff.fireDiscipline) {
      this.mode = 'retreat'; this.retreatT = 2.2 + Math.random() * 1.4; this.repath = 0; this._pickRetreat();
    }
    if (this.mode !== 'refill' && this.mode !== 'retreat' && inkFrac < 0.12 && !(this.target && this.seeTimer > 0 && family !== 'roller' && inkFrac > 0.05)) {
      this.mode = 'refill'; this.refillUntil = 0.85 + Math.random() * 0.1;
    }
    if (this.mode === 'refill' && inkFrac >= this.refillUntil) this.mode = 'paint';
    if (this.mode !== 'refill' && this.mode !== 'retreat') this.mode = this.target ? 'fight' : 'paint';

    // ---------------- navigation goal
    this.goalTimer -= dt; this.repath -= dt;
    if (this.mode === 'fight' && this.target && this._targetHidden()) {
      // Lost behind cover: walk to the last seen spot and give up there if nobody is around.
      if (Math.hypot(this.lastSeenPos.x - a.pos.x, this.lastSeenPos.z - a.pos.z) < 2.2) {
        this.target = null; this.seeTimer = 0; this.lostTimer = 0; this.hasLastSeen = false;
        this.mode = 'paint'; this.path = null; this.goalTimer = 0;
      } else if (this.repath <= 0) this._pathTo(this.lastSeenPos, 0.6);
    } else if (this.mode === 'fight' && this.target) {
      if (this.repath <= 0) this._pathTo(this.target.pos, 0.6);
    } else if (this.mode === 'refill') {
      if (this.repath <= 0 || !this.path) this._pickRefill();
    } else if (this.mode === 'retreat') {
      if (this.repath <= 0 || !this.path) this._pickRetreat();
    } else if (this.goalTimer <= 0 || !this.path || this.pi >= this.path.length) {
      this._pickPaintGoal();
    }

    // ---------------- steering along the path
    const move = this._steer(dt);
    const wantMove = move.lengthSq() > 0.01;

    // ---------------- actions
    it.fire = false; it.sub = false; it.special = false; it.squid = false; it.jump = false;
    let wantYaw = wantMove ? Math.atan2(move.x, move.z) : a.yaw;
    let wantPitch = -0.1;
    const enemyVisible = this.target && this.seeTimer > 0;
    let fightDist = 0, idealYaw = 0, idealPitch = 0, aimDist = 6;

    // Keep pursuing the last sighting, but after two missed perception ticks
    // use the ordinary paint controls along the route. Preserve committed shots,
    // charger and splatling lane holds, bomb releases and the ranked objective controller.
    const runner = a.weaponRunner;
    const paintRoute = this.mode === 'fight' && wantMove && !G.match.ranked &&
      this._targetHidden() && this.lostTimer >= 0.4 && family !== 'charger' && family !== 'splatling' &&
      !runner.charging && !runner.streaming && !runner.rolling && !runner.aimingSub &&
      !runner.s3ReleaseHold && !runner.catalogState?.pending && !runner.catalogState?.canopyOpen &&
      !this._bombAim && !this._releaseBomb && !a.specialActive && !a.climbing;
    if (!paintRoute && (this.mode === 'fight' || this.mode === 'retreat') && this.target) {
      const t = this._trackedTarget();
      const dx = t.pos.x - a.pos.x, dz = t.pos.z - a.pos.z;
      const dist = Math.hypot(dx, dz);
      fightDist = dist;
      const range = this._range();
      // LACT and Wellstring have useful first-charge attacks: at closer
      // range release at their own first-charge threshold, otherwise charge long.
      const midStringer = family === 'stringer' &&
        (w.sourceMainActor === 'WeaponStringerShort' || w.sourceMainActor === 'WeaponStringerExplosion') &&
        dist < range * 0.7 && w.firstChargeTime > 0 && w.chargeTime > 0;
      const fightCharge = pencil ? 1 : family === 'splatana' ? 0.45 :
        midStringer ? clamp(w.firstChargeTime / w.chargeTime, 0.1, 1) : this.chargeRelease;
      // lead the target a little (projectile flight time)
      // lead the target by the projectile's time to arrive (lobs: the heave windup + a slower, longer arc)
      const lead = family === 'charger' ? 0 : family === 'slosher' ? (w.windup || 0.13) + dist / ((w.projSpeed || 15) * 0.88) : dist / (w.projSpeed || 30);
      _v.set(t.pos.x + t.vel.x * lead, t.pos.y + (t.smoothY || 0) + (t.form === 'squid' ? 0.3 : 0.85), t.pos.z + t.vel.z * lead);
      _v2.copy(_v); _v2.x -= a.pos.x; _v2.y -= a.pos.y + 1.1; _v2.z -= a.pos.z;
      idealYaw = Math.atan2(_v2.x, _v2.z);
      idealPitch = Math.atan2(_v2.y, Math.hypot(_v2.x, _v2.z));
      aimDist = _v2.length();
      // human aim error: a slow wander plus an acquisition error that settles over the reaction time
      const e = this.diff.aimError;
      const acq = Math.exp(-this.acqT / Math.max(0.12, this.diff.reaction * 0.9));

      wantYaw = idealYaw + e * (0.75 * botAimWander(this.t * 1.7 + this.ph1) + 2.4 * acq * this.acqSignY);
      wantPitch = idealPitch + e * 0.6 * (0.75 * botAimWander(this.t * 2.1 + this.ph2) + 1.6 * acq * this.acqSignP);
      if (this.mode === 'fight') {
        // The yaw spring lags a constant turn by about 2 / omega seconds.
        // Anticipate relative lateral motion, leaving the actual firing cone,
        // projectile lead and difficulty-specific turn cap unchanged.
        // Rapid fire already follows the target between shots. Use this
        // correction only on acquisition there, but keep it through charge
        // and release for the slower direct-fire families.
        const trackTurn = family === 'charger' || family === 'splatling' || family === 'blaster' ||
          ((family === 'shooter' || family === 'dualies') && this.react > 0);
        if (trackTurn && this.seeTimer > 1 + 1e-9 && dist > 1 && dist <= range * 1.1 &&
            !this._bombAim && !this._releaseBomb && !a.specialActive) {
          const angularRate = (dz * (t.vel.x - a.vel.x) - dx * (t.vel.z - a.vel.z)) / (dist * dist);
          wantYaw += clamp(angularRate * 1.7 / (this.diff.aimOmega ?? 13), -0.22, 0.22);
        }
        // movement in combat: keep preferred distance + eased strafing (+ swim in to close distance)
        const pref = family === 'charger' ? range * 0.8 : family === 'roller' ? 0.5 : range * 0.7;
        if (this.strafeT <= 0) { this.strafeT = 0.6 + Math.random() * 1.2; this.strafe = Math.random() < 0.5 ? -1 : 1; this.strafeAmp = 0.5 + Math.random() * 0.5; }
        this.strafeS += (this.strafe * this.strafeAmp - this.strafeS) * (1 - Math.exp(-5 * dt));
        const nx = dx / Math.max(dist, 0.01), nz = dz / Math.max(dist, 0.01);
        let mvx = 0, mvz = 0;
        // At the outer edge of a shooter's range, strafing alone leaves
        // both sides landing few hits. Close only if we cannot outrange
        // the visible opponent and can afford to sustain the engagement.
        const press = (family === 'shooter' || family === 'dualies') &&
          this.seeTimer > 1 + 1e-9 && hpFrac >= 0.5 && inkFrac > 0.25 &&
          (t.weapon?.rangeMax ?? t.weapon?.range) >= range * 0.9;
        const spacing = press ? range * 0.46 : pref;
        if (dist > spacing + 1.2 && wantMove) { mvx = move.x; mvz = move.z; }
        else if (dist < spacing - 1.5 && family !== 'roller') { mvx = -nx; mvz = -nz; }
        if (family !== 'charger' || !a.weaponRunner.charging) { mvx += -nz * this.strafeS * 0.9; mvz += nx * this.strafeS * 0.9; }
        if (family === 'roller' && dist < 7) { mvx = nx; mvz = nz; }
        const l = Math.hypot(mvx, mvz);
        if (l > 0.01) move.set(mvx / l, 0, mvz / l); else move.set(0, 0, 0);
        // fire only when the *actual* aim is on the body (shots follow the visible aim, not the target)
        const off = Math.hypot(angleDiff(this.aimYaw, idealYaw), this.aimPitch - idealPitch);
        const tol = Math.max(0.05, Math.atan2(0.55, dist)) * (this._firing ? 2.4 : 1.5);
        const aimed = off < tol;
        this._firing = false;
        if (enemyVisible && this.react <= 0 && aimed && inkFrac > 0.02) {
          this._chargeAimWait = 0;
          if (family === 'charger' || family === 'stringer' || family === 'splatana') {
            const releaseAt = fightCharge;
            it.fire = pencil && a.weaponRunner.catalogState?.rounds > 0
              ? botReadyPress(a) : !(a.weaponRunner.charging && a.weaponRunner.charge >= releaseAt);
            if (a.weaponRunner.charging) move.multiplyScalar(0.3);
          } else if (family === 'roller') {
            it.fire = brush ? dist < 5.5 && botReadyPress(a) : dist < 5.5 || (a.weaponRunner.rolling && dist < 8);
          } else if (family === 'splatling') {
            // spin up (a full charge at range, a quicker partial one up close), release, track while the stream runs
            const wr = a.weaponRunner, want = dist > range * 0.55 ? this.chargeRelease : 0.55 + 0.25 * this.chargeRelease;
            it.fire = !wr.streaming && dist < range * 1.1 && !(wr.charging && wr.charge >= want);
            if (wr.charging) move.multiplyScalar(0.45);
          } else if (family === 'slosher') {
            it.fire = dist < range * 1.05;   // the lob also reaches targets up on ledges / behind low cover
          } else {
            it.fire = dist < range * 1.08;
          }
          this._firing = it.fire;
          if (this.bombCd <= 0 && a.ink > SUB.bomb.inkCost + 8 && dist > 5 && dist < 14 && Math.random() < 0.02 * (1 + this.diff.fireDiscipline)) {
            it.sub = true; this.bombCd = 5 + Math.random() * 6;
            this._bombAim = true;
          }
        } else if ((family === 'charger' || family === 'splatling' || family === 'stringer' || family === 'splatana') && a.weaponRunner.charging && enemyVisible) {
          // Keep the charge while turning, with a bounded wait after it is ready.
          this._chargeAimWait += dt;
          it.fire = a.weaponRunner.charge < fightCharge || this._chargeAimWait < 1.2;
        } else if (['charger', 'splatling', 'stringer', 'splatana'].includes(family) && a.weaponRunner.charging && !enemyVisible) {
          this._chargeAimWait = 0;
          it.fire = a.weaponRunner.charge < (pencil ? 1 : this.chargeRelease);
        } else this._chargeAimWait = 0;
        // out of range with own ink underfoot: swim in (fast, hard to hit) instead of walking
        if (!it.fire && !a.weaponRunner.charging && dist > range * 1.15 && a.groundTeam === 1) it.squid = true;
        // dodge: a strafe-hop right after taking a hit
        if (family === 'dualies') {
          // dodge roll: while firing, roll sideways when hit or when the fight gets close (the runner locks the turret after)
          const wr = a.weaponRunner;
          if (it.fire && this.dodgeCd <= 0 && a.grounded && !wr.dodge && wr.rollsLeft > 0 && (a.lastDamage < 0.3 || dist < 5.5) && Math.random() < 0.08 * dt * 60) {
            const side = Math.random() < 0.5 ? -1 : 1;
            if (!this._nearWater(a, 3.2)) { move.set(-nz * side, 0, nx * side); it.jump = true; this.dodgeCd = 1.4 + Math.random() * 1.6; }
          }
        } else if (a.lastDamage < 0.25 && this.dodgeCd <= 0 && a.grounded && family !== 'charger' && Math.random() < 0.3 && !this._nearWater(a, 1.6)) { it.jump = true; this.dodgeCd = 2 + Math.random() * 2.5; }
        // special
        if (a.specialReady()) {
          if (w.special === 'slam' && dist < 4.5) it.special = true;
          if (w.special === 'storm' && dist < 16) it.special = true;
        }
      } else {
        // retreat: swim away through own ink, keep eyes on the threat
        it.squid = true;
      }
    } else if (this.mode === 'paint' || paintRoute) {
      // paint the ground ahead with a sweeping aim
      this.sweep += dt * (family === 'charger' ? 0.8 : 2.1);
      const sweepAmt = family === 'roller' ? 0 : 0.55;
      wantYaw += Math.sin(this.sweep) * sweepAmt;
      wantPitch = family === 'charger' ? -0.12 : family === 'blaster' ? -0.28 : family === 'slosher' ? -0.16 : family === 'splatling' ? -0.3 : -0.42;
      const aheadStats = G.paint.regionStats(a.pos.x + Math.sin(wantYaw) * 4, a.pos.y, a.pos.z + Math.cos(wantYaw) * 4, 3, a.team, _stats);
      const needPaint = aheadStats.n === 0 || aheadStats.own < 0.75;
      if (family === 'roller') {
        it.fire = inkFrac > 0.08 && (needPaint || Math.random() < 0.02) && wantMove;
      } else if (family === 'charger' || family === 'stringer' || family === 'splatana') {
        // Catalogue Stringers/Splatanas also emit on a Fire-off edge.
        const releaseAt = pencil ? 1 : family === 'splatana' ? 0.45 : family === 'stringer' ? 0.75 : 0.7;
        if (pencil && a.weaponRunner.catalogState?.rounds > 0) {
          it.fire = needPaint && botReadyPress(a);
        } else if (fastPaint) {
          it.fire = a.weaponRunner.charging ? false : needPaint && inkFrac > 0.18 && botReadyPress(a);
        } else if (a.weaponRunner.charging) {
          it.fire = a.weaponRunner.charge < releaseAt;
          if (!it.fire) this.paintPause = 0.3 + Math.random() * 0.35;
        } else it.fire = needPaint && inkFrac > (!!w.catalogRecord ? 0.12 : 0.3) && this.paintPause <= 0;
      } else if (family === 'splatling') {
        // spin up ~60 %, hose the lane while the stream runs, breathe, repeat
        const wr = a.weaponRunner;
        if (wr.streaming) it.fire = false;
        else if (wr.charging) { it.fire = wr.charge < 0.6; if (!it.fire) this.paintPause = 0.25 + Math.random() * 0.3; }
        else it.fire = needPaint && inkFrac > (!!w.catalogRecord ? 0.12 : 0.25) && this.paintPause <= 0;
      } else {
        it.fire = needPaint && inkFrac > 0.18;
      }
      // travel as a squid through own ink when not painting
      if (!it.fire && this._pathRemaining() > 5 && a.groundTeam === 1) it.squid = true;
      if (a.specialReady() && Math.random() < 0.01) {
        const r = G.paint.regionStats(a.pos.x, a.pos.y, a.pos.z, 5, a.team, _stats);
        if (r.own < 0.5) it.special = true;
      }
    } else if (this.mode === 'refill') {
      it.squid = a.groundTeam === 1 || this._pathRemaining() > 2;
      if (a.groundTeam !== 1 && this._pathRemaining() < 1.5 && inkFrac > 0.03) {
        // no ink here: paint a puddle to swim in
        it.squid = false; it.fire = true;
        wantPitch = -1.0;
      }
    }
    // Repaint a short escape route when it is safe; never hold this recovery forever.
    this._footPaintCooldown = Math.max(0, this._footPaintCooldown - dt);
    this._footPaint = false;
    const canClearFeet = a.grounded && a.groundTeam === 2 && this.mode !== 'retreat' && !enemyVisible && !a.specialActive &&
      !a.superJumpState && !a.s3?.squidSpawn && !a.climbing && inkFrac > 0.18;
    if (!canClearFeet) this._footPaintTime = 0;
    else if (this._footPaintCooldown <= 0) {
      this._footPaintTime += dt;
      if (this._footPaintTime > 1.5) { this._footPaintTime = 0; this._footPaintCooldown = 2; }
      else {
        this._footPaint = true;
        wantPitch = -0.42; wantYaw = wantMove ? Math.atan2(move.x, move.z) : a.yaw;
        it.squid = false; it.sub = false; it.special = false;
        const runner = a.weaponRunner, aimedDown = this.aimPitch < -0.25;
        if (!aimedDown) it.fire = !!runner.charging;
        else if (family === 'splatling') it.fire = !runner.streaming && !(runner.charging && runner.charge >= 0.45);
        else if (family === 'charger' || family === 'stringer' || family === 'splatana')
          it.fire = runner.charging ? false : botReadyPress(a);
        else if (family === 'roller') it.fire = wantMove ? true : botReadyPress(a);
        else it.fire = true;
      }
    }
    this._tail(dt, move, wantYaw, wantPitch, aimDist, wantMove);
  }

  // shared by turf and boss play: bomb release, the aim spring, the smoothed move command, edge guard, stuck recovery
  _tail(dt, move, wantYaw, wantPitch, aimDist, wantMove) {
    const a = this.a, it = a.intent, w = a.weapon; const family = botBehaviorKind(w);
    if (this._bombAim) { it.sub = true; this._bombAim = false; this._releaseBomb = true; }
    else if (this._releaseBomb) { it.sub = false; this._releaseBomb = false; }

    // ---------------- aim: critically-damped spring with a turn-rate cap (flicks accelerate and settle; no twitch)
    const fighting = this.mode === 'fight';
    const om = fighting ? (this.diff.aimOmega ?? 13) : 8;
    const maxRate = fighting ? (this.diff.aimTurn ?? 10) : 6;
    wantPitch = clamp(wantPitch, -1.1, 1.0);
    this.aimYawV += (om * om * angleDiff(this.aimYaw, wantYaw) - 2 * om * this.aimYawV) * dt;
    this.aimYawV = clamp(this.aimYawV, -maxRate, maxRate);
    this.aimYaw += this.aimYawV * dt;
    if (this.aimYaw > Math.PI) this.aimYaw -= Math.PI * 2; else if (this.aimYaw < -Math.PI) this.aimYaw += Math.PI * 2;
    this.aimPitchV += (om * om * (wantPitch - this.aimPitch) - 2 * om * this.aimPitchV) * dt;
    this.aimPitchV = clamp(this.aimPitchV, -maxRate * 0.7, maxRate * 0.7);
    this.aimPitch = clamp(this.aimPitch + this.aimPitchV * dt, -1.1, 1.0);
    a.aimYaw = this.aimYaw; a.aimPitch = this.aimPitch;
    // shots go where the bot is actually aiming (its eye ray at the target's distance), never straight to the target
    {
      const cp = Math.cos(this.aimPitch);
      const d = fighting && this.target ? aimDist : this.mode === 'refill' ? 1.6 : 6;
      a.aimPoint.set(a.pos.x + Math.sin(this.aimYaw) * cp * d, a.pos.y + 1.1 + Math.sin(this.aimPitch) * d, a.pos.z + Math.cos(this.aimYaw) * cp * d);
      if (!fighting) {
        const gy = a.pos.y;
        const dropY = this._chargerDropGroundY;
        const minY = (this.mode === 'paint' && !this._footPaint && TARGET_CHARGER_7_IDS.has(w?.id) && Number.isFinite(dropY) && dropY < gy - 0.5)
          ? Math.max(gy - 2.4, dropY)
          : gy;
        if (a.aimPoint.y < minY) a.aimPoint.y = minY;
        if (Number.isFinite(dropY)) this._chargerDropGroundY = NaN;
      }
    }

    // ---------------- smooth the move command: heading slews (no twitch at waypoint switches / strafe flips)
    const ml = Math.min(1, move.length());
    if (ml > 0.01) {
      const des = Math.atan2(move.x, move.z);
      const d = angleDiff(this.mvYaw, des);
      if (this.mvMag < 0.05) this.mvYaw = des;
      else if (Math.abs(d) > 2.1) { this.mvYaw = des; this.mvMag *= 0.35; }      // reversal: let the body plant and reverse
      else this.mvYaw += clamp(d, -11 * dt, 11 * dt);
    }
    this.mvMag += (ml - this.mvMag) * (1 - Math.exp(-14 * dt));
    it.move.set(Math.sin(this.mvYaw) * this.mvMag, 0, Math.cos(this.mvYaw) * this.mvMag);
    // edge guard: never steer off a deck into the sea. Probe the ground a stopping distance ahead; if it's water, slide
    // along the edge (whichever diagonal is safe) or stop.
    if (this.mvMag > 0.05 && a.grounded) this._edgeGuard(a, it.move);
    // stuck recovery, based on progress toward the current waypoint: hop → skip the waypoint → replan
    const trying = this.path && wantMove && !(family === 'charger' && a.weaponRunner.charging);
    if (!trying) this.noProg = 0;
    if (this.noProg > 0.7 && this.jumpCd <= 0 && a.grounded && !this._nearWater(a, 1.2)) { it.jump = true; this.jumpCd = 1.0; }
    if (this.noProg > 1.5 && this.path && this.pi < this.path.length - 1 && !this._skipped) { this.pi++; this._skipped = true; this.bestD = Infinity; }
    if (this.noProg > 2.4) { this.noProg = 0; this._skipped = false; this.path = null; this.goalTimer = 0; this.repath = 0; }
    if (this.noProg === 0) this._skipped = false;
    this.stuck = this.noProg;
    if (this._needJump && this.jumpCd <= 0 && a.grounded) { it.jump = true; this.jumpCd = 0.6; this._needJump = false; }
  }

  // Low on health mid-duel: head for own ink away from the threat (swim = heal + hard to spot), then come back.
  _pickRetreat() {
    const a = this.a, t = this._trackedTarget();
    let bestP = null, bs = -Infinity, threatBaseDistance;
    let threatDistanceReady = false;
    for (let i = 0; i < 16; i++) {
      const ang = Math.random() * Math.PI * 2, r = 3 + Math.random() * 8;
      _v.set(a.pos.x + Math.cos(ang) * r, a.pos.y, a.pos.z + Math.sin(ang) * r);
      const st = G.paint.regionStats(_v.x, _v.y, _v.z, 1.4, a.team, _stats);
      if (!st.n) continue;
      if (t && !threatDistanceReady) { threatBaseDistance = Math.hypot(a.pos.x - t.pos.x, a.pos.z - t.pos.z); threatDistanceReady = true; }
      const away = t ? Math.hypot(_v.x - t.pos.x, _v.z - t.pos.z) - threatBaseDistance : 0;
      const base = st.own * 6 + away * 0.8 - r * 0.15;
      if (base + (t ? 4 : 0) <= bs) continue;
      const score = base + (t && !G.physics.los(_v2.set(_v.x, _v.y + 1, _v.z), _v3.set(t.pos.x, t.pos.y + 1, t.pos.z)) ? 4 : 0);
      if (score > bs) { bs = score; bestP = (this._bestGoalPosition || (this._bestGoalPosition = new THREE.Vector3())).copy(_v); }
    }
    if (bestP) this._pathTo(bestP, 0.5); else this.path = null;
    this.repath = 1.0;
  }

  _range() {
    const w = this.a.weapon, family = botBehaviorKind(w);
    if (family === 'charger') return w.rangeMax * 0.9;
    if (family === 'roller') return 6;
    return w.range;
  }

  // The target is out of sight (not seen by the latest perception tick) and a sighting position is on record.
  // INVARIANT (m3-r7 F4): in soldier mode a non-null target ALWAYS has a sighting on
  // record. _perceive() is the only soldier-mode place that assigns a target, and
  // update() copies target.pos into
  // lastSeenPos (hasLastSeen = true) on the same tick whenever seeTimer > 1, which is
  // guaranteed right after acquisition (seeTimer = 1.2). Any new code that assigns
  // this.target must uphold this, or _trackedTarget() silently returns the live actor
  // for an unseen enemy and every "legal" ghost read becomes a live-state leak.
  // Exception: _bossTick (Boss Battle mode) assigns this.target = T (boss
  // crab/shape) and aims via T directly inside that method, never through the
  // _trackedTarget() ghost; the invariant above covers the soldier path only.
  // Production BotBrain ALWAYS provides _trackedTarget() and a numeric seeTimer, so the
  // `typeof brain._trackedTarget === 'function'` / `seeTimer === undefined` fallbacks in
  // weapon adapters (roller/slosher/weak-combat/stringer/ranked) exist only for
  // unit-test mock brains and are unreachable in production (m3-r8 H-4).
  _targetHidden() { return !!this.target && this.hasLastSeen && this.seeTimer <= 1 + 1e-9; }
  // The target as the Bot knows it: the live actor while it is in sight, else a stand-in at the last seen spot.
  _trackedTarget() {
    const t = this.target;
    if (!t || !this._targetHidden()) return t;
    const g = this._lastSeenGhost || (this._lastSeenGhost = { pos: new THREE.Vector3(), vel: new THREE.Vector3(), smoothY: 0, form: 'human', grounded: true });
    g.pos.copy(this.lastSeenPos); g.vel.set(0, 0, 0); g.form = this._lastSeenForm === 'squid' ? 'human' : (this._lastSeenForm || 'kid');
    return g;
  }

  _perceive() {
    const a = this.a;
    const eye = _v.copy(a.pos); eye.y += 1.3;
    let best = null, bd = Infinity;
    const baseAw = this.diff.awareness;
    let aw = baseAw;
    const _wid = a.weapon?.id;
    if (_wid && baseAw > 0 && baseAw < Infinity) {
      let _wAw = 0;
      if (_wid === 's3-charger-longscope') _wAw = 32.5;
      else if (_wid === 's3-charger-long') _wAw = 30.4;
      else if (_wid === 's3-charger-normalscope') _wAw = 30.5;
      else if (_wid === 's3-charger-pencil') _wAw = 29.5;
      else if (_wid === 'charger' || _wid === 's3-spinner-hyper') _wAw = 28.5;
      else if (_wid === 's3-charger-light') _wAw = 23.5;
      if (_wAw > 0) {
        const _scaled = _wAw * (baseAw / 21);
        const _capped = _scaled > 38 ? 38 : _scaled;
        if (_capped > aw) aw = _capped;
      }
    }
    for (const e of G.actors) {
      if (e.team === a.team || !e.alive) continue;
      const d = e.pos.distanceTo(a.pos);
      if (d > aw) continue;
      const swimming = e.anim.form === 'swim';
      const hs = Math.hypot(e.vel.x, e.vel.z);
      if (swimming && d > 3 && !(hs > 7 && d < 9)) continue;
      // A worse candidate cannot replace the best even if visible. Avoid its expensive raycast.
      // Preserve the -4 existing-target bias and the original strict tie break.
      const score = d - (e === this.target ? 4 : 0);
      if (score >= bd) continue;
      _v2.copy(e.pos); _v2.y += e.form === 'squid' ? 0.3 : 1.0;
      if (!G.physics.los(eye, _v2)) continue;
      if (score < bd) { bd = score; best = e; }
    }
    if (best) {
      if (best !== this.target) {
        this.target = best; this.react = this.diff.reaction * (0.7 + Math.random() * 0.6); this.repath = 0;
        // first look lands a little off (over- or under-shoot) and settles — like a human flick
        this.acqT = 0; this.acqSignY = (Math.random() < 0.5 ? -1 : 1) * (0.5 + Math.random() * 0.5); this.acqSignP = (Math.random() - 0.5) * 1.2;
      }
      this.seeTimer = 1.2;
      this.lostTimer = 0;
    } else {
      this.seeTimer -= 0.2;
      if (this.target) {
        this.lostTimer += 0.2;
        const lastSeenFar = this.hasLastSeen && this.lastSeenPos.distanceTo(a.pos) > aw + 6;
        if (this.lostTimer > 2.5 || lastSeenFar) this.target = null;
      }
    }
    this.react -= 0.2;
  }

  _pathTo(pos, maxUp = 0.8, nodeId = -1) {
    const nav = G.nav;
    const s = nav.nearest(this.a.pos, 1.2);
    let g;
    if (nodeId >= 0 && nav.nodes[nodeId]) {
      let cache = _nodeGoalLookup.get(nav);
      if (!cache) { cache = new Map(); _nodeGoalLookup.set(nav, cache); }
      const key = `${nodeId}:${maxUp}`, node = nav.nodes[nodeId], entry = cache.get(key);
      if (entry && entry.node === node && entry.valid === nav.valid && entry.cells === nav.cells) g = entry.goal;
      else {
        // First resolution uses the original nearest() algorithm, including
        // the original tie-break on overlapping native floor nodes.
        g = nav.nearest(pos, maxUp);
        cache.set(key, { goal: g, node, valid: nav.valid, cells: nav.cells });
      }
    } else g = nav.nearest(pos, maxUp);
    this.repath = 0.8 + Math.random() * 0.4;
    if (s < 0 || g < 0) { this.path = null; return false; }
    const p = nav.path(s, g, this.a.team);
    if (!p) { this.path = null; return false; }
    this.path = p; this.pi = Math.min(1, p.length - 1); this.goal = g; this.bestD = Infinity; this.noProg = 0;
    return true;
  }

  _pickPaintGoal() {
    const a = this.a, nav = G.nav;
    let best = -1, bs = -Infinity;
    const enemyPad = G.level.spawnPads[1 - a.team];
    const ownPad = G.level.spawnPads[a.team];
    const total = ownPad.distanceTo(enemyPad);
    const mates = G.actors.filter((o) => o !== a && o.team === a.team && o.bot);
    for (let i = 0; i < 16; i++) {
      const id = nav.validIds[(Math.random() * nav.validIds.length) | 0];
      const n = nav.nodes[id];
      if (n.zone >= 0) continue;
      const d = Math.hypot(n.x - a.pos.x, n.z - a.pos.z);
      if (d > 34) continue;
      const st = G.paint.regionStats(n.x, n.y, n.z, 3.5, a.team, _stats);
      if (!st.n) continue;
      const progress = 1 - Math.hypot(n.x - enemyPad.x, n.z - enemyPad.z) / total; // 0 at own base → 1 at enemy base
      let score = (st.empty + st.enemy * 1.25) * 12 - d * 0.18 + clamp(progress, 0, 0.8) * 4 + Math.random() * 2.5;
      for (const m of mates) if (m.bot.goal >= 0) { const g = nav.nodes[m.bot.goal]; if (Math.hypot(g.x - n.x, g.z - n.z) < 7) score -= 4; }
      if (score > bs) { bs = score; best = id; }
    }
    this.goalTimer = 4 + Math.random() * 3;
    if (best < 0) return;
    const n = nav.nodes[best];
    this._pathTo(n, 0.3, best);
  }

  _pickRefill() {
    const a = this.a;
    // search nearby for own ink
    let bestP = null, bd = Infinity;
    for (let i = 0; i < 14; i++) {
      const ang = Math.random() * Math.PI * 2, r = 1 + Math.random() * 7;
      _v.set(a.pos.x + Math.cos(ang) * r, a.pos.y, a.pos.z + Math.sin(ang) * r);
      const st = G.paint.regionStats(_v.x, _v.y, _v.z, 1.2, a.team, _stats);
      if (st.n && st.own > 0.6 && r < bd) { bd = r; bestP = (this._bestGoalPosition || (this._bestGoalPosition = new THREE.Vector3())).copy(_v); }
    }
    if (bestP) this._pathTo(bestP, 0.4);
    else { this.path = null; }
    this.repath = 1.2;
  }

  _pathRemaining() {
    if (!this.path) return 0;
    const n = G.nav.nodes[this.path[this.path.length - 1]];
    return Math.hypot(n.x - this.a.pos.x, n.z - this.a.pos.z);
  }

  // body-width line of sight at knee height (centre + both shoulders) so bots never cut corners they can't fit past
  _wet(x, z, y) { const gy = G.level.groundHeight(x, z, y + 0.6); return gy === -Infinity || gy < PLAYER.fallDeathY; }
  // ground all the way along a straight walk (samples every 0.45 m)
  _dryLine(x0, y0, z0, x1, z1) {
    const d = Math.hypot(x1 - x0, z1 - z0), n = Math.ceil(d / 0.45);
    for (let i = 1; i <= n; i++) { const t = i / n; if (this._wet(x0 + (x1 - x0) * t, z0 + (z1 - z0) * t, y0)) return false; }
    return true;
  }
  _nearWater(a, r) {
    for (let k = 0; k < 8; k++) { const t = (k / 8) * Math.PI * 2; if (this._wet(a.pos.x + Math.cos(t) * r, a.pos.z + Math.sin(t) * r, a.pos.y)) return true; }
    return false;
  }
  _edgeGuard(a, mv) {
    const m = Math.hypot(mv.x, mv.z); if (m < 1e-4) return;
    const dx = mv.x / m, dz = mv.z / m;
    const look = 0.6 + Math.hypot(a.vel.x, a.vel.z) * 0.17;
    const px = a.pos.x, py = a.pos.y, pz = a.pos.z;
    const bad = (ux, uz) => this._wet(px + ux * 0.45, pz + uz * 0.45, py) || this._wet(px + ux * look, pz + uz * look, py);
    if (!bad(dx, dz)) return;
    for (const ang of [0.8, -0.8, 1.45, -1.45]) {
      const c = Math.cos(ang), s = Math.sin(ang), nx = dx * c + dz * s, nz = -dx * s + dz * c;
      if (!bad(nx, nz)) { mv.set(nx * m, 0, nz * m); return; }
    }
    mv.set(0, 0, 0);
  }

  _fatLos(ax, ay, az, bx, by, bz) {
    let dx = bx - ax, dz = bz - az;
    const l = Math.hypot(dx, dz) || 1;
    const px = (-dz / l) * 0.34, pz = (dx / l) * 0.34;
    for (const o of [0, 1, -1]) {
      _v.set(ax + px * o, ay + 0.45, az + pz * o); _v2.set(bx + px * o, by + 0.45, bz + pz * o);
      if (!G.physics.los(_v, _v2)) return false;
    }
    return true;
  }

  _steer(dt) {
    const a = this.a, nav = G.nav, out = this._mv || (this._mv = new THREE.Vector3());
    out.set(0, 0, 0);
    if (!this.path || this.pi >= this.path.length) return out;
    // advance waypoints we've reached (generous vertically when dropping down)
    while (this.pi < this.path.length) {
      const n = nav.nodes[this.path[this.pi]];
      const dx = n.x - a.pos.x, dz = n.z - a.pos.z, dy = n.y - a.pos.y;
      if (dx * dx + dz * dz < 0.6 * 0.6 && dy < 0.9 && dy > -1.8) { this.pi++; this.bestD = Infinity; this.noProg = 0; }
      else break;
    }
    if (this.pi >= this.path.length) return out;
    const cur = nav.nodes[this.path[this.pi]];
    const hd = Math.hypot(cur.x - a.pos.x, cur.z - a.pos.z);
    // waypoint is above us and we can't get there from here (slipped off a ledge, got pushed): replan now
    if (a.grounded && cur.y - a.pos.y > 0.9 && hd < 1.2 && nav.edgeType(this.path[Math.max(0, this.pi - 1)], this.path[this.pi]) !== 'jump') {
      this.path = null; this.repath = 0; this.goalTimer = 0;
      return out;
    }
    // look ahead: aim at the furthest waypoint we can walk to in a straight line on this level (re-chosen every
    // ~0.1 s or when the waypoint advances — the probes are the costly part, the heading still updates every frame)
    let ti = this.pi;
    this._laT = (this._laT ?? 0) - dt;
    if (this._laT > 0 && this._laPi === this.pi && this._laPath === this.path && this._laTi < this.path.length) ti = this._laTi;
    else if (!a.specialActive || a.specialActive.id === 'killerWail' || (a.specialActive.id === 'zipcaster' && a.specialActive.phase === 'ready')) {
      for (let k = this.pi + 1; k < Math.min(this.path.length, this.pi + 7); k++) {
        const n = nav.nodes[this.path[k]];
        if (Math.abs(n.y - a.pos.y) > 0.4) break;
        if (nav.edgeType(this.path[k - 1], this.path[k]) !== 'walk') break;
        if (!this._fatLos(a.pos.x, a.pos.y, a.pos.z, n.x, n.y, n.z)) break;
        if (!this._dryLine(a.pos.x, a.pos.y, a.pos.z, n.x, n.z)) break;   // never cut a corner across water
        ti = k;
      }
      this._laT = 0.1; this._laPi = this.pi; this._laPath = this.path; this._laTi = ti;
    }
    const n = nav.nodes[this.path[ti]];
    out.set(n.x - a.pos.x, 0, n.z - a.pos.z);
    const l = out.length();
    if (l > 0.001) out.multiplyScalar(1 / l);
    // jump edges
    if (this.pi > 0) {
      const et = nav.edgeType(this.path[this.pi - 1], this.path[this.pi]);
      if (et === 'jump' && cur.y - a.pos.y > 0.4 && hd < 1.6) this._needJump = true;
    }
    // separation from teammates (only sideways relative to travel, so it never stalls forward progress)
    for (const o of G.actors) {
      if (o === a || !o.alive) continue;
      const dx = a.pos.x - o.pos.x, dz = a.pos.z - o.pos.z, d2 = dx * dx + dz * dz;
      if (d2 < 1.4 * 1.4 && d2 > 1e-4) {
        const d = Math.sqrt(d2), k = (1.4 - d) * 0.7;
        const side = (dx * -out.z + dz * out.x) >= 0 ? 1 : -1;
        const ox = out.x, oz = out.z;
        out.x = ox - oz * side * k; out.z = oz + ox * side * k;
      }
    }
    const l2 = out.length();
    if (l2 > 1) out.multiplyScalar(1 / l2);
    // progress tracking toward the current waypoint (used by the stuck recovery)
    if (hd < this.bestD - 0.2) { this.bestD = hd; this.noProg = 0; } else this.noProg += dt;
    return out;
  }


  // ============================================================================================ Boss Battle
  // One squad vs HULLBREAKER (docs/BOSS.md): spread round its flanks at weapon range, shoot what it exposes (eyes; the
  // belly while it's stunned — everyone piles in), step out of every telegraph, hop the shockwave rings, duck under the
  // sweep in own ink, pop the crablets that come for the squad, and clean boss ink off the routes (rollers most of all).
  _bossTick(dt) {
    const a = this.a, it = a.intent, w = a.weapon, boss = G.boss; const family = botBehaviorKind(w);
    const inkFrac = a.ink / PLAYER.inkMax;
    it.fire = false; it.sub = false; it.special = false; it.squid = false; it.jump = false;
    if (this.think <= 0) { this.think = 0.12 + Math.random() * 0.1; this._bossPerceive(boss); }
    this.react -= dt; this.evadeT = (this.evadeT || 0) - dt;
    const th = Object.assign(this._th || (this._th = {}), boss.hz.threat(a.pos.x, a.pos.y, a.pos.z, 1.4));   // (threat() reuses its result)
    // human-ish: a new telegraph takes a reaction time to register, and now and then a ring hop is simply missed
    if (th.level > 0 || th.ringIn >= 0) {
      if (this.thSeen === undefined) { this.thSeen = this.t + this.diff.reaction * (0.5 + Math.random() * 0.9); this.hopMiss = Math.random() < (0.45 - this.diff.fireDiscipline * 0.4); }
      if (this.t < this.thSeen) { th.level = 0; th.ringIn = -1; th.beam = false; th.cover = false; }
    } else this.thSeen = undefined;
    // ---- mode: refill when dry (unless a crablet is right on us), else fight
    if (this.mode === 'refill' && inkFrac >= this.refillUntil) { this.mode = 'boss'; this.path = null; this.goalTimer = 0; }
    if (this.mode !== 'refill' && inkFrac < 0.1 && !(this.bTgt?.crab && this.bTgt.dist < 4 && inkFrac > 0.03)) { this.mode = 'refill'; this.refillUntil = 0.8 + Math.random() * 0.15; this.path = null; }
    if (this.mode !== 'refill') this.mode = 'boss';
    // ---- where to go
    this.goalTimer -= dt; this.repath -= dt;
    const evading = th.level > 0.2 && !(th.beam && a.groundTeam === 1);   // in own ink under a sweep: just dive
    if (evading && (this.evadeT <= 0 || !this.path)) { this._bossEvade(boss, th); this.evadeT = 0.45; }
    else if (!evading && this._wasEvading) { this.path = null; this.goalTimer = 0; }
    this._wasEvading = evading;
    if (!evading) {
      if (this.mode === 'refill') { if (this.repath <= 0 || !this.path) this._pickRefill(); }
      else if (this.goalTimer <= 0 || !this.path || this.pi >= this.path.length || (boss.stunned && !this._rushing)) this._bossGoal(boss);
    }
    const move = this._steer(dt);
    let wantMove = move.lengthSq() > 0.01;
    // ---- aim + fire
    let wantYaw = wantMove ? Math.atan2(move.x, move.z) : a.yaw, wantPitch = -0.1, aimDist = 6;
    const T = this.bTgt;
    const dive = th.beam && a.groundTeam === 1;   // submerged in own ink: the beam passes over
    this.target = null;
    if (T && this.mode === 'boss' && !dive) {
      const tp = T.shape ? T.shape.pos : T.pos;
      _v.set(tp.x, tp.y, tp.z);
      _v2.copy(_v); _v2.x -= a.pos.x; _v2.y -= a.pos.y + 1.1; _v2.z -= a.pos.z;
      const dist = Math.hypot(_v2.x, _v2.z);
      T.dist = dist;
      const idealYaw = Math.atan2(_v2.x, _v2.z), idealPitch = Math.atan2(_v2.y, dist);
      aimDist = _v2.length();
      const e = this.diff.aimError * 0.8;
      const acq = Math.exp(-this.acqT / Math.max(0.12, this.diff.reaction * 0.9));

      wantYaw = idealYaw + e * (0.75 * botAimWander(this.t * 1.7 + this.ph1) + 2.4 * acq * this.acqSignY);
      wantPitch = idealPitch + e * 0.6 * (0.75 * botAimWander(this.t * 2.1 + this.ph2) + 1.6 * acq * this.acqSignP);
      this.target = T;
      const range = this._range() + (T.crab ? 0 : T.rad * 0.6);
      const inRange = dist < range * (family === 'charger' ? 1.0 : 1.05);
      // circle-strafe a little while holding position (a squad that stands still gets slammed)
      if (!wantMove && !th.level && family !== 'charger') {
        if (this.strafeT <= 0) { this.strafeT = 0.8 + Math.random() * 1.4; this.strafe = Math.random() < 0.5 ? -1 : 1; this.strafeAmp = 0.35 + Math.random() * 0.4; }
        this.strafeS += (this.strafe * this.strafeAmp - this.strafeS) * (1 - Math.exp(-4 * dt));
        const nx = _v2.x / Math.max(dist, 0.01), nz = _v2.z / Math.max(dist, 0.01);
        move.set(-nz * this.strafeS, 0, nx * this.strafeS);
        if (dist < 4) move.x -= nx * 0.6, move.z -= nz * 0.6;   // not right under its claws
        wantMove = move.lengthSq() > 0.01;
      }
      const off = Math.hypot(angleDiff(this.aimYaw, idealYaw), this.aimPitch - idealPitch);
      const tol = Math.max(0.05, Math.atan2(T.rad, Math.max(dist, 0.5))) * (this._firing ? 2.4 : 1.5);
      this._firing = false;
      if (inRange && T.los && off < tol && this.react <= 0 && inkFrac > 0.02) {
        const wr = a.weaponRunner;
        if (family === 'charger' || family === 'stringer' || family === 'splatana') {
          const releaseAt = family === 'splatana' ? 0.45 : this.chargeRelease;
          it.fire = !(wr.charging && wr.charge >= releaseAt);
          if (wr.charging) move.multiplyScalar(0.3);
        }
        else if (family === 'splatling') { it.fire = !wr.streaming && !(wr.charging && wr.charge >= this.chargeRelease * 0.9); if (wr.charging) move.multiplyScalar(0.45); }
        else if (family === 'roller') it.fire = dist < 5.5 || (wr.rolling && dist < 8);
        else it.fire = true;
        this._firing = it.fire;
        this.mode = 'fight';   // (the aim spring's combat stiffness while shooting; reset each frame)
        if (this.bombCd <= 0 && !T.crab && a.ink > SUB.bomb.inkCost + 10 && dist > 5 && dist < 13 && Math.random() < 0.025) { it.sub = true; this.bombCd = 6 + Math.random() * 6; this._bombAim = true; }
      } else if (['charger', 'splatling', 'stringer', 'splatana'].includes(family)
        && a.weaponRunner.charging && T.los) it.fire = a.weaponRunner.charge < this.chargeRelease;
      // specials: slam from under its claws, the storm cloud onto it
      if (a.specialReady() && !th.level && !T.crab) {
        if (w.special === 'slam' && dist < 5.5) it.special = true;
        if (w.special === 'storm' && dist < 13 && T.los) it.special = true;
      }
    }
    // ---- not shooting it: clean boss ink off the way (and rollers roll it up)
    if (!it.fire && this.mode !== 'refill' && !dive && inkFrac > 0.15) {
      const aheadYaw = wantMove ? Math.atan2(move.x, move.z) : a.yaw;
      const st = G.paint.regionStats(a.pos.x + Math.sin(aheadYaw) * 3, a.pos.y, a.pos.z + Math.cos(aheadYaw) * 3, 2.5, a.team, _stats);
      if (a.groundTeam === 2 || (st.n && st.enemy > 0.2)) {
        this.sweep += dt * 2.1;
        if (this.mode !== 'fight') { wantYaw = aheadYaw + (family === 'roller' ? 0 : Math.sin(this.sweep) * 0.5); wantPitch = family === 'charger' ? -0.12 : family === 'blaster' ? -0.28 : -0.42; }
        it.fire = family === 'roller' ? wantMove
          : !['charger', 'splatling', 'stringer', 'splatana'].includes(family) ? true
          : !a.weaponRunner.charging || a.weaponRunner.charge < (family === 'splatana' ? 0.45 : 0.6);
      }
    }
    if (this.mode === 'refill') {
      it.squid = a.groundTeam === 1 || this._pathRemaining() > 2;
      if (a.groundTeam !== 1 && this._pathRemaining() < 1.5 && inkFrac > 0.03) { it.squid = false; it.fire = true; wantPitch = -1.0; }
    }
    // ---- dodges: hop the shockwave, dive under the sweep, swim when travelling through own ink
    if (th.ringIn >= 0 && th.ringIn < 0.2 && a.grounded && this.jumpCd <= 0 && !this.hopMiss) { it.jump = true; this.jumpCd = 0.5; }
    if (dive) { it.squid = true; it.fire = false; }
    else if (!it.fire && !a.weaponRunner.charging && a.groundTeam === 1 && (this._pathRemaining() > 4 || evading)) it.squid = true;
    if (!wantMove && !it.fire && a.groundTeam !== 1) it.squid = false;
    this._tail(dt, move, wantYaw, wantPitch, aimDist, wantMove);
    if (this.mode === 'fight') this.mode = 'boss';
  }

  // what to shoot: a crablet that's closing in, else the part of the boss worth hitting that it can see
  _bossPerceive(boss) {
    const a = this.a, eye = _v3.copy(a.pos); eye.y += 1.2;
    let T = null, bestCrab = null, bestCrabDistance = Infinity;
    for (const c of boss.crabs.values()) {
      if (c.dead) continue;
      const d = Math.hypot(c.x - a.pos.x, c.z - a.pos.z);
      if (d > 9 || (bestCrab && d >= bestCrabDistance)) continue;
      if (!G.physics.los(eye, _v.set(c.x, c.y + 0.35, c.z))) continue;
      bestCrab = c; bestCrabDistance = d;
    }
    if (bestCrab) {
      T = this.bTgt?.crab === bestCrab ? this.bTgt : { crab: bestCrab, pos: new THREE.Vector3(), rad: 0.5, dist: bestCrabDistance, los: true };
      T.pos.set(bestCrab.x, bestCrab.y + 0.35, bestCrab.z); T.dist = bestCrabDistance; T.los = true;
    }
    else if (boss.visible && !boss.dead) {
      // keep a chosen spot for a while; the belly (when open) and the eyes are worth 2.5×
      this.shapeT = (this.shapeT || 0) - 0.2;
      const shapes = boss.model.hitShapes;
      let belly;
      for (const h of shapes) if (h.active && h.weak && h.socket === 'belly') { belly = h; break; }
      let pickAlreadyVisible = false;
      let pick = this.bTgt && !this.bTgt.crab && this.shapeT > 0 && this.bTgt.shape.active ? this.bTgt.shape : null;
      if (belly && pick !== belly) pick = null;
      if (!pick) {
        this.shapeT = 1.2 + Math.random() * 1.5;
        const eyes = botBehaviorKind(this.a.weapon) === 'charger' || Math.random() < 0.25 + this.diff.fireDiscipline * 0.3;
        const order = this._bossShapeOrder || (this._bossShapeOrder = []);
        const records = this._bossShapeRecords || (this._bossShapeRecords = []);
        let count = 0;
        try {
        for (const h of shapes) if (h.active) {
          const row = records[count] || (records[count] = { shape: null, score: 0 });
          order[count] = row;
          row.shape = h;
          row.score = (h === belly ? -100 : h.weak && eyes ? -50 : h.weak ? 10 : 0) + h.pos.distanceTo(eye);
          count++;
        }
        order.length = count;
        order.sort((a, b) => a.score - b.score);
        for (const row of order) if (G.physics.los(eye, row.shape.pos)) { pick = row.shape; pickAlreadyVisible = true; break; }
        if (!pick) for (const row of order) if (!row.shape.weak) { pick = row.shape; break; }
        } finally {
          // Scratch must not retain old stage/model objects, even on a failed ray.
          for (const row of records) row.shape = null;
        }
      }
      if (pick) {
        const los = pickAlreadyVisible || G.physics.los(eye, pick.pos);
        T = this.bTgt && this.bTgt.shape === pick ? this.bTgt : { shape: pick, rad: pick.r * 0.85, weak: pick.weak, dist: pick.pos.distanceTo(a.pos) };
        T.los = los;
      }
    }
    const prev = this.bTgt;
    if (T && (!prev || (prev.shape || prev.crab) !== (T.shape || T.crab))) {
      this.react = this.diff.reaction * (0.6 + Math.random() * 0.5);
      this.acqT = 0; this.acqSignY = (Math.random() < 0.5 ? -1 : 1) * (0.5 + Math.random() * 0.5); this.acqSignP = (Math.random() - 0.5) * 1.2;
    }
    this.bTgt = T;
  }

  // a spot to fight from: weapon range off its flank (not in front of it — slams, sweeps and charges go that way), clear
  // of the other bots, seeing it. When it's stunned everyone rushes the belly.
  _bossGoal(boss) {
    const a = this.a, w = a.weapon, nav = G.nav; const family = botBehaviorKind(w);
    this.goalTimer = 2.4 + Math.random() * 2;
    const stunned = boss.stunned || (boss.phase >= 3 && Math.random() < 0.3);
    this._rushing = boss.stunned;
    const fwd = boss.yaw, bx = boss.pos.x, bz = boss.pos.z;
    // rollers keep the squad's routes clean while the boss isn't open
    if (family === 'roller' && !boss.stunned) {
      let bestP = null, bs = 0.25;
      for (let i = 0; i < 12; i++) {
        const ang = Math.random() * Math.PI * 2, r = 3 + Math.random() * 12;
        _v.set(a.pos.x + Math.cos(ang) * r, a.pos.y, a.pos.z + Math.sin(ang) * r);
        const st = G.paint.regionStats(_v.x, _v.y, _v.z, 2.2, a.team, _stats);
        if (!st.n || boss.hz.threat(_v.x, _v.y, _v.z, 1.5).level > 0) continue;
        const sc = st.enemy - r * 0.02;
        if (sc > bs) { bs = sc; bestP = (this._bestGoalPosition || (this._bestGoalPosition = new THREE.Vector3())).copy(_v); }
      }
      if (bestP && Math.random() < 0.7) { this._pathTo(bestP, 0.4); return; }
    }
    const reach = family === 'charger' ? 15 : family === 'roller' ? 3.2 : clamp(this._range() * 0.7, 4.5, 11);
    const R = 3.4 + (boss.stunned ? Math.min(reach, 6) : reach);
    const mates = G.actors.filter((o) => o !== a && o.bot && o.alive && o.bot.goal >= 0);
    let best = -1, bs = -Infinity;
    for (let i = 0; i < 12; i++) {
      // bearing: its front when it's open (belly), else a flank or the rear
      const off = stunned ? (Math.random() - 0.5) * 1.3 : (Math.random() < 0.5 ? 1 : -1) * (0.95 + Math.random() * 1.9);
      const ang = fwd + off, r = R * (0.85 + Math.random() * 0.3);
      _v.set(bx + Math.sin(ang) * r, boss.pos.y + 0.5, bz + Math.cos(ang) * r);
      const id = nav.nearest(_v, 2.5);
      if (id < 0) continue;
      const n = nav.nodes[id];
      if (Math.hypot(n.x - _v.x, n.z - _v.z) > 2.5) continue;
      let s = -Math.hypot(n.x - a.pos.x, n.z - a.pos.z) * 0.08 + Math.random();
      if (boss.hz.threat(n.x, n.y, n.z, 1.5).level > 0) s -= 6;
      if (s + 3 <= bs) continue;
      if (G.physics.los(_v2.set(n.x, n.y + 1.3, n.z), _v3.set(bx, boss.pos.y + 2.5, bz))) s += 3;
      for (const m of mates) { const g = nav.nodes[m.bot.goal]; if (Math.hypot(g.x - n.x, g.z - n.z) < 4) s -= 2.5; }
      if (s > bs) { bs = s; best = id; }
    }
    if (best < 0) { this.path = null; return; }
    const n = nav.nodes[best];
    this._pathTo(n, 1.0, best);
  }

  // out of a telegraph: the reachable spot nearby with the least danger, biased along the escape direction
  _bossEvade(boss, th) {
    const a = this.a, nav = G.nav;
    let best = -1, bs = -Infinity;
    const escapeAngle = Math.atan2(th.ax, th.az);
    for (let i = 0; i < 12; i++) {
      const ang = escapeAngle + (Math.random() - 0.5) * 2.4, r = 3 + Math.random() * 5;
      const sinAng = Math.sin(ang), cosAng = Math.cos(ang);
      _v.set(a.pos.x + sinAng * r, a.pos.y, a.pos.z + cosAng * r);
      const id = nav.nearest(_v, 1.2);
      if (id < 0) continue;
      const n = nav.nodes[id];
      const t = boss.hz.threat(n.x, n.y, n.z, 1.6);
      const s = -t.level * 8 - Math.hypot(n.x - a.pos.x, n.z - a.pos.z) * 0.25 + (sinAng * th.ax + cosAng * th.az) * 1.5 + Math.random() * 0.5;
      if (s > bs) { bs = s; best = id; }
    }
    if (best < 0) return;
    const n = nav.nodes[best];
    this._pathTo(n, 1.0, best);
    this.goalTimer = 0.8;
  }
}
