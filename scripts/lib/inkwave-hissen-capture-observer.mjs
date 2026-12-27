// Serialized QA-only observer. Delegates native submissions once; never hides
// objects, changes instance data, advances clocks, or changes render budgets.
export function installHissenCaptureObserver(engine, THREE, viewport) {
  if (!engine?.isInkVolumes || typeof engine.begin !== 'function' || typeof engine.submitComposite !== 'function')
    throw Error('Hissen observation requires the native volume owner');
  const originalBegin = engine.begin, originalSubmit = engine.submitComposite;
  const descriptors = Object.fromEntries(['begin', 'submitComposite'].map(key => [key, Object.getOwnPropertyDescriptor(engine, key)]));
  for (const descriptor of Object.values(descriptors)) {
    if ((descriptor && (!Object.hasOwn(descriptor, 'value') || !descriptor.writable)) || (!descriptor && !Object.isExtensible(engine)))
      throw Error('Hissen observation requires replaceable native methods');
  }
  let records = [], restored = false;
  // The game drops a shape's CPU arrays once they are uploaded. Read the exact
  // uploaded vertices and indices back from the buffers its own draw has bound.
  const uploaded = new WeakMap(), waiting = new Map();
  const released = geometry => [geometry.getAttribute('position'), geometry.getIndex()].some(a => a && !a.array && !uploaded.has(a));
  function readUploaded(renderer, geometry) {
    const gl = renderer.getContext(), positions = geometry.getAttribute('position'), index = geometry.getIndex();
    const location = gl.getAttribLocation(gl.getParameter(gl.CURRENT_PROGRAM), 'position');
    if (location < 0) return false;
    if (gl.getVertexAttrib(location, gl.VERTEX_ATTRIB_ARRAY_TYPE) !== gl.FLOAT || gl.getVertexAttrib(location, gl.VERTEX_ATTRIB_ARRAY_SIZE) !== 3 || positions.itemSize !== 3)
      throw Error('Hissen observed positions are not three floats');
    const buffer = gl.getVertexAttrib(location, gl.VERTEX_ATTRIB_ARRAY_BUFFER_BINDING), previous = gl.getParameter(gl.ARRAY_BUFFER_BINDING);
    const vertices = new Float32Array(positions.count * 3);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    const vertexBytes = gl.getBufferParameter(gl.ARRAY_BUFFER, gl.BUFFER_SIZE);
    if (vertexBytes === vertices.byteLength) gl.getBufferSubData(gl.ARRAY_BUFFER, 0, vertices);
    gl.bindBuffer(gl.ARRAY_BUFFER, previous);
    const indexBytes = gl.getBufferParameter(gl.ELEMENT_ARRAY_BUFFER, gl.BUFFER_SIZE), Type = { 2: Uint16Array, 4: Uint32Array }[indexBytes / index.count];
    if (vertexBytes !== vertices.byteLength || !Type) throw Error('Hissen observed buffers do not match their geometry');
    const indices = new Type(index.count);
    gl.getBufferSubData(gl.ELEMENT_ARRAY_BUFFER, 0, indices);
    uploaded.set(positions, new THREE.BufferAttribute(vertices, 3)); uploaded.set(index, new THREE.BufferAttribute(indices, 1));
    return true;
  }
  function unwatch(mesh) {
    const { own, hook } = waiting.get(mesh); waiting.delete(mesh);
    if (mesh.onAfterRender !== hook) throw Error('Hissen observed draw callback changed owner');
    if (own) Object.defineProperty(mesh, 'onAfterRender', own); else delete mesh.onAfterRender;
  }
  function watchDraw(mesh) {
    if (!mesh || waiting.has(mesh)) return;
    const native = mesh.onAfterRender, own = Object.getOwnPropertyDescriptor(mesh, 'onAfterRender');
    const hook = function (renderer, ...args) {
      const value = native.call(this, renderer, ...args);
      if (!released(mesh.geometry) || readUploaded(renderer, mesh.geometry)) unwatch(mesh);
      return value;
    };
    waiting.set(mesh, { own, hook });
    Object.defineProperty(mesh, 'onAfterRender', { value: hook, writable: true, configurable: true, enumerable: true });
  }
  const actorOf = p => p?.catalog?.r?.sourceActor || p?.s3Weapon?.sourceActor;
  function begin(...args) { records = []; return originalBegin.apply(this, args); }
  function submit(source, ...args) {
    const observe = !this.measureOnly && actorOf(source) === 'WeaponSlosherDiffusion';
    const before = observe ? new Map(this.activeBatches.map(batch => [batch, batch.n])) : null;
    const value = originalSubmit.call(this, source, ...args);
    if (observe) for (const batch of this.activeBatches) {
      const first = before.get(batch) || 0;
      if (first < batch.n) { watchDraw(batch.mesh); watchDraw(batch.fringe); }
      for (let slot = first; slot < batch.n; slot++) records.push({ batch, slot,
        source: { wid: source.wid, seed: source.seed, age: source.age,
          unit: source.catalog?.descriptor?.unit ?? null, index: source.catalog?.index ?? null,
          pos: source.pos.toArray(), velocity: source.vel.toArray() } });
    }
    return value;
  }
  const install = (key, value) => Object.defineProperty(engine, key,
    descriptors[key] ? { ...descriptors[key], value } : { value, writable: true, configurable: true, enumerable: true });
  install('begin', begin); install('submitComposite', submit);
  const visible = mesh => {
    for (let node = mesh; node; node = node.parent) if (node.visible === false) return false;
    return true;
  };
  function snapshot(camera) {
    const matrix = new THREE.Matrix4(), world = new THREE.Matrix4(), point = new THREE.Vector3();
    const draws = [];
    for (const { batch, slot, source } of records) for (const [pass, mesh] of [['opaque', batch.mesh], ['fringe', batch.fringe]]) {
      if (!mesh || slot >= mesh.count || !visible(mesh)) continue;
      const geometry = mesh.geometry, readable = a => a?.array ? a : uploaded.get(a);
      const positions = readable(geometry.getAttribute('position')), index = readable(geometry.getIndex());
      if (!positions || !index) throw Error('Hissen observed draw has no indexed geometry');
      mesh.getMatrixAt(slot, matrix); world.multiplyMatrices(mesh.matrixWorld, matrix);
      const start = geometry.drawRange.start, count = Math.min(index.count - start, geometry.drawRange.count);
      const used = new Set(), bounds = [Infinity, Infinity, -Infinity, -Infinity];
      let minimumDepth = Infinity, maximumDepth = -Infinity;
      for (let i = start; i < start + count; i++) {
        const vertex = index.getX(i); if (used.has(vertex)) continue; used.add(vertex);
        point.fromBufferAttribute(positions, vertex).applyMatrix4(world).project(camera);
        const x = (point.x + 1) * viewport.width / 2, y = (1 - point.y) * viewport.height / 2;
        if (![x, y, point.z].every(Number.isFinite)) throw Error('Hissen observed projection is non-finite');
        bounds[0] = Math.min(bounds[0], x); bounds[1] = Math.min(bounds[1], y);
        bounds[2] = Math.max(bounds[2], x); bounds[3] = Math.max(bounds[3], y);
        minimumDepth = Math.min(minimumDepth, point.z); maximumDepth = Math.max(maximumDepth, point.z);
      }
      if (!used.size) continue;
      draws.push({ source, pass, mesh: mesh.name, slot, instanceMatrix: matrix.toArray(), meshMatrixWorld: mesh.matrixWorld.toArray(),
        indexedVertices: used.size, triangles: count / 3, projectedGeometryBounds: bounds,
        projectedDepth: [minimumDepth, maximumDepth],
        boundsKind: 'indexed-geometry envelope, not alpha/depth-tested visible pixel silhouette' });
    }
    return { protocol: 1, mode: 'passive-native-visible-draw-observation', viewport: { ...viewport },
      camera: { matrixWorld: camera.matrixWorld.toArray(), projection: camera.projectionMatrix.toArray(),
        fov: camera.fov, aspect: camera.aspect }, loadedAssets: [...engine.assets.keys()],
      metrics: { ...engine.metrics }, draws };
  }
  return { snapshot, restore() {
    if (!restored) {
      if (engine.begin !== begin || engine.submitComposite !== submit) throw Error('Hissen observer ownership changed before restoration');
      for (const key of ['begin', 'submitComposite']) {
        if (descriptors[key]) Object.defineProperty(engine, key, descriptors[key]);
        else delete engine[key];
      }
      for (const mesh of [...waiting.keys()]) unwatch(mesh);
      records = []; restored = true;
    }
    return true;
  } };
}
