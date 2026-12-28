import { createHash, randomUUID } from 'node:crypto';
import { link, lstat, mkdir, open, readFile, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const types = new Map([
  [
    'image/png',
    ['png', (bytes) => bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))],
  ],
  ['image/jpeg', ['jpg', (bytes) => bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255]],
  ['image/gif', ['gif', (bytes) => ['GIF87a', 'GIF89a'].includes(bytes.toString('latin1', 0, 6))]],
  [
    'image/webp',
    [
      'webp',
      (bytes) =>
        bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP',
    ],
  ],
]);

function decodedImage(data, signature) {
  const bytes = Buffer.from(data, 'base64');
  const canonical = bytes.toString('base64');
  if ((canonical !== data && canonical.replace(/=+$/, '') !== data) || !signature(bytes)) {
    throw new Error('invalid image');
  }
  return bytes;
}

async function matches(path, bytes) {
  try {
    const stat = await lstat(path);
    if (stat.isFile() && stat.size === bytes.length && (await readFile(path)).equals(bytes)) {
      return true;
    }
    throw new Error('conflicting file at receipt path');
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

async function save(directory, bytes, extension) {
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const path = resolve(directory, `${sha256}.${extension}`);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  if (!(await matches(path, bytes))) {
    const temp = join(directory, `.pending-${randomUUID()}`);
    const handle = await open(temp, 'wx', 0o600);
    try {
      try {
        await handle.writeFile(bytes);
      } finally {
        await handle.close();
      }
      try {
        await link(temp, path);
      } catch (error) {
        if (error.code !== 'EEXIST' || !(await matches(path, bytes))) throw error;
      }
    } finally {
      await unlink(temp);
    }
  }
  return { path, bytes: bytes.length, sha256 };
}

export async function convertImages(content, { directory, minBytes, warn }) {
  let converted = false;
  const blocks = [];
  for (const block of content) {
    const format = block?.type === 'image' && types.get(block.mimeType);
    if (
      format &&
      typeof block.data === 'string' &&
      Buffer.byteLength(block.data, 'base64') >= minBytes
    ) {
      try {
        const bytes = decodedImage(block.data, format[1]);
        if (bytes.length >= minBytes) {
          const receipt = await save(directory, bytes, format[0]);
          const { data, mimeType, ...metadata } = block;
          blocks.push({
            ...metadata,
            type: 'text',
            text: JSON.stringify({ mimeType, ...receipt }),
          });
          converted = true;
          continue;
        }
      } catch {
        warn('Could not store an image block. Forwarded the original inline image.');
      }
    }
    blocks.push(block);
  }
  return converted ? blocks : null;
}
