import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { documentSchema, newDocument, withIds, type PaintDocument } from '../shared/document.js';
import { renderPng } from '../services/renderer.js';
import { filterDocument, fixFills, flatten, transformDocument, type RenderedCanvas } from '../src/documentCommands.js';
import { createSiteAppTools, type PaintHost } from '../src/siteAppTools.js';
import { apply, checkParams, commands, moduleCommands, type Context, type ExportFormat } from '../src/module/module.js';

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

test('commands.json: every command has English keywords that are not in its name or description yet', () => {
  for (const command of commands) {
    assert.ok(Array.isArray(command.keywords) && command.keywords.length > 0, `${command.id} has keywords`);
    const known = words(`${command.id} ${command.description}`);
    for (const keyword of command.keywords) {
      assert.match(keyword, /^[A-Za-z0-9 :+-]+$/, `${command.id}: ${keyword} is a plain English word`);
      assert.ok(![...words(keyword)].every(word => known.has(word)), `${command.id}: "${keyword}" is in its name or description already`);
    }
    assert.equal(new Set(command.keywords).size, command.keywords.length, `${command.id}: no keyword twice`);
  }
});

test('commands.json: files have a format, and what writes one takes overwrite', () => {
  const accept = /imageFileAccept = \['image\/\*', \.\.\.'([^']+)'/.exec(readFileSync(new URL('../src/images.ts', import.meta.url), 'utf8'))![1].split(' ');
  for (const command of commands) {
    for (const [name, field] of Object.entries(command.params.properties)) {
      if (name === 'path') assert.match(String(field.format), /^(open|save):[a-z0-9]+(,[a-z0-9]+)*$/, `${command.id}.path has a format`);
      else assert.equal(field.format, undefined, `${command.id}.${name}: only a path has a format`);
    }
    const format = command.params.properties.path?.format;
    if (format?.startsWith('save:')) assert.deepEqual(command.params.properties.overwrite?.type, 'boolean', `${command.id} writes a file, so it takes overwrite`);
  }
  const format = (id: string) => commands.find(command => command.id === id)!.params.properties.path.format;
  const opens = format('file.open')!.slice('open:'.length).split(',');
  assert.deepEqual(accept.filter(extension => !opens.includes(extension)), [], 'file.open takes every image the app opens');
  assert.deepEqual(opens.slice(0, 2), ['ifcx', 'ifcxb']);
  assert.equal(format('file.save'), 'save:ifcx'); assert.equal(format('file.saveAs'), 'save:ifcx'); assert.equal(format('app.screenshot'), 'save:png');
  assert.deepEqual(format('file.export'), 'save:png,jpg,jpeg,webp,svg,ifcx,ifcxb');
});

test('commands.json: only commands about the screen itself need the open app', () => {
  for (const command of commands) {
    const group = command.id.split('.')[0];
    if (command.needsApp) assert.match(group, /^(view|app|tool|selection)$/, `${command.id} needs the app`);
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
    'image.crop', 'image.filter', 'image.flip', 'image.resize', 'image.rotate', 'object.delete', 'object.list', 'object.update']);
  assert.deepEqual(commands.filter(command => command.typing).map(command => command.id), ['tool.style']);
});

test('parameters are checked against commands.json, with errors that say what is possible', () => {
  for (const command of commands) if (!command.params.required) assert.deepEqual(checkParams(command.id, {}), {});
  assert.throws(() => checkParams('image.rotate', { direction: 'right', angle: 90 }), /^Error: image\.rotate: it has no "angle"\. It takes direction\.$/);
  assert.throws(() => checkParams('canvas.clear', { all: true }), /It takes no parameters\./);
  assert.throws(() => checkParams('image.rotate', {}), /image\.rotate: direction is missing/);
  assert.throws(() => checkParams('image.rotate', { direction: 'up' }), /one of "right", "left"/);
  assert.throws(() => checkParams('image.resize', { width: 10.5, height: 10 }), /width has to be an integer, not a number/);
  assert.throws(() => checkParams('image.resize', { width: 5000, height: 10 }), /at most 4096/);
  assert.throws(() => checkParams('draw.shapes', { shapes: [] }), /shapes has to have at least 1 item/);
  assert.throws(() => checkParams('draw.shapes', { shapes: [{ kind: 'line', from: { x: 1 } }] }), /shapes\[0\]\.from\.y is missing/);
  assert.throws(() => checkParams('draw.shapes', { shapes: [{ kind: 'line', colour: '#000000' }] }), /shapes\[0\] has no "colour"\. It takes kind, from, to/);
  assert.throws(() => checkParams('draw.fill', { at: { x: 1, y: 1 }, color: 'red' }), /color is "red", which is not #RRGGBB/);
  assert.throws(() => checkParams('object.update', { index: Number.NaN }), /finite/);
  assert.throws(() => checkParams('object.list', []), /an object, not an array/);
  assert.throws(() => checkParams('no.such', {}), /no command "no\.such"/);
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
    ['image.rotate', { direction: 'right', by: 90 }, /it has no "by"/],
    ['file.save', {}, /file\.save is not a command of the module: the session or the window carries it out/],
    ['view.zoomIn', {}, /not a command of the module/],
    ['nothing.here', {}, /There is no command "nothing\.here"/],
  ];
  for (const [id, params, error] of fails) {
    await assert.rejects(apply(id, params, doc, ctx), (thrown: Error) => { assert.match(thrown.message, error); assert.match(thrown.message, /^[A-Za-z0-9 .,;:()"'×\-[\]#]+$/); return true; }, id);
    assert.deepEqual(doc, before, `${id} left the drawing as it was`);
  }
  const full = { ...newDocument(16, 16), operations: Array.from({ length: 2000 }, () => ({ type: 'brush' as const, points: [{ x: 1, y: 1 }], color: '#000000', size: 1, opacity: 1 })) };
  await assert.rejects(apply('draw.shapes', { shapes: [{ kind: 'brush', points: [{ x: 2, y: 2 }] }] }, full, ctx), /at most 2000 objects/);
  assert.equal(full.operations.length, 2000);
});
