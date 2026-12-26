// Observe the existing trusted Start gate; never retry input or change admission.
export function installContextStartupProgress() {
  const env = globalThis;
  if (env.__contextStartupProgress) return;
  const prefix = '[context-start-progress]';
  const word = v => typeof v === 'string' && /^[a-z0-9_-]{1,32}$/i.test(v) ? v : null;
  const count = v => Number.isFinite(v) ? Math.min(1e9, Math.max(-1e9, Math.round(v * 100) / 100)) : null;
  let lastSample = -Infinity, previousPhase = null, emitted = 0;
  const read = () => {
    const G = env.RG ?? env.__G, game = G?.game, match = G?.match, menus = game?.menus, worker = game?.matchWorkerStats;
    const phase = {
      mode: word(G?.mode), match: word(match?.state), sameMatch: !!match && game?.match === match,
      attract: !!match?.attract, range: !!match?.range, local: !!match?.local?.isLocal, controller: !!match?.controller,
      hudVisible: !!game?.hud?._visible, lineup: !!env.document.querySelector('.iw-lineup'),
      stage: word(game?.layoutId), menu: word(menus?.current), mounted: word(menus?._scr?.name),
      starting: !!menus?._starting, wipeRunning: !!menus?.wipe?.r, wipeBusy: !!menus?.wipe?.busy,
      wipeMidDone: menus?.wipe?.r ? !!menus.wipe.r.midDone : null, inFlow: !!game?._matchFlow,
      flowOwnsMatch: !!match && game?._matchFlow?.match === match, paused: !!match?.paused,
      frozen: !!game?.frozen, graphicsLost: !!game?.R?._contextLost,
      recoveryOverlay: !!env.document.querySelector('.iw-webgl-recovery'),
      visibility: word(env.document.visibilityState), workerAdmission: word(game?.matchWorkerAdmission),
      worker: word(worker?.state), workerFailureStage: word(worker?.failureStage), workerFailureReason: word(worker?.failureReason),
    };
    const canvas = game?.R?.renderer?.domElement ?? G?.renderer?.domElement;
    phase.simulationOwner = !!match?._simulationOwner;
    phase.workerPresentation = match?._simulationOwner?.ownsJumpAim === true;
    phase.profilerAttached = !!game?._iwDebugPhases;
    phase.profilerAwaiting = !!game?._iwDebugPhases?.awaiting;
    return { phase, viewport: [count(env.innerWidth), count(env.innerHeight), count(env.devicePixelRatio)],
      canvas: [count(canvas?.width), count(canvas?.height)], stateT: count(match?.stateT), gameTime: count(G?.time), tick: count(game?.s3Clock?.ticks),
      workerSent: count(worker?.sentTicks), workerReceived: count(worker?.ticks), ms: count(env.performance.now()) };
  };
  const observe = (force = false) => {
    const now = env.performance.now();
    if (emitted >= 24 || !force && now - lastSample < 250) return;
    lastSample = now;
    const row = read(), key = JSON.stringify(row.phase);
    if (key === previousPhase) return;
    previousPhase = key;
    emitted++;
    // Retain transitions in the runner even if the page no longer responds.
    env.console.debug(prefix + JSON.stringify(row));
  };
  env.__contextStartupProgress = { observe, read };
}

export function contextStartupMissing(phase, route = 'turf') {
  if (!phase) return null;
  if (route === 'range') return Object.entries({range: !phase.range, playing: phase.match !== 'playing'})
    .filter(([, missing]) => missing).map(([name]) => name);
  return Object.entries({
    mode: phase.mode !== 'match', sameMatch: !phase.sameMatch, playing: phase.match !== 'playing',
    attract: phase.attract, local: !phase.local, controller: !phase.controller,
    hudVisible: !phase.hudVisible, lineup: phase.lineup,
  }).filter(([, missing]) => missing).map(([name]) => name);
}

// Return true for our telemetry so it never consumes the ordinary console budget.
export function appendStartupProgress(rows, type, message) {
  const prefix = '[context-start-progress]';
  if (type !== 'debug' || !message.startsWith(prefix)) return false;
  if (rows.length < 24 && message.length <= 2048) {
    try { rows.push(JSON.parse(message.slice(prefix.length))); } catch { /* diagnostic only */ }
  }
  return true;
}

export async function boundedStartupArtifactRead(read, timeoutMs = 1200) {
  let timer;
  try {
    return await Promise.race([
      Promise.resolve().then(read),
      new Promise((_, reject) => { timer = setTimeout(() => {
        const error = new Error('Optional browser diagnostic read timed out');
        error.code = 'INKWAVE_QA_READ_TIMEOUT';
        reject(error);
      }, timeoutMs); }),
    ]);
  } finally { clearTimeout(timer); }
}

export async function readStartupProgressWithin(read, timeoutMs = 1200) {
  try { return { last: await boundedStartupArtifactRead(read, timeoutMs) }; }
  catch (error) { return error?.code === 'INKWAVE_QA_READ_TIMEOUT' ? { timedOut: true } : { unavailable: true }; }
}
