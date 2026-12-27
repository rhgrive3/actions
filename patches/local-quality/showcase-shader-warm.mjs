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

let warmTarget = null;
// renderer.compileAsync (or compile) of scene for an off-screen target; the
// caller's target is restored before this returns. Returns the promise.
export function compileForTarget(renderer, scene, camera, THREE, targetScene = undefined) {
  const r = renderer;
  if (!warmTarget && THREE?.WebGLRenderTarget) warmTarget = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType });
  const canTarget = !!(warmTarget && r.setRenderTarget && r.getRenderTarget);
  const rt0 = canTarget ? r.getRenderTarget() : null;
  try {
    if (canTarget) r.setRenderTarget(warmTarget);
    if (r.compileAsync) return targetScene === undefined ? r.compileAsync(scene, camera) : r.compileAsync(scene, camera, targetScene);
    return Promise.resolve(targetScene === undefined ? r.compile(scene, camera) : r.compile(scene, camera, targetScene));
  } finally {
    if (canTarget) r.setRenderTarget(rt0);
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
    if (showcase.r) promise = promise.then(() => {
      if (showcase._iwWarmHold === hold && resultsHeld(showcase)) return compileForTarget(showcase.r, showcase.scene, showcase.camera);
    });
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
