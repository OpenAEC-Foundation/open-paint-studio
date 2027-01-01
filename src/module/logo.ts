// Where the logo of the house style goes in the drawing (issue #23), for the command image.logo (commands.ts) and the window.
// Pure: no window, no canvas, so it runs without a window too.
import { operationSchema, type Operation } from '../../shared/document.js';
import { newId } from '../openaec-kit/ids.js';

/** The logo as an image object in the drawing: its own shape, about a fifth of the width, bottom right inside the canvas. */
export function logoOperation(png: { data: string; width: number; height: number }, doc: { width: number; height: number }, o: { fraction?: number; margin?: number } = {}): Operation {
  const { fraction = 0.18, margin = 0.03 } = o;
  const width = Math.max(1, doc.width), height = Math.max(1, doc.height);
  let pw = Math.max(1, png.width), ph = Math.max(1, png.height);
  // An image object is at most 4096 pixels; a larger logo keeps its shape at that size.
  const fit = Math.min(1, 4096 / pw, 4096 / ph);
  pw = Math.max(1, Math.round(pw * fit)); ph = Math.max(1, Math.round(ph * fit));
  let gap = margin * Math.min(width, height);
  if (width - 2 * gap <= 0 || height - 2 * gap <= 0) gap = 0;
  const scale = Math.min(fraction * width / pw, (width - 2 * gap) / pw, (height - 2 * gap) / ph);
  const x = width - gap - pw * scale, y = height - gap - ph * scale;
  return operationSchema.parse({ type: 'image', id: newId(), data: png.data, sourceSize: { width: pw, height: ph }, transform: [scale, 0, 0, scale, x, y] });
}

/** How much of the logo is left in a watermark: the drawing below it stays readable. */
export const WATERMARK_OPACITY = 0.18;
/**
 * The logo as a watermark: one image object like any other, large and in the middle. An image object has no opacity of its
 * own, so the PNG comes in already see-through (rasteriseLogo).
 */
export function watermarkOperation(png: { data: string; width: number; height: number }, doc: { width: number; height: number }, fraction = 0.6): Operation {
  const width = Math.max(1, doc.width), height = Math.max(1, doc.height);
  const fit = Math.min(1, 4096 / png.width, 4096 / png.height), pw = Math.max(1, Math.round(png.width * fit)), ph = Math.max(1, Math.round(png.height * fit));
  const scale = Math.min(fraction * width / pw, fraction * height / ph);
  return operationSchema.parse({ type: 'image', id: newId(), data: png.data, sourceSize: { width: pw, height: ph }, transform: [scale, 0, 0, scale, (width - pw * scale) / 2, (height - ph * scale) / 2] });
}
