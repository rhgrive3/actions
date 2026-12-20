import {execFileSync} from 'node:child_process';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {fileURLToPath} from 'node:url';
import {analyzeCpuProfile} from '../scripts/analyze-inkwave-cpu-profile.mjs';
import {actions, buildPattern, credentials, endpoint, maxResult, pause, timeoutMs} from './protocol.mjs';

const read = file => JSON.parse(readFileSync(file, 'utf8'));
const write = (file, value) => writeFileSync(file, JSON.stringify(value, null, 2) + '\n', {flag: 'wx'});
const here = fileURLToPath(new URL('.', import.meta.url));
const command = process.argv[2];
const args = process.argv.slice(3);

function qaRoot() {
  const root = new URL(process.env.INKWAVE_QA_ROOT);
  if (!(root.protocol === 'https:' || (root.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(root.hostname))) ||
      !root.pathname.endsWith('/') || root.search || root.hash || root.username || root.password) throw Error('Invalid QA root');
  return root;
}

async function selectedBuild(value) {
  if (value === 'latest') {
    const pointer = new URL('latest-qa.json', qaRoot());
    pointer.searchParams.set('refresh', crypto.randomUUID());
    const response = await fetch(pointer, {cache: 'no-store', signal: AbortSignal.timeout(5000)});
    if (!response.ok) throw Error('Latest build pointer unavailable');
    value = (await response.json()).build;
  }
  if (!buildPattern.test(value)) throw Error('Expected a build ID or latest');
  return value;
}

async function controller() {
  const socket = new WebSocket(endpoint(process.env.INKWAVE_RELAY, process.env.INKWAVE_ROOM),
    credentials('control', process.env.INKWAVE_CONTROL_TOKEN));
  await new Promise((done, fail) => {
    const timer = setTimeout(() => { socket.close(); fail(Error('Relay connection timed out')); }, 7000);
    socket.addEventListener('open', () => { clearTimeout(timer); done(); }, {once: true});
    socket.addEventListener('close', () => { clearTimeout(timer); fail(Error('Relay closed or control authentication failed')); }, {once: true});
  });
  let current;
  socket.addEventListener('close', () => current?.finish(Error('Controller disconnected')));
  socket.addEventListener('message', ({data}) => {
    const msg = JSON.parse(data);
    if (msg.id !== current?.id) return;
    if (msg.type === 'failure') { current.finish(Error(msg.error)); return; }
    if (msg.type !== 'chunk' || msg.seq !== current.parts.length || typeof msg.data !== 'string') {
      current.finish(Error('Invalid response sequence'));
      return;
    }
    current.size += msg.data.length;
    if (current.size > maxResult) { current.finish(Error('Response exceeded limit')); return; }
    current.parts.push(msg.data);
    if (msg.last) {
      try { current.finish(null, JSON.parse(current.parts.join(''))); }
      catch (error) { current?.finish(error); }
    }
  });
  const request = (target, action, args = {}) => {
    if (current || socket.readyState !== 1 || !actions[target]?.includes(action)) throw Error('Invalid or overlapping request');
    if (JSON.stringify(args).length > 7500) throw Error('Arguments exceed request limit');
    return new Promise((done, fail) => {
      const id = crypto.randomUUID();
      const timer = setTimeout(() => current.finish(Error(action + ' timed out')), timeoutMs + 1000);
      current = {id, size: 0, parts: [], finish(error, result) {
        clearTimeout(timer);
        current = null;
        if (error) fail(error); else done(result);
      }};
      socket.send(JSON.stringify({type: 'request', id, target, action, args}));
    });
  };
  return {request, close: () => socket.close()};
}

async function waitBrowser(request, expected, previousBoot) {
  const until = Date.now() + 115_000;
  while (Date.now() < until) {
    try {
      const status = await request('browser', 'status');
      if (status.ready && status.visible && status.boot !== previousBoot && (!expected || status.build === expected)) return status;
    } catch (error) {
      if (!/Device offline|Device disconnected|Device busy|Device reconnecting/.test(error.message)) throw error;
    }
    await pause(1000);
  }
  throw Error('Expected ready browser did not connect');
}

async function switchBuild(request, build) {
  build = await selectedBuild(build);
  const current = await waitBrowser(request);
  if (current.build !== build) {
    await request('browser', 'switch', {build});
    return waitBrowser(request, build);
  }
  return current;
}

async function trial(request, scenario, dir, options) {
  mkdirSync(dir, {recursive: true});
  let status = await request('browser', 'status');
  if (status.audioRequired && status.audioState !== 'running') {
    console.error('Tap “Tap to enable QA audio” in the foreground QA tab. Waiting up to 45 seconds.');
    const until = Date.now() + 45_000;
    while (status.audioState !== 'running' && Date.now() < until) {
      await pause(500);
      status = await request('browser', 'status');
    }
    if (status.audioState !== 'running') throw Error('QA audio activation timed out');
  }
  const prepared = await request('browser', 'prepare', scenario.match);
  if (options.android && !/Android.*Chrome\//.test(prepared.environment.userAgent)) {
    throw Error('Run Android diagnostics in a room with an Android Chrome QA tab');
  }
  const deviceBefore = options.android ? await request('android', 'status') : null;
  if (deviceBefore && deviceBefore.build !== prepared.build) throw Error('Android diagnostic build differs from the test browser');
  const kind = options.profile;
  if (kind) await request('android', kind === 'cpu' ? 'profileStart' : 'heapSampleStart');
  let result, profile;
  try {
    result = await request('browser', 'run', {...scenario.input, ...(options.detail === undefined ? {} : {detail: options.detail})});
    if (result.build !== prepared.build || result.boot !== prepared.boot) throw Error('Browser restarted during the run');
    write(join(dir, 'run.json'), {...result, deviceBefore});
  } finally {
    if (kind) {
      profile = await request('android', kind === 'cpu' ? 'profileStop' : 'heapSampleStop');
      write(join(dir, kind === 'cpu' ? 'android.cpuprofile' : 'android.heapprofile'), profile);
    }
  }
  if (kind === 'cpu') {
    const nodes = profile.nodes.map(node => ({...node, callFrame: {...node.callFrame,
      url: node.callFrame.url.replace(/(https?:\/\/[^/]+).*?(\/_versions\/[a-f0-9]{64}\/)/, '$1$2')}}));
    write(join(dir, 'android-cpu-summary.json'), analyzeCpuProfile({...profile, nodes}));
  }
  if (options.capture) {
    const shot = await request(options.android ? 'android' : 'browser', 'screenshot');
    writeFileSync(join(dir, 'screenshot.jpg'), Buffer.from(shot.base64, 'base64'), {flag: 'wx'});
  }
  const browserLogs = await request('browser', 'logs');
  const evidence = {prepared, browserLogs};
  if (options.android) {
    evidence.deviceAfter = await request('android', 'status');
    evidence.chromeMemory = await request('android', 'memory');
    if (options.capture) evidence.chromeLogs = await request('android', 'logs');
  }
  write(join(dir, 'evidence.json'), evidence);
  if (!result.checks.passed || result.errorCount) throw Error('Scenario assertions or runtime errors failed the run. Evidence: ' + dir);
  return {...result, deviceBefore};
}

function compare(a, b, overhead = false) {
  const platform = run => {
    const device = run.deviceBefore;
    return device && {model: device.model, manufacturer: device.manufacturer, androidVersion: device.androidVersion, chrome: device.chrome.product};
  };
  if (!isDeepStrictEqual(platform(a), platform(b))) throw Error('Android device conditions differ');
  const comparable = run => ({
    config: run.config, scenario: {...run.scenario, ...(overhead ? {detail: false} : {})}, environment: run.environment,
  });
  if (!isDeepStrictEqual(comparable(a), comparable(b))) throw Error('Run conditions differ');
  if (!a.checks.passed || !b.checks.passed) throw Error('Cannot compare failed runs');
  const oldP95 = a.metrics.renderFrameMs.p95, newP95 = b.metrics.renderFrameMs.p95;
  if (!(oldP95 > 0 && newP95 > 0)) throw Error('Unavailable p95 frame time');
  const gpuA = a.metrics.gpuRenderMs?.p95 ?? null, gpuB = b.metrics.gpuRenderMs?.p95 ?? null;
  return {baseline: a.build, candidate: b.build, baselineP95Ms: oldP95, candidateP95Ms: newP95,
    p95ChangePct: (newP95 / oldP95 - 1) * 100, fpsChangePct: (b.metrics.renderFps / a.metrics.renderFps - 1) * 100,
    gpuP95ChangeMs: gpuA === null || gpuB === null ? null : gpuB - gpuA,
    baselineScale: a.metrics.scale, candidateScale: b.metrics.scale,
    scaleMatched: isDeepStrictEqual(a.metrics.scale, b.metrics.scale),
    batteryTemperatureC: [a.deviceBefore?.batteryTemperatureC ?? null, b.deviceBefore?.batteryTemperatureC ?? null],
    candidateCpuHotScopes: Object.entries(b.metrics.cpuScopeWallMs ?? {}).filter(([, value]) => value)
      .sort(([, x], [, y]) => y.mean - x.mean).map(([name, value]) => ({name, meanWallMs: value.mean})),
  };
}

async function paired(request, scenario, output, options, baseline, candidate, repeat, overhead = false) {
  if (!Number.isInteger(repeat) || repeat < 2 || repeat > 10) throw Error('Repeat count must be 2–10');
  const pairs = [];
  const make = async (label, build, i) => {
    await switchBuild(request, build);
    return trial(request, scenario, join(output, String(i + 1), label),
      {...options, capture: false, detail: overhead ? label === 'candidate' : options.detail});
  };
  for (let i = 0; i < repeat; i++) {
    let a, b;
    if (i % 2) { b = await make('candidate', candidate, i); a = await make('baseline', baseline, i); }
    else { a = await make('baseline', baseline, i); b = await make('candidate', candidate, i); }
    pairs.push(compare(a, b, overhead));
  }
  const changes = pairs.map(pair => pair.p95ChangePct).sort((a, b) => a - b);
  const mid = Math.floor(changes.length / 2);
  const medianP95ChangePct = changes.length % 2 ? changes[mid] : (changes[mid - 1] + changes[mid]) / 2;
  const summary = {overhead, pairs, medianP95ChangePct, rangeP95ChangePct: [changes[0], changes.at(-1)],
    scaleMatched: pairs.every(pair => pair.scaleMatched)};
  write(join(output, 'comparison.json'), summary);
  return summary;
}

function localHook(command, workspace, extra) {
  if (!Array.isArray(command) || !command.length || !command.every(part => typeof part === 'string')) {
    throw Error('Local hook must be a nonempty argv array');
  }
  execFileSync(command[0], command.slice(1), {cwd: workspace, env: {...process.env, ...extra}, stdio: 'inherit', timeout: 15 * 60_000});
}

async function iterate(request, plan, output) {
  const {workspace, scenario: scenarioPath, baseline, fixer, publisher, rounds = 3, repeat = 3, minGainPct = 3} = plan;
  if (!Number.isInteger(rounds) || rounds < 1 || rounds > 6 ||
      !Number.isFinite(minGainPct) || minGainPct < 0 || minGainPct > 100) throw Error('Invalid iteration bounds');
  const cwd = resolve(workspace);
  const scenario = read(resolve(scenarioPath));
  let best = await selectedBuild(baseline);
  const progress = [];
  await switchBuild(request, best);
  const diagnostic = join(output, 'baseline-diagnostic');
  await trial(request, scenario, diagnostic, {
    detail: true, android: Boolean(plan.android), profile: plan.android ? 'cpu' : null, capture: true,
  });
  let priorReport = join(diagnostic, 'run.json');
  for (let i = 1; i <= rounds; i++) {
    const dir = join(output, String(i));
    mkdirSync(dir, {recursive: true});
    localHook(fixer, cwd, {INKWAVE_ITERATION: String(i), INKWAVE_PRIOR_REPORT: priorReport, INKWAVE_BEST_BUILD: best,
      INKWAVE_BASELINE_DIAGNOSTIC: diagnostic,
      INKWAVE_PRIOR_DIAGNOSTIC: i === 1 ? diagnostic : join(output, String(i - 1), 'diagnostic')});
    const artifacts = resolve(output, 'builds');
    const buildScript = join(cwd, 'remote-test', 'build.mjs');
    const {build, path} = JSON.parse(execFileSync(process.execPath, [buildScript, artifacts], {cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 2]}));
    if (build === best) break;
    localHook(publisher, cwd, {INKWAVE_BUILD: build, INKWAVE_BUILD_DIR: path});
    const report = await paired(request, scenario, dir, {android: Boolean(plan.android), detail: false}, best, build, repeat);
    priorReport = join(dir, 'comparison.json');
    await switchBuild(request, build);
    await trial(request, scenario, join(dir, 'diagnostic'), {
      detail: true, android: Boolean(plan.android), profile: plan.android ? 'cpu' : null, capture: true,
    });
    const accepted = report.scaleMatched && report.rangeP95ChangePct[1] <= -minGainPct;
    progress.push({build, accepted, priorReport});
    if (accepted) best = build;
    write(join(dir, 'decision.json'), {best, accepted, report: priorReport});
  }
  await switchBuild(request, best);
  return {best, progress};
}

async function main() {
  if (command === 'url' || command === 'android-setup') {
    const root = qaRoot();
    const {INKWAVE_RELAY: relay, INKWAVE_ROOM: room, INKWAVE_ANDROID_TOKEN: token} = process.env;
    if (command === 'android-setup') {
      if (root.protocol !== 'https:' || new URL(relay).protocol !== 'wss:') throw Error('Android setup requires HTTPS and WSS');
      credentials('android', token);
    }
    const page = new URL(await selectedBuild(args[0] ?? (command === 'android-setup' ? 'latest' : undefined)) + '/qa.html', root);
    endpoint(process.env.INKWAVE_RELAY, process.env.INKWAVE_ROOM);
    credentials('browser', process.env.INKWAVE_BROWSER_TOKEN);
    page.hash = new URLSearchParams({relay: process.env.INKWAVE_RELAY, room: process.env.INKWAVE_ROOM,
      token: process.env.INKWAVE_BROWSER_TOKEN}).toString();
    if (command === 'android-setup') {
      console.log('Android の Chrome で開く URL');
      console.log(page.href);
      console.log('Termux の「接続設定」に貼り付ける1行');
      console.log(JSON.stringify({relay, room, token, root: root.href}));
    } else console.log(page.href);
    return;
  }
  if (command === 'compare') { console.log(JSON.stringify(compare(read(args[0]), read(args[1])), null, 2)); return; }
  if (!['status', 'switch', 'reload', 'run', 'ab', 'overhead', 'iterate'].includes(command)) {
    throw Error('Commands: url BUILD | android-setup [BUILD] | status [android] | switch BUILD | reload | run SCENARIO OUT [android|cpu|heap] | ab SCENARIO OUT BASE CANDIDATE [REPEAT] [android] | overhead SCENARIO OUT BUILD [REPEAT] [android] | compare A B | iterate PLAN OUT');
  }
  const client = await controller();
  const {request} = client;
  let result;
  try {
    switch (command) {
      case 'status': result = await request(args[0] === 'android' ? 'android' : 'browser', 'status'); break;
      case 'switch': result = await switchBuild(request, args[0]); break;
      case 'reload': {
        const {build, boot} = await waitBrowser(request);
        await request('browser', 'reload');
        await pause(1200);
        result = await waitBrowser(request, build, boot);
        break;
      }
      case 'run': {
        if (args[2] && !['android', 'cpu', 'heap'].includes(args[2])) throw Error('Invalid diagnostic mode');
        await waitBrowser(request);
        result = await trial(request, read(args[0]), resolve(args[1]),
          {android: Boolean(args[2]), profile: args[2] === 'android' ? null : args[2], capture: true});
        break;
      }
      case 'ab':
      case 'overhead': {
        const overhead = command === 'overhead';
        const diagnostics = args[overhead ? 4 : 5];
        if (diagnostics && diagnostics !== 'android') throw Error('Expected optional android argument');
        const baseline = await selectedBuild(args[2]);
        const candidate = overhead ? baseline : await selectedBuild(args[3]);
        result = await paired(request, read(args[0]), resolve(args[1]), {android: diagnostics === 'android'}, baseline,
          candidate, Number(args[overhead ? 3 : 4] ?? 3), overhead);
        break;
      }
      case 'iterate': result = await iterate(request, read(args[0]), resolve(args[1])); break;
    }
  } finally { client.close(); }
  console.log(JSON.stringify(result, null, 2));
}

await main();
