// The pictures CanvasKit is asked to read, checked first: it reads a whole picture into its memory, however large, and shows
// one that is cut off as if nothing is wrong.
import { Unzlib } from 'fflate';
import { pngParts, rawSize, type PngParts } from '../../shared/png.js';

const damaged = () => new Error('This image is damaged or cut off');

/** The size of a PNG that is there as a whole: as checkPng of the services, which inflates with zlib. */
export function wholePng(bytes: Uint8Array): { width: number; height: number } | null {
  const parts = pngParts(bytes);
  return 'problem' in parts || !inflates(parts) ? null : { width: parts.width, height: parts.height };
}
/** Whether the image data is as long as the header says. It is counted, not kept. */
function inflates(parts: PngParts): boolean {
  const expected = rawSize(parts), enough = {}; let size = 0;
  const inflate = new Unzlib(part => { size += part.length; if (size >= expected) throw enough; });
  try {
    for (const idat of parts.idat) for (let from = 0; from < idat.length; from += 65536) inflate.push(idat.subarray(from, from + 65536));
  } catch (error) { return error === enough; }
  return size >= expected;
}

export type ImageKind = 'PNG' | 'JPEG' | 'WebP' | 'GIF' | 'BMP';
/**
 * What an image file is and how large, from its first bytes; a photo that a camera turned still lies on its side here. Null
 * for a kind that CanvasKit does not read. An Error when the file is damaged or cut off.
 */
export function imageHeader(bytes: Uint8Array): { kind: ImageKind; width: number; height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), text = (at: number, length: number) => String.fromCharCode(...bytes.subarray(at, at + length));
  try {
    if (text(0, 8) === '\x89PNG\r\n\x1a\n') {
      const parts = pngParts(bytes); if ('problem' in parts) throw damaged();
      return { kind: 'PNG', width: parts.width, height: parts.height };
    }
    if (view.getUint16(0) === 0xffd8) return { kind: 'JPEG', ...jpegSize(bytes, view) };
    if (text(0, 4) === 'RIFF' && text(8, 4) === 'WEBP') {
      if (view.getUint32(4, true) + 8 > bytes.length) throw damaged();
      const first = text(12, 4), three = (at: number) => view.getUint16(at, true) + (bytes[at + 2] << 16) + 1;
      if (first === 'VP8X') return { kind: 'WebP', width: three(24), height: three(27) };
      if (first === 'VP8L') { const size = view.getUint32(21, true); return { kind: 'WebP', width: (size & 0x3fff) + 1, height: (size >> 14 & 0x3fff) + 1 }; }
      return { kind: 'WebP', width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
    }
    if (/^GIF8[79]a$/.test(text(0, 6))) { wholeGif(bytes); return { kind: 'GIF', width: view.getUint16(6, true), height: view.getUint16(8, true) }; }
    if (text(0, 2) === 'BM' && view.getUint32(14, true) >= 40) {
      const width = view.getInt32(18, true), height = Math.abs(view.getInt32(22, true)), packed = view.getUint32(30, true);
      const rows = Math.ceil(width * view.getUint16(28, true) / 32) * 4 * height;
      // 1, 2: packed by length, so the size cannot be known. 4, 5: a JPEG or PNG in it, for printers.
      if (packed === 4 || packed === 5) return null;
      if (packed !== 1 && packed !== 2 && view.getUint32(10, true) + rows > bytes.length) throw damaged();
      return { kind: 'BMP', width, height };
    }
    // A PNG of which the first bytes changed, such as when it went through something that writes text: it says so in them.
    if (text(1, 3) === 'PNG' || text(12, 4) === 'IHDR') throw damaged();
  } catch (error) { throw error instanceof RangeError ? damaged() : error; } // the header itself is cut off
  return null;
}
function jpegSize(bytes: Uint8Array, view: DataView) {
  let size: { width: number; height: number } | undefined;
  for (let at = 2; ;) {
    if (bytes[at] !== 0xff) { if (at >= bytes.length) throw damaged(); at++; continue; }
    const marker = bytes[at + 1];
    if (marker === 0xff) { at++; continue; }
    if (marker === 0 || marker === 1 || marker >= 0xd0 && marker <= 0xd8) { at += 2; continue; }
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) size = { height: view.getUint16(at + 5), width: view.getUint16(at + 7) };
    if (marker === 0xd9) { if (!size) throw damaged(); return size; }
    at += 2 + view.getUint16(at + 2);
  }
}
/** Whether the first picture is there up to its end; more of them, an animation, is not looked at. */
function wholeGif(bytes: Uint8Array) {
  const table = (flags: number) => flags & 0x80 ? 3 << (flags & 7) + 1 : 0;
  for (let at = 13 + table(bytes[10]); at < bytes.length;) {
    const what = bytes[at];
    if (what === 0x2c) at += 11 + table(bytes[at + 9]); else if (what === 0x21) at += 2; else break;
    while (bytes[at]) at += bytes[at] + 1;
    if (at >= bytes.length) break;
    at++;
    if (what === 0x2c) return;
  }
  throw damaged();
}
