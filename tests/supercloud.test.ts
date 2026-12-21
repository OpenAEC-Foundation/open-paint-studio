import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatOf, nameFor, openFromDocs, canSaveVersion, saveVersion, saveAs, type DocsFormat } from '../src/supercloud/docs.js';
import { waitForHost, hostLanguage, hostTheme, hostErrorMessage, HOST_READY, type SiteHost } from '../src/supercloud/host.js';
import { readSetting, writeSetting } from '../src/storage.js';

/** A fake host with the version rules of the SuperCloud: a stale or locked save becomes a copy (as in openaec-storage). */
function fakeHost() {
  const calls: { kind: string; options?: object; bytes?: string }[] = [];
  const files = new Map<string, { name: string; version: number; bytes: Uint8Array }>([['DOC-1', { name: 'foto.png', version: 2, bytes: new Uint8Array([1, 2, 3]) }]]);
  let next = 1;
  const host: SiteHost = {
    async open(id) { const file = files.get(id); if (!file) throw { message: 'Dit bestand mag deze pagina niet openen.' }; return { id, name: file.name, version: file.version, readOnly: false, bytes: file.bytes.buffer as ArrayBuffer }; },
    async save(bytes, options) {
      calls.push({ kind: 'save', options, bytes: new TextDecoder().decode(bytes) });
      if (options.id) {
        const file = files.get(options.id)!;
        if (options.expectedVersion !== file.version) {
          const id = `copy-${next++}`, name = file.name.replace(/(\.[^.]+)$/, ' (conflict Anna 2026-12-21 1200)$1');
          files.set(id, { name, version: 1, bytes }); return { id, name, version: 1 };
        }
        file.version++; file.bytes = bytes; return { id: options.id, name: file.name, version: file.version };
      }
      if (options.name === 'nowhere.png') return { id: '', name: options.name, version: '' };
      if (!/\.(png|jpe?g|webp|svg|ifcx)$/.test(options.name!)) throw Object.assign(new Error('Deze soort bestand mag hier niet'), { code: 'soort_niet_toegestaan' });
      const id = `new-${next++}`; files.set(id, { name: options.name!, version: 1, bytes }); return { id, name: options.name!, version: 1 };
    },
    async list() { return [...files].map(([id, file]) => ({ id, name: file.name, modified: '2026-12-21 12:00:00' })); },
    async versions() { return []; },
  };
  return { host, files, calls };
}
const encode = async (format: DocsFormat) => new Blob([`bytes as ${format}`]);

test('the save format follows the file from Docs; other kinds need Save as', () => {
  assert.equal(formatOf('foto.png'), 'png'); assert.equal(formatOf('FOTO.JPG'), 'jpeg'); assert.equal(formatOf('a.jpeg'), 'jpeg');
  assert.equal(formatOf('a.webp'), 'webp'); assert.equal(formatOf('a.svg'), 'svg'); assert.equal(formatOf('plan.ifcx'), 'ifcx');
  assert.equal(formatOf('scan.tiff'), null); assert.equal(formatOf('anim.gif'), null); assert.equal(formatOf('noextension'), null); assert.equal(formatOf('a.ifcxb'), null);
  assert.equal(nameFor('foto.png', 'ifcx'), 'foto.ifcx'); assert.equal(nameFor('foto', 'jpeg'), 'foto.jpg'); assert.equal(nameFor('plan.v2.ifcx', 'png'), 'plan.v2.png');
  assert.equal(nameFor('  ', 'png'), 'Untitled.png');
  assert.equal(canSaveVersion(null), false);
  assert.equal(canSaveVersion({ file: { id: 'a', name: 'a.png', version: 1 }, readOnly: true }), false);
  assert.equal(canSaveVersion({ file: { id: 'a', name: 'a.gif', version: 1 }, readOnly: false }), false);
  assert.equal(canSaveVersion({ file: { id: 'a', name: 'a.png', version: 1 }, readOnly: false }), true);
});

test('open gives bytes whatever the host returns, and the file reference', async () => {
  const { host } = fakeHost();
  const opened = await openFromDocs(host, 'DOC-1');
  assert.deepEqual([...opened.bytes], [1, 2, 3]);
  assert.deepEqual(opened.file, { id: 'DOC-1', name: 'foto.png', version: 2 });
  assert.equal(opened.readOnly, false);
  await assert.rejects(openFromDocs(host, 'other'), (error: unknown) => hostErrorMessage(error) === 'Dit bestand mag deze pagina niet openen.');
});

test('save writes a new version in the file’s own format with the expected version', async () => {
  const { host, files, calls } = fakeHost();
  const outcome = await saveVersion(host, { file: { id: 'DOC-1', name: 'foto.png', version: 2 }, readOnly: false }, encode);
  assert.deepEqual(outcome, { kind: 'saved', file: { id: 'DOC-1', name: 'foto.png', version: 3 }, copy: false });
  assert.deepEqual(calls, [{ kind: 'save', options: { id: 'DOC-1', expectedVersion: 2 }, bytes: 'bytes as png' }]);
  assert.equal(files.get('DOC-1')!.version, 3);
});

test('a stale save becomes a copy, and Paint continues with the copy', async () => {
  const { host } = fakeHost();
  const outcome = await saveVersion(host, { file: { id: 'DOC-1', name: 'foto.png', version: 1 }, readOnly: false }, encode);
  assert.equal(outcome.kind, 'saved');
  assert.ok(outcome.kind === 'saved' && outcome.copy && outcome.file.name === 'foto (conflict Anna 2026-12-21 1200).png');
});

test('a read-only file or another kind is never overwritten', async () => {
  const { host, calls } = fakeHost();
  await assert.rejects(saveVersion(host, { file: { id: 'DOC-1', name: 'foto.png', version: 2 }, readOnly: true }, encode), /opslaan_als_nodig/);
  await assert.rejects(saveVersion(host, { file: { id: 'DOC-1', name: 'scan.tiff', version: 2 }, readOnly: false }, encode), /opslaan_als_nodig/);
  assert.equal(calls.length, 0);
});

test('Save as makes a new file in the chosen format; without a place in Docs it is a download', async () => {
  const { host, calls } = fakeHost();
  const project = await saveAs(host, 'foto.png', 'ifcx', encode);
  assert.deepEqual(project, { kind: 'saved', file: { id: 'new-1', name: 'foto.ifcx', version: 1 }, copy: false });
  assert.deepEqual(calls[0], { kind: 'save', options: { name: 'foto.ifcx' }, bytes: 'bytes as ifcx' });
  assert.deepEqual(await saveAs(host, 'nowhere', 'png', encode), { kind: 'download', name: 'nowhere.png' });
});

test('the host arrives now, later with openaec-host-ready, or not at all', async () => {
  const host = fakeHost().host;
  const now = Object.assign(new EventTarget(), { openaecHost: host }) as unknown as Window;
  assert.equal(await waitForHost(0, now), host);
  const later = new EventTarget() as unknown as Window & { openaecHost?: SiteHost };
  const waiting = waitForHost(5000, later);
  setTimeout(() => { later.openaecHost = host; later.dispatchEvent(new Event(HOST_READY)); }, 10);
  assert.equal(await waiting, host);
  const never = new EventTarget() as unknown as Window;
  assert.equal(await waitForHost(20, never), null);
  assert.equal(await waitForHost(0, never), null);
});

test('language and theme of the host map onto Paint', () => {
  assert.deepEqual(['nl', 'NL-be', 'en', 'de', 'fr', undefined].map(hostLanguage), ['nl', 'nl', 'en', 'en', 'en', undefined]);
  assert.deepEqual(['light', 'dark', 'blauw', undefined].map(hostTheme), ['light', 'dark', undefined, undefined]);
});

test('settings survive a frame without storage', () => {
  // Node has no localStorage, like the opaque-origin frame of the workplace: reading and writing must not throw.
  assert.equal(readSetting('paint-theme'), null);
  assert.doesNotThrow(() => writeSetting('paint-theme', 'dark'));
});
