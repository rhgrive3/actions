// Retain a GPU-only snapshot of the final onscreen composer output during offline pause.
// WebGL's default drawing buffer is NOT retained after page composition. Skipping every
// subsequent draw can make the frozen arena black, even while its DOM menu stays visible.
// This captures exactly once per invalidation, then presents one cheap fullscreen triangle
// per visible frame. No CPU readback and no global preserveDrawingBuffer performance cost.
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const PAUSE_QUAD_DISPOSE = Symbol.for('inkwave.pauseFrameRetention.dispose');

function snapshotMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { tFrame: { value: null } },
    vertexShader: `varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    // The snapshot was copied from the *finished* sRGB drawing buffer, after
    // output colour management. Do not tone-map or gamma-transform it again.
    fragmentShader: `uniform sampler2D tFrame;
varying vec2 vUv;
void main() { gl_FragColor = texture2D(tFrame, vUv); }`,
    depthTest: false, depthWrite: false, toneMapped: false,
    blending: THREE.NoBlending,
  });
}

function disposePausedQuad(owner) {
  if (!owner._pauseQuad) return;
  owner._pauseQuad.material?.dispose?.();
  owner._pauseQuad = null;
}

export function installPausedFrameRetention(Renderer) {
  if (Renderer.prototype.capturePausedFrame) return;

  Renderer.prototype.releasePausedFrame = function () {
    this._pauseSnapshot?.dispose();
    this._pauseSnapshot = null;
    // FullScreenQuad's geometry is shared by Three's postprocessing passes;
    // keep the quad and its ShaderMaterial alive across pause/resume cycles
    // so resuming/re-pausing never triggers a synchronous shader recompile.
    if (this._pauseQuad?.material?.uniforms?.tFrame) {
      this._pauseQuad.material.uniforms.tFrame.value = null;
    }
  };

  if (!Renderer.prototype.dispose?.[PAUSE_QUAD_DISPOSE]) {
    const prevDispose = Renderer.prototype.dispose;
    const wrappedDispose = function (...args) {
      this.releasePausedFrame?.();
      disposePausedQuad(this);
      return typeof prevDispose === 'function' ? prevDispose.apply(this, args) : undefined;
    };
    wrappedDispose[PAUSE_QUAD_DISPOSE] = true;
    Renderer.prototype.dispose = wrappedDispose;
  }

  Renderer.prototype.capturePausedFrame = function () {
    const r = this.renderer, gl = r?.getContext?.();
    if (!r || gl?.isContextLost?.()) {
      this.releasePausedFrame();
      if (gl?.isContextLost?.()) disposePausedQuad(this);
      return false;
    }
    const size = r.getDrawingBufferSize(this._pauseBufferSize || (this._pauseBufferSize = new THREE.Vector2()));
    const width = Math.floor(size.x), height = Math.floor(size.y);
    if (width < 1 || height < 1) { this.releasePausedFrame(); return false; }
    // Only the final default framebuffer has the OutputPass's finished colour.
    // Never accidentally cache an HDR intermediate composer target.
    if (r.getRenderTarget?.() !== null) { this.releasePausedFrame(); return false; }
    try {
      // The final default framebuffer already owns the finished pixels. Retire
      // HDR/MSAA attachments BEFORE allocating the full-size snapshot, rather
      // than briefly owning both on memory-constrained iPad GPUs.
      if (this.composer?.renderToScreen !== false) this.composer?.releaseInactiveTargets?.();
      let snapshot = this._pauseSnapshot;
      if (!snapshot || snapshot.image.width !== width || snapshot.image.height !== height) {
        this.releasePausedFrame();
        snapshot = new THREE.FramebufferTexture(width, height);
        snapshot.generateMipmaps = false;
        snapshot.minFilter = snapshot.magFilter = THREE.LinearFilter;
        snapshot.colorSpace = THREE.NoColorSpace;
        this._pauseSnapshot = snapshot;
      }
      // GPU->GPU framebuffer copy, performed before the browser composites/clears it.
      // In WebGL2, copyFramebufferToTexture reads from READ_FRAMEBUFFER; bind null
      // explicitly when a stale non-null READ_FRAMEBUFFER is active, then restore it.
      const hasReadFbo = !!(gl && gl.READ_FRAMEBUFFER != null && gl.READ_FRAMEBUFFER_BINDING != null &&
        typeof gl.getParameter === 'function' && typeof gl.bindFramebuffer === 'function' && !gl.isContextLost?.());
      let prevRead = null, switchedRead = false;
      if (hasReadFbo) {
        prevRead = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
        if (prevRead !== null) {
          r.state?.bindFramebuffer?.(gl.READ_FRAMEBUFFER, null);
          gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
          switchedRead = true;
        }
      }
      try {
        r.copyFramebufferToTexture(snapshot);
      } finally {
        if (switchedRead && !gl.isContextLost?.()) {
          r.state?.bindFramebuffer?.(gl.READ_FRAMEBUFFER, prevRead);
          gl.bindFramebuffer(gl.READ_FRAMEBUFFER, prevRead);
        }
      }
      return true;
    } catch {
      this.releasePausedFrame();
      return false; // caller keeps the full-render fallback if copying is unavailable
    }
  };

  Renderer.prototype.presentPausedFrame = function () {
    const r = this.renderer, snapshot = this._pauseSnapshot;
    if (!r || !snapshot) return false;
    const gl = r.getContext?.();
    if (gl?.isContextLost?.()) {
      this.releasePausedFrame();
      disposePausedQuad(this);
      return false;
    }
    const size = r.getDrawingBufferSize(this._pauseBufferSize || (this._pauseBufferSize = new THREE.Vector2()));
    if (snapshot.image.width !== Math.floor(size.x) || snapshot.image.height !== Math.floor(size.y)) {
      this.releasePausedFrame();
      return false;
    }
    const previousTarget = r.getRenderTarget(), previousAutoClear = r.autoClear;
    try {
      const quad = this._pauseQuad || (this._pauseQuad = new FullScreenQuad(snapshotMaterial()));
      quad.material.uniforms.tFrame.value = snapshot;
      r.setRenderTarget(null);
      r.autoClear = true;
      quad.render(r);
      return true;
    } catch {
      this.releasePausedFrame();
      return false;
    } finally {
      r.autoClear = previousAutoClear;
      r.setRenderTarget(previousTarget);
    }
  };
}
