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
  compareProof,
  createMailbox,
  cameraSample,
  sampleInput,
  fields,
  withRandom,
  proof,
} from './match-bridge.mjs';
import { present } from './match-view.mjs';
import { createSmoother } from './match-smooth.mjs';
import { NativeLevel } from '../../native-stages/runtime/engine.mjs';
import { nativeStageBuild } from '../../native-stages/runtime/build-config.mjs';

const setups = new WeakMap();
const TICK = 1 / 60;
// Fixed steps sent but not yet answered. A device that cannot keep up plays
// in slow motion past this point; without a limit every input waits behind an
// ever longer queue. 12 steps are 0.2 s of game time.
export const MAX_OUTSTANDING_TICKS = 12;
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
  const faces = G.level.faces.map((f) => ({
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
  return {
    type: 'init',
    ...(game._iwABFixture?.setupObserved && !G.netm ? { offlineProfileSeed: game._iwABFixture.seed } : {}),
    opts,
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
      checking = false,
      timeout;
    // Record protocol boundaries, not a guessed root cause. No per-frame probes.
    let stage = 'construct';
    let map,
      bordersOf,
      restoreTargets,
      lastMapPacket = 0;
    const pending = new Map();
    const paint = G.paint;
    const smooth = verify ? null : createSmoother(m, G.projectiles);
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
    const mailbox = createMailbox((message, buffers) => {
      game._iwDebugPhases?.stampSend(message, pending.get(message.frames[0].id)?.sent);
      const trace = traceFor();
      let timing;
      if (trace) for (const f of message.frames) {
        const t = pending.get(f.id)?.timeline;
        if (t?.trace === trace) { timing=t; break; }
      }
      if (timing) {
        timing.oldestQueued=pending.get(message.frames[0].id)?.sent;
        trace.dispatch(message,buffers,timing,()=>worker.postMessage(message,buffers));
      } else worker.postMessage(message,buffers);
    });
    function close() {
      if (disposed) return;
      disposed = true;
      if (game.match === m) smooth?.settle();
      map?.close();
      restoreTargets?.();
      mailbox.close();
      workerTrace?.lifecycle('closed');
      workerTrace?.close();
      clearTimeout(timeout);
      worker?.terminate();
      off();
      pending.clear();
      if (verify) delete paint._workerDirty;
      if (m._simulationOwner === owner) delete m._simulationOwner;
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
      if (started && !verify && game.match === m) {
        m._simulationOwner = { advance: () => true };
        game.menus?.toast?.('試合の更新が停止しました。メニューから再試合してください。');
        game.pause?.();
        m.paused = true;
      }
    }
    // At 90/120 Hz a displayed frame may precede the next fixed tick.
    // Preserve each interval separately, including the landing threshold.
    let betweenTicks;
    function rememberAim(host, dt) {
      if (!host._iwDebtUndrawnSlice && G.rig?.mode === 'follow' && dt > 0) (betweenTicks ??= []).push(dt);
      return true;
    }
    const aimSettingsDelta = createWorkerAimSettingsDelta();
    const owner = {
      ownsJumpAim: !verify,
      advance(host, dt, options = {}, clock) {
        const handled = this.send(host, dt, options, clock);
        if (started && !disposed && smooth) stats.viewDelaySteps = smooth.draw(clock.ticks + clock.accumulator / TICK);
        return handled;
      },
      send(host, dt, options, clock) {
        if (!started) return true;
        if (checking || (verify && (m.state === 'judge' || m.state === 'results'))) return false;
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
          if (verify) {
            // Run the unchanged owner too, only under the explicit comparison flag.
            packet.random = [];
            const advance = clock.advance;
            checking = true;
            clock.advance = function (elapsed, tick, ...rest) {
              return advance.call(
                this,
                elapsed,
                (step) => {
                  const random = Math.random;
                  return withRandom(
                    () => {
                      const v = random();
                      packet.random.push(v);
                      return v;
                    },
                    () => tick(step)
                  );
                },
                ...rest
              );
            };
            try {
              packet.input = structuredClone(packet.input);
              capturePadMotion(game.input, packet.input, m.controller, G.rig?.mapK, () =>
                runSimulation(game, dt, { ...options, continuation: true })
              );
            } finally {
              checking = false;
              clock.advance = advance;
            }
          } else {
            clock._committedDebtCommand = sample ? { match: m, actor: m.local } : null;
          }
          packet.count = clock.ticks - before;
          if (!packet.count && !sample) return rememberAim(host, dt);
          // A verify frame may have advanced no fixed tick. Never consume a
          // settings delta into a packet that is discarded before enqueueing.
          if (consume || (verify && !freeze)) {
            const delta = aimSettingsDelta(G.settings);
            if (delta) packet.aimSettings = delta;
          }
          // Apply to the next admitted boundary even for frozen debt. Do not
          // consume this while zero-tick frames or a full queue reject work.
          if (map?.takeMenuTakeover()) packet.menuTakeover = true;
          if (betweenTicks) {
            packet.beforeAim = betweenTicks;
            betweenTicks = undefined;
          }
          if ((consume || (verify && !freeze)) && map?.queue.length) {
            packet.mapCommands = map.queue.splice(0);
            lastMapPacket = packet.id;
          }
          const id = ++stats.sent;
          stats.sentTicks += packet.count;
          const queuedAt = performance.now();
          const timing = traceStart !== null ? { trace, begin: traceStart, queued: queuedAt, frame: trace.currentFrame() } : null;
          const pendingFrame = { tick: clock.ticks, sent: queuedAt, proof: verify ? proof(G) : null };
          if (timing) pendingFrame.timeline = timing;
          pending.set(id, pendingFrame);
          stats.maxPending = Math.max(stats.maxPending, pending.size);
          if (verify) {
            paint._workerDirty.clear();
            if (timing) trace.dispatch(packet, [], timing, () => worker.postMessage(packet));
            else worker.postMessage(packet);
          } else if (timing) mailbox.put(packet, value => {
            timing.cloneStart = trace.now();
            try { return structuredClone(value); }
            finally { timing.cloneEnd = trace.now(); }
          });
          else mailbox.put(packet);
          if (consume) {
            game.input.endFrame();
            if (!sample) game.input._s3PadCanceled = false;
            game.input.mobile?.consumeJumpTarget?.();
            if (game.input.mobile) game.input.mobile.lookDX = game.input.mobile.lookDY = 0;
            game.input.padPressed.clear();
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
      timeout = setTimeout(() => fail('Worker startup timeout', 'startup-timeout'), 60000);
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
            const turf = reuseTurfPack && G.level.native ? NativeLevel.workerTurfPack(G.level, packet.level, nativeStageBuild) : null;
            if (turf) {
              packet.turfPack = turf;
              stats.nativeTurfPack = 'sent';
              stats.nativeTurfPackBytes = turf.packed.byteLength;
              try {
                worker.postMessage(packet, [turf.packed.buffer]);
              } catch {
                delete packet.turfPack;
                stats.nativeTurfPack = 'fallback';
                stats.nativeTurfPackBytes = 0;
                worker.postMessage(packet);
              }
            } else worker.postMessage(packet);
            stage = 'wait-ready';
            trace?.lifecycle('init-posted');
            return;
          }
          if (data.type === 'ready') {
            stage = 'accept-ready';
            trace?.lifecycle('ready');
            clearTimeout(timeout);
            if (stats.nativeTurfPack === 'sent') stats.nativeTurfPack = data.turfPack === true ? 'used' : 'fallback';
            map = forwardMap(m, verify, () => checking);
            if (!verify) restoreTargets = mirrorTargets(G, m);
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
          if (verify) {
            const expected = pending.get(data.id).proof;
            const mismatch = compareProof(expected, data.proof, stats);
            stats.compared += data.count;
            if (mismatch) {
              stats.difference ??= { tick: stats.ticks, ...mismatch };
              stats.mismatches++;
            } else stats.verified += data.count;
          } else if (m.state !== 'results') {
            const bytes = data.cells.byteLength + data.atlas.byteLength + (data.deadline?.cells.byteLength || 0);
            stats.paintBytes += bytes;
            stats.maxPaintBytes = Math.max(stats.maxPaintBytes, bytes);
            const begun = performance.now();
            const detail = sampled ? probe.startPresent(G) : null;
            try {
              present(G, m, data, !map?.queue.length && data.id >= lastMapPacket, detail);
              const t = detail?.now();
              smooth.record(pending.get(data.id).tick);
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
          const ackStart = traceRow ? trace.beginAck(traceRow) : null;
          for (let id = first; id <= data.id; id++) pending.delete(id);
          if (!verify && m.state !== 'judge' && m.state !== 'results')
            mailbox.complete(first, data.id, [data.cells.buffer, data.atlas.buffer]);
          if (traceRow) trace.ack(traceRow, ackStart, trace.now());
          if (trace && stats.sent===stats.received && m.state!=='judge' && m.state!=='results')
            trace.calibrate(ping=>worker.postMessage(ping));
          if (verify ? data.proof[1] === 'judge' : m.state === 'judge' || m.state === 'results') close();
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
