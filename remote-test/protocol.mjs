export const protocol = 'inkwave-remote-v1';
export const maxMessage = 96 * 1024;
export const maxResult = 8 * 1024 * 1024;
export const timeoutMs = 120_000;
export const buildPattern = /^[a-f0-9]{64}$/;
export const roomPattern = /^[a-z0-9-]{1,32}$/;
export const tokenPattern = /^[a-fA-F0-9]{64}$/;
export const keys = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft', 'KeyE', 'KeyQ'];
export const actions = {
  browser: ['status', 'prepare', 'run', 'reload', 'switch', 'logs', 'screenshot'],
  android: ['status', 'profileStart', 'profileStop', 'memory', 'heapSampleStart', 'heapSampleStop', 'screenshot', 'logs'],
};
export const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
export const errorText = error => String(error?.message ?? error).slice(0, 512);

export function endpoint(relay, room) {
  if (!roomPattern.test(room)) throw Error('Invalid room');
  const url = new URL(relay);
  const local = ['localhost', '127.0.0.1'].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash ||
      !(url.protocol === 'wss:' || (local && url.protocol === 'ws:'))) {
    throw Error('Expected WSS relay (WS is restricted to localhost)');
  }
  return new URL('/session/' + room, url).href;
}

export function credentials(role, token) {
  if (!tokenPattern.test(token)) throw Error('Expected a 64-digit hex token');
  return [protocol, role, token];
}

export function encodeResult(id, value) {
  const json = JSON.stringify(value);
  if (json.length > maxResult) throw Error('Result exceeds transfer limit');
  const frames = [];
  // JSON escaping and UTF-8 expansion must still fit inside a relay frame.
  for (let offset = 0, seq = 0; offset < json.length; offset += 12000, seq++) {
    frames.push(JSON.stringify({
      type: 'chunk', id, seq, data: json.slice(offset, offset + 12000),
      last: offset + 12000 >= json.length,
    }));
  }
  return frames;
}

export async function serve(socket, handler, signal) {
  let busy = false;
  socket.addEventListener('message', async ({data}) => {
    const msg = JSON.parse(data);
    if (msg.type !== 'request' || busy) return;
    busy = true;
    try {
      const result = await handler(msg.action, msg.args, signal);
      for (const frame of encodeResult(msg.id, result)) {
        while (socket.bufferedAmount > 192 * 1024 && socket.readyState === 1) await pause(20);
        if (socket.readyState !== 1) return;
        socket.send(frame);
      }
      if (msg.action === 'switch' || msg.action === 'reload') {
        // Follow the navigation only after the result has entered the socket.
        handler.navigate?.();
      }
    } catch (error) {
      if (socket.readyState === 1) socket.send(JSON.stringify({type: 'failure', id: msg.id, error: errorText(error)}));
    } finally {
      busy = false;
    }
  });
}
