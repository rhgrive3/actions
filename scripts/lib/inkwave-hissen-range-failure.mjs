// Failure evidence for the controlled Hissen check only. No report field
// includes request URLs, console contents, player data or DOM text.
export function hissenEntryEvidence() {
  let clicks = 0;
  const counts = { requestFailed:0, http4xx:0, http5xx:0, matchStartError:0, consoleOther:0, uncaughtPageError:0 };
  const bump = k => { counts[k] = Math.min(255, counts[k] + 1); };
  return {
    progress(receipt) {
      clicks = receipt.gestures.filter(x => x.type === 'click' && x.trusted === true).slice(0,2).length;
    },
    response(status) {
      if (status >= 400 && status < 500) bump('http4xx');
      if (status >= 500 && status < 600) bump('http5xx');
    },
    requestFailed() { bump('requestFailed'); },
    consoleError(message) {
      bump(message.startsWith('[inkwave] match start failed') ? 'matchStartError' : 'consoleOther');
    },
    uncaughtPageError() { bump('uncaughtPageError'); },
    snapshot() { return { trustedClicks:clicks, counters:{ ...counts } }; },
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

export async function readHissenEntryFailure(page, evidence, error, ms = 750) {
  let timer;
  const unavailable = null;
  try {
    const state = await Promise.race([
      Promise.resolve().then(() => page.evaluate(inspectHissenEntry)).catch(() => unavailable),
      new Promise(resolve => { timer = setTimeout(() => resolve(unavailable), ms); }),
    ]);
    return { reason:error?.name === 'TimeoutError' ? 'timeout' : 'entry-error', ...evidence.snapshot(), state };
  } finally { clearTimeout(timer); }
}

