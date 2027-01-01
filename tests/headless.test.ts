// The renderer of the program without a window (src/headless, CanvasKit), and the whole program in a bare engine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { crc32, deflateSync, gunzipSync } from 'node:zlib';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { documentSchema, newDocument, type PaintDocument } from '../shared/document.js';
import { loadCanvasKit } from '../src/headless/canvaskit.js';
import { makeRenderer } from '../src/headless/renderer.js';
import { bareEngine, programBundle } from './bare.js';

const fontFile = (file: string) => gunzipSync(readFileSync(new URL(`../src/headless/fonts/${file}.ttf.gz`, import.meta.url)));
const fonts: Record<string, string> = { 'sans-serif': 'LiberationSans-Regular', 'sans-serif bold': 'LiberationSans-Bold', serif: 'LiberationSerif-Regular', 'serif bold': 'LiberationSerif-Bold', monospace: 'LiberationMono-Regular', 'monospace bold': 'LiberationMono-Bold' };
const kitFile = (end: string) => readFileSync(createRequire(import.meta.url).resolve(`canvaskit-wasm/bin/full/canvaskit.${end}`));
const start = async () => makeRenderer(await loadCanvasKit(kitFile('js').toString('utf8'), kitFile('wasm')), name => fontFile(fonts[name]));
const started = start();

const drawing = (operations: object[], width = 120, height = 80, background = '#ffffff'): PaintDocument => documentSchema.parse({ ...newDocument(width, height), background, operations });
async function look(doc: PaintDocument) {
  const { data } = (await (await started).render(doc)).getContext('2d')!.getImageData(0, 0, doc.width, doc.height);
  return (x: number, y: number) => [...data.slice((y * doc.width + x) * 4, (y * doc.width + x) * 4 + 4)];
}
const near = (a: number[], b: number[], most: number, what = '') => assert.ok(a.every((value, i) => Math.abs(value - b[i]) <= most), `${what} ${a} is not ${b}`);
const white = [255, 255, 255, 255], red = [220, 38, 38, 255], blue = [29, 78, 216, 255];
const box = { type: 'rectangle', from: { x: 20, y: 20 }, to: { x: 100, y: 60 }, color: '#dc2626', size: 4, filled: true };
const stroke = { type: 'brush', points: [{ x: 10, y: 40 }, { x: 60, y: 40 }, { x: 110, y: 40 }], color: '#1d4ed8', size: 10 };
/** Red on the left, blue on the right, and nothing in the lower half when `sheer`. */
function picture(width: number, height: number, sheer = false) {
  const canvas = createCanvas(width, height), ctx = canvas.getContext('2d');
  ctx.fillStyle = '#dc2626'; ctx.fillRect(0, 0, width / 2, sheer ? height / 2 : height); ctx.fillStyle = '#1d4ed8'; ctx.fillRect(width / 2, 0, width / 2, sheer ? height / 2 : height);
  return canvas;
}
/** The picture of the whole in the text of an .ifcx, if it has one. */
const wholePicture = (text: string): string | undefined => (JSON.parse(text) as { data: { attributes?: Record<string, { uri?: string }> }[] }).data.find(node => node.attributes?.['openaec::paint::rasterImage'])?.attributes!['openaec::paint::rasterImage'].uri;
const url = (bytes: Uint8Array) => `data:image/png;base64,${Buffer.from(bytes).toString('base64')}`;
const chunk = (type: string, data: Uint8Array) => { const out = Buffer.alloc(12 + data.length); out.writeUInt32BE(data.length); out.write(type, 4, 'latin1'); out.set(data, 8); out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length); return out; };
function png(width: number, height: number, raw: Uint8Array) {
  const header = Buffer.alloc(13); header.writeUInt32BE(width); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array())]);
}

test('every kind of object is drawn, where the app draws it', async () => {
  let at = await look(drawing([stroke]));
  assert.deepEqual([at(60, 40), at(60, 50), at(7, 40)], [blue, white, blue]); // round ends
  assert.deepEqual((await look(drawing([{ ...stroke, points: [{ x: 60, y: 40 }], size: 30 }])))(60, 52), blue);
  near((await look(drawing([{ ...stroke, opacity: .5 }])))(60, 40), [142, 167, 236, 255], 1);
  at = await look(drawing([{ ...box, type: 'line', from: { x: 10, y: 40 }, to: { x: 110, y: 40 } }]));
  assert.deepEqual([at(60, 37), at(60, 38), at(60, 41), at(60, 42)], [white, red, red, white]); // sharp edges
  at = await look(drawing([box])); assert.deepEqual([at(19, 40), at(20, 20), at(99, 59), at(100, 60)], [white, red, red, white]);
  at = await look(drawing([{ ...box, filled: false }])); assert.deepEqual([at(18, 40), at(21, 40), at(60, 40)], [red, red, white]);
  at = await look(drawing([{ ...box, type: 'ellipse' }])); assert.deepEqual([at(60, 40), at(22, 22)], [red, white]);
  at = await look(drawing([{ ...box, transform: [0, 1, -1, 0, 100, -20] }])); assert.deepEqual([at(60, 40), at(30, 40), at(60, 5), at(60, 78)], [red, white, red, red]);
  // An eraser takes away, by its opacity, and shows the background.
  assert.deepEqual((await look(drawing([box, { ...stroke, type: 'eraser' }])))(60, 40), white);
  near((await look(drawing([box, { ...stroke, type: 'eraser', opacity: .4 }], 120, 80, 'transparent')))(60, 40), [220, 38, 38, 153], 2);
});

test('a fill, as a seed and as recorded pixels', async () => {
  const at = await look(drawing([{ ...box, filled: false }, { type: 'fill', at: { x: 60, y: 40 }, color: '#1d4ed8' }]));
  assert.deepEqual([at(60, 40), at(5, 5), at(20, 40)], [blue, white, red]);
  const region = { data: url(picture(40, 20).toBuffer('image/png')), x: 30, y: 30, width: 40, height: 20 };
  const recorded = await look(drawing([{ type: 'fill', at: { x: 40, y: 40 }, color: '#dc2626', region }]));
  assert.deepEqual([recorded(30, 30), recorded(69, 49), recorded(70, 50)], [red, blue, white]);
});

test('an image, turned and scaled, without a dark edge along what is see-through', async () => {
  const image = { type: 'image', data: url(picture(40, 40, true).toBuffer('image/png')), sourceSize: { width: 40, height: 40 } };
  const at = await look(drawing([image])); assert.deepEqual([at(0, 0), at(39, 19), at(0, 20)], [red, blue, white]);
  const { data } = (await (await started).render(drawing([{ ...image, transform: [1.6, .8, -.8, 1.6, 30, 0] }], 120, 80, 'transparent'))).getContext('2d')!.getImageData(0, 0, 120, 80);
  let edge = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 40 && data[i + 3] < 215) { edge++; assert.ok(Math.max(data[i], data[i + 2]) > 110, `dark edge ${data.slice(i, i + 4)}`); }
  assert.ok(edge > 20);
  // Pixels outside the canvas are empty, as in a browser.
  const canvas = (await (await started).render(drawing([box]))).getContext('2d')!;
  assert.deepEqual([...canvas.getImageData(-1, 0, 2, 1).data], [0, 0, 0, 0, ...white]);
});

test('text: six fonts, as wide as it is said to be, with its top where Chrome has it', async () => {
  const { textWidth, render } = await started, inks = new Set<string>();
  for (const fontFamily of ['sans-serif', 'serif', 'monospace'] as const) for (const bold of [false, true]) {
    const op = { type: 'text' as const, at: { x: 10, y: 10 }, text: 'AVATAR', color: '#000000', size: 40, opacity: 1, fontFamily, bold };
    const { data } = (await render(drawing([op], 260, 80))).getContext('2d')!.getImageData(0, 0, 260, 80);
    let left = 260, right = 0, top = 80, bottom = 0, ink = 0;
    for (let y = 0; y < 80; y++) for (let x = 0; x < 260; x++) { const dark = 255 - data[(y * 260 + x) * 4]; ink += dark; if (dark > 40) { left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y); } }
    assert.ok(Math.abs(right + 1 - left - textWidth(op)) < 4, `${fontFamily} ${bold}: ${left}-${right}, said ${textWidth(op)}`);
    assert.ok(top >= 12 && top <= 20 && bottom - top >= 23 && bottom - top <= 31, `${fontFamily} ${bold}: ${top}-${bottom}`);
    inks.add(`${Math.round(ink)}`);
  }
  assert.equal(inks.size, 6);
  const wide = (text: string) => textWidth({ type: 'text', at: { x: 0, y: 0 }, text, color: '#000000', size: 20, opacity: 1 });
  assert.ok(wide('AVA') < wide('A') * 2 + wide('V') - .5); // kerning
  assert.equal(wide('one\nlonger'), wide('longer'));
  assert.equal(wide('a\tb'), wide('a b'));
  assert.ok(wide('a ') > wide('a'));
});

test('the fonts are the files of the release', () => {
  const sums = Object.values(fonts).map(file => createHash('sha256').update(fontFile(file)).digest('hex').slice(0, 16));
  assert.deepEqual(sums, ['76d04c18ea243f42', '788abee4c806d660', '058ea80864aef09a', 'd754ba427cfe0bca', 'f2b83c763e8afd21', 'bd62a0672d0b9b67']);
});

test('export as PNG, JPEG and WebP, and the same drawing gives the same bytes', async () => {
  const { encode, capture, render } = await started, again = await start();
  const doc = drawing([box, { ...stroke, opacity: .5 }, { type: 'text', at: { x: 5, y: 5 }, text: 'Größe', color: '#000000', size: 12 }], 120, 80, 'transparent');
  for (const [format, head] of [['png', '89504e47'], ['jpeg', 'ffd8ff'], ['webp', '52494646']] as const) {
    const bytes = Buffer.from(await encode(doc, format)); assert.equal(bytes.subarray(0, head.length / 2).toString('hex'), head);
    const image = await loadImage(bytes); assert.deepEqual([image.width, image.height], [120, 80]);
    const canvas = createCanvas(120, 80), ctx = canvas.getContext('2d'); ctx.drawImage(image, 0, 0);
    near([...ctx.getImageData(60, 25, 1, 1).data], red, 5, format);
    near([...ctx.getImageData(2, 70, 1, 1).data], format === 'jpeg' ? white : [0, 0, 0, 0], 3, format); // a JPEG is on white
    assert.ok(bytes.equals(await encode(doc, format)) && bytes.equals(await again.encode(doc, format)), format);
  }
  assert.equal((await render(doc)).toDataURL('image/png'), (await again.render(doc)).toDataURL('image/png'));
  for (const type of ['image/png', 'image/jpeg'] as const) {
    const small = await capture(doc, 60, 40, type), image = await loadImage(Buffer.from(small.split(',')[1], 'base64'));
    assert.ok(small.startsWith(`data:${type};base64,`)); assert.deepEqual([image.width, image.height], [60, 40]);
  }
});

test('an image file becomes a PNG within the limits of the app', async () => {
  const { decode } = await started, colors = async (bytes: Uint8Array) => { const { data, width, height } = await decode(bytes); const at = await look(drawing([{ type: 'image', data, sourceSize: { width, height } }], width, height)); return { width, height, first: at(1, 1), last: at(width - 2, height - 2) }; };
  const small = picture(40, 20), jpeg = small.toBuffer('image/jpeg', 95);
  for (const bytes of [small.toBuffer('image/png'), jpeg, small.toBuffer('image/webp', 95)]) {
    const { width, height, first, last } = await colors(bytes); assert.deepEqual([width, height], [40, 20]); near(first, red, 6); near(last, blue, 6);
  }
  // A camera that was held on its side: orientation 6 is turned to the right.
  const exif = Buffer.from('ffe1002245786966000049492a00080000000100120103000100000006000000' + '00000000', 'hex');
  const turned = await colors(Buffer.concat([jpeg.subarray(0, 2), exif, jpeg.subarray(2)]));
  assert.deepEqual([turned.width, turned.height], [20, 40]); near(turned.first, red, 6); near(turned.last, blue, 6);
  const gif = Buffer.from('R0lGODlhAQABAIAAAP8AAP///yH5BAAAAAAALAAAAAABAAEAAAICRAEAOw==', 'base64'); assert.equal((await decode(gif)).width, 1);
  const bmp = Buffer.alloc(70, 200); bmp.write('BM'); for (const [at, value] of [[2, 70], [6, 0], [10, 54], [14, 40], [18, 2], [22, 2], [30, 0], [34, 16], [38, 0], [42, 0], [46, 0], [50, 0]]) bmp.writeUInt32LE(value, at); bmp.writeUInt16LE(1, 26); bmp.writeUInt16LE(24, 28);
  assert.deepEqual([(await decode(bmp)).width, (await decode(bmp)).height], [2, 2]);
  // Too large for a drawing: smaller. Too large for the app: refused, from its header alone.
  const long = await decode(png(5000, 10, new Uint8Array(10 * 20001))); assert.deepEqual([long.width, long.height], [4096, 8]);
  const big = await decode(png(4000, 3000, new Uint8Array(3000 * 16001))); assert.deepEqual([big.width, big.height], [3344, 2508]);
  await assert.rejects(decode(png(20000, 20000, new Uint8Array(100))), /exceeds 64 megapixels/);
  // Cut off, damaged, or another kind.
  for (const bytes of [small.toBuffer('image/png'), jpeg, small.toBuffer('image/webp'), gif, bmp]) await assert.rejects(decode(bytes.subarray(0, bytes.length * .8)), /damaged or cut off/);
  for (const bytes of [png(40, 20, new Uint8Array(300)), Buffer.alloc(0), Buffer.from('x')]) await assert.rejects(decode(bytes), /damaged or cut off/);
  for (const bytes of [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), Buffer.from('II*\0abcdefgh')]) await assert.rejects(decode(bytes), /needs the app/);
  // A PNG whose first bytes changed, as when it went through something that writes text, is a damaged PNG.
  const whole = small.toBuffer('image/png'), unix = Buffer.concat([whole.subarray(0, 4), Buffer.from('\n\x1a\n'), whole.subarray(8)]);
  for (const bytes of [unix, Buffer.concat([Buffer.from([0]), whole.subarray(1)])]) await assert.rejects(decode(bytes), { message: 'This image is damaged or cut off' });
  // As tall as 64 megapixels allow, but more than libpng reads on a side: that, and not that it is damaged.
  await assert.rejects(decode(png(1, 64_000_000, new Uint8Array(64_000_000 * 5))), { message: 'Image exceeds 1,000,000 pixels on a side' });
  // No memory for the pixels: that, and not that it is damaged.
  const kit = await loadCanvasKit(kitFile('js').toString('utf8'), kitFile('wasm')) as unknown as { _malloc(size: number): number }, own = kit._malloc;
  const short = makeRenderer(kit as never, name => fontFile(fonts[name]));
  kit._malloc = size => size > 1_000_000 ? 0 : own(size);
  try { await assert.rejects(short.decode(png(1000, 1000, new Uint8Array(1000 * 4001))), { message: 'The image could not be read: there is not enough memory for it.' }); } finally { kit._malloc = own; }
  assert.equal((await short.decode(png(1000, 1000, new Uint8Array(1000 * 4001)))).width, 1000);
});

test('a drawing with a broken image says so, and the memory of Skia does not grow', async () => {
  const { render, memory } = await started, good = picture(40, 20).toBuffer('image/png'), draw = (bytes: Uint8Array) => render(drawing([{ type: 'image', data: url(bytes), sourceSize: { width: 40, height: 20 } }]));
  for (const bytes of [good.subarray(0, 60), Buffer.alloc(0), png(40, 20, new Uint8Array(300))]) await assert.rejects(draw(bytes), /Invalid PNG/);
  await assert.rejects(draw(png(4096, 4096, new Uint8Array(4096 * 16385))), /exceeds canvas limits/);
  await draw(good);
  const before = memory();
  for (let i = 0; i < 40; i++) { await render(drawing([box, stroke], 1000, 1000)); await assert.rejects(draw(good.subarray(0, 60))); }
  assert.equal(memory(), before);
});

test('the program without a window: only what needs pixels or the width of text starts CanvasKit', async () => {
  const code = programBundle();
  // What only prelude.js gives, and an engine without base64 for bytes of its own.
  const { engine, call, run, logged } = bareEngine(code, { before: 'delete Uint8Array.fromBase64; delete Uint8Array.prototype.toBase64; globalThis.compiled = 0; WebAssembly.Module = new Proxy(WebAssembly.Module, { construct(target, args) { compiled++; return new target(...args); } });' });
  const compiled = () => vm.runInContext('compiled', engine) as number;
  assert.equal(vm.runInContext('typeof window + typeof document + typeof process + typeof Buffer + typeof ImageData', engine), 'undefined'.repeat(5));
  assert.equal(call('separate'), '[]');
  call('create');
  // What the session asks after every step, for undo: the text of the drawing, without a picture of the whole.
  assert.equal(wholePicture(call('write', 'ifcx')), undefined);
  run('draw.shapes', { shapes: [{ kind: 'rectangle', from: { x: 20, y: 20 }, to: { x: 200, y: 150 }, color: '#2563eb', size: 6 }, { kind: 'text', at: { x: 30, y: 200 }, text: 'Größe ≥ 3', size: 40, bold: true }] });
  run('image.rotate', { direction: 'right' }); run('image.rotate', { direction: 'left' }); run('document.inspect'); run('document.preview');
  assert.equal(compiled(), 0);
  const { width } = run('object.list').objects[1].bounds; // the width in the font, not the estimate of 234
  assert.equal(compiled(), 1); assert.ok(width > 170 && width < 200, `${width}`);
  run('draw.fill', { at: { x: 100, y: 100 }, color: '#dc2626' });
  run('image.filter', { kind: 'invert' });
  run('image.crop', { x: 0, y: 0, width: 300, height: 300 });
  const { image } = run('document.preview', { format: 'png', size: 150 }), canvas = createCanvas(150, 150), ctx = canvas.getContext('2d');
  ctx.drawImage(await loadImage(Buffer.from(image.split(',')[1], 'base64')), 0, 0);
  near([...ctx.getImageData(50, 50, 1, 1).data], [35, 217, 217, 255], 2);
  assert.equal(wholePicture(call('write', 'ifcx')), undefined);
  // A write for a file (canvas.forFile, from paint-cli when it saves) has the picture; the next step has none again.
  run('canvas.forFile');
  assert.match(wholePicture(call('write', 'ifcx')) ?? '', /^data:image\/png;base64,/);
  assert.equal(wholePicture(call('write', 'ifcx')), undefined);
  // A new drawing: its picture is white, and needs no CanvasKit (empty.ts).
  call('create');
  run('canvas.forFile');
  const [, start] = /"(data:image\/png;base64,[^"]+)"/.exec(call('write', 'ifcx'))!, sheet = createCanvas(1200, 800), paper = sheet.getContext('2d');
  paper.drawImage(await loadImage(Buffer.from(start.split(',')[1], 'base64')), 0, 0); assert.ok(paper.getImageData(0, 0, 1200, 800).data.every(value => value === 255));
  assert.equal(compiled(), 1); assert.deepEqual(logged, []);
});

test('the program without a window: a save of a drawing with text, and an image opened by name, before CanvasKit started', async () => {
  const { engine, call, run } = bareEngine(programBundle(), { before: 'globalThis.compiled = 0; WebAssembly.Module = new Proxy(WebAssembly.Module, { construct(target, args) { compiled++; return new target(...args); } });' });
  call('create');
  run('draw.shapes', { shapes: [{ kind: 'text', at: { x: 30, y: 200 }, text: 'Größe ≥ 3', size: 40, bold: true }] });
  assert.equal(vm.runInContext('compiled', engine), 0);
  run('canvas.forFile');
  assert.match(wholePicture(call('write', 'ifcx')) ?? '', /^data:image\/png;base64,/, 'the first save has its picture');
  const other = bareEngine(programBundle());
  other.run('canvas.opening', { name: 'Gevel noord' });
  other.call('open', `data:;base64,${picture(40, 20).toBuffer('image/png').toString('base64')}`, 'png');
  assert.equal(other.run('document.inspect').name, 'Gevel noord');
});

test('the program without a window: when CanvasKit cannot start, the next command starts it again', async () => {
  // As when the engine has no memory for the one of CanvasKit: a RangeError, no RuntimeError of WebAssembly.
  const { call, run } = bareEngine(programBundle(), { before: 'let refused = 1; WebAssembly.Instance = new Proxy(WebAssembly.Instance, { construct(target, args) { if (refused-- > 0) throw new RangeError("WebAssembly.Instance(): Out of memory: Cannot allocate Wasm memory for new instance"); return new target(...args); } });' });
  call('create');
  run('draw.shapes', { shapes: [{ kind: 'rectangle', from: { x: 20, y: 20 }, to: { x: 200, y: 150 }, color: '#2563eb', filled: true }] });
  assert.throws(() => run('document.preview', { format: 'png', size: 100 }), /not enough memory to start the renderer/);
  assert.match(run('document.preview', { format: 'png', size: 100 }).image, /^data:image\/png;base64,/);
});
