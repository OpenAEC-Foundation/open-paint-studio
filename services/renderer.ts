import { createCanvas, loadImage, type Canvas } from '@napi-rs/canvas';
import { documentSchema, drawOperation, embeddedImage, type PaintDocument } from '../shared/document.js';

/** The document drawn on a canvas, like the editor draws it: the operations on their own layer, over the background. */
export async function renderCanvas(document: PaintDocument): Promise<Canvas> {
  const doc = documentSchema.parse(document);
  const ink = createCanvas(doc.width, doc.height), ctx = ink.getContext('2d');
  for (const op of doc.operations) {
    const embedded = embeddedImage(op, doc);
    if (embedded) {
      const bytes = Buffer.from(embedded.data.slice('data:image/png;base64,'.length), 'base64');
      if (bytes.length < 24 || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new Error('Invalid PNG');
      const w = bytes.readUInt32BE(16), h = bytes.readUInt32BE(20);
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
