// Showcase shader warm-up (2026-12-20).
//
// three keys a shader program by the render target it is drawn into: tone
// mapping and the output colour space apply only on the screen. The showcase
// (results podium, lobby set, pedestal, portraits) always draws into an HDR
// target, but its warm-ups compiled while the screen was the current target,
// so they built programs that are never used, and the real ones were compiled
// and linked synchronously on the first frames. compileForTarget compiles
// against a small HalfFloat target instead; program keys do not depend on the
// target's size, sample count or format, only on drawing off screen.
//
// Results podium: keep the podium at its first frame until its shader
// programs have linked and the actors have mounted their selected heads.
//
// showResults builds new Character instances, drums, confetti and sparkles,
// then starts renderer.compileAsync for them (resource-adapter.mjs). On the
// first podium frames every one of those programs is used. If the driver is
// still linking them, the first draw waits on the link
// (gl.getProgramParameter), which a device profile showed as one frame of
// 1.3-1.5 s and three more of 0.3-1.3 s on results entry.
//
// While the compile promise is pending (at most HOLD_MAX_MS), the podium
// stays exactly as on its first frame: its clock does not advance
// (update(0)), and its overlay, whose opacity is eOut3(fadeIn = 0) = 0 on that
// frame, is not drawn. The lobby set, the results UI and the rest of the
// frame keep running. When the programs are ready the podium starts from
// t = 0 with the same schedule as before (drop-in, confetti, camera), only
// later by the link time. Without KHR_parallel_shader_compile three cannot
// poll the link status and resolves compileAsync after its 10 ms timer, so
// the podium is held for about one frame and then links on its first draw.

export const HOLD_MAX_MS = 2000;

const warmRenderers = new WeakMap();

function warmTargetFor(r, entry, THREE) {
  if (!r.setRenderTarget || !r.getRenderTarget) return null;
  if (!entry) {
    if (!THREE?.WebGLRenderTarget) return null;
    entry = { THREE, info: null, target: null, retired: false };
    warmRenderers.set(r, entry);
    const dispose = r.dispose;
    if (typeof dispose === 'function') {
      r.dispose = function disposeWarmRenderer(...args) {
        const { target, info } = entry;
        entry.retired = true;
        entry.target = entry.info = entry.THREE = null;
        if (r.dispose === disposeWarmRenderer) r.dispose = dispose;
        let result;
        try {
          if (target && info === r.info && !r.getContext?.()?.isContextLost?.()) target.dispose();
        } finally {
          result = dispose.apply(this, args);
        }
        return result;
      };
    }
  }
  // Three replaces renderer.info with its GL state on every context restore.
  // Release our old target without invoking its old GL disposal listener.
  if (!entry.target || entry.info !== r.info) {
    entry.target = null;
    entry.info = r.info;
    entry.target = new entry.THREE.WebGLRenderTarget(4, 4, { type: entry.THREE.HalfFloatType });
  }
  return entry.target;
}

// renderer.compileAsync (or compile) of scene for an off-screen target; the
// caller's target is restored before this returns. Returns the promise.
export function compileForTarget(renderer, scene, camera, THREE, targetScene = undefined) {
  const r = renderer;
  const entry = warmRenderers.get(r);
  if (entry?.retired) return Promise.resolve();
  const target = warmTargetFor(r, entry, THREE);
  const rt0 = target ? r.getRenderTarget() : null;
  const face = target ? r.getActiveCubeFace?.() : undefined;
  const mip = target ? r.getActiveMipmapLevel?.() : undefined;
  try {
    if (target) r.setRenderTarget(target);
    if (r.compileAsync) return targetScene === undefined ? r.compileAsync(scene, camera) : r.compileAsync(scene, camera, targetScene);
    return Promise.resolve(targetScene === undefined ? r.compile(scene, camera) : r.compile(scene, camera, targetScene));
  } finally {
    if (target) {
      if (face === undefined && mip === undefined) r.setRenderTarget(rt0);
      else r.setRenderTarget(rt0, face ?? 0, mip ?? 0);
    }
  }
}
const now = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
const NO_CHARS = Object.freeze([]);

// The studio creates fresh actors, even for looks already used in the match.
// Their selected faces and hair mount asynchronously. A fast shader link must
// not reveal the procedural heads while the pack is still being applied.
// Guard the visual group, not root.visible, which the landing choreography
// writes every frame. The studio owns and disposes these characters. Native
// looks without an optional pack need no guard.
function waitForPodiumLook(character) {
  const ready = character?._localOctolingHeadReady;
  if (!ready && !character?.style?.referenceHair) return;
  const model = character.model;
  if (!model) return ready;
  model.visible = false;
  // A missing pack, failed decode or rejected mount leaves only this slot
  // empty. A mount after the shared deadline can still join the animation.
  if (ready) return ready.then(mounted => {
    if (mounted && !character._sourceMotionDisposed && character.model === model) model.visible = true;
  });
}

export function holdResultsUntilLinked(showcase, promise) {
  if (!showcase) return;
  let hold = null;
  const heads = showcase.chars?.map(waitForPodiumLook).filter(Boolean);
  if (heads?.length) {
    promise = Promise.allSettled([promise, ...heads]);
    // A mounted head brings materials the first compile could not see. Link those
    // too while the podium is still held, not in its first frame.
    if (showcase.r) {
      // Keep the constructors, not an old target, if the renderer is replaced
      // while the head is loading. Its second compile still needs HDR keys.
      const THREE = warmRenderers.get(showcase.r)?.THREE;
      promise = promise.then(() => {
        if (showcase.r && showcase._iwWarmHold === hold && resultsHeld(showcase)) {
          return compileForTarget(showcase.r, showcase.scene, showcase.camera, THREE);
        }
      });
    }
  }
  if (!promise || typeof promise.then !== 'function') { showcase._iwWarmHold = null; return; }
  hold = { until: now() + HOLD_MAX_MS };
  showcase._iwWarmHold = hold;
  const release = () => { if (showcase._iwWarmHold === hold) showcase._iwWarmHold = null; };
  promise.then(release, release);
}

export function resultsHeld(showcase) {
  const hold = showcase?._iwWarmHold;
  if (!hold) return false;
  if (showcase.mode !== 'results' || now() >= hold.until) { showcase._iwWarmHold = null; return false; }
  return true;
}

export function installResultsWarmHold(Showcase) {
  const proto = Showcase?.prototype;
  if (!proto || proto._iwResultsWarmHold) return;
  const update = proto.update, render = proto.render;
  proto.update = function (dt) { return update.call(this, resultsHeld(this) ? 0 : dt); };
  proto.render = function (...args) {
    if (!resultsHeld(this)) return render.apply(this, args);
    // No podium overlay this frame (it would be fully transparent); the
    // lobby set and the studio bookkeeping still run.
    const chars = this.chars;
    this.chars = NO_CHARS;
    try { return render.apply(this, args); } finally { this.chars = chars; }
  };
  proto._iwResultsWarmHold = true;
}
