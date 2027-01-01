// The picture of a drawing with nothing on it. The session writes the file of every new drawing, with its picture, and that
// should not have to start CanvasKit: paint-cli would take three times as long for every command.
import { zlibSync } from 'fflate';
import { rgb, type PaintDocument } from '../../shared/document.js';
import { toBase64 } from '../../shared/base64.js';
import { crc32 } from '../../shared/png.js';
import type { RenderedCanvas } from '../documentCommands.js';

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length), view = new DataView(out.buffer);
  view.setUint32(0, data.length); for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8); view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}
/** A PNG of one color: a palette of one, with a bit for every pixel. */
function plainPng(width: number, height: number, color: string): string {
  const header = new Uint8Array(13), view = new DataView(header.buffer); view.setUint32(0, width); view.setUint32(4, height); header[8] = 1; header[9] = 3;
  const parts = [Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10), chunk('IHDR', header), chunk('PLTE', Uint8Array.from(rgb(color))), chunk('IDAT', zlibSync(new Uint8Array(height * (1 + Math.ceil(width / 8))))), chunk('IEND', new Uint8Array())];
  const png = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0)); let at = 0;
  for (const part of parts) { png.set(part, at); at += part.length; }
  return `data:image/png;base64,${toBase64(png)}`;
}
/**
 * An empty drawing with a background color as a canvas; null for any other. It is only looked at: what draws on a canvas
 * afterwards (documentCommands.ts) asks for a see-through one, and gets that from CanvasKit.
 */
export function emptyCanvas({ width, height, background, operations }: PaintDocument): RenderedCanvas | null {
  if (operations.length || background === 'transparent') return null;
  return {
    toDataURL: () => plainPng(width, height, background),
    getContext: () => ({
      getImageData(x, y, w, h) {
        const data = new Uint8ClampedArray(w * h * 4), color = [...rgb(background), 255];
        for (let i = 0; i < w * h; i++) { const px = x + i % w, py = y + Math.floor(i / w); if (px >= 0 && py >= 0 && px < width && py < height) data.set(color, i * 4); }
        return { data, width: w, height: h, colorSpace: 'srgb' } as unknown as ImageData;
      },
      putImageData() { throw new Error('An empty drawing with a background is not to draw on.'); },
    }),
  };
}
