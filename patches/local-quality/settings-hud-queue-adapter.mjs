// Build-only changes to display work. Keep gameplay/input owners unchanged.
export function adaptSettingsHudQueue(rel, code, once) {
  if (rel === 'src/main.js') {
    code = "import { persistSettingsChange } from '../patches/local-quality/aim-profile.mjs';\n" + code;
    code = once(code,
      'function saveJSON(key, v) { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* private mode */ } }',
      'function saveJSON(key, v) { try { localStorage.setItem(key, JSON.stringify(v)); return true; } catch { return false; } }',
      'return the result of the existing settings write');
    code = once(code,
      "      setProfileName: (n) => { self.profile.name = String(n || 'Player').slice(0, 16); saveJSON('inkwave.profile', self.profile); },",
      `      setProfileName: (n) => {
        const name = String(n || 'Player').slice(0, 16);
        let raw;
        try { raw = localStorage.getItem('inkwave.profile'); }
        catch { return false; } // A denied read cannot authorize overwriting another tab's profile.
        let stored;
        try { stored = JSON.parse(raw); } catch { /* Recover an invalid record from the live profile on write. */ }
        if (!stored || typeof stored !== 'object' || Array.isArray(stored)) stored = null;
        if (stored?.name !== name && !saveJSON('inkwave.profile', { ...self.profile, ...stored, name })) return false;
        self.profile.name = name;
        return true;
      },`,
      'acknowledge only a durable profile name, preserving recent unrelated fields');
    code = once(code, '      setSettings: (partial) => self._setSettings(partial),',
      '      setSettings: (partial) => self._setSettings(partial),\n      settingsSaveSucceeded: () => self._settingsSaveSucceeded,',
      'read the latest settings save receipt without storage I/O');
    code = once(code, "    applyAimSettingsChange(this.settings, partial);\n    saveJSON('inkwave.settings', this.settings);",
      `    const priorLang = this.settings.lang;
    applyAimSettingsChange(this.settings, partial);
    this._settingsSaveSucceeded = persistSettingsChange(() => localStorage, this.settings, partial);
    // Only language needs a reload to apply. Keep the prior selection when
    // the requested language cannot be read back on the next page.
    if (!this._settingsSaveSucceeded && 'lang' in partial) this.settings.lang = priorLang;`,
      'save only the active edit, retaining unsaved ordinary settings locally');
    code = once(code, "applyAimSettingsChange(this.settings, { gyro: !!on });\n        saveJSON('inkwave.settings', this.settings);",
      "applyAimSettingsChange(this.settings, { gyro: !!on });\n        persistSettingsChange(() => localStorage, this.settings, { gyro: !!on });",
      'save only gyro from the touch shortcut');
    code = once(code, "applyAimSettingsChange(this.settings, { gyro: false }); saveJSON('inkwave.settings', this.settings);",
      "applyAimSettingsChange(this.settings, { gyro: false }); persistSettingsChange(() => localStorage, this.settings, { gyro: false });",
      'save only gyro from deferred permission denial');
  }
  if (rel === 'src/ui/menus.js') {
    code = once(code,
      "    const commit = () => {\n      nameRow.classList.remove('is-editing');",
      "    let unsavedName = false;\n    const commit = () => {\n      nameRow.classList.remove('is-editing');",
      'failed profile name drafts retain their last committed baseline');
    code = once(code,
      "      if (input.dataset.cancel) { delete input.dataset.cancel; input.value = input.dataset.orig; this._sfx('ui_back'); return; }",
      "      if (input.dataset.cancel) { delete input.dataset.cancel; unsavedName = false; input.value = input.dataset.orig; this._sfx('ui_back'); return; }",
      'escape discards the failed name draft');
    code = once(code,
      "      if (!v) { input.value = input.dataset.orig; this._sfx('ui_error'); restartAnim(nameRow, 'is-shake'); return; }",
      "      if (!v) { unsavedName = false; input.value = input.dataset.orig; this._sfx('ui_error'); restartAnim(nameRow, 'is-shake'); return; }",
      'blank names still reset to the committed value');
    code = once(code,
      "      if (v !== input.dataset.orig) {\n        input.dataset.orig = v; safeCall(() => this.api.setProfileName && this.api.setProfileName(v)); this._sfx('ui_confirm'); restartAnim(nameRow, 'is-saved');",
      `      if (v === input.dataset.orig) { unsavedName = false; return; }
      {
        unsavedName = !safeCall(() => this.api.setProfileName?.(v));
        if (unsavedName) {
          nameRow.classList.remove('is-saved');
          this._sfx('ui_error'); restartAnim(nameRow, 'is-shake');
          this.toast(LANG === 'ja' ? '名前を保存できませんでした。もう一度お試しください。' : 'Could not save the name. Please try again.', { kind: 'error' });
          return;
        }
        input.dataset.orig = v; this._sfx('ui_confirm'); restartAnim(nameRow, 'is-saved');`,
      'only confirm and announce a successfully stored name');
    code = once(code,
      "    input.addEventListener('focus', () => { nameRow.classList.add('is-editing'); input.dataset.orig = input.value; setTimeout(() => input.select(), 0); });",
      "    input.addEventListener('focus', () => { nameRow.classList.add('is-editing'); if (!unsavedName) input.dataset.orig = input.value; setTimeout(() => input.select(), 0); });",
      'refocusing a failed draft does not acknowledge it');
    code = once(code, `      safeCall(() => this.api.setSettings && this.api.setSettings({ lang: value }));
      if (value !== LANG) setTimeout(() => location.reload(), 180);`,
      `      if (this._langReloadTimer != null) clearTimeout(this._langReloadTimer);
      this._langReloadTimer = null;
      safeCall(() => this.api.setSettings && this.api.setSettings({ lang: value }));
      if (this.api?.settingsSaveSucceeded?.() === false) {
        this._scr?.refreshControl?.('lang');
        this.toast(LANG === 'ja' ? '言語を保存できなかったため、再読み込みしません。' : 'Could not save the language. The page was not reloaded.', { kind: 'error' });
        return;
      }
      if (value !== LANG) this._langReloadTimer = setTimeout(() => {
        this._langReloadTimer = null;
        location.reload();
      }, 180);`, 'do not reload on language storage failure');
    code = once(code, "      if (destroyed) return;\n      saved.lastChild.textContent = tr('Saved!');",
      `      if (destroyed) return;
      if (this.api?.settingsSaveSucceeded?.() === false) {
        clearTimeout(savedTimer); savedTimer = null;
        saved.lastChild.textContent = LANG === 'ja' ? '保存できません。このタブでのみ有効' : 'Not saved · this tab only';
        return;
      }
      saved.lastChild.textContent = tr('Saved!');`,
      'show failed settings persistence until a successful change');
  }
  if (rel === 'src/ui/menu-art.js') {
    const start = code.indexOf('function previewAimAssist(ctx) {');
    const end = code.indexOf('\nfunction previewAimMouse(', start);
    if (start < 0 || end < start) throw Error('aim preview boundary changed');
    let part = code.slice(start, end);
    part = once(part, '  let v = clamp(+ctx.value || 0), t = 0;', "  let v = clamp(+ctx.value || 0), t = 0, trailD = 'M20 90 L300 90';", 'aim trail owns its previous path');
    part = once(part, 'near = Math.exp(-Math.pow((x0 - 160) / 60, 2))', 'near = v === 0 ? 0 : Math.exp(-Math.pow((x0 - 160) / 60, 2))', 'zero assist skips unused Gaussian');
    part = once(part, "      if (t < 0.02) trail.setAttribute('d', `M${x.toFixed(1)} ${y.toFixed(1)}`);\n      else trail.setAttribute('d', `${trail.getAttribute('d')} L${x.toFixed(1)} ${y.toFixed(1)}`);", "      if (t < 0.02) trailD = `M${x.toFixed(1)} ${y.toFixed(1)}`;\n      else trailD += ` L${x.toFixed(1)} ${y.toFixed(1)}`;\n      trail.setAttribute('d', trailD);", 'aim SVG keeps exact frame path without reading it back');
    return code.slice(0, start) + part + code.slice(end);
  }
  if (rel === 'src/ui/hud-boss.js') {
    for (const [target, value] of [
      ['this.call', '`translate3d(${S.cx.toFixed(1)}px,${S.cy.toFixed(1)}px,0)`'],
      ['this.callEdge', '`rotate(${ang.toFixed(3)}rad)`'],
      ['this.callArrow', '`rotate(${da.toFixed(3)}rad)`'],
    ]) {
      const assignment = `${target}.style.transform = ${value};`;
      const replacement = `{ const value = ${value}; if (${target}._queueCallTransform !== value || ${target}.style.transform !== ${target}._queueCallSerialized) { ${target}.style.transform = value; ${target}._queueCallTransform = value; ${target}._queueCallSerialized = ${target}.style.transform; } }`;
      code = once(code, assignment, replacement, 'boss callout element owns exact CSS string');
    }
  }
  if (rel === 'src/ui/hud.js') code = once(code,
    "        el.querySelector('.iw-bcn__label b').textContent = b.ok ? b.name : `${b.name} · ${b.dead ? '×' : '…'}`;",
    "        const label = el._queueBeaconLabel ||= el.querySelector('.iw-bcn__label b');\n        const labelText = b.ok ? b.name : `${b.name} · ${b.dead ? '×' : '…'}`;\n        if (!Object.hasOwn(label, '_queueBeaconText') || label._queueBeaconText !== labelText) { label.textContent = labelText; label._queueBeaconText = labelText; }",
    'moving beacon reuses only its unchanged label text');
  return code;
}
