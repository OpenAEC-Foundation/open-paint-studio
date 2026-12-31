// The headless renderer against Chrome. Its canvas (@napi-rs/canvas) has two flaws that services/renderer.ts goes around.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createCanvas } from '@napi-rs/canvas';
import { newDocument, type Operation } from '../shared/document.js';
import { baselineOf, registerFont, renderCanvas } from '../services/renderer.js';

const fontFile = (name: string) => fileURLToPath(new URL(`../src/openaec/fonts/${name}.ttf`, import.meta.url));
const near = (actual: number[], expected: number[], tolerance: number, name: string) =>
  assert.ok(actual.length === expected.length && actual.every((value, i) => Math.abs(value - expected[i]) <= tolerance), `${name}: ${actual} instead of ${expected}`);

describe('an eraser that is partly see-through', () => {
  const color = '#dc2626', size = 24;
  const stroke = (opacity: number, y = 30): Operation => ({ type: 'eraser', points: [{ x: 5, y }, { x: 55, y }], color, size, opacity });
  const block: Operation = { type: 'rectangle', from: { x: 0, y: 0 }, to: { x: 60, y: 60 }, filled: true, color, size: 1, opacity: 1 };
  const pixel = async (erasers: Operation[], background = 'transparent', under = block) =>
    [...(await renderCanvas({ ...newDocument(60, 60), background, operations: [under, ...erasers] })).getContext('2d').getImageData(30, 30, 1, 1).data];

  // Erasing with opacity a leaves 1 - a of what was there, each time.
  for (const opacity of [0, .05, .2, .4, .8, 1]) test(`opacity ${opacity} takes away exactly that part`, async () => {
    const left = 255 * (1 - opacity);
    near([(await pixel([stroke(opacity)]))[3]], [left], 1, 'one stroke');
    near([(await pixel([stroke(opacity), stroke(opacity, 35)]))[3]], [left * (1 - opacity)], 1, 'where two strokes overlap');
    near([(await pixel([{ ...stroke(opacity), points: [{ x: 30, y: 30 }] } as Operation]))[3]], [left], 1, 'a dot');
    near([(await pixel([{ ...stroke(opacity), transform: [.6, .8, -.8, .6, 36, -12] } as Operation]))[3]], [left], 1, 'turned');
    near([(await pixel([stroke(opacity)], 'transparent', { ...block, opacity: .5 }))[3]], [left / 2], 1, 'a see-through shape');
    near(await pixel([stroke(opacity)], '#ffffff'), [...[220, 38, 38].map(c => 255 + (c - 255) * (1 - opacity)), 255], 2, 'on white');
  });
});

test('a drawing with more pixels than a canvas may hold looks the same', async () => {
  const width = 2048, height = 2048, empty = createCanvas(width, height).toDataURL('image/png');
  const turned: [number, number, number, number, number, number] = [.6, .8, -.8, .6, 300, -90];
  const seen: Operation[] = [
    { type: 'rectangle', from: { x: 50, y: 50 }, to: { x: 1500, y: 1200 }, filled: true, color: '#d97706', size: 9, opacity: .7 },
    { type: 'fill', at: { x: 2000, y: 2000 }, color: '#1d4ed8' },
    { type: 'eraser', points: [{ x: 0, y: 0 }, { x: 900, y: 700 }, { x: 1900, y: 100 }], color: '#000000', size: 90, opacity: .4, transform: turned },
    { type: 'text', at: { x: 400, y: 300 }, text: 'Paint', color: '#16a34a', size: 180, opacity: .5, transform: turned },
    { type: 'ellipse', from: { x: 200, y: 900 }, to: { x: 1900, y: 1900 }, filled: true, color: '#dc2626', size: 9, opacity: .3 },
  ];
  // Images without a visible pixel, 4 megapixel each: the canvas is replaced a few times between the objects.
  const hidden: Operation[] = Array.from({ length: 6 }, () => ({ type: 'image', data: empty, sourceSize: { width, height } }));
  const pixels = async (operations: Operation[]) => Buffer.from((await renderCanvas({ ...newDocument(width, height), background: 'transparent', operations })).getContext('2d').getImageData(0, 0, width, height).data);
  assert.ok((await pixels(seen.flatMap(op => [op, ...hidden]))).equals(await pixels(seen)));
});

describe('the place of text', () => {
  registerFont('sans-serif', false, fontFile('NotoSans-Regular')); registerFont('sans-serif', true, fontFile('SpaceGrotesk-Bold'));
  registerFont('serif', false, fontFile('Inter-Regular')); registerFont('monospace', false, fontFile('JetBrainsMono-Regular'));

  const text = (more: object): Operation => ({ type: 'text', at: { x: 100, y: 100 }, text: 'H', color: '#000000', size: 48, opacity: 1, ...more });
  /** The box around the pixels that are at least half covered: left, top, right, bottom. */
  const box = async (op: Operation) => {
    const { data } = (await renderCanvas({ ...newDocument(500, 500), background: 'transparent', operations: [op] })).getContext('2d').getImageData(0, 0, 500, 500);
    let [left, top, right, bottom] = [500, 500, -1, -1];
    for (let i = 3, n = 0; i < data.length; i += 4, n++) if (data[i] > 127) { const x = n % 500, y = (n - x) / 500; left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y); }
    return [left, top, right, bottom];
  };
  // Measured in Chrome with the same font files and drawOperation. Here it is at most 1 px away; the letter shapes of another system may add one.
  // Without the correction it is 6 to 28 px away, except for the small text.
  const measured: [string, object, number[]][] = [
    ['sans-serif of 48 px', {}, [105, 104, 130, 137]],
    ['sans-serif of 200 px', { size: 200 }, [119, 114, 228, 256]],
    ['bold of 200 px', { size: 200, bold: true }, [113, 113, 217, 253]],
    ['serif of 200 px', { size: 200, fontFamily: 'serif' }, [117, 114, 230, 259]],
    ['monospace of 200 px', { size: 200, fontFamily: 'monospace' }, [118, 108, 201, 254]],
    ['text of 13 px', { size: 13 }, [101, 101, 107, 109]],
    ['text of three lines', { text: 'H\nHH\nH', size: 60 }, [106, 104, 182, 302]],
    ['turned text of two lines', { text: 'HH\nH', size: 80, transform: [.6, .8, -.8, .6, 150, -50] }, [1, 100, 191, 230]],
    ['stretched text', { text: 'HH', transform: [2, 0, 0, 3, -100, -200] }, [109, 110, 232, 212]],
  ];
  for (const [name, more, expected] of measured) test(`${name} is where Chrome draws it`, async () => near(await box(text(more)), expected, 2, name));

  test('the baseline is the ascent out of ascent and descent of the font', () => {
    near([baselineOf(readFileSync(fontFile('NotoSans-Regular')))], [1069 / (1069 + 293)], 1e-9, 'Noto Sans');
    near([baselineOf(readFileSync(fontFile('JetBrainsMono-Regular')))], [1020 / (1020 + 300)], 1e-9, 'JetBrains Mono');
  });
});
