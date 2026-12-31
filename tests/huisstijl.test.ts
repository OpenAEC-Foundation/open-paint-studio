// The house style of the company (issue #23): what the app takes from the Rust side, and where the logo goes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { operationSchema } from '../shared/document.js';
import { OPENAEC_HOUSE_STYLE, OPENAEC_PALETTE, houseStyleOf, huisstijlErrorLabel, loadHouseStyle, logoOperation, type Installed, type HuisstijlColor } from '../src/huisstijl.js';

const installed = (colors: HuisstijlColor[], more: Partial<Installed['summary']> = {}): Installed => ({
  dir: 'C:\\Huisstijl\\Bouwbedrijf',
  summary: { origin: 'map', host: '', tradeName: 'Bouwbedrijf BV', brand: 'Bouwbedrijf', view: 'beheer', colors, fonts: {}, stationery: [], drawingFrames: 0, warnings: [], skipped: [], ...more },
});
const png = 'data:image/png;base64,iVBORw0KGgo=';

test('without a house style everything stays OpenAEC', () => {
  assert.deepEqual(houseStyleOf(null, null), { origin: 'openaec', name: 'OpenAEC', colors: [], logo: null, warnings: [] });
  assert.equal(houseStyleOf(null, png), OPENAEC_HOUSE_STYLE);
});

test('the main colours come first, without doubles or wrong ones, at most 15', () => {
  const style = houseStyleOf(installed([
    { key: 'extra', hex: '#111111' }, { key: 'background', hex: '#FFFFFF' }, { key: 'accent', hex: '#E11D48' },
    { key: 'broken', hex: 'red' }, { key: 'empty', hex: '' }, { key: 'short', hex: '#fff' }, { key: 'primary', hex: '#1E3A5F' },
    { key: 'text', hex: '#222222' }, { key: 'secondary', hex: '#f59e0b' }, { key: 'twice', hex: '#1e3a5f' }, { key: 'other', hex: '#333333' },
  ], { warnings: ['Kleur broken is geen #RRGGBB: RED', ''] }), png);
  assert.deepEqual(style.colors, ['#1e3a5f', '#f59e0b', '#e11d48', '#222222', '#ffffff', '#111111', '#333333']);
  assert.equal(style.origin, 'map'); assert.equal(style.name, 'Bouwbedrijf BV'); assert.equal(style.logo, png); assert.equal(style.dir, 'C:\\Huisstijl\\Bouwbedrijf');
  assert.deepEqual(style.warnings, ['Kleur broken is geen #RRGGBB: RED']);
  const many = houseStyleOf(installed(Array.from({ length: 20 }, (_, n) => ({ key: `c${n}`, hex: `#0000${n.toString(16).padStart(2, '0')}` }))), null);
  assert.equal(many.colors.length, 15); assert.equal(many.colors[0], '#000000'); assert.equal(many.logo, null);
});

test('empty or missing fields never throw', () => {
  const style = houseStyleOf({ dir: '', summary: { origin: 'cloud' } as Installed['summary'] }, 'not a data url');
  assert.deepEqual(style, { origin: 'cloud', name: 'OpenAEC', colors: [], logo: null, warnings: [] });
  assert.equal(houseStyleOf(installed([], { tradeName: '' }), null).name, 'Bouwbedrijf');
});

test('the logo keeps its shape, bottom right, inside the canvas', () => {
  for (const doc of [{ width: 1200, height: 800 }, { width: 600, height: 1800 }, { width: 3000, height: 200 }, { width: 10, height: 6 }, { width: 1, height: 1 }]) {
    for (const logo of [{ width: 400, height: 100 }, { width: 100, height: 300 }, { width: 6000, height: 2000 }]) {
      const op = logoOperation({ data: png, ...logo }, doc);
      assert.doesNotThrow(() => operationSchema.parse(op));
      assert(op.type === 'image' && op.sourceSize && op.transform && op.id);
      const [a, b, c, d, x, y] = op.transform, w = op.sourceSize.width * a, h = op.sourceSize.height * d;
      assert.equal(b, 0); assert.equal(c, 0); assert.equal(a, d);
      assert(Math.abs(w / h - logo.width / logo.height) < 0.01, `shape ${JSON.stringify({ doc, logo })}`);
      const eps = 1e-9;
      assert(x >= -eps && y >= -eps && x + w <= doc.width + eps && y + h <= doc.height + eps, `inside ${JSON.stringify({ doc, logo })}`);
      // Bottom right: the gap to the right and bottom edge is the same, and no larger than the margin.
      const right = doc.width - x - w, bottom = doc.height - y - h, margin = 0.03 * Math.min(doc.width, doc.height);
      assert(right <= margin + eps && bottom <= margin + eps);
      assert(Math.abs(right - bottom) < 1e-6);
    }
  }
  const op = logoOperation({ data: png, width: 400, height: 100 }, { width: 1200, height: 800 });
  assert(op.type === 'image' && op.transform && op.sourceSize);
  assert(Math.abs(op.sourceSize.width * op.transform[0] - 0.18 * 1200) < 1e-6);
  assert(Math.abs(op.transform[4] - (1200 - 24 - 216)) < 1e-6 && Math.abs(op.transform[5] - (800 - 24 - 54)) < 1e-6);
  assert.throws(() => logoOperation({ data: 'data:image/svg+xml;base64,PHN2Zy8+', width: 10, height: 10 }, { width: 100, height: 100 }));
});

test('the OpenAEC palette is the palette of the app', () => {
  // App.tsx shows this list itself, with no copy of its own; the 30 colours are those it always had.
  const source = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /const palette = \[/);
  assert.match(source, /<div className="palette">\{OPENAEC_PALETTE\.map\(/);
  assert.deepEqual(OPENAEC_PALETTE, ['#36363e', '#ffffff', '#a1a1aa', '#d97706', '#f59e0b', '#ea580c', '#dc2626', '#e11d48', '#9333ea', '#4f46e5', '#2563eb', '#0891b2', '#0d9488', '#16a34a', '#65a30d', '#854d0e', '#78716c', '#e7e5e4', '#fcd34d', '#fed7aa', '#fecaca', '#fbcfe8', '#e9d5ff', '#c7d2fe', '#bfdbfe', '#a5f3fc', '#99f6e4', '#bbf7d0', '#d9f99d', '#d6d3d1']);
});

test('outside the desktop app the house style is OpenAEC, without asking anything', async () => {
  const fetched: unknown[] = [], realFetch = globalThis.fetch;
  globalThis.fetch = (async (...args: unknown[]) => { fetched.push(args); throw new Error('no network'); }) as typeof fetch;
  try { assert.equal(await loadHouseStyle(), OPENAEC_HOUSE_STYLE); }
  finally { globalThis.fetch = realFetch; }
  assert.deepEqual(fetched, []);
});

test('errors of a folder say so', () => {
  assert.equal(huisstijlErrorLabel('brand.yaml: brand.name is missing'), 'huisstijlErrorFolder');
  assert.equal(huisstijlErrorLabel(new Error('C:\\x\\brand.yaml: The system cannot find the file specified.')), 'huisstijlErrorFolder');
  assert.equal(huisstijlErrorLabel('Access is denied.'), 'huisstijlErrorGeneric');
  assert.equal(huisstijlErrorLabel(undefined), 'huisstijlErrorGeneric');
});
