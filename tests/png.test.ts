// The PNG check that keeps loadImage of @napi-rs/canvas from ending the process (services/png.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crc32, deflateSync } from 'node:zlib';
import { createCanvas } from '@napi-rs/canvas';
import { checkPng } from '../services/png.js';
import { renderPng } from '../services/renderer.js';
import { newDocument } from '../shared/document.js';

function chunk(type: string, data: Buffer) {
  const length = Buffer.alloc(4), crc = Buffer.alloc(4), typed = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  length.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(typed));
  return Buffer.concat([length, typed, crc]);
}
const signature = Buffer.from('89504e470d0a1a0a', 'hex');
function header(width = 4, height = 4, depth = 8, colorType = 6) {
  const data = Buffer.alloc(13);
  data.writeUInt32BE(width, 0); data.writeUInt32BE(height, 4); data[8] = depth; data[9] = colorType;
  return chunk('IHDR', data);
}
const pixels = chunk('IDAT', deflateSync(Buffer.alloc(4 * (1 + 4 * 4))));
const end = chunk('IEND', Buffer.alloc(0));
function realPng() {
  const canvas = createCanvas(16, 12), ctx = canvas.getContext('2d');
  ctx.fillStyle = '#dc2626'; ctx.fillRect(0, 0, 16, 12);
  return canvas.toBuffer('image/png');
}

test('a complete PNG passes, with its size', () => {
  assert.deepEqual(checkPng(realPng()), { width: 16, height: 12 });
  assert.deepEqual(checkPng(Buffer.concat([signature, header(), pixels, end])), { width: 4, height: 4 });
  // Ancillary chunks and an IDAT in parts are fine.
  const [first, second] = [deflateSync(Buffer.alloc(80)).subarray(0, 5), deflateSync(Buffer.alloc(80)).subarray(5)];
  assert.ok(!('problem' in checkPng(Buffer.concat([signature, header(), chunk('tEXt', Buffer.from('a\0b')), chunk('IDAT', first), chunk('IDAT', second), end]))));
});

test('a PNG cut off anywhere is refused', () => {
  const png = realPng();
  for (let length = 0; length < png.length; length++) assert.ok('problem' in checkPng(png.subarray(0, length)), `cut at ${length}`);
});

test('a wrong CRC, a missing IDAT or IEND, data after IEND and an odd header are refused', () => {
  const broken = Buffer.from(pixels); broken[broken.length - 1] ^= 1;
  const cases: Record<string, Buffer> = {
    crc: Buffer.concat([signature, header(), broken, end]),
    noIdat: Buffer.concat([signature, header(), end]),
    noEnd: Buffer.concat([signature, header(), pixels]),
    afterEnd: Buffer.concat([signature, header(), pixels, end, Buffer.from('x')]),
    headerNotFirst: Buffer.concat([signature, chunk('tEXt', Buffer.from('a\0b')), header(), pixels, end]),
    twoHeaders: Buffer.concat([signature, header(), header(), pixels, end]),
    zeroWidth: Buffer.concat([signature, header(0, 4), pixels, end]),
    badDepth: Buffer.concat([signature, header(4, 4, 3, 6), pixels, end]),
    paletteMissing: Buffer.concat([signature, header(4, 4, 8, 3), pixels, end]),
    splitIdat: Buffer.concat([signature, header(), pixels, chunk('tEXt', Buffer.from('a\0b')), pixels, end]),
    lengthTooLong: Buffer.concat([signature, header(), Buffer.from([0xff, 0xff, 0xff, 0xff]), Buffer.from('IDAT'), end]),
    notPng: Buffer.from('GIF89a'),
  };
  for (const [name, bytes] of Object.entries(cases)) assert.ok('problem' in checkPng(bytes), name);
});

test('renderPng refuses a drawing with a cut-off image instead of crashing', async () => {
  const cut = realPng().subarray(0, 40).toString('base64');
  const doc = { ...newDocument(16, 12, 'x'), operations: [{ type: 'image' as const, data: `data:image/png;base64,${cut}` }] };
  await assert.rejects(renderPng(doc), /Invalid PNG/);
});

