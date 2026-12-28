import { createInterface } from 'node:readline';
import { makeCard } from './card.mjs';

const tool = {
  name: 'capture-card',
  description: 'Render an RGB calibration card.',
  inputSchema: { type: 'object' },
};
for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  const msg = JSON.parse(line);
  if (!Object.hasOwn(msg, 'id')) continue;
  const envelope = { jsonrpc: '2.0', id: msg.id };
  switch (msg.method) {
    case 'initialize':
      envelope.result = {
        protocolVersion: '2025-11-25',
        capabilities: { tools: {} },
        serverInfo: { name: 'calibration-card', version: '1.0.0' },
      };
      break;
    case 'tools/list':
      envelope.result = { tools: [tool] };
      break;
    case 'tools/call':
      if (msg.params?.name === tool.name) {
        envelope.result = {
          content: [
            { type: 'text', text: 'RGB calibration card, 256 by 160.' },
            { type: 'image', mimeType: 'image/png', data: makeCard().toString('base64') },
          ],
        };
      } else {
        envelope.error = { code: -32602, message: 'Unknown tool' };
      }
      break;
    default:
      envelope.error = { code: -32601, message: 'Unknown method' };
  }
  process.stdout.write(`${JSON.stringify(envelope)}\n`);
}
