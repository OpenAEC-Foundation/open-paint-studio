import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { webcrypto } from 'node:crypto';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'fflate';
import { createCanvas, loadImage, type Canvas } from '@napi-rs/canvas';
import { documentSchema, newDocument, withIds, type PaintDocument } from '../shared/document.js';
import { renderPng } from '../services/renderer.js';
import { encodeRasterIfcx, ifcxbBytes, places, readIfcxText, textOfIfcx } from '../shared/ifcx.js';
import { projectText } from '../src/project.js';
import { filterDocument, fixFills, flatten, transformDocument, type RenderedCanvas } from '../src/documentCommands.js';
import { createSiteAppTools, type PaintHost } from '../src/siteAppTools.js';
import { logoOperation, watermarkOperation } from '../src/module/logo.js';
import { apply, checkParams, notOfKind, commands, create, currentDocument, moduleCommands, open, provide, run as runInFront, told, write, type Context, type ExportFormat } from '../src/module/commands.js';

async function render(doc: PaintDocument) {
  const canvas = createCanvas(doc.width, doc.height); canvas.getContext('2d').drawImage(await loadImage(await renderPng(doc)), 0, 0);
  return canvas as unknown as RenderedCanvas;
}
async function capture(doc: PaintDocument, width: number, height: number, type: 'image/png' | 'image/jpeg' = 'image/png') {
  const canvas = createCanvas(width, height); canvas.getContext('2d').drawImage(await loadImage(await renderPng(doc)), 0, 0, width, height);
  return type === 'image/jpeg' ? canvas.toDataURL('image/jpeg', 80) : canvas.toDataURL('image/png');
}
async function pixel(doc: PaintDocument, x: number, y: number) {
  return Array.from((await render(doc)).getContext('2d')!.getImageData(x, y, 1, 1).data);
}
const tool = { color: '#36363e', size: 8, opacity: 1, filled: false, font: 'sans-serif' as const, bold: false };
const ctx: Context = { render, capture, style: tool };
/** Runs a command, and checks that the drawing it got stayed as it was. */
async function run(id: string, params: Record<string, unknown>, doc: PaintDocument, context = ctx) {
  const before = structuredClone(doc), result = await apply(id, params, doc, context);
  assert.deepEqual(doc, before, `${id} changed the drawing it got`);
  return result;
}
async function changed(id: string, params: Record<string, unknown>, doc: PaintDocument) {
  const { doc: next } = await run(id, params, doc);
  assert.ok(next, `${id} gave no drawing`);
  return next;
}
/** The old assistant tools, as the reference for what the commands do. */
function siteApp(start: PaintDocument) {
  const state = { doc: start };
  const host: PaintHost = {
    document: () => state.doc, commit(next) { state.doc = next; }, undo: () => false, canUndo: () => false, canRedo: () => false,
    settings: () => ({ tool: 'brush', color: tool.color, size: tool.size, opacity: tool.opacity, filled: tool.filled }), busy: () => false, render, capture,
  };
  return { state, app: createSiteAppTools(host) };
}
const drawing = () => changed('draw.shapes', { shapes: [
  { kind: 'rectangle', from: { x: 4, y: 4 }, to: { x: 30, y: 30 }, color: '#dc2626', filled: true },
  { kind: 'ellipse', from: { x: 34, y: 4 }, to: { x: 60, y: 30 }, color: '#2563eb', size: 3 },
  { kind: 'line', from: { x: 0, y: 40 }, to: { x: 63, y: 40 }, color: '#16a34a', size: 2 },
  { kind: 'text', at: { x: 2, y: 42 }, text: 'AEC', color: '#000000', size: 5, bold: true },
  { kind: 'brush', points: [{ x: 50, y: 44 }, { x: 60, y: 46 }] },
] }, newDocument(64, 48, 'Proef'));

// The rules of `the_list` in scripts/check_tool.py of the Blueprint, and of docs/voor-agents.md.
const IDENTITY = /^[a-z][A-Za-z0-9]*\.[a-z][A-Za-z0-9]*$/;
const ALWAYS = ['app.folders', 'app.screenshot', 'document.inspect', 'document.preview', 'file.new', 'file.open', 'file.save'];
const REQUIRED = [...ALWAYS, 'file.saveAs', 'file.close', 'edit.undo', 'edit.redo', 'document.select'];
type Schema = Record<string, unknown> & { properties?: Record<string, Schema>; items?: Schema; anyOf?: Schema[]; oneOf?: Schema[]; required?: string[] };
/** Where an assistant has to guess: an object without fields or a list without items, and no example (`guesses`). */
function guesses(schema: Schema, at: string): string[] {
  const parts: [Schema, string][] = [...(['anyOf', 'oneOf'] as const).flatMap(name => (schema[name] ?? []).map(part => [part, at] as [Schema, string]))];
  parts.push(...Object.entries(schema.properties ?? {}).map(([name, field]) => [field, `${at}.${name}`] as [Schema, string]));
  for (const [name, mark] of [['items', '[]'], ['additionalProperties', '.*']] as const) if (typeof schema[name] === 'object' && schema[name]) parts.push([schema[name] as Schema, at + mark]);
  const kinds = Array.isArray(schema.type) ? schema.type : [schema.type];
  const empty = (kinds.includes('object') && !schema.properties && typeof schema.additionalProperties !== 'object') || (kinds.includes('array') && !schema.items);
  return [...(empty && !schema.examples ? [at] : []), ...parts.flatMap(([part, place]) => guesses(part, place))];
}
/** Every parameter, also within objects and lists, has a kind. */
function kindless(schema: Schema, at: string): string[] {
  const own = Object.entries(schema.properties ?? {}).flatMap(([name, field]) => [
    ...(['type', 'enum', 'anyOf', 'oneOf'].some(key => key in field) ? [] : [`${at}.${name}`]), ...kindless(field, `${at}.${name}`),
  ]);
  return [...own, ...(schema.items ? kindless(schema.items, `${at}[]`) : [])];
}
const words = (text: string) => new Set(text.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9:+]+/).filter(Boolean));

test('commands.json: every command is one a person and a program can use (the_list)', () => {
  const ids = commands.map(command => command.id);
  assert.deepEqual(ids.filter(id => !IDENTITY.test(id)), [], 'every command is called group.name');
  assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), [], 'no command is there twice');
  for (const command of commands) {
    assert.deepEqual(Object.keys(command).filter(key => !['id', 'description', 'params', 'needsApp', 'changes', 'newDocument', 'typing', 'keywords'].includes(key)), [], `${command.id}: only the fields of openaec_command::Command`);
    assert.ok(typeof command.description === 'string' && command.description.length > 10 && /[.)]$/.test(command.description), `${command.id} says what it does`);
    assert.equal(typeof command.needsApp, 'boolean'); assert.equal(typeof command.changes, 'boolean');
    for (const flag of ['newDocument', 'typing'] as const) assert.ok(command[flag] === undefined || command[flag] === true, `${command.id}.${flag} is true or left out`);
    const { params } = command;
    assert.equal(params.type, 'object', `${command.id}: params is an object`);
    assert.equal(params.additionalProperties, false, `${command.id} refuses other parameters`);
    assert.equal(typeof params.properties, 'object', `${command.id}: params has properties`);
    for (const name of params.required ?? []) assert.ok(name in params.properties, `${command.id}: ${name} is required and known`);
    assert.deepEqual(kindless(params as Schema, command.id), [], 'every parameter has a kind');
    assert.deepEqual(guesses(params as Schema, command.id), [], 'every object and list says what goes in it');
    // A newDocument command can drop unsaved changes, unless there are tabs.
    if (command.newDocument) assert.ok(ids.includes('document.select') || 'discard' in params.properties, `${command.id} takes discard`);
  }
  assert.deepEqual(REQUIRED.filter(id => !ids.includes(id)), [], 'the commands every tool has are there');
  const select = commands.find(command => command.id === 'document.select')!;
  assert.deepEqual([select.params.required, select.params.properties.index?.type], [['index'], 'integer'], 'with tabs, document.select takes an index');
});

// In the description too, but what people search for most: a keyword counts more there (rank.rs).
const repeats: Record<string, string[]> = { 'draw.shapes': ['text'], 'object.update': ['color', 'change color'] };
test('commands.json: every command has English keywords that are not in its name or description yet', () => {
  for (const command of commands) {
    assert.ok(Array.isArray(command.keywords) && command.keywords.length > 0, `${command.id} has keywords`);
    const known = words(`${command.id} ${command.description}`);
    for (const keyword of command.keywords) {
      assert.match(keyword, /^[A-Za-z0-9 :+-]+$/, `${command.id}: ${keyword} is a plain English word`);
      if (repeats[command.id]?.includes(keyword)) continue;
      assert.ok(![...words(keyword)].every(word => known.has(word)), `${command.id}: "${keyword}" is in its name or description already`);
    }
    assert.equal(new Set(command.keywords).size, command.keywords.length, `${command.id}: no keyword twice`);
  }
});

test('commands.json: files have a format, except where the session asks, and what writes one takes overwrite', () => {
  // The kit session itself asks which file to open or save to; with a format it would also ask on a save to the drawing's own file.
  const sessionAsks = ['file.open', 'file.save', 'file.saveAs'];
  for (const command of commands) {
    for (const [name, field] of Object.entries(command.params.properties)) {
      if (name === 'path' && sessionAsks.includes(command.id)) assert.equal(field.format, undefined, `${command.id}.path has no format: the session asks`);
      else if (name === 'path') assert.match(String(field.format), /^(open|save):[a-z0-9]+(,[a-z0-9]+)*$/, `${command.id}.path has a format`);
      else assert.equal(field.format, undefined, `${command.id}.${name}: only a path has a format`);
    }
    const format = command.params.properties.path?.format;
    if (format?.startsWith('save:') || command.id === 'file.save' || command.id === 'file.saveAs') assert.deepEqual(command.params.properties.overwrite?.type, 'boolean', `${command.id} writes a file, so it takes overwrite`);
  }
  const format = (id: string) => commands.find(command => command.id === id)!.params.properties.path.format;
  assert.equal(format('app.screenshot'), 'save:png');
  assert.deepEqual(format('file.export'), 'save:png,jpg,jpeg,webp,svg,ifcx,ifcxb');
});

test('commands.json: only commands about the screen itself need the open app', () => {
  for (const command of commands) {
    const group = command.id.split('.')[0];
    // file.reopen too: only the window keeps the tabs that were closed.
    if (command.needsApp && command.id !== 'file.reopen') assert.match(group, /^(view|app|tool|selection)$/, `${command.id} needs the app`);
    if (/^(view|tool|selection)$/.test(group) || (group === 'app' && command.id !== 'app.folders')) assert.equal(command.needsApp, true, `${command.id} is about the window`);
  }
  for (const id of moduleCommands) {
    const command = commands.find(item => item.id === id);
    assert.ok(command, `${id} of the module is in commands.json`);
    assert.equal(command.needsApp, false, `${id} works without a window`);
  }
  const others = commands.filter(command => !moduleCommands.has(command.id)).map(command => command.id);
  assert.deepEqual(others.filter(id => !/^(file|edit|app|view|tool|selection)\./.test(id) && id !== 'document.select'), [], 'the rest is for the session or the window');
  assert.deepEqual([...moduleCommands].sort(), ['canvas.background', 'canvas.clear', 'canvas.keepObjects', 'document.inspect', 'document.preview', 'draw.fill', 'draw.shapes', 'file.export',
    'image.crop', 'image.filter', 'image.flip', 'image.logo', 'image.resize', 'image.rotate', 'object.delete', 'object.list', 'object.update']);
  // Menus and windows are no commands (voor-agents.md, Al besloten), and no field gives a command yet.
  assert.deepEqual(commands.filter(command => /^app\.(fileMenu|dialog)$/.test(command.id) || command.typing).map(command => command.id), []);
});

test('parameters are checked against commands.json, with errors that say what is possible', () => {
  for (const command of commands) if (!command.params.required) assert.deepEqual(checkParams(command.id, {}), {});
  // As openaec_command says it (find, check and fits in lib.rs), word for word.
  const wrong: [string, unknown, string][] = [
    ['image.rotate', { direction: 'right', angle: 90 }, 'image.rotate: angle is not a parameter. It takes: direction.'],
    ['canvas.clear', { all: true }, 'canvas.clear: all is not a parameter. It takes none.'],
    ['image.rotate', {}, 'image.rotate: direction is required.'],
    ['image.rotate', { direction: null }, 'image.rotate: direction is required.'],
    ['image.rotate', { direction: 'up' }, 'image.rotate: direction is one of ["right","left"].'],
    ['image.resize', { width: 10.5, height: 10 }, 'image.resize: width is a integer.'],
    ['image.resize', { width: 5000, height: 10 }, 'image.resize: width is at most 4096.'],
    ['tool.style', { opacity: 0 }, 'tool.style: opacity is at least 0.01.'],
    ['object.list', [], 'object.list: the parameters are a JSON object.'],
    ['view.zoom', 'big', 'view.zoom: the parameters are a JSON object.'],
    ['draw.shapes', { shapes: [{ kind: 'line', from: { x: 1 } }] }, 'draw.shapes: shapes: from: y is required.'],
    ['draw.shapes', { shapes: [{ kind: 'line', colour: '#000000' }] }, 'draw.shapes: shapes: colour is not a parameter. It takes: kind, from, to, at, text, points, color, size, opacity, filled, font, bold.'],
    ['draw.shapes', { shapes: [{ kind: 'star' }] }, 'draw.shapes: shapes: kind is one of ["rectangle","ellipse","line","text","brush"].'],
    // What Rust does not look at yet, said the same way.
    ['draw.shapes', { shapes: [] }, 'draw.shapes: shapes has at least 1 item.'],
    ['draw.shapes', { shapes: [{ kind: 'text', at: { x: 1, y: 1 }, text: '' }] }, 'draw.shapes: shapes: text is at least 1 characters long.'],
    ['draw.fill', { at: { x: 1, y: 1 }, color: 'red' }, 'draw.fill: color is #RRGGBB.'],
    ['canvas.background', { color: 'blue' }, 'canvas.background: color is #RRGGBB or transparent.'],
    ['object.update', { index: Number.NaN }, 'object.update: index is a integer.'],
    ['object.update', { index: 0, size: Number.POSITIVE_INFINITY }, 'object.update: size is a finite number.'],
  ];
  for (const [id, params, error] of wrong) assert.throws(() => checkParams(id, params), (thrown: Error) => { assert.equal(thrown.message, error); return true; });
  assert.throws(() => checkParams('image.rotat', {}), { message: `Unknown command image.rotat. There are: ${commands.filter(c => c.id.startsWith('image.')).map(c => c.id).join(', ')}.` });
  assert.throws(() => checkParams('no.such', {}), { message: 'Unknown command no.such. Searching for commands without words gives all their names.' });
  // What is null counts as not given.
  assert.deepEqual(checkParams('image.flip', { direction: 'vertical', other: undefined }), { direction: 'vertical' });
  assert.deepEqual(checkParams('object.update', { index: 1, color: null, move: { x: 1, y: 2 } }), { index: 1, move: { x: 1, y: 2 } });
  assert.deepEqual(checkParams('document.inspect', null), {});
});

test('draw.shapes, object.update and object.delete do what the assistant tools did', async () => {
  const doc = await drawing(), { app, state } = siteApp(newDocument(64, 48, 'Proef'));
  await app.run('paint_tekenen', { vormen: [
    { soort: 'rechthoek', van: { x: 4, y: 4 }, naar: { x: 30, y: 30 }, kleur: '#dc2626', gevuld: true },
    { soort: 'ellips', van: { x: 34, y: 4 }, naar: { x: 60, y: 30 }, kleur: '#2563eb', dikte: 3 },
    { soort: 'lijn', van: { x: 0, y: 40 }, naar: { x: 63, y: 40 }, kleur: '#16a34a', dikte: 2 },
    { soort: 'tekst', op: { x: 2, y: 42 }, tekst: 'AEC', kleur: '#000000', dikte: 5, vet: true },
    { soort: 'penseel', punten: [{ x: 50, y: 44 }, { x: 60, y: 46 }] },
  ] });
  assert.deepEqual(doc, state.doc);
  assert.deepEqual(await pixel(doc, 15, 15), [220, 38, 38, 255]);
  const moved = await changed('object.update', { index: 0, color: '#2563eb', move: { x: 20, y: 5 } }, doc);
  await app.run('paint_laag_wijzigen', { index: 0, kleur: '#2563eb', verschuif: { x: 20, y: 5 } });
  assert.deepEqual(moved, state.doc);
  const restyled = await changed('object.update', { index: 3, text: 'b', font: 'serif', bold: false, size: 9, opacity: 0.5 }, moved);
  assert.deepEqual(restyled.operations[3], { ...moved.operations[3], text: 'b', fontFamily: 'serif', bold: false, size: 9, opacity: 0.5 });
  const gone = await changed('object.delete', { indices: [1, 4] }, restyled);
  await app.run('paint_laag_verwijderen', { indices: [1, 4] });
  assert.deepEqual(gone.operations.map(op => op.type), ['rectangle', 'line', 'text']);
  assert.deepEqual(gone.operations.map(op => op.type), state.doc.operations.map(op => op.type));
  // What a shape leaves out comes from the tool in the app.
  const own = await changed('draw.shapes', { shapes: [{ kind: 'rectangle', from: { x: 0, y: 0 }, to: { x: 5, y: 5 } }, { kind: 'text', at: { x: 1, y: 1 }, text: 'x' }] }, newDocument(20, 20));
  assert.deepEqual(own.operations, [
    { type: 'rectangle', from: { x: 0, y: 0 }, to: { x: 5, y: 5 }, filled: false, color: '#36363e', size: 8, opacity: 1 },
    { type: 'text', at: { x: 1, y: 1 }, text: 'x', color: '#36363e', size: 32, opacity: 1, fontFamily: 'sans-serif', bold: false },
  ]);
  const plain = await apply('draw.shapes', { shapes: [{ kind: 'line', from: { x: 0, y: 0 }, to: { x: 5, y: 5 } }] }, newDocument(20, 20), { render });
  assert.equal(plain.doc!.operations[0].type === 'line' && plain.doc!.operations[0].color, '#1C1917');
});

test('the image commands equal the functions of the ribbon', async () => {
  const doc = await drawing(), same = (next: PaintDocument) => documentSchema.parse(next);
  assert.deepEqual(await changed('image.rotate', { direction: 'right' }, doc), same(await transformDocument(doc, 'rotate', render)));
  assert.deepEqual(await changed('image.rotate', { direction: 'left' }, doc), same(await transformDocument(doc, 'rotateLeft', render)));
  assert.deepEqual(await changed('image.flip', { direction: 'horizontal' }, doc), same(await transformDocument(doc, 'flip', render)));
  assert.deepEqual(await changed('image.flip', { direction: 'vertical' }, doc), same(await transformDocument(doc, 'flipVertical', render)));
  assert.deepEqual(await changed('image.resize', { width: 32, height: 24 }, doc), same(await transformDocument(doc, 'resize', render, { width: 32, height: 24 })));
  assert.deepEqual(await changed('image.crop', { x: 2, y: 2, width: 30, height: 20 }, doc), same(await transformDocument(doc, 'crop', render, { from: { x: 2, y: 2 }, to: { x: 32, y: 22 } })));
  const { app, state } = siteApp(doc);
  await app.run('paint_bijsnijden', { x: 2, y: 2, breedte: 30, hoogte: 20 });
  assert.deepEqual(await changed('image.crop', { x: 2, y: 2, width: 30, height: 20 }, doc), state.doc);
  for (const kind of ['grayscale', 'invert', 'sepia'] as const) assert.deepEqual(await changed('image.filter', { kind }, doc), same(await filterDocument(doc, kind, render)));
  assert.deepEqual(await changed('image.filter', { kind: 'adjust', brightness: 20, saturation: 50 }, doc),
    same(await filterDocument(doc, 'adjust', render, { brightness: 20, contrast: 0, saturation: 50 })));
  const turned = await changed('image.rotate', { direction: 'right' }, doc);
  assert.deepEqual([turned.width, turned.height], [48, 64]);
});

test('fill, background, clear and keeping objects', async () => {
  const doc = withIds(await drawing()); // a fill names the object it is in
  const filled = await changed('draw.fill', { at: { x: 47, y: 17 }, color: '#16a34a' }, doc);
  assert.deepEqual(filled, documentSchema.parse(await fixFills({ ...doc, operations: [...doc.operations, { type: 'fill', at: { x: 47, y: 17 }, color: '#16a34a' }] }, render)));
  assert.deepEqual(await pixel(filled, 47, 17), [22, 163, 74, 255]);
  assert.equal(filled.operations.filter(op => op.type === 'fill').length, 1);
  await assert.rejects(apply('draw.fill', { at: { x: 500, y: 5 } }, doc, ctx), /draw\.fill: nothing to color at \(500, 5\)/);
  await assert.rejects(apply('draw.fill', { at: { x: 15, y: 15 }, color: '#dc2626' }, doc, ctx), /has this color already/);
  assert.deepEqual(await changed('canvas.background', { color: 'transparent' }, doc), { ...doc, background: 'transparent' });
  assert.deepEqual(await changed('canvas.background', { color: '#fcd34d' }, doc), { ...doc, background: '#fcd34d' });
  assert.deepEqual(await changed('canvas.clear', {}, doc), { ...doc, operations: [] });
  const flat = await changed('canvas.keepObjects', { keep: false }, doc);
  assert.deepEqual(flat, documentSchema.parse(await flatten({ ...doc, retainVectors: false }, render)));
  assert.deepEqual([flat.retainVectors, flat.operations.map(op => op.type)], [false, ['image']]);
  assert.deepEqual(await pixel(flat, 15, 15), [220, 38, 38, 255]);
  assert.deepEqual((await changed('canvas.keepObjects', { keep: false }, newDocument(8, 8))).operations, []);
  assert.deepEqual(await changed('canvas.keepObjects', { keep: true }, flat), { ...flat, retainVectors: true });
  // Without objects to keep, a drawing stays one image.
  const line = await changed('draw.shapes', { shapes: [{ kind: 'line', from: { x: 0, y: 16 }, to: { x: 31, y: 16 }, color: '#2563eb', size: 4 }] }, { ...newDocument(32, 32), retainVectors: false });
  assert.deepEqual(line.operations.map(op => op.type), ['image']);
  assert.deepEqual(await pixel(line, 16, 16), [37, 99, 235, 255]);
  const fill = await changed('draw.fill', { at: { x: 2, y: 2 }, color: '#dc2626' }, line);
  assert.deepEqual([fill.operations.map(op => op.type), await pixel(fill, 2, 2)], [['image'], [220, 38, 38, 255]]);
});

test('reading: document.inspect, object.list and document.preview', async () => {
  const doc = await drawing();
  assert.deepEqual((await run('document.inspect', {}, doc)), { value: { name: 'Proef', width: 64, height: 48, background: '#ffffff', keepObjects: true, objects: 5, tool } });
  const listed = (await run('object.list', { from: 1, count: 3 }, doc)).value as { total: number; from: number; objects: Record<string, unknown>[] };
  assert.equal(listed.total, 5); assert.equal(listed.from, 1);
  assert.deepEqual(listed.objects.map(item => [item.index, item.kind]), [[1, 'ellipse'], [2, 'line'], [3, 'text']]);
  assert.deepEqual(listed.objects[0], { index: 1, kind: 'ellipse', color: '#2563eb', size: 3, opacity: 1, filled: false, bounds: { x: 34, y: 4, width: 26, height: 26 } });
  assert.deepEqual([listed.objects[2].text, listed.objects[2].font, listed.objects[2].bold], ['AEC', 'sans-serif', true]);
  const svg = (await run('document.preview', {}, doc)).value as { svg: string; width: number; height: number };
  assert.match(svg.svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="64" height="48"/);
  assert.match(svg.svg, /<rect x="4" y="4" width="26" height="26"[^>]*fill="#dc2626"/);
  assert.match(svg.svg, /<tspan[^>]*>AEC<\/tspan>/);
  assert.deepEqual([svg.width, svg.height], [64, 48]);
  // A seed fill becomes pixels first: SVG cannot flood.
  const seeded = { ...doc, operations: [...doc.operations, { type: 'fill' as const, at: { x: 47, y: 17 }, color: '#16a34a' }] };
  assert.match(((await run('document.preview', { format: 'svg' }, seeded)).value as { svg: string }).svg, /<image [^>]*href="data:image\/png;base64,/);
  const shot = (await run('document.preview', { format: 'png', size: 128 }, newDocument(1200, 800))).value as { image: string; width: number; height: number; original: object };
  assert.match(shot.image, /^data:image\/png;base64,/);
  assert.deepEqual([shot.width, shot.height, shot.original], [128, 85, { width: 1200, height: 800 }]);
  await assert.rejects(apply('document.preview', { format: 'png' }, doc, { render }), /format svg/);
});

test('image.logo: the logo of the house style as an image object of its own, bottom right or as a watermark', async () => {
  const doc = await drawing(), asked: boolean[] = [];
  const png = { data: createCanvas(40, 20).toDataURL('image/png'), width: 40, height: 20 };
  const branded: Context = { ...ctx, logo: async watermark => { asked.push(watermark); return png; } };
  const { doc: small } = await run('image.logo', {}, doc, branded), { doc: large } = await run('image.logo', { watermark: true }, doc, branded);
  assert.deepEqual(asked, [false, true]);
  for (const [next, place] of [[small, logoOperation(png, doc)], [large, watermarkOperation(png, doc)]] as const) {
    assert.equal(next!.operations.length, doc.operations.length + 1);
    const { id: _, ...added } = next!.operations.at(-1)!, { id: __, ...expected } = place;
    assert.deepEqual(added, expected);
  }
  // Without vectors the drawing stays one image, as every edit does.
  const flat = { ...doc, retainVectors: false };
  assert.equal((await run('image.logo', {}, flat, branded)).doc!.operations.length, 1);
  await assert.rejects(apply('image.logo', {}, doc, { ...ctx, logo: async () => null }), /image\.logo: the house style has no logo/);
  await assert.rejects(apply('image.logo', {}, doc, ctx), /image\.logo: the house style cannot be read here, without a window/);
  await assert.rejects(apply('image.logo', { watermark: 'yes' }, doc, branded), /watermark/);
});

test('file.open with kind project takes only an .ifcx or .ifcxb', () => {
  assert.deepEqual(checkParams('file.open', { kind: 'project' }), { kind: 'project' });
  assert.throws(() => checkParams('file.open', { kind: 'image' }), /kind/);
  assert.equal(notOfKind('C:/a/Plan.IFCX', 'project'), null);
  assert.equal(notOfKind('b.ifcxb', 'project'), null);
  assert.equal(notOfKind('c.png', undefined), null);
  assert.equal(notOfKind('c.png', 'project'), 'file.open: kind is project, so path has to end in .ifcx or .ifcxb.');
});

test('file.export hands the drawing to the writer of the host, in the format of the path', async () => {
  const doc = await drawing(), asked: { path: string; format: ExportFormat; overwrite: boolean; doc: PaintDocument }[] = [];
  const writing: Context = { render, write: async request => { asked.push(request); return `C:/uit/${request.path.split('/').pop()}`; } };
  assert.deepEqual(await run('file.export', { path: '/tmp/a.JPG' }, doc, writing), { value: { path: 'C:/uit/a.JPG', format: 'jpeg' } });
  assert.deepEqual(await run('file.export', { path: '/tmp/b', format: 'ifcxb', overwrite: true }, doc, writing), { value: { path: 'C:/uit/b', format: 'ifcxb' } });
  assert.deepEqual(asked.map(({ path, format, overwrite, doc: given }) => [path, format, overwrite, given === doc]), [['/tmp/a.JPG', 'jpeg', false, true], ['/tmp/b', 'ifcxb', true, true]]);
  await assert.rejects(apply('file.export', { path: '/tmp/c.png', format: 'svg' }, doc, writing), /path ends in \.png, but format is svg/);
  await assert.rejects(apply('file.export', { path: '/tmp/c.gif' }, doc, writing), /give format, or end path in/);
  await assert.rejects(apply('file.export', { path: '/tmp/c.png' }, doc, { render }), /cannot be written here/);
  assert.equal(asked.length, 2);
});

test('a command that fails says why in English and leaves the drawing as it was', async () => {
  const doc = await drawing(), before = structuredClone(doc);
  const fails: [string, Record<string, unknown>, RegExp][] = [
    ['draw.shapes', { shapes: [{ kind: 'rectangle', from: { x: 1, y: 1 } }] }, /shapes\[0\]\.to is missing; a rectangle needs it/],
    ['draw.shapes', { shapes: [{ kind: 'line', from: { x: 1, y: 1 }, to: { x: 2, y: 2 }, text: 'a' }] }, /shapes\[0\]\.text is not for a line\. A line takes from, to, color, size, opacity/],
    ['draw.shapes', { shapes: [{ kind: 'text', at: { x: 1, y: 1 } }] }, /shapes\[0\]\.text is missing/],
    ['object.update', { index: 9, color: '#000000' }, /there is no object 9; the drawing has 5/],
    ['object.update', { index: 0 }, /give at least one of/],
    ['object.update', { index: 0, text: 'x' }, /text does not go with object 0, which is a rectangle/],
    ['object.update', { index: 2, filled: true }, /filled does not go with object 2, which is a line/],
    ['object.update', { index: 0, color: '#000000', font: 'serif' }, /font does not go with object 0/],
    ['object.delete', { indices: [0, 7] }, /there is no object 7/],
    ['image.crop', { x: 100, y: 100, width: 10, height: 10 }, /does not lie on the drawing, which is 64 × 48 px/],
    ['image.resize', { width: 4096, height: 4096 }, /at most 8 megapixels/],
    ['image.filter', { kind: 'sepia', brightness: 10 }, /go with kind adjust, not with sepia/],
    ['image.rotate', { direction: 'right', by: 90 }, /^image\.rotate: by is not a parameter\. It takes: direction\.$/],
    ['file.save', {}, /file\.save is not a command of the module: the session or the window carries it out/],
    ['view.zoomIn', {}, /not a command of the module/],
    ['nothing.here', {}, /^Unknown command nothing\.here\. Searching for commands without words gives all their names\.$/],
  ];
  for (const [id, params, error] of fails) {
    await assert.rejects(apply(id, params, doc, ctx), (thrown: Error) => { assert.match(thrown.message, error); assert.match(thrown.message, /^[A-Za-z0-9 .,;:()"'×\-[\]#]+$/); return true; }, id);
    assert.deepEqual(doc, before, `${id} left the drawing as it was`);
  }
  const full = { ...newDocument(16, 16), operations: Array.from({ length: 2000 }, () => ({ type: 'brush' as const, points: [{ x: 1, y: 1 }], color: '#000000', size: 1, opacity: 1 })) };
  await assert.rejects(apply('draw.shapes', { shapes: [{ kind: 'brush', points: [{ x: 2, y: 2 }] }] }, full, ctx), /at most 2000 objects/);
  assert.equal(full.operations.length, 2000);
});

/** An .ifcxb as the session gives a file that is not text: `data:;base64,…`. */
const ifcxb = async (text: string) => `data:;base64,${Buffer.from(await (await encodeRasterIfcx(text, true)).arrayBuffer()).toString('base64')}`;
type Bundled = { create(): unknown; open(text: string, kind: string): Promise<void>; write(kind: string): Promise<string>; run(id: string, params: unknown): Promise<unknown>; separate?: unknown };
/** The module as src/openaec-kit/bundle.mjs of the Blueprint makes it for openaec_session::js: one script with a global `openaec`. */
async function bundle() {
  const vite = createRequire(import.meta.url).resolve('vite');
  const esbuild = createRequire(vite)('esbuild') as { build(options: object): Promise<{ outputFiles: { text: string }[] }> };
  const { outputFiles } = await esbuild.build({
    entryPoints: [fileURLToPath(new URL('../src/module/commands.ts', import.meta.url))], bundle: true, write: false,
    format: 'iife', globalName: 'openaec', platform: 'browser', target: 'es2023', charset: 'utf8', loader: { '.ifcx': 'json' },
    define: { 'import.meta.env.DEV': 'false', 'import.meta.env.PROD': 'true', 'process.env.NODE_ENV': '"production"' },
  });
  return outputFiles[0].text;
}

test('without a window: the bundle runs in a bare engine and keeps one drawing (openaec_session::js::Script)', async () => {
  const code = await bundle(), written: string[] = [], packedOut: Uint8Array[] = [];
  assert.doesNotMatch(code, /@napi-rs|react-dom|@tauri-apps/);
  // No window, no document, no canvas: only what the prelude of openaec-session gives as well.
  const engine = vm.createContext({ crypto: webcrypto, TextEncoder, TextDecoder, atob, btoa, openaecHost: {
    writeText: (path: string, kind: string, text: string) => { written.push(`${kind} ${text.slice(0, 4)}`); return `/out/${path}`; },
    writeBytes: (path: string, kind: string, bytes: Uint8Array) => { written.push(`${kind} ${bytes.length > 0}`); packedOut.push(bytes); return `/out/${path}`; },
  } });
  vm.runInContext(code, engine);
  const openaec = vm.runInContext('openaec', engine) as Bundled, plain = (value: unknown) => JSON.parse(JSON.stringify(value));
  assert.equal(vm.runInContext('typeof window + typeof document + typeof OffscreenCanvas', engine), 'undefinedundefinedundefined');
  assert.equal(openaec.separate, undefined);
  await openaec.create();
  assert.equal(await openaec.run('draw.shapes', { shapes: [{ kind: 'rectangle', from: { x: 4, y: 4 }, to: { x: 30, y: 20 }, color: '#dc2626', filled: true }, { kind: 'text', at: { x: 2, y: 30 }, text: 'AEC' }] }), null);
  assert.equal(await openaec.run('image.rotate', { direction: 'right' }), null);
  assert.deepEqual(plain(await openaec.run('document.inspect', {})), { name: 'Untitled', width: 800, height: 1200, background: '#ffffff', keepObjects: true, objects: 2,
    tool: { color: '#1C1917', size: 8, opacity: 1, filled: false, font: 'sans-serif', bold: false } });
  // What needs pixels says so, and changes nothing: a crop through the rectangle, a fill.
  await assert.rejects(openaec.run('image.crop', { x: 790, y: 0, width: 10, height: 10 }), (error: Error) => error.message === 'image.crop needs the app: there is no renderer here.');
  await assert.rejects(openaec.run('draw.fill', { at: { x: 5, y: 5 } }), (error: Error) => error.message === 'draw.fill needs the app: there is no renderer here.');
  await assert.rejects(openaec.run('document.preview', { format: 'png' }), (error: Error) => /needs the app for a PNG/.test(error.message));
  await assert.rejects(openaec.run('image.rotate', { direction: 'left', angle: 90 }), (error: Error) => error.message === 'image.rotate: angle is not a parameter. It takes: direction.');
  await assert.rejects(openaec.run('file.save', {}), (error: Error) => /the session or the window carries it out/.test(error.message));
  await assert.rejects(openaec.run('image.logo', { watermark: true }), (error: Error) => error.message === 'image.logo: the house style cannot be read here, without a window. Give it in the open app.');
  assert.match((plain(await openaec.run('document.preview', {})) as { svg: string }).svg, /^<svg [^>]*width="800" height="1200"/);
  assert.deepEqual(plain(await openaec.run('file.export', { path: 'a.svg' })), { path: '/out/a.svg', format: 'svg' });
  await assert.rejects(openaec.run('file.export', { path: 'a.png' }), (error: Error) => error.message === 'file.export as png needs the app: there is no renderer here. Export as svg, ifcx or ifcxb.');
  // The file: the same drawing gives the same text, and the app reads it back.
  const text = await openaec.write('ifcx');
  assert.equal(await openaec.write('ifcx'), text);
  const file = readIfcxText(text);
  assert.equal(file.uri, undefined); // no picture of the whole without a renderer
  assert.deepEqual([file.drawing!.width, file.drawing!.height, file.drawing!.operations.map(op => op.type)], [800, 1200, ['rectangle', 'text']]);
  assert.deepEqual(file.drawing!.operations[0].type === 'rectangle' && [file.drawing!.operations[0].transform], [[0, 1, -1, 0, 800, 0]]);
  await openaec.create();
  await openaec.open(text, 'ifcx');
  assert.equal(await openaec.write('ifcx'), text);
  await assert.rejects(openaec.open('{', 'ifcx'));
  assert.equal(await openaec.write('ifcx'), text, 'a file that is not understood leaves the drawing as it was');
  await assert.rejects(openaec.open(text, 'png'), (error: Error) => error.message === 'Opening .png needs the app; without one this module opens .ifcx and .ifcxb.');
  // .ifcxb is packed with gzip. This engine has no DecompressionStream: fflate unpacks it, and packs it for file.export.
  const packed = await ifcxb(text);
  await openaec.open(packed, 'ifcxb');
  assert.equal(await openaec.write('ifcx'), text);
  assert.equal(await openaec.write('ifcxb'), packed, 'unchanged, an .ifcxb is written as it was opened');
  assert.deepEqual(plain(await openaec.run('file.export', { path: 'b.ifcxb' })), { path: '/out/b.ifcxb', format: 'ifcxb' });
  assert.deepEqual(plain(await openaec.run('file.export', { path: 'c.ifcxb' })), { path: '/out/c.ifcxb', format: 'ifcxb' });
  assert.deepEqual(packedOut[0], packedOut[1], 'the same drawing gives the same bytes');
  assert.deepEqual([...packedOut[0].subarray(0, 10)], [0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 3], 'no time in the header');
  assert.deepEqual(JSON.parse(await textOfIfcx(packedOut[0])), JSON.parse(await openaec.write('ifcx'))); // CBOR keeps the keys in its own order
  await openaec.run('canvas.background', { color: '#000000' });
  await assert.rejects(openaec.write('ifcxb'), (error: Error) => /changed since it was opened from the \.ifcxb\. Save it as \.ifcx with path/.test(error.message));
  assert.deepEqual(written, ['svg <svg', 'ifcxb true', 'ifcxb true']);
});

test('without a window: an .ifcxb opens as the same drawing as its .ifcx', async () => {
  create();
  await runInFront('draw.shapes', { shapes: [{ kind: 'rectangle', from: { x: 4, y: 4 }, to: { x: 30, y: 20 }, color: '#dc2626', filled: true }, { kind: 'text', at: { x: 2, y: 30 }, text: 'AEC' }] });
  const text = await write('ifcx'), drawing = currentDocument();
  create();
  await open(await ifcxb(text), 'ifcxb');
  assert.deepEqual(currentDocument(), drawing);
  assert.equal(await write('ifcx'), text);
});

test('without a window: a file the app saved keeps its ids and order; only the picture of the whole is left out', async () => {
  const saved = (await projectText(withIds(await drawing()), null, render, async () => { throw new Error('nothing to merge'); })).text;
  create();
  await open(saved, 'ifcx');
  const before = JSON.parse(saved) as { data: { path: string }[] }, after = JSON.parse(await write('ifcx')) as typeof before;
  assert.ok(before.data.some(node => node.path === places.image));
  assert.deepEqual(after, { ...before, data: before.data.filter(node => node.path !== places.image) });
  assert.deepEqual(readIfcxText(JSON.stringify(after)).drawing!.operations.map(op => [op.id, op.type]), readIfcxText(saved).drawing!.operations.map(op => [op.id, op.type]));
});

test('file.export without a writer uses openaecHost only when it can write files, not the SuperCloud host', async () => {
  const global = globalThis as { openaecHost?: unknown }, written: string[] = [];
  try {
    create();
    // The page around Paint in the SuperCloud workplace (src/supercloud/host.ts) sets the same global, without writeText.
    global.openaecHost = { open: async () => ({}), save: async () => ({}), list: async () => [], versions: async () => [] };
    await assert.rejects(runInFront('file.export', { path: 'a.svg' }), { message: 'file.export: files cannot be written here.' });
    global.openaecHost = { writeText: (path: string, kind: string) => { written.push(kind); return `/out/${path}`; } };
    assert.deepEqual(await runInFront('file.export', { path: 'a.svg' }), { path: '/out/a.svg', format: 'svg' });
    assert.deepEqual(written, ['svg']);
  } finally { delete global.openaecHost; }
});

test('provide: with a renderer the file has its picture, and what needs pixels works', async () => {
  provide({ render });
  try {
    create();
    await runInFront('draw.shapes', { shapes: [{ kind: 'rectangle', from: { x: 100, y: 100 }, to: { x: 300, y: 200 }, color: '#2563eb', filled: true }] });
    assert.equal(await runInFront('image.crop', { x: 200, y: 150, width: 200, height: 100 }), null); // through the rectangle
    assert.deepEqual([currentDocument().width, currentDocument().height], [200, 100]);
    assert.deepEqual(await pixel(currentDocument(), 50, 25), [37, 99, 235, 255]);
    assert.equal(readIfcxText(await write('ifcx')).uri, undefined, 'a step for undo has no picture');
    await runInFront('canvas.forFile', {});
    const file = readIfcxText(await write('ifcx'));
    assert.match(file.uri ?? '', /^data:image\/png;base64,/);
    assert.deepEqual([file.width, file.height], [200, 100]);
  } finally { provide({ render: undefined }); }
  await assert.rejects(runInFront('image.crop', { x: 0, y: 0, width: 150, height: 80 }), { message: 'image.crop needs the app: there is no renderer here.' });
});

/** The host of the program without a window, as far as file.export uses it: what was written, in which kind. */
function filesOfHost() {
  const global = globalThis as { openaecHost?: unknown }, written: { path: string; kind: string; data: string | Uint8Array; overwrite?: boolean }[] = [];
  global.openaecHost = {
    writeText: (path: string, kind: string, data: string, overwrite?: boolean) => { written.push({ path, kind, data, overwrite }); return `/out/${path}`; },
    writeBytes: (path: string, kind: string, data: Uint8Array, overwrite?: boolean) => { written.push({ path, kind, data, overwrite }); return `/out/${path}`; },
  };
  return { written, [Symbol.dispose]: () => { delete global.openaecHost; } };
}
/** An encoder as the renderer without a window gives one. */
const encode = async (doc: PaintDocument, format: 'png' | 'jpeg' | 'webp') =>
  new Uint8Array(await (await render(doc) as unknown as Canvas).encode(format as 'png'));
/** A decoder as the renderer without a window gives one: a PNG data URL, within the limits of the app. */
const decode = async (bytes: Uint8Array) => {
  const image = await loadImage(Buffer.from(bytes)), canvas = createCanvas(image.width, image.height);
  canvas.getContext('2d').drawImage(image, 0, 0);
  return { data: canvas.toDataURL('image/png'), width: image.width, height: image.height };
};
/** Without these the program without a window is: no Blob, no CompressionStream, no DecompressionStream. */
async function withoutStreams<T>(work: () => Promise<T>): Promise<T> {
  const global = globalThis as Record<string, unknown>, kept = { Blob: global.Blob, CompressionStream: global.CompressionStream, DecompressionStream: global.DecompressionStream };
  try { for (const name of Object.keys(kept)) delete global[name]; return await work(); }
  finally { Object.assign(global, kept); }
}

test('without a window: write, open and write again gives the same text, to the byte', async () => {
  for (const name of ['openaec/everything.ifcx', 'openaec/check/shared.ifcx']) {
    const file = readFileSync(fileURLToPath(new URL(`../${name}`, import.meta.url)), 'utf8');
    for (const renderer of [undefined, render]) {
      provide({ render: renderer });
      try {
        create();
        await open(file, 'ifcx');
        const once = await write('ifcx');
        create();
        await open(once, 'ifcx');
        assert.equal(await write('ifcx'), once, `${name}, ${renderer ? 'with' : 'without'} a renderer`);
        // The picture of the file comes along while it is still right.
        assert.equal(readIfcxText(once).uri, renderer && readIfcxText(file).uri);
      } finally { provide({ render: undefined }); }
    }
  }
});

test('without a window: .ifcxb opens and is packed without CompressionStream; a file that unpacks too far is refused', async () => {
  create();
  await runInFront('draw.shapes', { shapes: [{ kind: 'rectangle', from: { x: 4, y: 4 }, to: { x: 30, y: 20 }, color: '#dc2626', filled: true }] });
  const text = await write('ifcx'), packedHere = await ifcxbBytes(text);
  await withoutStreams(async () => {
    assert.equal(typeof CompressionStream, 'undefined');
    const packed = await ifcxbBytes(text);
    assert.deepEqual(await ifcxbBytes(text), packed, 'the same text gives the same bytes');
    assert.deepEqual([...packed.subarray(4, 8)], [0, 0, 0, 0], 'no time in the header');
    // What CompressionStream packed unpacks here, and the other way round.
    assert.equal(await textOfIfcx(packedHere), await textOfIfcx(packed));
    create();
    await open(`data:;base64,${Buffer.from(packedHere).toString('base64')}`, 'ifcxb');
    assert.equal(await write('ifcx'), text);
    using files = filesOfHost();
    assert.deepEqual(await runInFront('file.export', { path: 'C:/uit/a.IFCXB' }), { path: '/out/C:/uit/a.IFCXB', format: 'ifcxb' });
    assert.equal(files.written[0].kind, 'ifcxb');
    assert.equal(await textOfIfcx(files.written[0].data as Uint8Array), await textOfIfcx(packed));
    // A gzip bomb: 130 parts that each unpack to 1 MB of nothing, together more than the 128 MB an IFCX may have.
    const part = gzipSync(new Uint8Array(1_000_000), { mtime: 0 }), bomb = new Uint8Array(part.length * 130);
    for (let i = 0; i < 130; i++) bomb.set(part, i * part.length);
    await assert.rejects(textOfIfcx(bomb), { message: 'IFCX exceeds 128 MB' });
    await assert.rejects(open(`data:;base64,${Buffer.from(bomb).toString('base64')}`, 'ifcxb'), { message: 'IFCX exceeds 128 MB' });
    assert.equal(await write('ifcx'), text, 'and the drawing stays as it was');
  });
  // In the app nothing changed: CompressionStream packs, and DecompressionStream unpacks what fflate packed.
  assert.equal(await textOfIfcx(await withoutStreams(() => ifcxbBytes(text))), await textOfIfcx(packedHere));
});

test('without a window: a file that is no .ifcx is written again as it was, until the drawing changes', async () => {
  const text = await write('ifcx'), packed = await ifcxb(text);
  create();
  await open(packed, 'ifcxb');
  assert.equal(await write('ifcxb'), packed);
  const before = await write('ifcx');
  await runInFront('canvas.background', { color: '#000000' });
  await assert.rejects(write('ifcxb'), { message: 'The drawing changed since it was opened from the .ifcxb. Save it as .ifcx with path; file.export writes an .ifcxb.' });
  // Undo: the session opens the text it had. That is the drawing of the file again.
  await open(before, 'ifcx');
  assert.equal(await write('ifcxb'), packed);
  create();
  await assert.rejects(write('ifcxb'), { message: 'Saving writes an .ifcx: give path a name that ends in .ifcx. file.export writes an .ifcxb.' });
  await assert.rejects(write('png'), { message: 'A .png keeps no drawing. Save it as .ifcx with path, or write a .png with file.export.' });
  await assert.rejects(write('csv'), { message: 'A .csv keeps no drawing. Save it as .ifcx with path.' });
});

test('without a window: an image opens through the decoder of the host, as the app opens one', async () => {
  const canvas = createCanvas(40, 30), context = canvas.getContext('2d');
  context.fillStyle = '#2563eb'; context.fillRect(0, 0, 40, 30);
  const png = `data:;base64,${canvas.toBuffer('image/png').toString('base64')}`, jpeg = `data:;base64,${canvas.toBuffer('image/jpeg').toString('base64')}`;
  create();
  await assert.rejects(open(png, 'png'), { message: 'Opening .png needs the app; without one this module opens .ifcx and .ifcxb.' });
  const given: Uint8Array[] = [];
  provide({ decode: async bytes => { given.push(bytes); return decode(bytes); } });
  try {
    await runInFront('canvas.keepObjects', { keep: false });
    await open(jpeg, 'jpg');
    const doc = currentDocument(), [image] = doc.operations;
    assert.deepEqual(Buffer.from(given[0]), Buffer.from(jpeg.slice(13), 'base64'));
    assert.deepEqual([doc.name, doc.width, doc.height, doc.background, doc.retainVectors, doc.operations.length], ['Untitled', 40, 30, 'transparent', false, 1]);
    assert.ok(image.type === 'image' && image.data.startsWith('data:image/png;base64,') && image.sourceSize?.width === 40 && image.id);
    assert.equal(await write('jpg'), jpeg, 'saved unchanged, it is the same file');
    await assert.rejects(write('png'), { message: 'A .png keeps no drawing. Save it as .ifcx with path, or write a .png with file.export.' });
    await runInFront('canvas.background', { color: '#ffffff' });
    await assert.rejects(write('jpg'), { message: 'The drawing changed since it was opened from the .jpg, and a .jpg keeps no drawing. Save it as .ifcx with path, or write a .jpg with file.export.' });
    // An image that is text, such as SVG, goes to the decoder as its bytes.
    await assert.rejects(open('<svg/>', 'svg'));
    assert.equal(new TextDecoder().decode(given[1]), '<svg/>');
  } finally { provide({ decode: undefined }); }
});

test('without a window: file.export writes PNG, JPEG and WebP through the encoder of the host', async () => {
  using files = filesOfHost();
  create();
  await runInFront('canvas.new', { width: 20, height: 10, background: '#dc2626' });
  await assert.rejects(runInFront('file.export', { path: 'C:/uit/a.png' }), { message: 'file.export as png needs the app: there is no renderer here. Export as svg, ifcx or ifcxb.' });
  provide({ render, encode });
  try {
    assert.deepEqual(await runInFront('file.export', { path: 'C:/uit/a.png' }), { path: '/out/C:/uit/a.png', format: 'png' });
    await runInFront('file.export', { path: 'C:/uit/b.JPG', overwrite: true });
    await runInFront('file.export', { path: 'C:/uit/c', format: 'webp' });
    await runInFront('file.export', { path: 'C:/uit/d', format: 'jpeg' });
    assert.deepEqual(files.written.map(({ path, kind, overwrite }) => [path, kind, overwrite]),
      [['C:/uit/a.png', 'png', false], ['C:/uit/b.JPG', 'jpg', true], ['C:/uit/c', 'webp', false], ['C:/uit/d', 'jpg', false]]);
    const [png, jpg, webp] = files.written.map(file => Buffer.from(file.data as Uint8Array));
    assert.deepEqual([png.subarray(1, 4).toString(), jpg[0], webp.subarray(8, 12).toString()], ['PNG', 0xff, 'WEBP']);
    const image = await loadImage(png), canvas = createCanvas(20, 10);
    canvas.getContext('2d').drawImage(image, 0, 0);
    assert.deepEqual(Array.from(canvas.getContext('2d').getImageData(5, 5, 1, 1).data), [220, 38, 38, 255]);
    // A PNG to look at, with the renderer and encoder of the host: no longer something only the app can do.
    const preview = await runInFront('document.preview', { format: 'png', size: 64 }) as { image: string; width: number; height: number };
    assert.match(preview.image, /^data:image\/png;base64,/);
    assert.deepEqual([preview.width, preview.height], [20, 10]);
  } finally { provide({ render: undefined, encode: undefined }); }
});

test('canvas.new: file.new with its sizes, for the session alone', async () => {
  assert.ok(!commands.some(command => command.id === 'canvas.new'));
  assert.ok(!moduleCommands.has('canvas.new'));
  assert.throws(() => checkParams('canvas.new', {}), /^Error: Unknown command canvas\.new\. There are: /);
  await assert.rejects(apply('canvas.new', {}, newDocument(), {}), /Unknown command canvas\.new/);
  const app = (params: { name?: string; width?: number; height?: number; background?: string }) => // App.tsx, file.new
    ({ ...newDocument(params.width, params.height, params.name), background: params.background ?? '#ffffff' });
  const without = ({ id: _, operations, ...doc }: PaintDocument) => ({ ...doc, operations });
  for (const params of [{}, { name: 'Plan', width: 300, height: 200, background: 'transparent' }, { width: 4096, height: 2048 }]) {
    await runInFront('canvas.new', { ...params, discard: true });
    assert.deepEqual(without(currentDocument()), without(app(params)));
    assert.ok(currentDocument().id);
  }
  const before = currentDocument();
  for (const [params, message] of [
    [{ width: 5000 }, 'file.new: width is at most 4096.'],
    [{ width: 4096, height: 4096 }, 'file.new: width × height is at most 8 megapixels (8,388,608 px).'],
    [{ background: 'red' }, 'file.new: background is #RRGGBB or transparent.'],
    [{ size: 3 }, 'file.new: size is not a parameter. It takes: name, width, height, background, discard.'],
  ] as const) await assert.rejects(runInFront('canvas.new', params), { message });
  assert.equal(currentDocument(), before, 'a refusal changes nothing');
});

test('only a write for a file renders the picture of the whole, once per drawing; a step for undo has the one of the file', async () => {
  let renders = 0;
  provide({ render: async doc => { renders++; return render(doc); } });
  try {
    const counted = async (forFile: boolean) => {
      if (forFile) await runInFront('canvas.forFile', {});
      renders = 0;
      const text = await write('ifcx');
      return { text, renders, picture: readIfcxText(text).uri !== undefined };
    };
    create();
    await runInFront('draw.shapes', { shapes: [{ kind: 'rectangle', from: { x: 4, y: 4 }, to: { x: 30, y: 20 }, color: '#dc2626', filled: true }] });
    const step = await counted(false);
    assert.deepEqual([step.renders, step.picture], [0, false], 'a step for undo renders nothing');
    const saved = await counted(true);
    assert.deepEqual([saved.renders, saved.picture], [1, true]);
    assert.deepEqual(await counted(true), { ...saved, renders: 0 }, 'saving again renders nothing');
    assert.deepEqual(await counted(false), step, 'and the step stays the same text: the session sees nothing changed');
    // A file with a picture: that one is the picture of its drawing, as the app takes it (project.ts).
    const file = (await projectText(withIds(await drawing()), null, render, async () => { throw new Error('nothing to merge'); })).text;
    await open(file, 'ifcx');
    const opened = await counted(false);
    assert.deepEqual([opened.text, opened.renders], [file, 0], 'the base and the step of an opened file: as it was, nothing rendered');
    assert.deepEqual(await counted(true), opened, 'saved unchanged: the same text, so not one byte of the file changes');
    await runInFront('canvas.background', { color: '#000000' });
    assert.deepEqual([(await counted(false)).picture, (await counted(true)).renders], [false, 1], 'changed: the picture of the file is not right any more');
    await open(opened.text, 'ifcx'); // undo, as the session does it: the text it kept
    assert.deepEqual(await counted(false), opened);
    // Only a few are kept: memory stays small.
    for (const color of ['#000001', '#000002', '#000003', '#000004']) { await runInFront('canvas.background', { color }); await counted(true); }
    await open(step.text, 'ifcx');
    assert.equal((await counted(true)).renders, 1, 'made again');
    // A write for a file flags only the next write.
    assert.deepEqual([(await counted(false)).picture, (await counted(false)).renders], [false, 0]);
  } finally { provide({ render: undefined }); }
});

test('canvas.opening: an image that is opened is named after its file; it counts for the next open only', async () => {
  const canvas = createCanvas(4, 3), png = `data:;base64,${canvas.toBuffer('image/png').toString('base64')}`;
  provide({ decode });
  try {
    create();
    await runInFront('canvas.opening', { name: 'Gevel noord' });
    await open(png, 'png');
    assert.equal(currentDocument().name, 'Gevel noord');
    await open(png, 'png');
    assert.equal(currentDocument().name, 'Untitled');
    // An .ifcx keeps the name of its drawing, and uses up the name all the same.
    const text = await write('ifcx');
    await runInFront('canvas.opening', { name: 'Anders' });
    await open(text, 'ifcx');
    assert.equal(currentDocument().name, 'Untitled');
    await open(png, 'png');
    assert.equal(currentDocument().name, 'Untitled');
    assert.ok(!commands.some(command => command.id === 'canvas.opening' || command.id === 'canvas.forFile'));
  } finally { provide({ decode: undefined }); }
});

test('told: what paint-cli said for the next write counts again when module.ts tries once more', async () => {
  provide({ render });
  try {
    create();
    await runInFront('canvas.forFile', {});
    const again = told();
    assert.notEqual(readIfcxText(await write('ifcx')).uri, undefined); // the first try, which used it up
    again();
    assert.notEqual(readIfcxText(await write('ifcx')).uri, undefined);
    assert.equal(readIfcxText(await write('ifcx')).uri, undefined);
  } finally { provide({ render: undefined }); }
});

test('the picture in a file stays with the drawing that was opened from it: a new drawing that looks the same gets its own', async () => {
  provide({ render });
  try {
    // An empty white drawing of 1200 × 800 whose file has a red picture: an old one, as files can have.
    const red = async (doc: PaintDocument) => { const canvas = createCanvas(doc.width, doc.height), paint = canvas.getContext('2d'); paint.fillStyle = '#ff0000'; paint.fillRect(0, 0, doc.width, doc.height); return canvas as unknown as RenderedCanvas; };
    const fileOf = async (doc: PaintDocument) => (await projectText(doc, null, red, async () => { throw new Error('nothing to merge'); })).text;
    const corner = async (uri: string | undefined) => { const canvas = createCanvas(1, 1); canvas.getContext('2d').drawImage(await loadImage(Buffer.from(uri!.split(',')[1], 'base64')), 0, 0); return [...canvas.getContext('2d').getImageData(0, 0, 1, 1).data]; };
    // The second has no id of its own and is named as a new drawing is: without its picture it is the text of a new drawing.
    for (const file of [await fileOf(withIds(newDocument())), await fileOf(newDocument())]) {
      const stored = readIfcxText(file).uri;
      for (const make of [() => runInFront('canvas.new', { name: 'Nieuw' }), () => runInFront('canvas.new', {}), async () => { create(); }]) {
        await open(file, 'ifcx');
        const step = await write('ifcx');
        assert.equal(readIfcxText(step).uri, stored, 'the drawing of the file keeps the picture of the file');
        await make();
        assert.equal(readIfcxText(await write('ifcx')).uri, undefined, 'a step of the new drawing has no picture');
        await runInFront('canvas.forFile', {});
        const own = readIfcxText(await write('ifcx')).uri;
        assert.notEqual(own, stored);
        assert.deepEqual(await corner(own), [255, 255, 255, 255], 'the new drawing gets a picture of its own: white');
        // Undo, or the tab of the file again: the session opens the text it kept, with the picture in it.
        await open(step, 'ifcx');
        assert.equal(await write('ifcx'), step);
      }
    }
  } finally { provide({ render: undefined }); }
});

test('base64 without fromBase64 of the engine, as in an older WebKitGTK: cut into lines it is read as atob reads it', async () => {
  const { fromBase64, bytesOfDataUrl } = await import('../shared/base64.js');
  const own = Object.getOwnPropertyDescriptor(Uint8Array, 'fromBase64');
  const bytes = new Uint8Array(200).map((_, i) => i * 37 % 256), plain = Buffer.from(bytes).toString('base64');
  const atobBytes = (text: string) => Uint8Array.from(atob(text), c => c.charCodeAt(0));
  try {
    delete (Uint8Array as { fromBase64?: unknown }).fromBase64;
    for (const text of [plain, plain.replace(/.{76}/g, '$&\r\n'), plain.replace(/.{64}/g, '$&\n') + '\n', ` ${plain.slice(0, 10)}\t${plain.slice(10, 30)}\f${plain.slice(30)} `]) {
      assert.deepEqual(fromBase64(text), atobBytes(text));
      assert.deepEqual(fromBase64(text), bytes);
    }
    assert.deepEqual(bytesOfDataUrl(`data:image/png;base64,${plain.replace(/.{76}/g, '$&\n')}`), bytes);
    for (const wrong of ['ab*c', 'a', 'abc\u00a0d']) { assert.throws(() => atob(wrong)); assert.throws(() => fromBase64(wrong), /not base64/); }
  } finally { if (own) Object.defineProperty(Uint8Array, 'fromBase64', own); }
});

test('without DecompressionStream: each part of an .ifcxb is checked by its CRC-32 and length, as a browser does', async () => {
  const text = JSON.stringify({ header: { id: 'x', ifcxVersion: 'ifcx_alpha' }, imports: [], schemas: {}, data: [{ path: 'a', attributes: { note: 'Größe ≥ 3 '.repeat(4000) } }] });
  const whole = gzipSync(new TextEncoder().encode(text), { mtime: 0 });
  // In two parts, as gzip can write a file: the text of the two together.
  const bytes = new TextEncoder().encode(text), half = 17_001;
  const parts = [gzipSync(bytes.subarray(0, half), { mtime: 0 }), gzipSync(bytes.subarray(half), { mtime: 0 })], two = new Uint8Array(parts[0].length + parts[1].length);
  two.set(parts[0]); two.set(parts[1], parts[0].length);
  const wrong = (at: number) => { const copy = whole.slice(); copy[at] ^= 1; return copy; };
  const firstWrong = two.slice(); firstWrong[parts[0].length - 6] ^= 1; // the CRC-32 of the first part
  const files = { whole, two, 'cut in the length': whole.subarray(0, whole.length - 2), 'cut in the CRC-32': whole.subarray(0, whole.length - 6), 'without its end': whole.subarray(0, whole.length - 8),
    'a wrong CRC-32': wrong(whole.length - 8), 'a wrong length': wrong(whole.length - 1), 'the first part wrong': firstWrong, 'more after the end': Uint8Array.from([...whole, 0]) };
  await withoutStreams(async () => {
    for (const [what, file] of Object.entries(files)) {
      if (what === 'whole' || what === 'two') assert.equal(await textOfIfcx(file), text, what);
      else await assert.rejects(textOfIfcx(file), { message: 'This .ifcxb is damaged or cut off.' }, what);
    }
  });
  // DecompressionStream of Node, as a browser has it, refuses them too.
  for (const [what, file] of Object.entries(files)) if (what !== 'whole' && what !== 'two') await assert.rejects(textOfIfcx(file), Error, what);
});

test('without a window: the files kept to write them again are some 100 MB at most together, the newest always', async () => {
  const tiny = createCanvas(2, 2).toDataURL('image/png');
  provide({ decode: async () => ({ data: tiny, width: 2, height: 2 }) });
  try {
    const file = (fill: number, size: number) => `data:;base64,${Buffer.alloc(size, fill).toString('base64')}`;
    const steps: string[] = [], files = [1, 2, 3, 4].map(fill => file(fill, 1000));
    for (const one of files) { await open(one, 'png'); steps.push(await write('ifcx')); }
    for (const [i, step] of steps.entries()) { await open(step, 'ifcx'); assert.equal(await write('png'), files[i], 'four small ones are kept'); }
    // Two photos of 40 MB are more than 100 million characters of base64: only the last one stays.
    const [first, second] = [file(5, 40_000_000), file(6, 40_000_000)];
    await open(first, 'png'); const firstStep = await write('ifcx');
    assert.equal(await write('png'), first);
    await open(second, 'png');
    assert.equal(await write('png'), second);
    await open(firstStep, 'ifcx');
    await assert.rejects(write('png'));
    await open(steps[3], 'ifcx');
    await assert.rejects(write('png'));
  } finally { provide({ decode: undefined }); }
});
