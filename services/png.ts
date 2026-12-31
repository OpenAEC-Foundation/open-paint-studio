import { crc32, createInflate } from 'node:zlib';
import { pngParts, rawSize } from '../shared/png.js';

type Checked = { width: number; height: number; tooLarge?: true } | { problem: string };

/**
 * Whether these bytes are a complete PNG, checked before `loadImage` of @napi-rs/canvas sees them: that ends the
 * whole process (a segmentation fault, not an Error) on a PNG that is cut off, or that has a header and no image data.
 * So every chunk is walked up to IEND: its length fits, its CRC is right, IHDR comes first with sane values, there is
 * at least one IDAT (in one run), and nothing follows IEND. Then the image data is inflated (counted, not kept): it must
 * be a valid zlib stream with at least the bytes the header promises. Returns the size, or the reason it is refused.
 * Over `maxPixels` the data is not inflated: the answer is the size with `tooLarge`.
 */
export async function checkPng(bytes: Uint8Array, { maxPixels = Infinity } = {}): Promise<Checked> {
  const structure = pngParts(bytes, crc32);
  if ('problem' in structure) return structure;
  const { width, height, idat } = structure;
  if (width * height > maxPixels) return { width, height, tooLarge: true };
  const expected = rawSize(structure);
  let size = 0;
  try {
    size = await new Promise<number>((resolve, reject) => {
      const inflate = createInflate();
      let counted = 0;
      inflate.on('data', (part: Buffer) => {
        counted += part.length;
        // Enough for the decoder: what follows is not read, so it need not be inflated.
        if (counted >= expected) { inflate.removeAllListeners(); inflate.on('error', () => {}); inflate.destroy(); resolve(counted); }
      });
      inflate.on('end', () => resolve(counted));
      inflate.on('error', reject);
      for (const part of idat) inflate.write(part);
      inflate.end();
    });
  } catch {
    return { problem: 'de beeldgegevens zijn beschadigd' };
  }
  if (size < expected) return { problem: 'de beeldgegevens zijn onvolledig' };
  return { width, height };
}
