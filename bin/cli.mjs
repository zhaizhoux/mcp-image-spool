#!/usr/bin/env node
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { wrap } from '../lib/proxy.mjs';

const help = `mcp-image-spool
  wrap --dir PATH [--min-bytes N] [--tool NAME ...] -- COMMAND [ARG ...]
  demo [--dir PATH]
  entrypoint

Runs a local stdio MCP server. Images of at least 65536 decoded bytes are saved by default.
Use entrypoint to get the installed CLI path for a client launched with node.`;

function options(args, command) {
  const opts = {
    directory: undefined,
    minBytes: 65536,
    tools: new Set(),
    warn: (text) => process.stderr.write(`mcp-image-spool: ${text}\n`),
  };
  for (let i = 0; i < args.length; i += 2) {
    const flag = args[i];
    const value = args[i + 1];
    if (!value || value.startsWith('--')) throw new Error('Missing option value');
    if (flag === '--dir') opts.directory = resolve(value);
    else if (command === 'wrap' && flag === '--tool') opts.tools.add(value);
    else if (
      command === 'wrap' &&
      flag === '--min-bytes' &&
      /^\d+$/.test(value) &&
      Number.isSafeInteger(Number(value))
    )
      opts.minBytes = Number(value);
    else throw new Error('Unknown option or invalid value');
  }
  return opts;
}

async function main([command, ...args]) {
  if (!command || command === '--help' || command === '-h') {
    console.log(help);
    return 0;
  }
  if (command === 'entrypoint' && !args.length) {
    console.log(fileURLToPath(import.meta.url));
    return 0;
  }
  if (command === 'demo') {
    const { directory } = options(args, command);
    const dest = directory ?? (await mkdtemp(join(tmpdir(), 'mcp-image-spool-')));
    const { capture, serverPath } = await import('../examples/client.mjs');
    const { makeCard } = await import('../examples/card.mjs');
    const result = await capture(dest, process.execPath, [serverPath], 'capture-card');
    const receipt = JSON.parse(result.content[1].text);
    const original = makeCard();
    if (!(await readFile(receipt.path)).equals(original)) throw new Error('Demo file differs');
    const inline = { type: 'image', mimeType: 'image/png', data: original.toString('base64') };
    console.log(`Inline image block: ${Buffer.byteLength(JSON.stringify(inline))} JSON bytes`);
    console.log(
      `File receipt block: ${Buffer.byteLength(JSON.stringify(result.content[1]))} JSON bytes`,
    );
    console.log(`Verified PNG: ${receipt.bytes} bytes`);
    console.log(receipt.path);
    return 0;
  }
  if (command !== 'wrap') throw new Error('Unknown command; see --help');
  const split = args.indexOf('--');
  if (split < 0 || !args[split + 1]) throw new Error('Expected -- followed by the server command');
  const opts = options(args.slice(0, split), command);
  if (!opts.directory) throw new Error('wrap requires --dir');
  return wrap(args[split + 1], args.slice(split + 2), opts);
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  console.error(`mcp-image-spool: ${error.message}`);
  process.exitCode = 1;
}
