import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createCanvas, loadImage, type Canvas, type Image } from '@napi-rs/canvas';

// Guards the approved Open Paint Studio logo (issue #1): the source file, every icon made from it and where the app shows it.
const root = join(import.meta.dirname, '..');
const read = (path: string) => readFileSync(join(root, path));
type Output = { path: string; size?: [number, number]; sha256: string; background?: string };
const [logo] = JSON.parse(read('docs/branding/icons.json').toString('utf8')) as { source: string; sha256: string; outputs: Output[] }[];
const approvedSha256 = 'b4063be4375da67e0c048a989ff14217ef8b9a819137e38c17a8e14c59c61cd6';

function pngSize(png: Buffer) {
  assert.ok(png.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'PNG signature');
  assert.equal(png.toString('latin1', 12, 16), 'IHDR');
  return [png.readUInt32BE(16), png.readUInt32BE(20)];
}

const sha256 = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
// The SVG is the only text file; its checksum is of the file with LF line endings, whatever the checkout uses.
const iconSha256 = (path: string) => sha256(path.endsWith('.svg') ? read(path).toString('utf8').replaceAll('\r\n', '\n') : read(path));

test('the logo source is the approved file', () => {
  assert.equal(logo.sha256, approvedSha256);
  assert.equal(sha256(read(logo.source)), approvedSha256);
});

test('every icon in icons.json exists with its recorded SHA-256, and PNG icons with their size', () => {
  for (const name of ['src-tauri/icons/icon.ico', 'src-tauri/icons/icon.icns']) assert.ok(logo.outputs.some(output => output.path === name), `${name} is listed`);
  for (const output of logo.outputs) {
    assert.ok(existsSync(join(root, output.path)), `${output.path} exists`);
    assert.equal(iconSha256(output.path), output.sha256, `${output.path} is not the recorded icon; regenerate it (docs/branding/README.md)`);
    if (output.path.endsWith('.png')) {
      assert.ok(output.size, `${output.path} records its size`);
      assert.deepEqual(pngSize(read(output.path)), output.size, output.path);
    }
  }
});

test('no icon file is missing from icons.json', () => {
  const listed = new Set(logo.outputs.map(output => output.path));
  const files = ['src-tauri/icons', 'public'].flatMap(dir => readdirSync(join(root, dir)).filter(name => /\.(png|ico|icns|svg)$/.test(name)).map(name => `${dir}/${name}`));
  for (const file of files) assert.ok(listed.has(file), `${file} is listed`);
});

test('every PNG icon still shows the approved artwork', async () => {
  // A recorded checksum alone would also accept other artwork with a new checksum, so compare the pixels with the source.
  const source = await loadImage(read(logo.source));
  for (const output of logo.outputs.filter(item => item.path.endsWith('.png'))) {
    const [size] = output.size!;
    const draw = (image: Image | Canvas, to: number, background?: string) => {
      const canvas = createCanvas(to, to), context = canvas.getContext('2d');
      if (background) { context.fillStyle = background; context.fillRect(0, 0, to, to); }
      context.imageSmoothingEnabled = true; context.imageSmoothingQuality = 'high';
      context.drawImage(image, 0, 0, to, to);
      return canvas;
    };
    let smaller: Image | Canvas = source;
    while (smaller.width / 2 >= size) smaller = draw(smaller, smaller.width / 2);
    const [expected, actual] = [draw(smaller, size, output.background), draw(await loadImage(read(output.path)), size)].map(canvas => canvas.getContext('2d').getImageData(0, 0, size, size).data);
    let difference = 0;
    for (let i = 0; i < expected.length; i++) difference += Math.abs(expected[i] - actual[i]);
    // Another scaling method gives at most 2; an empty tile in the logo's own colour already gives 17.
    assert.ok(difference / expected.length < 4, `${output.path} differs from the source by ${(difference / expected.length).toFixed(2)} per channel`);
  }
});

test('the web manifest and index.html name existing icons, with addresses that work under any path', () => {
  type Manifest = { start_url: string; scope: string; icons: { src: string; sizes: string; type: string }[] };
  const manifest = JSON.parse(read('public/manifest.webmanifest').toString('utf8')) as Manifest;
  assert.deepEqual(manifest.icons.map(icon => icon.sizes), ['192x192', '512x512']);
  for (const icon of manifest.icons) {
    const output = logo.outputs.find(item => item.path === `public/${icon.src}`);
    assert.ok(output, `${icon.src} is made from the approved logo`);
    assert.equal(icon.sizes, output.size!.join('x')); assert.equal(icon.type, 'image/png');
  }
  // The platform build runs under /werkplek/app/paint/, so nothing in the manifest may start at the site root.
  for (const address of [manifest.start_url, manifest.scope, ...manifest.icons.map(icon => icon.src)]) assert.doesNotMatch(address, /^\/|:/, address);
  const html = read('index.html').toString('utf8');
  for (const [rel, file] of [['icon', 'app-icon.svg'], ['apple-touch-icon', 'apple-touch-icon.png'], ['manifest', 'manifest.webmanifest']]) {
    assert.match(html, new RegExp(`<link rel="${rel}"[^>]* href="/${file.replace('.', '\\.')}"/>`), rel);
    assert.ok(existsSync(join(root, 'public', file)), `${file} exists`);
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
