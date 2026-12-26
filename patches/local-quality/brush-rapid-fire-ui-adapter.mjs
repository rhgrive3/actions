// Build-time adapter for the brush-specific rapid-swing touch UI button (`brushFire`).
// Holding `brushFire` performs continuous brush swings at the exact same cadence as rapid
// tapping without ever entering brush-roll / ground paint-run mode (`rolling()`).
// Normal `fire` keeps its existing hold-to-roll behavior unchanged.

const BRUSH_RAPID_ICON =
  '<svg class="iw-ico" viewBox="0 0 64 64" aria-hidden="true">' +
  '<path d="M16 48 L38 26" stroke="#15121c" stroke-width="10" stroke-linecap="round"/>' +
  '<path d="M16 48 L38 26" stroke="currentColor" stroke-width="5.5" stroke-linecap="round"/>' +
  '<path d="M35 23 C41 16 50 13 54 14 C55 19 51 28 44 33 C40 35 35 33 34 29 C33 27 34 25 35 23 Z" fill="currentColor" stroke="#15121c" stroke-width="3.2" stroke-linejoin="round"/>' +
  '<path d="M14 25 A20 20 0 0 1 28 12" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round"/>' +
  '<path d="M21 30 A13 13 0 0 1 30 21" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"/>' +
  '</svg>';

export function adaptBrushRapidFireUi(rel, code, replaceOnce) {
  if (rel === 'src/core/mobile.js') {
    code = replaceOnce(
      code,
      "  fire:    { ax: 'r', ay: 'b', dx: 0.21, dy: 0.25, d: 0.30, label: 'Fire', hold: true, aim: true },",
      "  fire:    { ax: 'r', ay: 'b', dx: 0.21, dy: 0.25, d: 0.30, label: 'Fire', hold: true, aim: true },\n" +
      "  brushFire: { ax: 'r', ay: 'b', dx: 0.70, dy: 0.32, d: 0.22, s: 1, label: 'Brush', hold: true, aim: true },",
      'brush rapid-fire touch control default geometry',
    );
    code = replaceOnce(
      code,
      "    return { ax: o.ax || d.ax, ay: o.ay || d.ay, dx: o.dx ?? d.dx, dy: o.dy ?? d.dy, s: o.s ?? 1, d: d.d };",
      "    return { ax: o.ax || d.ax, ay: o.ay || d.ay, dx: o.dx ?? d.dx, dy: o.dy ?? d.dy, s: o.s ?? d.s ?? 1, d: d.d };",
      'respect per-control default scale in _cfg',
    );
    code = replaceOnce(
      code,
      "const ORDER = ['stick', 'map', 'cameraReset', 'gyro', 'pause', 'special', 'sub', 'jump', 'squid', 'fire'];",
      "const ORDER = ['stick', 'map', 'cameraReset', 'gyro', 'pause', 'special', 'sub', 'jump', 'squid', 'brushFire', 'fire'];",
      'brush rapid-fire touch control z/hit order',
    );
    code = replaceOnce(
      code,
      "const JA_LABEL = { fire: 'メイン', squid: 'イカ', jump: 'ジャンプ', sub: 'サブ', special: 'スペシャル', map: 'マップ', cameraReset: 'カメラリセット', gyro: 'ジャイロ', pause: 'ポーズ', stick: 'スティック' };",
      "const JA_LABEL = { fire: 'メイン', brushFire: '筆連打', squid: 'イカ', jump: 'ジャンプ', sub: 'サブ', special: 'スペシャル', map: 'マップ', cameraReset: 'カメラリセット', gyro: 'ジャイロ', pause: 'ポーズ', stick: 'スティック' };",
      'brush rapid-fire JA label',
    );
    code = replaceOnce(
      code,
      "const EN_LABEL = { fire: 'Main', squid: 'Squid', jump: 'Jump', sub: 'Sub', special: 'Special', map: 'Map', cameraReset: 'Camera reset', gyro: 'Gyro', pause: 'Pause', stick: 'Stick' };",
      "const EN_LABEL = { fire: 'Main', brushFire: 'Brush swing', squid: 'Squid', jump: 'Jump', sub: 'Sub', special: 'Special', map: 'Map', cameraReset: 'Camera reset', gyro: 'Gyro', pause: 'Pause', stick: 'Stick' };\n" +
      `const BRUSH_RAPID_ICON = '${BRUSH_RAPID_ICON}';`,
      'brush rapid-fire EN label and SVG icon',
    );
    code = replaceOnce(
      code,
      "      ${['fire', 'squid', 'jump', 'sub', 'special', 'map', 'cameraReset', 'gyro', 'pause'].map((id) => `<button type=\"button\" class=\"iwm-b iwm-b--${id}\" data-c=\"${id}\" aria-label=\"${lab(id)}\">\n" +
      "        ${id === 'special' ? '' + s3SpRingSVG() + '' : ''}\n" +
      "        ${id === 'fire' ? '<i class=\"iwm-b__ink\"></i>' : ''}\n" +
      "        <span class=\"iwm-b__ico\">${id === 'fire' ? WEAPON_ICONS.shooter : id === 'squid' ? SQUID : id === 'jump' ? JUMP_ICON : id === 'sub' ? SUB_ICONS.bomb : id === 'special' ? specialIcon('slam') : id === 'map' ? MAP_ICON : id === 'cameraReset' ? CAMERA_RESET_ICON : id === 'gyro' ? GYRO_ICON : PAUSE_ICON}</span></button>`).join('')}",
      "      ${['fire', 'brushFire', 'squid', 'jump', 'sub', 'special', 'map', 'cameraReset', 'gyro', 'pause'].map((id) => `<button type=\"button\" class=\"iwm-b iwm-b--${id}${id === 'brushFire' ? ' is-hidden' : ''}\" data-c=\"${id}\" aria-label=\"${lab(id)}\"${id === 'brushFire' ? ' hidden' : ''}>\n" +
      "        ${id === 'special' ? '' + s3SpRingSVG() + '' : ''}\n" +
      "        ${id === 'fire' || id === 'brushFire' ? '<i class=\"iwm-b__ink\"></i>' : ''}\n" +
      "        <span class=\"iwm-b__ico\">${id === 'fire' ? WEAPON_ICONS.shooter : id === 'brushFire' ? BRUSH_RAPID_ICON : id === 'squid' ? SQUID : id === 'jump' ? JUMP_ICON : id === 'sub' ? SUB_ICONS.bomb : id === 'special' ? specialIcon('slam') : id === 'map' ? MAP_ICON : id === 'cameraReset' ? CAMERA_RESET_ICON : id === 'gyro' ? GYRO_ICON : PAUSE_ICON}</span></button>`).join('')}",
      'brush rapid-fire touch button DOM markup',
    );
    code = replaceOnce(
      code,
      '  setHud({ inkLow = false, special = 0, ready = false, activeSp = false, weapon = null, subId = null, specialId = null, ink = 1, subCost = 0.7, subReady = null } = {}) {\n' +
      '    const E = this.els; if (!E) return;\n' +
      '    const pending = this._pendingHud || (this._pendingHud = {});\n' +
      '    pending.inkLow = inkLow; pending.special = special; pending.ready = ready; pending.activeSp = activeSp;\n' +
      '    pending.weapon = weapon; pending.subId = subId; pending.specialId = specialId; pending.ink = ink; pending.subCost = subCost; pending.subReady = subReady;',
      '  setHud({ inkLow = false, special = 0, ready = false, activeSp = false, weapon = null, subId = null, specialId = null, ink = 1, subCost = 0.7, subReady = null, brush = false } = {}) {\n' +
      '    const E = this.els; if (!E) return;\n' +
      '    const pending = this._pendingHud || (this._pendingHud = {});\n' +
      '    pending.inkLow = inkLow; pending.special = special; pending.ready = ready; pending.activeSp = activeSp;\n' +
      '    pending.weapon = weapon; pending.subId = subId; pending.specialId = specialId; pending.ink = ink; pending.subCost = subCost; pending.subReady = subReady; pending.brush = !!brush;\n' +
      '    this._brushEquipped = !!brush;\n' +
      '    this._syncBrushFireVisibility();',
      'brush rapid-fire setHud parameter and visibility sync',
    );
    code = replaceOnce(
      code,
      "    if (ik !== L.ink) { L.ink = ik; E.fire.style.setProperty('--ink', ik.toFixed(2)); }\n" +
      "    const low = !!inkLow;\n" +
      "    if (low !== L.low) { L.low = low; E.fire.classList.toggle('is-low', low); }",
      "    if (ik !== L.ink) { L.ink = ik; E.fire.style.setProperty('--ink', ik.toFixed(2)); E.brushFire?.style.setProperty('--ink', ik.toFixed(2)); }\n" +
      "    const low = !!inkLow;\n" +
      "    if (low !== L.low) { L.low = low; E.fire.classList.toggle('is-low', low); E.brushFire?.classList.toggle('is-low', low); }",
      'brush rapid-fire ink ring and low-ink feedback',
    );
    code = replaceOnce(
      code,
      "  _syncVisible() {\n" +
      "    if (!this.root) return;\n" +
      "    const on = (this.visible && this.owner.lastDevice === 'touch') || this.editing;\n" +
      "    if (on && this._pendingHud) this.setHud(this._pendingHud);\n" +
      "    this.root.classList.toggle('is-active', on);\n" +
      "    this.root.classList.toggle('is-editing', this.editing);\n" +
      "    if (!on) this.resetPointers();\n" +
      "  }",
      "  _syncBrushFireVisibility() {\n" +
      "    const el = this.els?.brushFire;\n" +
      "    if (!el) return;\n" +
      "    const show = !!(this.editing || this._brushEquipped);\n" +
      "    // Runs every frame: write only on a change (an unchanged write still invalidates the button).\n" +
      "    if (el.hidden === show) el.hidden = !show;\n" +
      "    if (el.classList.contains('is-hidden') === show) el.classList.toggle('is-hidden', !show);\n" +
      "    if (!show) {\n" +
      "      if (this.buttons.brushFire) {\n" +
      "        this.buttons.brushFire = false;\n" +
      "        this._cancelled?.add?.('brushFire');\n" +
      "      }\n" +
      "      if (el.classList.contains('is-down')) el.classList.remove('is-down');\n" +
      "      for (const [pid, p] of this._ptr) {\n" +
      "        if (p?.id === 'brushFire') this._ptr.delete(pid);\n" +
      "      }\n" +
      "    }\n" +
      "  }\n" +
      "  _syncVisible() {\n" +
      "    if (!this.root) return;\n" +
      "    const on = (this.visible && this.owner.lastDevice === 'touch') || this.editing;\n" +
      "    if (on && this._pendingHud) this.setHud(this._pendingHud);\n" +
      "    this._syncBrushFireVisibility();\n" +
      "    this.root.classList.toggle('is-active', on);\n" +
      "    this.root.classList.toggle('is-editing', this.editing);\n" +
      "    if (!on) this.resetPointers();\n" +
      "  }",
      'brush rapid-fire visibility sync in _syncVisible',
    );
    code = replaceOnce(
      code,
      "    ja: { stick: '移動スティック', fire: '射撃', jump: 'ジャンプ', squid: 'イカ', sub: 'サブ', special: 'スペシャル', map: 'マップ', cameraReset: 'カメラリセット', gyro: 'ジャイロ', pause: 'ポーズ' },\n" +
      "    en: { stick: 'Move stick', fire: 'Fire', jump: 'Jump', squid: 'Squid', sub: 'Sub', special: 'Special', map: 'Map', cameraReset: 'Camera reset', gyro: 'Gyro', pause: 'Pause' },",
      "    ja: { stick: '移動スティック', fire: '射撃', brushFire: '筆連打', jump: 'ジャンプ', squid: 'イカ', sub: 'サブ', special: 'スペシャル', map: 'マップ', cameraReset: 'カメラリセット', gyro: 'ジャイロ', pause: 'ポーズ' },\n" +
      "    en: { stick: 'Move stick', fire: 'Fire', brushFire: 'Brush swing', jump: 'Jump', squid: 'Squid', sub: 'Sub', special: 'Special', map: 'Map', cameraReset: 'Camera reset', gyro: 'Gyro', pause: 'Pause' },",
      'brush rapid-fire touch layout editor labels',
    );
    code = replaceOnce(
      code,
      "    for (const id of ['fire', 'jump', 'stick', 'squid', 'sub', 'special', 'map', 'cameraReset', 'gyro', 'pause']) {",
      "    for (const id of ['fire', 'brushFire', 'jump', 'stick', 'squid', 'sub', 'special', 'map', 'cameraReset', 'gyro', 'pause']) {",
      'brush rapid-fire touch layout editor select option',
    );
    return code;
  }

  if (rel === 'styles/mobile.css') {
    const css =
      '\n/* Brush rapid-swing button (hold to swing repeatedly without ground roll-paint) */\n' +
      '.iwm-b--brushFire {\n' +
      '  background: var(--iwm-c);\n' +
      '  background: color-mix(in srgb, var(--iwm-c) 68%, rgba(16, 13, 26, .48));\n' +
      '  color: #fff;\n' +
      '  box-shadow: inset 0 0 0 2.5px rgba(255, 255, 255, .9), 0 0 0 2.5px rgba(21, 18, 28, .7), 0 6px 14px rgba(0, 0, 0, .32);\n' +
      '}\n' +
      '.iwm-b--brushFire .iwm-b__ico { width: 64%; height: 64%; }\n' +
      '.iwm-b--brushFire.is-low { animation: iwm-low .55s ease-in-out infinite alternate; }\n' +
      '.iwm-b--brushFire.is-hidden, .iwm-b--brushFire[hidden] { display: none !important; }\n';
    return code + css;
  }

  if (rel === 'src/game/player.js') {
    code = replaceOnce(
      code,
      '      it.fire = false; it.sub = false;',
      '      it.fire = false; it.brushRapid = false; it.sub = false;',
      'clear brushRapid on menu takeover',
    );
    code = replaceOnce(
      code,
      '      this.padMapOpen = false; this.padLook.x = this.padLook.y = 0; this.edgeT = 0;\n' +
      '      it.move.set(0, 0, 0); it.fire = it.jump = it.squid = it.sub = it.special = false;',
      '      this.padMapOpen = false; this.padLook.x = this.padLook.y = 0; this.edgeT = 0;\n' +
      '      it.move.set(0, 0, 0); it.fire = it.brushRapid = it.jump = it.squid = it.sub = it.special = false;',
      'clear brushRapid when controller disabled',
    );
    code = replaceOnce(
      code,
      "    it.fire = inp.mouse.leftPressed || inp.mouse.left || inp.padValue(7) > 0.3 || inp.padPressed.has(7) || !!(touch?.down('fire') || touch?.wasPressed('fire'));",
      "    const brushRapid = !!(touch?.down('brushFire') || touch?.wasPressed('brushFire'));\n" +
      "    it.brushRapid = brushRapid;\n" +
      "    it.fire = inp.mouse.leftPressed || inp.mouse.left || inp.padValue(7) > 0.3 || inp.padPressed.has(7) || !!(touch?.down('fire') || touch?.wasPressed('fire')) || brushRapid;",
      'wire brushFire touch button to intent.brushRapid and intent.fire',
    );
    code = replaceOnce(
      code,
      '    if (this.mapHeld) {\n' +
      '      this.cancelForMapTakeover();\n' +
      '      it.fire = it.sub = false;\n' +
      '    }',
      '    if (this.mapHeld) {\n' +
      '      this.cancelForMapTakeover();\n' +
      '      it.fire = it.brushRapid = it.sub = false;\n' +
      '    }',
      'clear brushRapid while map is held',
    );
    code = replaceOnce(
      code,
      "    const fire = !it.fire && !!inp.holdCancelled?.('fire'), sub = !it.sub && !!inp.holdCancelled?.('sub');",
      "    const fire = !it.fire && !!(inp.holdCancelled?.('fire') || inp.holdCancelled?.('brushFire')), sub = !it.sub && !!inp.holdCancelled?.('sub');",
      'cancel weapon hold when brushFire pointer is cancelled',
    );
    return code;
  }

  if (rel === 'src/game/actor.js') {
    code = replaceOnce(
      code,
      '    this._weaponInput = { fire: false, firePressed: false, sub: false, subReleased: false };   // reused every tick (no per-tick allocation)',
      '    this._weaponInput = { fire: false, firePressed: false, brushRapid: false, sub: false, subReleased: false };   // reused every tick (no per-tick allocation)',
      'Actor weapon input storage with brushRapid flag',
    );
    code = replaceOnce(
      code,
      'if (!isStormHolding(this)) (this._weaponInput.fire = (fire), this._weaponInput.firePressed = (pressed), this._weaponInput.sub = (intent.sub && !isSquid), this._weaponInput.subReleased = (subReleased && !isSquid), this.weaponRunner.update(dt, this._weaponInput))',
      'if (!isStormHolding(this)) (this._weaponInput.fire = (fire), this._weaponInput.firePressed = (pressed), this._weaponInput.brushRapid = !!(intent.brushRapid && !isSquid && this.kidT >= P.emergeDelay), this._weaponInput.sub = (intent.sub && !isSquid), this._weaponInput.subReleased = (subReleased && !isSquid), this.weaponRunner.update(dt, this._weaponInput))',
      'Actor passes brushRapid flag to weaponRunner.update',
    );
    return code;
  }

  return code;
}
