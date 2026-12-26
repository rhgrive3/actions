import { adaptIosPausedMenuGpuGuard } from './ios-paused-menu-gpu-guard.mjs';
// Build-only settings fixes. Preserve the captured input and the native controls.
export function adaptSettingsUi(rel, code, once) {
  if (rel === 'src/config.js') {
    if (code.includes('debugMode: false,')) throw new Error('debug profiler default already installed');
    return once(code, '  showFps: false,', '  showFps: false,\n  debugMode: false,', 'debug profiler setting default OFF');
  }
  if (rel === 'styles/ui.css') {
    if (code.includes('/* Settings tabs keep each label together. */')) throw new Error('settings UI: repeated CSS transform');
    return adaptIosPausedMenuGpuGuard(rel, code + '\n/* Settings tabs keep each label together. */\n.iw-settings .iw-tab { flex: 1 0 auto; }\n.iw-settings .iw-tab > span { white-space: nowrap; }\n', once);
  }
  if (rel !== 'src/ui/menus.js') return code;
  const patch = (before, after, label) => { code = once(code, before, after, 'settings UI: ' + label); };
  if (code.includes("key: 'debugMode'")) throw new Error('debug profiler setting already installed');
  patch(
    "    { key: 'showFps', label: 'Show FPS counter', type: 'toggle', help: 'Displays frames per second in the corner during matches.' },",
    "    { key: 'showFps', label: 'Show FPS counter', type: 'toggle', help: 'Displays frames per second in the corner during matches.' },\n" +
    "    { key: 'debugMode', label: LANG === 'ja' ? 'デバッグ計測' : 'Debug profiler', type: 'toggle', help: LANG === 'ja' ? 'FPS・CPU・GPU・塗り・射撃処理を測定。待機と連射を比較してコピーできます。OFFでは計測処理を外します。' : 'Profile FPS, CPU/GPU, paint, and shooting. Compare idle and firing. All hooks detach when OFF.' },",
    'opt-in profiler toggle in Video settings'
  );

  patch(`    const set = (nv, src) => {
      nv = clamp(Math.round((nv - min) / step) * step + min, min, max);
      nv = +nv.toFixed(4);
      if (nv === v) { if (src === 'key') { this._sfx('ui_error', 0.2); restartAnim(el, 'is-edge'); } return; }
      v = nv; render();
      this._setSetting(key, v);
      this._sfx('ui_slider', 0.05);
      bump();
      if (src === 'key') restartAnim(knob, 'is-bump');
    };`, `    let committedVal = v, pendingVal = null, commitTimer = null, lastCommit = -Infinity;
    const nowMs = () => (typeof performance !== 'undefined' && performance?.now ? performance.now() : Date.now());
    const clearCommitTimer = () => {
      if (commitTimer !== null) {
        if (typeof clearTimeout === 'function') clearTimeout(commitTimer);
        commitTimer = null;
      }
    };
    const commitSetting = (nv) => {
      clearCommitTimer();
      pendingVal = null;
      committedVal = nv;
      lastCommit = nowMs();
      this._setSetting(key, nv);
    };
    const flushPending = () => {
      clearCommitTimer();
      if (pendingVal !== null && pendingVal !== committedVal) commitSetting(pendingVal);
      else pendingVal = null;
    };
    const set = (nv, src) => {
      nv = clamp(Math.round((nv - min) / step) * step + min, min, max);
      nv = +nv.toFixed(4);
      if (nv === v) { if (src === 'key') { this._sfx('ui_error', 0.2); restartAnim(el, 'is-edge'); } return; }
      v = nv; render();
      if (src === 'drag') {
        const now = nowMs();
        if (now - lastCommit >= 120) {
          commitSetting(v);
        } else {
          pendingVal = v;
          if (commitTimer === null && typeof setTimeout === 'function') {
            commitTimer = setTimeout(() => {
              commitTimer = null;
              if (pendingVal !== null && pendingVal !== committedVal) commitSetting(pendingVal);
              else pendingVal = null;
            }, Math.max(0, 120 - (now - lastCommit)));
          }
        }
      } else {
        commitSetting(v);
      }
      this._sfx('ui_slider', 0.05);
      bump();
      if (src === 'key') restartAnim(knob, 'is-bump');
    };`, 'leading+120ms trailing throttle for slider drag commits');

  patch(`    track.addEventListener('pointerdown', (e) => {
      e.preventDefault(); e.stopPropagation();
      try { track.setPointerCapture(e.pointerId); } catch (err) { /* synthetic events */ }
      const r = track.getBoundingClientRect();
      const move = (ev) => set(min + clamp((ev.clientX - r.left) / r.width) * (max - min), 'mouse');
      const up = () => { el.classList.remove('is-drag'); track.removeEventListener('pointermove', move); track.removeEventListener('pointerup', up); track.removeEventListener('pointercancel', up); };
      el.classList.add('is-drag'); move(e);
      track.addEventListener('pointermove', move); track.addEventListener('pointerup', up); track.addEventListener('pointercancel', up);
    });`, `    let drag = null;
    const endDrag = () => {
      if (!drag) { flushPending(); return; }
      const { id, move, end } = drag; drag = null;
      el.classList.remove('is-drag');
      track.removeEventListener('pointermove', move);
      for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) track.removeEventListener(type, end);
      window.removeEventListener('blur', endDrag);
      try { if (track.hasPointerCapture(id)) track.releasePointerCapture(id); } catch (err) { /* already released */ }
      flushPending();
    };
    track.addEventListener('pointerdown', (e) => {
      if (drag || e.button !== 0) return;
      const r = track.getBoundingClientRect();
      if (!(r.width > 0)) return;
      e.preventDefault(); e.stopPropagation();
      const focusRow = track.closest?.('[data-nav]');
      if (focusRow) this._setFocus(focusRow);
      const id = e.pointerId;
      const move = (ev) => {
        if (ev.pointerId === id) set(min + clamp((ev.clientX - r.left) / r.width) * (max - min), 'drag');
      };
      const end = (ev) => { if (ev.pointerId === id) endDrag(); };
      drag = { id, move, end };
      track.addEventListener('pointermove', move);
      for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) track.addEventListener(type, end);
      window.addEventListener('blur', endDrag);
      try { track.setPointerCapture(id); } catch (err) { /* synthetic events */ }
      el.classList.add('is-drag'); set(min + clamp((e.clientX - r.left) / r.width) * (max - min), 'mouse');
    });`, 'single pointer owner and complete drag cleanup');
  patch(`      refresh: (nv) => { v = +nv; render(); },`, `      refresh: (nv) => {
        // Authoritative settings (e.g. a new aim profile) supersede this
        // gesture. Drop its pending value before releasing its capture.
        pendingVal = null;
        endDrag();
        if (v !== +nv) { v = +nv; render(); }
        committedVal = v;
      },
      destroy: endDrag,`, 'release active slider on row retirement');

  // Scope all screen-only replacements so similarly named locker/lobby helpers stay intact.
  const start = code.indexOf('  _scr_settings() {');
  const end = code.indexOf('\n  // ================================================================ SCREEN: howto', start);
  if (start < 0 || end < start) throw new Error('settings UI: missing screen boundary');
  let screen = code.slice(start, end);
  const edit = (before, after, label) => { screen = once(screen, before, after, 'settings UI: ' + label); };
  edit('    let resetArmed = 0;', `    let resetUntil = 0, resetEpoch = -1;
    const resetIsArmed = (owner) => owner.active && resetEpoch === owner.epoch && performance.now() < resetUntil;
    const disarmReset = () => {
      resetUntil = 0; reset.classList.remove('is-armed');
      reset.querySelector('.iw-btn__label').textContent = tr('RESET TO DEFAULTS');
    };`, 'wall-clock confirmation and platform owner');
  edit(`      if (!resetArmed) {
        resetArmed = 2.6; reset.classList.add('is-armed');`, `      if (destroyed) return;
      const owner = settingsResetLifecycle();
      if (!owner.active) return;
      if (!resetIsArmed(owner)) {
        resetEpoch = owner.epoch;
        resetUntil = performance.now() + 2600; reset.classList.add('is-armed');`,
    'only a fresh foreground confirmation can reset settings');
  edit(`      resetArmed = 0; reset.classList.remove('is-armed');
      reset.querySelector('.iw-btn__label').textContent = tr('RESET TO DEFAULTS');`,
    '      disarmReset();', 'consume the pending confirmation once');
  edit(`        if (resetArmed > 0) {
          resetArmed -= dt;
          if (resetArmed <= 0) { resetArmed = 0; reset.classList.remove('is-armed'); reset.querySelector('.iw-btn__label').textContent = tr('RESET TO DEFAULTS'); }
        }`, '        if (resetUntil && !resetIsArmed(settingsResetLifecycle())) disarmReset();', 'expire the label after a stall or platform suspend');
  edit('    const controls = new Map();', `    const controls = new Map();
    let destroyed = false, savedTimer = null, lastSavedPulse = -Infinity, layoutDirty = true, layoutObserver = null;
    const invalidateLayout = () => { layoutDirty = true; };
    const previewTimers = new Set();
    const destroyControls = () => { for (const c of controls.values()) c.destroy?.(); controls.clear(); };
    const syncPreview = (s) => {
      if (!P.cur || !rowDef(P.key)) return;
      safeCall(() => P.cur.set(s[P.key], s));
      pvVal.textContent = fmtVal(rowDef(P.key), s[P.key]);
      pvVal.classList.toggle('is-empty', !pvVal.textContent);
    };`, 'screen owns controls and callbacks');
  edit(`setTimeout(() => old.remove(), 260);`, `const timer = setTimeout(() => { previewTimers.delete(timer); old.remove(); }, 260); previewTimers.add(timer);`, 'track outgoing preview timers');
  edit(`      rowsEl.innerHTML = '';
      rowsEl.scrollTop = 0;
      controls.clear();`, `      destroyControls();
      rowsEl.innerHTML = '';
      rowsEl.scrollTop = 0;`, 'retire controls before row rebuild');
  edit("reset.querySelector('.iw-btn__label').textContent = tr('PRESS AGAIN TO CONFIRM');",
    "reset.querySelector('.iw-btn__label').textContent = LANG === 'ja' ? '再押下でリセット（言語以外）' : 'RESET EXCEPT LANGUAGE';",
    'reset confirmation explains that display language is kept');
  edit('      safeCall(() => this.api.setSettings && this.api.setSettings({ ...DEFAULT_SETTINGS',
    `      // Only a direct Language choice reloads the UI; a reset from pause
      // must not change the saved language behind the still-running screen.
      const { lang: _displayLanguage, ...defaults } = DEFAULT_SETTINGS;
      safeCall(() => this.api.setSettings && this.api.setSettings({ ...defaults`, 'bulk reset leaves the display language unchanged');
  edit(`      for (const [k, c] of controls) c.refresh(s[k]);`, `      for (const [k, c] of controls) c.refresh(s[k]);
      syncPreview(s);`, 'reset preview uses applied defaults');
  edit(`    const savedPulse = () => { saved.lastChild.textContent = tr('Saved!'); restartAnim(saved, 'is-on'); clearTimeout(this._savedT); this._savedT = setTimeout(() => { if (saved.isConnected) saved.lastChild.textContent = tr('Changes save automatically'); }, 1400); };`, `    const savedPulse = () => {
      if (destroyed) return;
      saved.lastChild.textContent = tr('Saved!');
      const now = typeof performance !== 'undefined' && performance?.now ? performance.now() : Date.now();
      if (now - lastSavedPulse >= 150) {
        lastSavedPulse = now;
        restartAnim(saved, 'is-on');
      }
      clearTimeout(savedTimer);
      savedTimer = setTimeout(() => { savedTimer = null; if (!destroyed && saved.isConnected) saved.lastChild.textContent = tr('Changes save automatically'); }, 1400);
    };`, 'saved feedback has a screen lifetime');
  edit(`      refreshControl: (key) => { const c = controls.get(key); if (c) safeCall(() => c.refresh(this._settings()[key])); if (P.key === key && P.cur) { safeCall(() => P.cur.set(this._settings()[key], this._settings())); pvVal.textContent = fmtVal(rowDef(key), this._settings()[key]); } },`, `      refreshControl: (key) => {
        const c = controls.get(key);
        if (!c && P.key !== key) return;
        const s = this._settings();
        if (c) safeCall(() => c.refresh(s[key]));
        if (P.key === key) syncPreview(s);
      },
      onInputMode: (mode) => {
        const hideMouseRows = mode === 'touch';
        if (hideMouseRows === hiddenMouseRows) return;
        hiddenMouseRows = hideMouseRows;
        if (!SETTINGS_TABS[tabIdx].rows.some(r => r.kbm)) return;
        const old = this._focus, id = old?.dataset.id, scroll = rowsEl.scrollTop;
        const inRows = rowsEl.contains(old);
        buildRows(1);
        if (inRows) this._setFocus([...rowsEl.children].find(r => r.dataset.id === id) || rowsEl.querySelector('[data-nav]'));
        rowsEl.scrollTop = scroll;
        this._refit?.();
      },
      destroy: () => {
        destroyed = true; destroyControls();
        clearTimeout(savedTimer);
        pvVal._iwBumpAnim?.cancel?.(); pvVal._iwBumpAnim = null;
        for (const timer of previewTimers) clearTimeout(timer);
        previewTimers.clear(); P.cur = null;
      },`, 'single snapshot refresh and input mode reconciliation');
  edit(`        rowsEl.appendChild(row);
      });
    };`, `        rowsEl.appendChild(row);
      });
      invalidateLayout();
      if (layoutObserver) {
        layoutObserver.disconnect();
        for (const target of [tabsEl, ...tabBtns, rowsEl, ...rowsEl.children]) layoutObserver.observe(target);
      }
    };`, 'observe only current row geometry');
  edit(`    tabsEl.style.setProperty('--n', SETTINGS_TABS.length);`, `    if (typeof ResizeObserver !== 'undefined') layoutObserver = new ResizeObserver(invalidateLayout);
    rowsEl.addEventListener('scroll', invalidateLayout, { passive: true });
    window.addEventListener('resize', invalidateLayout);
    tabsEl.style.setProperty('--n', SETTINGS_TABS.length);`, 'invalidate layout on scroll and resize');
  edit(`        destroyed = true; destroyControls();`, `        destroyed = true; destroyControls();
        layoutObserver?.disconnect();
        rowsEl.removeEventListener('scroll', invalidateLayout);
        window.removeEventListener('resize', invalidateLayout);`, 'release screen layout observation');
  edit(`        const more = rowsEl.scrollHeight - rowsEl.clientHeight > 1;
        const up = more && rowsEl.scrollTop > 1, down = more && rowsEl.scrollTop < rowsEl.scrollHeight - rowsEl.clientHeight - 1;
        if (up !== rowsEl._up) { rowsEl._up = up; rowsEl.classList.toggle('is-more-up', up); }
        if (down !== rowsEl._down) { rowsEl._down = down; rowsEl.classList.toggle('is-more-down', down); }`, `        if (layoutDirty || !layoutObserver) {
          layoutDirty = false; movePill(false);
          const overflow = rowsEl.scrollHeight - rowsEl.clientHeight, top = rowsEl.scrollTop;
          const up = overflow > 1 && top > 1, down = overflow > 1 && top < overflow - 1;
          if (up !== rowsEl._up) { rowsEl._up = up; rowsEl.classList.toggle('is-more-up', up); }
          if (down !== rowsEl._down) { rowsEl._down = down; rowsEl.classList.toggle('is-more-down', down); }
        }`, 'read stable scroll geometry only after invalidation');
  edit(`    let tabIdx = this._settingsTab || 0;`, `    let tabIdx = this._settingsTab || 0;
    let hiddenMouseRows = this._input === 'touch';`, 'track visible row policy');
  edit(`        const real = this._settings()[key];`, `        const s = this._settings();
        const real = s[key];`, 'one applied snapshot per setting event');
  edit(`c.refresh(this._settings()[k])`, `c.refresh(s[k])`, 'profile refresh reuses snapshot');
  edit(`          const s = this._settings();
          safeCall(() => P.cur.set(value, s));`, `          safeCall(() => P.cur.set(value, s));`, 'preview reuses snapshot');
  edit(
    `if (pvVal.animate && !prefersReducedMotion()) pvVal.animate([{ scale: 1.2 }, { scale: 1 }], { duration: 260, easing: 'cubic-bezier(.34,1.56,.64,1)' });`,
    `if (pvVal.animate && !prefersReducedMotion()) { pvVal._iwBumpAnim?.cancel?.(); pvVal._iwBumpAnim = pvVal.animate([{ scale: 1.2 }, { scale: 1 }], { duration: 260, easing: 'cubic-bezier(.34,1.56,.64,1)' }); }`,
    'cancel previous preview value bump animation'
  );
  edit(`P.cur.set(this._settings()[P.key], this._settings())`, `P.cur.set(s[P.key], s)`, 'audio preview reuses snapshot');
  const ownerImport = "import { getPlatformLifecycle as settingsResetLifecycle } from '../../patches/local-quality/platform-lifecycle.mjs';\n";
  return adaptIosPausedMenuGpuGuard(rel, ownerImport + code.slice(0, start) + screen + code.slice(end), once);
}
