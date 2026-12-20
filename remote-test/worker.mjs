import {actions, maxMessage, protocol, roomPattern, timeoutMs, tokenPattern} from './protocol.mjs';

const bindings = {control: 'CONTROL_TOKEN', browser: 'BROWSER_TOKEN', android: 'ANDROID_TOKEN'};
const headers = {'Cache-Control': 'no-store'};
const reply = (status, message) => new Response(message, {status, headers});

export default {
  async fetch(request, env) {
    const room = new URL(request.url).pathname.split('/').slice(2).join('/');
    if (!new URL(request.url).pathname.startsWith('/session/') || !roomPattern.test(room)) return reply(404, 'Unknown route');
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return reply(426, 'WebSocket required');
    const [version, role, supplied, extra] = (request.headers.get('Sec-WebSocket-Protocol') || '').split(',').map(v => v.trim());
    const authorized = Object.hasOwn(bindings, role) && env[bindings[role]];
    const secrets = Object.values(bindings).map(key => env[key]);
    if (!secrets.every(secret => tokenPattern.test(secret)) || new Set(secrets).size !== secrets.length) {
      return reply(503, 'Relay credentials are missing or invalid');
    }
    if (version !== protocol || !authorized || supplied !== authorized || extra !== undefined) return reply(403, 'Forbidden');
    if (role === 'browser' && !String(env.BROWSER_ORIGINS || '').split(',').map(s => s.trim()).includes(request.headers.get('Origin'))) {
      return reply(403, 'Origin not allowed');
    }
    return env.SESSIONS.getByName(room).fetch('https://relay.internal/', {headers: {'X-Role': role, Upgrade: 'websocket'}});
  },
};

export class Session {
  constructor(ctx) {
    this.ctx = ctx;
  }

  peer(role) {
    return this.ctx.getWebSockets(role).find(socket => socket.readyState === 1);
  }

  async fetch(request) {
    const role = request.headers.get('X-Role');
    if (!Object.hasOwn(bindings, role)) return reply(403, 'Invalid role');
    if (this.peer(role)) return reply(409, 'Role already connected');
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1], [role]);
    pair[1].serializeAttachment({role, generation: crypto.randomUUID()});
    return new Response(null, {status: 101, webSocket: pair[0], headers: {'Sec-WebSocket-Protocol': protocol}});
  }

  webSocketMessage(socket, data) {
    if (typeof data !== 'string' || data.length > maxMessage || new TextEncoder().encode(data).length > maxMessage) {
      socket.close(1009, 'Message limit');
      return;
    }
    const state = socket.deserializeAttachment();
    let msg;
    try { msg = JSON.parse(data); } catch { socket.close(1007, 'JSON required'); return; }
    if (!msg || typeof msg !== 'object') return;
    if (state.role === 'control') {
      if (msg.type !== 'request' || !/^[a-f0-9-]{36}$/.test(msg.id) ||
          !Object.hasOwn(actions, msg.target) || !actions[msg.target].includes(msg.action) ||
          data.length > 8192) return;
      const target = this.peer(msg.target);
      const previous = target?.deserializeAttachment();
      if (previous?.id && previous.until < Date.now()) {
        target.close(4002, 'Request expired');
        socket.send(JSON.stringify({type: 'failure', id: msg.id, error: 'Device reconnecting after expired request'}));
        return;
      }
      if (!target || previous.id) {
        socket.send(JSON.stringify({type: 'failure', id: msg.id, error: target ? 'Device busy' : 'Device offline'}));
        return;
      }
      target.serializeAttachment({...previous, id: msg.id, until: Date.now() + timeoutMs, seq: 0, controller: state.generation});
      target.send(data);
      return;
    }
    if (msg.id !== state.id || !state.id) return;
    const controller = this.peer('control');
    if (msg.type === 'failure' || (msg.type === 'chunk' && msg.seq === state.seq && typeof msg.data === 'string')) {
      if (state.seq >= 700) { socket.close(1009, 'Result limit'); return; }
      if (state.until >= Date.now() && controller?.deserializeAttachment().generation === state.controller) controller.send(data);
      if (msg.type === 'failure' || msg.last === true) socket.serializeAttachment({...state, id: null});
      else socket.serializeAttachment({...state, seq: state.seq + 1});
    }
  }

  webSocketClose(socket, code) {
    const state = socket.deserializeAttachment();
    if (state?.role === 'control') {
      for (const role of Object.keys(actions)) {
        const peer = this.peer(role);
        // Abort any work tied to this controller, including a two-part CDP profile.
        const peerState = peer?.deserializeAttachment();
        if (peerState?.controller === state.generation && (peerState.id || role === 'android')) {
          peer.close(4001, 'Controller disconnected');
        }
      }
    } else if (state?.id) {
      const controller = this.peer('control');
      if (controller?.deserializeAttachment().generation === state.controller) {
        controller.send(JSON.stringify({type: 'failure', id: state.id, error: 'Device disconnected'}));
      }
    }
    if (socket.readyState < 3) socket.close(code >= 1000 && code <= 1014 && ![1004, 1005, 1006].includes(code) ? code : 1000);
  }

  webSocketError(socket) {
    socket.close(1011, 'Relay socket error');
  }
}
