// #478. Reuse native navigation, equipment persistence and
// rematch. The immutable results identity owns this transient UI intent.
export function clearContinuation(menus, disposed = false) { menus._resultContinuation = null; if (disposed) menus._resultContinuationDisposed = true; }
export function continuationNavigation(menus, name, opts) {
  const c = menus._resultContinuation;
  if (!c) return;
  const prev = menus.current;
  const legal = !c.committed && menus._results === c.result && (
    c.opening && prev === 'results' && name === 'loadout' && opts.push ||
    prev === 'loadout' && name === 'locker' && opts.push ||
    prev === 'locker' && name === 'loadout' && opts.pop);
  if (!legal) clearContinuation(menus);
  else c.opening = false;
}
export function resultChangeButton(menus, result) {
  if (menus._resultContinuationDisposed || !result || result !== menus._results || result.mode === 'boss' || (result.online && result.mode && result.mode !== 'turf') || typeof (result.online ? menus.api.netContinue : menus.api.rematch) !== 'function') return null;
  const generation = menus._swapToken;
  return menus._btn({id:'change-gear-continue',label:'CHANGE GEAR, THEN GO!',cls:'iw-btn--wide iw-in iw-in--pop',sound:'ui_click',accept:()=>{
    if (menus._resultContinuationDisposed || menus._swapToken !== generation || menus.current !== 'results' || menus._results !== result || menus._modal) return;
    if (result.online && menus.api.netContinue('change') !== true) return;
    if (result.online) menus._onlineResultWaiting=null;
    menus._resultContinuation = {result,opening:true,committed:false};
    menus._go('loadout');
  }});
}
export function resultKeepButton(menus, result) {
  if (!result?.online || (result.mode && result.mode !== 'turf') || typeof menus.api.netContinue !== 'function') return null;
  const generation = menus._swapToken;
  const button = menus._btn({id:'keep-going',label:'KEEP GOING',cls:'iw-btn--wide iw-btn--primary iw-in iw-in--pop',sound:'ui_confirm',accept:()=>{
    if (menus._resultContinuationDisposed || menus._swapToken !== generation || menus.current !== 'results' || menus._results !== result || menus._modal || button.disabled) return;
    if (menus.api.netContinue('keep') !== true) return;
    menus._onlineResultWaiting=result;button.disabled=true;
    const label=button.querySelector?.('.iw-btn__label');if(label)label.textContent='WAITING FOR PLAYERS';
  }});
  if(menus._onlineResultWaiting===result){button.disabled=true;const label=button.querySelector?.('.iw-btn__label');if(label)label.textContent='WAITING FOR PLAYERS';}
  return button;
}
export function augmentContinuationLoadout(menus, screen) {
  const c = menus._resultContinuation;
  if (!c || c.result !== menus._results || c.committed) return;
  const box = screen.el.querySelector('.iw-loadout__look');
  if (!box) throw Error('INKWAVE continuation: native loadout actions missing');
  box.classList.add('iw-continuation-actions');
  const ownsLoadout = () => menus._resultContinuation === c && menus.current === 'loadout' && menus._scr === screen && menus._results === c.result;
  const button=menus._btn({id:'continue-with-gear',label:'KEEP GOING',cls:'iw-btn--wide iw-btn--primary',sound:'ui_confirm',accept:()=>{
    if (!ownsLoadout() || c.committed || menus._modal) return;
    c.committed=true;button.disabled=true;
    const failed=()=>{
      if (!ownsLoadout()) return;
      c.committed=false;button.disabled=false;menus.toast?.('Could not start the match. Try again.');
    };
    try {
      if (c.result.online) {
        if (menus.api.netContinue('keep') !== true) { failed(); return; }
        // The last host choice can synchronously begin returning to the lobby.
        if (!ownsLoadout()) return;
        menus._onlineResultWaiting=c.result;
        const isTouch = !!((typeof document !== 'undefined' && document.documentElement?.classList?.contains?.('iw-touch')) || menus?.el?.classList?.contains?.('is-touch'));
        menus.show('results', { wipe: !isTouch });
      } else { menus.api.prepareMatch?.();const result=menus.api.rematch();if(result?.catch)result.catch(failed); }
    }
    catch {failed();}
  }});
  box.appendChild(button);
  // The gear owner's absolute sibling otherwise covers this second action on
  // desktop. Keep its live controls/listeners in the same scrollable flow.
  const gear = screen.el.querySelector('.s3-gear');
  if (gear) box.appendChild(gear);
}
export function restoreResultShowcase(game, G, screen) {
  const m=game.match;
  if (screen!=='results'||!m||m.mode==='boss'||m.state!=='results'||game.showcase?.mode==='results'||
      game._iwDeferredResultPodium||game.R?._contextLost||game.R?.renderer?.getContext?.()?.isContextLost?.())return;
  const team=m.result?.winner;
  if(team!==0&&team!==1)return;
  game.showcase.showResults(team,true,G.teamColors[team],m.actors.filter(a=>a.team===team).map(a=>({
    weapon:a.weaponId,style:a.character.style||{hair:a.slot%4,skin:(a.slot*3)%4},name:a.name,
  })));
}

export const restoreOfflineResultShowcase = restoreResultShowcase;

const validTeam = t => t === 0 || t === 1;
const pair = a => Array.isArray(a) && a.length === 2 && a.every(Number.isFinite);
const fractionPair = a => pair(a) && a.every(n => n >= 0 && n <= 1);
export function contextResultSnapshot(game, match, netm) {
  if (!match || game?.match !== match || match.attract || match.s3NoContest ||
      !['finish', 'judge', 'results'].includes(match.state)) return null;
  const r = match.result;
  if (!r) {
    if (match.state !== 'finish') return null;
    const frozen = !match.follower && (match.mode ?? 'turf') === 'turf' &&
      fractionPair(match.s3FinishCoverage) ? match.s3FinishCoverage : null;
    if (!frozen && !(match.follower && netm && netm.match === match && !netm.isHost)) return null;
    return { pending: true, coverage: frozen && [...frozen] };
  }
  if (!validTeam(r.winner) || (match.follower && netm && netm.match !== match)) return null;
  const mode = r.mode ?? match.mode ?? 'turf';
  if (!['turf','boss','zones','tower','rainmaker','clams'].includes(mode)) return null;
  if (match.ranked && match.follower && netm?.match === match && !netm.isHost && !r.mode && !pair(r.counts))
    return null; // Guest compatibility data is not the committed ranked result.
  if (mode === 'boss' ? typeof r.boss?.win !== 'boolean' :
      mode === 'turf' ? !fractionPair(r.coverage) : !pair(r.counts)) return null;
  return {
    mode, winner: r.winner, self: match.local?.team,
    map: game.mapDef?.name, names: [...(game.palette?.names ?? [])],
    coverage: mode === 'turf' ? [...r.coverage] : null,
    counts: pair(r.counts) ? [...r.counts] : null,
    ko: r.knockout === true, boss: mode === 'boss' ? { ...r.boss } : null,
    players: (match.actors || []).map(a => ({name: a.name, team: a.team, self: !!a.isLocal,
      splats: Number.isFinite(a.stats?.splats) ? a.stats.splats + (a.stats.assists ?? 0) : null,
      deaths: a.stats?.deaths, damage: a.stats?.bossDmg, area: a.stats?.turf})),
  };
}

// Worker structured cloning and the ranked host wrapper can legitimately install
// a new result object for the same score. Seal the authoritative *values* once
// (no hashing, stringify or allocation at capture). Match/renderer/canvas/epoch
// ownership is still required separately; a changed verdict cannot acknowledge
// the previously rendered result.
const resultMode = (m, r) => r.mode ?? m.mode ?? 'turf';
const resultPair = (mode, r) => mode === 'turf' ? r.coverage : mode === 'boss' ? null : r.counts;
function sealContextResult(m) {
  if (!m.result) return null; // Pending scores cannot acknowledge a presented result.
  const r = m.result, mode = resultMode(m, r), pair = resultPair(mode, r);
  return Object.freeze({ mode, winner: r.winner, a: pair?.[0], b: pair?.[1],
    ko: r.knockout === true, p0: r.penalties?.[0], p1: r.penalties?.[1], reason: r.reason,
    bossWon: r.boss?.win, bossName: r.boss?.name });
}
function sameCommittedContextResult(m, sealed) {
  const r = m.result;
  if (!r || m.attract || m.s3NoContest || (m.state !== 'finish' && m.state !== 'judge' && m.state !== 'results') ||
      !sealed || resultMode(m, r) !== sealed.mode ||
      r.winner !== sealed.winner || (r.knockout === true) !== sealed.ko ||
      r.penalties?.[0] !== sealed.p0 || r.penalties?.[1] !== sealed.p1 || r.reason !== sealed.reason ||
      r.boss?.win !== sealed.bossWon || r.boss?.name !== sealed.bossName) return false;
  const pair = resultPair(sealed.mode, r);
  return sealed.mode === 'boss' || (Array.isArray(pair) && pair.length === 2 && pair[0] === sealed.a && pair[1] === sealed.b);
}

const resultRoom = G => {
  const netm = G.netm ?? null, session = netm?.s ?? G.net ?? null;
  return Object.freeze({ netm, session, transport: session?.tr, matchId: netm?.cfg?.id,
    attempt: session?._roomAttempt });
};
function sameResultRoom(G, match, room) {
  const netm = G.netm ?? null, session = netm?.s ?? G.net ?? null;
  return !!room && room.netm === netm && room.session === session && (G.net ?? null) === session &&
    room.transport === session?.tr && room.attempt === session?._roomAttempt &&
    (!netm || (netm.match === match && !netm._disposed && room.matchId === netm.cfg?.id));
}
function locallyOwnedResultSheet(renderer, G, game, m, canvas, sheet) {
  return !!sheet && renderer._iwResultSheet === sheet && sheet.ticket.game === game &&
    sheet.ticket.m === m && sheet.ticket.canvas === canvas && G.game === game &&
    game.R === renderer && game.match === m && G.match === m &&
    renderer.renderer?.domElement === canvas && canvas?.isConnected !== false &&
    sheet.node.isConnected !== false;
}
function currentResultSheet(renderer, G, game, m, canvas, sheet) {
  return locallyOwnedResultSheet(renderer, G, game, m, canvas, sheet) && sameResultRoom(G, m, sheet.ticket.room);
}
function exitedResultRoom(G, room) {
  const session = room?.session;
  // The exact pinned NetSession retired one attempt. Already committed score
  // remains readable, and its explicit local exit remains safe, but it can
  // never accept a new result or acknowledge an old room's graphics frame.
  return !!room?.netm && room.transport != null && !!session &&
    G.net === session && G.netm == null && session.match === null &&
    session.tr === null && session.code === null &&
    (session.state === 'offline' || session.state === 'error') &&
    Number.isSafeInteger(room.attempt) && room.attempt >= 0 &&
    Number.isSafeInteger(session._roomAttempt) && session._roomAttempt === room.attempt + 1;
}
function matchingNativeScore(game, match, score) {
  const data = game.menus?._results, self = match.local?.team ?? 0;
  if (!data || data.win !== (self === score.winner) || (data.mode ?? 'turf') !== score.mode) return false;
  if (score.mode === 'turf') return data.percents?.[0] === score.a * 100 && data.percents?.[1] === score.b * 100;
  if (score.mode === 'boss') return data.boss?.defeated === score.bossWon && data.boss?.name === score.bossName;
  return data.counts?.[0] === score.a && data.counts?.[1] === score.b && (data.knockout === true) === score.ko
    && data.penalties?.[0] === score.p0 && data.penalties?.[1] === score.p1 && data.reason === score.reason;
}

// Use native HTML only: this remains usable with a stopped game driver and no
// WebGL/Canvas, network, timers, storage or DOM dependency on the podium scene.
export function showCommittedContextResult(renderer, G, doc, reload, turfPoints, allowOwnedRefresh = false) {
  const game = G.game, m = G.match, canvas = renderer?.renderer?.domElement;
  if (!m || game?.match !== m || game.R !== renderer || !renderer || !doc?.body ||
      !doc.createElement || canvas?.isConnected === false) return false;
  const prior = renderer._iwResultSheet;
  const ownedPrior = currentResultSheet(renderer, G, game, m, canvas, prior);
  if (prior?.m === m && !ownedPrior) return false; // Never adopt another room/canvas's result.
  if (!renderer._contextLost && (!allowOwnedRefresh || !ownedPrior)) return false;
  // Duplicate admitted terminal publications reuse the panel, including
  // focus/scroll, without reading player stats again.
  const epoch = Number.isSafeInteger(renderer._contextRestoreEpoch) ? renderer._contextRestoreEpoch : null;
  const token = (score, room) => Object.freeze({ game, m, score, room, canvas, epoch });
  if (ownedPrior && sameCommittedContextResult(m, prior.ticket.score) && prior.node === renderer._contextRecoveryOverlay) {
    if (prior.ticket.epoch !== epoch) prior.ticket = token(prior.ticket.score, prior.ticket.room);
    return true;
  }
  const view = contextResultSnapshot(game, m, G.netm);
  if (!view || (G.netm && (G.netm.match !== m || G.netm._disposed))) return false;
  const ja = !doc.documentElement?.lang || doc.documentElement.lang.startsWith('ja');
  const t = (jp,en) => ja ? jp : en;
  const el = (tag, str) => { const e = doc.createElement(tag); if (str != null) e.textContent = str; return e; };
  const node = el('dialog');
  node.className = 'iw-webgl-result';
  node.setAttribute('role','dialog'); node.setAttribute('aria-modal','true');
  const title = el('h1',view.pending ? t('試合終了・判定待ち','Match ended · awaiting result') : t('リザルト','Match result'));
  title.tabIndex = -1; node.setAttribute('aria-label',title.textContent);
  node.style.cssText = 'position:fixed;inset:0;margin:0;border:0;width:100%;height:100%;max-width:none;max-height:none;z-index:2147483640;overflow:auto;overscroll-behavior:contain;box-sizing:border-box;background:#161824;color:white;font:600 16px/1.55 system-ui;color-scheme:dark;padding:max(18px,env(safe-area-inset-top)) max(18px,env(safe-area-inset-right)) max(18px,env(safe-area-inset-bottom)) max(18px,env(safe-area-inset-left))';
  const card = el('div'); card.style.cssText='max-width:48rem;margin:auto'; node.append(card);
  card.append(title,el('p',t('描画が中断したため、3Dを使わずに表示しています。','Graphics interrupted. Showing this screen without 3D.')));
  const score = v => (v * 100).toFixed(1) + '%';
  if (view.pending) {
    if (view.coverage) card.append(el('p',t('終了時の塗り割合：','Coverage at time-up: ') + view.coverage.map(score).join(' / ')));
    card.append(el('p',t('勝敗はまだ確定していません。','The final outcome has not been received.')));
  } else {
    const name = i => view.names[i] || t('チーム','Team ') + (i+1);
    if (view.map) card.append(el('p',String(view.map)));
    card.append(el('h2',view.boss ? (view.boss.win ? t('ボス撃破','Boss defeated') : t('敗北','Defeat')) :
      validTeam(view.self) ? (view.self === view.winner ? t('勝利','Victory') : t('敗北','Defeat')) :
      name(view.winner) + t('の勝利',' wins')));
    if (view.boss) { if (view.boss.name) card.append(el('p',String(view.boss.name))); }
    else {
      const scores = view.coverage ? view.coverage.map(score) : view.counts;
      card.append(el('p',name(0) + ' ' + scores[0] + ' / ' + name(1) + ' ' + scores[1] + (view.ko ? ' (KO)' : '')));
    }
    if (view.players.length) {
      const details = el('details'); const toggle = el('summary',t('プレイヤー別の記録','Player stats'));
      const ul = el('ul'); const stat = n => Number.isFinite(n) ? n : '—';
      for (const p of view.players) {
        const points = Number.isFinite(p.area) ? turfPoints(p.area) : null;
        const line = (p.self ? '★ ' : '') + String(p.name ?? '—') + ' (' + (validTeam(p.team) ? name(p.team) : '—') + ') · ' +
          (view.boss ? t('ダメージ ','Damage ') + stat(Number.isFinite(p.damage) ? Math.round(p.damage) : null) :
            t('塗り ','Turf ') + stat(points) + 'p · ' + t('キル＋アシスト ','Splats + assists ') + stat(p.splats)) +
          ' · ' + t('デス ','Deaths ') + stat(p.deaths);
        ul.append(el('li',line));
      }
      details.append(toggle,ul); card.append(details);
    }
  }
  const button = el('button',t('結果を閉じて再読み込み','Close result and reload'));
  button.type='button'; button.style.cssText='font:inherit;min-height:44px;margin:16px 0;padding:6px 14px';
  let sheet;
  const ownsSheet = () => locallyOwnedResultSheet(renderer, G, game, m, canvas, sheet) &&
    (sameResultRoom(G, m, sheet.ticket.room) || exitedResultRoom(G, sheet.ticket.room));
  button.addEventListener('click', () => { if (ownsSheet()) reload(); });
  card.append(button);
  // This dialog owns the tab order. The game's window keydown otherwise
  // consumes Tab and can run a native result action underneath Enter/Space.
  node.addEventListener('keydown',event=>{
    if (!ownsSheet()) return;
    event.stopPropagation();
    if(event.key!=='Tab')return; // Keep the browser's button/summary activation.
    event.preventDefault();
    const controls=[...node.querySelectorAll('summary,button')], i=controls.indexOf(doc.activeElement);
    const next=event.shiftKey ? (i<=0 ? controls.length-1 : i-1) : (i+1)%controls.length;
    controls[next]?.focus();
  });
  node.addEventListener('keyup',event=>{
    if (!ownsSheet()) return;
    event.stopPropagation();
    // A key pressed before the dialog may have an outstanding game hold.
    game.input?.keys?.delete?.(event.code);
  });
  node.addEventListener('cancel',event=>event.preventDefault());
  const priorScroll = ownedPrior ? prior.node.scrollTop : null;
  const priorDetailsOpen = ownedPrior && prior.node.querySelector?.('details')?.open;
  const priorHadFocus = !ownedPrior || prior.node.contains?.(doc.activeElement);
  renderer._iwResultSheet?.stopPad?.();
  renderer._contextRecoveryOverlay?.remove?.();
  sheet = renderer._iwResultSheet = { m, node,
    ticket: token(sealContextResult(m), ownedPrior ? prior.ticket.room : resultRoom(G)),
    corrected: ownedPrior && !!prior.ticket.score };
  renderer._contextRecoveryOverlay=node;
  G.game._iwResultPadNeutral=true;
  doc.body.appendChild(node);
  try { if (typeof node.showModal === 'function') node.showModal(); else node.open = true; }
  catch { node.open = true; } // Inactive backing documents can reject showModal on return.
  watchContextResultPad(game, sheet, doc.defaultView, ownsSheet);
  if (priorScroll != null) node.scrollTop = priorScroll;
  if (priorDetailsOpen) { const details = node.querySelector?.('details'); if (details) details.open = true; }
  if (priorHadFocus) title.focus?.();
  return true;
}

// The game uses two sticks, not vendor-specific extra axes (some idle at -1).
const padHeld = pad => !!pad && (pad.buttons?.some(b=>b.pressed || b.value>.3) ||
  Math.abs(pad.axes?.[0])>.3 || Math.abs(pad.axes?.[1])>.3 ||
  Math.abs(pad.axes?.[2])>.3 || Math.abs(pad.axes?.[3])>.3);

// The platform frame driver and Game._padMenus are stopped while WebGL is
// lost. Only this dialog owns its own read-only pad sample; it cannot call a
// gameplay hook, navigate the menu underneath it or trigger reload.
function watchContextResultPad(game, sheet, env, ownsSheet) {
  if (!env?.requestAnimationFrame || !env.navigator?.getGamepads) return;
  const doc = env.document;
  let raf = null, stopped = false, pageHidden = false, awaitNeutral = true;
  let lastInput, lastIndex, lastId, lastMapping;
  // The dialog can reuse its own composite snapshot, but cannot mutate the
  // gameplay owner's synthetic Joy-Con pair or retain a physical sample.
  let pair = null;
  const requireNeutral = () => { awaitNeutral = true; pair = null; };
  const pagehide = () => { pageHidden = true; requireNeutral(); };
  const pageshow = () => { pageHidden = false; };
  // Observe boundaries even when the browser runs no RAF while in the
  // background. Do not depend on platform.active: webgl itself blocks it.
  env.addEventListener?.('blur', requireNeutral);
  doc?.addEventListener?.('visibilitychange', requireNeutral);
  env.addEventListener?.('pagehide', pagehide);
  env.addEventListener?.('pageshow', pageshow);
  const canSample = () => {
    if (pageHidden || doc?.hidden || game.platform?.owner?.focused === false) return false;
    try { return typeof doc?.hasFocus !== 'function' || doc.hasFocus(); }
    catch { return false; }
  };
  sheet.stopPad = () => {
    if (stopped) return;
    stopped = true;
    if (raf != null) env.cancelAnimationFrame?.(raf);
    raf = null;
    env.removeEventListener?.('blur', requireNeutral);
    doc?.removeEventListener?.('visibilitychange', requireNeutral);
    env.removeEventListener?.('pagehide', pagehide);
    env.removeEventListener?.('pageshow', pageshow);
  };
  const ownsPad = () => !stopped && ownsSheet() && !game._nativeWorldRecoveryFatal;
  const poll = () => {
    raf = null;
    if (!ownsPad()) { sheet.stopPad(); return; }
    if (!canSample()) {
      requireNeutral();
      raf = env.requestAnimationFrame(poll);
      return;
    }
    const input = game.input;
    let pad;
    try { pad = input?.selectGamepad?.(env.navigator.getGamepads() || [], input === lastInput ? pair : null); }
    catch { sheet.stopPad(); return; } // Gamepad API may be unavailable in a restricted embed.
    if (input !== lastInput || pad?.index !== lastIndex || pad?.id !== lastId || pad?.mapping !== lastMapping) awaitNeutral = true;
    if (!awaitNeutral && pad?.buttons?.[0]?.pressed) {
      const toggle = sheet.node.querySelector?.('summary');
      toggle?.focus();
      if (!canSample()) requireNeutral();
      if (!awaitNeutral && ownsPad()) toggle?.click();
      if (!ownsPad()) { sheet.stopPad(); return; }
      // Focus/click can synchronously cross a lifecycle boundary. Keep its
      // neutral gate and discarded pair rather than publishing this sample.
      if (awaitNeutral) { raf = env.requestAnimationFrame(poll); return; }
    }
    lastInput = input; lastIndex = pad?.index; lastId = pad?.id; lastMapping = pad?.mapping;
    pair = pad?._inkwaveJoyconPair ? pad : null;
    awaitNeutral = padHeld(pad);
    if (!stopped) raf = env.requestAnimationFrame(poll);
  };
  raf = env.requestAnimationFrame(poll);
}

// The normal input owner drains old edges until the physical pad releases
// after restore. It does not own input while the modal is open.
export function ownContextResultPad(game,input) {
  for(const i of input?.padMenuPressed ?? []) input.consumePadMenuButton?.(i);
  input?.padMenuPressed?.clear(); input?.padPressed?.clear(); game._stickT=0;
  game._iwResultPadNeutral=padHeld(input?.pad);
}


// Result presentation ownership for the existing match. The renderer/driver
// must snapshot the ticket before an actual result frame and acknowledge
// AFTER presentation, never merely on webglcontextrestored/recovery-ready.
export function captureContextResultPresentation(renderer, G) {
  const sheet = renderer?._iwResultSheet, t = sheet?.ticket, game = G.game;
  if (!t || !Number.isSafeInteger(t.epoch) || t.epoch < 1 || !t.canvas ||
      !currentResultSheet(renderer, G, game, t.m, t.canvas, sheet) || !sameCommittedContextResult(t.m, t.score) ||
      t.m.state !== 'results' || game.menus?.current !== 'results' ||
      game.platform?.owner?.active === false ||
      !Number.isSafeInteger(renderer._contextRestoreEpoch) || renderer._contextLost) return null;
  try {
    if (renderer.renderer?.getContext?.()?.isContextLost?.() !== false) return null;
  } catch { return null; }
  // Reattaching the same renderer retires epochs, not the valid stored score.
  if (renderer._contextRestoreEpoch !== t.epoch) sheet.ticket = Object.freeze({ ...t, epoch: renderer._contextRestoreEpoch });
  return sheet.ticket;
}
export function commitContextResultPresentation(renderer, G, doc, ticket) {
  // No replacement frame, wrong epoch/match/screen, or hidden page: the
  // percentage sheet remains readable even if the GPU never comes back.
  const sheet = renderer?._iwResultSheet;
  if (!ticket || !sheet || !doc || doc.hidden || captureContextResultPresentation(renderer, G) !== ticket) return false;
  // A validated late correction must not reveal the previous native menu
  // score. It stays visible in HTML until the normal result path publishes
  // matching data or the existing owner transitions/reloads explicitly.
  if (sheet.corrected && !matchingNativeScore(G.game, ticket.m, ticket.score)) return false;
  const restoreFocus = sheet.node.contains?.(doc.activeElement) ? G.game.menus?._focus : null;
  sheet.stopPad?.();
  sheet.node.remove?.();
  if (renderer._contextRecoveryOverlay === sheet.node) renderer._contextRecoveryOverlay = null;
  renderer._iwResultSheet = null;
  if (restoreFocus?.isConnected) restoreFocus.focus?.({ preventScroll: true });
  return true;
}

// Called only by a production publisher after validating and installing its
// result. The native Ranked wrapper calls this after its synchronous
// enrichment; a healthy renderer can refresh an owned sheet, never open one.
export function reportCommittedContextResult(G, match, turfPoints) {
  const game = G.game, renderer = game?.R;
  if (!match || !renderer || (!renderer._contextLost && !renderer._iwResultSheet) ||
      renderer._contextLostInMatch || game.match !== match ||
      G.match !== match || !match.result || typeof document === 'undefined') return false;
  return showCommittedContextResult(renderer, G, document,
    () => globalThis.location?.reload(), turfPoints, true);
}

export function presentResultPodium(game, match, draw) {
  const lost = () => game.R?._contextLost || game.R?.renderer?.getContext?.()?.isContextLost?.() === true;
  if (!lost()) {
    try { return draw(); } catch (error) { if (!lost()) throw error; }
  }
  if (game.match === match && match.result) game._iwDeferredResultPodium = { match, score: sealContextResult(match), draw };
}
export function prepareDeferredResultPodium(showcase, G) {
  const game = G.game, pending = game?._iwDeferredResultPodium;
  if (!pending || game.showcase !== showcase) return;
  if (game.match !== pending.match || G.match !== pending.match || !sameCommittedContextResult(pending.match, pending.score)) {
    delete game._iwDeferredResultPodium;
    return;
  }
  if (!captureContextResultPresentation(game.R, G)) return;
  delete game._iwDeferredResultPodium;
  try { presentResultPodium(game, pending.match, pending.draw); }
  catch (error) {
    // A failed postgame visual cannot remove the truthful result sheet.
    console.warn('[inkwave] result podium reconstruction failed', error);
  }
}
export function drawCommittedResultComposite(showcase, G, direct, draw) {
  const game = G.game, R = game?.R, renderer = showcase.r, quad = showcase.compQuad;
  const token = direct && game?.showcase === showcase && renderer === R?.renderer
    ? captureContextResultPresentation(R, G) : null;
  if (!token || !quad || !renderer.info?.render) { draw(); return null; }
  const before = quad.onBeforeRender, after = quad.onAfterRender;
  let calls = null, submitted = false;
  const ownsDraw = (r, scene, camera) => r === renderer && scene === showcase.compScene &&
    camera === showcase.compCam && r.getRenderTarget?.() == null;
  quad.onBeforeRender = function (...args) {
    before?.apply(this, args);
    if (ownsDraw(...args)) calls = renderer.info.render.calls;
  };
  quad.onAfterRender = function (...args) {
    after?.apply(this, args);
    if (ownsDraw(...args) && Number.isFinite(calls) && renderer.info.render.calls > calls) submitted = true;
  };
  try { draw(); }
  finally { quad.onBeforeRender = before; quad.onAfterRender = after; }
  return submitted ? token : null;
}
function discardContextResultSheet(renderer, sheet) {
  sheet.stopPad?.();
  sheet.node.remove?.();
  if (renderer._contextRecoveryOverlay === sheet.node) renderer._contextRecoveryOverlay = null;
  renderer._iwResultSheet = null;
  return true;
}

export function retireSupersededContextResult(game, G, nextMatch) {
  if (!nextMatch || G.game !== game || game.match !== nextMatch || G.match !== nextMatch) return false;
  const renderer = game.R, sheet = renderer?._iwResultSheet;
  if (game._iwDeferredResultPodium && game._iwDeferredResultPodium.match !== nextMatch)
    delete game._iwDeferredResultPodium;
  if (!sheet || sheet.m === nextMatch || sheet.ticket.game !== game ||
      sheet.ticket.canvas !== renderer.renderer?.domElement) return false;
  // This is an explicit owner transition (for example the ranked room
  // returning to lobby), not a successful presentation of the prior score.
  return discardContextResultSheet(renderer, sheet);
}

export function retireDetachedContextResult(renderer, G) {
  const sheet = renderer?._iwResultSheet;
  if (!sheet || (sheet.ticket.game === G.game && G.game.R === renderer &&
      sheet.ticket.canvas === renderer.renderer?.domElement && sheet.ticket.canvas?.isConnected !== false)) return false;
  return discardContextResultSheet(renderer, sheet);
}

function contextResultRoom(game, G) {
  const m = game?.match, session = G.net, net = G.netm;
  if (!m || m !== G.match || game !== G.game || m.attract || m.s3NoContest ||
      !['finish','judge','results'].includes(m.state) || game._nativeWorldRecoveryFatal ||
      !session?.tr || session.state !== 'match' || !net || net.match !== m || session.match !== net) return null;
  return {m,session,net,transport:session.tr,host:session.hostId,flow:game._matchFlow};
}

// There is only one terminal transition to keep, not an arbitrary call
// queue. The regular NetMatch handler has already admitted the host packet.
export function deferContextResultEnd(game, G) {
  const R = game?.R;
  if (!R?._contextLost || R._contextLostInMatch || R._iwResultSheet?.m !== game.match ||
      !sameResultRoom(G, game.match, R._iwResultSheet.ticket.room)) return;
  const owner = contextResultRoom(game, G);
  if (owner && !game._iwContextResultEnd) game._iwContextResultEnd = owner;
}

export function resumeContextResultEnd(game, G) {
  const saved = game?._iwContextResultEnd;
  if (!saved) return false;
  delete game._iwContextResultEnd;
  const active = contextResultRoom(game, G);
  if (game.R?._contextLost || !active || !sameResultRoom(G, game.match, game.R?._iwResultSheet?.ticket.room) || Object.keys(saved).some(k=>saved[k]!==active[k])) return false;
  // The impending lobby no longer needs a freshly compiled results podium.
  delete game._iwDeferredResultPodium;
  if (!game._netEnding) game.netMatchEnd?.()?.catch?.(error=>console.warn('[inkwave] restored room return',error));
  return true;
}
