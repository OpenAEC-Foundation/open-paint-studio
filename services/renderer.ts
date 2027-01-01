import { existsSync, readFileSync } from 'node:fs';
import { createCanvas, GlobalFonts, loadImage, type Canvas, type FontKey, type SKRSContext2D } from '@napi-rs/canvas';
import { documentSchema, drawOperation, embeddedImage, type Operation, type PaintDocument } from '../shared/document.js';
import { checkPng } from './png.js';

type TextOperation = Extract<Operation, { type: 'text' }>;
const fontKey = (family: string, bold = false) => `${bold ? 'bold ' : ''}${family}`;
const fonts = new Map<string, { key: FontKey; baseline: number }>();

/** How far below the 'top' of a text its baseline lies in a browser, for a size of 1: the ascent out of ascent and descent (OS/2, else hhea). */
export function baselineOf(font: Buffer): number {
  const tables = new Map<string, number>();
  for (let i = 0; i < font.readUInt16BE(4); i++) tables.set(font.toString('latin1', 12 + i * 16, 16 + i * 16), font.readUInt32BE(20 + i * 16));
  const os2 = tables.get('OS/2'), at = os2 === undefined ? tables.get('hhea')! + 4 : os2 + 68;
  const ascent = font.readInt16BE(at), descent = -font.readInt16BE(at + 2);
  return ascent / (ascent + descent);
}

/** Draws the texts of a generic family with this font file, instead of an earlier one. */
export function registerFont(family: NonNullable<TextOperation['fontFamily']>, bold: boolean, file: string) {
  const name = fontKey(family, bold), earlier = fonts.get(name), baseline = baselineOf(readFileSync(file));
  if (earlier) { GlobalFonts.remove(earlier.key); fonts.delete(name); }
  const key = GlobalFonts.registerFromPath(file, family);
  if (key) fonts.set(name, { key, baseline });
}

// In the API image (fonts-dejavu-core) the generic families of text layers are DejaVu, so text never depends on what
// the font lookup happens to find. Elsewhere the files are not there and the system fonts are used.
const dejavu = '/usr/share/fonts/truetype/dejavu/';
for (const [family, name] of [['sans-serif', 'DejaVuSans'], ['serif', 'DejaVuSerif'], ['monospace', 'DejaVuSansMono']] as const) {
  for (const bold of [false, true]) { const file = `${dejavu}${name}${bold ? '-Bold' : ''}.ttf`; if (existsSync(file)) registerFont(family, bold, file); }
}
// A system font does not tell where its file is; Arial (.776), Times New Roman (.763) and Courier New (.765) are all close to this.
const usualBaseline = .77;

/** drawOperation, without two flaws of @napi-rs/canvas; tests/renderer.test.ts compares both with Chrome. */
function draw(ctx: SKRSContext2D, op: Operation) {
  const target = ctx as unknown as CanvasRenderingContext2D;
  // It applies the opacity twice when erasing, so .4 took away only .16.
  if (op.type === 'eraser') return drawOperation(target, { ...op, opacity: Math.sqrt(op.opacity) });
  if (op.type !== 'text') return drawOperation(target, op);
  // Its 'top' depends on the font in another way than a browser's; its alphabetic baseline is right to the pixel or one off.
  const baseline = op.size * (fonts.get(fontKey(op.fontFamily ?? 'sans-serif', op.bold))?.baseline ?? usualBaseline);
  const fillText = ctx.fillText;
  ctx.fillText = (text, x, y) => { ctx.textBaseline = 'alphabetic'; fillText.call(ctx, text, x, y + baseline); };
  try { drawOperation(target, op); } finally { ctx.fillText = fillText; }
}

// A canvas holds every image and every fill drawn on it until it goes itself. From this many pixels (4 bytes each) on, a copy takes its place.
const heldPixels = 32 * 1_048_576;

/** The document drawn on a canvas, like the editor draws it: the operations on their own layer, over the background. */
export async function renderCanvas(document: PaintDocument): Promise<Canvas> {
  const doc = documentSchema.parse(document);
  let ink = createCanvas(doc.width, doc.height), ctx = ink.getContext('2d'), held = 0;
  for (const op of doc.operations) {
    const embedded = embeddedImage(op, doc);
    if (embedded) {
      const bytes = Buffer.from(embedded.data.slice('data:image/png;base64,'.length), 'base64');
      // loadImage ends the process on a PNG that is cut off: check every chunk first.
      const png = await checkPng(bytes, { maxPixels: 8_388_608 });
      if ('problem' in png) throw new Error('Invalid PNG');
      const { width: w, height: h } = png;
      if (w < 1 || h < 1 || w > 4096 || h > 4096 || w * h > 8_388_608) throw new Error('Embedded image exceeds canvas limits');
      const img = await loadImage(bytes); ctx.save(); if(op.transform) ctx.transform(...op.transform);
      ctx.drawImage(img, embedded.x, embedded.y, embedded.width, embedded.height); ctx.restore(); held += w * h;
    } else { draw(ctx, op); if (op.type === 'fill') held += doc.width * doc.height; }
    if (held < heldPixels) continue;
    const copy = createCanvas(doc.width, doc.height); copy.getContext('2d').drawImage(ink, 0, 0);
    ink.width = ink.height = 0; ink = copy; ctx = ink.getContext('2d'); held = 0; // without a size it lets go at once
    await new Promise(resolve => setImmediate(resolve)); // the pixels a fill read go between two turns
  }
  const out = createCanvas(doc.width, doc.height), output = out.getContext('2d');
  if (doc.background !== 'transparent') { output.fillStyle = doc.background; output.fillRect(0, 0, doc.width, doc.height); }
  output.drawImage(ink, 0, 0); return out;
}

export async function renderPng(document: PaintDocument): Promise<Buffer> {
  return (await renderCanvas(document)).toBuffer('image/png');
}
