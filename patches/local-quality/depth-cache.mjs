import { FloatType, UnsignedShortType } from 'three';

// A dedicated WebGL2 framebuffer: no texture/color storage is created. Three's
// RenderTarget requires >=1 color texture, so count:0 is not a supported escape.
export function createDepthCache(gl, width, height, type) {
  if (gl.isContextLost()) return null;
  const read = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING), draw = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);
  const rb = gl.getParameter(gl.RENDERBUFFER_BINDING);
  const framebuffer = gl.createFramebuffer(), depth = gl.createRenderbuffer();
  let disposed = false;
  const cache = { width, height, framebuffer, depth, colorBytes: 0, depthType: type,
    // These two objects are created and deleted only here. dispose()/abandon()
    // and context loss are the only ways they stop being valid, and all are
    // tracked in JS. gl.isFramebuffer/isRenderbuffer are synchronous GPU
    // round trips; called on every shadow render they stalled each frame
    // (profiled as the top main-thread cost in the menu and in matches).
    valid: () => !disposed && !gl.isContextLost(),
    // Context loss already frees these GPU objects. Never submit handles from
    // the old generation after restoration (WebGL INVALID_OPERATION).
    abandon() { disposed = true; },
    dispose() { if (disposed) return; disposed = true; if (!gl.isContextLost()) { gl.deleteFramebuffer(framebuffer); gl.deleteRenderbuffer(depth); } } };
  try {
    if (!framebuffer || !depth) { cache.dispose(); return null; }
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
    const format = type === FloatType ? gl.DEPTH_COMPONENT32F : type === UnsignedShortType ? gl.DEPTH_COMPONENT16 : gl.DEPTH_COMPONENT24;
    gl.renderbufferStorage(gl.RENDERBUFFER, format, width, height);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) { cache.dispose(); return null; }
    return cache;
  } catch {
    cache.dispose(); return null;
  } finally {
    gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, read); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, draw);
  }
}
export function installDepthOnlyShadowCache(ShadowCache) {
  const p = ShadowCache.prototype, nativeFbo = p._fbo, nativeRender = p._render;
  const nativeSetStaticRoots = p.setStaticRoots;
  p.setStaticRoots = function (roots) {
    const result = nativeSetStaticRoots.call(this, roots);
    // A disabled shadow pass may never rebuild. Root ownership must retire
    // the previous caster graph immediately, independently of GPU rendering.
    this.static.length = 0;
    if (this._statSet) this._statSet.clear();
    this._statSetSrc = null;
    this._statSetLen = 0;
    // The last cull scratch also owns actor meshes until the next shadow pass.
    // A hidden/disabled pass may never run after this stage is retired.
    if (this._skippedOut) this._skippedOut.length = 0;
    return result;
  };
  p._fbo = function (rt) {
    if (!rt) return null;
    if (rt.valid) return rt.valid() ? rt.framebuffer : null;
    // After a static depth blit, resume drawing on the scene's MSAA
    // framebuffer. The single-sample resolve only holds its color texture.
    if (rt.samples > 0) {
      const draw = this.renderer.properties.get(rt).__webglMultisampledFramebuffer;
      if (draw) return draw;
    }
    return nativeFbo.call(this, rt);
  };
  p._ensureCache = function (width, height, type) {
    if (this.cache?.width === width && this.cache.height === height && this.cache.depthType === type && this.cache.valid()) return;
    this.cache?.dispose(); this.cache = createDepthCache(this.renderer.getContext(), width, height, type);
  };
  p._render = function (...args) {
    if (this.cache && !this.cache.valid()) { this.cache.dispose(); this.cache = null; this.dirty = true; }
    const wasEnabled = this.enabled;
    const result = nativeRender.apply(this, args);
    if (wasEnabled && !this.enabled && this.renderer?.getContext?.()?.isContextLost?.()) {
      this._disabledByContextLoss = true;
    }
    return result;
  };
  p.dispose = function () {
    this.enabled = false; this._disabledByContextLoss = false; this.cache?.dispose(); this.cache = null;
    this.renderer.domElement?.removeEventListener('webglcontextlost', this._depthLost);
    this.renderer.domElement?.removeEventListener('webglcontextrestored', this._depthRestore);
    if (this.renderer.shadowMap.render === this._depthHook) this.renderer.shadowMap.render = this._orig;
    this.roots.length = 0; this.static.length = 0; this.dynamic = new WeakSet();
    if (this._statSet) this._statSet.clear();
    this._statSetSrc = null;
    this._statSetLen = 0;
    if (this._dynStack) this._dynStack.length = 0;
    if (this._swappedList) this._swappedList.length = 0;
    if (this._skippedOut) this._skippedOut.length = 0;
  };
}
// Shadows are drawn every other frame on touch devices. When the first frame of
// a new light falls on the frame between, it has no shadow map yet: Three binds
// an ordinary texture in its place, and WebGL refuses every draw of an object
// that such a light can shade. Draw the shadows of that one frame.
function drawFirstShadows(sm, lights) {
  if (sm.enabled === false || sm.autoUpdate !== false || sm.needsUpdate !== false) return;
  for (let i = 0; i < lights.length; i++) if (lights[i].shadow && !lights[i].shadow.map) { sm.needsUpdate = true; return; }
}
export function attachDepthCacheLifecycle(owner, G) {
  const hook = owner.renderer.shadowMap.render;
  owner._depthHook = owner.renderer.shadowMap.render = function (lights, scene, camera) {
    drawFirstShadows(this, lights);
    return hook.call(this, lights, scene, camera);
  };
  owner._depthLost = () => {
    if (owner.enabled) owner._disabledByContextLoss = true;
    owner.cache?.abandon(); owner.cache = null; owner.dirty = true;
  };
  owner._depthRestore = () => {
    owner.cache?.abandon(); owner.cache = null; owner.dirty = true;
    if (owner._disabledByContextLoss) {
      owner._disabledByContextLoss = false;
      owner.enabled = true;
    }
    // Three recreates WebGLShadowMap before dispatching its restore listener.
    // Reconnect to that new owner, never call the stale renderer internals.
    const sm = owner.renderer.shadowMap;
    if (sm.render !== owner._depthHook) {
      owner._orig = sm.render;
      owner._depthHook = sm.render = function (lights, scene, camera) {
        drawFirstShadows(sm, lights);
        if (!owner.enabled || sm.enabled === false || scene !== G.scene || !lights.length || (sm.autoUpdate === false && sm.needsUpdate === false))
          return owner._orig.call(this, lights, scene, camera);
        return owner._render(this, lights, scene, camera);
      };
    }
  };
  owner.renderer.domElement?.addEventListener('webglcontextlost', owner._depthLost);
  owner.renderer.domElement?.addEventListener('webglcontextrestored', owner._depthRestore);
}
