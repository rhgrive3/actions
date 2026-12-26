// Strictly local to the primary loadout grid: the catalogue adapter may have
// already upgraded its weapon SVG expression. Preserve that exact source
// expression for eager *and* deferred cards. Never touch the lobby modal.
export function deferPrimaryWeaponIcon(grid, replaceOnce) {
  const prefix = "        h('span', { class: 'iw-wcard__icon', html: ";
  const rows = grid.split('\n').filter(line => line.startsWith(prefix) && line.endsWith(" }),"));
  if (rows.length !== 1) throw new Error('INKWAVE quality patch conflict (primary weapon icon owner): expected one');
  const row = rows[0], expr = row.slice(prefix.length, -4);
  if (!/^[A-Za-z_$][\w$.]*\(/.test(expr)) throw new Error('INKWAVE quality patch conflict (weapon icon expression)');
  return {
    grid: replaceOnce(grid, row, prefix + "deferArt ? '' : " + expr + " }),", 'defer offscreen weapon SVG in primary grid'),
    // Preserve property names such as w.id; hydration binds the original id locally.
    hydration: expr,
  };
}

function deferLobbyWeaponIcon(block, replaceOnce) {
  const prefix = "          h('span', { class: 'iw-wcard__icon', html: ";
  const rows = block.split('\n').filter(line => line.startsWith(prefix) && line.endsWith(" }),"));
  if (rows.length !== 1) throw new Error('INKWAVE quality patch conflict (lobby weapon icon owner): expected one');
  const row = rows[0], expr = row.slice(prefix.length, -4);
  if (!/^[A-Za-z_$][\w$.]*\(/.test(expr)) throw new Error('INKWAVE quality patch conflict (lobby weapon icon expression)');
  return {
    block: replaceOnce(block, row, prefix + "deferArt ? '' : " + expr + " }),", 'defer offscreen weapon SVG in lobby drawer'),
    hydration: expr,
  };
}

// Static decorative menu backdrops, built from original generated artwork.
// The actual game arena, result podium, pause screen and network room must keep
// their existing simulation/render lifecycle. Do not change combat or loadout data.
const STATIC_MENU_SCREENS = Object.freeze([
  'main', 'mode', 'setup', 'loadout', 'locker', 'settings', 'howto', 'credits', 'online',
]);


const PROFILE_PORTRAIT_OWNERS = `const menuPortraitRequests = new WeakMap();
const profilePortraitPendingAttr = 'data-iw-profile-portrait-pending';

function retireMenuPortrait(host) {
  const request = menuPortraitRequests.get(host);
  if (!request) return;
  menuPortraitRequests.delete(host);
  const ticket = request.ticket;
  request.ticket = null;
  if (ticket) {
    host.removeAttribute(profilePortraitPendingAttr);
    safeCall(() => ticket.cancel());
  }
}

function detachMenuProfilePortraits(el) {
  el.remove();
  for (const host of el.querySelectorAll('[' + profilePortraitPendingAttr + ']')) retireMenuPortrait(host);
}`;

// Run after the UI-feedback and both design passes: wrap the physical detach
// without changing the existing destroy, fade, or weapon-thumbnail lease order.
export function adaptProfilePortraitDetach(rel, code, replaceOnce) {
  if (rel !== 'src/ui/menus.js') return code;
  const start = code.indexOf('  _swap(name, opts) {');
  const end = code.indexOf('\n  }', start);
  if (start < 0 || end < 0) throw new Error('profile portrait screen swap anchor');
  let swap = replaceOnce(code.slice(start, end), '      const oe = old.el;\n',
    '      const oe = old.el;\n      const detachScreen = this._detachMenuProfilePortraits ?? ((el) => el.remove());\n',
    'profile portrait detach owner');
  swap = replaceOnce(swap, 'stale.remove()', 'detachScreen(stale)', 'profile portraits on rapid stale-screen detach');
  const detach = swap.split('oe.remove()');
  if (detach.length !== 3) throw new Error('profile portrait expected immediate and timed detach');
  code = code.slice(0, start) + detach.join('detachScreen(oe)') + code.slice(end);
  return replaceOnce(code, '    this.wipe.cancel();\n    this.el.remove();',
    '    this.wipe.cancel();\n    if (this._detachMenuProfilePortraits) this._detachMenuProfilePortraits(this.el);\n    else this.el.remove();',
    'profile portraits on menus disposal');
}

// This is build-only: it runs last in production composition after all palette source transforms.
export function adaptStaticMenuArt(rel, code, replaceOnce) {
  if (rel === 'src/game/showcase.js') {
    code = replaceOnce(code,
      "req.locker === true ? this._lockerPortraitKey(req) : '', req.kind",
      "req.locker === true ? this._lockerPortraitKey(req) : req.referenceHead === true ? 'profile-reference-head' + (req.homePortraitEpoch ? ':restored-home-' + req.homePortraitEpoch : '') : '', req.kind",
      'profile reference head portrait cache key');
  }
  if (rel === 'src/ui/menus.js') {
    code = replaceOnce(code, 'export class Menus {',
      `${PROFILE_PORTRAIT_OWNERS}\n\nexport class Menus {`, 'profile portrait request ownership');
    code = replaceOnce(code,
      "    safeCall(() => sc.portrait({ style: look, color: a, weaponOpponentColor: G.teamColors?.[1], kind, size, weapon: this._loadout().weapon }, (cv) => {\n      if (!cv || !host.isConnected) return;\n      const img = h('span', { class: 'iw-portrait' });\n      img.appendChild(cv);\n      const old = host.querySelector('.iw-portrait');\n      if (old) old.remove();\n      host.appendChild(img);\n      host.classList.add('has-portrait');\n    }));",
      "    retireMenuPortrait(host);\n    const request = { ticket: null, settled: false };\n    menuPortraitRequests.set(host, request);\n    const screen = this.el.dataset.screen;\n    const referenceHead = screen === 'main' || screen === 'setup' || screen === 'loadout';\n    const useReferenceHead = referenceHead && hasLocalReferenceHeadInstaller(look.species);\n    if (screen === 'loadout' && !useReferenceHead) return;\n    const requestIsCurrent = () => host.isConnected && menuPortraitRequests.get(host) === request && G.game?.showcase === sc\n      && (!referenceHead || this._scr?.el?.contains(host));\n    const receivePortrait = (cv) => {\n      request.settled = true;\n      request.ticket = null;\n      if (menuPortraitRequests.get(host) === request) host.removeAttribute(profilePortraitPendingAttr);\n      if (!cv) return;\n      // A cache hit calls back synchronously while the new screen is still detached.\n      queueMicrotask(() => {\n        if (!requestIsCurrent()) return;\n        const img = h('span', { class: 'iw-portrait' });\n        img.appendChild(cv);\n        const old = host.querySelector('.iw-portrait');\n        if (old) old.remove();\n        host.appendChild(img);\n        host.classList.add('has-portrait');\n      });\n    };\n    if (useReferenceHead) receivePortrait.profilePortraitCurrent = requestIsCurrent;\n    const ticket = safeCall(() => sc.portrait({ style: look, color: a, weaponOpponentColor: G.teamColors?.[1], kind, size, weapon: this._loadout().weapon,\n      ...(useReferenceHead ? { referenceHead: true } : {}),\n    }, receivePortrait));\n    if (!request.settled && ticket?.cancel) {\n      if (menuPortraitRequests.get(host) !== request) safeCall(() => ticket.cancel());\n      else {\n        request.ticket = ticket;\n        this._detachMenuProfilePortraits ??= detachMenuProfilePortraits;\n        host.setAttribute(profilePortraitPendingAttr, '');\n      }\n    }",
      'profile portrait with mounted head and deferred cache hit');
  }
  if (rel === 'src/main.js') {
    // Avoid restarting a full 8-bot attract simulation, repainting the world,
    // or submitting composer/shadow passes behind a *fully opaque* menu image.
    // The input/menu/net clocks remain live; real matches and online rooms do
    // not take this path. Portraits are on-demand offscreen renders, not demos.
    const anchor = '    const tA = performance.now();';
    // A wipe between two art screens keeps the old art mounted until the swap,
    // so it gates too. The mounted title owns its snapshot until main mounts.
    // Outside the art screens the canvas is shown again before this frame draws.
    const replacement = `    const artScreen = this.menus?._scr?.name;
    if (G.mode === 'menu' && this.match?.attract &&
        INKWAVE_ART_MENU_SCREENS.has(artScreen) && INKWAVE_ART_MENU_SCREENS.has(this.menus?.current)) {
      // Nothing of the demo world stays on screen behind the art: hide the
      // canvas so the compositor stops blending a stale full-screen frame.
      const artCanvas = G.renderer?.domElement, hideCanvas = artScreen !== 'locker';
      if (artCanvas && this._artCanvasHidden !== hideCanvas) {
        artCanvas.style.visibility = hideCanvas ? 'hidden' : '';
        this._artCanvasHidden = hideCanvas;
      }
      G.time += dt;
      this.input.pollPad();
      this._padMenus();
      G.net?.update?.(dt);
      // Static screens do not sample the 3D world. Drop idle GPU attachments now,
      // including a full-screen pause screenshot retained by a just-quit battle.
      // The lazy composer recreates its targets before the next real 3D frame.
      this.R?.releasePausedFrame?.();
      this.R?.composer?.releaseInactiveTargets?.();
      if (artScreen !== 'locker') this.showcase?.retireHiddenStudio?.(dt);
      if (artScreen !== 'locker' && this.showcase?._rt) {
        this.showcase._rt.dispose(); this.showcase._rt = null;
      }
      // Character thumbnails are still generated only when requested. No
      // showcase/world render loop runs behind these decorative backgrounds.
      if (this.showcase?._pq?.length) this.showcase._portraitStep?.();
      // The locker keeps its live pedestal kid, drawn over the same art.
      if (artScreen === 'locker' && this.showcase && G.renderer) renderInkwaveLockerStage(this, G, dt);
      this.menus.update(dt);
      this.input.endFrame();
      return;
    }
    if (this._artCanvasHidden) { G.renderer.domElement.style.visibility = ''; this._artCanvasHidden = false; }
    const tA = performance.now();`;
    code = replaceOnce(code, anchor, replacement, 'static menu world-frame gate');
    // The old loadout handler eagerly instantiates a second 3D squidkid,
    // despite the display now being a static illustration.
    code = replaceOnce(code,
      "    if (s === 'loadout') this.showcase.showLoadout(this.profile.weapon || 'shooter', G.teamColors[0], this.profile.style, G.teamColors[1]);",
      "    if (s === 'loadout') this.showcase.hide();",
      'weapon screen no longer constructs an invisible showcase stage');
    code = replaceOnce(code,
      "if (self.menus?.current === 'loadout') self.showcase.showLoadout(weapon, G.teamColors[0], self.profile.style, G.teamColors[1]);",
      "if (self.menus?.current === 'loadout') self.showcase.hide();",
      'weapon equip on static loadout screen no longer constructs an invisible showcase stage');
    // Returning from a battle enters fully opaque art. Do not allocate eight
    // never-drawn bot rigs just to idle behind it; restore the full demo only
    // if the player actually opens the animated title screen.
    code = replaceOnce(code, '  _startAttract() {',
      '  _startAttract() {\n    this._staticMenuAttract = !!arguments[0]?.staticMenu;\n' +
      // Static art never renders another world frame to overwrite the previous
      // Three.js draw lists. Discard their references, not live scene resources.
      '    if (this._staticMenuAttract) G.renderer?.renderLists?.dispose?.();',
      'static return: attract signature');
    code = replaceOnce(code,
      '      noBots: mapNoBots(this.mapDef?.id) || isRangeMap(this.mapDef), mannequins: DEV_STAGE }));',
      '      noBots: this._staticMenuAttract || mapNoBots(this.mapDef?.id) || isRangeMap(this.mapDef), mannequins: !this._staticMenuAttract && DEV_STAGE }));',
      'static return: no unseen bot rigs');
    code = replaceOnce(code,
      "    this._startAttract();\n    this.menus?.show('main');",
      "    this._startAttract({ staticMenu: true });\n    this.menus?.show('main');",
      'offline quit static menu');
    code = replaceOnce(code,
      "      this._startAttract();\n      this.menus?.show(this.menus?.hasScreen?.('lobby') === false ? 'main' : 'lobby');",
      "      this._startAttract({ staticMenu: true });\n      this.menus?.show(this.menus?.hasScreen?.('lobby') === false ? 'main' : 'lobby');",
      'online match end static menu');
    code = replaceOnce(code, '  _onScreen(s) {',
      "  _onScreen(s) {\n    if (s === 'main' && this.match?.attract && !this._staticMenuAttract) this._startAttract({ staticMenu: true });\n    if (s === 'title' && this._staticMenuAttract) this._startAttract();",
      'title restores live attract simulation');

    code = `import { renderLockerStage as renderInkwaveLockerStage } from '../patches/local-quality/locker-stage.mjs';\nconst INKWAVE_ART_MENU_SCREENS = new Set(${JSON.stringify(STATIC_MENU_SCREENS)});\n` + code;
    return code;
  }
  if (rel === 'src/ui/menus.js') {
    // Allow custom modals (e.g. lobby weapon drawer) to release observers on close.
    code = replaceOnce(code,
      "    setTimeout(() => m.remove(), 240);\n    if (!silent) this._sfx('ui_back');",
      "    setTimeout(() => m.remove(), 240);\n    m._onClose?.();\n    if (!silent) this._sfx('ui_back');",
      'modal close invokes optional cleanup hook');
    // Online create/join remains a native DOM interaction, but no invisible
    // LobbySet is constructed behind the artwork. The locker keeps its
    // pedestal: locker-stage.mjs draws the art into the canvas beneath it.
    code = replaceOnce(code,
      '        if (sc && sc.showHub) safeCall(() => sc.showHub(this._style(), (G.teamColors && G.teamColors[0]) || this._accent()[0], this._loadout().weapon, G.teamColors?.[1]));',
      '        if (sc) safeCall(() => sc.hide?.());',
      'online hub keeps network flow, drops invisible LobbySet construction');
    // Cancel superseded background crossfades in _scr_mode so rapid focus moves do not pile up blurred <img> layers.
    code = replaceOnce(code,
      "    const bg = h('div', { class: 'iw-ss__bg' });\n    const setBg = (id) => {\n      const m = MODES.find((x) => x.id === id);\n      const im = h('img', { class: 'iw-ss__bgimg', alt: '', draggable: 'false' });\n      im.addEventListener('error', () => im.remove(), { once: true });\n      im.src = m.img.replace('.webp', '-sm.webp');\n      const olds = [...bg.children];\n      bg.appendChild(im);\n      requestAnimationFrame(() => requestAnimationFrame(() => im.classList.add('is-on')));\n      setTimeout(() => olds.forEach((o) => o.remove()), 900);\n    };",
      "    const bg = h('div', { class: 'iw-ss__bg' });\n    let bgToken = 0, bgTimer = null;\n    const setBg = (id) => {\n      const m = MODES.find((x) => x.id === id);\n      if (!m) return;\n      const token = ++bgToken;\n      if (bgTimer != null) { clearTimeout(bgTimer); bgTimer = null; }\n      const existing = [...bg.children];\n      let keep = null;\n      for (let i = existing.length - 1; i >= 0; i--) {\n        if (existing[i].classList?.contains('is-on')) { keep = existing[i]; break; }\n      }\n      for (const node of existing) if (node !== keep) node.remove();\n      const olds = keep ? [keep] : [];\n      const im = h('img', { class: 'iw-ss__bgimg', alt: '', draggable: 'false' });\n      im.addEventListener('error', () => im.remove(), { once: true });\n      im.src = m.img.replace('.webp', '-sm.webp');\n      bg.appendChild(im);\n      requestAnimationFrame(() => {\n        if (token !== bgToken) { im.remove(); return; }\n        requestAnimationFrame(() => {\n          if (token !== bgToken) { im.remove(); return; }\n          im.classList.add('is-on');\n        });\n      });\n      bgTimer = setTimeout(() => {\n        bgTimer = null;\n        if (token !== bgToken) return;\n        olds.forEach((o) => o.remove());\n      }, 900);\n    };",
      'mode screen cancels superseded background transitions');
    code = replaceOnce(code,
      "      onFocus: (f) => { if (f && f._mode && f._mode !== el.dataset.mode) { el.dataset.mode = f._mode; setBg(f._mode); } },\n      onNav: (dir) => this._graphNav(graph, dir),\n    };",
      "      onFocus: (f) => { if (f && f._mode && f._mode !== el.dataset.mode) { el.dataset.mode = f._mode; setBg(f._mode); } },\n      onNav: (dir) => this._graphNav(graph, dir),\n      destroy: () => { bgToken++; if (bgTimer != null) { clearTimeout(bgTimer); bgTimer = null; } },\n    };",
      'mode screen clears pending background timer on destroy');
    // Cancel superseded background crossfades and stage art reveal tweens in _scr_setup.
    code = replaceOnce(code,
      "    const bg = h('div', { class: 'iw-ss__bg' });\n    const setBg = () => {\n      const im = h('img', { class: 'iw-ss__bgimg', alt: '', draggable: 'false' });\n      im.addEventListener('error', () => im.remove(), { once: true });\n      im.src = stageArt(st.mapId, timeOf(st.mapId), true);\n      const olds = [...bg.children];\n      bg.appendChild(im);\n      requestAnimationFrame(() => requestAnimationFrame(() => im.classList.add('is-on')));\n      setTimeout(() => olds.forEach((o) => o.remove()), 900);\n    };",
      "    const bg = h('div', { class: 'iw-ss__bg' });\n    let bgToken = 0, bgTimer = null;\n    const setBg = () => {\n      const token = ++bgToken;\n      if (bgTimer != null) { clearTimeout(bgTimer); bgTimer = null; }\n      const existing = [...bg.children];\n      let keep = null;\n      for (let i = existing.length - 1; i >= 0; i--) {\n        if (existing[i].classList?.contains('is-on')) { keep = existing[i]; break; }\n      }\n      for (const node of existing) if (node !== keep) node.remove();\n      const olds = keep ? [keep] : [];\n      const im = h('img', { class: 'iw-ss__bgimg', alt: '', draggable: 'false' });\n      im.addEventListener('error', () => im.remove(), { once: true });\n      im.src = stageArt(st.mapId, timeOf(st.mapId), true);\n      bg.appendChild(im);\n      requestAnimationFrame(() => {\n        if (token !== bgToken) { im.remove(); return; }\n        requestAnimationFrame(() => {\n          if (token !== bgToken) { im.remove(); return; }\n          im.classList.add('is-on');\n        });\n      });\n      bgTimer = setTimeout(() => {\n        bgTimer = null;\n        if (token !== bgToken) return;\n        olds.forEach((o) => o.remove());\n      }, 900);\n    };",
      'setup screen cancels superseded background transitions');
    code = replaceOnce(code,
      "    let artSeed = 3;\n    const showArt = (kind, fromEl) => {\n      const L = makeLayer(st.mapId, timeOf(st.mapId));\n      const finish = () => {\n        L.style.clipPath = '';\n        for (let n = L.previousSibling; n;) { const p = n.previousSibling; n.remove(); n = p; }\n      };\n      if (!art.firstChild || reduced || kind === 'instant') {\n        L.classList.add(art.firstChild ? 'is-fade' : 'is-first');\n        art.appendChild(L);\n        if (art.childElementCount > 1) setTimeout(finish, 320); else finish();\n        return;\n      }\n      const W = art.clientWidth || 1, H = art.clientHeight || 1;\n      const time = timeOf(st.mapId);\n      const ink = h('div', { class: `iw-ss__ink is-${kind} is-${time}` });\n      const ink2 = kind === 'stage' ? h('div', { class: 'iw-ss__ink is-stage is-b' }) : null;\n      const seed = (artSeed += 1);\n      ink.style.clipPath = L.style.clipPath = 'inset(0 0 0 100%)';\n      if (ink2) ink2.style.clipPath = ink.style.clipPath;\n      art.append(...[ink2, ink, L].filter(Boolean));\n      restartAnim(frame, kind === 'stage' ? 'is-hit' : 'is-flip');\n      whenReady(L._img, () => {",
      "    let artSeed = 3, artToken = 0, artTimer = null;\n    const showArt = (kind, fromEl) => {\n      const token = ++artToken;\n      tweens.length = 0;\n      if (artTimer != null) { clearTimeout(artTimer); artTimer = null; }\n      const existing = [...art.children];\n      let keep = null;\n      for (let i = existing.length - 1; i >= 0; i--) {\n        const node = existing[i];\n        if (node.classList?.contains('iw-ss__layer') && !node.style?.clipPath) { keep = node; break; }\n      }\n      if (!keep) keep = existing.find((node) => node.classList?.contains('iw-ss__layer')) || null;\n      for (const node of existing) if (node !== keep) node.remove();\n      if (keep && keep.style) keep.style.clipPath = '';\n      const L = makeLayer(st.mapId, timeOf(st.mapId));\n      const finish = () => {\n        if (token !== artToken) return;\n        L.style.clipPath = '';\n        for (let n = L.previousSibling; n;) { const p = n.previousSibling; n.remove(); n = p; }\n      };\n      if (!art.firstChild || reduced || kind === 'instant') {\n        L.classList.add(art.firstChild ? 'is-fade' : 'is-first');\n        art.appendChild(L);\n        if (art.childElementCount > 1) artTimer = setTimeout(() => { artTimer = null; finish(); }, 320); else finish();\n        return;\n      }\n      const W = art.clientWidth || 1, H = art.clientHeight || 1;\n      const time = timeOf(st.mapId);\n      const ink = h('div', { class: `iw-ss__ink is-${kind} is-${time}` });\n      const ink2 = kind === 'stage' ? h('div', { class: 'iw-ss__ink is-stage is-b' }) : null;\n      const seed = (artSeed += 1);\n      ink.style.clipPath = L.style.clipPath = 'inset(0 0 0 100%)';\n      if (ink2) ink2.style.clipPath = ink.style.clipPath;\n      art.append(...[ink2, ink, L].filter(Boolean));\n      restartAnim(frame, kind === 'stage' ? 'is-hit' : 'is-flip');\n      whenReady(L._img, () => {\n        if (token !== artToken) return;",
      'setup screen cancels superseded stage art tweens and intermediate layers');
    code = replaceOnce(code,
      "      destroy: () => { tweens.length = 0; },",
      "      destroy: () => { artToken++; bgToken++; if (artTimer != null) { clearTimeout(artTimer); artTimer = null; } if (bgTimer != null) { clearTimeout(bgTimer); bgTimer = null; } tweens.length = 0; },",
      'setup screen cancels pending art and background work on destroy');
    // Large weapon catalogues scroll with touch, a pad or a mouse. Build all
    // real buttons synchronously (selection,
    // keyboard navigation and order unchanged), but hydrate offscreen art only
    // when it approaches the viewport.
    code = replaceOnce(code,
      "    const cards = order.map((id, i) => {\n      const w = Ws[id];",
      "    const lazyWeaponArt = n > 20 && typeof IntersectionObserver !== 'undefined';\n    const cards = order.map((id, i) => {\n      const w = Ws[id];\n      const deferArt = lazyWeaponArt && i >= 20;",
      'scrolling weapon art lazy eligibility independent of input device');
    // The lobby modal contains the same weapon-card SVG template. Limit these
    // exact-match anchors to the primary loadout grid, never the modal.
    const gridStart = code.indexOf('    const lazyWeaponArt = n > 20');
    const gridEnd = code.indexOf("    // ---- detail panel", gridStart);
    if (gridStart < 0 || gridEnd <= gridStart)
      throw new Error('INKWAVE quality patch conflict (static loadout grid scope)');
    let grid = code.slice(gridStart, gridEnd);
    grid = replaceOnce(grid,
      "        h('span', { class: 'iw-wcard__blob', html: splatSVG({ seed: 40 + i * 3, cls: 'iw-fa', r: 58, arms: 8, drops: 0 }) }),",
      "        h('span', { class: 'iw-wcard__blob', html: deferArt ? '' : id === equipped ? splatSVG({ seed: 40 + i * 3, cls: 'iw-fa', r: 58, arms: 8, drops: 0 }) : '' }),",
      'generate primary grid equip decorations only when displayed');
    const icon = deferPrimaryWeaponIcon(grid, replaceOnce);
    grid = icon.grid;
    code = code.slice(0, gridStart) + grid + code.slice(gridEnd);
    code = replaceOnce(code,
      "      c._wid = id;\n      return c;",
      "      c._wid = id; c._weaponArtIndex = i; c._artDeferred = deferArt;\n      if (deferArt) c.dataset.artDeferred = '1';\n      return c;",
      'deferred card ownership');
    code = replaceOnce(code,
      "    // ---- detail panel\n    const kind =",
      "    const materializeArt = (card) => {\n      if (!card) return;\n      const id = card._wid, i = card._weaponArtIndex, w = Ws[id];\n      const blob = card.querySelector('.iw-wcard__blob');\n      if (card.classList.contains('is-equipped') && !blob.firstChild) blob.innerHTML = splatSVG({ seed: 40 + i * 3, cls: 'iw-fa', r: 58, arms: 8, drops: 0 });\n      if (!card._artDeferred) return;\n      const iconEl = card.querySelector('.iw-wcard__icon'), glyph = " + icon.hydration + ";\n      if (iconEl.querySelector?.('.iw-wthumb')) iconEl.insertAdjacentHTML('afterbegin', glyph);\n      else iconEl.innerHTML = glyph;\n      card._artDeferred = false; delete card.dataset.artDeferred;\n    };\n    let weaponArtObserver = null;\n\n    // ---- detail panel\n    const kind =",
      'hydrate approaching weapon card');
    code = replaceOnce(code,
      "        cards.forEach((x) => x.classList.toggle('is-equipped', x === c));\n        restartAnim(c, 'is-pick');",
      "        cards.forEach((x) => x.classList.toggle('is-equipped', x === c));\n        materializeArt(c);\n        restartAnim(c, 'is-pick');",
      'equip decoration exists before its unchanged entrance animation');
    code = replaceOnce(code,
      "      onFocus: (f) => {\n        if (f._wid && f._wid !== shown) render(f._wid);",
      "      onFocus: (f) => {\n        if (f._wid) materializeArt(f);\n        if (f._wid && f._wid !== shown) render(f._wid);",
      'focused weapon hydrates before selection');
    code = replaceOnce(code,
      "      afterMount: () => {\n        // stat bars grow",
      "      afterMount: () => {\n        if (lazyWeaponArt) {\n          weaponArtObserver = new IntersectionObserver((entries) => {\n            for (const entry of entries) {\n              if (!entry.isIntersecting) continue;\n              materializeArt(entry.target);\n              weaponArtObserver?.unobserve(entry.target);\n            }\n          }, { root: el, rootMargin: '320px 0px' });\n          for (const card of cards) if (card._artDeferred) weaponArtObserver.observe(card);\n        }\n        // stat bars grow",
      'hydrate visible and near-visible weapon cards');
    code = replaceOnce(code,
      "          for (const s of statEls) s.bar.style.setProperty('--v', (s.target / 100).toFixed(3));\n        }));\n      },\n      tick: (dt) => {",
      "          for (const s of statEls) s.bar.style.setProperty('--v', (s.target / 100).toFixed(3));\n        }));\n      },\n      destroy: () => weaponArtObserver?.disconnect(),\n      tick: (dt) => {",
      'disconnect old catalogue observer');

    // Apply the same deferred SVG hydration to the online lobby's openLoadout drawer,
    // scoped to the drawer's scrolling grid and disconnected on modal close or screen destroy.
    const lobbyStart = code.indexOf('    const openLoadout = () => {');
    const lobbyEnd = code.indexOf("    this._bind(wChip, { id: 'weapon', accept: () => openLoadout() });", lobbyStart);
    if (lobbyStart < 0 || lobbyEnd <= lobbyStart)
      throw new Error('INKWAVE quality patch conflict (lobby openLoadout scope)');
    let lobbyBlock = code.slice(lobbyStart, lobbyEnd);
    lobbyBlock = replaceOnce(lobbyBlock,
      "    const openLoadout = () => {\n      if (S.launching || this._modal) return;",
      "    let lobbyLoadoutObserver = null;\n    const disconnectLobbyLoadoutObserver = () => { lobbyLoadoutObserver?.disconnect(); lobbyLoadoutObserver = null; };\n    const openLoadout = () => {\n      if (S.launching || this._modal) return;\n      disconnectLobbyLoadoutObserver();",
      'lobby loadout observer lifecycle');
    lobbyBlock = replaceOnce(lobbyBlock,
      "      const cards = order.map((id, i) => {\n        const w = Ws[id];",
      "      const lazyLobbyArt = order.length > 20 && typeof IntersectionObserver !== 'undefined';\n      const cards = order.map((id, i) => {\n        const w = Ws[id];\n        const deferArt = lazyLobbyArt && i >= 20 && id !== equipped;",
      'lobby drawer lazy weapon art eligibility');
    lobbyBlock = replaceOnce(lobbyBlock,
      "          h('span', { class: 'iw-wcard__blob', html: splatSVG({ seed: 40 + i * 3, cls: 'iw-fa', r: 58, arms: 8, drops: 0 }) }),",
      "          h('span', { class: 'iw-wcard__blob', html: deferArt ? '' : id === equipped ? splatSVG({ seed: 40 + i * 3, cls: 'iw-fa', r: 58, arms: 8, drops: 0 }) : '' }),",
      'lobby drawer defers equip decoration until needed');
    const lobbyIcon = deferLobbyWeaponIcon(lobbyBlock, replaceOnce);
    lobbyBlock = lobbyIcon.block;
    lobbyBlock = replaceOnce(lobbyBlock,
      "        c.dataset.cur = 'own'; c._wid = id;",
      "        c.dataset.cur = 'own'; c._wid = id; c._weaponArtIndex = i; c._artDeferred = deferArt;\n        if (deferArt) c.dataset.artDeferred = '1';",
      'lobby drawer deferred card metadata');
    lobbyBlock = replaceOnce(lobbyBlock,
      "            cards.forEach((x) => x.classList.toggle('is-equipped', x === c));",
      "            cards.forEach((x) => x.classList.toggle('is-equipped', x === c));\n            materializeLobbyArt(c);",
      'lobby drawer hydrates equipped card before pick animation');
    lobbyBlock = replaceOnce(lobbyBlock,
      "      const detail = h('div', { class: 'iw-ldr__detail' }",
      "      const materializeLobbyArt = (card) => {\n        if (!card) return;\n        const id = card._wid, i = card._weaponArtIndex, w = Ws[id];\n        const blob = card.querySelector?.('.iw-wcard__blob');\n        if (blob && card.classList.contains('is-equipped') && !blob.firstChild) blob.innerHTML = splatSVG({ seed: 40 + i * 3, cls: 'iw-fa', r: 58, arms: 8, drops: 0 });\n        if (!card._artDeferred) return;\n        const iconEl = card.querySelector?.('.iw-wcard__icon');\n        if (iconEl) iconEl.innerHTML = " + lobbyIcon.hydration + ";\n        card._artDeferred = false; delete card.dataset.artDeferred;\n      };\n      const detail = h('div', { class: 'iw-ldr__detail' }",
      'lobby drawer card hydration helper');
    lobbyBlock = replaceOnce(lobbyBlock,
      "            h('button', { class: 'iw-touch-close', type: 'button', 'aria-label': 'Close', onclick: () => this._closeModal() }, h('i', { html: GLYPHS.close }))),\n          h('div', { class: 'iw-ldr__grid', style: { '--cols': order.length > 8 ? 5 : 4 } }, cards),",
      "            h('button', { class: 'iw-touch-close', type: 'button', 'aria-label': 'Close', onclick: () => { disconnectLobbyLoadoutObserver(); this._closeModal(); } }, h('i', { html: GLYPHS.close }))),\n          gridEl,",
      'lobby drawer close button and grid container reference');
    lobbyBlock = replaceOnce(lobbyBlock,
      "      const drawer = h('div', { class: 'iw-ldr' },",
      "      const gridEl = h('div', { class: 'iw-ldr__grid', style: { '--cols': order.length > 8 ? 5 : 4 } }, cards);\n      const drawer = h('div', { class: 'iw-ldr' },",
      'lobby drawer scrolling grid container');
    lobbyBlock = replaceOnce(lobbyBlock,
      "      drawer.addEventListener('pointerdown', (e) => { if (e.target === drawer) this._closeModal(); });\n      drawer._show = show;\n      el.appendChild(drawer);\n      this._modalPrev = wChip;\n      this._modal = drawer;\n      show(equipped);\n      this._setFocus(cards[order.indexOf(equipped)] || cards[0], { snap: true });",
      "      drawer.addEventListener('pointerdown', (e) => { if (e.target === drawer) { disconnectLobbyLoadoutObserver(); this._closeModal(); } });\n      drawer._show = show;\n      drawer._materialize = materializeLobbyArt;\n      drawer._onClose = disconnectLobbyLoadoutObserver;\n      el.appendChild(drawer);\n      if (lazyLobbyArt) {\n        const obs = lobbyLoadoutObserver = new IntersectionObserver((entries) => {\n          for (const entry of entries) {\n            if (!entry.isIntersecting) continue;\n            materializeLobbyArt(entry.target);\n            obs.unobserve(entry.target);\n          }\n        }, { root: gridEl, rootMargin: '240px 0px' });\n        for (const card of cards) if (card._artDeferred) obs.observe(card);\n      }\n      this._modalPrev = wChip;\n      this._modal = drawer;\n      show(equipped);\n      const initialCard = cards[order.indexOf(equipped)] || cards[0];\n      materializeLobbyArt(initialCard);\n      this._setFocus(initialCard, { snap: true });",
      'lobby drawer attaches IntersectionObserver and close cleanup');
    code = code.slice(0, lobbyStart) + lobbyBlock + code.slice(lobbyEnd);
    code = replaceOnce(code,
      "        if (this._modal && this._modal.classList.contains('iw-ldr') && f._wid) this._modal._show(f._wid);",
      "        if (this._modal && this._modal.classList.contains('iw-ldr') && f._wid) { this._modal._materialize?.(f); this._modal._show(f._wid); }",
      'lobby drawer hydrates focused card');
    code = replaceOnce(code,
      "        this.cursorEl.classList.remove('is-nodrip');",
      "        disconnectLobbyLoadoutObserver();\n        this.cursorEl.classList.remove('is-nodrip');",
      'lobby destroy disconnects loadout observer');
    return code;
  }
  if (rel !== 'styles/ui.css') return code;
  if (code.includes('INKWAVE generated static menu backdrops')) {
    throw new Error('INKWAVE static menu stylesheet applied twice');
  }
  // Only three WebP files, requested by the browser when the corresponding
  // screen is visible. No extra JS image preloading or full-screen GPU blur.
  return code + `
/* INKWAVE generated static menu backdrops: no live attract/composer rendering. */
.iw-ui.is-active:is([data-screen="main"], [data-screen="mode"],
  [data-screen="setup"], [data-screen="settings"], [data-screen="howto"],
  [data-screen="credits"], [data-screen="online"]) {
  background-color: #192134;
  background-image: linear-gradient(90deg, rgba(12,11,27,.73), rgba(12,11,27,.36) 53%, rgba(12,11,27,.22)),
    url('../patches/local-quality/assets/menu/lobby.webp');
  background-size: cover;
  background-position: center;
}
.iw-ui.is-active[data-screen="loadout"] {
  background-color: #101420;
  background-image: linear-gradient(90deg, rgba(14,12,27,.64), rgba(14,12,27,.32) 65%, rgba(14,12,27,.18)),
    url('../patches/local-quality/assets/menu/weapon.webp');
  background-size: cover;
  background-position: center;
}
/* Keep off-viewport touch cards out of the GPU compositor and leave their
   entrance/NEW animations dormant until their real SVG art is hydrated. */
:is(html.iw-touch .iw-ui, .iw-ui.is-touch) .iw-loadout .iw-wcard[data-art-deferred="1"],
:is(html.iw-touch .iw-ui, .iw-ui.is-touch) .iw-loadout .iw-wcard[data-art-deferred="1"] .iw-wcard__new {
  animation: none;
}
@supports (content-visibility: auto) {
  :is(html.iw-touch .iw-ui, .iw-ui.is-touch) .iw-loadout .iw-wcard {
    content-visibility: auto;
    contain-intrinsic-size: auto 116px;
  }
}
/* The fallback glyph is visible only until a portrait is attached. */
.iw-profile__avatar.has-portrait .iw-profile__squid { opacity: 0; }
/* The art under these panels is still, so a backdrop blur only re-filters it
   (and the locker's live canvas) each frame: on phones that GPU work alone made
   SETTINGS lose its WebGL context. The panels are already ~90% opaque. */
.iw-ui.is-active:is(${STATIC_MENU_SCREENS.map((s) => `[data-screen="${s}"]`).join(', ')}) * {
  -webkit-backdrop-filter: none;
  backdrop-filter: none;
}
/* Locker art is drawn in the canvas (locker-stage.mjs) under the live kid. */
.iw-ui.is-active[data-screen="locker"] {
  background-color: transparent;
  background-image: linear-gradient(90deg, rgba(13,12,28,.80), rgba(13,12,28,.46) 54%, rgba(13,12,28,.10));
}
`;
}
