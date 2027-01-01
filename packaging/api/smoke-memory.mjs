// The heaviest drawings the service allows, two at the same time: it must answer them within the memory of its container.
// Run by .github/workflows/api-image.yml: BASE=http://127.0.0.1:8080 KEY=<key> node smoke-memory.mjs
import { crc32, deflateSync, inflateSync } from 'node:zlib';

const width = 4096, height = 2048, { BASE, KEY } = process.env;
const drawing = operations => ({ format: 'openaec-paint', version: 1, name: 'Zwaar', width, height, background: '#ffffff', operations });
// The fills run around it, along the edge: all the memory of a large fill, in little time.
const frame = { type: 'rectangle', from: { x: 60, y: 60 }, to: { x: width - 60, y: height - 60 }, filled: false, color: '#000000', size: 9, opacity: 1 };
const fills = count => Array.from({ length: count }, (_, i) => ({ type: 'fill', at: { x: 10, y: 10 }, color: i % 2 ? '#336699' : '#ff9900' }));

/** One color from a palette: a kilobyte or two to send, 32 MB in memory. */
function png(red, green, blue) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4); return out;
  };
  const header = Buffer.alloc(13); header.writeUInt32BE(width); header.writeUInt32BE(height, 4); header[8] = 1; header[9] = 3;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), chunk('PLTE', Buffer.from([red, green, blue])), chunk('IDAT', deflateSync(Buffer.alloc((width / 8 + 1) * height))), chunk('IEND', Buffer.alloc(0))]).toString('base64');
}
const layer = { type: 'image', data: `data:image/png;base64,${png(51, 102, 153)}`, sourceSize: { width, height } };

/** The size of a PNG and its first pixel, which no filter changes. */
function look(bytes) {
  const data = [];
  for (let at = 8; at < bytes.length; at += 12 + bytes.readUInt32BE(at)) if (bytes.toString('latin1', at + 4, at + 8) === 'IDAT') data.push(bytes.subarray(at + 8, at + 8 + bytes.readUInt32BE(at)));
  return `${bytes.readUInt32BE(16)} x ${bytes.readUInt32BE(20)} #${inflateSync(Buffer.concat(data)).toString('hex', 1, 4)}`;
}
const isPng = bytes => look(bytes) === `${width} x ${height} #336699` || look(bytes);
const isSvg = bytes => { const images = bytes.toString().split('<image ').length - 1; return images === 1 || `${images} fills`; };

for (const [name, formaat, operations, check] of [
  ['20 fills to PNG', 'png', [frame, ...fills(20)], isPng],
  ['60 image layers to PNG', 'png', Array(60).fill(layer), isPng],
  ['4 fills to SVG', 'svg', [frame, ...fills(4)], isSvg], // each fill takes the place of the one before
]) {
  const body = JSON.stringify({ formaat, tekening: drawing(operations) }), started = Date.now();
  await Promise.all([1, 2].map(async () => {
    const response = await fetch(`${BASE}/v1/tools/paint_omzetten`, { method: 'POST', headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' }, body });
    const text = await response.text();
    if (response.status !== 200) throw new Error(`${name}: expected 200, got ${response.status}: ${text.slice(0, 300)}`);
    const right = check(Buffer.from(JSON.parse(text).bestand.data, 'base64'));
    if (right !== true) throw new Error(`${name}: wrong picture: ${right}`);
  }));
  console.log(`2 x ${name} (${(body.length / 1024).toFixed(0)} kB): ${((Date.now() - started) / 1000).toFixed(1)} s`);
}
