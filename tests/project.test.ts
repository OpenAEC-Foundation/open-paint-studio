// A file belongs to everyone (docs/IFCX.md): what Paint does not know stays, and so does what someone else saved meanwhile.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { newDocument, operationTypes, withIds, type Operation, type PaintDocument } from '../shared/document.js';
import { drawingIfcx, encodeRasterIfcx, ordersOf, readIfcxText, textOfIfcx } from '../shared/ifcx.js';
import { objectAttribute, rasterAttribute } from '../shared/schema.js';
import type { RenderedCanvas } from '../src/documentCommands.js';
import { loadMerge } from '../src/merge.js';
import { openProject, projectText, saveProject, type Disk, type Opened } from '../src/project.js';
import { renderPng } from '../services/renderer.js';

async function render(doc: PaintDocument) {
  const canvas = createCanvas(doc.width, doc.height); canvas.getContext('2d').drawImage(await loadImage(await renderPng(doc)), 0, 0);
  return canvas as unknown as RenderedCanvas;
}
/** The same drawing on a computer with other fonts. */
async function elsewhere(doc: PaintDocument) { const canvas = await render(doc), ctx = (canvas as unknown as ReturnType<typeof createCanvas>).getContext('2d'); ctx.fillStyle = '#123456'; ctx.fillRect(0, 0, 1, 1); return canvas; }
const { merge } = loadMerge(async () => readFileSync('src/openaec-kit/openaec-file.wasm'));
const shared = readFileSync('openaec/check/shared.ifcx', 'utf8'), everything = readFileSync('openaec/everything.ifcx', 'utf8');
const style = { color: '#dc2626', size: 4, opacity: 1 };
const line = (y: number): Operation => ({ type: 'line', from: { x: 5, y }, to: { x: 60, y }, filled: false, ...style });
const add = (doc: PaintDocument, ...operations: Operation[]) => withIds({ ...doc, operations: [...doc.operations, ...operations] });
const folder = mkdtempSync(join(tmpdir(), 'paint-project-')); process.on('exit', () => rmSync(folder, { recursive: true, force: true }));
let files = 0;
const keep = (text: string, name = 'file') => { const path = join(folder, `${name}-${files++}.ifcx`); writeFileSync(path, text); return path; };

/** The check every OpenAEC tool has to pass. */
const python = ['python3', 'python', process.env.PYTHON ?? ''].find(name => name && spawnSync(name, ['--version']).status === 0);
const cargo = spawnSync('cargo', ['--version']).status === 0;
const skip = (there: unknown, what: string) => there || process.env.CI ? false : `${what} is not on this computer`;
function nothingLost(...texts: string[]) {
  const { status, stdout, stderr } = spawnSync(python!, ['openaec/check/check_ifcx_lossless.py', ...texts.map(text => keep(text))], { encoding: 'utf8' });
  assert.equal(`${stdout}${stderr}`.trim(), 'nothing lost'); assert.equal(status, 0);
}

test('opening and saving without a change keeps every byte', async () => {
  const marked = `\ufeff${shared}`;
  for (const text of [shared, everything, marked]) {
    const { doc, opened } = await openProject(text, render, 'Another name');
    assert.equal((await projectText(doc, opened, render, merge)).text, text);
    // After a restart only the text is known.
    const again = (await openProject(text, render)).doc;
    assert.equal((await projectText(again, { path: '', text }, render, merge)).text, text);
  }
});

test('a file with everything Paint can make comes back complete, and is the same every time', async () => {
  const { doc, file } = await openProject(everything, render);
  assert.deepEqual([...new Set(doc.operations.map(op => op.type))].sort(), [...operationTypes].sort());
  assert.ok(file.drawing); assert.equal(new Set(doc.operations.map(op => op.id)).size, doc.operations.length);
  const write = () => JSON.stringify(drawingIfcx(doc, file.uri!)); assert.equal(write(), write());
  assert.deepEqual((await openProject(write(), render)).doc, doc);
});

test('a file of other software opens as an empty canvas, and gets the drawing next to what is in it', { skip: skip(python, 'Python') }, async () => {
  const { doc, opened, empty } = await openProject(shared, render);
  assert.ok(empty); assert.deepEqual(doc.operations, []);
  const first = await projectText(add(doc, line(10), line(20)), opened, render, merge); nothingLost(shared, first.text);
  assert.ok(first.text.includes('9007199254740993123') && first.text.includes('0.1234567890123456789012345'), 'every digit');
  const back = await openProject(first.text, render); assert.equal(back.doc.operations.length, 2); assert.ok(!back.empty);
  // Once more, on what was saved: also a change and something taken away.
  const [one, two] = first.opened.was!.doc.operations;
  const second = await projectText({ ...first.opened.was!.doc, operations: [{ ...two, color: '#2563eb' } as Operation] }, first.opened, render, merge); nothingLost(shared, second.text);
  assert.deepEqual((await openProject(second.text, render)).doc.operations.map(op => [op.id, 'color' in op && op.color]), [[two.id, '#2563eb']]); assert.ok(!second.text.includes(one.id!));
});

test('what a newer version or other software put in an object stays when it changes', async () => {
  const doc = add(newDocument(80, 60, 'Plan'), line(10), line(20)), start = await projectText(doc, null, render, merge), value = JSON.parse(start.text), id = start.opened.was!.doc.operations[1].id!;
  const node = value.data.find((item: { path: string }) => item.path === id); node.attributes[objectAttribute].glow = { radius: 3 }; node.attributes['acme::cost'] = 12;
  value.data.find((item: { path: string }) => item.path === '/paint/drawing').children.acme = 'wall'; value.data.push({ path: 'wall', attributes: { 'acme::big': 1 } });
  const { doc: seen, opened } = await openProject(JSON.stringify(value), render);
  const saved = JSON.parse((await projectText({ ...seen, operations: seen.operations.map(op => op.id === id ? { ...op, size: 9 } as Operation : op) }, opened, render, merge)).text);
  const after = saved.data.find((item: { path: string }) => item.path === id).attributes;
  assert.equal(after[objectAttribute].size, 9); assert.deepEqual(after[objectAttribute].glow, { radius: 3 }); assert.equal(after['acme::cost'], 12);
  assert.equal(saved.data.find((item: { path: string }) => item.path === '/paint/drawing').children.acme, 'wall');
});

test('the drawing order survives, and only what moved gets another number', async () => {
  const doc = add(newDocument(80, 60), line(10), line(20), line(30), line(40)); let { text, opened } = await projectText(doc, null, render, merge), [a, b, c, d] = opened.was!.doc.operations;
  const under = { ...line(50), id: 'under' } as Operation, order = (of: string) => JSON.parse(of).data.filter((item: { attributes?: object }) => item.attributes && objectAttribute in item.attributes).map((item: { path: string; attributes: Record<string, { order: number }> }) => [item.path, item.attributes[objectAttribute].order]);
  const before = new Map(order(text));
  for (const operations of [[b, c, under, d, a], [under, d, b, a], [a, b, d, under]]) {
    const doc = { ...opened.was!.doc, operations }; ({ text, opened } = await projectText(doc, opened, render, merge));
    assert.deepEqual((await openProject(text, render)).doc.operations.map(op => op.id), operations.map(op => op.id));
  }
  void before;
  assert.deepEqual(ordersOf(['a', 'n', 'b'], new Map([['a', 0], ['b', 1]])), [0, .5, 1]); assert.deepEqual(ordersOf(['b', 'c', 'a'], new Map([['a', 0], ['b', 1], ['c', 2]])), [1, 2, 3]);
  assert.deepEqual(ordersOf(['n', 'a'], new Map([['a', 0]])), [-1, 0]); assert.deepEqual(ordersOf(['x', 'y'], new Map()), [0, 1]); assert.deepEqual(ordersOf(['a', 'b'], new Map([['a', 1], ['b', 1]])).length, 2);
  let orders = new Map([['a', 0], ['b', 1]]), ids = ['a', 'b']; // always between the same two
  for (let i = 0; i < 80; i++) { ids = ['a', `n${i}`, ...ids.slice(1)]; const row = ordersOf(ids, orders); row.forEach((value, n) => assert.ok(!n || value > row[n - 1])); orders = new Map(ids.map((id, n) => [id, row[n]])); }
});

test('files of 2026.52.0 and older open as before and get the drawing next to their image', { skip: skip(python, 'Python') }, async () => {
  const uri = (await render(add(newDocument(40, 30), line(10)))).toDataURL('image/png');
  const old = JSON.stringify({ header: { id: 'x', ifcxVersion: 'ifcx_alpha', dataVersion: '1.0.0', author: 'OpenAEC Paint Studio 2026.52.0', timestamp: '2026-12-01T10:00:00Z', openaecSchema: '2026.52.0' }, imports: [], schemas: {}, data: [{ path: '/paint/image', attributes: { [rasterAttribute]: { version: 1, name: 'Oud', width: 40, height: 30, mimeType: 'image/png', uri } } }] }, null, 1);
  const { doc, opened } = await openProject(old, render); assert.deepEqual(doc.operations.map(op => op.type), ['image']); assert.deepEqual([doc.name, doc.width], ['Oud', 40]);
  assert.equal((await projectText(doc, opened, render, merge)).text, old);
  const { text } = await projectText(add(doc, line(20)), opened, render, merge); assert.deepEqual((await openProject(text, render)).doc.operations.map(op => op.type), ['image', 'line']);
});

test('IFCXB gives the same as IFCX, or an error', async () => {
  const binary = async (text: string) => textOfIfcx(new Uint8Array(await (await encodeRasterIfcx(text, true)).arrayBuffer()));
  assert.deepEqual(JSON.parse(await binary(everything)), JSON.parse(everything));
  const text = (number: string) => `{"header":{"id":"a","ifcxVersion":"ifcx_alpha"},"data":[{"path":"w","attributes":{"n":${number}}}]}`;
  for (const [number, back] of [['9007199254740993', '9007199254740993'], ['1.50', '1.5'], ['-0.25e3', '-250'], ['100', '100'], ['0', '0'], ['0.0', '0']]) assert.ok((await binary(text(number))).includes(`"n":${back}}`), number);
  await assert.rejects(binary(text('0.1234567890123456789012345')), /cannot keep exactly/);
});

test('what is broken is refused, not shown as an empty drawing', () => {
  for (const text of ['', '{', '[]', '{"header": {}}', '{"header":{"ifcxVersion":"ifcx_alpha"}}', 'null']) assert.throws(() => readIfcxText(text));
});

test('what someone else saved in the meantime stays', { skip: skip(cargo && python, 'Rust or Python') }, async t => {
  execFileSync('cargo', ['build', '--quiet', '--manifest-path', 'tests/saver/Cargo.toml'], { stdio: 'inherit' });
  const program = join('tests/saver/target/debug', process.platform === 'win32' ? 'paint-saver.exe' : 'paint-saver');
  const disk: Disk = {
    read: async path => textOfIfcx(readFileSync(path)),
    async save(ask) {
      const { status, stdout, stderr } = spawnSync(program, [keep(JSON.stringify(ask), 'ask')], { encoding: 'utf8', maxBuffer: 1e9 });
      if (status === 3) throw JSON.parse(stdout);
      assert.equal(status, 0, stderr); return JSON.parse(stdout);
    },
  };
  const open = async (path: string) => { const { doc, opened } = await openProject(await disk.read(path), render); return { doc, opened: { ...opened, path } as Opened }; };
  const now = (path: string) => readFileSync(path, 'utf8');
  await t.test('other software changed its own part', async () => {
    // Text looks a little different on every computer: that alone is no reason to touch the image in the file.
    const render = elsewhere;
    for (const text of [shared, everything]) {
      const path = keep(text), { doc, opened } = await open(path);
      const meanwhile = text.replace(/\]\s*\}\s*$/, ', {"path":"of-another","attributes":{"acme::note":"new","acme::big":9007199254740993123}}]}'); assert.notEqual(meanwhile, text); writeFileSync(path, meanwhile);
      // Without a change of ours nothing is written over it.
      assert.ok((await saveProject(doc, opened, path, render, disk)).merged); assert.equal(now(path), meanwhile);
      const { merged, opened: next } = await saveProject(add(doc, line(10)), opened, path, render, disk); assert.ok(merged); nothingLost(text, meanwhile, now(path));
      // And again: the change of the other is still not ours.
      await saveProject(add(next.was!.doc, line(20)), next, path, render, disk); nothingLost(text, meanwhile, now(path)); assert.ok(now(path).includes('of-another'));
      assert.equal((await open(path)).doc.operations.length, doc.operations.length + 2);
    }
  });
  await t.test('the same file under another spelling is not written over', async () => {
    const path = keep(shared), { doc, opened } = await open(path), spelled = process.platform === 'win32' ? path.toUpperCase() : join(folder, '..', folder.split('/').pop()!, path.split('/').pop()!).replace(folder, `${folder}/.`);
    const meanwhile = shared.replace(/\]\s*\}\s*$/, ', {"path":"of-another"}]}'); writeFileSync(path, meanwhile);
    await saveProject(add(doc, line(10)), opened, spelled, render, disk); nothingLost(shared, meanwhile, now(path));
  });
  await t.test('two people drew in the same drawing', async () => {
    const start = keep(''), begin = await saveProject(add(newDocument(80, 60, 'Plan'), line(10), line(20)), null, start, render, disk); assert.ok(!begin.merged);
    const text = now(start), mine = await open(start), theirs = await open(start), [first, second] = mine.doc.operations;
    await saveProject({ ...add(theirs.doc, line(50)), operations: [{ ...first, color: '#16a34a' } as Operation, second, ...add(theirs.doc, line(50)).operations.slice(2)] }, theirs.opened, start, render, disk); const meanwhile = now(start);
    const { merged } = await saveProject(add(mine.doc, line(30)), mine.opened, start, render, disk); assert.ok(merged);
    const { doc, opened } = await open(start); assert.equal(doc.operations.length, 4); assert.equal((doc.operations[0] as { color: string }).color, '#16a34a');
    // The image next to it shows what both drew.
    assert.equal(opened.was!.uri, (await render(doc)).toDataURL('image/png'));
    void text; void meanwhile;
  });
  await t.test('both changed the same object: nothing is written, and the place is named', async () => {
    const path = keep(''); await saveProject(add(newDocument(80, 60, 'Plan'), line(10), line(20)), null, path, render, disk);
    const mine = await open(path), theirs = await open(path), change = (doc: PaintDocument, color: string) => ({ ...doc, operations: [{ ...doc.operations[0], color } as Operation, doc.operations[1]] });
    await saveProject(change(theirs.doc, '#16a34a'), theirs.opened, path, render, disk); const meanwhile = now(path);
    await assert.rejects(saveProject(change(mine.doc, '#2563eb'), mine.opened, path, render, disk), (error: { why: string; clash: boolean }) => { assert.ok(error.clash); assert.ok(error.why.includes(mine.doc.operations[0].id!), error.why); t.diagnostic(error.why); return true; });
    assert.equal(now(path), meanwhile);
    // Under another name everything of this window is kept.
    const other = keep(''); await saveProject(change(mine.doc, '#2563eb'), mine.opened, other, render, disk); assert.equal(((await open(other)).doc.operations[0] as { color: string }).color, '#2563eb');
  });
});
