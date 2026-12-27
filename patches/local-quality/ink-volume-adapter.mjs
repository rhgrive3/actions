// Compose after existing presentation fixes. Upstream sources and gameplay
// remain intact; exact anchors fail closed when the native contract changes.
export function adaptInkVolumes(rel, code, replaceOnce) {
  const patch = (a, b, why) => { code = replaceOnce(code, a, b, 'ink volume: ' + why); };
  if (rel === 'src/fx/fx.js') {
    code = "import { G } from '../core/ctx.js';\nimport { withSeparatedPresentationRandom } from '../../patches/splatoon3/runtime/clock.mjs';\nimport { usesBucketSlosherSheet } from '../../patches/splatoon3/runtime/projectile-visuals.mjs';\nimport { InkVolumes } from '../../patches/local-quality/ink-volume/runtime.mjs';\nimport { loadVolumePack, DEFAULT_INK_VOLUME_URLS, HISSEN_FALLBACK_VOLUME_URL } from '../../patches/local-quality/ink-volume/pack.mjs';\n" + code;
    patch('    this._sq = new Float32Array(96 * 14); this._sqN = 0;\n  }', `    this._sq = new Float32Array(96 * 14); this._sqN = 0;
    // Original source-derived packs are included and enabled on ordinary boot.
    // Optional overrides remain available to the asset registration API/tests.
    const volumeURL = globalThis.INKWAVE_INK_VOLUME_URL;
    const volumeURLs = globalThis.INKWAVE_INK_VOLUME_URLS;
    const entries = Object.entries({ ...DEFAULT_INK_VOLUME_URLS, ...(volumeURLs && typeof volumeURLs === 'object' ? volumeURLs : {}) }).filter(([name]) => name !== 'hissen-fallback');
    this._hissenFallbackURL = volumeURLs?.['hissen-fallback'] || HISSEN_FALLBACK_VOLUME_URL;
    this._hissenFallbackReady = null;
    if (typeof volumeURL === 'string' && volumeURL) entries.find(([name]) => name === 'roller')[1] = volumeURL;
    this._inkVolumeAbort = typeof AbortController === 'function' ? new AbortController() : null;
    this.inkVolumeReady = Promise.all(entries.map(([name,url]) => this.loadInkVolume(name,url,{ signal: this._inkVolumeAbort?.signal }).then(() => true).catch(error => { this.inkVolumeError ||= String(error); return false; }))).then(results => results.every(Boolean) ? true : null);
  }`, 'automatic bundled source packs');
    patch('  setCollider(fn) { this.collider = fn; }', `  setCollider(fn) { this.collider = fn; }
  async loadInkVolume(name, url, options) {
    const pack = await loadVolumePack(url, options);
    (this._inkVolumeSources ||= new Map()).set(name, url);
    return this._registerLoadedInkVolume(name, pack);
  }
  _registerLoadedInkVolume(name, pack) {
    // A fetched pack is a private decode. All its views share one buffer,
    // and registration copies every retained attribute and atlas pixel.
    try { return this.registerInkVolume(name, pack, { reloadable: true }); }
    finally { pack.patterns[0]?.frames[0]?.rgba.buffer.transfer?.(0); }
  }
  // A lost context takes the uploaded shapes with it, and their CPU copies are
  // gone. Until a pack is back its ink is drawn as before the packs had loaded.
  // A pack that is still on its way registers by itself.
  reloadInkVolumes() {
    const sources = [...this._inkVolumeSources || []].filter(([name]) => this.inkVolumes?.assets.has(name));
    if (this._inkVolumeDisposed || !sources.length) return this.inkVolumeReady;
    const pending = this.inkVolumeReady, options = { signal: this._inkVolumeAbort?.signal };
    for (const [name] of sources) this.inkVolumes.unregister(name);
    const again = ([name, url]) => loadVolumePack(url, options)
      .then(pack => { withSeparatedPresentationRandom(() => this._registerLoadedInkVolume(name, pack)); return true; })
      .catch(error => { this.inkVolumeError ||= String(error); return false; });
    return this.inkVolumeReady = Promise.all([pending, ...sources.map(again)]).then(results => results.every(Boolean) ? true : null);
  }
  usesRollerInk(weapon, id) {
    const kind = weapon?.behaviorKind || weapon?.kind;
    return kind === 'roller' || kind === 'brush' || usesBucketSlosherSheet(id);
  }
  warmMatchInk(match, current) {
    if (match.attract || !match.actors?.some(a => !a.rangeTarget &&
        (!a.sparring || a.sparring.behavior === 'combat') && this.usesRollerInk(a.weapon, a.weaponId))) return null;
    return this.inkVolumes?.prepareRoller(G.renderer, current);
  }
  requestHissenFallback() {
    if (this._inkVolumeDisposed) return null;
    if (this._hissenFallbackReady || this.inkVolumes?.assets.has('hissen-fallback')) return this._hissenFallbackReady;
    this._hissenFallbackReady = this.loadInkVolume('hissen-fallback', this._hissenFallbackURL, { signal: this._inkVolumeAbort?.signal })
      .then(() => true).catch(error => { this.hissenFallbackError = String(error); return false; });
    return this._hissenFallbackReady;
  }
  registerInkVolume(name, pack, options) {
    if (!options?.reloadable) this._inkVolumeSources?.delete(name);
    if (this._inkVolumeDisposed) throw Error('FX disposed');
    this.inkVolumes ||= new InkVolumes(this.root, this._light, { capacity: Math.round(128 * Math.min(1, this.q)), triangleBudget: Math.round(600000 * Math.min(1, this.q)) });
    // Shooter and roller share shader programs. Warm the small shooter pack
    // as usual, without uploading the whole roller animation on iOS.
    const mobile = G.game?.mobile ?? G.mobile;
    if (name === 'roller' && options?.reloadable && mobile?.ios && mobile.touch) options = { ...options, deferUpload: true };
    // New contour resources generate Three UUIDs; never consume the gameplay RNG.
    return name === 'hissen-fallback' ? withSeparatedPresentationRandom(() => this.inkVolumes.register(name, pack, options)) : this.inkVolumes.register(name, pack, options);
  }`, 'shared renderer registration');
    patch('  update(dt, camera) {', '  update(dt, camera) {\n    if (G.match && !G.match.attract && (G.local?.weapon?.sourceMainActor === \'WeaponSlosherDiffusion\' || G.local?.weapon?.sourceMainActor === \'WeaponSlosherDouble\')) this.requestHissenFallback();', 'prewarm only an equipped Hissen/Dread Wringer in an active world');
    patch('    this.dN = 0; this.dGeo.instanceCount = 0;', '    this.inkVolumes?.clear();\n    this.dN = 0; this.dGeo.instanceCount = 0;', 'match reset');
    patch('  dispose() {\n    this.scene.remove(this.root);', '  dispose() {\n    this._inkVolumeDisposed = true;\n    this._inkVolumeAbort?.abort();\n    this._inkVolumeAbort = null;\n    this.inkVolumeReady = null;\n    this._hissenFallbackReady = null;\n    this.inkVolumes?.dispose();\n    this.scene.remove(this.root);', 'owned resources released before FX traversal');
    patch('return { drops: this.dN,', 'return { inkVolumes: this.inkVolumes?.metrics || null, drops: this.dN,', 'telemetry');
  }
  if (rel === 'src/main.js') {
    patch('    if (m.boss) jobs.push(Promise.resolve(m.boss.model.ready)', `    const inkWarm = G.fx?.warmMatchInk?.(m, () => this.match === m && (!flow || flow.current()));
    if (inkWarm) jobs.push(inkWarm);
    if (m.boss) jobs.push(Promise.resolve(m.boss.model.ready)`, 'roster-owned roller warm before admission');
    patch("    await progress(0.85, t('Warming up…'));", "    // Complete the default pack load in the existing warmup phase, before\n    // shader compilation and the first shot.\n    await Promise.all([G.fx.inkVolumeReady, progress(0.85, t('Warming up…'))]);", 'default packs ready before gameplay');
  }
  if (rel === 'src/game/weapons.js') {
    code = "import { hissenVolumeFallback } from '../../patches/splatoon3/runtime/projectile-visuals.mjs';\nimport { captureInkVolume, submitInkVolume, prepareHissenVolumeLOD, submitSplashDropVolumes } from '../../patches/local-quality/ink-volume/recipes.mjs';\n" + code;
    patch('  _push(p) {', '  _push(p) {\n    captureInkVolume(p, WEAPONS[p.wid] || p.owner?.weapon);\n    if (G.match && !G.match.attract && hissenVolumeFallback(p)) G.fx?.requestHissenFallback?.();', 'snapshot local projectile presentation');
    // Network composition finalizes immutable mode/identity after velocity.
    // Observe the completed native birth instead of classifying midway through
    // its metadata restore. Preserve its result and rejected-packet behavior.
    code += `\nconst _inkVolumeGhostBirth = Projectiles.prototype.ghostProjectile;
Projectiles.prototype.ghostProjectile = function(a, e) {
  const before = this.list.length, result = _inkVolumeGhostBirth.call(this, a, e);
  if (this.list.length > before) {
    const p = this.list[this.list.length - 1];
    captureInkVolume(p, WEAPONS[p.wid] || p.owner?.weapon, e);
    if (G.match && !G.match.attract && hissenVolumeFallback(p)) G.fx?.requestHissenFallback?.();
  }
  return result;
};\n`;
    patch('  _draw() {\n    let n = 0;', '  _draw() {\n    const volumes = G.fx?.inkVolumes?.isInkVolumes === true ? G.fx.inkVolumes : null;\n    if (volumes) volumes.pixelHeight = G.renderer?.domElement?.height || 0;\n    volumes?.begin(G.camera);\n    prepareHissenVolumeLOD(volumes, this.list, this.projectileVisuals);\n    let n = 0;', 'begin existing projectile render pass');
    patch('      if (p.delay > 0) continue;\n      const sp = p.vel.length();', '      if (p.delay > 0) continue;\n      if (p.s3Shape === "dualies" || submitInkVolume(volumes, p)) continue;\n      const sp = p.vel.length();', 'replace only registered projectile recipes');
    // Charger flight reserves bounded pooled ink instances ahead of this pass;
    // preserve the same single shared volume flush for either build shape.
    const dropAnchor = code.includes('    n = this.inkFlight.draw(B, shp, n, MAX_BLOBS - reserve);')
      ? '    n = this.inkFlight.draw(B, shp, n, MAX_BLOBS - reserve);'
      : '    n = this.inkFlight.draw(B, shp, n, MAX_BLOBS);';
    patch(dropAnchor, '    submitSplashDropVolumes(volumes, this);\n    volumes?.end();\n' + dropAnchor, 'flush shared frame batches');
  }
  return code;
}
