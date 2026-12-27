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
    this._inkVolumeSources = new Map(entries);
    this._inkVolumeLoads = new Map();
    this._inkVolumeRetry = new Map();
    this._inkVolumeReload = null;
    this.inkVolumeReady = this._loadWantedInkVolumes();
  }`, 'automatic bundled source packs');
    patch('  setCollider(fn) { this.collider = fn; }', `  setCollider(fn) { this.collider = fn; }
  _registerLoadedInkVolume(name, pack) {
    // A fetched pack is a private decode. All its views share one buffer,
    // and registration copies every retained attribute and atlas pixel.
    try { return this.registerInkVolume(name, pack, { reloadable: true }); }
    finally { pack.patterns[0]?.frames[0]?.rgba.buffer.transfer?.(0); }
  }
  loadInkVolume(name, url, { signal = this._inkVolumeAbort?.signal, owner } = {}) {
    if (this._inkVolumeDisposed) return Promise.reject(Error('FX disposed'));
    const pending = this._inkVolumeLoads.get(name);
    if (pending?.url === url) {
      // Transport may be shared, but a menu restore must never publish
      // after a later opening. The actual opening/resume takes ownership;
      // an unowned demand cannot take it back.
      if (owner?.current() && (owner.kind !== 'menu-restore' || !pending.owner?.current()))
        pending.owner = owner;
      return pending.promise;
    }
    this._inkVolumeSources.set(name, url);
    const request = { url, owner };
    this._inkVolumeLoads.set(name, request);
    request.promise = loadVolumePack(url, { signal }).then(pack => {
      const publish = request.owner;
      if (signal?.aborted || this._inkVolumeDisposed || this._inkVolumeLoads.get(name) !== request ||
          this._inkVolumeSources.get(name) !== url || (publish && !publish.current()))
        throw Error('Ink pack request superseded');
      const asset = withSeparatedPresentationRandom(() => this._registerLoadedInkVolume(name, pack));
      // Restore warms the whole scene before it resumes. An opening retry is
      // new to that scene, so link its actual HDR variants before the existing
      // program-link/first-draw passes (which only visit linked materials).
      if (publish?.kind === 'opening') this._linkRetryInkVolume(name, asset);
      else if (publish?.kind === 'menu-restore') asset.needsOpeningLink = true;
      return asset;
    }).finally(() => {
      if (this._inkVolumeLoads.get(name) === request) this._inkVolumeLoads.delete(name);
    });
    return request.promise;
  }
  _linkRetryInkVolume(name, asset) {
    try {
      const r = G.renderer, comp = G.game?.R?.composer || G.post?.composer;
      if (typeof r?.compile !== 'function' || r.getContext?.()?.isContextLost?.())
        throw Error('Ink retry cannot warm the scene render target');
      const target = comp?.renderTarget2 || comp?.readBuffer || comp?.writeBuffer || comp?.renderTarget1 ||
        comp?.prepareMatchTarget?.();
      if (!target) throw Error('Ink retry cannot warm the scene render target');
      const previous = r.getRenderTarget(), face = r.getActiveCubeFace?.() || 0, mip = r.getActiveMipmapLevel?.() || 0;
      try {
        r.setRenderTarget(target);
        for (const pattern of asset.patterns) {
          const { mesh, fringe } = pattern.frames[0][0];
          r.compile(mesh, G.camera, G.scene);
          r.compile(fringe, G.camera, G.scene);
        }
      } finally { r.setRenderTarget(previous, face, mip); }
      asset.needsOpeningLink = false;
    } catch (error) {
      this.inkVolumes.unregister(name);
      throw error;
    }
  }
  _failedInkVolume(name, url, error) {
    if (this._inkVolumeDisposed || this._inkVolumeSources.get(name) !== url) return false;
    this._inkVolumeRetry.set(name, performance.now() + 1000);
    if (name === 'hissen-fallback') this.hissenFallbackError = String(error);
    else this.inkVolumeError ||= String(error);
    return false;
  }
  _tryInkVolume(name, url, owner) {
    return this.loadInkVolume(name, url, { owner }).then(() => {
      if (this._inkVolumeSources.get(name) === url) this._inkVolumeRetry.delete(name);
      return true;
    }, error => this._failedInkVolume(name, url, error));
  }
  _loadWantedInkVolumes(owner, restoring = false) {
    return Promise.all([...this._inkVolumeSources].map(([name, url]) => {
      const asset = this.inkVolumes?.assets.get(name);
      if (asset) {
        if (asset.needsOpeningLink && owner?.kind === 'opening') {
          if (!owner.current()) return false;
          try { this._linkRetryInkVolume(name, asset); }
          catch (error) { return this._failedInkVolume(name, url, error); }
        }
        return true;
      }
      if (!restoring && !this._inkVolumeLoads.has(name) && performance.now() < (this._inkVolumeRetry.get(name) ?? 0))
        return false;
      const attempt = this._tryInkVolume(name, url, owner);
      if (name === 'hissen-fallback') this._hissenFallbackReady = attempt;
      return attempt;
    })).then(results => results.every(Boolean) ? true : null);
  }
  // A restore has its own compile before play continues. Keep names even when
  // their first load or a previous restore failed; only the GPU asset is gone.
  reloadInkVolumes(sameCycle, inMatch = false) {
    if (this._inkVolumeDisposed || !this._inkVolumeSources.size || sameCycle?.() === false)
      return this.inkVolumeReady;
    if (this._inkVolumeReload?.cycle === sameCycle && this._inkVolumeReload?.inMatch === inMatch)
      return this._inkVolumeReload.promise;
    const match = G.match, state = match?.state, mode = G.mode;
    const owner = inMatch && sameCycle ? { kind: 'match-restore', current: sameCycle } : {
      kind: 'menu-restore',
      current: () => sameCycle?.() !== false && G.match === match && G.mode === mode &&
        match?.state === state && (mode !== 'match' || !match || match.attract ||
          state === 'finish' || state === 'judge' || state === 'results'),
    };
    const restore = this._inkVolumeReload = { cycle: sameCycle, inMatch };
    for (const name of this._inkVolumeSources.keys()) this.inkVolumes?.unregister(name);
    return this.inkVolumeReady = restore.promise = this._loadWantedInkVolumes(owner, true).finally(() => {
      if (this._inkVolumeReload === restore) this._inkVolumeReload = null;
    });
  }
  // Retry at the existing faded-out admission, never on a live frame. If the
  // admission's time budget expires, a late response cannot add a cold draw.
  prepareMatchInk(match, current) {
    if (match.attract || this._inkVolumeDisposed) return null;
    const opening = () => current() && match.state === 'init';
    return (this.inkVolumeReady = this._loadWantedInkVolumes({ kind: 'opening', current: opening })).then(() =>
      opening() ? this.warmMatchInk(match, opening) : null);
  }
  usesRollerInk(weapon, id) {
    const kind = weapon?.behaviorKind || weapon?.kind;
    return kind === 'roller' || kind === 'brush' || usesBucketSlosherSheet(id);
  }
  warmMatchInk(match, current, preparing = false) {
    if (preparing) return this.prepareMatchInk(match, current);
    if (match.attract || !match.actors?.some(a => !a.rangeTarget &&
        (!a.sparring || a.sparring.behavior === 'combat') && this.usesRollerInk(a.weapon, a.weaponId))) return null;
    return this.inkVolumes?.prepareRoller(G.renderer, current);
  }
  requestHissenFallback() {
    if (this._inkVolumeDisposed) return null;
    if (this._hissenFallbackReady || this.inkVolumes?.assets.has('hissen-fallback')) return this._hissenFallbackReady;
    // Preserve first demand. After a failure only an opening or context
    // restore retries, so a live update never introduces a cold retry draw.
    this._inkVolumeSources.set('hissen-fallback', this._hissenFallbackURL);
    return this._hissenFallbackReady = this._tryInkVolume('hissen-fallback', this._hissenFallbackURL);
  }
  registerInkVolume(name, pack, options) {
    if (this._inkVolumeDisposed) throw Error('FX disposed');
    if (!options?.reloadable) {
      this._inkVolumeSources?.delete(name);
      this._inkVolumeLoads?.delete(name);
      this._inkVolumeRetry?.delete(name);
    }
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
    patch('  dispose() {\n    this.scene.remove(this.root);', '  dispose() {\n    this._inkVolumeDisposed = true;\n    this._inkVolumeAbort?.abort();\n    this._inkVolumeAbort = null;\n    this.inkVolumeReady = null;\n    this._inkVolumeReload = null;\n    this._hissenFallbackReady = null;\n    this._inkVolumeLoads.clear();\n    this._inkVolumeSources.clear();\n    this._inkVolumeRetry.clear();\n    this.inkVolumes?.dispose();\n    this.scene.remove(this.root);', 'owned resources released before FX traversal');
    patch('return { drops: this.dN,', 'return { inkVolumes: this.inkVolumes?.metrics || null, drops: this.dN,', 'telemetry');
  }
  if (rel === 'src/main.js') {
    patch('    if (m.boss) jobs.push(Promise.resolve(m.boss.model.ready)', `    const inkWarm = G.fx?.warmMatchInk?.(m, () => this.match === m && (!flow || flow.current()), true);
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
