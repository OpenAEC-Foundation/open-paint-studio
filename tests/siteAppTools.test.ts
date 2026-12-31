import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { newDocument, type PaintDocument } from '../shared/document.js';
import { renderPng } from '../services/renderer.js';
import type { RenderedCanvas } from '../src/documentCommands.js';
import { readFileSync } from 'node:fs';
import { createSiteAppTools, siteAppToolDefinitions, MAX_CAPTURE_CHARS, type PaintHost } from '../src/siteAppTools.js';
import { installSiteAppTools } from '../src/supercloud/appTools.js';
import { apply } from '../src/module/commands.js';

async function render(doc: PaintDocument) {
  const canvas = createCanvas(doc.width, doc.height); canvas.getContext('2d').drawImage(await loadImage(await renderPng(doc)), 0, 0);
  return canvas as unknown as RenderedCanvas;
}
function setup(start = newDocument(64, 48, 'Proef')) {
  const state = { doc: start, past: [] as PaintDocument[], future: [] as PaintDocument[], busy: false };
  const host: PaintHost = {
    document: () => state.doc,
    commit(next) { state.past.push(state.doc); state.future = []; state.doc = next; },
    undo() { const previous = state.past.pop(); if (!previous) return false; state.future.unshift(state.doc); state.doc = previous; return true; },
    canUndo: () => state.past.length > 0, canRedo: () => state.future.length > 0,
    settings: () => ({ tool: 'brush', color: '#36363e', size: 8, opacity: 1, filled: false }),
    busy: () => state.busy, render,
    async capture(doc, width, height, type = 'image/png') {
      const canvas = createCanvas(width, height); canvas.getContext('2d').drawImage(await loadImage(await renderPng(doc)), 0, 0, width, height);
      return type === 'image/jpeg' ? canvas.toDataURL('image/jpeg', 80) : canvas.toDataURL('image/png');
    },
  };
  return { state, host, app: createSiteAppTools(host) };
}
async function pixel(doc: PaintDocument, x: number, y: number) {
  return Array.from((await render(doc)).getContext('2d')!.getImageData(x, y, 1, 1).data);
}

test('definitions: 6–13 paint_ tools with a Dutch description and an object schema', async () => {
  const { app } = setup();
  const definitions = await app.definitions();
  assert.ok(definitions.length >= 6 && definitions.length <= 13);
  assert.deepEqual(app.tools(), definitions.map(def => def.name));
  for (const def of definitions) {
    assert.match(def.name, /^paint_[a-z_]+$/);
    assert.ok(def.description.length > 10);
    assert.equal((def.inputSchema as { type: string }).type, 'object');
    assert.equal(JSON.stringify(def.inputSchema).includes('$schema'), false);
  }
  assert.ok(app.tools().includes('paint_vastleggen') && app.tools().includes('paint_undo') && app.tools().includes('paint_stand'));
});

test('errors are short codes', async () => {
  const { app, state } = setup();
  await assert.rejects(app.run('paint_nope'), /^Error: onbekende_tool$/);
  await assert.rejects(app.run('paint_tekenen', { vormen: [] }), /ongeldige_argumenten: vormen/);
  await assert.rejects(app.run('paint_tekenen', { vormen: [{ soort: 'rechthoek', van: { x: 1, y: 1 } }] }), /ongeldige_argumenten: vormen.0.naar/);
  await assert.rejects(app.run('paint_stand', { extra: 1 }), /ongeldige_argumenten/);
  await assert.rejects(app.run('paint_undo'), /niets_ongedaan_te_maken/);
  await assert.rejects(app.run('paint_laag_verwijderen', { indices: [0] }), /laag_bestaat_niet/);
  await assert.rejects(app.run('paint_bijsnijden', { x: 100, y: 100, breedte: 10, hoogte: 10 }), /buiten_afbeelding/);
  state.busy = true;
  await assert.rejects(app.run('paint_tekenen', { vormen: [{ soort: 'lijn', van: { x: 0, y: 0 }, naar: { x: 5, y: 5 } }] }), /^Error: bezig/);
  assert.equal((await app.run('paint_stand') as { lagen: number }).lagen, 0);
});

test('stand, drawing as one undo step, and reading layers', async () => {
  const { app, state } = setup();
  const before = await app.run('paint_stand') as Record<string, unknown>;
  assert.deepEqual(before, { naam: 'Proef', breedte: 64, hoogte: 48, achtergrond: '#ffffff', vectorenBewaren: true, lagen: 0,
    gereedschap: { soort: 'penseel', kleur: '#36363e', dikte: 8, dekking: 1, gevuld: false }, kanOngedaanMaken: false, kanOpnieuw: false });
  const after = await app.run('paint_tekenen', { vormen: [
    { soort: 'rechthoek', van: { x: 4, y: 4 }, naar: { x: 30, y: 30 }, kleur: '#dc2626', gevuld: true },
    { soort: 'ellips', van: { x: 34, y: 4 }, naar: { x: 60, y: 30 }, kleur: '#2563eb', dikte: 3 },
    { soort: 'lijn', van: { x: 0, y: 40 }, naar: { x: 63, y: 40 }, kleur: '#16a34a', dikte: 2 },
    { soort: 'tekst', op: { x: 2, y: 42 }, tekst: 'AEC', kleur: '#000000', dikte: 5, vet: true },
    { soort: 'penseel', punten: [{ x: 50, y: 44 }, { x: 60, y: 46 }] },
  ] }) as { lagen: number; kanOngedaanMaken: boolean };
  assert.equal(after.lagen, 5); assert.equal(after.kanOngedaanMaken, true); assert.equal(state.past.length, 1);
  assert.deepEqual(await pixel(state.doc, 15, 15), [220, 38, 38, 255]);
  const layers = await app.run('paint_lagen', { van: 1, aantal: 3 }) as { totaal: number; lagen: Record<string, unknown>[] };
  assert.equal(layers.totaal, 5);
  assert.deepEqual(layers.lagen.map(row => [row.index, row.soort]), [[1, 'ellips'], [2, 'lijn'], [3, 'tekst']]);
  assert.deepEqual(layers.lagen[0], { index: 1, soort: 'ellips', kleur: '#2563eb', dikte: 3, dekking: 1, gevuld: false, grenzen: { x: 34, y: 4, breedte: 26, hoogte: 26 } });
  assert.equal(layers.lagen[2].tekst, 'AEC');
  await app.run('paint_undo');
  assert.equal(state.doc.operations.length, 0);
});

test('changing, moving and deleting layers', async () => {
  const { app, state } = setup();
  await app.run('paint_tekenen', { vormen: [{ soort: 'rechthoek', van: { x: 0, y: 0 }, naar: { x: 10, y: 10 }, gevuld: true, kleur: '#000000' }, { soort: 'tekst', op: { x: 20, y: 20 }, tekst: 'a' }] });
  await app.run('paint_laag_wijzigen', { index: 0, kleur: '#2563eb', verschuif: { x: 20, y: 5 } });
  assert.deepEqual(await pixel(state.doc, 25, 10), [37, 99, 235, 255]);
  assert.deepEqual(await pixel(state.doc, 2, 2), [255, 255, 255, 255]);
  await app.run('paint_laag_wijzigen', { index: 1, tekst: 'b' });
  assert.equal(state.doc.operations[1].type === 'text' && state.doc.operations[1].text, 'b');
  await assert.rejects(app.run('paint_laag_wijzigen', { index: 0, tekst: 'x' }), /niet_voor_deze_laag/);
  await app.run('paint_laag_verwijderen', { indices: [0] });
  assert.deepEqual(state.doc.operations.map(op => op.type), ['text']);
  await app.run('paint_undo');
  assert.equal(state.doc.operations.length, 2);
});

test('crop, scale, rotate, filter and a new canvas', async () => {
  const { app, state } = setup();
  await app.run('paint_tekenen', { vormen: [{ soort: 'rechthoek', van: { x: 0, y: 0 }, naar: { x: 32, y: 48 }, gevuld: true, kleur: '#dc2626' }] });
  let out = await app.run('paint_draaien', { richting: 'rechts' }) as { breedte: number; hoogte: number };
  assert.deepEqual([out.breedte, out.hoogte], [48, 64]);
  assert.deepEqual(await pixel(state.doc, 24, 10), [220, 38, 38, 255]);
  out = await app.run('paint_schalen', { breedte: 24, hoogte: 32 }) as typeof out;
  assert.deepEqual([out.breedte, out.hoogte], [24, 32]);
  out = await app.run('paint_bijsnijden', { x: 0, y: 0, breedte: 24, hoogte: 16 }) as typeof out;
  assert.deepEqual([out.breedte, out.hoogte], [24, 16]);
  await app.run('paint_filter', { soort: 'grijswaarden' });
  const [r, g, b] = await pixel(state.doc, 12, 4);
  assert.ok(r === g && g === b);
  assert.deepEqual(state.doc.operations.map(op => op.type), ['rectangle']); // still a shape
  await app.run('paint_filter', { soort: 'aanpassen', helderheid: 100 });
  assert.deepEqual(await pixel(state.doc, 12, 4), [255, 255, 255, 255]);
  await app.run('paint_nieuw', { breedte: 20, hoogte: 10, naam: 'Leeg', achtergrond: 'transparent' });
  assert.deepEqual([state.doc.name, state.doc.width, state.doc.background, state.doc.operations.length], ['Leeg', 20, 'transparent', 0]);
  await assert.rejects(app.run('paint_schalen', { breedte: 4096, hoogte: 4096 }), /te_groot/);
  for (let i = 0; i < 6; i++) await app.run('paint_undo');
  assert.deepEqual([state.doc.width, state.doc.height, state.doc.operations.length], [64, 48, 1]);
});

test('without retained vectors a drawing becomes one image layer', async () => {
  const { app, state } = setup({ ...newDocument(32, 32), retainVectors: false });
  await app.run('paint_tekenen', { vormen: [{ soort: 'lijn', van: { x: 0, y: 16 }, naar: { x: 31, y: 16 }, kleur: '#2563eb', dikte: 4 }] });
  assert.deepEqual(state.doc.operations.map(op => op.type), ['image']);
  assert.deepEqual(await pixel(state.doc, 16, 16), [37, 99, 235, 255]);
});

test('capture is a small PNG data URL', async () => {
  const { app } = setup(newDocument(1200, 800));
  const shot = await app.run('paint_vastleggen', { maximaal: 300 }) as { afbeelding: string; breedte: number; hoogte: number; origineel: object };
  assert.match(shot.afbeelding, /^data:image\/png;base64,/);
  assert.deepEqual([shot.breedte, shot.hoogte, shot.origineel], [300, 200, { breedte: 1200, hoogte: 800 }]);
  const decoded = await loadImage(Buffer.from(shot.afbeelding.split(',')[1], 'base64'));
  assert.deepEqual([decoded.width, decoded.height], [300, 200]);
  assert.equal(JSON.parse(JSON.stringify(shot)).breedte, 300);
});

test('calls run one after the other', async () => {
  const { app, state } = setup();
  await Promise.all([1, 2, 3].map(i => app.run('paint_tekenen', { vormen: [{ soort: 'lijn', van: { x: i, y: 0 }, naar: { x: i, y: 5 } }] })));
  assert.equal(state.doc.operations.length, 3); assert.equal(state.past.length, 3);
});

test('installs on a browser window, not under Tauri, and loads the tools on the first call', async () => {
  const { host } = setup();
  const browser = {} as Window & { __OPDS_APP__?: { run: (name: string, args?: object) => Promise<unknown>; tools: () => Promise<string[]> } };
  const remove = installSiteAppTools(host, browser as never);
  assert.equal(typeof browser.__OPDS_APP__!.run, 'function');
  assert.deepEqual(await browser.__OPDS_APP__!.tools(), siteAppToolDefinitions.map(def => def.name));
  assert.equal((await browser.__OPDS_APP__!.run('paint_stand') as { naam: string }).naam, 'Proef');
  remove(); assert.equal(browser.__OPDS_APP__, undefined);
  const tauri = { __TAURI_INTERNALS__: {} } as unknown as Window & { __OPDS_APP__?: unknown };
  installSiteAppTools(host, tauri as never);
  assert.equal(tauri.__OPDS_APP__, undefined);
});

test('mcp-tools.json next to the bundle matches the tools, with bevestigen on every tool that changes the drawing', () => {
  const file = JSON.parse(readFileSync(new URL('../src/supercloud/mcp-tools.json', import.meta.url), 'utf8'));
  assert.deepEqual(file, JSON.parse(JSON.stringify(siteAppToolDefinitions)), 'run: pnpm tools:manifest');
  const reading = file.filter((def: { bevestigen?: boolean }) => !def.bevestigen).map((def: { name: string }) => def.name);
  assert.deepEqual(reading, ['paint_stand', 'paint_lagen', 'paint_vastleggen']);
});

test('stand names the file from Docs when one is open', async () => {
  const { host } = setup();
  const app = createSiteAppTools({ ...host, file: () => ({ naam: 'foto.png', versie: 3, alleenLezen: false, nietOpgeslagen: true }) });
  assert.deepEqual((await app.run('paint_stand') as { bestand: unknown }).bestand, { naam: 'foto.png', versie: 3, alleenLezen: false, nietOpgeslagen: true });
});

test('a capture of a busy photo stays under the answer limit of the contract', async () => {
  const { app, state } = setup(newDocument(1600, 1200));
  const noise = createCanvas(400, 300), ctx = noise.getContext('2d'), pixels = ctx.createImageData(400, 300);
  for (let i = 0; i < pixels.data.length; i++) pixels.data[i] = (i * 2654435761) >>> 24;
  ctx.putImageData(pixels, 0, 0);
  state.doc = { ...state.doc, operations: [{ type: 'image', data: noise.toDataURL('image/png'), sourceSize: { width: 1600, height: 1200 } }] };
  const shot = await app.run('paint_vastleggen', {}) as { afbeelding: string; breedte: number };
  assert.ok(shot.afbeelding.length <= MAX_CAPTURE_CHARS, `${shot.afbeelding.length} characters`);
  assert.ok(shot.breedte >= 32, 'still large enough to see something');
});

test('exporteren hands the request to Docs, refuses without Docs and asks for a name with a format', async () => {
  const { app, host } = setup();
  await assert.rejects(app.run('paint_exporteren'), /^Error: geen_docs/);
  const requests: unknown[] = [];
  host.exportToDocs = async request => { requests.push(request); return { naam: 'plan.png', versie: 2, kopie: false }; };
  assert.deepEqual(await app.run('paint_exporteren'), { naam: 'plan.png', versie: 2, kopie: false });
  await app.run('paint_exporteren', { naam: ' ontwerp ', formaat: 'ifcx' });
  assert.deepEqual(requests, [{ naam: undefined, formaat: undefined }, { naam: 'ontwerp', formaat: 'ifcx' }]);
  await assert.rejects(app.run('paint_exporteren', { formaat: 'jpeg' }), /^Error: ongeldige_argumenten: formaat alleen met een naam/);
  await assert.rejects(app.run('paint_exporteren', { naam: 'x', formaat: 'gif' }), /^Error: ongeldige_argumenten: formaat/);
  assert.equal(requests.length, 2);
  assert.equal(siteAppToolDefinitions.find(def => def.name === 'paint_exporteren')?.bevestigen, true);
});

test('the tools run the commands of the module, and keep their own refusals', async () => {
  const { app, state } = setup();
  const drawn = await apply('draw.shapes', { shapes: [{ kind: 'rectangle', from: { x: 4, y: 4 }, to: { x: 30, y: 30 }, filled: true }, { kind: 'line', from: { x: 0, y: 40 }, to: { x: 63, y: 40 } }] },
    state.doc, { render, style: { color: '#36363e', size: 8, opacity: 1, filled: false, font: 'sans-serif', bold: false } });
  // A field of another kind was always ignored, and still is.
  await app.run('paint_tekenen', { vormen: [{ soort: 'rechthoek', van: { x: 4, y: 4 }, naar: { x: 30, y: 30 }, gevuld: true, tekst: 'x' }, { soort: 'lijn', van: { x: 0, y: 40 }, naar: { x: 63, y: 40 }, gevuld: true }] });
  assert.deepEqual(state.doc, drawn.doc);
  const turned = await apply('image.rotate', { direction: 'left' }, state.doc, { render });
  await app.run('paint_draaien', { richting: 'links' });
  assert.deepEqual(state.doc, turned.doc);
  const sepia = await apply('image.filter', { kind: 'sepia' }, state.doc, { render });
  await app.run('paint_filter', { soort: 'sepia', helderheid: 50 }); // ignored, as before
  assert.deepEqual(state.doc, sepia.doc);
  const steps = state.past.length;
  await app.run('paint_laag_wijzigen', { index: 1 }); // nothing to change: still one step
  assert.equal(state.past.length, steps + 1);
  const before = state.doc;
  for (const [args, error] of [
    [{ index: 1, gevuld: true }, /^Error: niet_voor_deze_laag: gevuld kan niet bij een lijn$/],
    [{ index: 0, tekst: 'a' }, /^Error: niet_voor_deze_laag: tekst kan niet bij een rechthoek$/],
    [{ index: 1, dekking: 0.5, tekst: 'a' }, /^Error: niet_voor_deze_laag: tekst kan niet bij een lijn$/],
    [{ index: 5, kleur: '#000000' }, /^Error: laag_bestaat_niet: index 5, er zijn 2 lagen$/],
  ] as const) await assert.rejects(app.run('paint_laag_wijzigen', args), error);
  await assert.rejects(app.run('paint_laag_verwijderen', { indices: [0, 9] }), /^Error: laag_bestaat_niet: index 9, er zijn 2 lagen$/);
  for (const [vorm, error] of [
    [{ soort: 'ellips', van: { x: 1, y: 1 } }, /^Error: ongeldige_argumenten: vormen\.0\.naar ontbreekt voor ellips$/],
    [{ soort: 'tekst', tekst: 'a' }, /^Error: ongeldige_argumenten: vormen\.0\.op ontbreekt voor tekst$/],
    [{ soort: 'penseel' }, /^Error: ongeldige_argumenten: vormen\.0\.punten ontbreekt voor penseel$/],
  ] as const) await assert.rejects(app.run('paint_tekenen', { vormen: [vorm] }), error);
  // A coordinate beyond ±8192 is named by its place again: the shape and the Dutch field.
  const line = { soort: 'lijn', van: { x: 1, y: 1 }, naar: { x: 5, y: 5 } };
  for (const [vormen, error] of [
    [[{ soort: 'rechthoek', van: { x: 9000, y: 1 }, naar: { x: 5, y: 5 } }], /^Error: ongeldige_argumenten: vormen\.0\.van\.x is at most 8192$/],
    [[line, { ...line, naar: { x: 5, y: -9000 } }], /^Error: ongeldige_argumenten: vormen\.1\.naar\.y is at least -8192$/],
    [[line, { soort: 'tekst', tekst: 'a', op: { x: 1, y: 9000 } }], /^Error: ongeldige_argumenten: vormen\.1\.op\.y is at most 8192$/],
    [[{ soort: 'penseel', punten: [{ x: 1, y: 1 }, { x: -9000, y: 1 }] }], /^Error: ongeldige_argumenten: vormen\.0\.punten\.1\.x is at least -8192$/],
  ] as const) await assert.rejects(app.run('paint_tekenen', { vormen }), error);
  await assert.rejects(app.run('paint_laag_wijzigen', { index: 0, verschuif: { x: 9000, y: 0 } }), /^Error: ongeldige_argumenten: verschuif\.x is at most 8192$/);
  await assert.rejects(app.run('paint_laag_wijzigen', { index: 1, verschuif: { x: 0, y: -9000 } }), /^Error: ongeldige_argumenten: verschuif\.y is at least -8192$/);
  assert.equal(state.past.length, steps + 1, 'a refusal is no undo step');
  assert.equal(state.doc, before, 'a refusal changes nothing');
  const full = { ...newDocument(16, 16), operations: Array.from({ length: 2000 }, () => ({ type: 'brush' as const, points: [{ x: 1, y: 1 }], color: '#000000', size: 1, opacity: 1 })) };
  await assert.rejects(setup(full).app.run('paint_tekenen', { vormen: [{ soort: 'penseel', punten: [{ x: 2, y: 2 }] }] }), /^Error: te_veel_lagen: maximaal 2000$/);
});
