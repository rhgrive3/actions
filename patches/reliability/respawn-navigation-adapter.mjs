// Navigation remains live during death; Actor admission never becomes permissive.
import { replaceOnce } from './input-adapter.mjs';
export function adaptRespawnNavigation(rel, code) {
  const patch = (before, after, label) => { code = replaceOnce(code, before, after, 'respawn navigation: ' + label); };
  if (rel === 'src/core/input.js') {
    // Device presentation keeps its existing acquisition policy. Navigation records
    // deliberate input separately so an unchanged held axis cannot revoke a choice.
    patch('  set lastDevice(v) {', `  get navigationDevice() { return this._navigationDevice ?? this.lastDevice; }
  set lastDevice(v) {
    const priorNavigationDevice = this.navigationDevice;
    if (v !== 'pad' || !this._navigationPolling || this.padPressed.size ||
        this.pad?.index !== this._navigationPadIndex || this.pad?.id !== this._navigationPadId ||
        navigationAxesChanged(this, this._navigationAxisZones)) this._navigationDevice = v;
    // A held-axis repoll may change presentation owner without deliberate input.
    // Only a fresh navigation owner can retire the touch-specific map latch.
    if (this.navigationDevice !== priorNavigationDevice && this.navigationDevice !== 'touch' && this.mobile?.mapOpen) this.mobile.setMap(false);`, 'explicit navigation owner');
    code = "import { padAxisIsBlocked as navigationPadAxisBlocked } from '../../patches/local-quality/platform-input.mjs';\n" + code;
    code += `
function navigationAxisZone(input, i) {
  // Compare the same physical axes admitted by pollPad. Public padAxis also
  // checks presentation ownership, which can still be touch here.
  if (navigationPadAxisBlocked(input._padTakeoverAxes, i) || navigationPadAxisBlocked(input._platformPadAxes, i)) return 0;
  const axis = input.pad?.axes?.[i] || 0;
  return Math.abs(axis) > 0.3 ? Math.sign(axis) : 0;
}
function navigationAxesChanged(input, previous) {
  for (let i = 0; i < 4; i++) if (navigationAxisZone(input, i) !== previous?.[i]) return true;
  return false;
}
function navigationAxisZones(input, out = [0, 0, 0, 0]) {
  for (let i = 0; i < 4; i++) out[i] = navigationAxisZone(input, i);
  return out;
}
const navigationPollPad = Input.prototype.pollPad;
Input.prototype.pollPad = function (...args) {
  // Snapshot the same admitted zones used when deciding a navigation change.
  this._navigationPolling = true;
  try { return navigationPollPad.apply(this, args); }
  finally {
    this._navigationPolling = false;
    this._navigationPadIndex = this.pad?.index; this._navigationPadId = this.pad?.id;
    this._navigationAxisZones = navigationAxisZones(this, this._navigationAxisZones);
  }
};
`;
  }
  if (rel === 'src/game/match.js') {
    patch('    this.controller.update(dt);',
      "    this.controller.navigationEnabled = this.state === 'playing' && !this.paused && !this.attract && !this.controller.menuBlocked;\n    this.controller.update(dt);", 'navigation permission separate from body');
  }
  if (rel === 'src/game/player.js') {
    patch('    const it = a.intent;', '    const it = a.intent;\n    if (this.updateRespawnNavigation()) return;', 'dead navigation precedes body return');
    patch('      selected = true; inp.padPressed.delete(directions[i]);', '      selected = true; this.pendingRespawnJump = null; inp.padPressed.delete(directions[i]);', 'new selection cancels older queued choice');
    patch('  updatePadMapSelection(standardPad) {', `${METHODS}\n  updatePadMapSelection(standardPad) {`, 'shared navigation methods');
  }
  if (rel === 'src/ui/hud.js' || rel === 'src/ui/diorama.js') {
    const isHud = rel === 'src/ui/hud.js';
    const request = "me && G.match?.controller?.a === me ? G.match.controller.canRequestMapJump() : !!me?.canSuperJump?.()";
    patch(isHud ? '    const canJump = this.lab ? true : !!(me && me.canSuperJump && me.canSuperJump());' : '    const canJump = !!(me.alive && me.canSuperJump && me.canSuperJump());',
      isHud ? `    const canJump = this.lab ? true : (${request});` : `    const canJump = ${request};`, 'present selectable targets');
    patch('    if (!me || !me.canSuperJump || !me.canSuperJump()) {', `    if (!(${request})) {`, 'click navigation eligibility');
    if (isHud) {
      patch(`    let ok = false;
    if (tg.home) ok = me.superJump(tg.pad.clone());
    else if (tg.kind === 'bubbler') {
      const selected = this._map.targetKeys?.[i];
      if (selected && selected.kind === 'bubbler' && selected.id === tg.domeId &&
          selected.serial === tg.serial && selected.team === tg.team) ok = !!me.superJumpToBubbler?.(selected);
    } else {
      const ticket = me.selectSuperJumpTarget?.(tg.actor);
      ok = me.superJump(tg.actor, ticket);
    }`,
        `    let ok = false;
    if (tg.home) {
      const target = tg.pad.clone();
      ok = me && G.match?.controller?.a === me ? G.match.controller.requestMapJump(target) : me.superJump(target);
    } else if (tg.kind === 'bubbler') {
      const selected = this._map.targetKeys?.[i];
      if (selected && selected.kind === 'bubbler' && selected.id === tg.domeId &&
          selected.serial === tg.serial && selected.team === tg.team) {
        ok = me && G.match?.controller?.a === me
          ? G.match.controller.requestMapBubblerJump(selected) : !!me.superJumpToBubbler?.(selected);
      }
    } else if (me && G.match?.controller?.a === me) ok = G.match.controller.requestMapJump(tg.actor);
    else {
      const ticket = me.selectSuperJumpTarget?.(tg.actor);
      ok = me.superJump(tg.actor, ticket);
    }`, 'HUD routes one request');
    }
    else {
      patch("    if (i === 3) { const pad = G.level?.spawnPads?.[me.team]; ok = pad ? me.superJump(pad.clone()) : false; }\n    else if (i >= 4 && i < this.pins.length - 1) ok = p.bubblerTarget ? !!me.superJumpToBubbler?.(p.bubblerTarget) : false;\n    else if (p.target && p.target.alive && !p.target.superJumpState) ok = me.superJump(p.target);",
        "    if (i === 3) { const pad = G.level?.spawnPads?.[me.team]; ok = pad ? (me && G.match?.controller?.a === me ? G.match.controller.requestMapJump(pad.clone()) : me.superJump(pad.clone())) : false; }\n    else if (i >= 4 && i < this.pins.length - 1) ok = p.bubblerTarget ? (me && G.match?.controller?.a === me ? G.match.controller.requestMapBubblerJump(p.bubblerTarget) : !!me.superJumpToBubbler?.(p.bubblerTarget)) : false;\n    else if (p.target && p.target.alive && !p.target.superJumpState) ok = me && G.match?.controller?.a === me ? G.match.controller.requestMapJump(p.target) : me.superJump(p.target);", 'diorama routes one request');
      patch("(inp.locked && inp.mouse.leftPressed) || inp.padPressed?.has?.(0)", "(inp.locked && inp.mouse.leftPressed) || (inp.pad?.mapping !== 'standard' && inp.padPressed?.has?.(0))", 'standard pad retains sole A confirmation owner');
    }
  }
  return code;
}
const METHODS = `  canRequestMapJump() {
    if (this.menuBlocked || this.navigationEnabled === false) return false;
    return !!(this.a.canSuperJump() || (this.navigationEnabled && this.mapHeld && (!this.a.alive || (this._respawnNavigationActive && (!this.a.grounded || this.a.s3?.squidSpawn)))));
  }

  validMapJumpTarget(target) {
    if (target?.kind === 'bubbler') return target.team === this.a.team &&
      (G.bigBubblerJumpTargets?.(this.a.team) || []).some(d => d.id === target.id && d.serial === target.serial);
    if (target?.pos?.isVector3) return target !== this.a && target.team === this.a.team &&
      G.actors.includes(target) && target.alive && !target.superJumpState;
    return !!(target?.isVector3 && [target.x, target.y, target.z].every(Number.isFinite));
  }

  mapJumpTargetLife(target) {
    // Combat lives, unlike teleport counters, survive same-life Super Jumps.
    // A newer accepted remote life invalidates the still-interpolated old body.
    const life = target?.netLife ?? 0, accepted = target?.net?.lastLife ?? life;
    return Number.isSafeInteger(life) && life >= 0 && Number.isSafeInteger(accepted) && accepted >= 0 && accepted <= life ? life : null;
  }

  validPendingMapJump() {
    const pending = this.pendingRespawnJump;
    if (!pending) return false;
    return (!pending.actor || pending.life === this.mapJumpTargetLife(pending.actor)) &&
      this.validMapJumpTarget(pending.bubbler || pending.actor || pending.point);
  }

  requestMapJump(target) {
    if (!this.canRequestMapJump()) return false;
    if (!this.validMapJumpTarget(target)) {
      if (this._respawnNavigationActive) this.pendingRespawnJump = null;
      return false;
    }
    if (!this.a.alive || (this._respawnNavigationActive && (!this.a.grounded || this.a.s3?.squidSpawn))) {
      const actor = target.pos?.isVector3 ? target : null;
      const life = actor ? this.mapJumpTargetLife(actor) : null;
      if (actor && life === null) { this.pendingRespawnJump = null; return false; }
      // A fresh explicit choice belongs to the device that made that choice.
      this._respawnNavigationOwner = this.input.navigationDevice ?? this.input.lastDevice;
      this.pendingRespawnJump = actor ? { actor, life } : { point: target.clone() };
      return true;
    }
    return this.a.superJump(target);
  }

  requestMapBubblerJump(target) {
    if (!this.canRequestMapJump()) return false;
    const live = (G.bigBubblerJumpTargets?.(this.a.team) || []).find(d =>
      d.id === target?.id && d.serial === target?.serial && d.team === target?.team);
    if (!live) {
      if (this._respawnNavigationActive) this.pendingRespawnJump = null;
      return false;
    }
    const identity = { kind: 'bubbler', id: live.id, serial: live.serial, team: live.team };
    if (!this.a.alive || (this._respawnNavigationActive && (!this.a.grounded || this.a.s3?.squidSpawn))) {
      this._respawnNavigationOwner = this.input.navigationDevice ?? this.input.lastDevice;
      this.pendingRespawnJump = { bubbler: identity };
      return true;
    }
    return !!this.a.superJumpToBubbler?.(identity);
  }

  clearRespawnNavigation() {
    this.pendingRespawnJump = null;
    this.padJumpTarget = null; this.padJumpIndex = -1;
    this._respawnNavigationActive = false; this._respawnNavigationOwner = null; this._respawnNavigationLife = null;
  }

  respawnMapOpen() {
    const inp = this.input;
    const touch = inp.mobile?.active && inp.mobile.root ? inp.mobile : null;
    return !!(inp.down('Tab') || inp.down('KeyM') ||
      (inp.lastDevice === 'pad' && (inp.pad?.mapping === 'standard' ? this.padMapOpen : inp.padButton(8))) || touch?.mapOpen);
  }

  updateRespawnNavigation() {
    const a = this.a, inp = this.input;
    const permitted = this.navigationEnabled && !this.menuBlocked;
    if (!permitted) {
      this._mapSpawnLaunchHeld = false;
      if (a.s3?.squidSpawn?.mapLaunch) a.s3.squidSpawn.mapLaunch = false;
      if (this._respawnNavigationActive) {
        this.clearRespawnNavigation(); this.padMapOpen = this.mapHeld = false;
        inp.mobile?.setMap?.(false);
      }
      return false;
    }
    const standard = inp.lastDevice === 'pad' && inp.pad?.mapping === 'standard';
    if (this._respawnNavigationActive || !a.alive) {
      if (!standard) this.padMapOpen = false;
      if (standard && inp.padPressed.has(3)) { this.padMapOpen = !this.padMapOpen; inp.padPressed.delete(3); }
    }
    const mapTouch = inp.mobile?.active && inp.mobile.root ? inp.mobile : null;
    const mapLaunchDown = !!(
      (inp.padValue?.(7) > 0.3 || inp.padPressed?.has?.(7)) ||
      (inp.down?.('Space') || inp.pressed?.has?.('Space')) ||
      (mapTouch?.down?.('fire') || mapTouch?.pressed?.has?.('fire'))
    );
    if (a.alive) {
      if (a.s3?.squidSpawn?.phase === 'aim' && this.respawnMapOpen()) {
        const freshLaunch = mapLaunchDown && !this._mapSpawnLaunchHeld;
        a.s3.squidSpawn.mapLaunch = freshLaunch;
        if (freshLaunch) {
          inp.padPressed?.delete?.(7);
          inp.pressed?.delete?.('Space');
          mapTouch?.pressed?.delete?.('fire');
        }
      } else if (a.s3?.squidSpawn?.mapLaunch) {
        a.s3.squidSpawn.mapLaunch = false;
      }
      this._mapSpawnLaunchHeld = mapLaunchDown;
      if (this._respawnNavigationActive) {
        if (!this.respawnMapOpen() || (inp.navigationDevice ?? inp.lastDevice) !== this._respawnNavigationOwner) this.clearRespawnNavigation();
        else if (a.grounded && !a.s3?.squidSpawn) {
          const pending = this.validPendingMapJump() ? this.pendingRespawnJump : null;
          this.clearRespawnNavigation();
          const target = pending?.actor || pending?.point;
          const started = pending?.bubbler ? this.requestMapBubblerJump(pending.bubbler)
            : target && this.requestMapJump(target);
          if (started) {
            this.padMapOpen = this.mapHeld = false; inp.mobile?.setMap?.(false);
            a.intent.move.set(0, 0, 0);
            a.intent.fire = a.intent.jump = a.intent.squid = a.intent.sub = a.intent.special = false;
            return true;
          }
        }
      }
      return false;
    }
    this._mapSpawnLaunchHeld = mapLaunchDown;
    if (this._respawnNavigationActive && this._respawnNavigationLife !== (a.netTp || 0)) this.clearRespawnNavigation();
    if (!this._respawnNavigationActive) this._respawnNavigationLife = a.netTp || 0;
    if (this._respawnNavigationActive && (inp.navigationDevice ?? inp.lastDevice) !== this._respawnNavigationOwner) {
      this.pendingRespawnJump = null; this.padJumpTarget = null; this.padJumpIndex = -1;
    }
    this._respawnNavigationActive = true; this._respawnNavigationOwner = inp.navigationDevice ?? inp.lastDevice;
    const it = a.intent, touch = inp.mobile?.active && inp.mobile.root ? inp.mobile : null;
    it.move.set(0, 0, 0); it.fire = it.jump = it.squid = it.sub = it.special = false;
    it.specialPressed = false; it.subTouchEnd = 0;
    this.padLook.x = this.padLook.y = 0; this.edgeT = 0; this.assist.has = this.assist.prevValid = false;
    inp.mobile?.gyro?.discard?.();
    if (inp.mobile) { inp.mobile.lookDX = inp.mobile.lookDY = 0; inp.mobile.pressed?.delete('cameraReset'); }
    // Gameplay actions cannot build a delayed press while navigation is active.
    for (const key of ['Space','KeyE','KeyF','KeyQ']) inp.pressed.delete(key);
    for (const i of [2,4,5,6,7,11]) inp.padPressed.delete(i);
    if (touch) for (const id of ['fire','jump','sub','special','squid']) touch.pressed.delete(id);
    this.mapHeld = this.respawnMapOpen();
    if (!this.mapHeld) { this.pendingRespawnJump = null; this.padJumpTarget = null; this.padJumpIndex = -1; return true; }
    if (this.pendingRespawnJump && !this.validPendingMapJump()) this.pendingRespawnJump = null;
    this.updatePadMapSelection(standard);
    const allies = G.actors.filter(o => o.team === a.team && o !== a);
    // Mobile's normal consume method closes the map. A deferred choice stays visible/cancellable.
    const touchIndex = touch?.jumpTarget ?? -1; if (touch) touch.jumpTarget = -1;
    for (let i = 0; i < 4; i++) {
      const key = 'Digit' + (i + 1), direction = [14,12,15,13][i];
      const rawPad = !standard && inp.lastDevice === 'pad' && inp.padPressed.has(direction);
      if (inp.wasPressed(key) || rawPad || touchIndex === i) {
        const target = i === 3 ? G.level.spawnPads?.[a.team]?.clone() : allies[i];
        this.requestMapJump(target); inp.pressed.delete(key); if (rawPad) inp.padPressed.delete(direction);
      }
    }
    const bubblers = G.bigBubblerJumpTargets?.(a.team) || [];
    for (let i = 0; i < Math.min(5, bubblers.length); i++) {
      const key = 'Digit' + (i + 5);
      if (inp.wasPressed(key)) {
        this.requestMapBubblerJump(bubblers[i]); inp.pressed.delete(key);
      }
    }
    return true;
  }
`;
