// Startup-only instrumentation and PWA registration. No gameplay loop changes.
const profile = new URLSearchParams(location.search).has('startupProfile');
const marks = Object.create(null);
// Match the same-scope <base> added by build-inkwave, not the source,
// HTML URL, update target, or the controller's own version.
const pageRevision = (() => {
  try {
    const root = new URL('./', location.href), base = new URL(document.baseURI);
    if (root.origin !== base.origin || !base.pathname.startsWith(root.pathname)) return null;
    return /^_versions\/([a-f0-9]{64})\/$/.exec(base.pathname.slice(root.pathname.length))?.[1] ?? null;
  } catch { return null; }
})();
const report = { schema: 1, pageRevision, marks, phases: [], longTasks: [], resources: [], errors: [], dropped: 0, cache: null };
const observers = [];
const mark = name => {
  if (name in marks) return;
  marks[name] = performance.now();
  try { performance.mark(`inkwave:${name}`); } catch { /* old performance implementation */ }
};
const capture = (list, items, cap) => {
  for (const entry of items) if (list.length < cap) list.push(entry.toJSON ? entry.toJSON() : { startTime: entry.startTime, duration: entry.duration }); else report.dropped++;
};
if (profile) {
  for (const [type, list, cap] of [['longtask', report.longTasks, 512], ['resource', report.resources, 512]]) {
    try { const observer = new PerformanceObserver(entries => capture(list, entries.getEntries(), cap)); observer.observe({ type, buffered: true }); observers.push(observer); } catch { /* Safari does not expose every timing type */ }
  }
}
const stopProfiling = () => { for (const observer of observers) observer.disconnect(); observers.length = 0; };
const shell = document.getElementById('inkwave-startup-shell');
const status = document.getElementById('inkwave-startup-status');
const badge = document.getElementById('inkwave-cache-status');
const offlineText = () => navigator.onLine === false ? 'オフラインです。保存済みデータを確認しています。' : 'ゲームを準備しています…';
if (status) status.textContent = offlineText();
let menuObserver, profileTimeout, registrationPending = false, registered = false, engine = null, startupFailed = false, updateAvailable = false;
let activeRegistration = null, updateRequest = null, lastUpdateCheck = 0;
const updateText = '更新データを準備しました。';
const failureText = () => navigator.onLine === false ? '起動に必要なデータが保存されていません。通信が戻ってから開き直してください。' : 'ゲームの読み込みに失敗しました。通信を確認して開き直してください。';
const menuVisible = () => ['title', 'main'].includes(document.querySelector('.iw-ui')?.dataset.screen);
// DOM is cleared as loading starts, before the engine enters match mode.
const updateSafe = () => menuVisible() && (window.__G?.mode ?? 'menu') === 'menu' &&
  document.visibilityState !== 'hidden' && navigator.onLine !== false;
const updateConfirmLimit = 30000;
const waitingForUpdate = () => {
  const waiting = activeRegistration?.waiting, controller = navigator.serviceWorker?.controller;
  return waiting && controller && waiting !== controller ? waiting : null;
};
const retireUpdateRequest = request => {
  clearTimeout(request.timer);
  updateRequest = null;
  updateAvailable = !!waitingForUpdate();
  updateConnectivity();
};
const reconcileUpdateRequest = () => {
  const request = updateRequest;
  if (!request || request.reloading) return;
  // Timers can be held while hidden. Expiry limits acknowledgement only:
  // a current, already-acknowledged worker may wait until a long match ends.
  if (request.ready ? request.waiting && request.waiting !== navigator.serviceWorker?.controller :
      Date.now() >= request.deadline || performance.now() >= request.monotonicDeadline) {
    retireUpdateRequest(request);
  }
};
const reloadAppliedUpdate = () => {
  reconcileUpdateRequest();
  if (!updateRequest?.ready || !updateSafe()) return false;
  if (!updateRequest.reloading) {
    updateRequest.reloading = true;
    location.reload();
  }
  return true;
};
const applyPendingUpdate = () => {
  reconcileUpdateRequest();
  if (updateRequest || !updateSafe()) return;
  const waiting = waitingForUpdate();
  const request = updateRequest = { waiting, ready: !waiting,
    deadline: Date.now() + updateConfirmLimit, monotonicDeadline: performance.now() + updateConfirmLimit };
  if (!waiting) { reloadAppliedUpdate(); return; }
  // Do not leave the badge permanently disabled if the waiting worker never
  // takes control. A late controllerchange after expiration is not approval.
  request.timer = setTimeout(() => {
    if (updateRequest !== request || request.ready) return;
    retireUpdateRequest(request);
  }, updateConfirmLimit);
  updateConnectivity();
  try { waiting.postMessage({ type: 'INKWAVE_SKIP_WAITING' }); }
  catch {
    clearTimeout(request.timer);
    // The original explicit click may still reload immediately on a safe
    // menu, but a failed send creates no controller-bound deferred intent.
    request.waiting = null;
    request.ready = true;
    if (!reloadAppliedUpdate()) retireUpdateRequest(request);
  }
};
const badgeMessage = message => {
  if (!badge) return;
  const show = !!message && menuVisible();
  badge.hidden = !show;
  badge.classList?.toggle?.('iw-update-ready', show && updateAvailable && !updateRequest);
  if (!show) return;
  badge.textContent = message;
  if (updateAvailable && !updateRequest && typeof document.createElement === 'function' && typeof badge.appendChild === 'function') {
    const button = document.createElement('button');
    button.id = 'inkwave-update-apply';
    button.type = 'button';
    button.textContent = '今すぐ更新';
    button.addEventListener?.('click', applyPendingUpdate);
    badge.appendChild(button);
  }
};
let cacheMessage = navigator.onLine === false ? 'オフライン：保存済みデータを使用中' : '';
const updateConnectivity = () => {
  if (status && !shell?.hidden) status.textContent = startupFailed ? failureText() : offlineText();
  cacheMessage = (navigator.onLine === false ? 'オフライン：保存済みデータを使用中。' : '') +
    (updateRequest ? '更新を適用しています…' : updateAvailable ? updateText : '');
  badgeMessage(cacheMessage);
};
addEventListener('online', () => {
  updateConnectivity();
  if (reloadAppliedUpdate()) return;
  deferRegistration(); cacheStatus(navigator.serviceWorker?.controller, true);
});
addEventListener('offline', updateConnectivity);
document.addEventListener?.('visibilitychange', () => {
  if (document.visibilityState === 'visible' && reloadAppliedUpdate()) return;
  if (document.visibilityState !== 'visible' || !registered || !activeRegistration || !menuVisible() || navigator.onLine === false) return;
  const now = Date.now();
  if (now - lastUpdateCheck < 60000) return;
  lastUpdateCheck = now;
  activeRegistration.update?.().catch(() => {});
});

// Share only in-flight work; readiness is never a durable cache assertion.
const cacheProbes = new WeakMap();
let latestCacheWorker = null;
function observeCacheWorker(worker) {
  if (latestCacheWorker === worker) return;
  latestCacheWorker = worker;
  report.cache = null;
}
function cacheStatus(worker = null, refresh = false) {
  // register()/ready/statechange can observe an activating successor before
  // it controls this document. Claim and controllerchange will probe it.
  const controller = navigator.serviceWorker?.controller;
  observeCacheWorker(controller ?? worker);
  if (controller && controller !== worker) return Promise.resolve(null);
  if (!worker || typeof MessageChannel !== 'function') return Promise.resolve(null);
  const pending = cacheProbes.get(worker);
  if (pending) { if (refresh) pending.refresh = true; return pending.promise; }
  const channel = new MessageChannel(), entry = { promise: null, refresh: false };
  let resolve, timer;
  entry.promise = new Promise(done => { resolve = done; });
  cacheProbes.set(worker, entry);
  let finished = false;
  const owned=globalThis.__inkwaveDebugTimeline?.ownedWorker?.('service-cache');
  const finish = value => {
    if (finished) return;
    finished = true; clearTimeout(timer); channel.port1.close(); channel.port2.close();
    cacheProbes.delete(worker);
    const controller = navigator.serviceWorker?.controller;
    if (controller) observeCacheWorker(controller);
    if (latestCacheWorker === worker) {
      const revision = typeof value?.revision === 'string' && /^[a-f0-9]{64}$/.test(value.revision) ? value.revision : null;
      const workerOfflineReady = typeof value?.offlineReady === 'boolean' ? value.offlineReady : null;
      // An old active worker can serve online HTML for a newer deployment.
      // Its readiness is evidence about its snapshot, not this page's assets.
      report.cache = value ? { ...value, revision, workerOfflineReady,
        offlineReady: pageRevision !== null && pageRevision === revision ? workerOfflineReady : null } : null;
    }
    resolve(value);
    // Activation during an older probe needs a fresh integrity scan afterwards.
    if (entry.refresh && latestCacheWorker === worker) cacheStatus(worker);
  };
  timer = setTimeout(() => {owned?.finish('timeout');finish(null);}, 2500);
  channel.port1.onmessage = event => {
    const data=event.data,valid=data?.type==='INKWAVE_CACHE_STATUS';
    if(valid)owned?.reply(data);else owned?.finish('invalid-reply');
    finish(valid?data:null);
  };
  try { const message={type:'INKWAVE_CACHE_STATUS'};owned?.sent(message);worker.postMessage(message, [channel.port2]); }
  catch { owned?.finish('send-failed');finish(null); }
  return entry.promise;
}
navigator.serviceWorker?.addEventListener?.('controllerchange', () => {
  reconcileUpdateRequest();
  const controller = navigator.serviceWorker.controller;
  if (controller && updateRequest?.waiting === controller && !updateRequest.ready) {
    clearTimeout(updateRequest.timer);
    updateRequest.ready = true;
  }
  updateAvailable = !!waitingForUpdate();
  updateConnectivity();
  cacheStatus(navigator.serviceWorker.controller, true);
  // Activation may arrive in loading, play, pause or results. Finish the
  // explicit update on the next safe menu instead of discarding that state.
  reloadAppliedUpdate();
});
function deferRegistration() {
  if (registered || registrationPending || !engine || !menuVisible()) return;
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  registrationPending = true;
  const run = async () => {
    // Keep the pending guard through register(): reconnect/menu events may run
    // while the browser is still resolving its registration request.
    if (!menuVisible() || registered) { registrationPending = false; return; } // A quick Play click must not start an install during the transition.
    try {
      // document.baseURI points into _versions; registration is rooted in the document URL, not that base.
      const root = new URL('./', location.href);
      const registration = await navigator.serviceWorker.register(new URL('sw.js', root), { scope: root.pathname, updateViaCache: 'none' });
      activeRegistration = registration;
      lastUpdateCheck = Date.now();
      registered = true;
      mark('sw-registration');
      const notifyWaiting = () => {
        if (registration.waiting && navigator.serviceWorker.controller) {
          updateAvailable = true;
          updateConnectivity();
        }
      };
      notifyWaiting();
      const watched = new WeakSet();
      const watchInstalling = () => {
        const worker = registration.installing;
        if (!worker || watched.has(worker)) return;
        watched.add(worker);
        const changed = () => { if (worker.state === 'installed') notifyWaiting(); if (worker.state === 'activated') cacheStatus(registration.active, true); };
        worker.addEventListener('statechange', changed);
        changed();
      };
      registration.addEventListener('updatefound', watchInstalling);
      // updatefound may have occurred before register() resolved.
      watchInstalling();
      const initiallyActive = registration.active;
      const initialStatus = await cacheStatus(initiallyActive);
      navigator.serviceWorker.ready.then(reg => {
        if (reg.active !== initiallyActive || !initialStatus?.offlineReady) cacheStatus(reg.active);
      }).catch(() => {});
    } catch (error) { report.swError = String(error); /* A later reconnect/menu return can retry; no automatic retry loop. */ }
    finally { registrationPending = false; }
  };
  if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 2500 });
  else setTimeout(run, 1000);
}
function inspectMenu() {
  const ui = document.querySelector('.iw-ui');
  if (!ui) return;
  if (ui.dataset.screen && shell && !shell.hidden) {
    // The old boot-only fade must not cover the newly mounted loading UI for another 600 ms.
    // Match transitions set their own duration in Game._fade and are not changed.
    const fade = document.getElementById('fade');
    if (fade) { fade.style.transition = 'none'; fade.style.opacity = '0'; fade.style.pointerEvents = 'none'; }
    shell.hidden = true; mark('loading-ui-mounted');
  }
  if (menuVisible()) {
    if (reloadAppliedUpdate()) return;
    mark('menu-dom');
    requestAnimationFrame(() => { if (menuVisible()) mark('menu-interactive'); });
    deferRegistration();
  }
  badgeMessage(cacheMessage);
}
// Observe only changes that affect startup/menu state. No subtree-wide style/character mutation observer.
menuObserver = new MutationObserver(inspectMenu);
menuObserver.observe(document.getElementById('ui-root') || document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-screen'] });
// Once mounted, narrow observation to the menu's own data-screen attribute.
const narrowObserver = () => {
  const ui = document.querySelector('.iw-ui');
  if (ui) { menuObserver.disconnect(); menuObserver.observe(ui, { attributes: true, attributeFilter: ['data-screen'] }); }
};
const initialObserver = new MutationObserver(() => { narrowObserver(); if (document.querySelector('.iw-ui')) initialObserver.disconnect(); });
initialObserver.observe(document.getElementById('ui-root') || document.body, { childList: true });

window.__inkwaveStartup = {
  report, mark,
  measure(name, run) {
    if (!profile) return run();
    const phase = { name, start: performance.now(), end: null, duration: null };
    if (report.phases.length < 256) report.phases.push(phase); else report.dropped++;
    const end = () => { phase.end = performance.now(); phase.duration = phase.end - phase.start; };
    try {
      const value = run();
      if (value && typeof value.then === 'function') return Promise.resolve(value).finally(end);
      end(); return value;
    } catch (error) { end(); throw error; }
  },
  engineReady(game) {
    window.__inkwaveRecovery?.ready();
    engine = game; mark('engine-ready');
    report.bootMs = game.bootMs;
    report.bootMarks = game.bootMarks?.map(row => [...row]);
    report.textureLibrary = game.texlib?.stats ? { ...game.texlib.stats } : null;
    inspectMenu(); narrowObserver();
    if (!profile) initialObserver.disconnect();
  },
  bootFailed: failStartup,
  battleReady(game) {
    if (!game.match || game.match.attract || window.__G?.mode !== 'match') return;
    mark('first-battle-ready');
    requestAnimationFrame(() => mark('first-battle-frame-proxy'));
    if (profile) { clearTimeout(profileTimeout); setTimeout(stopProfiling, 1000); }
  },
  snapshot() {
    return { ...report, marks: { ...marks }, navigation: performance.getEntriesByType('navigation')[0]?.toJSON?.() || null, paints: performance.getEntriesByType('paint').map(entry => entry.toJSON()), memory: performance.memory ? { usedJSHeapSize: performance.memory.usedJSHeapSize, totalJSHeapSize: performance.memory.totalJSHeapSize } : null };
  }
};
if (profile) profileTimeout = setTimeout(stopProfiling, 120000);
// Tier-0 mark originates in inline HTML; this module may arrive after all other preload responses.
const inlineMark = performance.getEntriesByName('inkwave:shell-script')[0];
if (inlineMark) marks['shell-script'] = inlineMark.startTime;
requestAnimationFrame(() => mark('shell-frame-proxy'));
// Optional pack code lives beside this build revision, not in the offline core.
// The module has no asset I/O or registration side effects until explicitly invoked.
const modelSetup = import('../../../local-hair/game-models.mjs').catch(() => null);
let modelSetupTimer;
const optionalModels = Promise.race([
  modelSetup,
  new Promise(resolve => { modelSetupTimer = setTimeout(() => resolve(null), 900); })
]).finally(() => clearTimeout(modelSetupTimer));
// Give the existing CSS + system-font shell a paint opportunity before engine execution.
// A bounded fallback prevents a hidden document (paused rAF) from hanging startup.
await new Promise(resolve => {
  let settled = false;
  const done = () => { if (!settled) { settled = true; clearTimeout(timer); resolve(); } };
  const timer = setTimeout(done, 100);
  requestAnimationFrame(() => requestAnimationFrame(done));
});
try {
  mark('optional-model-wait-start');
  let models;
  try {
    models = await optionalModels;
    models?.installGameModelPack();
  } catch (error) {
    models = null;
    console.warn('[inkwave] using native character models', error);
  }
  mark('optional-model-wait-end');
  if (typeof models?.preloadProfileModelPack === 'function') {
    mark('startup-model-data-start');
    // Bootstrap proceeds immediately. A character mount joins the same in-flight
    // data load, so neither a slow response nor a failed decoder blocks the title.
    Promise.resolve().then(() => models.preloadProfileModelPack()).then(
      ready => mark(ready ? 'startup-model-data-ready' : 'startup-model-data-unavailable'),
      () => mark('startup-model-data-unavailable'),
    );
  }
  mark('bootstrap-import-start');
  await import('../../splatoon3/bootstrap.mjs');
  window.__inkwaveRecovery?.loaded?.();
  mark('bootstrap-import-end'); // Module evaluation is not engine/battle readiness.
} catch (error) {
  failStartup(error);
}
function failStartup(error) {
  startupFailed = true;
  report.errors.push(String(error));
  if (shell) shell.hidden = false;
  if (status) status.textContent = failureText();
  const retry = document.getElementById('inkwave-startup-retry');
  if (retry) retry.hidden = false;
  window.__inkwaveRecovery?.fail(error);
  console.error('[inkwave] startup', error);
  clearTimeout(profileTimeout); stopProfiling(); menuObserver.disconnect(); initialObserver.disconnect();
}
