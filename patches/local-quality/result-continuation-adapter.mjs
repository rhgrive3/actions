export function adaptResultContinuation(rel, code, once) {

  if (rel === 'src/game/showcase.js') {
    code = "import { prepareDeferredResultPodium, drawCommittedResultComposite, commitContextResultPresentation } from '../../patches/local-quality/result-continuation.mjs';\n" + code;
    code = once(code, "  render() {\n    if (this._pq.length)", "  render() {\n    if (G.game?._iwDeferredResultPodium) prepareDeferredResultPodium(this, G);\n    let _iwSubmittedResult = null;\n    if (this._pq.length)", 'result backlog before showcase execution');
    code = once(code,
      "      this.compMat.uniforms.uOpacity.value = opacity;\n      r.render(this.compScene, this.compCam);",
      "      this.compMat.uniforms.uOpacity.value = opacity;\n      if (om === 'results' && this.mode === 'results' && prevRT == null && opacity > 0 && G.game?.R?._iwResultSheet) {\n        _iwSubmittedResult = drawCommittedResultComposite(this, G, true, () => r.render(this.compScene, this.compCam));\n      } else r.render(this.compScene, this.compCam);",
      'result actual default-framebuffer composite');
    code = once(code,
      "    r.setClearColor(this._clr, prevAlpha);\n    r.autoClear = prevAuto;\n  }",
      "    r.setClearColor(this._clr, prevAlpha);\n    r.autoClear = prevAuto;\n    if (_iwSubmittedResult) commitContextResultPresentation(G.game?.R, G, document, _iwSubmittedResult);\n  }",
      'result successful draw and renderer cleanup acknowledgment');
  }
  if(rel==='src/ui/menus.js'){
    code="import { clearContinuation, continuationNavigation, resultChangeButton, resultKeepButton, augmentContinuationLoadout } from '../../patches/local-quality/result-continuation.mjs';\n"+code;
    code=once(code,"    if (name === prev && !force) return;", "    if (name === prev && !force) return;\n    continuationNavigation(this, name, opts);",'continuation native navigation invalidation');
    code=once(code,'  dispose() {','  dispose() {\n    clearContinuation(this, true);','continuation disposal');
    code=once(code,'  showResults(data) {','  showResults(data) {\n    clearContinuation(this); this._onlineResultWaiting=null;','continuation results replacement');
    code=once(code,"    const scr = this['_scr_' + name](opts);", "    const scr = this['_scr_' + name](opts);\n    if (name === 'loadout') augmentContinuationLoadout(this, scr);",'continuation existing loadout augmentation');
    code=once(code,'    const backIn = online ? 12 : 0;', "    const onlineTurf = online && !boss && (!d.mode || d.mode === 'turf');\n    const backIn = online && !onlineTurf ? 12 : 0;", 'Turf results have no forced countdown');
    code=once(code,"const lobbyPill = online ?", "const lobbyPill = online && !onlineTurf ?", 'Turf explicit continuation status');
    code=once(code,"const hostBack = online && G.net", "const hostBack = online && !onlineTurf && G.net", 'Turf host also chooses individually');
    code=once(code,
      "      : online ? null : this._btn({ id: 'rematch', label: 'REMATCH', icon: GLYPHS.reset, cls: 'iw-btn--wide iw-btn--primary iw-in iw-in--pop', sound: 'ui_confirm', accept: () => {\n        safeCall(() => this.api.rematch && this.api.rematch());\n      } });",
      "      : online ? null : this._btn({ id: 'rematch', label: 'REMATCH', icon: GLYPHS.reset, cls: 'iw-btn--wide iw-btn--primary iw-in iw-in--pop', sound: 'ui_confirm', accept: () => {\n        safeCall(() => this.api.prepareMatch?.());\n        safeCall(() => this.api.rematch && this.api.rematch());\n      } });",
      'standard rematch prepares match before restarting');
    code=once(code,"    const el = h('div', { class: 'iw-screen iw-results'", `    const keepGoing = onlineTurf ? resultKeepButton(this, d) : null;
    const changeGear = resultChangeButton(this, d);
    const el = h('div', { class: 'iw-screen iw-results'`, 'allocate result actions once for layout and navigation');
    code=once(code,'hostBack ? null : lobbyPill, rematch, home','hostBack ? null : lobbyPill, onlineTurf ? keepGoing : rematch, changeGear, home','continuation Turf result choice');
    return once(code,`      el, initial: rematch || home,
      onNav: (dir) => {`, `      el, initial: keepGoing && !keepGoing.disabled ? keepGoing : (rematch || changeGear || home),
      onNav: (dir) => {
        if (this._modal) return false;`, 'results focus primary action and let the active modal handle navigation');
  }
  if(rel==='src/main.js'){
    code="import { restoreResultShowcase, presentResultPodium, reportCommittedContextResult, retireSupersededContextResult } from '../patches/local-quality/result-continuation.mjs';\nimport { turfPoints as committedResultTurfPoints } from '../patches/splatoon3/runtime/special-paint-rate.mjs';\n"+code;
    code=once(code,
      "      if (state === 'judge') this._judge();",
      "      if (state === 'judge') {\n        if (this.R?._contextLost || this.R?._iwResultSheet) reportCommittedContextResult(G, match, committedResultTurfPoints);\n        this._judge();\n      }",
      'admitted offline state result to existing fallback');
    code=once(code,
      "    this._attractShot();\n    this.hud?.setVisible(false);",
      "    this._attractShot();\n    retireSupersededContextResult(this, G, m);\n    this.hud?.setVisible(false);",
      'retire result dialog only after the new lobby world has committed');
    code=once(code,
      "    this.minimap.setViewerTeam(0);",
      "    retireSupersededContextResult(this, G, m);\n    this.minimap.setViewerTeam(0);",
      'retire result dialog only after the new offline match has committed');
    code=once(code,
      "    this.minimap.setViewerTeam(m.local ? m.local.team : 0);",
      "    retireSupersededContextResult(this, G, m);\n    this.minimap.setViewerTeam(m.local ? m.local.team : 0);",
      'retire result dialog only after the new network match has committed');

    const _bossCommittedPodium = 'this.showcase.showResults(0, won, G.teamColors[0], top.map((a) => ({ weapon: a.weaponId, style: a.character.style || { hair: a.slot % 4, skin: (a.slot * 3) % 4 }, name: a.name })))';
    const _turfCommittedPodium = 'this.showcase.showResults(podiumTeam, true, G.teamColors[podiumTeam], team.map((a) => ({ weapon: a.weaponId, style: a.character.style || { hair: a.slot % 4, skin: (a.slot * 3) % 4 }, name: a.name })))';
    for (const podium of [_bossCommittedPodium, _turfCommittedPodium]) code=once(code, podium,
      'presentResultPodium(this, m, () => '+podium+')','result visual only held across loss');
    code="import { chooseOnlineContinuation } from '../patches/splatoon3/runtime/disconnect-fidelity.mjs';\n"+code;
    code=once(code,'      quitMatch: () => self.quitToMenu(),', `      netContinue: (choice) => {
        if (self.match?.mode !== 'turf' || self.match.state !== 'results' || !G.netm) return false;
        if (choice === 'keep') G.net?.setMe?.({weapon:self.profile.weapon, style:self.profile.style});
        return chooseOnlineContinuation(G.netm, choice);
      },
      quitMatch: () => self.quitToMenu(),`, 'online result loadout and intent API');
    // Only the Turf block. The Boss result timer above it is intentionally distinct.
    const timerRaw = `    // online: the host brings the room back to the lobby once everyone has seen the results
    if (G.netm) {
      if (G.net.isHost) this._netEndT = setTimeout(() => { G.netm?.sendEnd(); this.netMatchEnd(); }, 12000);
    }`;
    const timerGuarded = `    // online: the host brings the room back to the lobby once everyone has seen the results
    if (netm) {
      if (net.isHost) this._netEndT = setTimeout(() => {
        if (!resultsCurrent() || m.state !== 'results' || !net.isHost) return;
        if (netm.sendEnd() !== false) this.netMatchEnd();
      }, 12000);
    }`;
    const matchedTimer = code.includes(timerGuarded) ? timerGuarded : timerRaw;
    code=once(code, matchedTimer,
      `    // Turf waits for each connected player to keep going or leave.\n    const _iwResMode = m.result?.mode ?? m.mode;\n    if (_iwResMode && _iwResMode !== 'turf') {\n${matchedTimer}\n    }`, 'remove Turf forced return');
    return once(code,'    if (!this.showcase) return;','    if (!this.showcase) return;\n    restoreResultShowcase(this, G, s);','continuation original result podium');
  }
  if(rel==='src/net/session.js'){
    code="import { continuationReadyPlayers } from '../../patches/splatoon3/runtime/disconnect-fidelity.mjs';\n"+code;
    code=once(code,'  endMatch() {', '  endMatch() {\n    const continuationReady = continuationReadyPlayers(this);', 'consume match-scoped continuation ready intent');
    const readyRaw='if (this.isHost) { this.tr.lock(false); for (const p of this.lobby.players) p.ready = false;';
    const readyGuarded='if (this.isHost) { this.tr.lock(false); this.lobby.teamsConfirmed=false;\n      for (const p of this.lobby.players) p.ready=false;';
    const controlReady = code.includes("sendCriticalControl(this, 'UNLOCK'")
      ? (code.includes('this.lobby.teamsConfirmed=false;') ? readyGuarded : readyRaw).replace('this.tr.lock(false); ', '') : null;
    const ready=controlReady || (code.includes(readyGuarded)?readyGuarded:readyRaw);
    const replacement = ready
      .replace('this.lobby.teamsConfirmed=false;', 'this.lobby.teamsConfirmed = continuationReady.size > 0 && this.lobby.players.length > 0 && this.lobby.players.every(p => p.team === 0 || p.team === 1);')
      .replace(/p\.ready\s*=\s*false/, 'p.ready = continuationReady.has(p.id)');
    return once(code, ready, replacement, 'carry explicit keep choices into lobby');
  }
  if(rel==='styles/ui.css')return code+'\n/* #478: existing loadout actions, preserving responsive flow. */\n.iw-continuation-actions { flex-direction: column; gap: 12px; max-height: calc(100vh - var(--u) * 5.2 - var(--sat) - var(--sab)); overflow-y: auto; }\n.iw-continuation-actions > * { flex-shrink: 0; }\n.iw-continuation-actions > .s3-gear { position: relative; inset: auto; width: 100%; max-height: none; box-sizing: border-box; }\n.iw-res__btns { flex-wrap: wrap; }\n.iw-results .iw-res__btns [data-id="change-gear-continue"] { height: auto; min-height: 48px; padding-top: 10px; padding-bottom: 10px; }\n';
  return code;
}
