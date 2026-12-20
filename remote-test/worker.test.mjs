import assert from 'node:assert/strict';
import test from 'node:test';
import worker, {Session} from './worker.mjs';
import {protocol} from './protocol.mjs';

const secrets = {control: '1'.repeat(64), browser: '2'.repeat(64), android: '3'.repeat(64)};

test('relay requires the right role credential and admits browser origins explicitly', async () => {
  const calls = [];
  const env = {
    CONTROL_TOKEN: secrets.control, BROWSER_TOKEN: secrets.browser, ANDROID_TOKEN: secrets.android,
    BROWSER_ORIGINS: 'https://qa.example',
    SESSIONS: {getByName(room) { return {fetch(url, options) {
      calls.push({room, url, ...options});
      return new Response('test', {status: 200});
    }}; }},
  };
  const request = (role, token, origin, room = 'ipad') =>
    new Request('https://relay.example/session/' + room, {headers: {
      Origin: origin, Upgrade: 'websocket', 'Sec-WebSocket-Protocol': [protocol, role, token].join(', '),
    }});
  assert.equal((await worker.fetch(request('control', secrets.browser, 'https://qa.example'), env)).status, 403);
  assert.equal((await worker.fetch(request('browser', secrets.browser, 'https://foreign.example'), env)).status, 403);
  assert.equal((await worker.fetch(request('toString', secrets.browser, 'https://qa.example'), env)).status, 403);
  assert.equal((await worker.fetch(request('browser', secrets.browser, 'https://qa.example', 'one/two'), env)).status, 404);
  assert.equal((await worker.fetch(request('browser', secrets.browser, 'https://qa.example'), env)).status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].room, 'ipad');
  assert.deepEqual(calls[0].headers, {'X-Role': 'browser', Upgrade: 'websocket'});
});

function peer(role) {
  return {
    state: {role, generation: role + '-generation'}, readyState: 1, messages: [],
    deserializeAttachment() { return this.state; },
    serializeAttachment(value) { this.state = value; },
    send(data) { this.messages.push(JSON.parse(data)); },
    close(code) { this.closeCode = code; this.readyState = 3; },
  };
}

test('expiration clears the stuck device and old replies cannot cross controller sessions', () => {
  const control = peer('control');
  const browser = peer('browser');
  const sockets = {control: [control], browser: [browser]};
  const session = new Session({getWebSockets: role => sockets[role] ?? []});
  const id = 'a'.repeat(36);
  const request = JSON.stringify({type: 'request', id, target: 'browser', action: 'status'});
  session.webSocketMessage(control, request);
  assert.equal(browser.messages.length, 1);
  assert.equal(browser.state.id, id);
  const replacement = peer('control');
  replacement.state.generation = 'replacement';
  sockets.control = [replacement];
  session.webSocketMessage(browser, JSON.stringify({type: 'chunk', id, seq: 0, data: '{}', last: true}));
  assert.equal(replacement.messages.length, 0);
  browser.state.id = id;
  browser.state.until = Date.now() - 1;
  session.webSocketMessage(replacement, request);
  assert.equal(browser.closeCode, 4002);
  assert.equal(replacement.messages[0].type, 'failure');
});
