import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { makeCard } from '../examples/card.mjs';
import { convertImages } from '../lib/images.mjs';

const png = makeCard();
const image = { type: 'image', mimeType: 'image/png', data: png.toString('base64') };
async function setup(t, minBytes = 0) {
  const directory = await mkdtemp(join(tmpdir(), 'spool-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const warnings = [];
  return { directory, minBytes, warnings, warn: (msg) => warnings.push(msg) };
}
test('returns the exact original and carries annotations and metadata', async (t) => {
  const opts = await setup(t);
  const annotated = { ...image, annotations: { audience: ['user'] }, _meta: { example: 1 } };
  const [text, saved] = await convertImages([{ type: 'text', text: 'before' }, annotated], opts);
  assert.equal(text.text, 'before');
  assert.deepEqual(saved.annotations, annotated.annotations);
  assert.deepEqual(saved._meta, annotated._meta);
  assert.equal(saved.type, 'text');
  assert.equal(saved.data, undefined);
  const receipt = JSON.parse(saved.text);
  assert.equal(receipt.bytes, png.length);
  assert.equal(receipt.sha256, createHash('sha256').update(png).digest('hex'));
  assert.equal(receipt.path, join(opts.directory, `${receipt.sha256}.png`));
  assert.deepEqual(await readFile(receipt.path), png);
});
test('simultaneous identical blocks reuse one complete file', async (t) => {
  const opts = await setup(t);
  const results = await Promise.all(Array.from({ length: 8 }, () => convertImages([image], opts)));
  assert.equal(new Set(results.map(([block]) => block.text)).size, 1);
  assert.equal((await readdir(opts.directory)).length, 1);
  assert.deepEqual(opts.warnings, []);
});
test('threshold uses decoded bytes and includes the boundary', async (t) => {
  const opts = await setup(t, png.length + 1);
  assert.equal(await convertImages([image], opts), null);
  assert.equal((await readdir(opts.directory)).length, 0);
  opts.minBytes = png.length;
  assert.ok(await convertImages([image], opts));
});
test('invalid encodings, unsupported types and mismatched signatures stay inline', async (t) => {
  const opts = await setup(t);
  const bad = { ...image, data: `${image.data}!` };
  const unsupported = { ...image, mimeType: 'image/svg+xml' };
  const mixed = await convertImages(
    [bad, unsupported, { ...image, mimeType: 'image/webp' }, image],
    opts,
  );
  assert.equal(mixed[0], bad);
  assert.equal(mixed[1], unsupported);
  assert.equal(mixed[2].type, 'image');
  assert.equal(mixed[3].type, 'text');
  assert.equal(opts.warnings.length, 2);
});
test('a conflicting file is never overwritten', async (t) => {
  const opts = await setup(t);
  const path = join(opts.directory, `${createHash('sha256').update(png).digest('hex')}.png`);
  await writeFile(path, 'keep');
  assert.equal(await convertImages([image], opts), null);
  assert.equal(await readFile(path, 'utf8'), 'keep');
  assert.equal(opts.warnings.length, 1);
});
test('recognized JPEG, GIF and WebP signatures select the matching file extension', async (t) => {
  const opts = await setup(t);
  for (const [mimeType, ext, bytes] of [
    ['image/jpeg', 'jpg', Buffer.from('ffd8ffe0', 'hex')],
    ['image/gif', 'gif', Buffer.from('GIF89a')],
    ['image/webp', 'webp', Buffer.from('RIFF0000WEBP')],
  ]) {
    const [block] = await convertImages(
      [{ type: 'image', mimeType, data: bytes.toString('base64') }],
      opts,
    );
    const receipt = JSON.parse(block.text);
    assert.ok(receipt.path.endsWith(`.${ext}`));
    assert.equal(receipt.mimeType, mimeType);
    assert.deepEqual(await readFile(receipt.path), bytes);
  }
  const invalidHeader = Buffer.from('GIF89a');
  invalidHeader[0] |= 128;
  assert.equal(
    await convertImages(
      [{ type: 'image', mimeType: 'image/gif', data: invalidHeader.toString('base64') }],
      opts,
    ),
    null,
  );
});
test('unwritable destination keeps the original result', async (t) => {
  const opts = await setup(t);
  const file = join(opts.directory, 'file');
  await writeFile(file, 'keep');
  assert.equal(await convertImages([image], { ...opts, directory: join(file, 'sub') }), null);
  assert.equal(opts.warnings.length, 1);
});
