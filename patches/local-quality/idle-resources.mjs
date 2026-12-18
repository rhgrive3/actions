// Project resource budgets, not Nintendo/Switch memory measurements.
export const MENU_ATTRACT_HZ = 20;
export const MENU_ATTRACT_STEP = 1 / MENU_ATTRACT_HZ;
const EMPTY_SETTINGS = Object.freeze({});
const LIVE_WORLD = Object.freeze({ paused: false, draw: true });
const PAUSED_UNCHANGED = Object.freeze({ paused: true, draw: false });
const PAUSED_TOUCH_SUSPENDED = Object.freeze({ paused: true, draw: false, suspendWorld: true });
const BACKDROP_SETTINGS = Object.freeze(['quality','shadows','bloom','fov','colorblind','timeOfDay']);
const CLEAR_COLOR_SCRATCH = {
  isColor: true, r: 0, g: 0, b: 0,
  copy(c) { this.r = c.r; this.g = c.g; this.b = c.b; return this; },
  setRGB(r, g, b) { this.r = r; this.g = g; this.b = b; return this; },
};

export function idleAttractMenuBudget(game, G) {
  const mobile = game?.mobile ?? G?.mobile ?? {};
  return !!(game?.match?.attract && G?.mode === 'menu' && !game?.showcase?.fullFrame &&
    (mobile.touch || game?.settings?.quality === 'low'));
}

export function resultsWorldSuspended(game, G) {
  const mobile = game?.mobile ?? G?.mobile ?? {};
  return !!(mobile.touch && game?.match && !game.match.attract &&
    game.match.state === 'results' && !game?.showcase?.fullFrame);
}

export function clearResultsCanvasBackdrop(renderer) {
  if (!renderer || typeof renderer.clear !== 'function') return;
  if (renderer.getContext?.()?.isContextLost?.()) return;
  const prevTarget = renderer.getRenderTarget?.() ?? null;
  const prevFace = renderer.getActiveCubeFace?.() ?? 0;
  const prevMip = renderer.getActiveMipmapLevel?.() ?? 0;
  const prevAlpha = renderer.getClearAlpha?.();
  let prevColor = null;
  if (renderer.getClearColor) {
    CLEAR_COLOR_SCRATCH.r = 0;
    CLEAR_COLOR_SCRATCH.g = 0;
    CLEAR_COLOR_SCRATCH.b = 0;
    prevColor = renderer.getClearColor(CLEAR_COLOR_SCRATCH);
  }
  try {
    if (prevTarget) renderer.setRenderTarget?.(null);
    renderer.setClearColor?.(0x12101e, 1);
    renderer.clear(true, true, false);
  } finally {
    if (prevTarget) renderer.setRenderTarget?.(prevTarget, prevFace, prevMip);
    if (prevColor && renderer.setClearColor) renderer.setClearColor(prevColor, prevAlpha ?? 1);
  }
}

// On touch devices (especially iPadOS Safari under WebKit Jetsam / Metal VRAM
// limits), entering the results screen while all 8 live match characters, boss
// rigs, FX/projectiles, world shadow/reflection targets, and composer buffers
// remain resident spikes RAM/VRAM right as Showcase constructs 4 podium models.
// Release live-match-only resources before showcase.showResults(), preserving
// character.style (used by showResults and result-continuation) and G.paint.
export function releaseMatchMemoryForTouchResults(game, G) {
  const mobile = game?.mobile ?? G?.mobile ?? {};
  const match = game?.match;
  if (!mobile.touch || !match || match.attract) return false;
  game.R?.releasePausedFrame?.();
  if (game.R?.composer?.renderToScreen !== false) {
    game.R?.composer?.releaseInactiveTargets?.();
  }
  const sunShadow = G?.env?.sun?.shadow;
  if (sunShadow) {
    if (sunShadow.map) { sunShadow.map.dispose?.(); sunShadow.map = null; }
    if (sunShadow.mapPass) { sunShadow.mapPass.dispose?.(); sunShadow.mapPass = null; }
    sunShadow.needsUpdate = true;
  }
  if (G?.env?._reflRT) releaseReflection(G.env);
  G?.projectiles?.clear?.();
  G?.fx?.clear?.();
  match.s3FinishMapDataUrl = null;
  if (match.bossMode) {
    match.bossMode.dispose?.();
    match.bossMode = null;
    match.boss = null;
  }
  for (const actor of match.actors || []) {
    const ch = actor?.character;
    if (!ch || ch._iwResultsDisposed) continue;
    ch._iwResultsDisposed = true;
    if (ch.root) G?.scene?.remove?.(ch.root);
    ch.dispose?.();
  }
  return true;
}

export function notePausedWorldChange(game, partial) {
  if (!game) return;
  if (partial) {
    const liveMatch = !!(game.match && !game.match.attract);
    let changed = false;
    for (const key of BACKDROP_SETTINGS) {
      if (key === 'colorblind' && liveMatch) continue;
      if (Object.hasOwn(partial, key) && game.settings?.[key] !== partial[key]) { changed = true; break; }
    }
    if (!changed) return;
  }
  game._pausedWorldRevision = (game._pausedWorldRevision || 0) + 1;
}

export function environmentBudget(settings = {}, mobile = {}) {
  const constrained = mobile?.touch || settings?.quality === 'low';
  return constrained ? { cloudWidth: 1024, cloudHeight: 320, farSize: 256 }
    : { cloudWidth: 2048, cloudHeight: 640, farSize: 512 };
}

export function releaseFarReflection(env) {
  env.U.uFarOn.value = 0;
  env.U.uFarCube.value = null;
  const target = env._farRT;
  env._farRT = env._farCam = null;
  target?.dispose();
}

// The planar reflection target (RGBA16F + depth, mipmapped) only exists for marina water. Leaving that stage class
// releases it and clears the sampler; _renderReflection recreates it lazily on the next marina entry.
export function releaseReflection(env) {
  env.U.uReflOn.value = 0;
  env.U.uReflTex.value = null;
  const target = env._reflRT;
  env._reflRT = env._reflCam = null;
  target?.dispose();
}

export function refreshEnvironmentBudget(env, settings, mobile) {
  if (!env?._cloudRT) return false;
  const q = environmentBudget(settings, mobile), rt = env._cloudRT;
  const cloudChanged = rt.width !== q.cloudWidth || rt.height !== q.cloudHeight;
  const farChanged = !!env._farRT && env._farRT.width !== q.farSize;
  if (!cloudChanged && !farChanged) return false;
  if (cloudChanged) {
    // Three.setSize disposes the old GPU allocation, retaining its texture owner.
    rt.setSize(q.cloudWidth, q.cloudHeight);
    env._cloudMat.uniforms.uRes.value.set(q.cloudWidth, q.cloudHeight);
  }
  if (farChanged) releaseFarReflection(env);
  // Clouds feed both the visible sky and PMREM; update both together once.
  env.setTheme(env.theme);
  return true;
}

export function disposePausedWorldFrame(game) {
  if (!game) return;
  const previous = game._pausedWorldCanvas;
  if (previous) {
    for (const event of ['webglcontextlost', 'webglcontextrestored']) previous.canvas?.removeEventListener?.(event, previous.invalidate);
    previous.document?.removeEventListener?.('visibilitychange', previous.invalidate);
    game._pausedWorldCanvas = null;
  }
  game._pausedWorld = null;
}

export function pausedWorldFrame(game, G, viewport = globalThis) {
  // A platform owner can stop RAF throughout context loss. Do not depend on
  // observing a lost context inside a frame in order to repaint after restore.
  const canvas = G.renderer?.domElement;
  if (game._pausedWorldCanvas?.canvas !== canvas) {
    disposePausedWorldFrame(game);
    if (canvas?.addEventListener) {
      const invalidate = () => { game._pausedWorld = null; game.R?.releasePausedFrame?.(); };
      for (const event of ['webglcontextlost', 'webglcontextrestored']) canvas.addEventListener(event, invalidate);
      // RAF may be stopped for the whole hidden-page lifetime. Retire the
      // fullscreen snapshot on the visibility event, and invalidate its receipt
      // so returning to the paused page captures real pixels again.
      const document = canvas.ownerDocument;
      document?.addEventListener?.('visibilitychange', invalidate);
      game._pausedWorldCanvas = { canvas, document, invalidate };
    }
    game._pausedWorld = null;
  }
  const paused = !!(game.match?.paused && !game.match.attract && !G.netm && !game.showcase?.fullFrame);
  if (!paused) { game._pausedWorld = null; game._pausedWorldAfterLive = true; return LIVE_WORLD; }
  // Touch devices (iPadOS/iOS/Android) hit peak VRAM right after match start
  // and can lose the WebGL context if the first paused frame runs a full
  // composer pass and allocates a full-res FramebufferTexture copy in the same
  // Metal command buffer. Suspend world rendering and release inactive targets
  // instead; the lazy composer recreates them on the next live frame.
  if ((game.mobile ?? G.mobile)?.touch) {
    game._pausedWorld = null;
    game._pausedWorldAfterLive = false;
    return PAUSED_TOUCH_SUSPENDED;
  }
  // The first paused draw directly follows a live frame whose shadow map is
  // still current: the world is frozen, so a forced shadow pass only adds GPU
  // work to the very frame that also allocates the pause snapshot (iPad mini 6
  // lost its context here under heavy native stages).
  const afterLive = !!game._pausedWorldAfterLive;
  game._pausedWorldAfterLive = false;
  const gl = G.renderer?.getContext?.();
  if (gl?.isContextLost?.()) { game._pausedWorld = null; return PAUSED_UNCHANGED; }
  const width = viewport.innerWidth, height = viewport.innerHeight, pixelRatio = viewport.devicePixelRatio;
  const settings = game.settings || EMPTY_SETTINGS, camera = G.camera, position = camera?.position;
  const liveMatch = !!(game.match && !game.match.attract);
  const colorblind = liveMatch ? undefined : settings.colorblind;
  const quaternion = camera?.quaternion, scale = camera?.scale;
  const renderer = G.renderer, shadows = renderer?.shadowMap;
  const render = game.R, bloom = render?.bloom, ao = render?.gtao, env = G.env, far = env?._farRT;
  const revision = game._pausedWorldRevision || 0;
  const previous = game._pausedWorld;
  const draw = !previous || previous.match !== game.match || previous.level !== G.level ||
    previous.width !== width || previous.height !== height || previous.pixelRatio !== pixelRatio ||
    previous.quality !== settings.quality || previous.shadowsSetting !== settings.shadows ||
    previous.bloomSetting !== settings.bloom || previous.fovSetting !== settings.fov ||
    previous.colorblind !== colorblind || previous.timeOfDay !== settings.timeOfDay ||
    previous.revision !== revision || previous.camera !== camera ||
    previous.cameraX !== position?.x || previous.cameraY !== position?.y || previous.cameraZ !== position?.z ||
    previous.cameraQx !== quaternion?.x || previous.cameraQy !== quaternion?.y ||
    previous.cameraQz !== quaternion?.z || previous.cameraQw !== quaternion?.w ||
    previous.cameraScaleX !== scale?.x || previous.cameraScaleY !== scale?.y || previous.cameraScaleZ !== scale?.z ||
    previous.cameraFov !== camera?.fov || previous.cameraAspect !== camera?.aspect ||
    previous.cameraNear !== camera?.near || previous.cameraFar !== camera?.far || previous.cameraZoom !== camera?.zoom ||
    previous.renderer !== renderer || previous.canvas !== canvas ||
    previous.canvasWidth !== canvas?.width || previous.canvasHeight !== canvas?.height ||
    previous.rendererPixelRatio !== renderer?.getPixelRatio?.() || previous.autoClear !== renderer?.autoClear ||
    previous.toneMapping !== renderer?.toneMapping || previous.toneMappingExposure !== renderer?.toneMappingExposure ||
    previous.outputColorSpace !== renderer?.outputColorSpace ||
    previous.shadowEnabled !== shadows?.enabled || previous.shadowAutoUpdate !== shadows?.autoUpdate ||
    previous.render !== render || previous.dynScale !== render?.dynScale || previous.renderQuality !== render?.q ||
    previous.qualityPixelRatio !== render?.q?.pixelRatio || previous.qualityShadowSize !== render?.q?.shadowSize ||
    previous.qualityMsaa !== render?.q?.msaa || previous.qualityBloom !== render?.q?.bloom ||
    previous.qualityAo !== render?.q?.ao || previous.bloom !== bloom || previous.bloomEnabled !== bloom?.enabled ||
    previous.bloomStrength !== bloom?.strength || previous.bloomRadius !== bloom?.radius ||
    previous.bloomThreshold !== bloom?.threshold || previous.ao !== ao || previous.aoEnabled !== ao?.enabled ||
    previous.environment !== env || previous.theme !== env?.theme || previous.reflections !== env?.reflections ||
    previous.reflectionScale !== env?.reflScale || previous.marina !== env?._marina || previous.farTarget !== far ||
    previous.farWidth !== far?.width || previous.farHeight !== far?.height;
  if (!draw) return PAUSED_UNCHANGED;
  // The low preset updates shadows only every other live frame, so its last
  // live shadow map may be a frame old: keep the forced pass there (it is cheap).
  return { paused: true, draw: true, freshShadows: afterLive && !previous && settings.quality !== 'low',
    commit() {
      game._pausedWorld = { match: game.match, level: G.level, width, height, pixelRatio, settings,
        quality: settings.quality, shadowsSetting: settings.shadows, bloomSetting: settings.bloom,
        fovSetting: settings.fov, colorblind, timeOfDay: settings.timeOfDay,
        revision, camera, cameraX: position?.x, cameraY: position?.y, cameraZ: position?.z,
        cameraQx: quaternion?.x, cameraQy: quaternion?.y, cameraQz: quaternion?.z, cameraQw: quaternion?.w,
        cameraScaleX: scale?.x, cameraScaleY: scale?.y, cameraScaleZ: scale?.z,
        cameraFov: camera?.fov, cameraAspect: camera?.aspect, cameraNear: camera?.near,
        cameraFar: camera?.far, cameraZoom: camera?.zoom, renderer, canvas, canvasWidth: canvas?.width,
        canvasHeight: canvas?.height, rendererPixelRatio: renderer?.getPixelRatio?.(), autoClear: renderer?.autoClear,
        toneMapping: renderer?.toneMapping, toneMappingExposure: renderer?.toneMappingExposure,
        outputColorSpace: renderer?.outputColorSpace, shadowEnabled: shadows?.enabled,
        shadowAutoUpdate: shadows?.autoUpdate, render, dynScale: render?.dynScale, renderQuality: render?.q,
        qualityPixelRatio: render?.q?.pixelRatio, qualityShadowSize: render?.q?.shadowSize,
        qualityMsaa: render?.q?.msaa, qualityBloom: render?.q?.bloom, qualityAo: render?.q?.ao,
        bloom, bloomEnabled: bloom?.enabled, bloomStrength: bloom?.strength, bloomRadius: bloom?.radius,
        bloomThreshold: bloom?.threshold, ao, aoEnabled: ao?.enabled, environment: env, theme: env?.theme,
        reflections: env?.reflections, reflectionScale: env?.reflScale, marina: env?._marina,
        farTarget: far, farWidth: far?.width, farHeight: far?.height };
    } };
}
