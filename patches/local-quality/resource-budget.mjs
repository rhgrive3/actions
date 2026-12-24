// INKWAVE resource policy, not a claimed Nintendo/Switch memory budget.
export const PORTRAIT_PIXELS = Object.freeze({ touch: 512 * 1024, desktop: 96 * 224 * 224 });
const FIGURE_PIXELS = 512 * 512;
export const portraitPixels = cache => [...cache.values()].reduce((n, cv) => n + cv.width * cv.height, 0);
export function releasePortrait(cv) { if (cv) { cv.width = 0; cv.height = 0; } }
export function clearPortraitCache(owner) {
  for (const cv of owner._pcache.values()) releasePortrait(cv);
  owner._pcache.clear(); owner._portraitCacheEpoch = (owner._portraitCacheEpoch || 0) + 1;
}
export function cachePortrait(owner, key, cv, touch, epoch) {
  if (owner._portraitDisposed || epoch !== (owner._portraitCacheEpoch || 0) || (touch && owner.mode !== 'locker')) return false;
  const cap = touch ? PORTRAIT_PIXELS.touch : PORTRAIT_PIXELS.desktop;
  const pixels = cv.width * cv.height;
  if (!Number.isFinite(pixels) || pixels <= 0 || pixels > cap) return false;
  const previous = owner._pcache.get(key);
  if (previous && previous !== cv) releasePortrait(previous);
  owner._pcache.delete(key);
  // Full-figure menu art (over 512 px): keep the latest two, or a walk through the weapon list
  // would push every profile and locker tile out.
  if (pixels > FIGURE_PIXELS) {
    const figures = [...owner._pcache].filter(([, c]) => c.width * c.height > FIGURE_PIXELS);
    for (const [k, c] of figures.slice(0, Math.max(0, figures.length - 1))) { releasePortrait(c); owner._pcache.delete(k); }
  }
  owner._pcache.set(key, cv);
  while (owner._pcache.size > 96 || portraitPixels(owner._pcache) > cap) {
    const oldest = owner._pcache.keys().next().value;
    releasePortrait(owner._pcache.get(oldest)); owner._pcache.delete(oldest);
  }
  return true;
}
export function installPortraitBudget(Showcase, G) {
  const p = Showcase.prototype;
  for (const name of ['hide', 'showLoadout', 'showHub', 'showLobby', 'showResults', 'dispose']) {
    const original = p[name];
    if (!original) continue;
    p[name] = function (...args) {
      if (name === 'dispose') this._portraitDisposed = true;
      if (name === 'dispose' || G.game?.mobile?.touch) clearPortraitCache(this);
      return original.apply(this, args);
    };
  }
}
// Preserve the last camera matrix together with its texture on skipped frames.
// Resize, re-enable, quality change and frame-clock reset always force a redraw.
export function reflectionDue(env, policy, width, height, scale) {
  const key = [scale, policy.reflectionInterval, policy.reflectionActors].join(':');
  const age = env._frameId - env._reflRenderedFrame;
  const same = env._reflRT?.width === width && env._reflRT?.height === height && env._reflPolicy === key;
  if (same && env.U.uReflOn.value && age >= 0 && age < policy.reflectionInterval) return false;
  // Stored only after the real render succeeds (the caller commits this key).
  env._reflPendingPolicy = key;
  return true;
}

// The composer already discards its last-use depth/stencil in grade-output-
// fusion. Only the independent water reflection depth is targeted here.
export function discardNativeReflectionDepth(renderer,target,reflectionTexture){
  if(!target||target.texture!==reflectionTexture||target.samples!==0||!target.depthBuffer||target.stencilBuffer||target.depthTexture||target.isWebGLCubeRenderTarget||target.isWebGLArrayRenderTarget||target.isWebGL3DRenderTarget||renderer.getRenderTarget()!==target)return false;
  const gl=renderer.getContext?.();
  if(!gl||gl.isContextLost?.()||typeof gl.invalidateFramebuffer!=='function')return false;
  const framebuffer=renderer.properties?.get?.(target)?.__webglFramebuffer;
  if(!framebuffer||Array.isArray(framebuffer)||gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING)!==framebuffer)return false;
  gl.invalidateFramebuffer(gl.DRAW_FRAMEBUFFER,[gl.DEPTH_ATTACHMENT]);
  return true;
}

// The pinned Three WebGLLights implementation samples depthTexture for PCF
// (RG color is reserved for VSM). Never discard the sampled depth, never
// touch cube/multisample targets, and reject an unexpected GL binding.
export function discardNativeShadowColor(renderer,target,eligible){
 if(!eligible||!target||!target.depthBuffer||!target.depthTexture?.isDepthTexture||
    target.depthTexture.compareFunction==null||target.stencilBuffer||target.samples!==0||
    target.isWebGLCubeRenderTarget||target.isWebGLArrayRenderTarget||target.isWebGL3DRenderTarget||
    target.texture?.generateMipmaps!==false||renderer.getRenderTarget()!==target)return false;
 const gl=renderer.getContext?.();
 if(!gl||gl.isContextLost?.()||typeof gl.invalidateFramebuffer!=='function')return false;
 const fbo=renderer.properties?.get?.(target)?.__webglFramebuffer;
 if(!fbo||Array.isArray(fbo)||gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING)!==fbo)return false;
 gl.invalidateFramebuffer(gl.DRAW_FRAMEBUFFER,[gl.COLOR_ATTACHMENT0]);
 return true;
}

// The last composer pass covers the canvas without reading or writing depth,
// and every later canvas draw either clears depth first or does not test it.
// Browsers may back depth with a packed depth-stencil buffer, so name both.
export function discardCanvasDepth(renderer,composer){
 if(composer?.renderToScreen===false||typeof renderer?.getRenderTarget!=='function'||renderer.getRenderTarget()!==null||renderer.xr?.isPresenting)return false;
 const gl=renderer.getContext?.();
 if(!gl||gl.isContextLost?.()||typeof gl.invalidateFramebuffer!=='function')return false;
 gl.invalidateFramebuffer(gl.FRAMEBUFFER,[gl.DEPTH,gl.STENCIL]);
 return true;
}
