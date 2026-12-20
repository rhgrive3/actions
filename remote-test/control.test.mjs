import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {createServer} from 'node:http';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';

test('latest lookup bypasses the cached bare pointer and observes a changed deployment', async t => {
  const stale = 'a'.repeat(64);
  let latest = 'b'.repeat(64);
  const queries = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname !== '/nested/qa/latest-qa.json') {
      res.writeHead(404).end();
      return;
    }
    const query = url.searchParams.get('refresh');
    queries.push(query);
    res.setHeader('Cache-Control', query ? 'no-store' : 'public, max-age=86400');
    res.end(JSON.stringify({build: query ? latest : stale}));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  const urlLatest = async () => {
    const {stdout} = await promisify(execFile)(process.execPath,
      [fileURLToPath(new URL('control.mjs', import.meta.url)), 'url', 'latest'], {
        env: {...process.env, INKWAVE_QA_ROOT: origin + '/nested/qa/', INKWAVE_RELAY: 'ws://127.0.0.1',
          INKWAVE_ROOM: 'test', INKWAVE_BROWSER_TOKEN: '1'.repeat(64)},
      });
    return new URL(stdout.trim()).pathname;
  };
  assert.equal(await urlLatest(), '/nested/qa/' + latest + '/qa.html');
  latest = 'c'.repeat(64);
  assert.equal(await urlLatest(), '/nested/qa/' + latest + '/qa.html');
  assert.ok(queries.every(Boolean));
  assert.notEqual(queries[0], queries[1]);
});
