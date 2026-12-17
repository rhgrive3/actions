export function adaptNativeEnvOverdrawSource(rel, code, replace) {
  if (rel !== 'src/world/environment.js') return code;
  const patch = (before, after, label) => {
    code = replace(code, before, after, 'native-env-overdraw: ' + label);
  };

  patch(
    '    this.sea.renderOrder = -1;',
    '    this.sea.renderOrder = this._marina ? -1 : 0.5;',
    'defer non-marina sea renderOrder for Early-Z',
  );

  patch(
    '    const on = this._marina;\n' +
    "    if (('MARINA' in this.seaMat.defines) !== on) {",
    '    const on = this._marina;\n' +
    '    if (this.sea) this.sea.renderOrder = on ? -1 : 0.5;\n' +
    "    if (('MARINA' in this.seaMat.defines) !== on) {",
    'sync sea renderOrder on marina toggle',
  );

  patch(
    '  _renderReflection(renderer, scene, camera) {',
    '  prepareReflection(renderer, scene, camera) {\n' +
    '    if (!this._marina || !this.sea?.visible || !renderer || !scene || !camera) return;\n' +
    '    camera.updateMatrixWorld();\n' +
    '    scene.updateMatrixWorld();\n' +
    '    this._renderReflection(renderer, scene, camera);\n' +
    '  }\n\n' +
    '  _renderReflection(renderer, scene, camera) {',
    'add prepareReflection for pre-RenderPass marina planar reflection',
  );

  patch(
    '  _buildDock() {\n' +
    '    const b = this.bounds;',
    '  _buildDock() {\n' +
    '    if (G.level?.native === true) {\n' +
    '      this._runs = [];\n' +
    '      this._mooredSpec = [];\n' +
    '      this.pilings = null;\n' +
    '      this.dockProps = null;\n' +
    '      this.moored = [];\n' +
    '      this._foamShapes = [];\n' +
    '      return;\n' +
    '    }\n' +
    '    const b = this.bounds;',
    'skip legacy dock/pilings/moored generation on native stages',
  );

  patch(
    '    this._marina = this._stageMarina();\n    this.bounds = { ...bounds };',
    '    this._marina = this._stageMarina();\n    this._clearNativeEnvCull?.();\n    this.bounds = { ...bounds };',
    'restore any per-stage native environment culling hooks before stage rebuild',
  );

  patch(
    '  update(dt, camera) {',
    '  update(dt, camera) {\n    if (!this._nativeEnvCullState && G.game?.nativeWorld?.installEnvCull) G.game.nativeWorld.installEnvCull(this);',
    'attach deferred native environment culling after cold-boot Environment construction',
  );

  return code;
}
