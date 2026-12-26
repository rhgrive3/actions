import { replaceOnce } from './input-adapter.mjs';

// One map lifetime for touch, keyboard and both pad mappings. Run after the
// navigation adapters so dead-time target selection reads the same latch.
export function adaptMapToggle(rel, code) {
  const patch = (before, after, label) => { code = replaceOnce(code, before, after, 'map toggle: ' + label); };
  if (rel === 'src/core/input.js') {
    patch("      if (!touchContact) this.lastDevice = 'kbm';\n      if (this.onKey && this.onKey(e, false)) return;",
      "      this._mapToggleKey = e.code === 'Tab' || e.code === 'KeyM';\n      if (!touchContact) this.lastDevice = 'kbm';\n      this._mapToggleKey = false;\n      if (this.onKey && this.onKey(e, false)) return;", 'recognize map key before device acquisition');
    patch("if (this.navigationDevice !== priorNavigationDevice && this.navigationDevice !== 'touch' && this.mobile?.mapOpen) this.mobile.setMap(false);",
      "if (priorNavigationDevice === 'touch' && this.navigationDevice !== 'touch' && this.mobile?.mapOpen && this.mobile._mapOwner === 'touch' && !this._mapToggleKey && !this.padPressed.has(this.pad?.mapping === 'standard' ? 3 : 8)) this.mobile.setMap(false);", 'handoff does not double-toggle an explicit map edge');
  }
  if (rel === 'src/core/mobile.js') {
    patch("if (p.id === 'map') { this.setMap(p.open || !this.mapOpen); this.pressed.add('map'); }",
      "if (p.id === 'map') { if (this.setMap(p.open || !this.mapOpen) !== false) this.pressed.add('map'); }", 'do not queue a rejected touch map tap');
    patch('    this.mapOpen = !!open;', '    if (open && this.canOpenTurfMap?.() === false) return false;\n    this.mapOpen = !!open;\n    this.onMapChange?.(this.mapOpen);', 'admit touch map before taking pointers');
  }
  if (rel === 'src/main.js') {
    patch("if (e.code === 'Escape' || e.code === 'KeyP') { this.pause(); return true; }",
      "if (e.code === 'Escape' && this.match?.controller?.mapHeld) { this.match.controller.setTurfMap(false); return true; }\n      if (e.code === 'Escape' || e.code === 'KeyP') { this.pause(); return true; }", 'Escape closes map first');
    patch('if (this.match?.controller) this.match.controller.padMapOpen = false;',
      'this.match?.controller?.setTurfMap(false);', 'successful jump closes shared map');
  }
  if (rel === 'src/ui/menus.js') {
    patch("mode === 'pad' && standardPad ? 'toggle' : 'hold'", "'toggle'", 'control guide');
  }
  if (rel === 'styles/hud.css') {
    patch('.iw-map.has-beacons .iw-bcn { display: block; }',
      '.iw-map.has-beacons .iw-bcn { display: block; }\n.iw-map:not(.is-expanded) .iw-bcn { pointer-events: none; }',
      'retire beacon hit boxes as soon as the map closes');
  }
  if (rel === 'src/ui/hud.js') {
    for (const node of ['b', 'row']) {
      patch("    " + node + ".addEventListener('click', (e) => { e.stopPropagation(); this._jumpTo(i); });",
        "    " + node + ".addEventListener('click', (e) => this._clickJumpTarget(i, e));",
        'map destination click owner: ' + node);
    }
    patch('  _ensureJumpSlots(count) {', `  _clickJumpTarget(i, e) {
    e.stopPropagation();
    // Beacons may outlive the gameplay latch while the map is shrinking.
    if (!this.lab && (this._map?.open === false || G.match?.controller?.mapHeld === false)) return;
    this._jumpTo(i);
  }

  _ensureJumpSlots(count) {`, 'only an open map owns destination clicks');
    code = code.replaceAll('release [TAB] to cancel', 'press [TAB] or [M] to close');
  }
  if (rel !== 'src/game/player.js') return code;
  patch('    this.mapHeld = false;', '    this.mapHeld = false;\n    if (input?.mobile) bindActiveTouchMap(input);', 'touch shares controller latch');
  patch('    if (this.updateRespawnNavigation()) return;', '    this.updateMapInput();\n    if (this.updateRespawnNavigation()) return;', 'map edge before navigation');
  patch(`    if (!standardPad) this.padMapOpen = false;
    if (standardPad && inp.padPressed.has(3)) { this.padMapOpen = !this.padMapOpen; inp.padPressed.delete(3); }
    const padMap = standardPad ? !!this.padMapOpen : inp.padButton(8);`, '', 'retire live pad latch');
  patch("(G.rig?.mapK ?? 0) > 0.05 || inp.down('Tab') || inp.down('KeyM') || padMap || !!touch?.mapOpen",
    '(G.rig?.mapK ?? 0) > 0.05 || this.mapHeld', 'camera follows latch');
  patch("    this.mapHeld = inp.down('Tab') || inp.down('KeyM') || padMap || !!touch?.mapOpen;", '', 'retain shared state');
  patch(`      // Map clicks belong to the selection UI; an independent ZR remains a real hold.
      it.fire = inp.padValue(7) > 0.3 || inp.padPressed.has(7); it.sub = false;`,
    '      this.cancelForMapTakeover();\n      it.fire = it.sub = false;', 'all map gameplay holds cancelled');
  patch(`    const inp = this.input;
    const touch = inp.mobile?.active && inp.mobile.root ? inp.mobile : null;
    return !!(inp.down('Tab') || inp.down('KeyM') ||
      (inp.lastDevice === 'pad' && (inp.pad?.mapping === 'standard' ? this.padMapOpen : inp.padButton(8))) || touch?.mapOpen);`,
    '    return this.mapHeld;', 'dead navigation shares latch');
  patch(`    if (this._respawnNavigationActive || !a.alive) {
      if (!standard) this.padMapOpen = false;
      if (standard && inp.padPressed.has(3)) { this.padMapOpen = !this.padMapOpen; inp.padPressed.delete(3); }
    }`, '', 'consume each pad edge once');
  patch('  respawnMapOpen() {', `${METHODS}\n  respawnMapOpen() {`, 'shared transitions');
  return "import { cancelMapGameplay } from '../../patches/reliability/menu-takeover.mjs';\n" + TOUCH_MAP_OWNER + code;
}

const TOUCH_MAP_OWNER = `
/** The page's Input outlives each match. Neither callback owns a controller. */
function bindActiveTouchMap(input) {
  const mobile = input.mobile;
  function current() {
    const controller = G.match?.controller;
    // The live roster is emptied even if disposal has not replaced G.match yet.
    return mobile.onMapChange === change && controller?.input === input &&
      input.mobile === mobile && G.actors?.includes(controller.a) ? controller : null;
  }
  function change(open) { current()?.setTurfMap(open); }
  // With no live controller this is purely MobileInput UI state.
  mobile.canOpenTurfMap = () => current()?.canOpenTurfMap() ?? true;
  mobile.onMapChange = change;
}
`;

const METHODS = `  cancelForMapTakeover() { cancelMapGameplay(this); }

  canOpenTurfMap() {
    // The Game does not show the map during the opening cinematic. The
    // settled spawn view can accept aiming, but not invisible map ownership.
    return G.match?.controller !== this || G.match.state !== 'intro';
  }

  setTurfMap(open, owner = this.input.navigationDevice) {
    open = !!open;
    if (open && !this.canOpenTurfMap()) return false;
    if (this.mapHeld === open) return;
    // Pin contacts belong to one map lifetime, even when close/reopen happens
    // before the diorama receives another presentation frame.
    this._turfMapEpoch = (this._turfMapEpoch ?? 0) + 1;
    // A UI takeover is cancellation, including open/close within one tick.
    this.cancelForMapTakeover();
    this.mapHeld = this.padMapOpen = open;
    if (this.input.mobile) this.input.mobile._mapOwner = open ? owner : null;
    this.input.mobile?.setMap(open);
    if (!open) { this.pendingRespawnJump = null; this.padJumpTarget = null; this.padJumpIndex = -1; }
  }

  updateMapInput() {
    const inp = this.input;
    if (this.menuBlocked || this.navigationEnabled === false || (!this.enabled && !this.navigationEnabled)) {
      this.setTurfMap(false); return;
    }
    const button = inp.pad?.mapping === 'standard' ? 3 : 8;
    const keyboard = inp.wasPressed('Tab') || inp.wasPressed('KeyM');
    const toggle = keyboard || inp.padPressed.has(button);
    const cancel = this.mapHeld && inp.pad?.mapping === 'standard' && inp.padPressed.has(0);
    if (toggle || cancel) {
      inp.pressed.delete('Tab'); inp.pressed.delete('KeyM'); inp.padPressed.delete(button);
      if (cancel) inp.consumePadMenuButton?.(0);
      this.setTurfMap(cancel ? false : !this.mapHeld, keyboard ? 'kbm' : 'pad');
    }
  }
`;
