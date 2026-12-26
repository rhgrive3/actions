// Failure evidence for the controlled Hissen check only. No report field
// includes request URLs, console contents, player data or DOM text.
export function hissenEntryEvidence() {
  let clicks = 0;
  const counts = { requestFailed:0, http4xx:0, http5xx:0, matchStartError:0, consoleOther:0, uncaughtPageError:0 };
  const pageErrorKinds = { TypeError:0, ReferenceError:0, RangeError:0, SyntaxError:0, Error:0, other:0 };
  const bump = (record, k) => { record[k] = Math.min(255, record[k] + 1); };
  return {
    progress(receipt) {
      clicks = receipt.gestures.filter(x => x.type === 'click' && x.trusted === true).slice(0,2).length;
    },
    response(status) {
      if (status >= 400 && status < 500) bump(counts, 'http4xx');
      if (status >= 500 && status < 600) bump(counts, 'http5xx');
    },
    requestFailed() { bump(counts, 'requestFailed'); },
    consoleError(message) {
      bump(counts, message.startsWith('[inkwave] match start failed') ? 'matchStartError' : 'consoleOther');
    },
    uncaughtPageError(error) {
      const first = counts.uncaughtPageError === 0;
      bump(counts, 'uncaughtPageError');
      const name = error?.name;
      bump(pageErrorKinds, typeof name === 'string' && Object.hasOwn(pageErrorKinds, name) ? name : 'other');
      return first;
    },
    snapshot() { return { trustedClicks:clicks, counters:{ ...counts }, pageErrorKinds:{ ...pageErrorKinds } }; },
  };
}

// This function is serialized to the browser by Playwright. The fields are
// observations of owners, not an inference that some GPU work is blocked.
export function inspectHissenEntry() {
  const game = window.__inkwave, G = window.__G, menus = game?.menus, m = G?.match, flow = game?._matchFlow;
  const keep = (v, allowed) => v == null ? null : allowed.includes(v) ? v : 'other';
  return {
    game:!!game,
    mode:keep(G?.mode,['menu','match']),
    menu:keep(menus?.current,['main','mode','loading','setup','pause']),
    wipeBusy:!!menus?.wipe?.busy,
    startLatched:!!menus?._starting,
    hasFlow:!!flow,
    flowMatchesGame:flow ? flow.match === game.match : null,
    rangeWorld:game?.layoutId === 'range',
    rangeRequested:m?.opts?.range === true,
    rangeInstalled:!!m?.range,
    match:keep(m?.state,['init','intro','playing','finish','judge','results']),
    contextLost:game?.R?._contextLost === true,
  };
}

// Some renderer hangs also stall evaluate(). Diagnostic queries must never
// hold the original test error or deadline behind another unbounded query.
async function evaluateWithin(page, fn, ms) {
  let timer;
  try {
    return await Promise.race([
      Promise.resolve().then(() => page.evaluate(fn)).catch(() => null),
      new Promise(resolve => { timer = setTimeout(() => resolve(null), ms); }),
    ]);
  } finally { clearTimeout(timer); }
}

export async function readHissenEntryFailure(page, evidence, error, ms = 750) {
  const state = await evaluateWithin(page, inspectHissenEntry, ms);
  return { reason:error?.name === 'TimeoutError' ? 'timeout' : 'entry-error', ...evidence.snapshot(), state };
}

export async function restoreHissenObserver(page, entry, ms = 750) {
  // The observer is installed only after the trusted route finishes. In
  // particular, do not ask a stalled entry page to restore it in finally.
  if (!entry) return null;
  return evaluateWithin(page, () => window.__iwHissenObservation?.restore() ?? null, ms);
}

export function hissenEnteredPageErrors(evidence) {
  const snapshot = evidence.snapshot();
  return snapshot.counters.uncaughtPageError ? { reason:'entry-page-error', ...snapshot } : null;
}
