// GPU memory from three.js objects, without asking WebGL anything. An estimate:
// sizes the driver adds, and objects nothing in the scene points to, are missing.
const BLOCK = { 33776: 8, 33777: 8, 33778: 16, 33779: 16, 36492: 16, 36283: 8, 37492: 8, 37496: 16, 36196: 8, 35840: 8, 35842: 8 };
const PIXEL = { 1009: 1, 1010: 1, 1014: 4, 1015: 4, 1016: 2, 1012: 2, 1020: 4, 35902: 4, 1017: 2, 1018: 2 };
const CHANNELS = { 1021: 1, 1022: 3, 1023: 4, 1026: 1, 1027: 1, 1028: 1, 1029: 1, 1030: 2, 1031: 2, 1033: 4 };
const blockBytes = t => t.isCompressedTexture ? BLOCK[t.format] || (t.format >= 37808 && t.format <= 37821 ? 16 : 0) : 0;
export function textureBytes(t) {
  const image = Array.isArray(t.image) ? t.image[0] : t.image, w = image?.width || t._iwNativeSize?.width || 0, h = image?.height || t._iwNativeSize?.height || 0;
  const layers = Array.isArray(t.image) ? t.image.length : image?.depth || 1;
  const block = blockBytes(t);
  const base = block ? Math.ceil(w / 4) * Math.ceil(h / 4) * block : w * h * ([1020, 35902, 1017, 1018].includes(t.type) ? PIXEL[t.type] : (PIXEL[t.type] || 1) * (CHANNELS[t.format] || 4));
  return base * layers * (t.generateMipmaps || t.mipmaps?.length > 1 ? 4 / 3 : 1);
}
export function estimateGpuMemory(world, R) {
  const seen = new Set(), sum = { textures: [0, 0], targets: [0, 0], geometry: [0, 0], screen: 0 }, largest = [];
  // Only diagnostic snapshots walk the scene. Do not query a lost GL context.
  let stageCompressed = 0, stageOther = 0, stagePending = 0, roller = 0;
  const add = (key, bytes, name) => { sum[key][0]++; sum[key][1] += bytes; largest.push([bytes, name]); };
  const texture = (t, name, key = 'textures') => {
    if (!t?.isTexture) return;
    const id = t.source || t; if (seen.has(id)) return; seen.add(id);
    const bytes = textureBytes(t);
    if (t._iwNativeSize) {
      if (t._iwUploadPending) stagePending += bytes;
      else if (blockBytes(t)) stageCompressed += bytes;
      else stageOther += bytes;
    }
    if (t._iwUploadPending) return;
    const size = t._iwNativeSize || t.image;
    add(key, bytes, (t.name || name || key) + ' ' + (size?.width ?? '?') + 'x' + (size?.height ?? '?'));
  };
  const target = (rt, name) => {
    if (!rt?.isRenderTarget || seen.has(rt)) return; seen.add(rt);
    for (const t of rt.textures || [rt.texture]) texture(t, name, 'targets');
    const pixels = rt.width * rt.height;
    if (rt.depthTexture) texture(rt.depthTexture, name + '.depth', 'targets');
    else if (rt.depthBuffer) add('targets', pixels * 4, name + '.depth ' + rt.width + 'x' + rt.height);
    if (rt.samples > 0) add('targets', pixels * rt.samples * 8, name + '.msaa' + rt.samples);
  };
  const values = (object, name) => {
    if (!object || typeof object !== 'object') return;
    for (const [key, v] of Object.entries(object)) if (v?.isTexture) texture(v, name + '.' + key); else if (v?.isRenderTarget) target(v, name + '.' + key);
  };
  const material = m => {
    if (!m || seen.has(m)) return; seen.add(m);
    values(m, m.name || 'material');
    for (const uniforms of [m.uniforms, m.userData?.uniforms]) for (const [key, u] of Object.entries(uniforms || {})) if (u?.value?.isTexture) texture(u.value, key);
  };
  const buffer = a => {
    const data = a?.isInterleavedBufferAttribute ? a.data : a;
    if (!data?.array && !data?.count || seen.has(data)) return; seen.add(data);
    sum.geometry[0]++; sum.geometry[1] += data.array?.byteLength ?? data.releasedBytes ?? 0;
  };
  values(world.scene, 'scene');
  world.scene?.traverse(o => {
    const texturesBefore = sum.textures[1];
    for (const m of [o.material].flat()) material(m);
    material(o.customDepthMaterial);
    // An atlas can already be resident while every shape is still waiting.
    // Reloadable ink drops its index array on upload. Both passes share it.
    if (o._iwDeferredInk) {
      roller += sum.textures[1] - texturesBefore;
      if (o.geometry.index?.array) return;
    }
    const geometryBefore = sum.geometry[1];
    if (o.geometry && !seen.has(o.geometry)) { seen.add(o.geometry); for (const a of Object.values(o.geometry.attributes || {})) buffer(a); if (o.geometry.index) buffer(o.geometry.index); }
    buffer(o.instanceMatrix); buffer(o.instanceColor); texture(o.skeleton?.boneTexture, 'bones');
    if (o._iwDeferredInk) roller += sum.geometry[1] - geometryBefore;
    if (o.shadow?.map) target(o.shadow.map, 'shadow');
  });
  for (const [owner, name] of [[world.paint, 'paint'], [world.env, 'env'], [R, 'renderer'], [R?.composer, 'composer']]) values(owner, name);
  for (const pass of R?.composer?.passes || []) { values(pass, 'pass'); material(pass.material); }
  const canvas = R?.renderer?.domElement;
  const totals = R?.renderer?.info?._iwGeometryTotals;
  sum.screen = (canvas?.width || 0) * (canvas?.height || 0) * 12;
  const mb = v => Math.round(v / 10485.76) / 100, group = ([n, bytes]) => ({ n, mb: mb(bytes) });
  return { totalMb: mb(sum.textures[1] + sum.targets[1] + sum.geometry[1] + sum.screen), textures: group(sum.textures), targets: group(sum.targets), geometry: group(sum.geometry), screenMb: mb(sum.screen),
    ...(totals ? { geometryRegistrations: { ...totals } } : {}),
    nativeTextures: { quality: world.game?.nativeWorld?.textureProfile?.quality ?? null, compressedMb: mb(stageCompressed), otherMb: mb(stageOther), pendingMb: mb(stagePending) },
    ...(world.fx?.inkVolumes?.assets?.get('roller')?.deferred ? { rollerMb: mb(roller) } : {}),
    largest: largest.sort((a, b) => b[0] - a[0]).slice(0, 12).map(([bytes, name]) => [mb(bytes), String(name).slice(0, 60)]) };
}
