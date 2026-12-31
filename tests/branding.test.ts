import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Guards the approved Open Paint Studio logo (issue #1): the source file, every icon made from it and where the app shows it.
const root = join(import.meta.dirname, '..');
const read = (path: string) => readFileSync(join(root, path));
type Output = { path: string; size?: [number, number] };
const [logo] = JSON.parse(read('docs/branding/icons.json').toString('utf8')) as { source: string; sha256: string; outputs: Output[] }[];
const approvedSha256 = 'b4063be4375da67e0c048a989ff14217ef8b9a819137e38c17a8e14c59c61cd6';

function pngSize(png: Buffer) {
  assert.ok(png.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'PNG signature');
  assert.equal(png.toString('latin1', 12, 16), 'IHDR');
  return [png.readUInt32BE(16), png.readUInt32BE(20)];
}

test('the logo source is the approved file', () => {
  assert.equal(logo.sha256, approvedSha256);
  assert.equal(createHash('sha256').update(read(logo.source)).digest('hex'), approvedSha256);
});

test('every icon in icons.json exists and PNG icons have the recorded size', () => {
  for (const name of ['src-tauri/icons/icon.ico', 'src-tauri/icons/icon.icns']) assert.ok(logo.outputs.some(output => output.path === name), `${name} is listed`);
  for (const output of logo.outputs) {
    assert.ok(existsSync(join(root, output.path)), `${output.path} exists`);
    if (output.path.endsWith('.png')) {
      assert.ok(output.size, `${output.path} records its size`);
      assert.deepEqual(pngSize(read(output.path)), output.size, output.path);
    }
  }
});

test('the Tauri bundle only names icons that exist', () => {
  const icons = (JSON.parse(read('src-tauri/tauri.conf.json').toString('utf8')) as { bundle: { icon: string[] } }).bundle.icon;
  assert.ok(icons.length > 0);
  for (const icon of icons) assert.ok(existsSync(join(root, 'src-tauri', icon)), `${icon} exists`);
});

test('the title bar and the File menu show the app icon, not the Foundation symbol', () => {
  assert.match(read('src/components/TitleBar.tsx').toString('utf8'), /publicAsset\('app-icon\.svg'\)/);
  const header = read('src/App.tsx').toString('utf8').match(/<Drawer label=\{t\('file'\)\}.*?<header>(.*?)<\/header>/)?.[1];
  assert.ok(header, 'File menu header found');
  assert.match(header, /<img src=\{publicAsset\('app-icon\.svg'\)\}/);
  assert.doesNotMatch(header, /openaec-symbol/);
});
