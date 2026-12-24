import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { transformSync } from 'esbuild';
import { parse } from '../../patches/loading-cache/vendor/acorn.mjs';
import { compactLoadingWorkerTemplate } from '../lib/inkwave-worker-compaction.mjs';
import { finalizeLoadingWorker, loadingBudget, WORKER_BUDGET_BYTES } from '../../patches/loading-cache/adapter.mjs';
import { World, makeBuild, template } from '../../patches/loading-cache/tests/worker-fixture.mjs';

const marker = '__INKWAVE_CACHE_CONFIG_VALUE__';
const unstamped = template.replace('/*__INKWAVE_CACHE_BUILD__*/ null', marker);
function stamp(config) {
  const code = compactLoadingWorkerTemplate(unstamped, transformSync);
  assert.equal(code.split(marker).length, 2, 'one complete config insertion');
  return code.replace(marker, JSON.stringify(config));
}
function configLiteral(code) {
  const ast = parse(code, { ecmaVersion: 'latest', sourceType: 'script' });
  const declaration = ast.body.find(n => n.type === 'VariableDeclaration' && n.declarations[0].id.name === 'BUILD');
  return JSON.parse(code.slice(declaration.declarations[0].init.start, declaration.declarations[0].init.end));
}

const historicalSizeTarget = 64 * 1024;
const bytes = value => Buffer.byteLength(value);
function whitespaceOnly(config) {
  return transformSync(unstamped, { loader: 'js', minifyWhitespace: true,
    minifyIdentifiers: false, minifySyntax: false, legalComments: 'inline' }).code.replace(marker, JSON.stringify(config));
}
function indexPrecache(config) {
  const ordered = Object.keys(config.assets);
  const positions = new Map(ordered.map((key, i) => [key, i]));
  return { ...config, precache: config.precache.map(key => {
    assert(positions.has(key), 'precache path is in the same complete asset map');
    return positions.get(key);
  }) };
}

test('the historical 64 KiB size target still holds for the same indexed 400-asset corpus', () => {
  const { config } = makeBuild();
  for (let i = 0; i < 398; i++) {
    const key = `patches/runtime/complete-${i}.mjs`;
    config.assets[key] = [i + 1, 'c'.repeat(64)];
    config.precache.push(key);
  }
  assert.equal(config.precache.length, 400, 'retain every input from the former size fixture');
  assert(JSON.stringify(config).length >= 57000, 'no smaller legacy input');
  assert(bytes(whitespaceOnly(config)) > historicalSizeTarget, 'legacy string paths and whitespace-only compaction exceed the historical target');
  const indexed = indexPrecache(config);
  const after = stamp(indexed);
  assert(bytes(after) <= historicalSizeTarget, 'indexed precache and local identifier compaction preserve the historical size target');
  assert(bytes(after) < bytes(whitespaceOnly(indexed)), 'identifier compaction still independently reduces the same indexed worker');
  assert(!after.includes('const SCOPE='), 'private top-level worker identifiers are compacted');
  const literal = configLiteral(after);
  assert.deepEqual(literal, indexed, 'all assets, hashes and index identities remain literal');
  assert.deepEqual(literal.precache.map(i => Object.keys(literal.assets)[i]), config.precache, 'no precache dependency is dropped or reordered');
});

test('production finalizer accepts a near-limit complete manifest, rejects oversize, and preserves every receipt', t => {
  const budget = loadingBudget();
  assert.equal(budget.mode, 'production');
  assert.equal(WORKER_BUDGET_BYTES, 192 * 1024, 'do not raise the production worker ceiling');
  assert.equal(budget.worker, WORKER_BUDGET_BYTES);
  const compact = code => compactLoadingWorkerTemplate(code, transformSync);
  const create = (extra, prefix) => {
    const initial = makeBuild();
    const bodies = { ...initial.bodies };
    for (let i = 0; i < extra; i++) bodies[`patches/runtime/complete-${i}.mjs`] = `export const fixture = ${i};\n`;
    const build = makeBuild(initial.config.revision, bodies);
    build.config.precache.reverse();
    const { assets, precache, declaredBytes, revision } = build.config;
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    fs.writeFileSync(path.join(directory, 'index.html'), build.index);
    const plan = { assets, precache, assetBytes: declaredBytes - build.index.length,
      precacheBytes: declaredBytes - build.index.length, budget };
    return { directory, revision, plan, expected: indexPrecache(build.config) };
  };
  const accepted = create(1648, 'inkwave-compact-fit-');
  const result = finalizeLoadingWorker(accepted.directory, accepted.revision, accepted.plan, compact);
  const code = fs.readFileSync(path.join(accepted.directory, 'sw.js'), 'utf8');
  assert.equal(result.workerBytes, bytes(code));
  assert(result.workerBytes >= budget.worker - 4096 && result.workerBytes <= budget.worker, 'test the existing production ceiling with little slack');
  assert(bytes(whitespaceOnly(accepted.expected)) > budget.worker, 'whitespace-only compaction does not fit that exact complete manifest');
  assert.deepEqual(configLiteral(code), accepted.expected);

  const rejected = create(1700, 'inkwave-compact-over-');
  assert(bytes(stamp(rejected.expected)) > budget.worker, 'even compacted oversized input crosses the existing bound');
  assert.throws(() => finalizeLoadingWorker(rejected.directory, rejected.revision, rejected.plan, compact), /worker exceeds .* declared budget/);
  assert(!fs.existsSync(path.join(rejected.directory, 'sw.js')), 'oversize worker is not emitted');
});

test('compacted real worker retains revision install, offline replay and integrity rejection', async () => {
  const build = makeBuild(), world = new World();
  world.serve(build);
  const worker = world.worker(build, stamp(build.config));
  await worker.install(); await worker.activate();
  world.offline = true;
  const result = await worker.request(`_versions/${build.config.revision}/src/main.js`);
  assert.equal(await result.response.text(), build.bodies['src/main.js']);
  assert.equal(worker.counts.skipWaiting, 0);
  assert.deepEqual(configLiteral(stamp(build.config)), build.config);
  const corrupt = new World(); corrupt.serve(build);
  corrupt.route(`_versions/${build.config.revision}/src/main.js`, 'tampered');
  await assert.rejects(corrupt.worker(build, stamp(build.config)).install());
});

test('worker compaction rejects missing or duplicated BUILD insertion bindings', () => {
  assert.throws(() => compactLoadingWorkerTemplate(unstamped.replace('const BUILD =', 'const LOST ='), transformSync), /BUILD binding/);
  assert.throws(() => compactLoadingWorkerTemplate(unstamped + '\nconst BUILD=__INKWAVE_CACHE_CONFIG_VALUE__;', transformSync), /BUILD binding/);
});
