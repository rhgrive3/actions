// Exact, build-time connections only; no runtime eval or upstream source edits.
function replaceOnce(code, before, after, label) {
  const at = code.indexOf(before);
  if (at < 0 || code.indexOf(before, at + before.length) >= 0) throw new Error(`INKWAVE platform anchor mismatch: ${label}`);
  return code.slice(0, at) + after + code.slice(at + before.length);
}
const install = (code, module, name, Class, prefix = '../../') =>
  `import { ${name} } from '${prefix}patches/local-quality/${module}.mjs';\n` + code + `\n${name}(${Class});\n`;
const badMessage = receiver => `t(${receiver}.gyro.supported ? 'Gyro permission was denied. Allow motion access in Safari settings.' : 'Gyro is not available on this device.')`;
export function adaptInitialGyroPreference(code) {
  const raw = "    this.settings = G.settings = loadJSON('inkwave.settings', DEFAULT_SETTINGS);\n    this.mobile = G.mobile = deviceProfile();";
  const profiled = "    this.settings = G.settings = migrateAimProfiles(loadJSON('inkwave.settings', DEFAULT_SETTINGS), DEFAULT_SETTINGS);\n    saveJSON('inkwave.settings', this.settings);\n    this.mobile = G.mobile = deviceProfile();";
  const candidates = [raw, profiled].filter(anchor => code.includes(anchor));
  if (candidates.length !== 1) throw new Error('INKWAVE platform anchor mismatch: first-run gyro preference variants');
  const before = candidates[0];
  const after = "    this.mobile = G.mobile = deviceProfile();\n" + before
    .replace("\n    this.mobile = G.mobile = deviceProfile();", '')
    .replace("loadJSON('inkwave.settings', DEFAULT_SETTINGS)", "loadJSON('inkwave.settings', initialGyroDefaults(DEFAULT_SETTINGS, this.mobile))");
  return replaceOnce(code, before, after, 'first-run gyro preference');
}
export function adaptPlatformSource(rel, code) {
  if (rel === 'src/main.js') {
    code = adaptInitialGyroPreference(code);
    code = replaceOnce(code,
      "  _prepareGyro() {\n    const mob = this.input?.mobile;\n    if (mob && !mob._destroyed && this.settings.gyro && mob.gyro.needsPermission) mob.gyro.request();\n  }",
      "  _prepareGyro() { return prepareGyroStartup(this, G); }", 'owned startup permission');
    code = replaceOnce(code,
      "  _startGyro() {\n    const mob = this.input?.mobile;\n    if (!mob || mob._destroyed || !this.settings.gyro) return;\n    if (mob.gyro.needsPermission) { mob.toast(t('Tap GYRO to turn on gyro aim'), 2.4); return; }\n    mob.setGyro(true);\n  }",
      "  _startGyro() { return startGyroStartup(this, G); }", 'join startup to pending grant');

    code = replaceOnce(code, '    this.menus?.show(null);\n    this.match.paused = false;', `    // Showing gameplay immediately updates touch/gyro eligibility.
    const resumingMatch = this.match, wasPaused = resumingMatch.paused;
    resumingMatch.paused = false;
    try { this.menus?.show(null); }
    catch (error) { resumingMatch.paused = wasPaused; throw error; }
    if (this.match !== resumingMatch) return;`, 'resume before showing live controls');

    code = replaceOnce(code, badMessage('mob'), 'mob.gyro.statusMessage()', 'settings gyro status');
    code = replaceOnce(code, 'const game = new Game();', 'installPlatformGame(Game, G, globalThis, { onGameplayEvent: on });\n\nconst game = new Game();', 'game lifecycle install after clock installer');
    return "import { initialGyroDefaults } from '../patches/local-quality/gyro-permission.mjs';\nimport { prepareGyroStartup, startGyroStartup } from '../patches/local-quality/gyro-startup.mjs';\nimport { installPlatformGame } from '../patches/local-quality/platform-game.mjs';\n" + code;
  }
  if (rel === 'src/core/mobile.js') {
    code = replaceOnce(code, badMessage('this'), 'this.gyro.statusMessage()', 'mobile gyro status');
    code = replaceOnce(code,
      "    window.addEventListener('blur', () => this.reset(), { signal: sig });\n" +
      "    document.addEventListener('visibilitychange', () => { if (document.hidden) this.reset(); else this.gyro.resync(); }, { signal: sig });",
      '    // Page/blur lifetime is owned by installMobilePlatform; resize/orientation stays with createTouchRelayout.', 'mobile page lifecycle owners');
    return install(code, 'mobile-platform', 'installMobilePlatform', 'MobileInput');
  }
  if (rel === 'src/core/input.js') {
    const helperStart = '    const _resetActiveInput = () => {';
    const helperEnd = "    window.addEventListener('pagehide', _resetActiveInput);";
    const hs = code.indexOf(helperStart), he = hs >= 0 ? code.indexOf(helperEnd, hs) : -1;
    if (hs >= 0 || he >= 0) {
      if (hs < 0 || he < hs || code.indexOf(helperStart, hs + helperStart.length) >= 0 ||
          code.indexOf(helperEnd, he + helperEnd.length) >= 0)
        throw new Error('INKWAVE platform anchor mismatch: input reliability lifecycle owner');
      const ownerBlock = code.slice(hs, he + helperEnd.length);
      for (const proof of ['this.keys.clear()', 'this.pressed.clear()', 'this.padPressed.clear()',
        "addEventListener('blur'", "addEventListener('visibilitychange'", "addEventListener('pagehide'"])
        if (!ownerBlock.includes(proof)) throw new Error('INKWAVE platform anchor mismatch: input reliability lifecycle proof');
      code = code.slice(0, hs) + '    // Stale input is cleared by the PlatformLifecycle owner.' +
        code.slice(he + helperEnd.length);
    } else {
      const blocks = [...code.matchAll(/    window\.addEventListener\('blur', \(\) => \{[\s\S]*?\n    \}\);/g)];
      if (blocks.length !== 1 || !blocks[0][0].includes('this.keys.clear()') || !blocks[0][0].includes('this.padPressed.clear()')) throw new Error('INKWAVE platform anchor mismatch: input blur owner');
      code = code.replace(blocks[0][0], '    // Stale input is cleared by the PlatformLifecycle owner.');
    }
    // Capture only this Input constructor's listeners, including earlier
    // reliability adapters. Preserve callback identity and all listener options.
    const start = code.indexOf('  constructor(canvas) {');
    const end = code.indexOf('    this.mobile = new MobileInput(canvas, this);', start);
    if (start < 0 || end < start) throw new Error('INKWAVE platform anchor mismatch: input listener lifetime');
    const body = code.slice(start, end);
    const listeners = [...body.matchAll(/\b(window|document)\.addEventListener\(/g)];
    if (listeners.length !== 10) throw new Error('INKWAVE platform anchor mismatch: input listener inventory');
    code = code.slice(0, start) + body.replace(/\b(window|document)\.addEventListener\(/g,
      'this._listenPlatform($1, ') + code.slice(end);
    return install(code, 'platform-input', 'installInputPlatform', 'Input');
  }
  if (rel === 'src/audio/audio.js') return install(code, 'platform-audio', 'installAudioPlatform', 'AudioEngine');
  if (rel === 'src/audio/music.js') return install(code, 'platform-audio', 'installMusicPlatform', 'MusicEngine');
  if (rel === 'src/net/transport.js') return install(code, 'platform-transport', 'installTransportPlatform', 'Transport');
  return code;
}
