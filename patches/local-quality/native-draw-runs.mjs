// Native stages draw many static meshes back to back whose materials differ
// only in textures and depth offset. Three re-evaluates and re-sends the whole
// material, light and matrix state for each one. When such a mesh directly
// follows another with the same program and equal state, set just those and its
// vertex array, then draw. Any other difference takes Three's own path.
const MAPS = ['map', 'alphaMap', 'normalMap', 'roughnessMap', 'emissiveMap'];
// Stage materials never use these. They bring uniforms of their own, so a
// material with any of them never leads, and cannot equal one without.
const UNSUPPORTED = ['envMap', 'lightMap', 'aoMap', 'bumpMap', 'displacementMap', 'metalnessMap'];
// Everything a source material can change that reaches a uniform or GL state.
// Written out: looking 50 fields up by name was a third of the time this whole
// path takes, and boxed every number on the way.
const equalMaterial = (a, b) =>
  a.opacity === b.opacity && a.roughness === b.roughness && a.metalness === b.metalness && a._alphaTest === b._alphaTest &&
  a.emissiveIntensity === b.emissiveIntensity && a.envMapIntensity === b.envMapIntensity &&
  a.envMap === b.envMap && a.lightMap === b.lightMap && a.aoMap === b.aoMap && a.bumpMap === b.bumpMap &&
  a.displacementMap === b.displacementMap && a.metalnessMap === b.metalnessMap &&
  a.side === b.side && a.transparent === b.transparent && a.blending === b.blending && a.blendSrc === b.blendSrc && a.blendDst === b.blendDst &&
  a.blendEquation === b.blendEquation && a.blendSrcAlpha === b.blendSrcAlpha && a.blendDstAlpha === b.blendDstAlpha &&
  a.blendEquationAlpha === b.blendEquationAlpha && a.blendAlpha === b.blendAlpha &&
  a.depthFunc === b.depthFunc && a.depthTest === b.depthTest && a.depthWrite === b.depthWrite &&
  a.colorWrite === b.colorWrite && a.alphaToCoverage === b.alphaToCoverage && a.premultipliedAlpha === b.premultipliedAlpha &&
  a.stencilWrite === b.stencilWrite && a.dithering === b.dithering && a.wireframe === b.wireframe && a.fog === b.fog &&
  a.toneMapped === b.toneMapped && a.vertexColors === b.vertexColors && a.flatShading === b.flatShading &&
  a.clipShadows === b.clipShadows && a.clipIntersection === b.clipIntersection && a.normalMapType === b.normalMapType &&
  !a.map === !b.map && !a.alphaMap === !b.alphaMap && !a.normalMap === !b.normalMap &&
  !a.roughnessMap === !b.roughnessMap && !a.emissiveMap === !b.emissiveMap;
const equalProps = (a, b) =>
  a.lightsStateVersion === b.lightsStateVersion && a.outputColorSpace === b.outputColorSpace && a.environment === b.environment &&
  a.envMap === b.envMap && a.fog === b.fog && a.toneMapping === b.toneMapping && a.needsLights === b.needsLights &&
  a.numClippingPlanes === b.numClippingPlanes && a.numIntersection === b.numIntersection &&
  a.lightProbeGrid === b.lightProbeGrid && a.receiveShadow === b.receiveShadow;
const STAGE = 'native-source-display'; // group name set by native-render.mjs
const INSTALLED = Symbol.for('inkwave.native-draw-runs.v1');

const sameMatrix = (a, b) => {
  const x = a.elements, y = b.elements;
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
  return true;
};
const plainTransform = t => t.offset.x === 0 && t.offset.y === 0 && t.repeat.x === 1 && t.repeat.y === 1 &&
  t.rotation === 0 && t.matrixAutoUpdate === true;

export function installNativeDrawRuns(renderer) {
  if (!renderer || renderer[INSTALLED]) return renderer?.[INSTALLED] || null;
  const search = globalThis.location?.search;
  if (typeof search === 'string' && new URLSearchParams(search).get('nativePerfDisable')?.split(',').includes('native-draw-runs')) return null;
  const gl = renderer.getContext?.();
  if (!gl || typeof gl.bindVertexArray !== 'function' || typeof renderer.renderBufferDirect !== 'function') return null;
  const draw = renderer.renderBufferDirect, render = renderer.render, setTarget = renderer.setRenderTarget;
  const watched = new WeakSet();
  let records = new WeakMap(), stats = { fast: 0, slow: 0 };
  // `leader` is null or this one record: a leader changes many times a frame.
  const lead = { camera: null, scene: null, material: null, version: 0, object: null, props: null, program: null, epoch: null, vao: null,
    keys: [], units: [], slots: 0 };
  let leader = null, moved = false, enabled = true;

  // Three still believes the leader is bound. Make that true again before it
  // touches any state; otherwise it could skip a bind or edit a wrong array.
  const leave = () => {
    const from = leader; leader = null;
    if (moved) {
      moved = false;
      if (renderer.properties === from.epoch) {
        for (let i = 0; i < from.slots; i++) {
          const texture = from.epoch.get(from.material[from.keys[i]]).__webglTexture;
          if (texture) renderer.state.bindTexture(gl.TEXTURE_2D, texture, gl.TEXTURE0 + from.units[i]);
        }
        gl.bindVertexArray(from.vao);
      }
    }
    from.camera = from.scene = from.material = from.object = from.props = from.program = from.epoch = from.vao = null;
  };

  // Three keeps one vertex array per geometry and program.
  const watch = geometry => {
    watched.add(geometry);
    geometry.addEventListener('dispose', () => records.delete(geometry));
  };
  const binding = (epoch, geometry) => {
    let rec = records.get(geometry);
    if (!rec || rec.epoch !== epoch) {
      if (!watched.has(geometry)) watch(geometry);
      records.set(geometry, rec = { epoch, programs: new WeakMap() });
    }
    return rec.programs;
  };

  const follows = (camera, scene, geometry, material, object, group) => {
    const L = leader, M = L.material;
    if (camera !== L.camera || scene !== L.scene || group !== null || renderer.properties !== L.epoch) return null;
    // Tile culling gives each camera its own index, and a shadow draw binds it to
    // its own program's array: remember the binding of this program only.
    const known = binding(L.epoch, geometry).get(L.program), index = geometry.index;
    if (!known || known.index !== index || known.position !== geometry.attributes.position ||
      known.version !== index.version || object.receiveShadow !== L.object.receiveShadow) return null;
    // The leader's own material may have been edited since it was drawn.
    if (M.version !== L.version || L.epoch.get(M).currentProgram !== L.program) return null;
    if (material !== M) {
      const p = L.epoch.get(material), q = L.props;
      if (p.currentProgram !== L.program || p.__version !== material.version) return null;
      if (!equalProps(p, q) || !equalMaterial(material, M)) return null;
      if (!material.color.equals(M.color) || !material.emissive.equals(M.emissive) || !material.normalScale.equals(M.normalScale) ||
        material.clippingPlanes !== M.clippingPlanes) return null;
      for (let i = 0; i < L.slots; i++) {
        const t = material[L.keys[i]], tp = L.epoch.get(t);
        if (!tp.__webglTexture || tp.__version !== t.version || !plainTransform(t)) return null;
      }
    }
    if (!sameMatrix(object.matrixWorld, L.object.matrixWorld) || !sameMatrix(object.modelViewMatrix, L.object.modelViewMatrix)) return null;
    return known;
  };

  // Writes the record's slots; false: this material cannot lead.
  const slotsOf = (material, program) => {
    for (let i = 0; i < UNSUPPORTED.length; i++) if (material[UNSUPPORTED[i]]) return false;
    const map = program.getUniforms().map;
    let slots = 0;
    for (let i = 0; i < MAPS.length; i++) {
      const key = MAPS[i];
      const texture = material[key];
      if (!texture) continue;
      const unit = map[key]?.cache?.[0];
      if (!Number.isInteger(unit) || !texture.isTexture || texture.isVideoTexture || !plainTransform(texture)) return false;
      lead.keys[slots] = key;
      lead.units[slots++] = unit;
    }
    lead.slots = slots;
    return true;
  };

  const wrapped = function (camera, scene, geometry, material, object, group) {
    const stage = object.parent?.name === STAGE && object.isMesh === true && !object.isSkinnedMesh && !object.isInstancedMesh && !object.isBatchedMesh;
    const eligible = enabled && stage && material === object.material && material.isMeshStandardMaterial === true && !material.isMeshPhysicalMaterial &&
      // Three draws transparent double-sided materials twice and flips `side` in between.
      material.transparent === false && material.wireframe !== true && !!geometry.index;
    if (eligible && leader) {
      const known = follows(camera, scene, geometry, material, object, group);
      if (known) {
        moved = true;
        for (let i = 0; i < leader.slots; i++)
          renderer.state.bindTexture(gl.TEXTURE_2D, leader.epoch.get(material[leader.keys[i]]).__webglTexture, gl.TEXTURE0 + leader.units[i]);
        // Tracked by Three, which sets it again for every draw of its own.
        renderer.state.setPolygonOffset(material.polygonOffset, material.polygonOffsetFactor, material.polygonOffsetUnits);
        gl.bindVertexArray(known.vao);
        const { bytes } = known, range = geometry.drawRange, start = Math.max(0, range.start);
        const count = Math.min(geometry.index.count, range.start + range.count) - start;
        if (count >= 0) {
          gl.drawElements(gl.TRIANGLES, count, bytes === 4 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, start * bytes);
          renderer.info.update(count, gl.TRIANGLES, 1);
        }
        stats.fast++;
        return;
      }
    }
    if (leader) leave();
    draw.call(renderer, camera, scene, geometry, material, object, group);
    if (!stage || !geometry.index) return;
    stats.slow++;
    const epoch = renderer.properties;
    if (!eligible || group !== null) return;
    const props = epoch.get(material), program = props.currentProgram;
    if (!program) return;
    const programs = binding(epoch, geometry), index = geometry.index;
    let known = programs.get(program);
    if (!known) {
      const vao = gl.getParameter(gl.VERTEX_ARRAY_BINDING);
      if (!vao) return;
      programs.set(program, known = { vao, index: null, position: null, version: -1, bytes: 0 });
    }
    if (known.index !== index) {
      known.index = index;
      // The source array is released after upload; the live buffer still knows its width.
      known.bytes = gl.getBufferParameter(gl.ELEMENT_ARRAY_BUFFER, gl.BUFFER_SIZE) / index.count;
    }
    known.position = geometry.attributes.position;
    known.version = index.version;
    if (known.bytes !== 2 && known.bytes !== 4) { programs.delete(program); return; }
    if (!slotsOf(material, program)) return;
    lead.camera = camera; lead.scene = scene; lead.material = material; lead.version = material.version; lead.object = object;
    lead.props = props; lead.program = program; lead.epoch = epoch; lead.vao = known.vao;
    leader = lead;
  };
  renderer.renderBufferDirect = wrapped;
  renderer.render = function (...args) {
    if (leader) leave();
    try { return render.apply(this, args); }
    finally { if (leader) leave(); }
  };
  renderer.setRenderTarget = function (...args) {
    if (leader) leave();
    return setTarget.apply(this, args);
  };
  return renderer[INSTALLED] = { stats, // Draws made while disabled may bind another index to a known array.
    setEnabled(on) { if (leader) leave(); if (enabled !== !!on) records = new WeakMap(); enabled = !!on; } };
}
