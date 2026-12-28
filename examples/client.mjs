import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

export const cliPath = fileURLToPath(new URL('../bin/cli.mjs', import.meta.url));
export const serverPath = fileURLToPath(new URL('./server.mjs', import.meta.url));

// Minimal stdio client used by the demo and the interoperability check.
export async function capture(directory, command, args, tool, minBytes = 0) {
  const child = spawn(
    process.execPath,
    [cliPath, 'wrap', '--dir', directory, '--min-bytes', String(minBytes), '--', command, ...args],
    { windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] },
  );
  const done = new Promise((resolve) => {
    child.once('error', () => resolve(1));
    child.once('close', (code) => resolve(code));
  });
  const timer = setTimeout(() => child.kill(), 20000).unref();
  const output = createInterface({ input: child.stdout, crlfDelay: Infinity })[
    Symbol.asyncIterator
  ]();
  function send(message) {
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  }
  async function request(id, method, params) {
    send({ id, method, params });
    for (;;) {
      const line = await output.next();
      if (line.done) throw new Error('Server closed before replying');
      const reply = JSON.parse(line.value);
      if (reply.id !== id || reply.method) continue;
      if (reply.error) throw new Error(`Server rejected ${method}`);
      return reply.result;
    }
  }
  try {
    await request(1, 'initialize', {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'spool-demo', version: '0.1.0' },
    });
    send({ method: 'notifications/initialized' });
    const listing = await request(2, 'tools/list', {});
    if (!listing.tools.some((item) => item.name === tool))
      throw new Error('Demo tool not advertised');
    const result = await request(3, 'tools/call', { name: tool, arguments: {} });
    child.stdin.end();
    if ((await done) !== 0) throw new Error('Wrapper exited unsuccessfully');
    return result;
  } finally {
    clearTimeout(timer);
    if (child.exitCode === null && child.signalCode === null) child.kill();
  }
}
