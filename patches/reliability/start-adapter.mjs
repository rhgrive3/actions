// Build-only INKWAVE startup/world lifetime protection. Applied after results.
// Exact unique anchors fail closed; public source and gameplay values stay intact.
function replaceOnce(source, before, after, label) {
  const at = source.indexOf(before);
  if (at < 0 || source.indexOf(before, at + before.length) >= 0) {
    throw new Error(`INKWAVE reliability start conflict (${label}): expected exactly one connection. Review upstream changes; site was not built.`);
  }
  return source.slice(0, at) + after + source.slice(at + before.length);
}

function method(code, start, end, change) {
  const at = code.indexOf(start), until = code.indexOf(end, at);
  if (at < 0 || until < at || code.indexOf(start, at + start.length) >= 0 || code.indexOf(end, until + end.length) >= 0) {
    throw new Error(`INKWAVE reliability start conflict (${start.trim()} boundary): expected exactly one connection.`);
  }
  return code.slice(0, at) + change(code.slice(at, until)) + code.slice(until);
}

const HELPERS = `  // Each menu/start operation owns its continuations and intentionally-created match.
  _beginMatchFlow() {
    const flow = { match: this.match };
    flow.captureRoom = () => {
      flow.net = G.net; flow.room = G.net?.tr;
      flow.netm = G.netm; flow.sessionMatch = G.net?.match;
    };
    flow.captureRoom();
    flow.current = () => this._matchFlow === flow && this.match === flow.match &&
      G.net === flow.net && G.net?.tr === flow.room && G.netm === flow.netm && G.net?.match === flow.sessionMatch;
    this._matchFlow = flow;
    return flow;
  }

  async _startMenuMatch(o = {}) {
    const flow = this._beginMatchFlow();
    try { return await this.startMatch(o, flow); }
    catch (error) {
      // The core API still rejects. The visible menu owns recovery only for
      // its own current attempt; an abandoned rejection cannot cancel a retry.
      if (!flow.current()) return;
      console.error('[inkwave] match start failed', error);
      const menuMatch = await this.quitToMenu();
      if (menuMatch && this.match === menuMatch && !this._matchFlow && G.mode === 'menu' && this.menus?.current === 'main')
        this.menus.toast?.(t('Could not start the match. Please try again.'), { kind: 'error' });
    }
  }

`;

function startup(source, online) {
  const entry = online ? '  async startNetMatch(cfg, nm) {' : '  async startMatch(o = {}) {';
  source = replaceOnce(source, entry, entry + (online ? '\n    if (G.net?.match !== nm) return;' : '') + '\n    const flow = this._beginMatchFlow();', 'reserve startup');
  for (const line of ['    G.audio?.init?.();', ...(online ? [] : ['    this.input.requestLock();']), '    this.menus?.show(null);']) {
    source = replaceOnce(source, line, line + '\n    if (!flow.current()) return;', 'startup synchronous entry');
  }
  source = replaceOnce(source, '    await this._fade(1, 350);', '    await this._fade(1, 350);\n    if (!flow.current()) return;', 'startup fade');
  source = replaceOnce(source, '    this.showcase.hide();', '    this.showcase.hide();\n    if (!flow.current()) return;', 'startup showcase reentry');
  source = replaceOnce(source, '    if (this.match) this.match.dispose();', '    if (this.match) this.match.dispose();\n    if (!flow.current()) return;', 'startup match disposal');
  const boss = online ? "    const bossModule = cfg.mode === 'boss' ? await this._loadBoss() : null;" : "    const bossModule = opts.mode === 'boss' ? await this._loadBoss() : null;";
  source = replaceOnce(source, boss, boss + '\n    if (!flow.current()) return;', 'startup boss module');
  source = replaceOnce(source,
    '    if ((map.layout || map.id) !== this.layoutId) await this._buildWorld(map);',
    '    if ((map.layout || map.id) !== this.layoutId) await this._buildWorld(map, flow);\n    if (!flow.current()) return;',
    'startup world');
  const palette = online ? '    this._setPalette(this.settings.colorblind ? COLORBLIND_PALETTE : TEAM_PALETTES[cfg.palette] || TEAM_PALETTES[0]);' : '    this._setPalette(this._pickPalette());';
  source = replaceOnce(source, palette, palette + '\n    if (!flow.current()) return;', 'startup palette reentry');
  source = replaceOnce(source, '    m.setup();', '    this.matchWorkerStats = null;\n    this.matchWorkerAdmission = "ineligible";\n    this.matchWorkerAdmissionReason = "online";\n    flow.match = m;\n    m.setup();\n    if (!flow.current()) return;', 'intentional match ownership');
  source = replaceOnce(source, '    await this._warmCharacters(m);', '    await this._warmCharacters(m, flow);\n    if (!flow.current()) return;', 'startup character warm');
  if (!online) {
    source = replaceOnce(source, '    flow.match = m;\n    m.setup();', `    flow.match = m;
    let matchThread;
    // Ranked modes can still look like turf on m.mode before setup().
    const exclusion = m.opts.range ? 'practice' : m.attract ? 'attract' : G.netm ? 'online' :
      m.opts.mode !== 'turf' ? 'non-turf' : !G.level?.native ? 'non-native-stage' : null;
    const eligible = exclusion === null;
    const workerMode = eligible ? (params.get('matchWorker') ?? '1') : '0';
    this.matchWorkerAdmission = !eligible ? 'ineligible' : workerMode === '1' ? 'worker' :
      workerMode === 'verify' ? 'verify' : workerMode === '0' ? 'disabled' : 'invalid-override';
    this.matchWorkerAdmissionReason = exclusion ?? this.matchWorkerAdmission;
    if (workerMode === '1' || workerMode === 'verify') {
      if (typeof Worker !== 'function') {
        this.matchWorkerStats = { state: 'fallback', error: 'Worker unavailable', failureStage: 'admission', failureReason: 'api-unavailable' };
      } else {
        // No battle clock or input command exists before start().
        m._simulationOwner = { advance: () => true };
        try { matchThread = await import('../patches/splatoon3/runtime/match-owner.mjs'); }
        catch (error) {
          delete m._simulationOwner;
          if (!flow.current()) return;
          this.matchWorkerStats = { state: 'fallback', error: String(error), failureStage: 'owner-import', failureReason: 'import-failed', failureType: error?.name };
          console.warn('[INKWAVE] match worker unavailable', error);
        }
        if (!flow.current()) return;
      }
    }
    if (this._iwABFixture && params.get('offlineProfileLab') === '1' && !G.netm) {
      this._iwABFixture.setup(() => { if (matchThread) matchThread.setup(m); else m.setup(); });
      this._iwABFixture.setupObserved = true;
    } else if (matchThread) matchThread.setup(m); else m.setup();`, 'offline worker setup');
    source = replaceOnce(source, '    await this._warmCharacters(m, flow);',
      `    await this._warmCharacters(m, flow);
    if (matchThread && flow.current()) {
      delete m._simulationOwner;
      if (!m.ranked) await matchThread.prepare(this, G, m, flow, workerMode, {
        reuseTurfPack: params.get('matchWorkerTurfPack') !== '0',
      });
      // Optional: without it a lost WebGL context ends the match.
      if (this.matchWorkerStats?.state === 'running' && flow.current()) try {
        (await import('../patches/splatoon3/runtime/native-context-resume.mjs')).installContextResume(this, G, m,
          applyRuntimeWorldQuality, { effectiveQuality, dressingFor, THREE });
      } catch (error) { console.warn('[inkwave] match cannot outlive its WebGL context', error); }
    }`, 'offline worker admission');
  }
  if (online) {
    source = replaceOnce(source, '    nm.bind(m);',
      '    nm.bind(m);\n    if (this._matchFlow !== flow || this.match !== m || G.net !== flow.net || G.net?.tr !== flow.room || G.net?.match !== flow.sessionMatch || G.netm !== nm) return;\n    flow.netm = nm;\n    if (!flow.current()) return;',
      'intentional network bind');
  } else source = replaceOnce(source, '    m.start();', '    m.start();\n    if (!flow.current()) return;', 'start event ownership');
  return source;
}

export function adaptStart(rel, code) {
  if (rel === 'src/ui/menus.js') {
    // A working Back action can already leave this screen under the wipe.
    // A detached callback must neither launch nor clear a newer launch.
    code = replaceOnce(code, '    this.current = name;\n    this._shownAt = performance.now();',
      '    this._starting = false;\n    this.current = name;\n    this._shownAt = performance.now();', 'swap retires pending menu start');
    return method(code, '  _startMatch() {', '\n  /** Put a live 3D portrait', source => {
      source = replaceOnce(source, '    this._starting = true;', '    this._starting = true;\n    const launchScreen = this._scr, launchToken = this._swapToken;', 'capture setup launch owner');
      return replaceOnce(source, '    this._runWipe(() => {\n      this._starting = false;',
        "    this._runWipe(() => {\n      if (this.current !== 'setup' || this._scr !== launchScreen || this._swapToken !== launchToken) return;\n      this._starting = false;",
        'check setup owner at wipe midpoint');
    });
  }
  if (rel !== 'src/main.js') return code;
  code = method(code, '  async startMatch(o = {}) {', '\n  // ---- online (src/net/session.js', source => startup(source, false));
  code = method(code, '  async startNetMatch(cfg, nm) {', '\n  // Compile every shader variant', source => startup(source, true));
  code = replaceOnce(code, '  async startMatch(o = {}) {', HELPERS + '  async startMatch(o = {}) {', 'operation helper');
  code = replaceOnce(code, '  async startMatch(o = {}) {\n    const flow = this._beginMatchFlow();',
    '  async startMatch(o = {}, flow = this._beginMatchFlow()) {',
    'startup accepts its UI-owned operation without bypassing build instrumentation');
  code = replaceOnce(code, '      startMatch: (o) => self.startMatch(o),',
    '      startMatch: (o) => self._startMenuMatch(o),', 'menu consumes active startup rejection');
  code = replaceOnce(code, '      rematch: () => self.startMatch(self.lastMatchOpts || {}),',
    '      rematch: () => self._startMenuMatch(self.lastMatchOpts || {}),', 'rematch consumes active startup rejection');
  code = replaceOnce(code, "    if (!this._bossMod) this._bossMod = loadLazyModule('./boss/bossMode.js');",
    "    if (!this._bossMod) {\n      const pending = this._bossMod = loadLazyModule('./boss/bossMode.js');\n      pending.catch(() => { if (this._bossMod === pending) this._bossMod = null; });\n    }",
    'failed Boss module can be retried');
  code = replaceOnce(code, '  _startAttract() {', '  _startAttract() {\n    this._matchFlow = null; this._worldBuild = null;', 'attract invalidation');
  code = method(code, '  async quitToMenu() {', '\n  // Boss Battle intro:', source => {
    source = replaceOnce(source, '  async quitToMenu() {', `  async quitToMenu() {
    const recoveryCurrent = arguments[0]?.recoveryCurrent;
    if (recoveryCurrent && !recoveryCurrent()) return;
    const flow = this._beginMatchFlow();
    const quitCurrent = () => flow.current() && (!recoveryCurrent || recoveryCurrent());`, 'quit reservation');
    const leave = "    if (G.net && G.net.state !== 'offline' && G.net.state !== 'error') G.net.leave();";
    source = replaceOnce(source, leave, [
      "    const leavingRoom = G.net && G.net.state !== 'offline' && G.net.state !== 'error';",
      '    if (leavingRoom) flow.net.leave();',
      '    if (this._matchFlow !== flow || this.match !== flow.match) return;',
      '    if (leavingRoom && (G.net !== flow.net || G.net?.tr != null || G.net?.match != null || G.netm != null)) return;',
      '    flow.captureRoom();',
    ].join('\n'), 'intentional room departure');
    for (const line of ['    this.input.exitLock();', '    this.menus?.show(null);', '    await this._fade(1, 350);']) {
      source = replaceOnce(source, line, line + '\n    if (!quitCurrent()) return;', 'quit ownership');
    }
    source = replaceOnce(source, '    this.showcase.hide();',
      '    this.showcase.hide();\n    if (recoveryCurrent && !quitCurrent()) return;', 'quit recovery showcase ownership');
    source = replaceOnce(source, '    this._setPalette(this._pickPalette());',
      '    this._setPalette(this._pickPalette());\n    if (recoveryCurrent && !quitCurrent()) return;', 'quit recovery palette ownership');
    source = replaceOnce(source, '    this._startAttract();',
      '    const outgoing = this.match;\n    this._startAttract();', 'quit outgoing presentation owner');
    source = replaceOnce(source, "    this.menus?.show('main');",
      `    this.menus?.show('main');
    if (recoveryCurrent && (!recoveryCurrent() || this.match === outgoing ||
        !this.match?.attract || G.match !== this.match || this._matchFlow)) return;`, 'quit recovered menu owner');
    source = replaceOnce(source, '    this._fade(0, 500);',
      '    this._fade(0, 500);\n    return this.match;', 'identify completed menu recovery');
    return source;
  });
  code = replaceOnce(code, `  netMatchAborted(reason) {
    this.quitToMenu().then(() => { if (reason) this.menus?.toast?.(reason); });
  }`, `  netMatchAborted(reason) {
    const session = G.net, attempt = session?._roomAttempt, room = session?.tr, scene = G.scene;
    const recoveryCurrent = () => G.game === this && G.scene === scene &&
      G.net === session && session?._roomAttempt === attempt && session?.tr === room &&
      !this.R?._contextLost && !this._nativeWorldRecoveryFatal;
    this.quitToMenu({ recoveryCurrent }).then(home => {
      if (reason && home?.attract && recoveryCurrent() && this.match === home &&
          G.match === home && !this._matchFlow && G.mode === 'menu' && this.menus?.current === 'main')
        this.menus.toast?.(reason);
    });
  }`, 'notify only the recovered Home from this room and scene');
  // The results overlay already guards room/match identity. The operation handle
  // also protects a new start that is awaiting fade but has not created its match.
  code = method(code, '  async netMatchEnd() {', '\n  // the room went away mid-match', source => {
    source = replaceOnce(source, '    this._netEnding = true;', '    const flow = this._beginMatchFlow();\n    this._netEnding = true;', 'room return reservation');
    for (const line of ['      this.input.exitLock();', '      this.menus?.show(null);']) {
      source = replaceOnce(source, line, line + '\n      if (!flow.current()) return;', 'room return synchronous ownership');
    }
    source = replaceOnce(source, '      if (!resultsCurrent()) return;', '      if (!resultsCurrent() || !flow.current()) return;', 'room return operation');
    source = replaceOnce(source, '        if (this.match === m && G.net === net) this.quitToMenu?.();', '        if (flow.current() && this.match === m && G.net === net) this.quitToMenu?.();', 'room return failed end recovery');
    return source;
  });
  // Match identity survives the departure/start fade. A presentation also owns
  // the operation generation it entered under, including its delayed callbacks.
  // netMatchEnd retains its newly-reserved flow rather than a presentation flow.
  for (const [start, end] of [
    ['  async _bossResults() {', '\n  async _judge() {'],
    ['  async _judge() {', '\n  _fade(to, ms)'],
  ]) {
    code = method(code, start, end, source => replaceOnce(source,
      '    const resultsCurrent = () => this.match === m && G.netm === netm && G.net === net && net?.tr === room;',
      '    const presentationFlow = this._matchFlow;\n    const resultsCurrent = () => this._matchFlow === presentationFlow && this.match === m && G.netm === netm && G.net === net && net?.tr === room;',
      'result presentation operation'));
  }
  code = replaceOnce(code, '  async _warmCharacters(m) {', '  async _warmCharacters(m, flow = null) {', 'warm ownership argument');
  code = replaceOnce(code,
    "    if (m.boss) jobs.push(Promise.resolve(m.boss.model.ready).then(() => Promise.all(m.boss.warm().map((o) => G.renderer.compileAsync(o, G.camera, G.scene)))).catch((e) => console.warn('[inkwave] boss warm', e)));",
    "    if (m.boss) jobs.push(Promise.resolve(m.boss.model.ready).then(() => {\n      if (this.match !== m || (flow && !flow.current())) return;\n      return Promise.all(m.boss.warm().map((o) => G.renderer.compileAsync(o, G.camera, G.scene)));\n    }).catch((e) => console.warn('[inkwave] boss warm', e)));",
    'late boss warm');
  code = replaceOnce(code,
    "try { this.PropKit = (await import('./world/props.js')).PropKit; }",
    "try { const propRuntime = await import('./world/prop-packs.js'); this.PropKit = propRuntime.PropKit; this.preparePropPacks = propRuntime.preparePropPacks; }",
    'selected prop pack runtime entry');
  code = method(code, '  async _buildWorld(map) {', '\n  _shadowRoots()', source => {
    source = replaceOnce(source, '  async _buildWorld(map) {', '  async _buildWorld(map, flow = null) {\n    if (flow && !flow.current()) return;', 'world flow argument');
    source = replaceOnce(source, '    const scene = G.scene;', [
      '    const scene = G.scene, ownerFlow = this._matchFlow;',
      '    const world = (this._worldBuild = {});',
      '    const worldCurrent = () => this._worldBuild === world && G.scene === scene &&',
      '      (flow ? flow.current() : this._matchFlow === ownerFlow);',
      '    if (!worldCurrent()) return;',
      '    if (this.preparePropPacks && !await this.preparePropPacks(map.layout || map.id, worldCurrent)) return;',
      '    if (!worldCurrent()) return;',
    ].join('\n'), 'world transaction ownership');
    const teardown = [
      '    if (this.levelMesh) { scene.remove(this.levelMesh, this.grateMesh); this.levelMesh.geometry.dispose(); this.grateMesh?.geometry.dispose(); this.levelMat.dispose(); this.grateMat?.dispose(); }',
      '    const decorTextures = this.decor?.takeStaticTextures?.();',
      '    this.decor?.dispose?.();',
      '    if (this.stageLightmap) { this.stageLightmap.dispose(); this.stageLightmap = null; }',
      '    if (this.props) { this.props.dispose?.(); this.props = null; }',
      '    G.paint?.dispose();',
      '    this.layoutId = layoutId;',
      '    this.mapDef = map;',
    ].join('\n');
    source = replaceOnce(source, teardown, '    // Prepare the replacement detached; retain the current stage during loading.', 'defer world teardown');
    source = replaceOnce(source, '    const colliders = [];', '    const colliders = [];\n    let props = null;', 'detached props owner');
    source = replaceOnce(source, '        this.props = new this.PropKit(scene, { castShadow: true, quality: this.settings.quality });', '        props = new this.PropKit(null, { castShadow: true, quality: this.settings.quality });', 'detached props construction');
    source = replaceOnce(source, '          const r = this.props.add(it.type, it);', '          const r = props.add(it.type, it);', 'detached props colliders');
    source = replaceOnce(source, '        this.props.build();', '        props.build();', 'detached props build');
    source = replaceOnce(source, "      } catch (e) { console.error('[inkwave] props failed', e); this.props = null; }", "      } catch (e) { console.error('[inkwave] props failed', e); props?.dispose?.(); props = null; colliders.length = 0; }", 'failed detached props cleanup');
    source = replaceOnce(source,
      '    const level = (G.level = new Level(MAP_LAYOUTS[layoutId], colliders));\n    G.physics = new Physics(level);\n    const lightmap = await this._loadLightmap(level, layoutId, lightmapMetadata);',
      [
        '    let level, lightmap;',
        '    try {',
        '      level = new Level(MAP_LAYOUTS[layoutId], colliders);',
        '      lightmap = await this._loadLightmap(level, layoutId, lightmapMetadata);',
        '    } catch (e) { props?.dispose?.(); throw e; }',
        '    if (!worldCurrent()) { lightmap?.dispose?.(); props?.dispose?.(); return; }',
        teardown,
        '    this.props = props;',
        '    if (props) { props.scene = scene; scene.add(props.group); }',
        '    G.level = level;',
        '    G.physics = new Physics(level);',
      ].join('\n'), 'world commit after lightmap');
    return source;
  });
  return code;
}
