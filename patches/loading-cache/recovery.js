// Inlined into the HTML shell: this must work even when the entry module 404s.
(() => {
  const root = new URL('./', location.href);
  const retry = document.getElementById('inkwave-startup-retry');
  const status = document.getElementById('inkwave-startup-status');
  const shell = document.getElementById('inkwave-startup-shell');
  const parameter = '__iw_recover';
  const guard = 'inkwave-startup-recovery:' + root.pathname;
  let ready = false, recovering = false, stalled = false;
  const moduleFailure = error => /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Failed to load module script|Unable to preload CSS|Loading (?:chunk|CSS chunk) .* failed|Load failed|Failed to fetch/i.test(String(error));
  const showFailure = () => {
    stalled = false; // a reported failure is no longer a silent stall
    shell.hidden = false;
    status.textContent = navigator.onLine === false
      ? '起動に必要なデータが保存されていません。通信が戻ってから再試行してください。'
      : 'ゲームを読み込めませんでした。最新データで再試行してください。';
    retry.hidden = false;
    // Game.boot can fail after mounting its own UI. Keep recovery controls above it.
    shell.style.zIndex = '100';
    const bootError = document.getElementById('boot-error');
    if (bootError) bootError.style.display = 'none';
  };
  async function recover(manual = false) {
    if (recovering || ready) return;
    if (navigator.onLine === false) {
      // A stalled read is not missing data: the saved snapshot can open again.
      if (manual && stalled) { recovering = true; location.reload(); }
      else showFailure();
      return;
    }
    showFailure();
    const url = new URL(location.href);
    if (!manual) {
      // The URL guard still prevents a loop when sessionStorage is unavailable.
      if (url.searchParams.has(parameter)) return;
      try { if (Date.now() - Number(sessionStorage.getItem(guard)) < 60000) return; } catch {}
    }
    recovering = true;
    // Ready is terminal for this document. A timed-out SW/cache operation can
    // still settle later, but it must no longer mutate caches or navigate.
    let active = true;
    const current = () => active && !ready && navigator.onLine !== false;
    const retire = () => {
      active = false;
      if (!ready && navigator.onLine === false) {
        recovering = false; // reconnect + user retry is still available
        showFailure();
      }
    };
    // A race resolves the public wait, not the underlying browser operation.
    // Revoke the timed-out phase synchronously, before other phases can run.
    const bounded = async work => {
      let open = true;
      try {
        await Promise.race([
          work(() => open && current()),
          new Promise(resolve => setTimeout(() => { open = false; resolve(); }, 1500))
        ]);
      } finally {
        open = false;
      }
    };
    try { sessionStorage.setItem(guard, String(Date.now())); } catch {}
    status.textContent = '最新のゲームデータを確認しています…';
    // Registration used to depend on reaching the menu, so a broken boot could
    // never update its worker. Do this only on failure, with a bounded wait.
    const alreadyRecovering = url.searchParams.has(parameter);
    if ('serviceWorker' in navigator && window.isSecureContext) {
      await bounded(isCurrent => navigator.serviceWorker.register(new URL('sw.js', root), {
        scope: root.pathname, updateViaCache: 'none'
      }).then(async registration => {
        if (!isCurrent()) return;
        await registration.update().catch(() => {});
        if (!isCurrent()) return;
        if (manual && registration.waiting) {
          try { registration.waiting.postMessage({ type: 'INKWAVE_SKIP_WAITING' }); } catch {}
        }
        if (isCurrent() && manual && alreadyRecovering) {
          await registration.unregister().catch(() => {});
        }
      }).catch(() => {}));
    }
    if (!current()) { retire(); return; }
    // If automatic recovery already ran and the user manually retries while online,
    // clear only this app's scoped startup caches so a wedged cache cannot trap the tab.
    if (manual && alreadyRecovering && typeof caches !== 'undefined') {
      const prefix = 'inkwave-startup-v2:' + root.pathname + ':';
      await bounded(isCurrent => caches.keys().then(keys => {
        if (isCurrent()) return Promise.all(
          keys.filter(key => key.startsWith(prefix)).map(key => caches.delete(key))
        );
      }).catch(() => {}));
    }
    if (!current()) { retire(); return; }
    active = false;
    // A new document discards the browser's failed ESM module map. Preserve game
    // routes and the fragment; never append queries to individual module URLs.
    url.searchParams.set(parameter, String(Date.now()));
    location.replace(url.href);
  }
  const fail = (error, entryFailed = false) => {
    if (ready) return;
    showFailure();
    if (entryFailed || moduleFailure(error)) void recover();
  };
  const onError = event => {
    const target = event.target;
    const entryURL = new URL('./patches/loading-cache/runtime/startup.mjs', document.baseURI).href;
    // A 200 response containing broken JavaScript raises a window ErrorEvent,
    // rather than the script element's resource error. The entry cannot run
    // its own catch in either case; restrict recovery to that exact URL.
    if ((target?.tagName === 'SCRIPT' && target.type === 'module' && target.src === entryURL) ||
        event.filename === entryURL) fail(event.error || event.message, true);
  };
  const onRejection = event => { if (moduleFailure(event.reason)) fail(event.reason); };
  addEventListener('error', onError, true);
  addEventListener('unhandledrejection', onRejection);
  // A module request can stay open for ever, with no error to recover from (seen
  // in Chromium; the cause is not known). Offer the button once nothing has
  // arrived for 20 s of running time; a slow download is never restarted here.
  let quiet = 0, watch;
  const observer = typeof PerformanceObserver === 'function' ? new PerformanceObserver(list => {
    // Startup's own mark: the module graph has arrived. Engine start-up may be busy without loading.
    if (list.getEntries().some(entry => entry.name === 'inkwave:bootstrap-import-end')) { resume(); return stopWatch(); }
    if (list.getEntries().every(entry => entry.entryType !== 'resource')) return;
    quiet = 0;
    if (resume()) watchStall();
  }) : null;
  // Loading went on after all: take the advice back.
  const resume = () => {
    if (!stalled || recovering) return false;
    stalled = false;
    retry.hidden = true;
    status.textContent = 'ゲームを準備しています…';
    return true;
  };
  const stopWatch = () => { if (observer) { clearTimeout(watch); observer.disconnect(); } };
  const watchStall = () => {
    watch = setTimeout(() => {
      if (ready || recovering || !retry.hidden) return;
      if (++quiet < 20) return watchStall();
      stalled = true;
      status.textContent = '読み込みが止まっているようです。「もう一度開く」を押してください。';
      retry.hidden = false;
    }, 1000);
  };
  if (observer) { observer.observe({ type: 'resource' }); observer.observe({ type: 'mark' }); watchStall(); }
  retry.href = location.href;
  retry.addEventListener('click', event => { event.preventDefault(); void recover(true); });
  window.__inkwaveRecovery = {
    fail,
    ready() {
      ready = true;
      stopWatch();
      removeEventListener('error', onError, true);
      removeEventListener('unhandledrejection', onRejection);
      const url = new URL(location.href);
      if (url.searchParams.has(parameter)) {
        url.searchParams.delete(parameter);
        history.replaceState(history.state, '', url.href);
      }
    }
  };
})();
