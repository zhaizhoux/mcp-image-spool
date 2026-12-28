import { crc32, deflateSync } from 'node:zlib';

function chunk(type, payload) {
  const result = Buffer.alloc(payload.length + 12);
  result.writeUInt32BE(payload.length);
  result.write(type, 4, 'ascii');
  payload.copy(result, 8);
  result.writeUInt32BE(crc32(result.subarray(4, -4)), result.length - 4);
  return result;
}

// A generated RGB calibration card keeps the demo offline and reproducible.
export function makeCard() {
  const width = 256;
  const height = 160;
  const stride = 1 + width * 3;
  const pixels = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * stride + 1 + x * 3;
      pixels[p] = x;
      pixels[p + 1] = Math.round((y * 255) / (height - 1));
      pixels[p + 2] = ((x >> 5) + (y >> 5)) % 2 ? 160 : 90;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
