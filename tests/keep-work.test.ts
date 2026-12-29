import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { newDocument, withIds, type Operation, type PaintDocument } from '../shared/document.js';
import { follow, handlesOf, isAttached, onTop, moveBack, moveEnd, moveInView, reshape, scaleInView, transformedOperation, transformPoint, visibleBounds, withFills } from '../shared/geometry.js';
import { drawingIfcx, encodeRasterIfcx, readRasterIfcx } from '../shared/ifcx.js';
import { drawingAttribute, drawingDefinition, objectAttribute, objectDefinition, rasterAttribute } from '../shared/schema.js';
import { documentSvg } from '../shared/svg.js';
import { adjustPixels } from '../shared/adjustments.js';
import { filterDocument, fixFills, recolorFill, transformDocument, type RenderedCanvas } from '../src/documentCommands.js';
import { renderPng } from '../services/renderer.js';

async function render(doc: PaintDocument) {
  const canvas = createCanvas(doc.width, doc.height); canvas.getContext('2d').drawImage(await loadImage(await renderPng(doc)), 0, 0);
  return canvas as unknown as RenderedCanvas;
}
const all = async (doc: PaintDocument) => (await render(doc)).getContext('2d')!.getImageData(0, 0, doc.width, doc.height).data;
type Shape = Extract<Operation, { type: 'line' | 'rectangle' | 'ellipse' }>;
const pixel = async (doc: PaintDocument, x: number, y: number) => Array.from((await render(doc)).getContext('2d')!.getImageData(x, y, 1, 1).data);
const style = { color: '#000000', size: 2, opacity: 1 }, red = [255, 0, 0, 255], white = [255, 255, 255, 255];
const box: Operation = { type: 'rectangle', from: { x: 50, y: 40 }, to: { x: 150, y: 100 }, filled: false, ...style };
const seed: Operation = { type: 'fill', at: { x: 100, y: 70 }, color: '#ff0000' };
function photo(width: number, height: number) {
  const canvas = createCanvas(width, height), ctx = canvas.getContext('2d');
  for (let i = 0; i < width; i += 10) { ctx.fillStyle = `rgb(${i % 256}, ${(i * 3) % 256}, 90)`; ctx.fillRect(i, 0, 10, height); }
  return canvas.toDataURL('image/png');
}
const pngSize = (data: string) => { const bytes = Buffer.from(data.split(',')[1], 'base64'); return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)]; };

test('a fixed fill looks the same as its seed and stays inside when the outline moves or goes', async () => {
  const doc = { ...newDocument(200, 140), operations: [box, seed] }, fixed = await fixFills(doc, render);
  assert.deepEqual(await all(fixed), await all(doc));
  assert.deepEqual(await pixel({ ...doc, operations: [seed] }, 5, 5), red, 'the seed alone colors the canvas: the defect this prevents');
  assert.deepEqual(fixed.operations.map(op => op.type), ['fill', 'rectangle'], 'the outline stays on top');
  for (const operations of [[fixed.operations[0]], [fixed.operations[0], transformedOperation(box, [1, 0, 0, 1, 30, 20], doc)]]) {
    assert.deepEqual(await pixel({ ...fixed, operations }, 5, 5), white); assert.deepEqual(await pixel({ ...fixed, operations }, 100, 70), red);
  }
  assert.equal(await fixFills(fixed, render), fixed, 'nothing to do the second time');
  assert.deepEqual((await fixFills({ ...doc, operations: [{ ...seed, at: { x: 200, y: 140 } }] }, render)).operations, [], 'outside the canvas');
});

test('a fill gets the smallest object around it, and keeps it through cropping and IFCX', async () => {
  const outer: Operation = { ...box, from: { x: 10, y: 10 }, to: { x: 190, y: 130 } } as Operation, line: Operation = { type: 'line', from: { x: 1, y: 1 }, to: { x: 199, y: 139 }, filled: false, ...style, color: '#ffffff', opacity: 0 };
  const { operations } = await fixFills({ ...newDocument(200, 140), operations: [outer, box, line, seed, { ...seed, at: { x: 20, y: 70 } }, { ...seed, at: { x: 2, y: 2 } }] }, render);
  // The fills lie below, in the order in which they were made; the objects keep theirs.
  assert.deepEqual(operations.map(op => op.type), ['fill', 'fill', 'fill', 'rectangle', 'rectangle', 'line']);
  assert.deepEqual(withFills(operations, 4), [0, 4], 'inner'); assert.deepEqual(withFills(operations, 3), [1, 3], 'outer'); assert.deepEqual(withFills(operations, 5), [5]);
  assert.deepEqual(operations.slice(0, 3).map(op => isAttached(operations, op)), [true, true, false], 'the background belongs to nothing');
  const doc = withIds({ ...newDocument(200, 140), operations }), cropped = await transformDocument(doc, 'crop', render, { from: { x: 0, y: 0 }, to: { x: 100, y: 140 } });
  assert.deepEqual(withFills(cropped.operations, 4), [0, 4]);
  const read = await readRasterIfcx(new Uint8Array(await (await encodeRasterIfcx(drawingIfcx(doc, (await render(doc)).toDataURL('image/png')))).arrayBuffer()));
  assert.deepEqual(read.drawing, doc);
});

test('rotating and flipping keeps every fill, also one placed in the corner or against a thick outline', async () => {
  const thick: Operation = { ...box, size: 8 } as Operation;
  for (const operations of [[{ ...seed, at: { x: 0, y: 0 } }], [thick, { ...seed, at: { x: 54, y: 94 } }], [thick, { ...seed, at: { x: 146, y: 44 } }]] as Operation[][]) {
    const doc = { ...newDocument(200, 140), operations }, count = async (value: PaintDocument) => { const data = await all(value); let n = 0; for (let i = 0; i < data.length; i += 4) if (data[i] > 200 && data[i + 1] < 60) n++; return n; };
    const before = await count(doc); assert.ok(before > 0);
    for (const action of ['rotate', 'rotateLeft', 'flip', 'flipVertical'] as const) assert.equal(await count(await transformDocument(doc, action, render)), before, action);
  }
});

test('a fill takes another color', async () => {
  const fixed = await fixFills({ ...newDocument(200, 140), operations: [box, seed] }, render), fill = fixed.operations[0];
  assert.equal(fill.type, 'fill'); if (fill.type !== 'fill') return;
  const blue = { ...fixed, operations: [await recolorFill(fill, '#0000ff', render), box] };
  assert.deepEqual(await pixel(blue, 100, 70), [0, 0, 255, 255]); assert.deepEqual(await pixel(blue, 5, 5), white);
});

test('crop removes what is outside the canvas and leaves the visible part unchanged', async () => {
  const image: Operation = { type: 'image', data: photo(200, 140), sourceSize: { width: 200, height: 140 } };
  const secret: Operation = { type: 'text', at: { x: 5, y: 5 }, text: 'Secret name', ...style, size: 10 }, visible: Operation = { type: 'text', at: { x: 110, y: 90 }, text: 'Visible', ...style, size: 10 };
  const doc = { ...newDocument(200, 140), operations: [image, box, seed, secret, visible] }, before = await all(doc);
  const cropped = await transformDocument(doc, 'crop', render, { from: { x: 100, y: 50 }, to: { x: 200, y: 140 } });
  assert.deepEqual([cropped.width, cropped.height], [100, 90]);
  const after = await all(cropped);
  let different = 0;
  for (let y = 0; y < 90; y++) for (let x = 0; x < 100; x++) for (let c = 0; c < 4; c++) if (Math.abs(after[(y * 100 + x) * 4 + c] - before[((y + 50) * 200 + x + 100) * 4 + c]) > 1) different++;
  assert.equal(different, 0);
  assert.deepEqual(cropped.operations.map(op => op.type), ['image', 'fill', 'rectangle', 'text']);
  const svg = documentSvg(cropped); assert.ok(!svg.includes('Secret name')); assert.ok(svg.includes('Visible'));
  for (const [, data] of svg.matchAll(/href="([^"]+)"/g)) { const [w, h] = pngSize(data); assert.ok(w <= 100 && h <= 90, `${w} × ${h}`); }
  // Dragging the photo afterwards shows nothing that was cropped away.
  assert.deepEqual(await pixel({ ...cropped, operations: [transformedOperation(cropped.operations[0], [1, 0, 0, 1, 40, 0], cropped)] }, 5, 5), white);
  const elsewhere = await transformDocument({ ...doc, operations: [image, { ...box, from: { x: 1, y: 1 }, to: { x: 20, y: 20 } } as Operation] }, 'crop', render, { from: { x: 100, y: 50 }, to: { x: 200, y: 140 } });
  assert.deepEqual(elsewhere.operations.map(op => op.type), ['image']);
});

test('the selection box covers the whole thickness of a stroke, also after resizing and rotating', async () => {
  const strokes: Operation[] = [
    { type: 'brush', points: [{ x: 120, y: 120 }, { x: 200, y: 150 }, { x: 260, y: 120 }], color: '#ff0000', size: 70, opacity: 1 }, { type: 'brush', points: [{ x: 150, y: 150 }], color: '#ff0000', size: 70, opacity: 1 },
    { type: 'line', from: { x: 120, y: 150 }, to: { x: 260, y: 150 }, filled: false, color: '#ff0000', size: 41, opacity: 1 }, { type: 'rectangle', from: { x: 120, y: 120 }, to: { x: 260, y: 220 }, filled: false, color: '#ff0000', size: 30, opacity: 1 },
    { type: 'ellipse', from: { x: 120, y: 120 }, to: { x: 260, y: 220 }, filled: false, color: '#ff0000', size: 30, opacity: 1 }, { type: 'rectangle', from: { x: 120, y: 120 }, to: { x: 260, y: 220 }, filled: true, color: '#ff0000', size: 30, opacity: 1 },
  ];
  for (const stroke of strokes) for (const matrix of [[1, 0, 0, 1, 0, 0], [1.4, 0, 0, .6, 0, 0], [0, 1, -1, 0, 400, 0]] as const) {
    const op = transformedOperation(stroke, [...matrix], { width: 500, height: 500 }), doc = { ...newDocument(500, 500), background: 'transparent', operations: [op] }, data = await all(doc), found = [500, 500, 0, 0];
    for (let i = 3; i < data.length; i += 4) if (data[i] > 127) { const p = (i - 3) / 4, x = p % 500, y = (p - x) / 500; found[0] = Math.min(found[0], x); found[1] = Math.min(found[1], y); found[2] = Math.max(found[2], x + 1); found[3] = Math.max(found[3], y + 1); }
    const b = visibleBounds(op)!, label = `${stroke.type} ${matrix}`;
    // Never smaller than what is drawn; a curve may stay a little inside the box of its points.
    assert.ok(b.x <= found[0] + 1 && b.y <= found[1] + 1 && b.x + b.width >= found[2] - 1 && b.y + b.height >= found[3] - 1, `${label}: ${JSON.stringify(b)} around ${found}`);
    if (stroke.type !== 'brush' || matrix[1] === 0) assert.ok(found[0] - b.x < 3 && found[2] - b.x - b.width > -3, `${label} is not too wide`);
  }
});

test('what stands in a filled shape can be moved without leaving a trace or disappearing', async () => {
  const text: Operation = { type: 'text', at: { x: 70, y: 55 }, text: 'Boom', ...style, size: 20 }, inner: Operation = { ...box, from: { x: 70, y: 55 }, to: { x: 110, y: 85 } } as Operation;
  const count = async (doc: PaintDocument, test: (r: number, g: number, b: number) => boolean) => { const data = await all(doc); let n = 0; for (let i = 0; i < data.length; i += 4) if (test(data[i], data[i + 1], data[i + 2])) n++; return n; };
  const ink = (r: number, g: number) => r < 100 && g < 100, pale = (r: number, g: number) => r > 200 && g > 40;
  // The text before or after the shape around it: both are drawn like that.
  for (const list of [[box, text], [text, box]] as Operation[][]) {
    const doc = await fixFills({ ...newDocument(200, 140), background: 'transparent', operations: [...list, { ...seed, at: { x: 60, y: 90 } }] }, render), before = await count(doc, ink);
    const moved = { ...doc, operations: doc.operations.map(op => op.type === 'text' ? transformedOperation(op, [1, 0, 0, 1, 10, 15], doc) : op) };
    assert.ok(Math.abs(await count(moved, ink) - before) <= before * .05, 'the text is still there');
    assert.equal(await count(moved, pale), 0, 'no white letters stay behind');
    // Outline and fill gone: only the text is left.
    const id = withFills(doc.operations, doc.operations.findIndex(op => op.type === 'rectangle')); assert.equal(id.length, 2);
    assert.equal(await count({ ...doc, operations: doc.operations.filter((_, i) => !id.includes(i)) }, (r, g) => r > 200 && g < 60), 0);
  }
  // An open shape inside stays open when the shape around it is filled, and is not covered when it moves.
  const doc = await fixFills({ ...newDocument(200, 140), operations: [inner, box, { ...seed, at: { x: 60, y: 90 } }] }, render);
  assert.deepEqual(await pixel(doc, 90, 70), white); assert.deepEqual(await pixel(doc, 60, 90), red);
  const moved = { ...doc, operations: doc.operations.map((op, i) => i === 1 ? transformedOperation(op, [1, 0, 0, 1, 25, 0], doc) : op) };
  assert.deepEqual(await pixel(moved, 135, 70), [0, 0, 0, 255], 'its right edge at the new place'); assert.deepEqual(await pixel(moved, 70, 60), red, 'nothing of its left edge at the old one');
  // A line that divides the shape keeps the color on its own side.
  const half = await fixFills({ ...newDocument(200, 140), operations: [box, { type: 'line', from: { x: 100, y: 40 }, to: { x: 100, y: 100 }, filled: false, ...style }, { ...seed, at: { x: 60, y: 90 } }] }, render);
  assert.deepEqual(await pixel(half, 60, 60), red); assert.deepEqual(await pixel(half, 140, 60), white);
});

test('a fill reaches its outline everywhere, and covers what had the color before', async () => {
  // A round edge has half-covered pixels; without color below them a white rim shows.
  const ring: Operation = { type: 'ellipse', from: { x: 40, y: 20 }, to: { x: 160, y: 120 }, filled: false, ...style, color: '#ff0000', size: 6 };
  const doc = await fixFills({ ...newDocument(200, 140), operations: [ring, seed] }, render), data = await all(doc);
  for (let y = 25; y < 115; y += 3) for (let x = 0; x < 200; x++) { const dx = (x + .5 - 100) / 60, dy = (y + .5 - 70) / 50; if (dx * dx + dy * dy < 1) assert.ok(data[(y * 200 + x) * 4 + 1] < 12, `${x},${y}`); }
  // On a photo and on a filled shape the fill lies above them; a second fill lies on the first.
  const plate: Operation = { type: 'image', data: (() => { const canvas = createCanvas(200, 140), ctx = canvas.getContext('2d'); ctx.fillStyle = '#88aacc'; ctx.fillRect(0, 0, 200, 140); return canvas.toDataURL('image/png'); })(), sourceSize: { width: 200, height: 140 } }, solid = { ...box, filled: true } as Operation;
  for (const list of [[plate, box], [solid], [plate, solid], [box, seed]] as Operation[][]) assert.deepEqual(await pixel(await fixFills({ ...newDocument(200, 140), operations: [...list, { ...seed, color: '#0000ff' }] }, render), 100, 70), [0, 0, 255, 255]);
  // An eraser that came before the fill does not take the fill away.
  assert.deepEqual(await pixel(await fixFills({ ...newDocument(200, 140), operations: [box, { type: 'eraser', points: [{ x: 90, y: 70 }, { x: 110, y: 70 }], ...style, size: 10 }, seed] }, render), 100, 70), red);
});

test('a fill belongs to a stroke only when that goes around it', async () => {
  const side = (from: [number, number], to: [number, number]): Operation => ({ type: 'line', from: { x: from[0], y: from[1] }, to: { x: to[0], y: to[1] }, filled: false, ...style });
  const square = [side([50, 40], [150, 40]), side([150, 40], [150, 100]), side([150, 100], [50, 100]), side([50, 100], [50, 40])], across: Operation = { type: 'brush', points: [{ x: 20, y: 20 }, { x: 180, y: 130 }], ...style };
  const loose = await fixFills({ ...newDocument(200, 140), operations: [...square, across, { ...seed, at: { x: 60, y: 90 } }] }, render), fill = loose.operations.find(op => op.type === 'fill')!;
  assert.equal(isAttached(loose.operations, fill), false);
  const closed: Operation = { type: 'brush', points: [[50, 40], [150, 40], [150, 100], [50, 100], [50, 40]].flatMap(([x, y], i, list) => { const next = list[Math.min(i + 1, 4)]; return [0, .25, .5, .75].map(t => ({ x: x + (next[0] - x) * t, y: y + (next[1] - y) * t })); }), ...style, size: 6 };
  const drawn = await fixFills({ ...newDocument(200, 140), operations: [closed, seed] }, render);
  assert.equal(isAttached(drawn.operations, drawn.operations.find(op => op.type === 'fill')!), true); assert.deepEqual(await pixel(drawn, 5, 5), white);
});

test('crop also removes text and strokes that are only just outside, and keeps the fill of a shape that is half outside whole', async () => {
  const name: Operation = { type: 'text', at: { x: 100, y: 300 }, text: 'Jan de Vries', ...style, size: 20 }, diagonal: Operation = { type: 'line', from: { x: 370, y: 480 }, to: { x: 410, y: 520 }, filled: false, ...style };
  const doc = { ...newDocument(800, 600), operations: [name, diagonal, { ...diagonal, from: { x: 390, y: 520 }, to: { x: 450, y: 480 } } as Operation] };
  const cropped = await transformDocument(doc, 'crop', render, { from: { x: 400, y: 200 }, to: { x: 700, y: 500 } });
  assert.deepEqual(cropped.operations.map(op => op.type), ['line'], 'only the line that is in sight'); assert.ok(!documentSvg(cropped).includes('Jan de Vries'));
  const half = await transformDocument({ ...newDocument(200, 140), operations: [box, seed] }, 'crop', render, { from: { x: 100, y: 0 }, to: { x: 200, y: 140 } });
  const back = { ...half, operations: half.operations.map(op => transformedOperation(op, [1, 0, 0, 1, 50, 0], half)) };
  assert.deepEqual(await pixel(back, 10, 70), red); assert.deepEqual(await pixel(back, 60, 70), red);
});

const every: Operation[] = [
  { type: 'image', data: photo(40, 30), sourceSize: { width: 40, height: 30 }, transform: [1, 0, 0, 1, 5.25, 7] },
  { type: 'brush', points: [{ x: 1.123456789, y: 2 }, { x: 30, y: 40 }], color: '#36363e', size: 8, opacity: .29 }, { type: 'eraser', points: [{ x: 3, y: 4 }], ...style },
  { type: 'line', from: { x: 1, y: 2 }, to: { x: 3, y: 4 }, filled: false, ...style }, box, { type: 'ellipse', from: { x: 5, y: 6 }, to: { x: 70, y: 80 }, filled: true, ...style },
  { type: 'text', at: { x: 10, y: 20 }, text: 'Peil ✓\nregel 2', fontFamily: 'serif', bold: true, ...style, size: 24 }, seed,
];
test('IFCX and IFCXB give back the whole editable drawing', async () => {
  const doc = withIds(await fixFills({ ...newDocument(200, 140, 'Plattegrond'), background: 'transparent', operations: every }, render));
  const file = drawingIfcx(doc, (await render(doc)).toDataURL('image/png'));
  for (const binary of [false, true]) {
    const read = await readRasterIfcx(new Uint8Array(await (await encodeRasterIfcx(file, binary)).arrayBuffer()));
    assert.deepEqual(read.drawing, doc); assert.deepEqual([read.name, read.width, read.height], ['Plattegrond', 200, 140]);
  }
  // Every field that is written is defined in the file itself.
  const allowed = (definition: { value: { objectRestrictions: { values: object } } }) => Object.keys(definition.value.objectRestrictions.values);
  for (const node of file.data as { attributes: Record<string, object> }[]) {
    for (const key of Object.keys(node.attributes[objectAttribute] ?? {})) assert.ok(allowed(objectDefinition).includes(key), key);
    if (node.attributes[drawingAttribute]) assert.deepEqual(Object.keys(node.attributes[drawingAttribute]).sort(), allowed(drawingDefinition).sort());
  }
  assert.deepEqual(Object.keys(file.schemas).sort(), [drawingAttribute, objectAttribute, rasterAttribute].sort());
});
test('IFCX refuses a drawing it cannot read completely instead of opening a part of it', async () => {
  const doc = withIds({ ...newDocument(20, 20), operations: [box, box] }), file = drawingIfcx(doc, (await render(doc)).toDataURL('image/png')) as unknown as { data: { attributes: Record<string, Record<string, unknown>> }[] };
  const read = (change: (value: typeof file) => void) => { const value = structuredClone(file); change(value); return readRasterIfcx(new TextEncoder().encode(JSON.stringify(value))); };
  await assert.rejects(read(value => { value.data.pop(); }), /missing/);
  await assert.rejects(read(value => { value.data[1].attributes[drawingAttribute].version = 2; }), /newer version/);
  await assert.rejects(read(value => { value.data[2].attributes[objectAttribute].type = 'spline'; }), /does not know \(spline\)/);
  await assert.rejects(read(value => { delete value.data[2].attributes[objectAttribute].order; }), /damaged/);
  await assert.rejects(read(value => { Object.assign(value.data[2].attributes[objectAttribute], { type: 'image', data: 'data:image/png;base64,AA"/><script>alert(1)</script>' }); }));
  for (const value of [null, [], 'x']) await assert.rejects(read(file => { file.data[1].attributes[drawingAttribute] = value as never; }), /damaged/);
  await assert.rejects(read(value => { value.data.splice(1, 1); }), /damaged/, 'objects without their drawing');
  const image = photo(40, 30), half = `${image.slice(0, Math.floor(image.length / 2 / 4) * 4 + 2)}`;
  await assert.rejects(read(value => { delete value.data[2].attributes[objectAttribute].from; Object.assign(value.data[2].attributes[objectAttribute], { type: 'image', data: half.slice(0, half.indexOf(',') + 1 + Math.floor((half.length - half.indexOf(',') - 1) / 4) * 4) }); }), /damaged/, 'a photo that is cut off');
  assert.equal((await read(value => { value.data.length = 1; })).drawing, undefined, 'files from before this keep opening as an image');
  assert.deepEqual((await read(value => { value.data.reverse(); })).drawing, doc, 'the order comes from the objects, not from the file');
});
test('SVG export writes image data as text, never as markup', () => {
  const svg = documentSvg({ ...newDocument(10, 10), operations: [{ type: 'image', data: 'data:image/png;base64,AA"/><script>alert(1)</script>' }] });
  assert.ok(!svg.includes('<script>'));
  assert.ok(documentSvg({ ...newDocument(10, 10), operations: [{ type: 'text', at: { x: 1, y: 1 }, text: 'a\u000bb\ud800c', color: '#000000', size: 8, opacity: 1 }] }).includes('>abc<'), 'characters that XML does not allow');
});

test('moving and resizing keeps a part of every object on the canvas', () => {
  const box = { start: 300, size: 100 };
  assert.equal(moveInView([box], 1000, 24, 150), 150, 'free on the canvas'); assert.equal(moveInView([box], 1000, 24, 5000), 670); assert.equal(moveInView([box], 1000, 24, -5000), -370);
  assert.equal(moveInView([box, { start: 900, size: 50 }], 1000, 24, 5000), 76, 'the first one at the edge stops all of them');
  // Out of sight already: it may come back, not go further.
  assert.equal(moveInView([{ start: 1500, size: 100 }], 1000, 24, 300), 0); assert.equal(moveInView([{ start: 1500, size: 100 }], 1000, 24, -900), -900);
  const [low, high] = scaleInView([{ start: -200, size: 300 }], 1000, 24, -200); assert.ok(-200 + 300 * low >= 89.9 && high === Infinity);
  assert.deepEqual(scaleInView([{ start: 100, size: 100 }, { start: 500, size: 100 }], 1000, 24, 100), [.05, 870 / 400]);
  const size = { width: 1000, height: 600 };
  assert.equal(moveBack({ x: 980, y: 100, width: 100, height: 100 }, size, 20), null); assert.deepEqual(moveBack({ x: 1200, y: -300, width: 100, height: 100 }, size, 20), { x: -300, y: 300 });
  assert.deepEqual(moveBack({ x: -3000, y: 0, width: 2000, height: 600 }, size, 20), { x: 3000, y: 0 }, 'larger than the canvas: from the left');
});

test('pulling a shape by a side keeps its line as thick, and the fill against it', async () => {
  let last: PaintDocument | undefined, data: Uint8ClampedArray;
  const thick = { ...box, size: 8 } as Shape, ring: Shape = { ...thick, type: 'ellipse' };
  for (const shape of [thick, ring]) for (const matrix of [[1, 0, 0, 1, 0, 0], [0, 1, -1, 0, 200, 0], [-1, 0, 0, 1, 200, 0]] as const) {
    const size = { width: 400, height: 400 }, drawn = await fixFills({ ...newDocument(400, 400), operations: [transformedOperation(shape, [...matrix], size), { ...seed, at: transformPoint({ x: 100, y: 70 }, [...matrix]) }] }, render);
    const [fill, outline] = drawn.operations as [Operation, typeof thick], target = { x: 20, y: 30, width: 350, height: 300 }, made = reshape(outline, [fill], target);
    const seen = visibleBounds(made.shape)!; for (const key of ['x', 'y', 'width', 'height'] as const) assert.ok(Math.abs(seen[key] - target[key]) < .1, key);
    const doc = { ...drawn, operations: [...made.fills, made.shape] };
    // Across the middle, from outside to inside: white, 8 pixels of line, then color without a gap.
    for (const [dx, dy, x0, y0] of [[1, 0, 10, 180], [0, 1, 195, 20]]) { const row = []; for (let i = 0; i < 60; i++) row.push(await pixelOf(doc, x0 + dx * i, y0 + dy * i)); assert.equal(row.filter(p => p === 'line').length, 8, shape.type); assert.equal(row.slice(row.lastIndexOf('line') + 1).every(p => p === 'fill'), true); }
  }
  async function pixelOf(doc: PaintDocument, x: number, y: number) { const [r, g] = await cached(doc, x, y); return r > 200 && g > 200 ? 'white' : r > 150 ? 'fill' : 'line'; }
  async function cached(doc: PaintDocument, x: number, y: number) { if (last !== doc) { data = await all(doc); last = doc; } const i = (y * doc.width + x) * 4; return [data[i], data[i + 1]]; }
});

test('the points to pull by fit the object, and the end of a turned line follows the pointer', () => {
  const at = { x: 100, y: 100, width: 200, height: 100 }, names = (op: Operation | null, area = at) => handlesOf(op, area, 1).map(({ handle }) => typeof handle === 'string' ? handle : `${handle.x},${handle.y}`);
  assert.equal(names(box).length, 8); assert.equal(names({ type: 'text', at: { x: 0, y: 0 }, text: 'x', ...style }).length, 4, 'corners'); assert.equal(names(null).length, 4);
  assert.deepEqual(names(box, { ...at, height: 20 }), ['1,1', '0,1', '0,-1'], 'low'); assert.deepEqual(names(box, { ...at, width: 20, height: 20 }), ['1,1'], 'small: room left to pick it up');
  const line = { type: 'line', from: { x: 10, y: 10 }, to: { x: 60, y: 30 }, filled: false, ...style } as Shape, turned = transformedOperation(line, [0, 1, -1, 0, 200, 0], { width: 200, height: 200 }) as typeof line;
  assert.deepEqual(names(line), ['to', 'from']);
  const moved = moveEnd(turned, 'to', { x: 20, y: 150 }) as typeof line; assert.deepEqual(transformPoint(moved.to, moved.transform), { x: 20, y: 150 }); assert.deepEqual(moved.from, line.from);
  // From the right side: the left edge may not leave the canvas, and what lies left of the origin counts as well.
  assert.deepEqual(scaleInView([{ start: 100, size: 200 }], 1000, 24, 300), [.05, Infinity], 'pulled to the left it always reaches to its own right side');
  assert.ok(scaleInView([{ start: 900, size: 400 }], 1000, 24, 1300)[0] > .9, 'its left side stays in sight');
});

test('a fill leaves see-through objects next to it as they are', async () => {
  const circle: Operation = { type: 'ellipse', from: { x: 85, y: 55 }, to: { x: 115, y: 85 }, filled: true, color: '#0000ff', size: 2, opacity: .3 }, doc = { ...newDocument(200, 140), operations: [box, circle] };
  const before = await pixel(doc, 100, 70), filled = await fixFills({ ...doc, operations: [box, circle, { ...seed, at: { x: 60, y: 90 }, color: '#ffcc00' }] }, render);
  assert.deepEqual(await pixel(filled, 60, 90), [255, 204, 0, 255]); assert.deepEqual(await pixel(filled, 100, 70), before);
});

test('IFCX notices one changed byte in a photo, and does not write a file it cannot open again', async () => {
  const doc = { ...newDocument(40, 30), operations: [{ type: 'image', data: photo(40, 30), sourceSize: { width: 40, height: 30 } }] as Operation[] }, whole = (await render(doc)).toDataURL('image/png'), file = drawingIfcx(doc, whole);
  const bytes = Buffer.from(photo(40, 30).split(',')[1], 'base64'); bytes[bytes.length >> 1] ^= 1; const changed = `data:image/png;base64,${bytes.toString('base64')}`;
  const broken = structuredClone(file) as unknown as { data: { attributes: Record<string, Record<string, unknown>> }[] }; broken.data[2].attributes[objectAttribute].data = changed;
  await assert.rejects(readRasterIfcx(new TextEncoder().encode(JSON.stringify(broken))), /damaged/);
  assert.throws(() => drawingIfcx({ ...doc, operations: [{ type: 'image', data: changed }] }, whole), /damaged/);
});

test('filling the same place again changes the color, and never piles up', async () => {
  const again = async (list: Operation[], color: string, at = { x: 100, y: 70 }) => (await fixFills({ ...newDocument(200, 140), operations: [...list, { ...seed, at, color }] }, render)).operations;
  const once = await again([box], '#ff0000'); assert.equal(once.length, 2);
  const same = await again(once, '#ff0000'); assert.ok(same.length === 2 && same.every((op, i) => op === once[i]), 'the same color: nothing happens');
  const other = await again(once, '#0000ff'); assert.deepEqual(other.map(op => op.type), ['fill', 'rectangle']); assert.deepEqual(withFills(other, 1), [0, 1]); assert.deepEqual(await pixel({ ...newDocument(200, 140), operations: other }, 100, 70), [0, 0, 255, 255]);
  // Divided by a line since: only the side that was clicked on changes.
  const line: Operation = { type: 'line', from: { x: 100, y: 40 }, to: { x: 100, y: 100 }, filled: false, ...style }, divided = await again([...once, line], '#0000ff', { x: 60, y: 70 }), doc = { ...newDocument(200, 140), operations: divided };
  assert.deepEqual(await pixel(doc, 60, 70), [0, 0, 255, 255]); assert.deepEqual(await pixel(doc, 140, 70), red); assert.equal(divided.filter(op => op.type === 'fill').length, 2);
  assert.equal((await again(divided, '#0000ff', { x: 140, y: 70 })).filter(op => op.type === 'fill').length, 2);
  // The outline in the same color as the fill keeps its own.
  const dark = await again([box], '#000000'), light = await again(dark, '#ff0000'), both = { ...newDocument(200, 140), operations: light };
  assert.equal(light.length, 2); assert.deepEqual(await pixel(both, 100, 70), red); assert.deepEqual(await pixel(both, 50, 70), [0, 0, 0, 255]);
  // A shape that is filled itself takes the color.
  const solid = await again([{ ...box, filled: true } as Operation], '#0000ff'); assert.equal(solid.length, 1); assert.equal((solid[0] as { color: string }).color, '#0000ff');
});

test('what is put down lies on top of what it covers, and keeps what was on it', () => {
  const at = (x: number, name: string, more: object = {}) => ({ ...box, id: name, from: { x, y: 10 }, to: { x: x + 50, y: 60 }, ...more }) as Operation, names = (list: Operation[]) => list.map(op => op.type === 'fill' ? 'fill' : op.type === 'text' ? 'text' : op.type === 'eraser' ? 'eraser' : (op as { id: string }).id).join();
  const fill: Operation = { type: 'fill', at: { x: 5, y: 5 }, color: '#ff0000', on: 'b', region: { data: 'data:image/png;base64,', x: 102, y: 12, width: 46, height: 46 } }, text: Operation = { type: 'text', at: { x: 142, y: 20 }, text: 'a', ...style, size: 10 };
  const move = (list: Operation[], index: number, dx: number) => { const group = withFills(list, index), from = visibleBounds(list[index])!, next = list.map((op, i) => group.includes(i) ? transformedOperation(op, [1, 0, 0, 1, dx, 0], { width: 400, height: 100 }) : op); return names(onTop(next, group, from, visibleBounds(next[index])!, visibleBounds)); };
  // The filled box b with a text in it, onto c: over c, with the text still on b. A nudge changes nothing.
  assert.equal(move([fill, at(100, 'b'), text, at(175, 'c')], 1, 40), 'c,fill,b,text'); assert.equal(move([fill, at(100, 'b'), text, at(200, 'c')], 1, 5), 'fill,b,text,c');
  // An older text dragged into the filled box is in sight.
  assert.equal(move([at(200, 'c'), fill, at(100, 'b')], 0, -80), 'fill,b,c');
  // Past an eraser stroke that took part of it the erased part would come back.
  const erased: Operation = { type: 'eraser', points: [{ x: 120, y: 20 }], ...style, size: 10 }; assert.equal(move([at(100, 'b'), erased, at(200, 'c')], 0, 80), 'b,eraser,c');
});

test('text in a box that was partly erased before filling can be moved', async () => {
  const text: Operation = { type: 'text', at: { x: 70, y: 50 }, text: 'Boom', ...style, size: 20 }, rub = (x: number, y: number): Operation => ({ type: 'eraser', points: [{ x, y }, { x: x + 10, y }], ...style, size: 8 });
  const ink = async (doc: PaintDocument) => { const data = await all(doc); let n = 0; for (let i = 0; i < data.length; i += 4) if (data[i] < 100 && data[i + 1] < 100) n++; return n; };
  const doc = await fixFills({ ...newDocument(200, 140), operations: [box, text, rub(130, 90), { ...seed, at: { x: 60, y: 90 } }] }, render), index = doc.operations.findIndex(op => op.type === 'text'), before = await ink(doc);
  const moved = { ...doc, operations: doc.operations.map((op, i) => i === index ? transformedOperation(op, [1, 0, 0, 1, 5, 20], doc) : op) }; assert.ok(await ink(moved) > before * .95);
  // The eraser took part of the outline: that stays away.
  const cut = await fixFills({ ...newDocument(200, 140), operations: [box, rub(95, 40), { ...seed, at: { x: 5, y: 5 } }] }, render); assert.deepEqual(cut.operations.map(op => op.type), ['rectangle', 'eraser', 'fill']); assert.deepEqual(await pixel(cut, 100, 40), red);
  assert.equal(follow([box, text], [{ ...box, id: 'x' } as Operation, text], 0), 0); assert.equal(follow([box, text], [text], 0), -1);
  assert.equal(follow([box, text], structuredClone([seed, text, { ...box, id: 'x' } as Operation]), 0), 2, 'also in a copy');
});

test('a stroke that stays in one place is a dot, also in SVG', async () => {
  const dot: Operation = { type: 'brush', points: [{ x: 50, y: 50 }, { x: 50, y: 50 }, { x: 50, y: 50 }], ...style, size: 14 }, doc = { ...newDocument(100, 100), operations: [dot] };
  assert.deepEqual(await pixel(doc, 55, 50), [0, 0, 0, 255]); assert.match(documentSvg(doc), /<circle cx="50" cy="50" r="7"/);
});

test('inverting and other color changes keep every object, and look as if the whole picture was changed', async () => {
  const see: Operation = { type: 'ellipse', from: { x: 20, y: 60 }, to: { x: 120, y: 130 }, filled: true, color: '#2563eb', size: 2, opacity: .4 }, list: Operation[] = [
    { type: 'image', data: photo(100, 70), sourceSize: { width: 100, height: 70 }, transform: [1.2, 0, 0, 1, 40, 20] }, box, seed, see, { type: 'text', at: { x: 20, y: 10 }, text: 'Peil', ...style, color: '#d97706', size: 24 }, { type: 'eraser', points: [{ x: 60, y: 60 }, { x: 140, y: 90 }], ...style, size: 8, opacity: .5 }];
  for (const background of ['#ffffff', 'transparent']) {
    const doc = await fixFills({ ...newDocument(200, 140), background, operations: list }, render);
    // Without the text here: the edges of letters are drawn a little differently for every color.
    for (const [kind, settings] of [['invert'], ['grayscale'], ['sepia'], ['adjust', { brightness: 15, contrast: 10, saturation: 60 }]] as const) {
      // Sepia and corrections stop at white and black, which makes a difference for what is see-through.
      const compared = (op: Operation) => op.type !== 'text' && (kind === 'invert' || kind === 'grayscale' || !('opacity' in op) || op.opacity === 1);
      const whole = await all({ ...doc, operations: doc.operations.filter(compared) }), changed = await filterDocument(doc, kind, render, settings), found = await all({ ...changed, operations: changed.operations.filter(compared) }); adjustPixels(whole, settings ?? { brightness: 0, contrast: 0, saturation: 100 }, kind);
      assert.deepEqual(changed.operations.map(op => op.type), doc.operations.map(op => op.type), kind); assert.ok(changed.operations.some(op => op.type === 'text' && op.text === 'Peil'));
      let off = 0; for (let i = 0; i < whole.length; i += 4) if (whole[i + 3] > 40 && [0, 1, 2, 3].some(c => Math.abs(whole[i + c] - found[i + c]) > (kind === 'sepia' || kind === 'adjust' ? 12 : 4))) off++;
      assert.ok(off < whole.length / 4 * (kind === 'adjust' ? .004 : .001), `${kind} on ${background}: ${off} pixels differ`);
    }
    // Twice is back where it was.
    const twice = await filterDocument(await filterDocument(doc, 'invert', render), 'invert', render); assert.equal(twice.background, doc.background); assert.deepEqual(twice.operations.map(op => 'color' in op && op.color.toLowerCase()), doc.operations.map(op => 'color' in op && op.color.toLowerCase()));
  }
});

test('a fill outside a shape does not come in where a text stands across its edge', async () => {
  const frame: Operation = { type: 'rectangle', from: { x: 60, y: 30 }, to: { x: 180, y: 110 }, filled: false, ...style }, name: Operation = { type: 'text', at: { x: 30, y: 55 }, text: 'Hal 12 B', ...style, size: 20 };
  const doc = await fixFills({ ...newDocument(200, 140), operations: [frame, name, { ...seed, at: { x: 10, y: 130 } }] }, render), fill = doc.operations.find(op => op.type === 'fill')!;
  const only = await all({ ...newDocument(200, 140), operations: [{ ...fill }] }), at = (x: number, y: number) => only[(y * 200 + x) * 4];
  for (let y = 85; y < 105; y += 3) for (let x = 70; x < 175; x += 5) assert.equal(at(x, y), 255, `${x},${y}`);
  for (let y = 40; y < 52; y += 3) for (let x = 70; x < 175; x += 5) assert.equal(at(x, y), 255, `${x},${y}`);
  for (let y = 58; y < 78; y += 2) for (let x = 120; x < 175; x += 5) assert.equal(at(x, y), 255, `${x},${y}`);
});
