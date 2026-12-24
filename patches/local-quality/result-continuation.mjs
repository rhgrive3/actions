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
  const button=menus._btn({id:'continue-with-gear',label:'KEEP GOING',cls:'iw-btn--wide iw-btn--primary',sound:'ui_confirm',accept:()=>{
    if (menus._resultContinuation !== c || c.committed || menus.current !== 'loadout' || menus._scr !== screen || menus._results !== c.result || menus._modal) return;
    c.committed=true;button.disabled=true;
    const failed=()=>{
      if(menus._resultContinuation!==c||menus.current!=='loadout'||menus._scr!==screen||menus._results!==c.result)return;
      c.committed=false;button.disabled=false;menus.toast?.('Could not start the match. Try again.');
    };
    try {
      if (c.result.online) {
        if (menus.api.netContinue('keep') !== true) { failed(); return; }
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
      game.R?._contextLost||game.R?.renderer?.getContext?.()?.isContextLost?.())return;
  const team=m.result?.winner;
  if(team!==0&&team!==1)return;
  game.showcase.showResults(team,true,G.teamColors[team],m.actors.filter(a=>a.team===team).map(a=>({
    weapon:a.weaponId,style:a.character.style||{hair:a.slot%4,skin:(a.slot*3)%4},name:a.name,
  })));
}

export const restoreOfflineResultShowcase = restoreResultShowcase;

// An interrupted GPU cannot display its ink texture, but it does not own the
// result packet. Never run the judge, the simulation, or the XP path to display
// this sheet. In particular, a follower must wait for the host's result.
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
  if (!validTeam(r.winner)) return null;
  const mode = r.mode ?? match.mode ?? 'turf';
  if (match.ranked && match.follower && netm?.match === match && !netm.isHost && !r.mode && !pair(r.counts))
    return { pending: true }; // native guest notification precedes ranked packet enrichment.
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

// Use native HTML only: this remains usable with a stopped game driver and no
// WebGL/Canvas, network, timers, storage or DOM dependency on the podium scene.
export function showContextResult(renderer, G, doc, reload, turfPoints) {
  if (!renderer._contextLost || !doc?.body || !doc.createElement) return false;
  const m = G.match;
  const view = contextResultSnapshot(G.game, m, G.netm);
  if (!view) return false;
  // The finish packet and early judge/results events can repeat. Do not reset
  // focus or rebuild a completed sheet while the player is reading it.
  const prior = renderer._iwResultSheet;
  if (prior?.m === m && prior.result === m.result && prior.node === renderer._contextRecoveryOverlay) return true;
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
  const button = el('button',t('ゲームを再読み込み','Reload game'));
  button.type='button'; button.style.cssText='font:inherit;min-height:44px;margin:16px 0;padding:6px 14px';
  button.addEventListener('click',reload); card.append(button);
  // This dialog owns the tab order. The game's window keydown otherwise
  // consumes Tab and can run a native result action underneath Enter/Space.
  node.addEventListener('keydown',event=>{
    event.stopPropagation();
    if(event.key!=='Tab')return; // Keep the browser's button/summary activation.
    event.preventDefault();
    const controls=[...node.querySelectorAll('summary,button')], i=controls.indexOf(doc.activeElement);
    const next=event.shiftKey ? (i<=0 ? controls.length-1 : i-1) : (i+1)%controls.length;
    controls[next]?.focus();
  });
  node.addEventListener('keyup',event=>{
    event.stopPropagation();
    // A key pressed before the dialog may have an outstanding game hold.
    G.game?.input?.keys?.delete?.(event.code);
  });
  node.addEventListener('cancel',event=>event.preventDefault());
  renderer._iwResultSheet?.stopPad?.();
  renderer._contextRecoveryOverlay?.remove?.();
  const sheet = renderer._iwResultSheet = {m,result:m.result,node};
  renderer._contextRecoveryOverlay=node;
  G.game._iwResultPadNeutral=true;
  doc.body.appendChild(node);
  if (typeof node.showModal==='function') node.showModal(); else node.open=true;
  watchContextResultPad(renderer, G.game, sheet, doc.defaultView);
  title.focus?.(); return true;
}

export function presentResultPodium(game,m,draw) {
  const lost = () => !!(game.R?._contextLost || game.R?.renderer?.getContext?.()?.isContextLost?.());
  // Capture only in the exceptional path, never replay the result/award method.
  if (!lost()) {
    try { return draw(); } catch (error) { if (!lost()) throw error; }
  }
  if (game.match === m) game._iwDeferredResultPodium={m,draw};
}

export function restoreDeferredResultPodium(game) {
  const saved = game?._iwDeferredResultPodium;
  if (!saved) return;
  delete game._iwDeferredResultPodium;
  if (game.match === saved.m && saved.m.state === 'results' && game.menus?.current === 'results')
    presentResultPodium(game, saved.m, saved.draw);
}

const padHeld = pad => !!pad && (pad.buttons?.some(b=>b.pressed || b.value>.3) ||
  pad.axes?.some(v=>Math.abs(v)>.3));

// The platform frame driver and Game._padMenus are stopped while WebGL is
// lost. Only this dialog owns its own read-only pad sample; it cannot call a
// gameplay hook, navigate the menu underneath it or trigger reload.
function watchContextResultPad(renderer, game, sheet, env) {
  if (!env?.requestAnimationFrame || !env.navigator?.getGamepads) return;
  let raf = null, awaitNeutral = true, lastIndex = null;
  sheet.stopPad = () => {
    if (raf != null) env.cancelAnimationFrame?.(raf);
    raf = null;
  };
  const poll = () => {
    raf = null;
    if (renderer._iwResultSheet !== sheet || !renderer._contextLost || sheet.node.isConnected === false ||
        game.match !== sheet.m || game._nativeWorldRecoveryFatal) return;
    let pads;
    try { pads = Array.from(env.navigator.getGamepads()).filter(p=>p?.connected); }
    catch { return; } // Gamepad API may be unavailable in a restricted embed.
    const pad = pads.find(p=>p.mapping==='standard') ?? pads[0];
    if (pad?.index !== lastIndex) awaitNeutral = true;
    if (!awaitNeutral && pad?.buttons?.[0]?.pressed) {
      const toggle = sheet.node.querySelector?.('summary');
      toggle?.focus(); toggle?.click();
    }
    lastIndex = pad?.index;
    awaitNeutral = padHeld(pad);
    raf = env.requestAnimationFrame(poll);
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
  if (!R?._contextLost || R._contextLostInMatch || R._iwResultSheet?.m !== game.match) return;
  const owner = contextResultRoom(game, G);
  if (owner && !game._iwContextResultEnd) game._iwContextResultEnd = owner;
}

export function resumeContextResultEnd(game, G) {
  const saved = game?._iwContextResultEnd;
  if (!saved) return false;
  delete game._iwContextResultEnd;
  const active = contextResultRoom(game, G);
  if (game.R?._contextLost || !active || Object.keys(saved).some(k=>saved[k]!==active[k])) return false;
  // The impending lobby no longer needs a freshly compiled results podium.
  delete game._iwDeferredResultPodium;
  if (!game._netEnding) game.netMatchEnd?.()?.catch?.(error=>console.warn('[inkwave] restored room return',error));
  return true;
}

export function refreshContextResultAtState(game,match,state) {
  game.R._refreshContextResult?.();
  // Ranked admits the host snapshot before native NetMatch notifies judge,
  // then enriches m.result with counts when the native handler returns.
  // Read it after that same packet, not the next render/menu transition.
  if (state==='judge' && match.ranked && match.follower && !pair(match.result?.counts)) {
    queueMicrotask(()=>{
      if (game.R?._contextLost && game.match===match && pair(match.result?.counts))
        game.R._refreshContextResult?.();
    });
  }
}
