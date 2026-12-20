import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {buildPattern, credentials, endpoint, errorText, pause, serve} from './protocol.mjs';

const [option, connectionPath, check] = process.argv.slice(2);
let connection = {
  relay: process.env.INKWAVE_RELAY, room: process.env.INKWAVE_ROOM,
  token: process.env.INKWAVE_ANDROID_TOKEN, root: process.env.INKWAVE_QA_ROOT,
};
if (option === '--config') {
  try { connection = JSON.parse(readFileSync(connectionPath, 'utf8')); }
  catch { throw Error('接続設定を読み込めません。クラウドが表示した JSON の1行を貼り付けてください。'); }
} else if (option) throw Error('Usage: node android.mjs [--config FILE [--check]]');
const relay = endpoint(connection?.relay, connection?.room);
const protocols = credentials('android', connection.token);
const root = new URL(connection.root);
if (root.protocol !== 'https:' || (option === '--config' && !relay.startsWith('wss:')) ||
    !root.pathname.endsWith('/') || root.username || root.password || root.search || root.hash) {
  throw Error('Android setup requires an HTTPS QA root ending in / and a WSS relay');
}
if (check === '--check') process.exit(0);
const serial = process.env.ANDROID_SERIAL;
const adb = (...args) => execFileSync('adb', [...(serial ? ['-s', serial] : []), ...args],
  {encoding: 'utf8', timeout: 5000, maxBuffer: 512 * 1024}).trim();
function isQaPage(value) {
  try {
    const url = new URL(value);
    const route = url.pathname.slice(root.pathname.length).split('/');
    return url.origin === root.origin && url.pathname.startsWith(root.pathname) &&
      route.length === 2 && buildPattern.test(route[0]) && route[1] === 'qa.html';
  } catch { return false; }
}

async function openCDP(signal) {
  const port = Number(adb('forward', 'tcp:0', 'localabstract:chrome_devtools_remote'));
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('Invalid ADB forward port');
  let forwarded = true;
  const cleanup = () => {
    if (!forwarded) return;
    forwarded = false;
    try { adb('forward', '--remove', 'tcp:' + port); } catch (error) { console.error(errorText(error)); }
  };
  try { return await connectCDP(port, signal, cleanup); }
  catch (error) { cleanup(); throw error; }
}

async function connectCDP(port, signal, cleanup) {
  const response = await fetch('http://127.0.0.1:' + port + '/json/list',
    {signal: AbortSignal.any([signal, AbortSignal.timeout(5000)])});
  if (!response.ok) throw Error('Chrome CDP unavailable');
  const targets = (await response.json()).filter(target =>
    target.type === 'page' && target.webSocketDebuggerUrl && isQaPage(target.url));
  if (targets.length !== 1) throw Error('Open exactly one INKWAVE QA Chrome tab');
  const path = new URL(targets[0].webSocketDebuggerUrl).pathname;
  if (!/^\/devtools\/page\/[a-zA-Z0-9_-]+$/.test(path)) throw Error('Unexpected CDP target');
  const socket = new WebSocket('ws://127.0.0.1:' + port + path);
  const pending = new Map();
  const bound = () => socket.close();
  signal.addEventListener('abort', bound, {once: true});
  let sequence = 0, mainFrame, currentBuild;
  const logs = [];
  socket.addEventListener('message', event => {
    const msg = JSON.parse(event.data);
    if (msg.id) pending.get(msg.id)?.(msg);
    if (msg.method === 'Page.frameNavigated' && !msg.params.frame.parentId && !isQaPage(msg.params.frame.url)) socket.close();
    if (msg.method === 'Page.navigatedWithinDocument' && msg.params.frameId === mainFrame && !isQaPage(msg.params.url)) socket.close();
    if (msg.method === 'Log.entryAdded') {
      const entry = msg.params.entry;
      logs.push({level: entry.level, source: entry.source, text: String(entry.text).slice(0, 512)});
      if (logs.length > 64) logs.shift();
    }
  });
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('Chrome CDP connection timed out')), 5000);
      socket.addEventListener('open', () => { clearTimeout(timer); resolve(); }, {once: true});
      socket.addEventListener('close', () => { clearTimeout(timer); reject(Error('Chrome CDP closed')); }, {once: true});
    });
  } catch (error) { socket.close(); signal.removeEventListener('abort', bound); throw error; }
  socket.addEventListener('close', () => {
    signal.removeEventListener('abort', bound);
    for (const complete of pending.values()) complete({error: {message: 'Chrome CDP closed'}});
    cleanup();
  }, {once: true});

  async function send(method, params = {}) {
    if (socket.readyState !== 1 || signal.aborted) throw Error('Chrome CDP disconnected');
    const id = ++sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { pending.delete(id); reject(Error(method + ' timed out')); }, 12_000);
      pending.set(id, msg => {
        clearTimeout(timer);
        pending.delete(id);
        if (msg.error) reject(Error(method + ': ' + msg.error.message));
        else resolve(msg.result);
      });
      socket.send(JSON.stringify({id, method, params}));
    });
  }
  async function verifyPage() {
    const {frameTree} = await send('Page.getFrameTree');
    if (!isQaPage(frameTree.frame.url)) throw Error('Chrome navigated out of the QA build');
    mainFrame = frameTree.frame.id;
    currentBuild = new URL(frameTree.frame.url).pathname.split('/').at(-2);
  }
  try {
    await send('Page.enable');
    await verifyPage();
  } catch (error) { socket.close(); throw error; }
  return {send, verifyPage, logs, get build() { return currentBuild; }, close: () => socket.close()};
}

const session = new AbortController();
for (const event of ['SIGINT', 'SIGTERM']) process.once(event, () => session.abort());
{
  let backoff = 500;
  while (!session.signal.aborted) {
    const socket = new WebSocket(relay, protocols);
    const connection = new AbortController();
    const signal = AbortSignal.any([session.signal, connection.signal]);
    signal.addEventListener('abort', () => socket.close(), {once: true});
    let profiler, expiry, profileKind;
    const release = () => { clearTimeout(expiry); profiler?.close(); profiler = null; };
    signal.addEventListener('abort', release, {once: true});
    socket.addEventListener('open', () => { backoff = 500; console.log('Android diagnostics connected'); });
    serve(socket, async action => {
      if (action === 'profileStop' || action === 'heapSampleStop') {
        if (!profiler || profileKind !== action) throw Error('No matching active profile');
        try {
          await profiler.verifyPage();
          const {profile} = await profiler.send(action === 'profileStop' ? 'Profiler.stop' : 'HeapProfiler.stopSampling');
          await profiler.verifyPage();
          return profile;
        }
        finally { release(); }
      }
      const cdp = await openCDP(signal);
      try {
        switch (action) {
          case 'profileStart':
          case 'heapSampleStart': {
            if (profiler) throw Error('Profile already running');
            if (action === 'profileStart') {
              await cdp.send('Profiler.enable');
              await cdp.send('Profiler.setSamplingInterval', {interval: 2000});
              await cdp.send('Profiler.start');
            } else {
              await cdp.send('HeapProfiler.startSampling', {samplingInterval: 32768});
            }
            profiler = cdp;
            profileKind = action === 'profileStart' ? 'profileStop' : 'heapSampleStop';
            expiry = setTimeout(release, 55_000);
            return {started: true, samplingInterval: action === 'profileStart' ? {microseconds: 2000} : {bytes: 32768}};
          }
          case 'status': {
            const read = (...cmd) => { try { return adb('shell', ...cmd); } catch { return null; } };
            const batteryRaw = /temperature:\s*(-?\d+)/.exec(read('dumpsys', 'battery') || '')?.[1];
            const thermalRaw = /Thermal Status:\s*(\d+)/.exec(read('dumpsys', 'thermalservice') || '')?.[1];
            return {
              build: cdp.build, chrome: await cdp.send('Browser.getVersion'),
              manufacturer: read('getprop', 'ro.product.manufacturer'),
              model: read('getprop', 'ro.product.model'), androidVersion: read('getprop', 'ro.build.version.release'),
              sdk: read('getprop', 'ro.build.version.sdk'), abi: read('getprop', 'ro.product.cpu.abi'),
              batteryTemperatureC: batteryRaw === undefined ? null : Number(batteryRaw) / 10,
              thermalStatus: thermalRaw === undefined ? null : Number(thermalRaw),
            };
          }
          case 'memory': {
            let processPss = null;
            try { processPss = adb('shell', 'dumpsys', 'meminfo', 'com.android.chrome').slice(0, 24_000); } catch { /* OEM restriction */ }
            return {jsHeap: await cdp.send('Runtime.getHeapUsage'), dom: await cdp.send('Memory.getDOMCounters'), processPss};
          }
          case 'screenshot': {
            const {data} = await cdp.send('Page.captureScreenshot', {format: 'jpeg', quality: 65, fromSurface: true});
            await cdp.verifyPage();
            return {mediaType: 'image/jpeg', scope: 'chrome-page', base64: data};
          }
          case 'logs':
            await cdp.send('Log.enable');
            await pause(350);
            await cdp.verifyPage();
            return cdp.logs;
          default: throw Error('Unsupported Android action');
        }
      } finally {
        if (cdp !== profiler) cdp.close();
      }
    }, signal);
    await new Promise(resolve => socket.addEventListener('close', resolve, {once: true}));
    connection.abort();
    if (!session.signal.aborted) {
      await pause(backoff);
      backoff = Math.min(backoff * 2, 10_000);
    }
  }
}
