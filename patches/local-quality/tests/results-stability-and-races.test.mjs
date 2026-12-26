import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';

const read = relative => fs.readFileSync(fileURLToPath(new URL('../../../' + relative, import.meta.url)), 'utf8');

function createRendererFixture({ match, mode = 'match', showcaseMode = null } = {}) {
  const composed = adaptBuildSource('src/core/renderer.js', read('inkwave-public/src/core/renderer.js'));
  const start = composed.indexOf('export class Renderer {');
  assert.ok(start >= 0, 'composed Renderer class start');
  const classSource = composed.slice(start).replace('export class Renderer {', 'class Renderer {') + '\nglobalThis.Renderer = Renderer;';
  function el() {
    return {
      listeners: {}, children: [], style: {}, textContent: '', className: '',
      setAttribute() {},
      append(...x) { this.children.push(...x); },
      appendChild(x) { this.children.push(x); },
      addEventListener(k, fn) { this.listeners[k] = fn; },
      remove() { this.removed = true; },
      focus() {},
    };
  }
  const canvas = el(), body = el(), container = el();
  const calls = { resetState: 0, releasePortraits: 0, buildComposer: 0, resize: 0, paintResetError: 0, paintClear: 0 };
  const renderer = {
    domElement: canvas, debug: {}, info: {}, shadowMap: {},
    setClearColor() {},
    resetState() { calls.resetState++; },
  };
  const net = { active: true, departed: 0, leave() { this.departed++; this.active = false; } };
  const showcase = {
    mode: showcaseMode,
    key: { shadow: { needsUpdate: false } },
    _releasePortraitTargets() { calls.releasePortraits++; },
  };
  const G = {
    mode, match, net, mobile: { touch: true },
    paint: {
      _resetPaintRenderError() { calls.paintResetError++; },
      clear() { calls.paintClear++; },
    },
    game: { showcase },
  };
  const timers = [];
  let timerId = 0;
  const docListeners = new Map();
  const doc = {
    hidden: false,
    body,
    createElement: el,
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) { docListeners.get(type)?.delete(fn); },
  };
  const ctx = vm.createContext({
    THREE: {
      WebGLRenderer: class { constructor() { return renderer; } },
      SRGBColorSpace: 1, NeutralToneMapping: 2, PCFShadowMap: 3, HalfFloatType: 1016, UnsignedByteType: 1009,
    },
    G,
    window: { location: { reloads: 0, reload() { this.reloads++; } } },
    document: doc,
    location: { search: '' },
    URLSearchParams,
    console,
    setTimeout: (fn, ms) => { const t = { id: ++timerId, fn, ms, cleared: false }; timers.push(t); return t.id; },
    clearTimeout: id => { const t = timers.find(x => x.id === id); if (t) t.cleared = true; },
    effectiveQuality: () => ({}),
    deviceProfile: () => ({ touch: true }),
    createComposer: () => ({}),
    createComposerRenderTarget: () => ({}),
    installPausedFrameRetention: () => {},
  });
  vm.runInContext(classSource, ctx);
  const unit = new ctx.Renderer(container, {});
  unit.scene = {};
  unit.camera = {};
  unit._buildComposer = () => { calls.buildComposer++; };
  unit.resize = () => { calls.resize++; };
  return { unit, canvas, body, G, net, showcase, calls, timers };
}

test('R-2: results-screen webglcontextlost recovers automatically and marks results showcase key shadow dirty', () => {
  const f = createRendererFixture({
    match: { paused: false, attract: false, state: 'results' },
    mode: 'match',
    showcaseMode: 'results',
  });
  f.canvas.listeners.webglcontextlost({ preventDefault() {} });
  assert.equal(f.unit._contextLost, true);
  assert.equal(f.unit._contextLostInMatch, false, 'results state is not treated as inLiveMatch');
  assert.equal(f.body.children.length, 0, 'no forced reload modal during results context loss');
  assert.equal(f.net.departed, 0, 'results context loss does not leave online room');
  assert.equal(f.timers.length, 1, 'fallback timer armed in case restore never arrives');

  f.canvas.listeners.webglcontextrestored({});
  assert.equal(f.timers[0].cleared, true);
  assert.equal(f.unit._contextLost, false, 'renderer auto-resumes on results context restore');
  assert.equal(f.calls.buildComposer, 1);
  assert.equal(f.calls.resetState, 1);
  assert.equal(f.calls.resize, 1);
  assert.equal(f.showcase.key.shadow.needsUpdate, true, 'results showcase key shadow marked dirty after restore');
  assert.equal(f.calls.paintClear, 0, 'finished match paint atlas is not wiped during results');

  for (const state of ['playing', 'finish', 'judge']) {
    const live = createRendererFixture({ match: { paused: false, attract: false, state }, mode: 'match' });
    live.canvas.listeners.webglcontextlost({ preventDefault() {} });
    assert.equal(live.unit._contextLostInMatch, true, `state=${state} remains inLiveMatch`);
    assert.equal(live.body.children.length, 1);
    assert.equal(live.net.departed, 1);
    live.canvas.listeners.webglcontextrestored({});
    assert.equal(live.unit._contextLost, true, `state=${state} still refuses auto-resume`);
  }
});

test('R-3b: touch devices suppress full-viewport Canvas2D wipe on results transitions while desktop keeps it', () => {
  const composed = adaptBuildSource('src/ui/menus.js', read('inkwave-public/src/ui/menus.js'));
  const begin = composed.indexOf('  show(name = null, opts = {}) {');
  const end = composed.indexOf('\n  setLoading(', begin);
  assert.ok(begin >= 0 && end > begin, 'composed Menus.show boundary');
  const body = composed.slice(begin, end);

  function run({ docTouch = false, elTouch = false, noDocument = false, from, to, opts = {} }) {
    const seen = [];
    const docArg = noDocument
      ? undefined
      : { documentElement: { classList: { contains: c => c === 'iw-touch' && docTouch } } };
    const Fake = new Function(
      'document', 'SCREENS', 'WIPES', 'LIGHT', 'performance', 'safeCall',
      'prefersReducedMotion', 'continuationNavigation', 'console',
      'return class M {\n' + body + '\n}'
    )(
      docArg,
      ['main', 'loadout', 'results', 'pause'],
      new Set(['results>main', 'results>null', 'main>results', 'loadout>results']),
      new Set(['main', 'loadout']),
      { now: () => 500 },
      cb => cb(),
      () => false,
      () => {},
      { warn() {} }
    );
    const m = new Fake();
    m.current = from;
    m._stack = from ? [from] : [];
    m._focus = null;
    m._focusMem = {};
    m._swapToken = 0;
    m._shownAt = 0;
    m.el = { classList: { contains: c => c === 'is-touch' && elTouch } };
    m.wipe = { busy: false, cancel() {} };
    m.api = { onScreenChange() {} };
    m._swap = () => seen.push('swap');
    m._runWipe = (cb, mode) => { seen.push('wipe:' + (mode || 'full')); cb?.(); };
    m.show(to, opts);
    return seen;
  }

  for (const [from, to] of [['results', 'main'], ['results', null], ['main', 'results'], ['loadout', 'results']]) {
    assert.deepEqual(
      run({ docTouch: true, from, to, opts: { wipe: true } }),
      ['swap'],
      `iw-touch skips full wipe on ${from}>${to}`
    );
    assert.deepEqual(
      run({ elTouch: true, from, to, opts: { wipe: true } }),
      ['swap'],
      `.iw-ui.is-touch skips full wipe on ${from}>${to}`
    );
    assert.deepEqual(
      run({ noDocument: true, elTouch: true, from, to }),
      ['swap'],
      `no-document hybrid touch skips full wipe safely on ${from}>${to}`
    );
    assert.deepEqual(
      run({ docTouch: false, elTouch: false, from, to }),
      ['wipe:full', 'swap'],
      `desktop keeps full wipe on ${from}>${to}`
    );
  }
});

test('R-1a: composed Match.update stops background actor and boss updates during results across Turf, Ranked, and Boss', () => {
  const composed = adaptBuildSource('src/game/match.js', read('inkwave-public/src/game/match.js'));
  const start = composed.indexOf('  update(dt) {');
  const end = composed.indexOf('\n  updateController(', start);
  assert.ok(start >= 0 && end > start, 'composed Match.update boundary');
  const methodSource = composed.slice(start, end);

  let tenacityCalls = 0;
  let wipeCalls = 0;
  const FakeMatch = new Function(
    'G', 'MATCH', 'PLAYER', 'TURF_INTRO_FRAMES', 'emit', 'requestTurfFinish',
    'blockExpiredGuestInput', 'stabilizeBotForm', 'advanceTenacity',
    'sampleTeamWipes', 'softPushActor',
    'return class Match {\n' + methodSource + '\n}'
  )(
    { netm: { applyRemote() { throw new Error('applyRemote must not run during results'); } }, physics: {} },
    { finalCountdown: 10 },
    { radius: 0.4 },
    { go: 60 },
    () => {},
    () => {},
    () => {},
    () => {},
    () => { tenacityCalls++; },
    () => { wipeCalls++; },
    () => {}
  );

  for (const cfg of [
    { name: 'turf', mode: 'turf', ranked: false, bossMode: null },
    { name: 'ranked', mode: 'zones', ranked: true, bossMode: null },
    { name: 'boss', mode: 'boss', ranked: false, bossMode: { updated: 0, update() { this.updated++; } } },
  ]) {
    tenacityCalls = 0;
    wipeCalls = 0;
    const m = new FakeMatch();
    let actorUpdates = 0;
    let botUpdates = 0;
    Object.assign(m, {
      paused: false,
      attract: false,
      state: 'results',
      stateT: 0,
      mode: cfg.mode,
      ranked: cfg.ranked,
      bossMode: cfg.bossMode,
      actors: [
        {
          alive: true,
          remote: false,
          pos: { x: 0, y: 0, z: 0 },
          intent: { move: { set() {} }, fire: true, squid: true, sub: true, jump: true, special: true },
          bot: { update() { botUpdates++; } },
          update() { actorUpdates++; },
        },
        {
          alive: true,
          remote: true,
          pos: { x: 0, y: 0, z: 0 },
          update() { actorUpdates++; },
        },
      ],
    });
    m.update(1 / 60);
    assert.equal(actorUpdates, 0, `${cfg.name}: actors do not update in results`);
    assert.equal(botUpdates, 0, `${cfg.name}: bots do not update in results`);
    assert.equal(tenacityCalls, 0, `${cfg.name}: tenacity does not advance in results`);
    assert.equal(wipeCalls, 0, `${cfg.name}: team wipes do not sample in results`);
    if (cfg.bossMode) assert.equal(cfg.bossMode.updated, 0, 'bossMode does not update in results');
  }

  // Control: playing state still runs actors and bossMode
  const live = new FakeMatch();
  let liveActorUpdates = 0;
  let liveBossUpdates = 0;
  Object.assign(live, {
    paused: false,
    attract: false,
    state: 'playing',
    stateT: 0,
    time: 100,
    duration: 180,
    lastMinuteFired: false,
    lastCount: 11,
    mode: 'boss',
    ranked: false,
    bossMode: { update() { liveBossUpdates++; } },
    actors: [{ alive: true, remote: false, pos: { x: 0, y: 0, z: 0 }, update() { liveActorUpdates++; } }],
  });
  live.update(1 / 60);
  assert.equal(liveActorUpdates, 1, 'playing state still updates actors');
  assert.equal(liveBossUpdates, 1, 'playing state still updates bossMode');
});

test('R-1b: composed main.js disables background sun shadow updates in results while preserving #1026 assertion line', () => {
  const composed = adaptBuildSource('src/main.js', read('inkwave-public/src/main.js'));
  const anchorLine = '    if (!worldHidden && (!halfRateShadow || (this._frameN & 1))) sm.needsUpdate = true;';
  const resultsLine = "    if (m?.state === 'results') sm.needsUpdate = false;";
  const idx = composed.indexOf(anchorLine);
  assert.ok(idx >= 0, '#1026 halfRateShadow line preserved verbatim');
  assert.ok(composed.includes(`${anchorLine}\n${resultsLine}`), 'results shadow suppression inserted immediately after #1026 line');

  const runShadowBlock = new Function(
    'worldHidden', 'halfRateShadow', 'm', 'sm',
    'this._frameN = 1;\n' + anchorLine + '\n' + resultsLine + '\nreturn sm.needsUpdate;'
  );
  const smResults = { needsUpdate: false };
  assert.equal(runShadowBlock.call({}, false, false, { state: 'results' }, smResults), false);
  const smPlaying = { needsUpdate: false };
  assert.equal(runShadowBlock.call({}, false, false, { state: 'playing' }, smPlaying), true);
});

test('R-4b: finish/judge closes pause stack, modal, and touch editor with real APIs, and resume() ignores terminated matches', () => {
  const composed = adaptBuildSource('src/main.js', read('inkwave-public/src/main.js'));
  const stateStart = composed.indexOf("    on('match:state', ({ state, match }) => {");
  const stateEnd = composed.indexOf('\n    });\n  }\n', stateStart);
  assert.ok(stateStart >= 0 && stateEnd > stateStart, 'composed match:state handler boundary');
  const handlerSource = composed.slice(stateStart, stateEnd + '\n    });'.length);

  for (const terminalState of ['finish', 'judge']) {
    const events = [];
    let listener = null;
    const G = {
      audio: {
        play(name) { events.push(['audio.play', name]); },
        duck(amount, sec) { events.push(['audio.duck', amount, sec]); },
      },
      music: { stop(sec) { events.push(['music.stop', sec]); } },
    };
    const register = new Function('on', 'G', handlerSource);
    const match = { attract: false, mode: 'turf', opts: {} };
    const game = {
      match,
      hud: { banner(b) { events.push(['hud.banner', b]); } },
      input: {
        exitLock() { events.push(['input.exitLock']); },
        mobile: {
          editing: true,
          _closeEditor(save) { events.push(['mobile._closeEditor', save]); this.editing = false; },
        },
      },
      menus: {
        current: 'settings',
        _stack: ['pause', 'settings'],
        _modal: { id: 'confirm' },
        _closeModal(silent) { events.push(['menus._closeModal', silent]); this._modal = null; },
        show(name) { events.push(['menus.show', name]); this.current = name; this._stack = name ? [name] : []; },
      },
      _judge() { events.push(['_judge']); },
    };
    register.call(game, (ev, fn) => { if (ev === 'match:state') listener = fn; }, G);
    assert.ok(listener);
    listener({ state: terminalState, match });

    assert.deepEqual(events[0], ['mobile._closeEditor', false], `${terminalState}: closes touch editor without saving`);
    assert.deepEqual(events[1], ['menus._closeModal', true], `${terminalState}: closes modal silently`);
    assert.deepEqual(events[2], ['menus.show', null], `${terminalState}: clears pause menu stack`);
    assert.deepEqual(events[3], ['audio.duck', 1, 0.01], `${terminalState}: restores audio duck to 1`);
    assert.equal(game.input.mobile.editing, false);
    assert.equal(game.menus._modal, null);
    assert.equal(game.menus.current, null);
  }

  // resume() guard
  const resumeStart = composed.indexOf('  resume() {');
  const resumeEnd = composed.indexOf('\n  async quitToMenu()', resumeStart);
  assert.ok(resumeStart >= 0 && resumeEnd > resumeStart, 'composed Game.resume boundary');
  const resumeSource = composed.slice(resumeStart, resumeEnd);
  const FakeGame = new Function('G', 'return class Game {\n' + resumeSource + '\n}');

  for (const state of ['finish', 'judge', 'results']) {
    let lockCalls = 0;
    let showCalls = 0;
    let duckCalls = 0;
    const G = { audio: { duck() { duckCalls++; } } };
    const GameCls = FakeGame(G);
    const g = new GameCls();
    g.match = { state, paused: true, controller: { menuBlocked: true, enabled: false } };
    g.menus = { show() { showCalls++; } };
    g.input = { requestLock() { lockCalls++; } };
    g.resume();
    assert.equal(g.match.paused, true, `resume() is a no-op in state=${state}`);
    assert.equal(g.match.controller.enabled, false, `controller stays disabled in state=${state}`);
    assert.equal(lockCalls, 0);
    assert.equal(showCalls, 0);
    assert.equal(duckCalls, 0);
  }

  // Control: playing state still resumes normally
  {
    let lockCalls = 0;
    let showArg = 'unset';
    const duckArgs = [];
    const G = { audio: { duck(a, b) { duckArgs.push([a, b]); } } };
    const GameCls = FakeGame(G);
    const g = new GameCls();
    g.match = { state: 'playing', paused: true, controller: { menuBlocked: true, enabled: false } };
    g.menus = { show(v) { showArg = v; } };
    g.input = { requestLock() { lockCalls++; } };
    g.resume();
    assert.equal(g.match.paused, false);
    assert.equal(g.match.controller.enabled, true);
    assert.equal(g.match.controller.menuBlocked, false);
    assert.equal(showArg, null);
    assert.equal(lockCalls, 1);
    assert.deepEqual(duckArgs, [[1, 0.01]]);
  }
});

test('R-4a: composed NetMatch._result ignores packets when m.state === results but still accepts judge with no result', () => {
  const composed = adaptBuildSource('src/net/netmatch.js', read('inkwave-public/src/net/netmatch.js'));
  const start = composed.indexOf('  _result(d) {');
  const end = composed.indexOf('\n  sendEnd()', start);
  assert.ok(start >= 0 && end > start, 'composed NetMatch._result boundary');
  const methodSource = composed.slice(start, end);

  const validResultPacket = d => !!(d && Array.isArray(d.cov) && d.cov.length === 2 && Number.isInteger(d.win));
  const NetMatch = new Function(
    'validResultPacket', 'acceptSpecialCount', 'G',
    'return class NetMatch {\n' + methodSource + '\n}'
  )(validResultPacket, () => {}, {game: {R: {}}});

  // Case 1: m.state === 'results' -> ignored even if m.result is null
  {
    const nm = new NetMatch();
    const actor = { stats: { turf: 10, splats: 1, deaths: 0, assists: 0 } };
    let setStateCalls = 0;
    nm.isHost = false;
    nm.byNid = new Map([[1, actor]]);
    nm.match = { state: 'results', result: null, time: 0, setState() { setStateCalls++; } };
    nm._result({ mode: 'turf', cov: [0.6, 0.4], win: 0, st: [[1, 999, 9, 9, 0, 0]] });
    assert.equal(nm.match.result, null, 'results state ignores incoming result packet');
    assert.equal(actor.stats.turf, 10, 'actor stats unchanged');
    assert.equal(setStateCalls, 0);
  }

  // Case 2: m.state === 'judge' && !m.result -> accepted without rewinding state
  {
    const nm = new NetMatch();
    const actor = { stats: { turf: 0, splats: 0, deaths: 0, assists: 0 } };
    let setStateCalls = 0;
    nm.isHost = false;
    nm.byNid = new Map([[1, actor]]);
    nm.match = { state: 'judge', result: null, time: 12, setState() { setStateCalls++; } };
    nm._result({ mode: 'turf', cov: [0.4, 0.6], win: 1, st: [[1, 45, 0, 1, 0, 0]] });
    assert.deepEqual(nm.match.result, { coverage: [0.4, 0.6], winner: 1 });
    assert.equal(actor.stats.turf, 45);
    assert.equal(nm.match.time, 0);
    assert.equal(setStateCalls, 0, 'judge state is not re-entered');
  }

  // Case 3: m.state === 'finish' && !m.result -> accepted once, duplicate ignored
  {
    const nm = new NetMatch();
    const actor = { stats: { turf: 0, splats: 0, deaths: 0, assists: 0 } };
    const states = [];
    nm.isHost = false;
    nm.byNid = new Map([[1, actor]]);
    nm.match = {
      state: 'finish',
      result: null,
      time: 5,
      setState(s) { this.state = s; states.push(s); },
    };
    nm._result({ mode: 'turf', cov: [0.55, 0.45], win: 0, st: [[1, 120, 2, 1, 0, 0]] });
    assert.deepEqual(states, ['judge']);
    assert.equal(nm.match.result.winner, 0);
    nm._result({ mode: 'turf', cov: [0.1, 0.9], win: 1, st: [[1, 999, 8, 8, 0, 0]] });
    assert.equal(nm.match.result.winner, 0, 'duplicate packet ignored after result is set');
    assert.equal(actor.stats.turf, 120);
  }
});
