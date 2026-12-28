import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parse } from '../../loading-cache/vendor/acorn.mjs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';

const read = (rel) => fs.readFileSync(new URL('../../../' + rel, import.meta.url), 'utf8');
const rawMain = read('inkwave-public/src/main.js');
const composedMain = adaptBuildSource('src/main.js', rawMain);

function extractMethod(source, name) {
  const ast = parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
  for (const decl of ast.body) {
    const node = decl.declaration || decl;
    if (node.type === 'ClassDeclaration') {
      const method = node.body.body.find((x) => x.key?.name === name);
      if (method) return source.slice(method.start, method.end);
    }
  }
  throw new Error(`Method not found: ${name}`);
}

function compileWarmCharacters(env) {
  const methodSource = extractMethod(composedMain, '_warmCharacters');
  const keys = Object.keys(env);
  const values = Object.values(env);
  return new Function(...keys, `return ({ ${methodSource} })._warmCharacters;`)(...values);
}

function createMockEnv(overrides = {}) {
  const events = [];
  const timers = new Map();
  let nextTimerId = 0;
  const warnings = [];
  const shadowBatch = {
    warm(ch) {
      events.push(`shadowBatch.warm:${ch.id ?? 'char'}`);
      return ch.warmAll();
    },
    flush() {
      events.push('shadowBatch.flush');
    },
  };
  const renderer = { info: { programs: [] }, compileAsync: () => Promise.resolve() };
  const G = { renderer, camera: { isCamera: true }, scene: { isScene: true } };
  const THREE = { Group: class Group {} };

  const env = {
    G,
    THREE,
    on: () => () => {},
    console: { warn: (...args) => warnings.push(args) },
    setTimeout: (fn, ms) => {
      const id = ++nextTimerId;
      timers.set(id, { fn, ms });
      return id;
    },
    clearTimeout: (id) => {
      timers.delete(id);
    },
    createCharacterShadowBatch: () => shadowBatch,
    warmFirstUseMatchPrograms: (...args) => {
      events.push('warmFirstUseMatchPrograms');
      env.calls.firstUse.push(args);
      return Promise.resolve();
    },
    warmGtaoNormalVariants: (...args) => {
      events.push('warmGtaoNormalVariants');
      env.calls.gtao.push(args);
    },
    warmMountedHeads: () => { events.push('warmMountedHeads'); },
    warmProgramLinks: (...args) => {
      events.push('warmProgramLinks');
      env.calls.links.push(args);
      return { warmed: 0, skipped: 0, stoppedReason: 'done' };
    },
    warmFirstDraws: async (...args) => {
      events.push('warmFirstDraws');
      env.calls.draws.push(args);
      return { drawn: 0, skipped: 0 };
    },
    ...overrides,
  };
  env.calls = { firstUse: [], gtao: [], links: [], draws: [] };
  const fn = compileWarmCharacters(env);
  return { fn, env, events, timers, warnings, G, THREE };
}

test('adaptBuildSource transforms src/main.js cleanly with valid ESM syntax and no duplicate anchors', () => {
  assert.notEqual(composedMain, rawMain);

  // Valid ES module syntax
  const ast = parse(composedMain, { ecmaVersion: 'latest', sourceType: 'module' });
  assert.equal(ast.type, 'Program');

  // Import anchor inserted exactly once before `import * as THREE from 'three';`
  const importLine = "import { warmFirstDraws, warmFirstUseMatchPrograms, warmGtaoNormalVariants, warmMountedHeads, warmProgramLinks } from '../patches/local-quality/match-load-shader-warm.mjs';";
  const importMatches = composedMain.split(importLine).length - 1;
  assert.equal(importMatches, 1, 'shader warm import must appear exactly once');
  const importIdx = composedMain.indexOf(importLine);
  const threeIdx = composedMain.indexOf("import * as THREE from 'three';");
  assert.ok(importIdx >= 0 && threeIdx > importIdx, 'shader warm import must precede THREE import');

  // Helper call sites in _warmCharacters appear exactly once each
  const methodSource = extractMethod(composedMain, '_warmCharacters');
  assert.equal(methodSource.split('warmFirstUseMatchPrograms(').length - 1, 1);
  assert.equal(methodSource.split('warmGtaoNormalVariants(').length - 1, 1);
  assert.equal(methodSource.split('warmProgramLinks(').length - 1, 1);
});

test('real _warmCharacters executes warmFirstUseMatchPrograms -> shadowBatch.flush -> warmGtaoNormalVariants -> warmProgramLinks in order', async () => {
  const { fn, env, events, timers, G, THREE } = createMockEnv();
  const m = {
    attract: false,
    actors: [{ character: { id: 'p1', warmAll: () => Promise.resolve() } }],
  };
  const flow = { current: () => true };
  const game = { match: m };

  await fn.call(game, m, flow);

  assert.deepEqual(events, [
    'shadowBatch.warm:p1',
    'warmFirstUseMatchPrograms',
    'shadowBatch.flush',
    'warmGtaoNormalVariants',
    'warmMountedHeads',
    'warmProgramLinks',
    'warmFirstDraws',
  ]);
  assert.deepEqual(env.calls.draws[0].slice(0, 3), [game, m, G]);
  assert.equal(env.calls.draws[0][3].budgetMs, 12000);
  assert.equal(timers.size, 0, 'warmup timeout timer is cleared on normal completion');
  assert.equal(env.calls.firstUse.length, 1);
  assert.deepEqual(env.calls.firstUse[0], [game, m, flow, G, THREE, env.on]);
  assert.equal(env.calls.gtao.length, 1);
  assert.deepEqual(env.calls.gtao[0], [game, m, flow, G]);
  assert.equal(env.calls.links.length, 1);
  assert.equal(env.calls.links[0][0], G.renderer);
  assert.equal(typeof env.calls.links[0][1]?.isCurrent, 'function');
  assert.equal(env.calls.links[0][1].isCurrent(), true);
});

test('real _warmCharacters skips warmGtaoNormalVariants and warmProgramLinks when 8s timeout fires', async () => {
  const { fn, events, timers } = createMockEnv();
  const never = new Promise(() => {});
  const m = {
    attract: false,
    actors: [{ character: { id: 'slow', warmAll: () => never } }],
  };
  const flow = { current: () => true };
  const game = { match: m };

  const pending = fn.call(game, m, flow);
  // Let microtasks run so warmFirstUseMatchPrograms starts and Promise.race registers the 8000ms timer
  await Promise.resolve();
  await Promise.resolve();

  assert.equal(timers.size, 1);
  const [{ fn: fireTimeout, ms }] = [...timers.values()];
  assert.equal(ms, 8000);
  fireTimeout();
  // A real match then waits a bounded 12 s more for the unfinished warm.
  const late = () => [...timers.values()].filter((t) => t.ms !== 8000);
  for (let i = 0; i < 20 && late().length === 0; i++) await Promise.resolve();
  assert.equal(late().length, 1, 'one bounded late-warm wait follows the 8 s cut');
  const [{ fn: fireLate, ms: lateMs }] = late();
  assert.equal(lateMs, 12000);
  fireLate();

  await pending;

  assert.equal(timers.size, 0, 'timeout timers are cleaned up after firing');
  assert.ok(events.includes('warmFirstUseMatchPrograms'));
  assert.ok(events.includes('shadowBatch.flush'));
  assert.equal(events.includes('warmGtaoNormalVariants'), false, 'GTAO sync warm must be skipped while the warm is unfinished');
  // Linking touches only programs that already exist, so it still runs: without it they link mid-match.
  assert.equal(events.filter((e) => e === 'warmProgramLinks').length, 1, 'program links still finish inside the load');
});

test('real _warmCharacters skips all shader prewarm helpers during attract mode', async () => {
  const { fn, events, timers } = createMockEnv();
  const m = {
    attract: true,
    actors: [{ character: { id: 'bot', warmAll: () => Promise.resolve() } }],
  };
  const game = { match: m };

  await fn.call(game, m, { current: () => true });

  assert.deepEqual(events, ['shadowBatch.warm:bot', 'shadowBatch.flush']);
  assert.equal(timers.size, 0);
});

test('real _warmCharacters skips post-flush sync warms when match/flow becomes stale and does not leak across rematches', async () => {
  // Stale flow cancels sync warms
  let active = true;
  let releaseChar;
  const staleRig = createMockEnv();
  const m1 = {
    attract: false,
    actors: [{ character: { id: 'c1', warmAll: () => new Promise((r) => { releaseChar = r; }) } }],
  };
  const flow1 = { current: () => active };
  const game = { match: m1 };

  const p1 = staleRig.fn.call(game, m1, flow1);
  active = false;
  releaseChar();
  await p1;

  assert.equal(staleRig.timers.size, 0);
  assert.equal(staleRig.events.includes('shadowBatch.flush'), true);
  assert.equal(staleRig.events.includes('warmGtaoNormalVariants'), false);
  assert.equal(staleRig.events.includes('warmProgramLinks'), false);
  assert.equal(staleRig.events.includes('warmFirstDraws'), false);

  // Rematch isolation + exception containment (never hang a load)
  const rematchRig = createMockEnv({
    warmFirstUseMatchPrograms: () => Promise.reject(new Error('first-use boom')),
    warmGtaoNormalVariants: () => { throw new Error('gtao boom'); },
    warmMountedHeads: () => { throw new Error('head boom'); },
    warmProgramLinks: () => { throw new Error('link boom'); },
    warmFirstDraws: () => { throw new Error('draw boom'); },
  });
  for (let i = 0; i < 3; i++) {
    const match = { attract: false, actors: [] };
    game.match = match;
    await rematchRig.fn.call(game, match, { current: () => true });
    assert.equal(rematchRig.timers.size, 0, `no timer leak on rematch ${i}`);
  }
  assert.equal(rematchRig.warnings.length, 15, 'each failing helper logs a warning without rejecting _warmCharacters');
});

test('queue-ui-input-20261029-extra.test.mjs if (jobs.length) slice contract remains intact', async () => {
  const methodSource = extractMethod(composedMain, '_warmCharacters');
  const start = methodSource.indexOf('      if (jobs.length)');
  const end = methodSource.indexOf('\n    }', start);
  assert.ok(start >= 0 && end > start, 'exact if (jobs.length) slice boundaries must remain intact');
  const snippet = methodSource.slice(start, end);
  assert.ok(snippet.includes('setTimeout(r, 8000)'));
  assert.ok(snippet.includes('clearTimeout(warmupTimer)'));

  const noop = () => {};
  for (const mode of ['resolve', 'reject', 'timeout', 'empty']) {
    const timers = new Map();
    let id = 0;
    const fn = new Function(
      'setTimeout',
      'clearTimeout',
      `return async function(jobs) {${snippet}};`,
    )(
      (cb) => { timers.set(++id, cb); return id; },
      (tid) => { timers.delete(tid); },
    );
    const jobs = mode === 'empty'
      ? []
      : [
          mode === 'resolve'
            ? Promise.resolve()
            : mode === 'reject'
              ? Promise.reject(new Error('load failed'))
              : new Promise(noop),
        ];
    const p = fn(jobs);
    if (mode === 'timeout') [...timers.values()][0]();
    if (mode === 'reject') await assert.rejects(p, /load failed/);
    else await p;
    assert.equal(timers.size, 0, `timer cleared for mode=${mode}`);
  }
});

test('scripts/build-inkwave.mjs registers match-load-shader-warm.mjs in deferredIntegrationPreloads', () => {
  const buildScript = read('scripts/build-inkwave.mjs');
  const start = buildScript.indexOf('const deferredIntegrationPreloads = new Set([');
  const end = buildScript.indexOf(']);', start);
  assert.ok(start >= 0 && end > start, 'deferredIntegrationPreloads set must exist');
  const block = buildScript.slice(start, end);
  assert.ok(
    block.includes("'patches/local-quality/match-load-shader-warm.mjs'"),
    'match-load-shader-warm.mjs must be registered in deferredIntegrationPreloads',
  );
});

test('range admission waits for the live roster upload before its first draws', async () => {
  const { fn, events, G } = createMockEnv();
  const m = { opts: { range:true }, actors: [{ weaponId:'roller' }] }, game = { match:m };
  let finish, owner;
  G.fx = { warmMatchInk(match, current) {
    assert.equal(match, m);
    owner = current;
    return new Promise(resolve => { finish = resolve; });
  } };
  const pending = fn.call(game, m, { current: () => true });
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(owner());
  assert.deepEqual(events, ['warmFirstUseMatchPrograms']);
  finish(true);
  await pending;
  assert.equal(events.at(-1), 'warmFirstDraws');
  game.match = null;
  assert.equal(owner(), false);
});
