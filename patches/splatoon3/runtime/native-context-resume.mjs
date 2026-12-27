// Continue an offline native match after its WebGL context was lost.
//
// The match itself lives in the match Worker and on the CPU: owned cells, score,
// clock, actors and shots never depend on the GPU. What the GPU alone held is
// made again here, in this order, while the match stays paused:
//   baked textures, sky, reflections, post targets   Renderer._rebuildContextTargets
//   stage vertices and pictures                       loaded again (applyNativeQuality)
//   flying ink shapes                                 loaded again (FX.reloadInkVolumes)
//   ink atlas                                         drawn again from the ink log
//   fine ink pages                                    drawn again from their records
//   shader programs                                   as at the start of a match (_warmCharacters)
// Everything else still has its CPU arrays and Three sends it on first use.
//
// Any doubt ends in the reload screen shown before this existed: the picture
// must never differ from the score.
import * as THREE from 'three';
import { InkLog } from './ink-log.mjs';

export const RESUMES_PER_MATCH = 2;
// Safari does not always send webglcontextrestored. Counted while visible.
export const RESTORE_WAIT_MS = 10000;
export const REBUILD_WAIT_MS = 180000;

const nextFrame = () => new Promise((resolve) => (globalThis.requestAnimationFrame || setTimeout)(resolve));

/** Only a match whose whole state is outside the GPU, and only a few times. */
export function canResumeContext(game, G) {
  const m = G.match, world = game?.nativeWorld;
  return !!(m && game.match === m && !m.attract && (m.state === 'playing' || m.state === 'intro') &&
    world && !world.disposed && world.textureProfile &&
    game.matchWorkerStats?.state === 'running' && m._inkLog?.complete &&
    !G.netm && !G.net?.active && (!G.net || G.net.state === 'offline') &&
    !game._nativePendingBuild && !game._nativeWorldRecoveryFatal && game.platform?.restoreRenderer &&
    (m._contextResumes || 0) < RESUMES_PER_MATCH);
}

// Owners made before the loss still delete their old objects later. Those are
// already gone, and WebGL answers each such call with an error.
const KINDS = ['Buffer', 'Framebuffer', 'Program', 'Renderbuffer', 'Shader', 'Texture', 'VertexArray'];
const madeBy = new WeakMap(); // context -> objects made since its last loss
export function ignoreStaleDeletes(gl) {
  const known = madeBy.has(gl);
  madeBy.set(gl, new WeakSet());
  if (known) return;
  for (const kind of KINDS) {
    const make = gl['create' + kind], drop = gl['delete' + kind];
    gl['create' + kind] = function (...args) {
      const made = make.apply(this, args);
      if (made) madeBy.get(gl).add(made);
      return made;
    };
    gl['delete' + kind] = function (object) {
      if (!object || madeBy.get(gl).has(object)) return drop.call(this, object);
    };
  }
}

function showNotice(doc) {
  const box = doc.createElement('div'), text = doc.createElement('p'), button = doc.createElement('button');
  box.className = 'iw-context-resume';
  box.setAttribute('role', 'status');
  box.style.cssText = 'position:fixed;inset:0;z-index:2147483640;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;padding:24px;background:rgba(12,14,28,.94);color:#fff;font:600 16px/1.5 system-ui;text-align:center';
  text.textContent = '描画が途切れたため、試合を一時停止しました。描画を作り直しています。塗りとスコアはそのまま残ります。';
  button.type = 'button';
  button.textContent = '待たずに再読み込み（試合は終わります）';
  button.style.cssText = 'padding:9px 14px;border-radius:6px;border:1px solid #bbc1c8;background:#2b323a;color:#fff;font:14px system-ui';
  button.addEventListener('click', () => globalThis.location.reload());
  box.append(text, button);
  doc.body.appendChild(box);
  return box;
}

/** Draw the ink atlas again. Cells, score and version are not touched. */
export async function redrawInk(paint, log, step) {
  const r = paint.renderer, faces = paint.level.faces;
  const within = (work) => {
    const target = r.getRenderTarget(), face = r.getActiveCubeFace(), mip = r.getActiveMipmapLevel();
    r.setRenderTarget(paint.rt);
    try { return work(); }
    finally { r.setRenderTarget(target, face, mip); }
  };
  within(() => {
    const color = r.getClearColor(new THREE.Color()), alpha = r.getClearAlpha();
    r.setClearColor(0x000000, 0);
    r.clear(true, false, false);
    r.setClearColor(color, alpha);
  });
  paint.quads = 0;
  paint._hiddenQuads = null; // kept back while the page was hidden, and in the log too
  const run = log.replay(
    (id, ...quad) => paint._pushQuad(faces[id], ...quad),
    (dry) => {
      paint.dryMesh.visible = dry > 0;
      paint._dryU.uDry.value = dry;
      try { paint._drawQuads(); }
      finally { paint.dryMesh.visible = false; }
    }
  );
  while (!within(() => run.next()).done) await step();
}

// A quality change already loads the stage's vertices and pictures again and
// keeps physics, navigation and ink. Forget what is shown, so that the present
// quality counts as a change, and offer none of the lost pictures for reuse.
async function reloadStage(world, applyQuality) {
  await world.qualityOperation?.promise;
  world.textureProfile = world.displayOptimization = null;
  world.display.currentTextures = undefined;
  world.contextResumed();
  await applyQuality();
  if (!world.textureProfile) throw Error('Stage not loaded: ' + (world.metrics.qualityError || 'cancelled'));
}

// A match starts with every program linked and drawn once. The new context has
// none of them; without this each one stops the resumed match at its first use.
async function prepareDraws(game, m, current) {
  m._contextRebuilding = true;
  for (const { character } of m.actors) if (character) character._warmed = null; // prepared once, for the lost context
  try { await game._warmCharacters?.(m, { current }); }
  finally { m._contextRebuilding = false; }
}

/** For a match whose Worker is ready, before its first step.
 *  apply, deps: the page's own answer to a changed quality setting. The object made
 *  here outlives the match, so nothing it holds may be made where the match starts:
 *  a function from there keeps that whole match in memory.
 *  ?nativePerfDisable=context-resume keeps the reload screen. */
export function installContextResume(game, G, m, apply, deps) {
  if (/[?&]nativePerfDisable=(?:[^&]*,)?context-resume(?:[,&]|$)/.test(globalThis.location?.search ?? '')) return;
  m._inkLog = new InkLog();
  game._contextResume ??= createContextResume(game, G, qualityOf(game, G, apply, deps));
}

const qualityOf = (game, G, apply, deps) => () => apply(game, game.settings, game.mobile, { G, ...deps });

/** The object Renderer asks when the context goes and comes back in a match. */
export function createContextResume(game, G, applyQuality, env = globalThis) {
  const doc = env.document;
  let op = null;

  const disarm = () => {
    env.clearTimeout(op.timer);
    doc.removeEventListener('visibilitychange', op.arm);
  };
  const arm = (ms) => {
    if (op.arm) disarm();
    const own = op;
    op.arm = () => {
      env.clearTimeout(own.timer);
      if (!doc.hidden) own.timer = env.setTimeout(() => fail(own, Error('timeout')), ms);
    };
    doc.addEventListener('visibilitychange', op.arm);
    op.arm();
  };
  const end = () => {
    disarm();
    op.R._contextResuming = false;
    op.notice.remove();
    op = null;
  };
  function fail(own, error) {
    if (op !== own) return;
    env.console?.warn('[inkwave] match could not continue after a context loss', error);
    own.abort.abort();
    own.world.qualityOperation?.controller.abort();
    end();
    own.R._contextLost = own.R._contextLostInMatch = true;
    own.match.paused = true;
    own.match._simulationOwner?.cancelForContextLoss?.();
    own.R._showContextRecovery();
    own.R.renderer.domElement.__nativeGpuNote?.();
  }

  async function rebuild(own) {
    const { R, match: m, world, abort: { signal } } = own, r = R.renderer, gl = r.getContext(), paint = G.paint, stats = game.matchWorkerStats;
    const current = () => op === own && !signal.aborted && G.match === m && game.nativeWorld === world && !world.disposed && !gl.isContextLost();
    const step = async () => {
      do await nextFrame(); while (doc.hidden && op === own);
      if (!current()) throw Error('Context or match changed');
    };
    await step();
    // The clouds drift: bake the sky for the moment it had when the stage loaded.
    const { uTime } = G.env.U, now = uTime.value, baked = G.env._envBakeTime ?? now;
    uTime.value = baked;
    try { R._rebuildContextTargets(current, true); }
    finally {
      uTime.value = now;
      G.env._envBakeTime = baked;
    }
    await step();
    // Replies to steps sent before the loss still move the match and its ink.
    while (stats.state === 'running' && stats.received < stats.sent) await step();
    if (stats.state !== 'running' || !m._inkLog?.complete) throw Error('Match thread stopped');
    await reloadStage(world, applyQuality);
    await G.fx?.inkVolumeReady; // asked for again by _rebuildContextTargets
    await step();
    await redrawInk(paint, m._inkLog, step);
    paint.nativeDetail?.contextRestored();
    r._iwPaintWarmGl = null;
    if (r.shadowMap) r.shadowMap.needsUpdate = true;
    game.shadowCache?.invalidate();
    // Link the programs without holding the page, for the target they draw into.
    const target = r.getRenderTarget();
    let linked;
    try {
      r.setRenderTarget(G.post?.composer?.renderTarget1 || paint.rt);
      linked = r.compileAsync(G.scene, G.camera);
    } finally { r.setRenderTarget(target); }
    await linked;
    await step();
    R._contextLost = R._contextLostInMatch = false;
    // The whole scene is new to this context. Draw it once and wait for the GPU,
    // so that the time set aside for the hidden rest is spent on the rest.
    R.render();
    r.setRenderTarget(null);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    r.setRenderTarget(target);
    await step();
    await prepareDraws(game, m, current);
    await step();
    R.render(); // a paused touch device draws no frame of its own
    if (R._contextLost || !current()) throw Error('Context lost while drawing');
    m._contextResumeMs = Math.round(env.performance.now() - own.since);
    end();
    r.domElement.__nativeGpuResumed?.(); // the match goes on: no step down for the next
    game.platform.restoreRenderer();
  }

  return {
    /** True: the loss is handled here. The pause menu waits below the notice. */
    lost(R) {
      if (op) {
        fail(op, Error('Context lost again'));
        return true;
      }
      if (!canResumeContext(game, G)) return false;
      const m = G.match;
      R._contextResuming = true; // replies on their way still count
      m._contextResumes = (m._contextResumes || 0) + 1;
      game.pause();
      m.paused = true;
      game.nativeWorld.qualityOperation?.controller.abort();
      op = { R, match: m, world: game.nativeWorld, abort: new AbortController(), notice: showNotice(doc), since: env.performance.now(), started: false };
      arm(RESTORE_WAIT_MS);
      return true;
    },
    /** The context went away again. Before its first return this is no news. */
    lostAgain() {
      if (op?.started) fail(op, Error('Context lost again'));
    },
    restored() {
      const own = op;
      if (!own) return false;
      if (own.started) fail(own, Error('Context lost again'));
      else {
        own.started = true;
        ignoreStaleDeletes(own.R.renderer.getContext());
        arm(REBUILD_WAIT_MS);
        rebuild(own).catch((error) => fail(own, error));
      }
      return true;
    },
  };
}
