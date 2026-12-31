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

test('a complete PNG passes, with its size', async () => {
  assert.deepEqual(await checkPng(realPng()), { width: 16, height: 12 });
  assert.deepEqual(await checkPng(Buffer.concat([signature, header(), pixels, end])), { width: 4, height: 4 });
  // Ancillary chunks and an IDAT in parts are fine.
  const [first, second] = [deflateSync(Buffer.alloc(80)).subarray(0, 5), deflateSync(Buffer.alloc(80)).subarray(5)];
  assert.ok(!('problem' in await checkPng(Buffer.concat([signature, header(), chunk('tEXt', Buffer.from('a\0b')), chunk('IDAT', first), chunk('IDAT', second), end]))));
});

test('a PNG cut off anywhere is refused', async () => {
  const png = realPng();
  for (let length = 0; length < png.length; length++) assert.ok('problem' in await checkPng(png.subarray(0, length)), `cut at ${length}`);
});

test('a wrong CRC, a missing IDAT or IEND, data after IEND and an odd header are refused', async () => {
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
  for (const [name, bytes] of Object.entries(cases)) assert.ok('problem' in await checkPng(bytes), name);
});

test('image data that is not a complete zlib stream, or too short for the header, is refused', async () => {
  const raw = Buffer.alloc(4 * (1 + 4 * 4)), packed = deflateSync(raw);
  const scrambled = Buffer.from(packed); for (let i = 2; i < scrambled.length; i++) scrambled[i] ^= 0x5a;
  const cases: Record<string, Buffer> = {
    garbage: chunk('IDAT', Buffer.from('dit is geen zlib')),
    scrambled: chunk('IDAT', scrambled),
    cut: chunk('IDAT', packed.subarray(0, packed.length - 6)),
    short: chunk('IDAT', deflateSync(raw.subarray(0, raw.length - 1))),
  };
  for (const [name, idat] of Object.entries(cases)) assert.ok('problem' in await checkPng(Buffer.concat([signature, header(), idat, end])), name);
  // Interlaced (Adam7): 4 × 4 RGBA has 71 bytes of rows over its passes.
  const interlaced = header(); interlaced[8 + 12] = 1;
  const fixCrc = (part: Buffer) => { part.writeUInt32BE(crc32(part.subarray(4, part.length - 4)), part.length - 4); return part; };
  fixCrc(interlaced);
  assert.deepEqual(await checkPng(Buffer.concat([signature, interlaced, chunk('IDAT', deflateSync(Buffer.alloc(71))), end])), { width: 4, height: 4 });
  assert.ok('problem' in await checkPng(Buffer.concat([signature, interlaced, chunk('IDAT', deflateSync(Buffer.alloc(70))), end])));
});

test('renderPng refuses a drawing with a cut-off image instead of crashing', async () => {
  const cut = realPng().subarray(0, 40).toString('base64');
  const doc = { ...newDocument(16, 12, 'x'), operations: [{ type: 'image' as const, data: `data:image/png;base64,${cut}` }] };
  await assert.rejects(renderPng(doc), /Invalid PNG/);
});

