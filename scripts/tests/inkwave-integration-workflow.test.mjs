import vm from 'node:vm';
import {expandTestSuiteSteps} from '../ci/run-inkwave-test-suite.mjs';
import {assertSourceSuiteCoverage} from '../ci/inkwave-source-coverage.mjs';
import {assertValidateWorkflowContract} from '../ci/inkwave-validate-contract.mjs';
import './inkwave-live-test-log.test.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const workflow = expandTestSuiteSteps(fs.readFileSync(new URL('../../.github/workflows/validate-inkwave-update.yml', import.meta.url), 'utf8'));
const weaponWorkflow = fs.readFileSync(new URL('../../.github/workflows/inkwave-main-weapons.yml', import.meta.url), 'utf8');

test('hosted apt mirror lists retain suites, signing keys and packages while switching only the stalled Azure URL', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'inkwave-apt-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'sources.list.d'));
  const files = {
    'sources.list': 'deb [signed-by=/usr/share/keyrings/ubuntu-archive-keyring.gpg] http://azure.archive.ubuntu.com/ubuntu noble main universe\n',
    'sources.list.d/ubuntu.sources': 'Types: deb\nURIs: mirror+file:/etc/apt/apt-mirrors.txt\nSuites: noble noble-updates noble-backports\nComponents: main universe\nSigned-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg\n',
    'sources.list.d/security.list': 'deb mirror+file:/etc/apt/apt-mirrors-security.txt noble-security main\n',
    'apt-mirrors.txt': 'http://azure.archive.ubuntu.com/ubuntu\thttps://archive.ubuntu.com/ubuntu\nhttps://packages.microsoft.com/ubuntu/24.04/prod\n',
    'apt-mirrors-security.txt': 'https://azure.archive.ubuntu.com/ubuntu\nhttp://security.ubuntu.com/ubuntu\n',
    'sources.list.d/foreign.list': 'deb https://foreign.invalid/azure.archive.ubuntu.com/ubuntu noble main\n',
  };
  for (const [file, text] of Object.entries(files)) fs.writeFileSync(path.join(root, file), text);
  const helper = fileURLToPath(new URL('../prepare-inkwave-ci-apt.py', import.meta.url));
  for (let i = 0; i < 2; i++) {
    const result = spawnSync('python3', [helper, root], { encoding: 'utf8', timeout: 10000 });
    assert.equal(result.status, 0, result.stderr);
    for (const [file, before] of Object.entries(files)) {
      const expected = before.replaceAll('http://azure.archive.ubuntu.com/ubuntu', 'https://archive.ubuntu.com/ubuntu').replaceAll('https://azure.archive.ubuntu.com/ubuntu', 'https://archive.ubuntu.com/ubuntu');
      assert.equal(fs.readFileSync(path.join(root, file), 'utf8'), expected, file);
    }
  }
});

// Configuration ownership checks, not a simulation of GitHub's scheduler.
function mainWeaponTriggerContract(source) {
  const trigger = /^on:\n([\s\S]*?)^permissions:/m.exec(source)?.[1];
  assert.ok(trigger, 'weapon workflow triggers must exist');
  assert.match(trigger, /^  workflow_dispatch:/m, 'manual diagnostics remain available');
  const files = [
    'patches/splatoon3/runtime/main-weapon-catalog.mjs',
    'patches/splatoon3/tests/splatana-lobe-hit-order.test.mjs',
    'patches/reliability/queue-nine-final-adapter.mjs',
    'patches/reliability/adapter.mjs',
    'patches/network-replication/queue-recovery-adapter.mjs',
    'inkwave-public/src/core/save-validation.mjs',
    'inkwave-public/src/game/actor.js', 'inkwave-public/src/net/netmatch.js',
    'inkwave-public/src/world/paint.js', 'inkwave-public/src/config.js', 'inkwave-public/src/main.js',
    'scripts/inkwave-source-composition.mjs', 'scripts/build-inkwave.mjs',
    'tests/issue-queue/critical-queue.test.mjs', '.github/workflows/inkwave-main-weapons.yml',
  ];
  const matches = (pattern, file) => new RegExp('^' + pattern.split('**').map(part =>
    part.split('*').map(text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')).join('.*') + '$').test(file);
  for (const event of ['pull_request', 'push']) {
    const block = new RegExp('^  ' + event + ':\\n((?:    .*(?:\\n|$))*)', 'm').exec(trigger)?.[1];
    assert.ok(block, event + ' must be configured');
    if (event === 'push') assert.match(block, /^    branches: \[main\]$/m, 'only pushed main runs this gate');
    const paths = [...block.matchAll(/^      - '([^']+)'$/gm)].map(row => row[1]);
    for (const file of files) assert.ok(paths.some(pattern => matches(pattern, file)), event + ': ' + file);
  }
  assert.equal((source.match(/ref: \$\{\{ github.event.pull_request.head.sha \|\| github.sha \}\}/g) || []).length, 3,
    'all three candidate checkouts keep immutable PR heads and the exact pushed main SHA');
}

test('main-weapon numerical and browser gates run on exact pushed main and relevant queued-owner changes', () => {
  mainWeaponTriggerContract(weaponWorkflow);
});
test('main-weapon trigger contract rejects missing main coverage and mutable checkout', () => {
  const push = /^  push:\n(?:    .*(?:\n|$))*/m;
  for (const mutant of [
    weaponWorkflow.replace(push, ''),
    weaponWorkflow.replace('branches: [main]', 'branches: [other]'),
    weaponWorkflow.replace(push, block => block.replace("      - 'inkwave-public/src/core/**'\n", '')),
    weaponWorkflow.replace('github.event.pull_request.head.sha || github.sha', 'github.ref'),
  ]) assert.throws(() => mainWeaponTriggerContract(mutant));
});

test('integration retains immutable source and independently rebuilt artifact identity checks', () => {
  const checkoutCount = (workflow.match(/uses: actions\/checkout@v4/g) || []).length;
  const pinnedCheckoutCount = (workflow.match(/ref: \$\{\{ env\.SOURCE_SHA \}\}/g) || []).length;
  assert.ok(checkoutCount > 0);
  assert.ok(workflow.includes("SOURCE_SHA: ${{ inputs.source_sha || github.event.pull_request.head.sha || github.sha }}"),
    "PR validation uses its immutable head, explicit dispatch takes precedence, push falls back to github.sha");
  assert.equal(pinnedCheckoutCount, checkoutCount);
  assert.ok(workflow.includes('test "$(git rev-parse HEAD)" = "$SOURCE_SHA"'));
  assert.ok(workflow.includes('node scripts/build-inkwave.mjs inkwave-public _site'));
  assert.ok(workflow.includes('tar -xf .built-site/immutable-site.tar -C .built-site'));
  assert.ok(workflow.includes("needs: build_site"));
  assert.ok(workflow.includes("assert.equal(JSON.parse(fs.readFileSync('.built-site/_site/inkwave-build.json')).contentHash,process.env.EXPECTED_CONTENT_HASH)"));
  assert.ok(workflow.includes('test "$(cat .built-site/_site-source-sha.txt)" = "$SOURCE_SHA"'));
  assert.ok(workflow.includes("assert reports['game/browser-result.json']['sourceSha']==os.environ['SOURCE_SHA']"));
});

test('parallel browser families retain every final integration acceptance surface', () => {
  assert.ok(workflow.includes('max-parallel: 7'));
  for (const suite of ['suite: active', 'suite: catalog', 'suite: ui', 'suite: responsive', 'suite: network', 'suite: range', 'suite: startup'])
    assert.ok(workflow.includes(suite), suite);
  assert.ok(workflow.includes('browsers: chromium webkit'));
  assert.ok(workflow.includes('npx playwright install --with-deps ${{ matrix.browsers }}'));
  assert.doesNotMatch(workflow,/^    needs: validate$/m);
  assertCancellationPolicy(workflow);
  for (const gate of ['browser', 'motion', 'motion-detail', 'flow-render', 'wall-render', 'motion-catalog', 'touch-layout', 'reliability', 'touch-layout-identity', 'network-browser', 'paint-mask', 'range', 'startup-browser', 'rematch-lifecycle'])
    assert.ok(workflow.includes(`node scripts/check-inkwave-${gate}.mjs`), gate);
  // The isolated wrapper keeps every original responsive case but avoids
  // accumulating 14 persistent Chromium/WebKit contexts in one process.
  assert.ok(workflow.includes('node scripts/check-inkwave-responsive-isolated.mjs --source .built-site/_site --section all'));
  const responsive = fs.readFileSync(new URL('../check-inkwave-responsive-isolated.mjs', import.meta.url), 'utf8');
  for (const engine of ['chromium', 'webkit']) assert.ok(responsive.includes(engine), engine);
  for (const viewport of ['phone-portrait', 'phone-landscape', 'small-phone', 'tablet-portrait', 'tablet-landscape', 'tablet-split', 'desktop'])
    assert.ok(responsive.includes(viewport), viewport);
  assert.match(responsive, /report\.cases\.length === 14 && report\.shards\.length === 14/);
  assert.match(responsive, /processResult\.status===0/);
  assert.match(responsive, /--cases'/);
  assert.ok(workflow.includes('scripts/check-inkwave-network-comparison.mjs'));
  assertSourceSuiteCoverage(workflow,'network');
  assert.ok(workflow.includes('patches/practice-range/tests/*.test.mjs'));
  assert.ok(workflow.includes('patches/loading-cache/tests/worker.test.mjs'));
  assert.ok(workflow.includes("REMATCH_CYCLES: ${{ inputs.deep_lifecycle == true && '10' || '3' }}"));
  assert.ok(workflow.includes('--cycles "$REMATCH_CYCLES"'));
  for (const receipt of ['responsive/responsive-result.json', 'mobile-menus/chromium/result.json',
    'mobile-menus/webkit/result.json', 'mobile-menus/webkit-resize/result.json']) {
    assert.ok(workflow.includes("'" + receipt + "'"), receipt);
  }
});

test('normal Validate runs the source startup-registration regression exactly once', () => {
  const file = 'patches/loading-cache/tests/startup-registration.test.mjs';
  const core = /^  validate_core:\n([\s\S]*?)(?=^  [a-z_]+:\n)/m.exec(workflow)?.[1];
  assert.ok(core, 'the source regression belongs to the required core job');
  const step = /^      - name: Verify loading\/cache regressions\n((?:        .*\n)+)/m.exec(core)?.[1];
  assert.ok(step, 'the core job retains its loading/cache step');
  const routes = workflow.split('\n').filter(line =>
    /^ {8,}(?:run:\s*)?node .* --test /.test(line) && line.trim().split(/\s+/).includes(file));
  assert.equal(routes.length, 1, 'one ordinary test route, not an omitted or repeated suite');
  assert.ok(step.includes(routes[0]), 'the route belongs to the loading/cache step');
  assert.doesNotMatch(step, /^        (?:if|continue-on-error):/m);
  assert.doesNotMatch(step, /INKWAVE_BUILT_SITE/, 'use the exact checkout, not the optional emitted test site');
});

test('all nested final integration source families trigger validation on PR and pushed main', () => {
  for (const pattern of [
    /patches\/movement-physics\/\*\*/g,
    /patches\/network-replication\/\*\*/g,
    /patches\/loading-cache\/\*\*/g,
    /patches\/practice-range\/\*\*/g,
    /scripts\/tests\/inkwave-\*\.mjs/g,
    /scripts\/lib\/inkwave-\*\.mjs/g,
  ]) assert.equal((workflow.match(pattern) || []).length, 2, pattern.toString());
});

test('successful browser artifacts require validated reports and source-bound suite receipts', () => {
  assert.ok(workflow.includes("assert report['status']=='passed'"));
  assert.ok(workflow.includes("report['contentHash']==build['contentHash']"));
  assert.ok(workflow.includes("'suite':suite"));
  assert.ok(workflow.includes('if: success()'));
  assert.ok(workflow.includes('name: inkwave-browser-${{ matrix.suite }}-${{ env.SOURCE_SHA }}'));
  assert.ok(workflow.includes("if suite=='network':"));
  assert.ok(workflow.includes("for name in checks: assert reports[name]['sourceSha']==os.environ['SOURCE_SHA']"));
});

test('active browser CI requires source-bound grate and painted-normal evidence from both installed engines', () => {
  const name = '      - name: Verify grate orientation and painted level normals in Chromium and WebKit';
  const start = workflow.indexOf(name), end = workflow.indexOf('      - name:', start + name.length);
  assert.ok(start > workflow.indexOf('      - name: Verify mobile post depth allocation and exact pixels'));
  const step = workflow.slice(start, end);
  assert.ok(step.includes("if: matrix.suite == 'active'"));
  for (const [browser, suffix] of [['chromium', ''], ['webkit', '-webkit']]) {
    assert.ok(step.includes('node scripts/check-inkwave-grate-normal.mjs --site .built-site/_site --source-root "$GITHUB_WORKSPACE" --source-sha "$SOURCE_SHA" --browser ' + browser + ' --evidence-dir "$CI_STORAGE/evidence/grate-normal' + suffix + '"'));
    assert.ok(workflow.includes("'grate-normal" + suffix + "/grate-normal-result.json'"));
  }
  assert.ok(workflow.includes("assert reports[name]['sourceSha']==os.environ['SOURCE_SHA'], name"));
  assert.ok(!step.includes('--executable-path'));
  const verifier = fs.readFileSync(new URL('../check-inkwave-grate-normal.mjs', import.meta.url), 'utf8');
  assert.ok(verifier.includes("browserName === 'webkit' ? undefined : process.env.CHROMIUM_PATH"));
  assert.ok(!verifier.includes("'/usr/bin/chromium'"));
  assert.ok(verifier.includes('verifyRuntimeBuild(site, sourceRoot, sourceSha)'));
});

test('ancillary paint WebGL source and emitted masks are mandatory exact-head network evidence', () => {
  assert.ok(workflow.includes('node scripts/check-inkwave-paint-mask.mjs --site .built-site/_site'));
  assert.match(workflow, /check-inkwave-paint-mask\.mjs[^\n]+--exact-source/);
  const receipts = ['paint-mask/paint-mask-result.json', 'network/network-browser-result.json',
    'network-delay/network-browser-result.json', 'combat-ceiling/combat-ceiling-browser-result.json', 'startup-clock/startup-clock-result.json'];
  const requireReceipts = source => assert.ok(source.includes("'network':[" + receipts.map(value => "'" + value + "'").join(',') + "]"));
  requireReceipts(workflow);
  for (const receipt of receipts)
    assert.throws(() => requireReceipts(workflow.replace("'" + receipt + "'", "'missing-receipt'")), undefined, receipt + ' cannot be omitted');
  const probe = fs.readFileSync(new URL('../check-inkwave-paint-mask.mjs', import.meta.url), 'utf8');
  assert.match(probe, /const ROOT = path\.resolve\(fileURLToPath\(new URL\('\.\.\/', import\.meta\.url\)\)\);/);
  const root = path.resolve(fileURLToPath(new URL('../../', import.meta.url)));
  for (const relative of ['patches/splatoon3/runtime/paint-ownership.mjs', 'patches/splatoon3/runtime/render.mjs'])
    assert.ok(path.resolve(root, relative).startsWith(root + path.sep), 'source helper requests pass the actual root containment guard');
});

test('compatibility failure preserves its primary error without a missing diagnostic upload', () => {
  assertShardEvidencePolicy(workflow);
  const runner=fs.readFileSync(new URL('../check-inkwave-patches.mjs',import.meta.url),'utf8');
  const manifest=runner.indexOf("'shard-manifest.json'");assert(manifest>runner.indexOf('checkCompatibility(SRC)'));
  assert(manifest<runner.indexOf('const turf = await runLoggedTestProcess('));assert(manifest<runner.indexOf('? await runLoggedTestProcess('));
  assert(runner.includes('sourceSha: process.env.SOURCE_SHA ?? null, shardIndex, shardCount'));
  assert(runner.includes('process.exitCode = 1'));
});

test('runtime verifier storage is prepared before runtime evidence tests and baseline checkout creation', () => {
  const prepare=workflow.indexOf('name: Prepare persistent runtime verifier fixtures');
  const tests=workflow.indexOf('name: Verify motion verifier regressions');
  assert(prepare>=0 && prepare<tests);
  assert.ok(workflow.includes('sudo chown "$(id -u):$(id -g)" "$runtime_fixtures"'));
  assert.ok(workflow.includes('test -w "$runtime_fixtures"'));
  assert(workflow.indexOf('test "$(realpath -m "$baseline_checkout")"') < workflow.indexOf('git worktree add --detach "$baseline_checkout"'));
});

test('high-quality runtime comparison is final-integration gated and preserves baseline before candidate', () => {
  assert.ok(workflow.includes('timeout-minutes: 120'));
  assert.ok(workflow.includes("github.head_ref == 'inkwave/final-nine-way-integration'"));
  assert.ok(!workflow.includes("github.head_ref == 'inkwave/integration-final-61-184-183'"));
  const before=workflow.indexOf('name: Profile runtime at immutable baseline');
  const save=workflow.indexOf('name: Preserve completed baseline runtime evidence');
  const after=workflow.indexOf('name: Profile candidate runtime and compare repeated evidence');
  assert(before>=0 && before<save && save<after);
  assert.ok(workflow.includes('inkwave-runtime-baseline-diagnostics-'));
  assert.ok(workflow.includes('always() && (failure() || cancelled())'));
  assert.ok(workflow.includes("'runtimePerformance':runtime_performance"));
});

test('range and startup evidence are distinct final acceptance receipts', () => {
  assert.ok(workflow.includes("'range':['range/range-result.json']"));
  assert.ok(workflow.includes("'startup':['startup/startup-browser-result.json']"));
  assert.ok(workflow.includes('Verify the practice range in Chromium and WebKit (desktop + phone + tablet)'));
  assert.ok(workflow.includes('Measure cold, warm, PWA restart and offline startup in Chromium'));
});

test('isolated render diagnosis cannot replace full acceptance jobs or emit passing browser receipt', () => {
  assert.ok(workflow.includes('if: inputs.diagnostic_only != true'));
  const diagnostic=workflow.slice(workflow.indexOf('  render-diagnostic:'));
  assert.ok(diagnostic.includes('if: inputs.diagnostic_only == true'));
  assert.ok(diagnostic.includes('--parity-only --quality high --verify-render'));
  assert.ok(!diagnostic.includes('ci-result.json'));
  assert.ok(!diagnostic.includes('name: inkwave-browser-'));
});


test('optional focused regressions preserve the canonical gate and publish only completed source evidence', () => {
  const focus = workflow.indexOf('name: Run requested focused source regressions');
  const canonical = workflow.indexOf('name: Verify gameplay patch compatibility and numeric contract');
  assert.ok(focus > 0 && canonical > focus);
  assert.ok(workflow.includes('run: node --experimental-vm-modules scripts/check-inkwave-patches.mjs'));
  assert.ok(workflow.includes("steps.focused_native.outcome == 'success'"));
  assert.ok(workflow.includes('FOCUSED_TESTS: ${{ inputs.focused_tests }}'));
  assert.ok(workflow.includes('FOCUSED_BASELINES: ${{ inputs.focused_baselines }}'));
  assert.ok(workflow.includes('FOCUSED_EVIDENCE_DIR: /mnt/workspace/.dev-state/agent-work/evidence/inkwave-focused-'));
});


test('worker source regressions have their pinned dependency and writable persistent storage before focused and canonical tests', () => {
  const validate=workflow.slice(workflow.indexOf('  validate_core:'),workflow.indexOf('  patch_tests:'));
  const install=validate.indexOf('name: Install pinned source regression and build tool');
  const prepare=validate.indexOf('name: Prepare persistent worker regression fixtures');
  const focus=validate.indexOf('name: Run requested focused source regressions');
  const canonical=validate.indexOf('name: Verify loading/cache regressions');
  assert(install>=0 && install<focus && prepare>=0 && prepare<focus && prepare<canonical);
  assert.equal((validate.match(/npm ci --no-audit --no-fund/g)||[]).length,1);
  assertPinnedBuildDependencies();
  const storage=validate.slice(prepare,validate.indexOf('name: Prepare persistent focused test evidence'));
  assert(!storage.includes('if:'), 'storage is required even when focused_tests is empty');
  assert(storage.indexOf('realpath -m')<storage.indexOf('sudo mkdir'));
  assert(storage.includes('sudo chown "$(id -u):$(id -g)" "$INKWAVE_TEST_SCRATCH"'));
  assert(storage.includes('test -w "$INKWAVE_TEST_SCRATCH"'));
  assert(workflow.includes('INKWAVE_TEST_SCRATCH: /mnt/workspace/.dev-state/agent-work/scratch/inkwave-worker-${{ github.run_id }}-${{ github.run_attempt }}'));
});

test('emitted material handoff is mandatory and runs only after a complete site build', () => {
  const build = workflow.indexOf('name: Verify emitted Tenacity lock and passive ownership');
  const name = 'name: Verify real emitted material handoff ownership and cancellation';
  const at = workflow.indexOf(name);
  assert.ok(build > 0 && at > 0 && at < build,
    'material ownership must be checked against the same generated production site');
  const block = workflow.slice(at, build);
  assert.ok(block.includes('INKWAVE_MATERIAL_HANDOFF_SITE: ${{ github.workspace }}/_site'));
  assert.ok(block.includes('node --experimental-vm-modules --test patches/local-quality/tests/material-handoff.test.mjs'));
  assertSourceSuiteCoverage(workflow,'quality');
});

test('emitted menu focus is mandatory in the UI shard and source-bound in its receipt', () => {
  const marker = '      - name: Verify emitted menu focus lifecycle';
  assert.equal(workflow.split(marker).length - 1, 1);
  const at = workflow.indexOf(marker), end = workflow.indexOf('\n      - name:', at + marker.length);
  const block = workflow.slice(at, end);
  assert.ok(at > workflow.indexOf('npx playwright install --with-deps ${{ matrix.browsers }}'));
  assert.ok(block.includes("if: matrix.suite == 'ui'"));
  assert.ok(block.includes('node scripts/check-inkwave-menu-focus.mjs --source .built-site/_site --evidence-dir "$CI_STORAGE/evidence/menu-focus"'));
  assert.ok(!block.includes('continue-on-error') && !block.includes('||'));
  assert.ok(workflow.includes("'ui':['menu-focus/menu-focus-result.json',"));
  assert.ok(workflow.includes("if suite=='ui': assert reports['menu-focus/menu-focus-result.json']['sourceSha']==os.environ['SOURCE_SHA']"));
});

test('all nine patch shards report into the existing required validate gate', () => {
  const core = workflow.slice(workflow.indexOf('  validate_core:'),workflow.indexOf('  patch_tests:'));
  const shards = workflow.slice(workflow.indexOf('  patch_tests:'),workflow.indexOf('  validate:'));
  const gate = workflow.slice(workflow.indexOf('  validate:'),workflow.indexOf('  browser:'));
  assert.ok(core.includes('scripts/check-inkwave-patches.mjs --quick'));
  assert.ok(shards.includes('shard: [0, 1, 2, 3, 4, 5, 6, 7, 8]'));
  assert.ok(shards.includes('max-parallel: 8'));
  const {jobs}=assertValidateWorkflowContract(workflow);
  assert.equal(jobs.patch_tests['runs-on'],"${{ (matrix.shard == 2 || matrix.shard == 8) && 'ubuntu-22.04' || 'ubuntu-latest' }}");
  assert.equal((shards.match(/shard: \[0, 1, 2, 3, 4, 5, 6, 7, 8\]/g)||[]).length,1);
  assert.ok(shards.includes("INKWAVE_TEST_SHARD_COUNT: '9'"));
  assert.ok(shards.includes("INKWAVE_TEST_ISOLATE_RAINMAKER: '1'"));
  assert.equal(jobs.patch_tests.env.INKWAVE_TEST_CONCURRENCY,"${{ (matrix.shard == 2 || matrix.shard == 8) && '1' || '2' }}",'Two dedicated VM lanes are serial; the other seven retain two processes');
  assert.ok(shards.includes('INKWAVE_TEST_SHARD_INDEX: ${{ matrix.shard }}'));
  assert.ok(shards.includes('run: node --experimental-vm-modules scripts/check-inkwave-patches.mjs'));
  assertShardEvidencePolicy(workflow);
  assertValidateWorkflowContract(workflow);
  assert.ok(gate.includes('needs: [admission_preflight, build_site, validate_core, patch_tests, circleci_offload_gate, browser, seven_claims, resource_paint_continuation]'));
  assert.ok(gate.includes('always()'));
  assert.ok(gate.includes('test "$CORE_RESULT" = success'));
  assert.ok(gate.includes('test "$PATCH_RESULT" = success'));
  assert.doesNotMatch(workflow,/^    needs: validate$/m);
});

test('emitted Bot respawn and retry regressions reuse the complete production site without replacing source coverage', () => {
  const validate = workflow.slice(workflow.indexOf('  validate_core:'), workflow.indexOf('  patch_tests:'));
  const marker = '      - name: Verify emitted Bot navigation respawn and retry state';
  assert.equal(validate.split(marker).length - 1, 1);
  const at = validate.indexOf(marker);
  const build = validate.indexOf('tar -xf immutable-site.tar');
  const receipt = validate.indexOf('git rev-parse HEAD > _site-source-sha.txt');
  assert.ok(build >= 0 && receipt > build && at > receipt, 'use the completed production build');
  const end = validate.indexOf('\n      - name:', at + marker.length);
  assert.ok(end > at);
  const block = validate.slice(at, end);
  assert.ok(block.includes('INKWAVE_BUILT_SITE: ${{ github.workspace }}/_site'));
  assert.ok(block.includes('run: node --experimental-vm-modules --test patches/local-quality/tests/bot-navigation-respawn.test.mjs'));
  assert.ok(!/^\s+(?:if|continue-on-error):/m.test(block), 'mandatory step without failure suppression');
  assert.ok(!block.includes('||') && !block.includes('--test-name-pattern'));
  assertSourceSuiteCoverage(workflow,'quality');
});


test('emitted hit-pose gate uses the built runtime and exact composed parity case', () => {
  const match = /      - name: Verify emitted hit-pose finite feet and gameplay muzzle parity\n([\s\S]*?)(?=      - (?:name:|uses:)|$)/.exec(workflow);
  assert.ok(match, 'emitted hit-pose step remains registered');
  const step = match[1];
  assert.match(step, /INKWAVE_BUILT_SITE: \$\{\{ github\.workspace \}\}\/_site/);
  assert.ok(step.includes("--test-name-pattern='^composed Actor/WeaponRunner/Projectiles keep gameplay muzzle and hitscan parity under hit presentation$'"));
  assert.ok(step.includes('patches/splatoon3/tests/issue-1097-hit-reaction.test.mjs'));
  assert.ok(!step.includes('||') && !step.includes('continue-on-error:'), 'shell cannot suppress parity failure');
  const poseTests = fs.readFileSync(new URL('../../patches/splatoon3/tests/issue-1097-hit-reaction.test.mjs', import.meta.url), 'utf8');
  assert.ok(poseTests.includes("test('composed Actor/WeaponRunner/Projectiles keep gameplay muzzle and hitscan parity under hit presentation',"), 'exact selected test must exist');
  assert.ok(!/continue-on-error:|if:/.test(step), 'the emitted parity gate is unconditional and fail-closed');
  const core = workflow.slice(workflow.indexOf('  validate_core:'), workflow.indexOf('  patch_tests:'));
  assert.ok(core.includes(match[0]), 'required validate core owns emitted parity');
  assert.ok(core.indexOf('node scripts/build-inkwave.mjs') < core.indexOf(match[0]), 'same immutable build runs first');
});


const musicStandaloneCases = [
  'streamed clock rollback still rebases playback',
  'explicit hidden/resume lifecycle still rebases a streamed track',
  'native synthesized player is not restarted by foreground scheduler gaps',
  'native synthesized player still rebases on clock rollback and hidden/resume',
  'scheduler gap does not leak a preload token into a later music toggle',
  'rollback replay remapped to another track drops primed battle',
  'stream-only BGM keeps the procedural clock parked and later synthesized music starts its normal scheduler',
];
const musicParameterizedCases = [
  ["for (const pending of [false, true]) test(", 2],
  ["for (const state of ['paused', 'ended', 'error']) test(", 3],
  ["for (const flag of ['failed', 'disposed']) test(", 2],
  ["for (const pending of [false,true]) test(", 2],
  ["for(const action of ['explicit-menu','hidden-resume','rollback']) test(", 3],
  ["for(const state of ['failed','paused','ended','error']) test(", 4],
  ["for (const oldResult of ['resolve', 'reject']) test(", 2],
];
function streamedMusicRegistrationContract(source) {
  const standalone = [...source.matchAll(/^test\('([^']+)'/gm)].map(match => match[1]);
  assert.deepEqual(standalone, musicStandaloneCases, 'all seven standalone cases remain registered');
  const groups = source.match(/^for\s*\(.* test\(/gm) || [];
  assert.deepEqual(groups, musicParameterizedCases.map(([registration]) => registration),
    'all seven parameterized groups remain registered, including both preload groups and retiring rearm');
  assert.equal(standalone.length + musicParameterizedCases.reduce((sum, [, count]) => sum + count, 0),
    25, 'seven standalone plus 2 + 3 + 2 + 2 + 3 + 4 + 2 parameterized cases');
}

test('streamed music registration contract rejects each missing standalone or parameterized group', () => {
  const source = fs.readFileSync(new URL('../../patches/local-quality/tests/music-streamed-gap.test.mjs', import.meta.url), 'utf8');
  for (const registration of [
    ...musicStandaloneCases.map(name => "test('" + name + "'"),
    ...musicParameterizedCases.map(([registration]) => registration),
  ]) {
    assert.ok(source.includes(registration), registration);
    assert.throws(() => streamedMusicRegistrationContract(source.replace(registration, '// removed registration')),
      undefined, 'missing registration must fail: ' + registration);
  }
});

test('emitted streamed music gate runs all twenty-five cases on the built runtime', () => {
  const match = /      - name: Verify emitted streamed music teardown and suspended recovery\n([\s\S]*?)(?=      - (?:name:|uses:)|$)/.exec(workflow);
  assert.ok(match, 'emitted streamed music step remains registered');
  const step = match[1];
  assert.match(step, /INKWAVE_IDLE_BUILD: \$\{\{ github\.workspace \}\}\/_site/);
  assert.ok(step.includes('run: node --experimental-vm-modules --test patches/local-quality/tests/music-streamed-gap.test.mjs'));
  assert.ok(!step.includes('--test-name-pattern') && !step.includes('||'), 'run the full file without filtering or suppressing failure');
  assert.ok(!/continue-on-error:|if:/.test(step), 'required emitted music checks are unconditional');
  assert.ok(!step.includes('final-minute'), 'source-only final-minute checks are not labelled emitted');
  const tests = fs.readFileSync(new URL('../../patches/local-quality/tests/music-streamed-gap.test.mjs', import.meta.url), 'utf8');
  streamedMusicRegistrationContract(tests);
  const core = workflow.slice(workflow.indexOf('  validate_core:'), workflow.indexOf('  patch_tests:'));
  assert.ok(core.includes(match[0]), 'required validate core owns emitted music');
  assert.ok(core.indexOf('tar -xf immutable-site.tar') >= 0 && core.indexOf('tar -xf immutable-site.tar') < core.indexOf(match[0]), 'same source-bound immutable build is verified first');
});


test('context RAF diagnostic contracts remain in the required verifier regression command', () => {
  const match = /      - name: Verify motion verifier regressions\n([\s\S]*?)(?=      - (?:name:|uses:)|$)/.exec(workflow);
  assert.ok(match, 'required verifier regression command remains present');
  const step = match[1], target = 'scripts/tests/inkwave-context-raf-diagnostics.test.mjs';
  assert.ok(step.includes('run: node --test ') && step.includes(target));
  assert.ok(!/continue-on-error:|if:|--test-name-pattern|--test-skip-pattern/.test(step) && !step.includes('||'), 'all diagnostic contracts run without suppression');
  assert.ok(fs.existsSync(new URL('../../' + target, import.meta.url)), 'registered diagnostic test exists');
  const core = workflow.slice(workflow.indexOf('  validate_core:'), workflow.indexOf('  patch_tests:'));
  assert.ok(core.includes(match[0]), 'required core owns the diagnostics contract tests');
});

// Protect the reviewed diagnostic exception without turning ordinary CI cancellation off.
function assertCancellationPolicy(source){
 const expression=source.match(/^  cancel-in-progress: \$\{\{ (.+) \}\}$/m)?.[1];
 assert.equal(expression,'!(inputs.diagnostic_only == true && (inputs.network_opening_diagnostic == true || inputs.wall_render_diagnostic == true))');
 for(const diagnostic of [false,true])for(const opening of [false,true])for(const wall of [false,true]){
  const actual=Function('inputs','return '+expression)({diagnostic_only:diagnostic,network_opening_diagnostic:opening,wall_render_diagnostic:wall});
  assert.equal(actual,!(diagnostic&&(opening||wall)));
 }
}
function assertShardEvidencePolicy(source){
 const start=source.indexOf('  patch_tests:'),end=source.indexOf('  validate:',start);assert(start>=0&&end>start);
 const shard=source.slice(start,end),upload=shard.slice(shard.indexOf('      - uses: actions/upload-artifact@v4'));
 assert(upload.startsWith('      - uses: actions/upload-artifact@v4'));
 assert(upload.includes("if: always() && hashFiles('.ci-scratch/inkwave-patches/shard-manifest.json') != ''"));
 assert(upload.includes('name: inkwave-patch-evidence-shard-${{ matrix.shard }}-${{ env.SOURCE_SHA }}'));
 assert.equal((upload.match(/if-no-files-found:/g)||[]).length,1);assert(upload.includes('if-no-files-found: error'));assert.match(upload,/^          path: \.ci-scratch\/inkwave-patches\/$/m);
 const condition=upload.match(/^        if: (.+)$/m)[1];
 // A compatibility error before the manifest skips upload; a later isolated
 // child failure with a manifest but no patch-tests.log still preserves evidence.
 for(const manifest of [false,true])for(const failure of [false,true]){
  const actual=Function('always','failure','hashFiles','return '+condition)(()=>true,()=>failure,name=>{assert.equal(name,'.ci-scratch/inkwave-patches/shard-manifest.json');return manifest?'sha':'';});
  assert.equal(actual,manifest);
 }
 const gate=source.slice(end,source.indexOf('  browser:',end));
 assert(gate.includes('test "$CORE_RESULT" = success'));assert(gate.includes('test "$PATCH_RESULT" = success'));
 assert(!shard.includes('continue-on-error: true'));

}
test('workflow policy negatives reject cancellation loss and failure-only or unbound shard evidence',()=>{
 assertCancellationPolicy(workflow);assertShardEvidencePolicy(workflow);
 for(const [from,to,check]of [
  ['!(inputs.diagnostic_only == true && (inputs.network_opening_diagnostic == true || inputs.wall_render_diagnostic == true))','true',assertCancellationPolicy],
  ['!(inputs.diagnostic_only == true && (','!(inputs.diagnostic_only == true || (',assertCancellationPolicy],
  ["if: always() && hashFiles('.ci-scratch/inkwave-patches/shard-manifest.json')", "if: failure() && hashFiles('.ci-scratch/inkwave-patches/shard-manifest.json')",assertShardEvidencePolicy],
  ["hashFiles('.ci-scratch/inkwave-patches/shard-manifest.json')", "hashFiles('.ci-scratch/inkwave-patches/patch-tests.log')",assertShardEvidencePolicy],
  ['name: inkwave-patch-evidence-shard-${{ matrix.shard }}-${{ env.SOURCE_SHA }}','name: unbound-evidence',assertShardEvidencePolicy],
  ['path: .ci-scratch/inkwave-patches/','path: .ci-scratch/inkwave-patches/patch-tests.log',assertShardEvidencePolicy],
  ['test "$PATCH_RESULT" = success','test "$PATCH_RESULT" = failure',assertShardEvidencePolicy],
  ['name: inkwave-patch-evidence-shard-','if-no-files-found: ignore\n          name: inkwave-patch-evidence-shard-',assertShardEvidencePolicy]
 ]){assert(workflow.includes(from));const mutant=workflow.replace(from,to);assert.notEqual(mutant,workflow);assert.throws(()=>check(mutant));}
});

// Validate concrete provisioning and evidence requirements. Unrelated jobs can
// evolve without reconstructing obsolete workflow bodies to satisfy old hashes.
function assertPinnedBuildDependencies() {
  const packageJSON = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  const lock = JSON.parse(fs.readFileSync(new URL('../../package-lock.json', import.meta.url), 'utf8'));
  for (const [name, version] of Object.entries({esbuild:'0.28.2', playwright:'1.62.1'})) {
    assert.equal(packageJSON.devDependencies[name], version);
    assert.equal(lock.packages[''].devDependencies[name], version);
    assert.equal(lock.packages['node_modules/' + name].version, version);
    assert.match(lock.packages['node_modules/' + name].integrity, /^sha512-/);
  }
}
function assertCoreEvidenceAndProvisioning(text) {
  const core = text.slice(text.indexOf('  validate_core:'), text.indexOf('  patch_tests:'));
  const steps = core.split(/^      - /m);
  const provision = steps.find(step => step.startsWith('name: Install pinned source regression and build tool\n'));
  assert.ok(provision);
  assert.doesNotMatch(provision, /^        (?:if|continue-on-error):|\|\|/m);
  const install = provision.indexOf('npm ci --no-audit --no-fund');
  const chromium = provision.indexOf('npx --no-install playwright install --with-deps chromium');
  assert.ok(install >= 0 && chromium > install);
  assertPinnedBuildDependencies();
  assert.ok(core.indexOf(provision) < core.indexOf('name: Run requested focused source regressions'));
  const uploads = steps.filter(step => step.startsWith('name: Retain exact emitted launch packet evidence\n'));
  assert.equal(uploads.length, 1);
  const upload = uploads[0];
  for (const line of [
    '        if: always()', '        uses: actions/upload-artifact@v4',
    '          name: inkwave-launch-packets-${{ env.SOURCE_SHA }}-${{ github.run_attempt }}',
    '          path: _site-launch-packets.json', '          if-no-files-found: error',
  ]) assert.ok(upload.includes(line), line);
  assert.doesNotMatch(upload, /continue-on-error:|\brun:/);
  const fidelity = core.indexOf('patches/network-replication/tests/tower-mine-paint-admission.test.mjs');
  assert.ok(fidelity >= 0 && fidelity < core.indexOf(upload));
  assert.doesNotMatch(core, /^\s+_site-launch-packets\.json\s*$/m);
}
test('core retains browser provisioning and source-bound launch packet evidence', () => assertCoreEvidenceAndProvisioning(workflow));
test('provisioning and evidence guards reject disabled, reordered, missing and unbound requirements', () => {
  for (const [before, after] of [
    ['npm ci --no-audit --no-fund', 'npm install --no-save esbuild@latest playwright@latest'],
    ['npx --no-install playwright install --with-deps chromium', 'true # browser omitted'],
    ['name: Install pinned source regression and build tool\n', 'name: Install pinned source regression and build tool\n        if: false\n'],
    ['name: Retain exact emitted launch packet evidence\n        if: always()', 'name: Retain exact emitted launch packet evidence\n        if: success()'],
    ['path: _site-launch-packets.json', 'path: unrelated.json'],
    ['name: inkwave-launch-packets-${{ env.SOURCE_SHA }}-${{ github.run_attempt }}', 'name: inkwave-launch-packets-unbound'],
  ]) {
    const changed = workflow.replace(before, after);
    assert.notEqual(changed, workflow);
    assert.throws(() => assertCoreEvidenceAndProvisioning(changed));
  }
});


test('pointer-lock successful-pair source and emitted tests are mandatory, isolated and source-bound',()=>{
 const check = candidate => {
  const core=candidate.slice(candidate.indexOf('  validate_core:'),candidate.indexOf('  patch_tests:'));
  const one=name=>{const marker='      - name: '+name;assert.equal(core.split(marker).length,2,'exactly one '+name);const at=core.indexOf(marker),end=core.indexOf('\n      - ',at+marker.length);return {at,body:core.slice(at,end<0?undefined:end)}};
  const source=one('Verify pointer-lock successful-pair source regressions'),emitted=one('Verify emitted pointer-lock successful-pair regressions');
  const clean='env -u TEST_FROM -u TEST_TO -u TEST_EMITTED -u INKWAVE_TEST_ROOT -u INKWAVE_TEST_ADAPTER -u INKWAVE_UPSTREAM_SOURCE -u INKWAVE_BUILT_SITE -u INKWAVE_POINTER_LOCK_SITE -u INKWAVE_ESBUILD_MODULE';
  for(const item of [source,emitted]){assert.doesNotMatch(item.body,/\n\s*(?:if:|continue-on-error:)|\|\|/);assert.ok(item.body.includes(clean),'overrides must be removed');assert.ok(item.body.includes('node scripts/tests/lock-option-recovery.test.mjs'));}
  assert.doesNotMatch(source.body,/INKWAVE_POINTER_LOCK_SITE="\$PWD\/_site"/);assert.ok(emitted.body.includes('INKWAVE_POINTER_LOCK_SITE="$PWD/_site"'));
  assert.ok(source.at>core.indexOf('Verify immutable checkout identity'));assert.ok(source.at<core.indexOf('actions/download-artifact@v4'));
  assert.ok(emitted.at>core.indexOf('test "$(cat _site-source-sha.txt)" = "$SOURCE_SHA"'));assert.ok(emitted.at>core.indexOf("EXPECTED_CONTENT_HASH='${{ needs.build_site.outputs.content_hash }}'"));
 };
 check(workflow);
 for(const broken of [workflow.replace('      - name: Verify pointer-lock successful-pair source regressions','      - name: disabled source'),workflow.replace('      - name: Verify emitted pointer-lock successful-pair regressions','      - name: disabled emitted'),workflow.replace('      - name: Verify pointer-lock successful-pair source regressions\n','      - name: Verify pointer-lock successful-pair source regressions\n        if: false\n'),workflow.replace('      - name: Verify emitted pointer-lock successful-pair regressions\n','      - name: Verify emitted pointer-lock successful-pair regressions\n        continue-on-error: true\n'),workflow.replace('env -u TEST_FROM','env'),workflow.replace('INKWAVE_POINTER_LOCK_SITE="$PWD/_site" node scripts/tests/lock-option-recovery.test.mjs','node scripts/tests/lock-option-recovery.test.mjs')])assert.throws(()=>check(broken));
});


test('pointer-lock batch supervisor rejects partial, duplicate, failed and overflow case reports',()=>{
 const src=fs.readFileSync(new URL('./lock-option-recovery.test.mjs',import.meta.url),'utf8');
 const start=src.indexOf("if (!Object.hasOwn(process.env,'TEST_FROM')) {"),end=src.indexOf('\nconst ROOT =',start);assert.ok(start>=0&&end>start);
 const program=src.slice(start,end).replaceAll('fileURLToPath(import.meta.url)',"'/repo/scripts/tests/lock-option-recovery.test.mjs'");
 const run=bad=>{
  const proc={env:{},execPath:'/node',cwd:()=>'/repo',stdout:{write(){}},stderr:{write(){}},exit(code){throw {exit:code}}};
  const spawn=(_node,_args,opts)=>{const n=Number(opts.env.TEST_FROM),count=bad==='overflow'?41:38,results=[];for(let i=n;i<Math.min(n+5,count);i++)results.push({ordinal:i,name:'case-'+i,passed:true});
   if(n===0&&bad==='missing')results.pop();if(n===0&&bad==='duplicate')results[1].name=results[0].name;if(n===0&&bad==='failed')results[0].passed=false;if(n===0&&bad==='wrong-ordinal')results[0].ordinal=6;
   const report={candidateOverride:bad==='override',sourceRoot:bad==='wrong-source'?'/other':'/repo',site:bad==='wrong-site'?'/other':null,ordinalCount:count,results};
   return {status:bad==='child-exit'&&n===0?1:0,stdout:JSON.stringify(report),stderr:''};};
  try{vm.runInNewContext(program,{process:proc,spawnSync:spawn,path,console:{error(){}}});assert.fail('supervisor must exit')}catch(e){if(!Object.hasOwn(e,'exit'))throw e;return e.exit;}
 };
 assert.equal(run('good'),0);for(const bad of ['overflow','missing','duplicate','failed','wrong-ordinal','override','wrong-source','wrong-site','child-exit'])assert.equal(run(bad),1,bad);
});
