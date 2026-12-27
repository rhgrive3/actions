import { getPlatformLifecycle, afterPaintSelector, createFrameFences, frameAheadSelector, PlatformFrameDriver } from './platform-lifecycle.mjs';
import { watchGuestMatchEnd } from './platform-match-watch.mjs';
import { resetPlatformInput } from './platform-input.mjs';
import { releaseHiddenRankedHost } from './platform-ranked-handoff.mjs';
import { createPlatformSimulationDebt } from './platform-simulation-debt.mjs';
import { disposePausedWorldFrame } from './idle-resources.mjs';
import { withSeparatedPresentationRandomInvoke } from '../splatoon3/runtime/clock.mjs';
import { watchNativeContextLoss } from './context-loss.mjs';
import { terminalRecoveryRequired } from '../splatoon3/runtime/recovery-gate.mjs';
import { createPracticeGraphicsDiagnostics } from './flight-log.mjs';
const INSTALLED = Symbol.for('inkwave.platform.game.v1');

export function rebasePlatformGame(game) {
  game.platform?.simulation?.reset();
  game.timer?.update?.(); game.s3Clock?.reset?.();
  game._frameCapAcc = game._frameCapElapsed = 0;
  game.fpsAcc = game.fpsN = 0;
  game._stickT = 0;
  resetPlatformInput(game.input, game.match?.controller);
  game.input?.mobile?.gyro?.resync?.();
}

// A suspended authoritative Turf host may resume with the same live match.
// Only its clock catches up; actors, projectiles and global simulation do not.
function captureHiddenHostClock(game, G, env) {
  const match = game.match, session = G.net, net = G.netm, at = env.performance?.now?.();
  if (G.mode !== 'match' || !env.document?.hidden || !match || match.mode !== 'turf' || match.attract || match.paused || match.state !== 'playing' ||
      !session?.isHost || session.state !== 'match' || !net?.isHost || net.match !== match || session.match !== net ||
      !Number.isFinite(at) || !Number.isFinite(match.time)) return null;
  return { match, session, net, hostId: session.hostId, at, remaining: Math.max(0, match.time) };
}
function resumeHiddenHostClock(saved, game, G, env) {
  if (!saved) return;
  const { match, session, net, hostId, at, remaining } = saved, now = env.performance?.now?.();
  if (game.match !== match || G.net !== session || G.netm !== net || session.match !== net || net.match !== match ||
      session.hostId !== hostId || !session.isHost || !net.isHost || session.state !== 'match' ||
      match.state !== 'playing' || match.mode !== 'turf' || match.attract || match.paused ||
      !Number.isFinite(now) || now < at || !Number.isFinite(match.time)) return;
  // A separate legitimate advance during suspension must never be rolled back.
  match.time = Math.max(0, Math.min(match.time, remaining - (now - at) / 1000));
  if (match.time <= 0) { match.setState('finish'); return true; }
}

function captureHiddenHostResult(game, G, env, startedAt = null) {
  const match = game.match, session = G.net, net = G.netm, now = env.performance?.now?.();
  const delay = match?.finishDelay?.();
  if (G.mode !== 'match' || !match || match.mode !== 'turf' || match.attract || match.paused || match.follower ||
      match.state !== 'finish' || match.result || !session?.isHost || session.state !== 'match' ||
      !net?.isHost || net.match !== match || session.match !== net || !Number.isFinite(now) ||
      !Number.isFinite(match.stateT) || match.stateT < 0 || !Number.isFinite(delay) || delay < 0) return null;
  return { match, session, net, hostId: session.hostId,
    at: Number.isFinite(startedAt) ? startedAt : now - match.stateT * 1000 };
}
function resultAfterHiddenDeadline(saved, game, G, env) {
  if (!saved) return null;
  const result = captureHiddenHostResult(game, G, env, saved.at + saved.remaining * 1000);
  return result && result.match === saved.match && result.session === saved.session &&
    result.net === saved.net && result.hostId === saved.hostId ? result : null;
}
function ownsPlatformRuntime(game, r) { return game.platform === r && !r.disposed; }
function advanceHiddenHostResult(saved, game, G, env, r) {
  if (!saved || !ownsPlatformRuntime(game, r)) return null;
  const { match, session, net, hostId, at } = saved, now = env.performance?.now?.();
  if (G.mode !== 'match' || game.match !== match || G.net !== session || G.netm !== net ||
      session.match !== net || net.match !== match || session.hostId !== hostId || !session.isHost || !net.isHost ||
      session.state !== 'match' || match.mode !== 'turf' || match.attract || match.paused || match.follower ||
      match.state !== 'finish' || match.result || !Number.isFinite(now) || now < at ||
      !Number.isFinite(match.stateT) || match.stateT < 0) return null;
  const delay = match.finishDelay?.();
  if (!Number.isFinite(delay) || delay < 0) return null;
  // Advance the existing presentation clock only. _judge sends the frozen host
  // result; no Actor, projectile, input or global simulation step is run here.
  match.stateT = Math.max(match.stateT, (now - at) / 1000);
  if (match.stateT > delay) { match._judge(); return null; }
  return Math.max(0, (delay - match.stateT) * 1000);
}
function clearHiddenHostResult(r, env) {
  const timer = r.hiddenHostResultTimer;
  r.hiddenHostResultTimer = null; r.hiddenHostResult = null;
  if (timer == null) return;
  if (typeof env.clearTimeout === 'function') env.clearTimeout(timer);
  else globalThis.clearTimeout?.(timer);
}
function scheduleHiddenHostResult(saved, game, G, env, r) {
  clearHiddenHostResult(r, env);
  if (!saved || !env.document?.hidden || !ownsPlatformRuntime(game, r)) return;
  const remaining = advanceHiddenHostResult(saved, game, G, env, r);
  if (remaining === null) return;
  const set = typeof env.setTimeout === 'function' ? env.setTimeout.bind(env) : globalThis.setTimeout?.bind(globalThis);
  if (typeof set !== 'function') return;
  r.hiddenHostResult = saved;
  // Native Match uses a strict > boundary; one timer millisecond avoids a
  // zero-delay spin at exact equality without changing that gameplay rule.
  const timer = r.hiddenHostResultTimer = set(() => {
    if (!ownsPlatformRuntime(game, r) || r.hiddenHostResult !== saved || r.hiddenHostResultTimer !== timer) return;
    r.hiddenHostResultTimer = null;
    scheduleHiddenHostResult(saved, game, G, env, r);
  }, remaining + 1);
}
function resumeHiddenHostDeadlines(game, G, env, r) {
  if (!ownsPlatformRuntime(game, r)) return;
  const saved = r.hiddenHostClock, result = r.hiddenHostResult;
  r.hiddenHostClock = null;
  clearHiddenHostDeadline(r, env); clearHiddenHostResult(r, env);
  const finished = resumeHiddenHostClock(saved, game, G, env);
  // setState emits synchronously: a listener can dispose or replace this runtime.
  if (!ownsPlatformRuntime(game, r)) return;
  advanceHiddenHostResult(result || (finished && resultAfterHiddenDeadline(saved, game, G, env)), game, G, env, r);
}
function clearHiddenHostDeadline(r, env) {
  if (r.hiddenHostTimer == null && r.hiddenHostDeadline == null) return;
  const id = r.hiddenHostTimer;
  r.hiddenHostTimer = null; r.hiddenHostDeadline = null;
  if (id == null) return;
  try {
    if (typeof env.clearTimeout === 'function') env.clearTimeout(id);
    else globalThis.clearTimeout?.(id);
  } catch {}
}
function scheduleHiddenHostDeadline(saved, game, G, env, r) {
  clearHiddenHostDeadline(r, env);
  if (!saved || !Number.isFinite(saved.remaining) || !ownsPlatformRuntime(game, r)) return;
  const set = typeof env.setTimeout === 'function' ? env.setTimeout.bind(env) : globalThis.setTimeout?.bind(globalThis);
  if (typeof set !== 'function') return;
  const now = env.performance?.now?.();
  if (!Number.isFinite(now) || now < saved.at) return;
  const delay = Math.max(0, (saved.remaining - (now - saved.at) / 1000) * 1000);
  r.hiddenHostDeadline = saved;
  r.hiddenHostTimer = set(() => {
    r.hiddenHostTimer = null;
    if (!ownsPlatformRuntime(game, r) || r.hiddenHostDeadline !== saved || r.hiddenHostClock !== saved) { r.hiddenHostDeadline = null; return; }
    r.hiddenHostDeadline = null;
    if (G.mode !== 'match' || !env.document?.hidden) return;
    const { match, session, net, hostId, at, remaining } = saved, now = env.performance?.now?.();
    if (game.match !== match || G.net !== session || G.netm !== net || session.match !== net || net.match !== match ||
        session.hostId !== hostId || !session.isHost || !net.isHost || session.state !== 'match' ||
        match.state !== 'playing' || match.mode !== 'turf' || match.attract || match.paused || match.follower ||
        !Number.isFinite(now) || now < at || !Number.isFinite(match.time)) return;
    const projected = remaining - (now - at) / 1000;
    if (projected > 0) {
      scheduleHiddenHostDeadline(saved, game, G, env, r);
      return;
    }
    match.time = 0;
    match.setState('finish');
    scheduleHiddenHostResult(resultAfterHiddenDeadline(saved, game, G, env), game, G, env, r);
  }, delay);
}

export function installPlatformGame(Game, G, env = globalThis, { importProfiler = () => import('./range-frame-profiler.mjs'), onGameplayEvent = null } = {}) {
  const P = Game.prototype;
  if (Object.hasOwn(P, INSTALLED)) return;
  Object.defineProperty(P, INSTALLED, { value: true });
  const owner = getPlatformLifecycle(env), unlock = P._onPointerUnlock;
  // Settings can change while the game is paused and the frame driver is
  // suspended. Invalidate an active profile immediately, not on the next RAF.
  const setSettings = P._setSettings;
  if (typeof setSettings === 'function') {
    P._setSettings = function (...args) {
      const result = setSettings.apply(this, args);
      const partial = args[0];
      if (partial && Object.hasOwn(partial, 'debugMode')) {
        if (partial.debugMode === false && this.platform) this.platform.profilerUrlOptIn = false;
        this.platform?.syncProfiler?.();
      }
      return result;
    };
  }
  function ensure(game) {
    if (game.platform) return game.platform;
    const r = game.platform = { owner, driver: null, off: null, canvas: null, disposers: [], rendererLost: false };
    r.simulation = createPlatformSimulationDebt(game, G, env, r);
    r.releaseMatch = match => {
      r.simulation.releaseMatch(match);
      if (r.hiddenRankedHandoff?.match === match) r.hiddenRankedHandoff = null;
      if (r.hiddenHostClock?.match === match) r.hiddenHostClock = null;
      if (r.hiddenHostDeadline?.match === match) clearHiddenHostDeadline(r, env);
      if (r.hiddenHostResult?.match === match) clearHiddenHostResult(r, env);
    };
    // #878: a follower can become the authoritative host while its tab was
    // already hidden. There is no new visibility/suspend edge at migration,
    // so the ordinary visibility listener cannot arm a host deadline.
    // NetMatch.onLeave calls this hook AFTER promoting its follower state.
    r.onHostAcquired = () => {
      if (!env.document?.hidden || !ownsPlatformRuntime(game, r)) return false;
      if (releaseHiddenRankedHost(game, G, env, r, true)) return true;
      const existing = r.hiddenHostClock;
      if (existing && existing.session === G.net && existing.net === G.netm &&
          existing.hostId === G.net?.hostId && existing.match === game.match) return false;
      r.hiddenHostClock = null;
      clearHiddenHostDeadline(r, env); clearHiddenHostResult(r, env);
      const saved = captureHiddenHostClock(game, G, env);
      if (saved) {
        r.hiddenHostClock = saved;
        scheduleHiddenHostDeadline(saved, game, G, env, r);
        return true;
      }
      const finishing = captureHiddenHostResult(game, G, env);
      if (finishing) { scheduleHiddenHostResult(finishing, game, G, env, r); return true; }
      return false;
    };
    // The platform driver replaces the source Game._loop. Own both the
    // settings toggle and legacy ?profileRange=1 on the actual RAF owner.
    // Read the URL exactly once; ordinary OFF frames do not parse anything.
    r.profilerUrlOptIn = new URLSearchParams(env.location?.search || '').get('profileRange') === '1';
    r.profilerEnabled = false;
    r.profilerEpoch = 0;
    game._rangeFrameProbe ??= null;
    let retainedAB = null;
    const clearRetainedAB = () => {
      if (retainedAB) delete retainedAB.completed;
      retainedAB = null;
    };
    r.syncProfiler = () => {
      if (!ownsPlatformRuntime(game, r)) return null;
      const requested = game.settings?.debugMode === true || r.profilerUrlOptIn;
      if (!requested) clearRetainedAB();
      // Breakdown detaches all profiler hooks so they cannot pollute its timings.
      // An explicit Debug OFF or replacement of this platform ends the session.
      const enabled = !r.profilerSuspended && requested;
      if (enabled === r.profilerEnabled) return game._rangeFrameProbe;
      r.profilerEnabled = enabled;
      const epoch = ++r.profilerEpoch;
      if (game._rangeFrameProbe) {
        if (requested && r.profilerSuspended) game._rangeFrameProbe.dispose?.({preserveCompleted:true});
        else game._rangeFrameProbe.dispose?.();
      }
      game._rangeFrameProbe = null;
      if (enabled) {
        retainedAB ??= {};
        // Reset failure state only on a new explicit OFF→ON transition. If
        // importing fails, do not retry every frame on poor mobile networks.
        r.profilerLoadError = null;
        Promise.resolve().then(importProfiler).then(({ createFrameTimingProbe }) => {
          if (!ownsPlatformRuntime(game, r) || !r.profilerEnabled || r.profilerEpoch !== epoch) return;
          game._rangeFrameProbe = createFrameTimingProbe({ env, game, retainedAB });
        }).catch(error => {
          if (ownsPlatformRuntime(game, r) && r.profilerEpoch === epoch) {
            r.profilerLoadError = String(error?.message || error);
            env.console?.warn?.('Optional range profiler unavailable:', error);
          }
        });
      }
      return game._rangeFrameProbe;
    };
    r.disposeProfiler = () => {
      clearRetainedAB();
      r.profilerEnabled = false;
      r.profilerEpoch++;
      game._rangeFrameProbe?.dispose?.();
      game._rangeFrameProbe = null;
    };
    r.syncProfiler();
    game.timer?.disconnect?.();
    game.menus?.setPlatformDriven?.(true);
    if (game.input?.mobile) game.input.mobile._platformCanRun = () => G.mode === 'match' && !!game.match && !game.match.paused && !game.menus?.current;
    const frameRate = () => (game.settings.frameRate === 60 ? 60 : 0);
    const clear = (reason) => {
      // A long foreground frame is a timing discontinuity, not a lifecycle
      // transition. Preserve queued simulation time and held/edge input. The
      // owned debt queue advances complete legal ticks in bounded slices.
      if (reason === 'timer-gap') {
        game.timer?.update?.();
        game._frameCapAcc = game._frameCapElapsed = 0;
        game._stickT = 0;
        return;
      }
      rebasePlatformGame(game);
    };
    r.off = owner.subscribe({
      suspend() {
        game.match?._simulationOwner?.suspendReplyWatch?.();
        r.guestEndWait = null;
        releaseHiddenRankedHost(game, G, env, r);
        r.hiddenHostClock = captureHiddenHostClock(game, G, env); clear();
        scheduleHiddenHostDeadline(r.hiddenHostClock, game, G, env, r);
        scheduleHiddenHostResult(captureHiddenHostResult(game, G, env), game, G, env, r);
      },
      visibility() {
        if (env.document?.hidden) {
          releaseHiddenRankedHost(game, G, env, r);
          // A prior WebGL/freeze/pagehide blocker can own the suspend already.
          // Preserve an existing interval on duplicate visibility delivery.
          if (!r.hiddenHostClock) {
            r.hiddenHostClock = captureHiddenHostClock(game, G, env);
            scheduleHiddenHostDeadline(r.hiddenHostClock, game, G, env, r);
          }
          if (!r.hiddenHostResult) scheduleHiddenHostResult(captureHiddenHostResult(game, G, env), game, G, env, r);
        } else {
          // Showing need not resume the renderer. Settle only the actual hidden
          // interval, so later visibility cycles and renderer recovery cannot
          // lose it or subtract the same elapsed time again.
          resumeHiddenHostDeadlines(game, G, env, r);
        }
      },
      prepareResume() {
        r.guestEndWait = null;
        clear(); resumeHiddenHostDeadlines(game, G, env, r); game.R?.resize?.();
      },
      resume() { game.match?._simulationOwner?.resumeReplyWatch?.(); },
      blur() { resetPlatformInput(game.input, game.match?.controller); },
      screen() { resetPlatformInput(game.input, game.match?.controller); },
    });
    const canvasRenderer = game.R;
    const canvas = canvasRenderer?.renderer?.domElement;
    let seedRendererLoss;
    if (canvas) {
      r.canvas = canvas;
      // The site composer provides main.js's existing gameplay bus. Source
      // fixtures can still import the platform owner without a site root.
      const practiceGraphics = onGameplayEvent ? (game.practiceGraphics = createPracticeGraphicsDiagnostics({
        game, G, env, on: onGameplayEvent,
      })) : null;
      if (practiceGraphics) r.disposers.push(() => {
        practiceGraphics.dispose();
        if (game.practiceGraphics === practiceGraphics) game.practiceGraphics = null;
      });
      const stillOwned = () => ownsPlatformRuntime(game, r) && game.R === canvasRenderer;
      const lost = event => {
        if (!stillOwned()) return;
        event?.preventDefault?.();
        if (r.rendererLost) return;
        r.rendererLost = true;
        // A match that rebuilds its graphics (native-context-resume.mjs) goes on in its Worker.
        if (!canvasRenderer._contextResuming) game.match?._simulationOwner?.cancelForContextLoss?.();
        canvas.setAttribute('aria-label', env.document?.documentElement?.lang?.startsWith('ja') ? '描画の復旧を待っています' : 'Waiting for graphics recovery');
        const rendererHandlesNotice = typeof game.R?._onContextLost === 'function';
        if (!rendererHandlesNotice && !r.notice && env.document?.createElement) {
          r.notice = env.document.createElement('div'); r.notice.setAttribute('role', 'status');
          r.notice.textContent = env.document.documentElement?.lang?.startsWith('ja')
            ? '描画が中断されています。復旧しない場合はページを開き直してください。現在の対戦は失われる場合があります。'
            : 'Graphics are interrupted. If recovery does not occur, reopen the page. The current battle may be lost.';
          Object.assign(r.notice.style, { position: 'fixed', top: '12px', left: '12px', right: '12px', zIndex: '10000', padding: '16px', background: '#161824', color: '#fff', font: '16px/1.5 system-ui', borderRadius: '10px' });
          env.document.body?.appendChild(r.notice);
        }
        try { practiceGraphics?.lost(); } catch { /* Diagnostics never own recovery. */ }
        owner.block('webgl', true);
      };
      const restored = event => {
        if (!stillOwned() || !r.rendererLost || game.R?.renderer?.getContext?.()?.isContextLost?.()) return;
        // A browser can restore its context while live play stays terminal.
        // Record that distinction without releasing the platform blocker.
        try { practiceGraphics?.restored(); } catch { /* Diagnostics never own recovery. */ }
        if (game.R?._contextLost) return;
        try {
          // The owned renderer already performed these steps before ready.
          if (event?.type !== 'inkwave:webgl-recovery-ready') {
            game.R.renderer.resetState?.(); game.R.resize?.();
          }
          r.rendererLost = false; r.notice?.remove(); r.notice = null; canvas.removeAttribute('aria-label'); owner.block('webgl', false);
          try { canvas.__nativeGpuWatch?.ready?.(); } catch { /* Optional incident record. */ }
        } catch (error) { env.console?.error?.('[platform] renderer restore', error); }
      };
      // Every scene, also practice and the lobby. Before the listener below, whose
      // practice log would take a new sample and hide how long the page stood still.
      const unwatchLoss = watchNativeContextLoss(canvas, () => false, { env, world: () => G, on: onGameplayEvent });
      if (unwatchLoss) r.disposers.push(unwatchLoss);
      canvas.addEventListener('webglcontextlost', lost);
      canvas.addEventListener('webglcontextrestored', restored);
      canvas.addEventListener('inkwave:webgl-recovery-ready', restored);
      r.restoreRenderer = restored; // for a match that rebuilt its graphics after the event
      seedRendererLoss = () => {
        if (!stillOwned()) return;
        if (canvasRenderer._contextRestoreRetired && canvasRenderer._contextLost) lost();
        canvasRenderer._reattachContextRecovery?.();
        if (!stillOwned()) return;
        // Renderer installs its listeners during construction, before async
        // startup. It may already be logically lost even after UA restoration.
        const physicalLoss = canvasRenderer.renderer.getContext?.()?.isContextLost?.() === true;
        if (!physicalLoss && !canvasRenderer._contextLost) return;
        if (!canvasRenderer._contextLost && physicalLoss) canvasRenderer._onContextLost?.();
        lost();
      };
      r.disposers.push(() => {
        if (game.platform === r || game.R !== canvasRenderer) canvasRenderer._retireContextRecovery?.();
        canvas.removeEventListener('webglcontextlost', lost);
        canvas.removeEventListener('webglcontextrestored', restored);
        canvas.removeEventListener('inkwave:webgl-recovery-ready', restored);
      });
    }
    r.driver = new PlatformFrameDriver(owner, (dt, elapsed, time) => {
      // A terminal offline native-world failure has only a static reload UI.
      // Stop its owned scheduler; temporary freezes and every live/connecting
      // network session still need the existing recovery/guest-timeout path.
      if (game._nativeWorldRecoveryFatal && !G.netm && (!G.net || G.net.state === 'offline')) {
        r.driver.stop();
        return;
      }
      const probe = r.syncProfiler();
      probe?.callback(elapsed);
      if (watchGuestMatchEnd(game, G, env, r) || game.frozen) { r.simulation.reset(); return; }
      const cap = frameRate();
      game._iwLastCap = cap > 0 ? cap : 60;
      // The deadline driver already admits one frame per cap slot. A second
      // dt gate would reject legitimate early 90/144 Hz slots after adaptive
      // timer compensation and recreate uneven pacing.
      const frameDt = dt;
      game._frameCapAcc = game._frameCapElapsed = 0;
      if (elapsed > 0) { game.fpsAcc += elapsed; game.fpsN++; }
      if (game.fpsAcc > .5) { game.fps = Math.round(game.fpsN / game.fpsAcc); game.fpsAcc = game.fpsN = 0; }
      // Blocked callbacks cannot measure render-first. End a trial before
      // sampling dynamic resolution, even if this callback drains the whole queue.
      const measuringRenderFirst = game.renderFirstTrialActive?.();
      const hadPendingPresent = !!game._iwPendingPresent;
      const debtBlocksRenderFirst = (measuringRenderFirst || hadPendingPresent) && r.simulation.willQueue(time, elapsed);
      if (measuringRenderFirst && debtBlocksRenderFirst) game.cancelRenderFirstTrial?.();
      if (!measuringRenderFirst || debtBlocksRenderFirst) game._dynRes(elapsed);
      const perfNow = env.performance && typeof env.performance.now === 'function' ? () => env.performance.now() : null;
      const trackWork = !!(perfNow && elapsed > 0 && (elapsed <= 0.25 || game._nativeSlowFrames?.count >= 4) &&
        game.match?.state === 'playing' && !game.match.attract && !game.match.paused && !env.document?.hidden);
      const frameStart = (probe || trackWork) && perfNow ? perfNow() : 0;
      // Render-first: queued simulation-debt ticks must run after the pending
      // presentation, as in the classic order. A callback that drains debt
      // first presents the pending step (its updates, without a draw that this
      // callback's classic presentation replaces) and then stays classic.
      const debt = hadPendingPresent && debtBlocksRenderFirst;
      probe?.beginPreFrame?.();
      try {
        if (debt && !terminalRecoveryRequired(game)) withSeparatedPresentationRandomInvoke(game._iwDrainPending, game, false);
        const simulation = r.simulation.beforeFrame(dt, elapsed, time);
        probe?.endPreFrame?.();
        // A debt limit can close this session and synchronously replace Match.
        if (!ownsPlatformRuntime(game, r)) { probe?.abortPreFrame?.(); return; }
        game._platformSimulationOptions = simulation;
        // Render-first (render-first-adapter.mjs): in split mode _frame first
        // presents the step the previous callback simulated and flushes it to
        // the GPU, then simulates the next step while the GPU draws.
        // Debt still queued after this frame drains from timers before the next
        // callback, so this callback must not leave a presentation pending.
        game._iwSplitCall = !debtBlocksRenderFirst && !r.simulation.pending && !simulation.presentationOnly &&
          typeof game.renderFirstMode === 'function' &&
          !!game.renderFirstMode(frameDt, cap > 0 ? cap : 60);
        try { game._frame(frameDt); }
        finally { game._iwSplitCall = false; game._platformSimulationOptions = null; r.simulation.afterFrame(); }
      } catch (error) {
        probe?.abortPreFrame?.();
        throw error;
      }
      const frameEnd = (probe || trackWork) && perfNow ? perfNow() : 0;
      game.flightLog?.frame?.(time, elapsed);
      if (trackWork) {
        game._iwWorkAcc = (game._iwWorkAcc || 0) + Math.max(0, frameEnd - frameStart) / 1000;
        game._iwWorkN = (game._iwWorkN || 0) + 1;
      }
      if (probe) probe.record(frameStart, frameEnd - frameStart, {
        frameRateHz: cap || 60,
        rafGapSeconds: elapsed,
        refreshHz: 0, // The platform's capped RAF cannot measure raw panel refresh.
        scale: game.R?.dynScale || 1,
        phase: game.match?.range || game.match?.opts?.range ? 'practice' :
          game.match?.attract ? 'attract' : game.match ? 'battle' : 'menu',
        stages: game.perf,
      });
    }, clear, frameRate);
    r.driver.afterPaint = afterPaintSelector(game, env);
    r.driver.fences = createFrameFences(() => game.R?.renderer?.getContext?.() ?? null);
    r.driver.ahead = frameAheadSelector(game, env);
    seedRendererLoss?.();
    r.snapshot = () => ({ ...owner.snapshot(), frame: r.driver.snapshot(), simulation: r.simulation.snapshot(), rendererLost: r.rendererLost,
      gyro: game.input?.mobile?.gyro?.platformStatus,
      audio: { state: G.audio?.ctx?.state ?? 'uninitialized', needsGesture: !!G.audio?._platformAudio?.needsGesture,
        owner: !!G.audio?._platformAudio },
      network: { readyState: G.net?.tr?.ws?.readyState ?? null, resumeChecks: G.net?.tr?._platformTransport?.resumes ?? 0,
        owner: !!G.net?.tr?._platformTransport, watchPending: G.net?.tr?._platformTransport?.watch != null },
      menu: { platformDriven: !!game.menus?._platformDriven, pendingRAF: game.menus?._raf ? 1 : 0 } });
    clear();
    return r;
  }
  P._loop = function () { ensure(this).driver.start(); };
  P._onPointerUnlock = function (...args) {
    if (!owner.active || !owner.focused || env.document?.hidden) { this._relock = true; return; }
    return unlock?.apply(this, args);
  };
  P.disposePlatform = function () {
    const r = this.platform; if (!r || r.disposed) return;
    clearTimeout(this._resultsMusicTimer); this._resultsMusicTimer = null;
    r.disposed = true;
    r.guestEndWait = null;
    r.hiddenHostClock = null;
    clearHiddenHostDeadline(r, env); clearHiddenHostResult(r, env);
    r.driver.dispose(); r.off(); r.disposeProfiler?.();
    r.notice?.remove(); for (const dispose of r.disposers) dispose();
    disposePausedWorldFrame(this);
    this.menus?.setPlatformDriven?.(false); this.input?.disposePlatform?.();
    G.audio?.disposePlatform?.();
    if (r.rendererLost) owner.block('webgl', false);
    this.platform = null;
  };
}
