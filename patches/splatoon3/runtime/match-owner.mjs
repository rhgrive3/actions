import { characterThrottleSlot } from '../../local-quality/distance-offscreen-throttle.mjs';
import { on } from '../../../src/core/ctx.js';
import { createWorkerAimSettingsDelta } from './match-aim-settings.mjs';
import { runSimulation } from './clock.mjs';
import {
  capturePadMotion,
  mirrorTargets,
  paintBorders,
  signalInput,
  forwardMap,
  captureVerifyTicks,
  compareVerifyTicks,
  createMailbox,
  cameraSample,
  sampleInput,
  fields,
  withRandom,
  packFaces,
} from './match-bridge.mjs';
import { present } from './match-view.mjs';
import { clearWorkerWorldModels } from './match-world-models.mjs';
import { retireWorkerFlyingEffects } from './match-flying-view.mjs';
import { disposeWeaponPresentation } from './match-weapon-view.mjs';
import { createSmoother } from './match-smooth.mjs';
import { createAimView } from './match-aim-view.mjs';
import { workerCustomRules } from './custom-match-install.mjs';
import { clearWorkerHud } from './match-worker-hud.mjs';
import { NativeLevel } from '../../native-stages/runtime/engine.mjs';
import { nativeStageBuild } from '../../native-stages/runtime/build-config.mjs';

const setups = new WeakMap();
const TICK = 1 / 60;
const REPLY_TIMEOUT_MS = 10000;
const STARTUP_TIMEOUT_MS = 60000;
const MAX_DEFERRED_AIM_INTERVALS = 1024;
// Fixed steps sent but not yet answered. A device that cannot keep up plays
// in slow motion past this point; without a limit every input waits behind an
// ever longer queue. 12 steps are 0.2 s of game time.
export const MAX_OUTSTANDING_TICKS = 12;
const MAX_VERIFY_REPLIES = 64;
const MAX_VERIFY_PENDING_TICKS = 480;
export function setup(m) {
  const values = [],
    random = Math.random;
  withRandom(
    () => {
      const v = random();
      values.push(v);
      return v;
    },
    () => m.setup()
  );
  setups.set(m, values);
}

function initial(G, m, game) {
  const { duration, difficulty, weapon, playerName, style, noBots, autopilot, teamSize } = m.opts;
  const opts = { duration, difficulty, weapon, playerName, style, noBots, autopilot, teamSize, mode: 'turf' };
  // The published world has already released manifest.faces and the GPU
  // vertex/index arrays. Project only the live chart inputs, never a mesh.
  // The rows go as columns: as objects they are a 24 MB peak on both sides.
  const facePack = G.level.faces.length ? packFaces(G.level.faces) : null;
  const faces = facePack ? null : G.level.faces.map((f) => ({
    origin: f.origin.toArray(),
    u: f.u.toArray(),
    v: f.v.toArray(),
    n: f.n.toArray(),
    su: f.su,
    sv: f.sv,
    nu: f.nu,
    nv: f.nv,
    cu: f.cu,
    cv: f.cv,
    grid: f.grid,
    object: f.object,
    triangles: f.triangles,
    bounds: f.bounds,
    area: f.area,
  }));
  const nav = {};
  for (const key of ['step', 'x0', 'z0', 'nx', 'nz', 'cells', 'nodes', 'valid', 'validIds', 'nativeSpawnNodeIds'])
    nav[key] = G.nav[key];
  const level = { ...G.level.data, manifest: { ...G.level.manifest, faces } };
  const loadout = m.local?.s3?.loadout, rules = workerCustomRules(m);
  const offlineSetup = loadout || rules ? { loadout, rules } : null;
  return {
    type: 'init',
    ...(game._iwABFixture?.setupObserved && !G.netm ? { offlineProfileSeed: game._iwABFixture.seed } : {}),
    opts,
    ...(offlineSetup ? { offlineSetup } : {}),
    nav,
    random: setups.get(m),
    time: G.time,
    settings: G.settings,
    mobile: fields(game.mobile),
    profile: game.profile,
    teamHex: G.teamHex,
    quality: fields(G.quality),
    // ?nativePerfDisable=unseen-poses poses every bot on every step again.
    unseenPoses: !/[?&]nativePerfDisable=(?:[^&]*,)?unseen-poses(?:[,&]|$)/.test(globalThis.location?.search ?? ''),
    level,
    ...(facePack ? { facePack } : {}),
    optimization: G.level._nativeOptimization,
    size: G.paint.size,
    cell: G.paint.cell,
    camera: cameraSample(G),
    slots: m.actors.map((a) => characterThrottleSlot(a.character)),
    weapons: m.actors.map((a) => a.weaponId),
    grid: G.paint.grid.length,
    turfTotal: G.paint.turfTotal,
  };
}

export function prepare(game, G, m, flow, mode, { reuseTurfPack = true } = {}) {
  const stats = (game.matchWorkerStats = {
    state: 'loading',
    sent: 0,
    received: 0,
    ticks: 0,
    sentTicks: 0,
    droppedSeconds: 0,
    presented: 0,
    presentMs: 0,
    maxPresentMs: 0,
    viewDelaySteps: 0,
    verified: 0,
    maxPending: 0,
    maxAckMs: 0,
    maxBatch: 0,
    maxPaintBytes: 0,
    paintBytes: 0,
    nativeTurfPack: 'not-sent',
    nativeTurfPackBytes: 0,
    compared: 0,
    comparedSamples: 0,
    verifiedSamples: 0,
    mismatches: 0,
    withinTolerance: 0,
    maxPositionM: 0,
    maxVelocityMps: 0,
  });
  const verify = mode === 'verify';
  return new Promise((resolve) => {
    let worker,
      disposed = false,
      started = false,
      checking = false;
    // Record protocol boundaries, not a guessed root cause. No per-frame probes.
    let stage = 'construct';
    let map,
      sentOfflineSetup = false,
      bordersOf,
      restoreTargets,
      lastMapPacket = 0;
    const pending = new Map();
    let replyTimer, replyDue = 0;
    let suspended = game.platform?.owner?.active === false;
    let startupWatch, startupBudget = STARTUP_TIMEOUT_MS;
    function stopStartupWatch() {
      const watch = startupWatch;
      if (!watch) return;
      startupWatch = undefined;
      clearTimeout(watch.timer);
      startupBudget = Math.min(startupBudget, Math.max(0, watch.due - performance.now()));
    }
    function armStartupWatch() {
      if (disposed || started || suspended || startupWatch) return;
      const watch = startupWatch = { due: performance.now() + startupBudget };
      watch.timer = setTimeout(() => {
        // A callback queued before a suspend/retirement cannot affect the
        // current startup owner, even if a fresh timer has already been armed.
        if (startupWatch !== watch) return;
        stopStartupWatch();
        if (disposed || started || suspended) return;
        if (game.match !== m || G.match !== m || G.netm || !flow.current()) return close();
        if (startupBudget > 0) return armStartupWatch();
        fail('Worker startup timeout', 'startup-timeout');
      }, Math.ceil(startupBudget));
    }
    function clearReplyWatch() {
      clearTimeout(replyTimer);
      replyTimer = undefined;
      replyDue = 0;
    }
    function checkReplies() {
      replyTimer = undefined;
      if (disposed || suspended || !pending.size) return clearReplyWatch();
      if (game.match !== m || G.match !== m || G.netm || !flow.current()) return close();
      const left = replyDue - performance.now();
      if (left > 0) replyTimer = setTimeout(checkReplies, Math.ceil(left));
      else fail('No Match Worker reply while tracking outstanding simulation', 'reply-timeout');
    }
    function noteReplyProgress() {
      if (!pending.size || disposed || suspended) return clearReplyWatch();
      replyDue = performance.now() + REPLY_TIMEOUT_MS;
      if (replyTimer === undefined) replyTimer = setTimeout(checkReplies, REPLY_TIMEOUT_MS);
    }
    const paint = G.paint;
    const viewProjectiles = G.projectiles;
    const smooth = verify ? null : createSmoother(m, viewProjectiles);
    // ?nativePerfDisable=aim-view shows the view and charge of the last answer only.
    const aimView = verify || /[?&]nativePerfDisable=(?:[^&]*,)?aim-view(?:[,&]|$)/.test(globalThis.location?.search ?? '')
      ? null : createAimView(G, m, game.input);
    if (verify) paint._workerDirty = new Set();
    let debugSink, workerTrace, debugEpoch;
    function traceFor() {
      const current = game._iwDebugTimeline;
      if (current !== debugSink || current?.captureEpoch !== debugEpoch) {
        workerTrace?.close();
        debugSink = current;
        debugEpoch = current?.captureEpoch;
        workerTrace = current?.createMatchWorker?.();
      }
      return workerTrace;
    }
    const mailbox = createMailbox((message) => {
      game._iwDebugPhases?.stampSend(message, pending.get(message.frames[0].id)?.sent);
      const trace = traceFor();
      let timing;
      if (trace) for (const f of message.frames) {
        const t = pending.get(f.id)?.timeline;
        if (t?.trace === trace) { timing=t; break; }
      }
      if (timing) {
        timing.oldestQueued=pending.get(message.frames[0].id)?.sent;
        trace.dispatch(message,[],timing,()=>worker.postMessage(message));
      } else worker.postMessage(message);
      game._iwDebugPhases?.sent?.(message.profilerTag);
    });
    function close(settle = true) {
      if (disposed) return;
      disposed = true;
      clearReplyWatch();
      stopStartupWatch();
      worker?.terminate();
      betweenTicks = undefined;
      if (!verify) clearWorkerHud(m);
      if (settle && game.match === m && G.match === m) {
        smooth?.settle();
        aimView?.settle();
      }
      if (!verify) {
        disposeWeaponPresentation(m);
        clearWorkerWorldModels(G,m);
        retireWorkerFlyingEffects(viewProjectiles,m);
      }
      map?.close();
      restoreTargets?.();
      mailbox.close();
      workerTrace?.lifecycle('closed');
      workerTrace?.close();
      off();
      pending.clear();
      if (verify) delete paint._workerDirty;
      if (m._simulationOwner === owner) delete m._simulationOwner;
      delete m._workerAuthorityInsights;
      if (stats.state !== 'error' && stats.state !== 'fallback') stats.state = 'closed';
      resolve();
    }
    const off = on('match:dispose', (e) => {
      if (e.match === m) close();
    });
    function fail(error, reason = 'exception', type = error?.name) {
      if (disposed) return;
      stats.state = started ? 'error' : 'fallback';
      stats.failureStage = stage;
      stats.failureReason = reason;
      stats.failureType = type;
      traceFor()?.lifecycle(stats.state);
      stats.error = String(error?.stack || error);
      console.warn('[INKWAVE match thread]', stats.error);
      close();
      // A snapshot is not a checkpoint. Never resume stale bot/physics state.
      if (started && !verify && game.match === m && G.match === m && flow.current()) {
        // A committed result already has its own presentation owner.
        if (m.state === 'results' || (m.state === 'judge' && m.result)) return;
        m._simulationOwner = { advance: () => true, workerStopped: true };
        const pauseWasOpen = game.menus?.current === 'pause';
        game.pause?.();
        if (game.match !== m || G.match !== m || !flow.current()) return;
        m.paused = true;
        // An already-open Pause panel still contains the old Resume action.
        if (pauseWasOpen || !game.menus?.current) game.menus?.show?.('pause', { force: pauseWasOpen });
        game.menus?.toast?.('試合の更新が停止しました。メニューから再試合してください。');
      }
    }
    // At 90/120 Hz a displayed frame may precede the next fixed tick.
    // Preserve each interval separately, including the landing threshold.
    let betweenTicks;
    let platformResetEpoch = game.input._platformInputResetEpoch;
    let pauseReady = false, pausedTicks = 0, parkInputEpoch;
    function clearOwnedInput() {
      game.input.endFrame();
      game.input.mobile?.consumeJumpTarget?.();
      if (game.input.mobile) game.input.mobile.lookDX = game.input.mobile.lookDY = 0;
      game.input.padPressed.clear();
    }
    function rememberAim(host, dt) {
      if (!host._iwDebtUndrawnSlice && G.rig?.mode === 'follow' && dt > 0) {
        if (betweenTicks?.length >= MAX_DEFERRED_AIM_INTERVALS) {
          fail('The Match Worker could not accept queued aim intervals', 'aim-backlog-limit');
        } else (betweenTicks ??= []).push(dt);
      }
      return true;
    }
    const aimSettingsDelta = createWorkerAimSettingsDelta();
    const owner = {
      ownsJumpAim: !verify,
      suspendReplyWatch() {
        suspended = true;
        stopStartupWatch();
        clearReplyWatch();
      },
      resumeReplyWatch() {
        suspended = false;
        armStartupWatch();
        noteReplyProgress();
      },
      cancelForContextLoss() {
        if (disposed) return;
        stats.closeReason = 'webgl-context-lost';
        // Do not draw or resume a stale copy while WebGL needs a clean reload.
        close(false);
      },
      advance(host, dt, options = {}, clock) {
        const handled = this.send(host, dt, options, clock);
        if (started && !disposed && smooth) {
          const now = clock.ticks + clock.accumulator / TICK;
          stats.viewDelaySteps = smooth.draw(now);
          aimView?.draw(now, dt);
        }
        return handled;
      },
      send(host, dt, options, clock) {
        if (!started) return true;
        if (checking || (verify && (m.state === 'judge' || m.state === 'results'))) return false;
        // Proofs are diagnostic only. Stop collecting before starting another
        // main-thread interval, never starve or double-step the real owner.
        if (verify && (pending.size >= MAX_VERIFY_REPLIES || stats.sentTicks - stats.ticks >= MAX_VERIFY_PENDING_TICKS)) {
          fail('Worker verification backlog exceeded', 'verify-backlog');
          return false;
        }
        options ??= {};
        try {
          const trace = traceFor();
          const traceStart = trace?.wants(stats.sent + 1) ? trace.now() : null;
          const sample = !!options.sampleOnly;
          const freeze = !!options.freezeInput;
          const before = clock.ticks;
          const committed =
            clock._committedDebtCommand?.match === m && clock._committedDebtCommand.actor === m.local;
          const room = MAX_OUTSTANDING_TICKS - (stats.sentTicks - stats.ticks);
          // Full queue, and no step has used the previous sample yet: a new one
          // would replace its press unseen. Keep this input for the next sample.
          // Once a step was sent the sample goes out, so sustained long frames
          // still deliver one input per frame.
          if (!verify && sample && committed && room <= 0) return rememberAim(host, dt);
          // The last authoritative reply proved the world is still, and no
          // earlier commands are owed. Preserve absolute fixed ticks but do
          // not ship snapshots or apply dormant gameplay state to the screen.
          if (!verify && !sample && !freeze && !committed && pauseReady && m.paused &&
            game.menus?.current === 'pause' && !pending.size && !betweenTicks?.length &&
            !map?.queue.length && map?.hasMenuTakeover?.() === false &&
            parkInputEpoch === game.input._platformInputResetEpoch &&
            bordersOf === G.paint._layoutVersion && !signalInput(m.local, false)) {
            game._s3Ticked = clock.advance(options.elapsed ?? dt, () => {}, options.budget ?? 240, options.canAdvance);
            pausedTicks += game._s3Ticked;
            stats.parkedPausedTicks = (stats.parkedPausedTicks || 0) + game._s3Ticked;
            if (game._s3Ticked) {
              smooth.extendPaused(clock.ticks);
              game.input._s3PadCanceled = false;
              clearOwnedInput();
            }
            return true;
          }
          if (!verify && !sample) {
            game._s3Ticked = clock.advance(options.elapsed ?? dt, () => {}, Math.min(options.budget ?? 240, Math.max(0, room)), options.canAdvance);
            if (game._s3Ticked >= room) {
              // Drop whole steps only. The remainder still paces the next one.
              const dropped = Math.floor(clock.accumulator / TICK + 1e-10) * TICK;
              if (dropped) {
                clock.accumulator = Math.max(0, clock.accumulator - dropped);
                stats.droppedSeconds += dropped;
                trace?.debt(dropped, stats.sentTicks - stats.ticks);
              }
            }
            if (!game._s3Ticked) return rememberAim(host, dt);
          }
          // The first tick following a debt sample already owns its input.
          // A new press must survive if that is the only tick in the packet.
          const consume = !verify && !freeze && (sample || clock.ticks - before > Number(committed));
          const packet = {
            type: 'frame',
            committed,
            id: stats.sent + 1,
            time: G.time,
            baseTick: before,
            paused: m.paused,
            rendered: m.actors.map((a) => a.character._rendered),
            undrawn: !!host._iwDebtUndrawnSlice,
            freeze,
            sample,
            dt,
            camera: cameraSample(G),
            menuBlocked: m.controller?.menuBlocked,
            orientationBlocked: m.controller?.orientationBlocked,
            input: freeze ? null : sampleInput(game.input, consume),
          };
          // First step, and again after a quality change repacked the atlas.
          if (!verify && bordersOf !== G.paint._layoutVersion) {
            bordersOf = G.paint._layoutVersion;
            packet.borders = paintBorders(G.paint);
          }
          if (consume || (verify && !freeze)) packet.signals = signalInput(m.local, consume);
          if (consume) capturePadMotion(game.input, packet.input, m.controller, G.rig?.mapK);
          let verifyProofs;
          if (verify) {
            // Run the unchanged owner too, only under the explicit comparison flag.
            packet.random = [];
            checking = true;
            try {
              packet.input = structuredClone(packet.input);
              verifyProofs = captureVerifyTicks(
                clock, G,
                () => capturePadMotion(game.input, packet.input, m.controller, G.rig?.mapK, () =>
                  runSimulation(game, dt, { ...options, continuation: true })
                ),
                { sample, invoke(tick, step) {
                  const random = Math.random;
                  return withRandom(() => {
                    const value = random();
                    packet.random.push(value);
                    return value;
                  }, () => tick(step));
                } }
              );
            } finally {
              checking = false;
            }
          } else {
            clock._committedDebtCommand = sample ? { match: m, actor: m.local } : null;
          }
          packet.count = clock.ticks - before;
          if (!packet.count && !sample) return rememberAim(host, dt);
          // Apply lifecycle edges at their FIFO boundary, including frozen
          // work. Full queues and zero-tick renders cannot consume an edge.
          if (map?.takeMenuTakeover()) packet.menuTakeover = true;
          const resetEpoch = game.input._platformInputResetEpoch;
          if (platformResetEpoch !== resetEpoch) {
            packet.platformInputReset = true;
            platformResetEpoch = resetEpoch;
          }
          // A verify frame may have advanced no fixed tick. Never consume a
          // settings delta into a packet that is discarded before enqueueing.
          if (consume || (verify && !freeze)) {
            const delta = aimSettingsDelta(G.settings);
            if (delta) packet.aimSettings = delta;
          }
          if (betweenTicks) {
            packet.beforeAim = betweenTicks;
            betweenTicks = undefined;
          }
          if ((consume || (verify && !freeze)) && map?.queue.length) {
            packet.mapCommands = map.queue.splice(0);
            lastMapPacket = packet.id;
          }
          if (pausedTicks) {
            packet.pausedTicks = pausedTicks;
            pausedTicks = 0;
          }
          pauseReady = false;
          const id = ++stats.sent;
          stats.sentTicks += packet.count;
          const queuedAt = performance.now();
          const timing = traceStart !== null ? { trace, begin: traceStart, queued: queuedAt, frame: trace.currentFrame() } : null;
          const pendingFrame = { tick: clock.ticks, sent: queuedAt };
          if (verify) pendingFrame.verify = { count: packet.count, baseTick: before, proofs: verifyProofs };
          pendingFrame.inputEpoch = game.input._platformInputResetEpoch;
          if (timing) pendingFrame.timeline = timing;
          pending.set(id, pendingFrame);
          aimView?.sent(packet, consume, packet.count - Number(committed));
          if (pending.size === 1) noteReplyProgress();
          stats.maxPending = Math.max(stats.maxPending, pending.size);
          if (verify) {
            if (timing) trace.dispatch(packet, [], timing, () => worker.postMessage(packet));
            else worker.postMessage(packet);
          } else if (timing) mailbox.put(packet, value => {
            timing.cloneStart = trace.now();
            try { return structuredClone(value); }
            finally { timing.cloneEnd = trace.now(); }
          });
          else mailbox.put(packet);
          if (consume) {
            if (!sample) game.input._s3PadCanceled = false;
            clearOwnedInput();
          }
          return true;
        } catch (error) {
          fail(error);
          return true;
        }
      },
    };
    try {
      m._simulationOwner = owner;
      traceFor()?.lifecycle('construct');
      worker = new Worker(new URL('../../../match-worker/patches/splatoon3/bootstrap.mjs', import.meta.url), {
        type: 'module',
        name: 'inkwave-match',
      });
      stage = 'wait-boot';
      armStartupWatch();
      worker.onerror = (e) => fail(e.message + ' ' + e.filename + ':' + e.lineno, 'worker-error-event', e.error?.name);
      worker.onmessageerror = () => fail('Worker message decode failed', 'message-decode');
      worker.onmessage = event => {
        if (disposed) return;
        const probe = game._iwDebugPhases, trace = traceFor();
        const arrival = probe?.awaiting || trace?.awaiting ? performance.now() : null;
        const data = event.data;
        if (data?.type === 'debug-match-clock-ack') {
          if(game.match===m && G.match===m && flow.current() && !G.netm &&
            trace?.clockReply(data,arrival) && stats.sent===stats.received)
            trace.calibrate(ping=>worker.postMessage(ping),true);
          return;
        }
        const accessEnd = arrival !== null && trace?.awaiting ? trace.now() : null;
        if (game.match !== m || G.match !== m || G.netm || !flow.current()) return close();
        const sampled = probe?.awaiting && arrival !== null && probe.receive(data, arrival, probe.now());
        try {
          if (data.type === 'error') return fail(Error(data.message + ' ' + data.stack), 'worker-reported-error', typeof data.message === 'string' ? data.message.slice(0,32).split(':')[0] : undefined);
          if (data.type === 'boot') {
            stage = 'send-init';
            trace?.lifecycle('boot');
            const packet = { ...initial(G, m, game), verify };
            sentOfflineSetup = !!packet.offlineSetup;
            // Seed against the actual INIT, including keys later removed.
            aimSettingsDelta(packet.settings);
            const turf = reuseTurfPack && G.level.native ? NativeLevel.workerTurfPack(G.level, packet.facePack ? { ...packet.level, manifest: { ...packet.level.manifest, faces: G.level.faces } } : packet.level, nativeStageBuild) : null;
            const columns = (packet.facePack ?? []).map((column) => column.buffer);
            if (turf) {
              packet.turfPack = turf;
              stats.nativeTurfPack = 'sent';
              stats.nativeTurfPackBytes = turf.packed.byteLength;
              try {
                worker.postMessage(packet, [turf.packed.buffer, ...columns]);
              } catch {
                delete packet.turfPack;
                stats.nativeTurfPack = 'fallback';
                stats.nativeTurfPackBytes = 0;
                worker.postMessage(packet);
              }
            } else if (columns.length) worker.postMessage(packet, columns);
            else worker.postMessage(packet);
            stage = 'wait-ready';
            trace?.lifecycle('init-posted');
            return;
          }
          if (data.type === 'ready') {
            stage = 'accept-ready';
            if (sentOfflineSetup && data.offlineSetup !== true)
              return fail(Error('Worker did not admit the offline setup'), 'offline-setup-unconfirmed');
            trace?.lifecycle('ready');
            stopStartupWatch();
            if (stats.nativeTurfPack === 'sent') stats.nativeTurfPack = data.turfPack === true ? 'used' : 'fallback';
            map = forwardMap(m, verify, () => checking);
            if (!verify) {
              restoreTargets = mirrorTargets(G, m);
              if (data.resultInsights === true) m._workerAuthorityInsights = true;
            }
            started = true;
            stage = 'active';
            stats.state = verify ? 'verifying' : 'running';
            m._simulationOwner = owner;
            trace?.calibrate(ping=>worker.postMessage(ping));
            resolve();
            return;
          }
          const first = data.first ?? data.id;
          if (first !== stats.received + 1 || !pending.has(data.id)) throw Error('Worker sequence');
          const traceRow = accessEnd !== null ? trace.receive(data, arrival, accessEnd) : null;
          stats.received = data.id;
          stats.ticks += data.count;
          stats.maxAckMs = Math.max(stats.maxAckMs, (arrival??performance.now()) - pending.get(first).sent);
          stats.maxBatch = Math.max(stats.maxBatch, data.id - first + 1);
          // Dispatch already captured inputs before replaying this reply's
          // atlas and poses. Worker messages cannot re-enter this handler.
          // Keep pending metadata until presentation has recorded its tick.
          const advanceQueue = !verify && mailbox.queued > 0 && m.state === 'playing' && data.state === 'playing';
          if (advanceQueue) {
            const start = traceRow ? trace.beginAck(traceRow) : null;
            mailbox.complete(first, data.id);
            if (traceRow) trace.ack(traceRow, start, trace.now());
          }
          if (verify) {
            const expected = pending.get(data.id).verify;
            if (first !== data.id || expected.count !== data.count || expected.baseTick !== data.baseTick)
              throw Error('Worker verify reply tick range mismatch');
            compareVerifyTicks(expected.proofs, data.proofs, expected.baseTick, expected.count, stats);
          } else if (m.state !== 'results') {
            const bytes = data.cells.byteLength + data.atlas.byteLength + (data.deadline?.cells.byteLength || 0);
            if (Number.isSafeInteger(data.worldModelRowDrops) && data.worldModelRowDrops > 0)
              stats.worldModelRowDrops = (stats.worldModelRowDrops ?? 0) + data.worldModelRowDrops;
            stats.paintBytes += bytes;
            stats.maxPaintBytes = Math.max(stats.maxPaintBytes, bytes);
            const begun = performance.now();
            const detail = sampled ? probe.startPresent(G) : null;
            try {
              present(G, m, data, !map?.queue.length && data.id >= lastMapPacket, detail);
              if (disposed) return;
              const t = detail?.now(), arrived = pending.get(data.id);
              smooth.record(arrived.tick,data.flyingEffects?.detached);
              aimView?.record(data.id, arrived.tick, data);
              pauseReady = data.pauseReady === true;
              parkInputEpoch = arrived.inputEpoch;
              detail?.phase('smoothHistory',t);
            } finally {
              if (traceRow) trace.present(traceRow, begun, trace.now());
              detail?.finish();
            }
            // Runs between frames, so frame timings never include it.
            const spent = performance.now() - begun;
            stats.presented++;
            stats.presentMs += spent;
            stats.maxPresentMs = Math.max(stats.maxPresentMs, spent);
          }
          const ackStart = traceRow && !advanceQueue ? trace.beginAck(traceRow) : null;
          for (let id = first; id <= data.id; id++) pending.delete(id);
          noteReplyProgress();
          if (!advanceQueue && !verify && m.state !== 'judge' && m.state !== 'results')
            mailbox.complete(first, data.id);
          if (traceRow && !advanceQueue) trace.ack(traceRow, ackStart, trace.now());
          if (trace && stats.sent===stats.received && m.state!=='judge' && m.state!=='results')
            trace.calibrate(ping=>worker.postMessage(ping));
          if (verify ? data.proofs.at(-1)[1] === 'judge' : m.state === 'judge' || m.state === 'results') close();
        } catch (error) {
          fail(error);
        }
      };
      if (game._iwABFixture?.setupObserved && !G.netm) game._iwABFixture.bindWorker?.(worker, stats);
    } catch (error) {
      fail(error);
    }
  });
}
