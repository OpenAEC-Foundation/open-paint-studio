import { existsSync } from 'node:fs';
import { createCanvas, GlobalFonts, loadImage, type Canvas } from '@napi-rs/canvas';
import { documentSchema, drawOperation, embeddedImage, type PaintDocument } from '../shared/document.js';
import { checkPng } from './png.js';

// In the API image (fonts-dejavu-core) the generic families of text layers are DejaVu, so text never depends on what
// the font lookup happens to find. Elsewhere the files are not there and the system fonts are used.
const dejavu = '/usr/share/fonts/truetype/dejavu/';
for (const [family, files] of [['sans-serif', ['DejaVuSans.ttf', 'DejaVuSans-Bold.ttf']], ['serif', ['DejaVuSerif.ttf', 'DejaVuSerif-Bold.ttf']], ['monospace', ['DejaVuSansMono.ttf', 'DejaVuSansMono-Bold.ttf']]] as const) {
  for (const file of files) if (existsSync(dejavu + file)) GlobalFonts.registerFromPath(dejavu + file, family);
}

/** The document drawn on a canvas, like the editor draws it: the operations on their own layer, over the background. */
export async function renderCanvas(document: PaintDocument): Promise<Canvas> {
  const doc = documentSchema.parse(document);
  const ink = createCanvas(doc.width, doc.height), ctx = ink.getContext('2d');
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
      ctx.drawImage(img, embedded.x, embedded.y, embedded.width, embedded.height); ctx.restore();
    } else drawOperation(ctx as unknown as CanvasRenderingContext2D, op);
  }
  const out = createCanvas(doc.width, doc.height), output = out.getContext('2d');
  if (doc.background !== 'transparent') { output.fillStyle = doc.background; output.fillRect(0, 0, doc.width, doc.height); }
  output.drawImage(ink, 0, 0); return out;
}

export async function renderPng(document: PaintDocument): Promise<Buffer> {
  return (await renderCanvas(document)).toBuffer('image/png');
}
