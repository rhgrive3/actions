// Build-time adapter fixing screen jitter/glitches when opening and closing the battle map:
// 1. Fixes the `want > this.mapK` sawtooth oscillation bug in CameraRig.update: when mapOpen
//    was true and mapK reached 1, `1 > 1` evaluated false and subtracted `dt / 0.34` on the
//    next frame, making mapK bounce between 1.0 and ~0.90-0.95 (20Hz camera/FOV/fog/pin jitter).
// 2. Raises camera.near smoothly during the high-altitude overhead diorama (d = 150-450m)
//    so 24-bit depth buffer precision stays sub-centimeter instead of 2.5-6.4cm (eliminating
//    Z-fighting flicker across ink, decals, grates, and waterlines), while keeping gameCam.near
//    unchanged at baseNear (0.15) and restoring camera.near cleanly on close.
// 3. Resets all HUD map-expanded state (L.mapExp, _mapT, _mapV, .is-expanded, .is-mapopen,
//    pointerEvents) when `show` turns false (e.g. closing map with minimap setting OFF), and
//    clamps _updMap spring dt to finite [0, 0.05] to prevent stale-state or NaN jitter.

export function adaptMapOpenStability(rel, code, replaceOnce) {
  if (rel === 'src/game/cameraRig.js') {
    code = replaceOnce(
      code,
      '    // gameplay view, captured before the diorama touches the rendered camera\n' +
      '    const gc = this.gameCam;\n' +
      '    gc.position.copy(cam.position); gc.quaternion.copy(cam.quaternion);\n' +
      '    const projectionDirty = gc.fov !== fov || gc.aspect !== cam.aspect || gc.near !== cam.near || gc.far !== cam.far;\n' +
      '    gc.fov = fov; gc.aspect = cam.aspect; gc.near = cam.near; gc.far = cam.far;',
      '    const baseNear = this._baseNear ?? (this._baseNear = cam.near);\n' +
      '    let near = baseNear;\n' +
      '    // gameplay view, captured before the diorama touches the rendered camera\n' +
      '    const gc = this.gameCam;\n' +
      '    gc.position.copy(cam.position); gc.quaternion.copy(cam.quaternion);\n' +
      '    const projectionDirty = gc.fov !== fov || gc.aspect !== cam.aspect || gc.near !== baseNear || gc.far !== cam.far;\n' +
      '    gc.fov = fov; gc.aspect = cam.aspect; gc.near = baseNear; gc.far = cam.far;',
      'preserve baseNear for gameCam before diorama near-plane ramp',
    );
    code = replaceOnce(
      code,
      '    this.mapK = want > this.mapK ? Math.min(1, this.mapK + dt / 0.42) : Math.max(0, this.mapK - dt / 0.34);',
      '    this.mapK = want ? Math.min(1, this.mapK + dt / 0.42) : Math.max(0, this.mapK - dt / 0.34);',
      'prevent mapK sawtooth oscillation at mapK === 1 while mapOpen is true',
    );
    code = replaceOnce(
      code,
      '      fov = lerp(fov, DIO_FOV, e);\n' +
      '    }\n' +
      '    if (cam.fov !== fov) { cam.fov = fov; cam.updateProjectionMatrix(); }',
      '      fov = lerp(fov, DIO_FOV, e);\n' +
      '      near = lerp(baseNear, clamp((D.d || 150) * 0.02, 1, 4), e);\n' +
      '    }\n' +
      '    if (cam.fov !== fov || cam.near !== near) { cam.fov = fov; cam.near = near; cam.updateProjectionMatrix(); }',
      'smooth diorama near-plane ramp to eliminate overhead Z-fighting',
    );
    return code;
  }

  if (rel === 'src/ui/hud.js') {
    code = replaceOnce(
      code,
      "    if (show !== L.mapShow) { L.mapShow = show; this.map.style.display = show ? '' : 'none'; if (!show) { this.mapDim.classList.remove('is-on'); M.open = false; } }",
      "    if (show !== L.mapShow) { L.mapShow = show; this.map.style.display = show ? '' : 'none'; if (!show) { L.mapExp = 0; this._mapT = 0; this._mapV = 0; this.mapDim.classList.remove('is-on'); this.map.classList.remove('is-expanded'); this.el.classList.remove('is-mapopen'); this.map.style.pointerEvents = ''; M.open = false; } }",
      'reset HUD map-expanded classes and spring state when minimap hides',
    );
    code = replaceOnce(
      code,
      '    const k = 190, c = 21;\n' +
      '    const a = k * (target - this._mapT) - c * this._mapV;\n' +
      '    this._mapV += a * Math.min(dt, 0.05); this._mapT += this._mapV * Math.min(dt, 0.05);',
      '    const k = 190, c = 21;\n' +
      '    const stepDt = Math.max(0, Math.min(Number.isFinite(dt) ? dt : 0, 0.05));\n' +
      '    const a = k * (target - this._mapT) - c * this._mapV;\n' +
      '    this._mapV += a * stepDt; this._mapT += this._mapV * stepDt;',
      'guard _updMap spring dt against non-finite or negative values',
    );
    return code;
  }

  return code;
}
