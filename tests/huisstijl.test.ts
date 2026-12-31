// The house style of the company (issue #23): what the app takes from the Rust side, and where the logo goes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { operationSchema } from '../shared/document.js';
import { OPENAEC_HOUSE_STYLE, OPENAEC_PALETTE, displayPath, fetchHouseStyle, firstTradeName, houseStyleOf, huisstijlErrorLabel, loadHouseStyle, loadTradeNames, logoOperation, svgShape, watermarkOperation, type Installed, type HuisstijlColor } from '../src/huisstijl.js';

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

test('the watermark is one image object, large and in the middle, in the shape of the logo', () => {
  for (const doc of [{ width: 1200, height: 800 }, { width: 600, height: 1800 }, { width: 3000, height: 200 }, { width: 1, height: 1 }]) {
    for (const logo of [{ width: 400, height: 100 }, { width: 100, height: 300 }, { width: 6000, height: 2000 }]) {
      const op = watermarkOperation({ data: png, ...logo }, doc);
      assert(op.type === 'image' && op.sourceSize && op.transform && op.id);
      // An ordinary image object: no field of its own for how see-through it is.
      assert.deepEqual(Object.keys(op).sort(), ['data', 'id', 'sourceSize', 'transform', 'type']);
      const [a, b, c, d, x, y] = op.transform, w = op.sourceSize.width * a, h = op.sourceSize.height * d;
      assert.equal(b, 0); assert.equal(c, 0); assert.equal(a, d);
      assert(Math.abs(w / h - logo.width / logo.height) < 0.01, `shape ${JSON.stringify({ doc, logo })}`);
      assert(Math.abs(x + w / 2 - doc.width / 2) < 1e-6 && Math.abs(y + h / 2 - doc.height / 2) < 1e-6, `middle ${JSON.stringify({ doc, logo })}`);
      assert(Math.abs(Math.max(w / doc.width, h / doc.height) - 0.6) < 1e-6, `large ${JSON.stringify({ doc, logo })}`);
    }
  }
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

test('errors of the SuperCloud each have their own sentence', () => {
  assert.equal(huisstijlErrorLabel('offline'), 'huisstijlErrorOffline');
  assert.equal(huisstijlErrorLabel('signed_out'), 'huisstijlErrorSignedOut');
  assert.equal(huisstijlErrorLabel('unauthorized'), 'huisstijlErrorUnauthorized');
  for (const code of ['forbidden', 'not_your_environment']) assert.equal(huisstijlErrorLabel(code), 'huisstijlErrorForbidden');
  assert.equal(huisstijlErrorLabel('not_found'), 'huisstijlErrorNotFound');
  assert.equal(huisstijlErrorLabel('failed'), 'huisstijlErrorFetch');
  assert.equal(huisstijlErrorLabel('constructor'), 'huisstijlErrorGeneric');
});

test('the trade name that is chosen now comes first, else the default one', () => {
  const names = [{ naam: 'Advies' }, { naam: 'Bouw', standaard: true }, { naam: 'Civiel' }];
  assert.equal(firstTradeName(names, 'Civiel'), 'Civiel');
  assert.equal(firstTradeName(names, 'Weg'), 'Bouw');
  assert.equal(firstTradeName([{ naam: 'Advies' }]), 'Advies');
  assert.equal(firstTradeName([]), '');
});

test('fetching gives the environment and the trade name, and reads the logo', async () => {
  const calls: { command: string; args: unknown }[] = [];
  const cloud = installed([{ key: 'primary', hex: '#1F6F43' }], { origin: 'cloud', host: 'voorbeeld.cloud.example', view: 'lid', logo: 'C:\\Huisstijl\\logo.png', updated: '2026-12-01 10:00:00', warnings: ['Weinig contrast'], skipped: ['logo white: offline', ''] });
  const invoke = async (command: string, args: unknown) => { calls.push({ command, args }); return command === 'huisstijl_fetch' ? cloud : command === 'huisstijl_logo' ? png : [{ naam: 'Bouwbedrijf BV', standaard: true }, { naam: '' }, null]; };
  Object.assign(globalThis, { window: { __TAURI_INTERNALS__: { invoke } } });
  try {
    assert.deepEqual(await loadTradeNames('voorbeeld'), [{ naam: 'Bouwbedrijf BV', standaard: true }]);
    const style = await fetchHouseStyle('voorbeeld', 'Bouwbedrijf BV');
    assert.equal(style.origin, 'cloud'); assert.equal(style.logo, png); assert.deepEqual(style.colors, ['#1f6f43']); assert.deepEqual(style.warnings, ['Weinig contrast', 'logo white: offline']);
    await fetchHouseStyle('voorbeeld', '');
  } finally { delete (globalThis as { window?: unknown }).window; }
  assert.deepEqual(calls.map(call => call.command), ['huisstijl_trade_names', 'huisstijl_fetch', 'huisstijl_logo', 'huisstijl_fetch', 'huisstijl_logo']);
  assert.deepEqual(calls[0].args, { host: 'voorbeeld' }); assert.deepEqual(calls[1].args, { host: 'voorbeeld', tradeName: 'Bouwbedrijf BV' }); assert.deepEqual(calls[3].args, { host: 'voorbeeld', tradeName: null });
});

test('a folder is shown as a person writes it, without the \\\\?\\ prefix of Windows', () => {
  assert.equal(displayPath('\\\\?\\UNC\\server\\share\\Huisstijl'), '\\\\server\\share\\Huisstijl');
  assert.equal(displayPath('\\\\?\\C:\\Huisstijl\\Bouwbedrijf'), 'C:\\Huisstijl\\Bouwbedrijf');
  assert.equal(displayPath('\\\\?\\unc\\nas\\x'), '\\\\nas\\x');
  for (const path of ['C:\\x', '\\\\server\\share', '/home/x/huisstijl', '']) assert.equal(displayPath(path), path);
  assert.equal(houseStyleOf({ ...installed([]), dir: '\\\\?\\UNC\\nas\\bedrijf\\huisstijl' }, null).dir, '\\\\nas\\bedrijf\\huisstijl');
  assert.equal(houseStyleOf({ ...installed([], { tradeName: '', brand: '' }), dir: '\\\\?\\C:\\Huisstijl\\Bouwbedrijf' }, null).name, 'Bouwbedrijf');
});

test('the dialog knows the trade name, the environment and the logo file', () => {
  const cloud = houseStyleOf(installed([], { origin: 'cloud', host: 'bouwbedrijf.open-aec.com', tradeName: 'Bouwbedrijf Noord', logo: 'C:\\Huisstijl\\logo.svg' }), png);
  assert.equal(cloud.origin, 'cloud'); assert.equal(cloud.tradeName, 'Bouwbedrijf Noord'); assert.equal(cloud.host, 'bouwbedrijf.open-aec.com'); assert.equal(cloud.logoFile, 'C:\\Huisstijl\\logo.svg');
  const folder = houseStyleOf(installed([]), null);
  assert.equal(folder.host, undefined); assert.equal(folder.logoFile, undefined);
});

test('the shape of an SVG logo: its size, or its viewBox when it has none', () => {
  const svg = (root: string, base64 = false) => {
    const source = `<?xml version="1.0"?><svg ${root}><rect stroke-width="3" width="5" height="5"/></svg>`;
    return base64 ? `data:image/svg+xml;base64,${Buffer.from(source).toString('base64')}` : `data:image/svg+xml,${encodeURIComponent(source)}`;
  };
  assert.deepEqual(svgShape(svg('xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 100"')), { width: 4, height: 1 });
  assert.deepEqual(svgShape(svg('viewBox="0,0,300,600"', true)), { width: 0.5, height: 1 });
  assert.deepEqual(svgShape(svg('width="120" height="40px" viewBox="0 0 10 10"')), { width: 120, height: 40 });
  assert.deepEqual(svgShape(svg('width="100%" height="100%" viewBox="0 0 200 50"', true)), { width: 4, height: 1 });
  assert.deepEqual(svgShape(svg('width="200" viewBox="0 0 200 50"')), { width: 200, height: 50 });
  assert.deepEqual(svgShape(svg("height='1in' viewBox='0 0 2 1'")), { width: 192, height: 96 });
  assert.equal(svgShape(svg('xmlns="http://www.w3.org/2000/svg"')), null);
  assert.equal(svgShape(svg('viewBox="0 0 0 10"')), null);
  assert.equal(svgShape(png), null);
  assert.equal(svgShape('data:image/svg+xml;base64,@@@'), null);
});

test('looking again reads the logo only when the folder or its logo file changed', async () => {
  const calls: string[] = [], logoFile = 'C:\\Huisstijl\\logo.png';
  let status: Installed | null = installed([{ key: 'primary', hex: '#123456' }], { logo: logoFile });
  const invoke = async (command: string) => { calls.push(command); return command === 'huisstijl_status' ? status : command === 'huisstijl_logo' ? png : null; };
  Object.assign(globalThis, { window: { __TAURI_INTERNALS__: { invoke } } });
  try {
    const first = await loadHouseStyle();
    assert.equal(first.logo, png); assert.deepEqual(calls, ['huisstijl_status', 'huisstijl_logo']);
    // Other colours and another name, the same logo file: no new logo.
    calls.length = 0; status = installed([{ key: 'primary', hex: '#654321' }], { logo: logoFile, tradeName: 'Ander' });
    const again = await loadHouseStyle(first);
    assert.deepEqual(calls, ['huisstijl_status']); assert.equal(again.logo, png); assert.equal(again.name, 'Ander'); assert.deepEqual(again.colors, ['#654321']);
    // Another logo file, or another folder: the logo is read again.
    calls.length = 0; status = installed([], { logo: 'C:\\Huisstijl\\nieuw.png' });
    await loadHouseStyle(again); assert.deepEqual(calls, ['huisstijl_status', 'huisstijl_logo']);
    calls.length = 0; status = { ...installed([], { logo: logoFile }), dir: 'D:\\Ander' };
    await loadHouseStyle(again); assert.deepEqual(calls, ['huisstijl_status', 'huisstijl_logo']);
    // Fetched again by another tool: the same file, changed in Beheer.
    calls.length = 0; status = installed([], { logo: logoFile, updated: '2026-12-01' });
    await loadHouseStyle(again); assert.deepEqual(calls, ['huisstijl_status', 'huisstijl_logo']);
    calls.length = 0; status = null;
    assert.equal(await loadHouseStyle(again), OPENAEC_HOUSE_STYLE); assert.deepEqual(calls, ['huisstijl_status']);
  } finally { delete (globalThis as { window?: unknown }).window; }
});
