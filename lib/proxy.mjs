import { spawn } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { convertImages } from './images.mjs';

// Split UTF-8 only after collecting a complete line, including when a multibyte
// character or the CR/LF pair lands across stream chunks.
export async function* lines(stream, limit = 64 * 1024 * 1024) {
  let parts = [];
  let length = 0;
  for await (const chunk of stream) {
    let start = 0;
    while (start < chunk.length) {
      const end = chunk.indexOf(10, start);
      const part = chunk.subarray(start, end < 0 ? chunk.length : end);
      length += part.length;
      if (length > limit) throw new Error('MCP frame exceeds the 64 MiB line limit');
      parts.push(part);
      if (end < 0) break;
      yield Buffer.concat(parts, length).toString('utf8');
      parts = [];
      length = 0;
      start = end + 1;
    }
  }
  if (length) yield Buffer.concat(parts, length).toString('utf8');
}

function message(line) {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

function trackable(id) {
  return typeof id === 'string' || Number.isSafeInteger(id);
}

export function router(options) {
  const calls = new Set();
  return {
    request(line) {
      const msg = message(line);
      if (
        msg?.jsonrpc === '2.0' &&
        msg.method === 'tools/call' &&
        trackable(msg.id) &&
        (!options.tools.size || options.tools.has(msg.params?.name))
      ) {
        calls.add(msg.id);
      }
      return line;
    },
    async response(line) {
      const msg = message(line);
      if (
        msg?.jsonrpc !== '2.0' ||
        'method' in msg ||
        !calls.delete(msg.id) ||
        !Array.isArray(msg.result?.content) ||
        !msg.result.content.some((b) => b?.type === 'image')
      ) {
        return line;
      }
      // Others' structured output can contain numeric literals that JS would round.
      const exact = JSON.parse(line, (_key, value, ctx) =>
        typeof value === 'number' ? JSON.rawJSON(ctx.source) : value,
      );
      const blocks = await convertImages(exact.result.content, options);
      if (!blocks) return line;
      exact.result.content = blocks;
      return JSON.stringify(exact);
    },
  };
}

export async function wrap(command, args, options) {
  const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
  const inbound = new AbortController();
  const route = router(options);
  let shutdownTimer;
  let eofTimer;
  function stop(signal = 'SIGTERM') {
    child.kill(signal);
    shutdownTimer ??= setTimeout(() => child.kill('SIGKILL'), 1500).unref();
  }
  const interrupt = () => stop('SIGINT');
  const terminate = () => stop();
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', terminate);
  const closed = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code, signal) => {
      inbound.abort();
      resolve(code ?? (signal === 'SIGINT' ? 130 : 1));
    });
  });
  const send = pipeline(
    process.stdin,
    async function* (source) {
      for await (const line of lines(source)) yield `${route.request(line)}\n`;
      // EOF is the client's stdio shutdown request.
      eofTimer = setTimeout(terminate, 5000).unref();
    },
    child.stdin,
    { signal: inbound.signal },
  ).catch((error) => {
    if (!['ABORT_ERR', 'EPIPE', 'ERR_STREAM_PREMATURE_CLOSE'].includes(error.code)) throw error;
  });
  const receive = pipeline(
    child.stdout,
    async function* (source) {
      for await (const line of lines(source)) yield `${await route.response(line)}\n`;
    },
    process.stdout,
    { end: false },
  );
  try {
    const [code] = await Promise.all([closed, send, receive]);
    return code;
  } catch (error) {
    stop();
    await closed.catch(() => {});
    throw error;
  } finally {
    inbound.abort();
    clearTimeout(eofTimer);
    clearTimeout(shutdownTimer);
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', terminate);
  }
}
