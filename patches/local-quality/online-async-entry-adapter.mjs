// Build-only online entry and lobby clipboard ownership. No relay, geometry or theme
// changes: keep code-entry input mode in sync and retire stale clipboard actions.
export function adaptOnlineAsyncEntry(rel, code) {
  if (rel !== 'src/ui/menus.js') return code;
  const start = code.indexOf('  _scr_online() {');
  const end = code.indexOf('  // ================================================================ SCREEN: lobby', start);
  if (start < 0 || end < 0) throw new Error('online async entry: screen anchors missing');
  let online = code.slice(start, end);
  if (online.includes('clipboardRevision')) throw new Error('online async entry: repeated transform');
  const once = (before, after, label) => {
    if (online.split(before).length !== 2) throw new Error('online async entry: expected one ' + label);
    online = online.replace(before, after);
  };
  once('    const nameRow = this._nameRow();', '    const nameRow = this._nameRow();\n    const retireNameEntry = () => { st.clipboardRevision++; clearTimeout(st.autoT); };\n    nameRow._input.addEventListener(\'focus\', retireNameEntry);\n    nameRow._input.addEventListener(\'input\', retireNameEntry);', 'name edit ownership');
  once("input: 'kbm', alive: true, errT: 0 };", `input: this._input, alive: true, errT: 0, clipboardRevision: 0 };
    // Taking the caret is a new entry gesture even when no characters change.
    const takeCodeEntry = () => { st.clipboardRevision++; clearTimeout(st.autoT); };`, 'entry state follows current input mode');
  once("b.addEventListener('pointerdown', (e) => { e.preventDefault(); this._setFocus(join); enterEntry(i); });",
    "b.addEventListener('pointerdown', (e) => { e.preventDefault(); takeCodeEntry(); this._setFocus(join); enterEntry(i); });", 'room slot claims entry');
  once("codeInput.addEventListener('pointerdown', (e) => e.stopPropagation());",
    "codeInput.addEventListener('pointerdown', (e) => { takeCodeEntry(); e.stopPropagation(); });", 'native caret claims entry even while focused');
  once("codeInput.addEventListener('focus', () => { this._setFocus(join); enterEntry(firstEmpty()); });",
    "codeInput.addEventListener('focus', () => { takeCodeEntry(); this._setFocus(join); enterEntry(firstEmpty()); });", 'native focus claims entry');
  once('    const moveCaret = (d) => {', '    const moveCaret = (d) => {\n      takeCodeEntry();', 'hardware caret claims entry');
  once("    const exitEntry = () => { clearError();", "    const exitEntry = () => { st.clipboardRevision++; clearTimeout(st.autoT); clearError();", 'entry cancellation');
  for (const name of ['type = (c)', 'backspace = ()']) {
    once(`    const ${name} => {\n      if (st.busy) return;`, `    const ${name} => {\n      if (st.busy) return;\n      st.clipboardRevision++;`, name);
  }
  once('    const type = (c) => {\n      if (st.busy) return;\n      st.clipboardRevision++;', '    const type = (c) => {\n      if (st.busy) return;\n      st.clipboardRevision++;\n      clearTimeout(st.autoT);', 'new keyboard timer ownership');
  once(
    "      st.code[st.caret] = c;\n      st.pick[st.caret] = CODE_ABC.indexOf(c);\n      bump(st.caret);\n      this._sfx('ui_toggle', 0.02);\n      if (st.caret < 4) st.caret++;\n      render();\n      if (full() && st.caret === 4 && st.code[4] === c)",
    "      const edited = st.caret;\n      st.code[edited] = c;\n      st.pick[edited] = CODE_ABC.indexOf(c);\n      bump(edited);\n      this._sfx('ui_toggle', 0.02);\n      if (edited < 4) st.caret = edited + 1;\n      render();\n      if (full() && edited === 4)",
    'only an actual final slot edit grants auto-join');
  once('    const cycle = (d) => {\n      clearError();', '    const cycle = (d) => {\n      st.clipboardRevision++;\n      clearTimeout(st.autoT);\n      clearError();', 'pad edit');
  once('    const padAccept = () => {', '    const padAccept = () => {\n      st.clipboardRevision++;\n      clearTimeout(st.autoT);', 'pad confirm');
  once('    const pasteCode = (text, autoJoin = true) => {', '    const pasteCode = (text, autoJoin = true) => {\n      if (st.busy) return;\n      st.clipboardRevision++;\n      clearTimeout(st.autoT);', 'paste ownership');
  once('    const readClipboard = () => {', '    const readClipboard = () => {\n      if (st.busy) return;\n      clearTimeout(st.autoT);\n      const revision = ++st.clipboardRevision;\n      const ownsEntry = () => st.alive && !st.busy && revision === st.clipboardRevision;', 'clipboard request generation');
  once('if (st.alive && !st.busy) pasteCode(text, !touchEntry);', 'if (ownsEntry()) pasteCode(text, !touchEntry);', 'clipboard success');
  once('if (st.alive && !st.busy) fallback();', 'if (ownsEntry()) fallback();', 'clipboard rejection');
  for (const name of ['doJoin', 'doCreate']) {
    once(`    const ${name} = async () => {\n      if (st.busy) return;`, `    const ${name} = async () => {\n      if (st.busy) return;\n      st.clipboardRevision++;`, name + ' ownership');
  }
  once('    const doCreate = async () => {\n      if (st.busy) return;\n      st.clipboardRevision++;', '    const doCreate = async () => {\n      if (st.busy) return;\n      st.clipboardRevision++;\n      clearTimeout(st.autoT);', 'create timer ownership');
  once('    const cancelConnect = () => {\n      st.token++;', '    const cancelConnect = () => {\n      st.clipboardRevision++;\n      st.token++;', 'connect cancellation');
  once("    codeInput.addEventListener('input', () => {\n      if (st.busy) return;", "    codeInput.addEventListener('input', () => {\n      if (st.busy) return;\n      st.clipboardRevision++;", 'native edit');
  once("if (k === 'Delete') { st.code[st.caret] = '';", "if (k === 'Delete') { st.clipboardRevision++; st.code[st.caret] = '';", 'keyboard delete');
  once("if (dir === 'alt') { st.code = ['', '', '', '', ''];", "if (dir === 'alt') { st.clipboardRevision++; st.code = ['', '', '', '', ''];", 'controller clear');
  let lobby = code.slice(end);
  const lobbyOnce = (before, after, label) => {
    if (lobby.split(before).length !== 2) throw new Error('lobby clipboard: expected one ' + label);
    lobby = lobby.replace(before, after);
  };
  lobbyOnce(`    const copyCode = () => {
      const c = (net && net.code) || code;
      const ok = () => {`, `    let copyIntent = 0;
    const copyCode = () => {
      const c = (net && net.code) || code;
      const screenToken = this._swapToken;
      const currentRoom = () => S.alive && !S.launching && !this._leavingRoom &&
        this.current === 'lobby' && this._scr?.el === el && this._swapToken === screenToken &&
        (G.net || null) === net &&
        ((net && net.code) || code) === c;
      if (!currentRoom()) return;
      const intent = ++copyIntent;
      const ownsCopy = () => intent === copyIntent && currentRoom();
      const ok = () => {
        if (!ownsCopy()) return;`, 'room/gesture ownership');
  lobbyOnce('      const fallback = () => {\n        let done = false;',
    '      const fallback = () => {\n        if (!ownsCopy()) return;\n        let done = false;', 'stale fallback guard');
  lobbyOnce(`      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(c).then(ok, fallback);
      else fallback();`, `      if (navigator.clipboard && navigator.clipboard.writeText) {
        try { navigator.clipboard.writeText(c).then(ok, fallback); }
        catch { fallback(); }
      } else fallback();`, 'synchronous rejection fallback');
  return code.slice(0, start) + online + lobby;
}
