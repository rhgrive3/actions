// Native stages draw many static meshes back to back whose materials differ
// only in textures and depth offset. Three re-evaluates and re-sends the whole
// material, light and matrix state for each one. When such a mesh directly
// follows another with the same program and equal state, set just those and its
// vertex array, then draw. Any other difference takes Three's own path.
const MAPS = ['map', 'alphaMap', 'normalMap', 'roughnessMap', 'emissiveMap'];
// Everything a source material can change that reaches a uniform or GL state.
const EQUAL = ['opacity', 'roughness', 'metalness', '_alphaTest', 'emissiveIntensity', 'envMapIntensity', 'envMap',
  'lightMap', 'aoMap', 'bumpMap', 'displacementMap', 'metalnessMap', 'side', 'transparent', 'blending', 'blendSrc', 'blendDst',
  'blendEquation', 'blendSrcAlpha', 'blendDstAlpha', 'blendEquationAlpha', 'blendAlpha', 'depthFunc', 'depthTest', 'depthWrite',
  'colorWrite', 'alphaToCoverage', 'premultipliedAlpha', 'stencilWrite',
  'dithering', 'wireframe', 'fog', 'toneMapped', 'vertexColors', 'flatShading', 'clipShadows', 'clipIntersection', 'normalMapType'];
const PROPS = ['lightsStateVersion', 'outputColorSpace', 'environment', 'envMap', 'fog', 'toneMapping', 'needsLights',
  'numClippingPlanes', 'numIntersection', 'lightProbeGrid', 'receiveShadow'];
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
  const records = new WeakMap(), stats = { fast: 0, slow: 0 };
  let leader = null, moved = false, enabled = true;

  // Three still believes the leader is bound. Make that true again before it
  // touches any state; otherwise it could skip a bind or edit a wrong array.
  const leave = () => {
    const from = leader; leader = null;
    if (!moved) return;
    moved = false;
    if (renderer.properties !== from.epoch) return;
    for (let i = 0; i < from.slots.length; i++) {
      const [key, unit] = from.slots[i], texture = from.epoch.get(from.material[key]).__webglTexture;
      if (texture) renderer.state.bindTexture(gl.TEXTURE_2D, texture, gl.TEXTURE0 + unit);
    }
    gl.bindVertexArray(from.vao);
  };

  const follows = (camera, scene, geometry, material, object, group) => {
    const L = leader, M = L.material;
    if (camera !== L.camera || scene !== L.scene || group !== null || renderer.properties !== L.epoch) return null;
    const rec = records.get(geometry), index = geometry.index;
    if (!rec || rec.epoch !== L.epoch || rec.index !== index || rec.position !== geometry.attributes.position ||
      rec.version !== index.version || object.receiveShadow !== L.object.receiveShadow) return null;
    const vao = rec.vaos.get(L.program);
    if (!vao) return null;
    // The leader's own material may have been edited since it was drawn.
    if (M.version !== L.version || L.epoch.get(M).currentProgram !== L.program) return null;
    if (material !== M) {
      const p = L.epoch.get(material), q = L.props;
      if (p.currentProgram !== L.program || p.__version !== material.version) return null;
      for (let i = 0; i < PROPS.length; i++) if (p[PROPS[i]] !== q[PROPS[i]]) return null;
      for (let i = 0; i < EQUAL.length; i++) if (material[EQUAL[i]] !== M[EQUAL[i]]) return null;
      if (!material.color.equals(M.color) || !material.emissive.equals(M.emissive) || !material.normalScale.equals(M.normalScale) ||
        material.clippingPlanes !== M.clippingPlanes) return null;
      for (let i = 0; i < MAPS.length; i++) if (!material[MAPS[i]] !== !M[MAPS[i]]) return null;
      for (let i = 0; i < L.slots.length; i++) {
        const t = material[L.slots[i][0]], tp = L.epoch.get(t);
        if (!tp.__webglTexture || tp.__version !== t.version || !plainTransform(t)) return null;
      }
    }
    if (!sameMatrix(object.matrixWorld, L.object.matrixWorld) || !sameMatrix(object.modelViewMatrix, L.object.modelViewMatrix)) return null;
    return vao;
  };

  const slotsOf = (material, program) => {
    const map = program.getUniforms().map, slots = [];
    for (const key of MAPS) {
      const texture = material[key];
      if (!texture) continue;
      const unit = map[key]?.cache?.[0];
      if (!Number.isInteger(unit) || !texture.isTexture || texture.isVideoTexture || !plainTransform(texture)) return null;
      slots.push([key, unit]);
    }
    return slots;
  };

  const wrapped = function (camera, scene, geometry, material, object, group) {
    const stage = object.parent?.name === STAGE && object.isMesh === true && !object.isSkinnedMesh && !object.isInstancedMesh && !object.isBatchedMesh;
    const eligible = enabled && stage && material === object.material && material.isMeshStandardMaterial === true &&
      // Three draws transparent double-sided materials twice and flips `side` in between.
      material.transparent === false && !!geometry.index;
    if (eligible && leader) {
      const vao = follows(camera, scene, geometry, material, object, group);
      if (vao) {
        moved = true;
        for (let i = 0; i < leader.slots.length; i++) {
          const slot = leader.slots[i];
          renderer.state.bindTexture(gl.TEXTURE_2D, leader.epoch.get(material[slot[0]]).__webglTexture, gl.TEXTURE0 + slot[1]);
        }
        // Tracked by Three, which sets it again for every draw of its own.
        renderer.state.setPolygonOffset(material.polygonOffset, material.polygonOffsetFactor, material.polygonOffsetUnits);
        gl.bindVertexArray(vao);
        const { bytes } = records.get(geometry), range = geometry.drawRange, start = Math.max(0, range.start);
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
    let rec = records.get(geometry);
    if (!rec || rec.epoch !== epoch || rec.index !== geometry.index || rec.position !== geometry.attributes.position) {
      if (!rec) geometry.addEventListener('dispose', () => records.delete(geometry));
      records.set(geometry, rec = { epoch, index: geometry.index, position: geometry.attributes.position, version: -1, bytes: 0, vaos: new WeakMap() });
    }
    rec.version = geometry.index.version;
    if (!eligible || group !== null) return;
    const props = epoch.get(material), program = props.currentProgram;
    if (!program) return;
    let vao = rec.vaos.get(program);
    if (!vao) {
      vao = gl.getParameter(gl.VERTEX_ARRAY_BINDING);
      if (!vao) return;
      // The source array is released after upload; the live buffer still knows its width.
      rec.bytes ||= gl.getBufferParameter(gl.ELEMENT_ARRAY_BUFFER, gl.BUFFER_SIZE) / geometry.index.count;
      if (rec.bytes !== 2 && rec.bytes !== 4) return;
      rec.vaos.set(program, vao);
    }
    const slots = slotsOf(material, program);
    if (slots) leader = { camera, scene, material, version: material.version, object, props, program, epoch, vao, slots };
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
  return renderer[INSTALLED] = { stats, setEnabled(on) { if (leader) leave(); enabled = !!on; } };
}
