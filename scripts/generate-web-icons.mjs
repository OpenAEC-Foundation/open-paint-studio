// Regenerates the web icons (web manifest and apple-touch-icon) from the approved logo: node scripts/generate-web-icons.mjs
// Makes the outputs in docs/branding/icons.json that name this script; scripts/generate-approved-icons.py makes the rest.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createCanvas, loadImage } from '@napi-rs/canvas';

const root = new URL('../', import.meta.url), listFile = new URL('docs/branding/icons.json', root);
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
// Halving first keeps the edges smooth: one big step down skips pixels.
function scaled(image, size) {
  let current = image;
  while (current.width / 2 >= size) current = draw(current, current.width / 2);
  return current;
}
function draw(image, size, background) {
  const canvas = createCanvas(size, size), context = canvas.getContext('2d');
  if (background) { context.fillStyle = background; context.fillRect(0, 0, size, size); }
  context.imageSmoothingEnabled = true; context.imageSmoothingQuality = 'high';
  context.drawImage(image, 0, 0, size, size);
  return canvas;
}
const logos = JSON.parse(readFileSync(listFile, 'utf8'));
for (const logo of logos) {
  const source = readFileSync(new URL(logo.source, root));
  if (sha256(source) !== logo.sha256) throw new Error(`Approved logo checksum differs: ${logo.source}`);
  const image = await loadImage(source);
  if (image.width !== image.height) throw new Error(`Logo must be square: ${logo.source}`);
  for (const output of logo.outputs.filter(item => item.generator === 'scripts/generate-web-icons.mjs')) {
    const [size] = output.size;
    // At the size of the approved file, the icon is that file.
    const png = size === image.width && !output.background ? source : draw(scaled(image, size), size, output.background).toBuffer('image/png');
    writeFileSync(new URL(output.path, root), png);
    output.sha256 = sha256(png);
    console.log(`${output.path}: ${size}x${size}`);
  }
}
writeFileSync(listFile, `${JSON.stringify(logos, null, 2)}\n`);
