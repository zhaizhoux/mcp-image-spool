import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';
import { makeCard } from '../examples/card.mjs';
import { capture, cliPath, serverPath } from '../examples/client.mjs';
import { lines, router } from '../lib/proxy.mjs';

async function dir(t) {
  const path = await mkdtemp(join(tmpdir(), 'spool-io-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}
const data = makeCard().toString('base64');
const block = { type: 'image', mimeType: 'image/png', data };
function request(id, name, method = 'tools/call') {
  return JSON.stringify({ jsonrpc: '2.0', id, method, params: { name } });
}
function response(id) {
  return JSON.stringify({ jsonrpc: '2.0', id, result: { content: [block], isError: false } });
}
test('only selected in-flight calls are rewritten, even with out-of-order replies', async (t) => {
  const route = router({
    directory: await dir(t),
    minBytes: 0,
    tools: new Set(['capture']),
    warn: assert.fail,
  });
  route.request(request(1, 'capture'));
  route.request(request('1', 'other'));
  route.request(request(2, 'capture', 'resources/read'));
  assert.equal(await route.response(response('1')), response('1'));
  assert.equal(await route.response(response(2)), response(2));
  const callback = request(1, 'capture', 'sampling/createMessage');
  assert.equal(await route.response(callback), callback);
  const changed = JSON.parse(await route.response(response(1)));
  assert.equal(changed.result.content[0].type, 'text');
  assert.equal(changed.result.isError, false);
  assert.equal(await route.response(response(1)), response(1));
});
test('keeps exact numeric literals in structured content and annotations', async (t) => {
  const route = router({
    directory: await dir(t),
    minBytes: 0,
    tools: new Set(),
    warn: assert.fail,
  });
  route.request(request(0, 'capture'));
  const result = response(0).replace(
    '"content":',
    '"structuredContent":{"n":9007199254740999,"d":0.30000000000000001},"content":',
  );
  const changed = await route.response(result);
  assert.ok(
    changed.includes('"type":"text"') &&
      changed.includes('9007199254740999') &&
      changed.includes('0.30000000000000001'),
  );
});
test('errors consume the pending call; raw unrelated messages survive', async (t) => {
  const route = router({
    directory: await dir(t),
    minBytes: 0,
    tools: new Set(),
    warn: assert.fail,
  });
  route.request(request('a', 'capture'));
  const error = '{"jsonrpc":"2.0","id":"a", "error":{"code":-1,"message":"failed"}}';
  assert.equal(await route.response(error), error);
  assert.equal(await route.response(response('a')), response('a'));
});
test('transport accepts fragmented Unicode, CRLF and a final unterminated line', async () => {
  const bytes = Buffer.from('大\r\n二\nlast');
  const out = [];
  for await (const line of lines(Readable.from(Array.from(bytes, (v) => Buffer.of(v)))))
    out.push(line);
  assert.deepEqual(out, ['大\r', '二', 'last']);
});
test('transport rejects oversized frames before parsing', async () => {
  await assert.rejects(async () => {
    for await (const _ of lines(Readable.from([Buffer.alloc(20)]), 8)) assert.fail();
  }, /line limit/);
});
test('full stdio handshake yields a usable file and preserves companion text', async (t) => {
  const result = await capture(await dir(t), process.execPath, [serverPath], 'capture-card');
  assert.equal(result.content[0].text, 'RGB calibration card, 256 by 160.');
  assert.deepEqual(await readFile(JSON.parse(result.content[1].text).path), makeCard());
});
test('command exits when the child exits even with client stdin open', {
  timeout: 7000,
}, async (t) => {
  const p = spawn(
    process.execPath,
    [cliPath, 'wrap', '--dir', await dir(t), '--', process.execPath, '-e', 'process.exit(7)'],
    { stdio: 'pipe' },
  );
  t.after(() => p.kill());
  assert.equal((await once(p, 'close'))[0], 7);
});
test('a launch failure reports to stderr only', async (t) => {
  const run = spawnSync(
    process.execPath,
    [cliPath, 'wrap', '--dir', await dir(t), '--', 'missing-spool-test-executable'],
    { encoding: 'utf8', timeout: 5000 },
  );
  assert.equal(run.status, 1);
  assert.match(run.stderr, /ENOENT/);
  assert.equal(run.stdout, '');
});
test('invalid threshold or absent server command fails before startup', () => {
  for (const args of [
    ['wrap', '--dir', 'x'],
    ['wrap', '--dir', 'x', '--min-bytes', '-1', '--', 'node'],
  ]) {
    const run = spawnSync(process.execPath, [cliPath, ...args], {
      encoding: 'utf8',
      timeout: 3000,
    });
    assert.equal(run.status, 1);
    assert.equal(run.stdout, '');
  }
});
