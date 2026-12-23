export function adaptNativeEnvOverdrawSource(rel, code, replace) {
  if (rel === 'vendor/three/build/three.module.js') {
    const reset = '\t\tthis.resetState = function () {\n\n' +
      '\t\t\t_currentActiveCubeFace = 0;\n\t\t\t_currentActiveMipmapLevel = 0;\n\t\t\t_currentRenderTarget = null;\n\n' +
      '\t\t\tstate.reset();\n\t\t\tbindingStates.reset();\n\n\t\t};';
    return replace(code, reset, reset + `

		// The owned planar pass has a non-null target and XR disabled, so
		// this renderer updates the scene before its first draw hook. Unknown
		// render/target hooks or nodes can observe matrices earlier and need
		// the caller's original explicit scene update.
		const {
			render: iwPlanarRender, getRenderTarget: iwPlanarGetTarget,
			setRenderTarget: iwPlanarSetTarget, clear: iwPlanarClear,
			getClearColor: iwPlanarGetColor, getClearAlpha: iwPlanarGetAlpha,
			setClearColor: iwPlanarSetColor,
		} = this;
		let iwPlanarPrivateTrackingRender = null;
		this._iwRegisterPrivateTrackingRender = function (native, wrapped) {
			// The in-tree tracking wrapper delegates first and draws its overlay
			// only after stock render, with the main scene and camera. Trust only
			// that exact function directly over this instance's original render.
			if (this === _this && iwPlanarPrivateTrackingRender === null &&
				native === iwPlanarRender && typeof wrapped === 'function' && this.render === wrapped) {
				iwPlanarPrivateTrackingRender = wrapped;
			}
		};
		this._iwUpdatesPlanarReflectionWorld = function () {
			return this === _this && _isContextLost === false && _nodesHandler === null &&
				(this.render === iwPlanarRender || (iwPlanarPrivateTrackingRender !== null &&
					this.render === iwPlanarPrivateTrackingRender)) && this.getRenderTarget === iwPlanarGetTarget &&
				this.setRenderTarget === iwPlanarSetTarget && this.clear === iwPlanarClear &&
				this.getClearColor === iwPlanarGetColor && this.getClearAlpha === iwPlanarGetAlpha &&
				this.setClearColor === iwPlanarSetColor;
		};`, 'native-env-overdraw: certify stock WebGL reflection update ordering');
  }
  if (rel !== 'src/world/environment.js') return code;
  const patch = (before, after, label) => {
    code = replace(code, before, after, 'native-env-overdraw: ' + label);
  };

  patch(
    'export class Environment {',
    `function iwNativeReflectionMatrixEnabled() {
  if (typeof location === 'undefined' || typeof URLSearchParams !== 'function') return false;
  const values = new URLSearchParams(location.search).getAll('nativeReflectionMatrix');
  return values.length === 1 && values[0] === '1';
}
export class Environment {`,
    'fail closed unless the reflection matrix experiment was explicitly requested',
  );

  patch(
    '    this.renderer = renderer;',
    '    this.renderer = renderer;\n    this._iwNativeReflectionMatrix = iwNativeReflectionMatrixEnabled();',
    'read the reflection matrix experiment once at construction',
  );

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
    '    const sea = this.sea, root = sea.parent;\n' +
    '    // Standard marina hierarchy: refresh the tiny sea path for visibility; the\n' +
    '    // scene traversal is only needed once reflection admission succeeds.\n' +
    '    if (root?.parent === scene && scene.matrixAutoUpdate && scene.matrixWorldAutoUpdate && root.matrixAutoUpdate && sea.matrixAutoUpdate) {\n' +
    '      sea.updateWorldMatrix(true, false);\n' +
    '      this._renderReflection(renderer, scene, camera, true);\n' +
    '    } else {\n' +
    '      scene.updateMatrixWorld();\n' +
    '      this._renderReflection(renderer, scene, camera);\n' +
    '    }\n' +
    '  }\n\n' +
    '  _renderReflection(renderer, scene, camera, deferredWorldUpdate = false) {',
    'add prepareReflection for pre-RenderPass marina planar reflection',
  );
  patch(
    '    const rt = this._reflRT, rc = this._reflCam;',
    '    // The stock renderer refreshes this same scene before its draw hooks.\n' +
    '    // Keep the original synchronization for wrapped/manual rendering.\n' +
    '    if (deferredWorldUpdate && !(this._iwNativeReflectionMatrix === true && renderer === this.renderer && scene === this.scene &&\n' +
    '        scene.isScene === true && scene.parent === null && scene.matrixWorldAutoUpdate === true &&\n' +
    '        scene._iwComposerPass !== true && scene.updateMatrixWorld === THREE.Scene.prototype.updateMatrixWorld &&\n' +
    '        renderer._iwUpdatesPlanarReflectionWorld?.() === true)) scene.updateMatrixWorld();\n' +
    '    const rt = this._reflRT, rc = this._reflCam;',
    'reuse the native scene update only on the owned pre-RenderPass reflection',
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
    '    this._marina = this._stageMarina();\n    this._clearNativeEnvCull?.();\n    this._clearNativeEnvProfile?.();\n    this._chunkTreesByIsland?.();\n    this.bounds = { ...bounds };',
    'restore per-stage native environment hooks and chunk trees before stage rebuild',
  );

  patch(
    '  update(dt, camera) {',
    '  _chunkTreesByIsland() {\n' +
    '    if (this._treeChunks || !this.trees || !this.trees.isInstancedMesh || !this.trees.count) return this._treeChunks || null;\n' +
    '    const src = this.trees;\n' +
    '    const count = src.count;\n' +
    '    const centers = [\n' +
    '      [-639.61, 22.34],   // Trees:0 a=178 d=640 (60)\n' +
    '      [-167.76, -248.71], // Trees:1 a=236 d=300 (14)\n' +
    '      [235.0, -407.03],   // Trees:2 a=300 d=470 (22)\n' +
    '      [-75.34, 1077.37],  // Trees:3 a=94  d=1080 (26)\n' +
    '      [-891.01, 453.99],  // Trees:4 a=153 d=1000 (30)\n' +
    '    ];\n' +
    '    const buckets = centers.map(() => []);\n' +
    '    const mArr = src.instanceMatrix.array;\n' +
    '    for (let i = 0; i < count; i++) {\n' +
    '      const x = mArr[i * 16 + 12], z = mArr[i * 16 + 14];\n' +
    '      let best = 0, bestD = Infinity;\n' +
    '      for (let c = 0; c < centers.length; c++) {\n' +
    '        const dx = x - centers[c][0], dz = z - centers[c][1], d2 = dx * dx + dz * dz;\n' +
    '        if (d2 < bestD) { bestD = d2; best = c; }\n' +
    '      }\n' +
    '      buckets[best].push(i);\n' +
    '    }\n' +
    '    const chunks = [];\n' +
    '    const tmpMat = new THREE.Matrix4();\n' +
    '    const tmpCol = new THREE.Color();\n' +
    '    const hasCol = !!src.instanceColor;\n' +
    '    for (let b = 0; b < buckets.length; b++) {\n' +
    '      const list = buckets[b];\n' +
    '      if (!list.length) continue;\n' +
    '      const chunk = new THREE.InstancedMesh(src.geometry, src.material, list.length);\n' +
    "      chunk.name = 'Trees:' + b;\n" +
    '      chunk.renderOrder = src.renderOrder;\n' +
    '      for (let j = 0; j < list.length; j++) {\n' +
    '        const idx = list[j];\n' +
    '        src.getMatrixAt(idx, tmpMat);\n' +
    '        chunk.setMatrixAt(j, tmpMat);\n' +
    '        if (hasCol) { src.getColorAt(idx, tmpCol); chunk.setColorAt(j, tmpCol); }\n' +
    '      }\n' +
    '      chunk.instanceMatrix.needsUpdate = true;\n' +
    '      if (chunk.instanceColor) chunk.instanceColor.needsUpdate = true;\n' +
    '      chunk.computeBoundingSphere();\n' +
    '      if (chunk.boundingSphere) chunk.boundingSphere.radius += Math.max(1e-4, chunk.boundingSphere.radius * 1e-6);\n' +
    '      chunk.frustumCulled = true;\n' +
    '      src.add(chunk);\n' +
    '      chunks.push(chunk);\n' +
    '    }\n' +
    '    if (chunks.length) {\n' +
    '      src.count = 0;\n' +
    '      src.frustumCulled = false;\n' +
    '    }\n' +
    '    this._treeChunks = chunks;\n' +
    '    return chunks;\n' +
    '  }\n\n' +
    '  update(dt, camera) {\n' +
    '    if (!this._treeChunks && this.trees) this._chunkTreesByIsland?.();\n' +
    '    if (!this._nativeEnvProfileState && G.game?.nativeWorld?.applyEnvProfile) G.game.nativeWorld.applyEnvProfile(this);\n' +
    '    if (!this._nativeEnvCullState && G.game?.nativeWorld?.installEnvCull) G.game.nativeWorld.installEnvCull(this);',
    'add lazy per-island Trees spatial chunking and deferred native env profile/cull attachment',
  );

  // Visibility-gate _animate() loops so hidden life meshes skip CPU math & GPU instanceMatrix uploads.
  patch(
    '    // sailboats circle the bay slowly\n' +
    '    for (let i = 0; i < this.sailboats.length; i++) {',
    '    // sailboats circle the bay slowly\n' +
    '    if (this.sailInst?.visible !== false) {\n' +
    '    for (let i = 0; i < this.sailboats.length; i++) {',
    'visibility-gate sailboats animation start',
  );
  patch(
    '    this.sailInst.instanceMatrix.needsUpdate = true;\n' +
    '    // buoys bob and tilt\n' +
    '    for (let i = 0; i < this.buoys.length; i++) {',
    '    this.sailInst.instanceMatrix.needsUpdate = true;\n' +
    '    }\n' +
    '    if (this.buoyInst?.visible !== false) {\n' +
    '    // buoys bob and tilt\n' +
    '    for (let i = 0; i < this.buoys.length; i++) {',
    'visibility-gate sailboats end and buoys start',
  );
  patch(
    '    this.buoyInst.instanceMatrix.needsUpdate = true;\n' +
    '    // gulls circle + bank\n' +
    '    for (let i = 0; i < this.gulls.length; i++) {',
    '    this.buoyInst.instanceMatrix.needsUpdate = true;\n' +
    '    }\n' +
    '    // gulls circle + bank\n' +
    '    if (this.gullInst?.visible !== false) {\n' +
    '    for (let i = 0; i < this.gulls.length; i++) {',
    'visibility-gate buoys end and gulls start',
  );
  patch(
    '    this.gullInst.instanceMatrix.needsUpdate = true;\n' +
    '    // ferris wheel + lighthouse beam\n' +
    '    this.ferris.rotation.z = t * 0.045;\n' +
    '    this.lhBeam.rotation.y = t * 0.55;',
    '    this.gullInst.instanceMatrix.needsUpdate = true;\n' +
    '    }\n' +
    '    // ferris wheel + lighthouse beam\n' +
    '    if (this.ferris?.visible !== false) this.ferris.rotation.z = t * 0.045;\n' +
    '    if (this.lhBeam?.visible !== false) this.lhBeam.rotation.y = t * 0.55;',
    'visibility-gate gulls end and ferris/lighthouse rotation',
  );

  return code;
}
