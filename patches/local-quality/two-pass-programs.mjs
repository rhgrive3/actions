// Three draws a transparent double-sided material twice, back faces first. It
// flips `side` and marks the material changed before each half, so every such
// draw rebuilds the shader parameters and their long key only to find the same
// two programs again. Hand Three the program of that half when nothing that
// selects a program has changed. Its own checks, uniforms and draws still run.
const BACK = 1, FRONT = 0; // THREE.BackSide, THREE.FrontSide
const INSTALLED = Symbol.for('inkwave.two-pass-programs.v1');
const MAPS = ['map', 'alphaMap', 'lightMap', 'aoMap', 'bumpMap', 'normalMap', 'displacementMap', 'emissiveMap', 'metalnessMap', 'roughnessMap'];
// The rest of what getParameters() reads from a plain standard material.
const FIELDS = ['envMap', 'alphaHash', 'dithering', 'premultipliedAlpha', 'vertexColors', 'flatShading', 'wireframe', 'toneMapped', 'fog',
  'blending', 'alphaToCoverage', 'normalMapType', 'precision', 'extensions', 'glslVersion', 'onBeforeCompile'];
// What getProgram() stored for the program it chose. Three compares these with
// the live scene in setProgram(), so they must belong to this same half.
const PROPS = ['uniforms', 'programs', 'needsLights', 'lightsStateVersion', 'environment', 'envMap', 'envMapRotation', 'fog', 'outputColorSpace',
  'batching', 'batchingColor', 'instancing', 'instancingColor', 'instancingMorph', 'skinning', 'morphTargets', 'morphNormals',
  'morphColors', 'morphTargetsCount', 'numClippingPlanes', 'numIntersection', 'vertexAlphas', 'vertexTangents', 'toneMapping'];

const sameDefines = (a, b) => {
  if (!a || !b) return a === b;
  let n = 0;
  for (const key in a) { if (a[key] !== b[key]) return false; n++; }
  for (const key in b) n--;
  return n === 0;
};

export function installTwoPassPrograms(renderer) {
  if (!renderer || renderer[INSTALLED]) return renderer?.[INSTALLED] || null;
  const search = globalThis.location?.search;
  if (typeof search === 'string' && new URLSearchParams(search).get('nativePerfDisable')?.split(',').includes('two-pass-programs')) return null;
  if (typeof renderer.renderBufferDirect !== 'function' || typeof renderer.properties?.get !== 'function') return null;
  const draw = renderer.renderBufferDirect, records = new WeakMap(), stats = { reused: 0, rebuilt: 0 };
  let enabled = true;
  const reversed = () => renderer.state?.buffers?.depth?.getReversed?.();

  const capture = (props, material, geometry, scene, key) => {
    const maps = [], fields = FIELDS.map(name => material[name]), stored = PROPS.map(name => props[name]);
    for (const name of MAPS) { const t = material[name]; maps.push(t, t?.channel, t?.format, t?.colorSpace); }
    return { program: props.currentProgram, list: props.uniformsList, key, maps, fields, stored, defines: { ...material.defines },
      alphaTest: material.alphaTest > 0, grid: !!props.lightProbeGrid, normal: !!geometry.attributes.normal, position: !!geometry.attributes.position,
      fog: scene.fog, environment: scene.environment, colorSpace: renderer.outputColorSpace,
      shadows: renderer.shadowMap?.enabled, shadowType: renderer.shadowMap?.type, reversed: reversed() };
  };
  const matches = (k, props, material, geometry, scene, key) => {
    if (k.key !== key || k.alphaTest !== material.alphaTest > 0 || k.grid !== !!props.lightProbeGrid ||
      k.normal !== !!geometry.attributes.normal || k.position !== !!geometry.attributes.position ||
      k.fog !== scene.fog || k.environment !== scene.environment || k.colorSpace !== renderer.outputColorSpace ||
      k.shadows !== renderer.shadowMap?.enabled || k.shadowType !== renderer.shadowMap?.type || k.reversed !== reversed()) return false;
    for (let i = 0; i < FIELDS.length; i++) if (k.fields[i] !== material[FIELDS[i]]) return false;
    for (let i = 0; i < PROPS.length; i++) if (k.stored[i] !== props[PROPS[i]]) return false;
    for (let i = 0, j = 0; i < MAPS.length; i++) {
      const t = material[MAPS[i]];
      if (k.maps[j++] !== t || k.maps[j++] !== t?.channel || k.maps[j++] !== t?.format || k.maps[j++] !== t?.colorSpace) return false;
    }
    return sameDefines(k.defines, material.defines);
  };

  renderer.renderBufferDirect = function (camera, scene, geometry, material, object, group) {
    const side = material.side;
    if (!enabled || material.transparent !== true || side !== BACK && side !== FRONT || material.forceSinglePass !== false ||
      material.isMeshStandardMaterial !== true || material.isMeshPhysicalMaterial || object.isMesh !== true || scene?.isScene !== true)
      return draw.call(this, camera, scene, geometry, material, object, group);
    const epoch = renderer.properties, props = epoch.get(material), version = material.version;
    // An ordinary one-sided material is drawn without being marked changed.
    if (props.__version === version) return draw.call(this, camera, scene, geometry, material, object, group);
    let rec = records.get(material);
    // Exactly one mark since the opposite half: nobody else edited the material.
    if (!rec || rec.epoch !== epoch || rec.version !== version - 1 || rec.side === side)
      records.set(material, rec = { epoch, version, side, back: null, front: null });
    const half = side === BACK ? 'back' : 'front', known = rec[half], key = material.customProgramCacheKey();
    const reuse = known !== null && matches(known, props, material, geometry, scene, key);
    if (reuse) {
      props.__version = version;
      props.currentProgram = known.program;
      props.uniformsList = known.list;
      stats.reused++;
    } else stats.rebuilt++;
    rec.version = version;
    rec.side = side;
    draw.call(this, camera, scene, geometry, material, object, group);
    // Three may still have chosen another program, for example for new lights.
    if (!reuse || props.currentProgram !== known.program || props.uniformsList !== known.list)
      rec[half] = props.currentProgram && props.uniformsList ? capture(props, material, geometry, scene, key) : null;
  };
  return renderer[INSTALLED] = { stats, setEnabled(on) { enabled = !!on; } };
}
