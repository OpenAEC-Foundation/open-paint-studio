// What a complete PNG looks like, without anything of Node: the services check it with zlib (services/png.ts), the
// program without a window with fflate (src/headless/images.ts).
export type PngParts = { width: number; height: number; depth: number; colorType: number; interlaced: boolean; idat: Uint8Array[] };

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
export function crc32(bytes: Uint8Array): number { let crc = 0xffffffff; for (let i = 0; i < bytes.length; i++) crc = crcTable[(crc ^ bytes[i]) & 255] ^ (crc >>> 8); return (crc ^ 0xffffffff) >>> 0; }

const channels: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
/** The bytes of the filtered rows: one filter byte per row, for the whole image or for each of the 7 Adam7 passes. */
export function rawSize({ width, height, depth, colorType, interlaced }: PngParts): number {
  const bits = channels[colorType] * depth, rows = (w: number, h: number) => w && h ? h * (1 + Math.ceil(w * bits / 8)) : 0;
  if (!interlaced) return rows(width, height);
  const passes = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];
  return passes.reduce((sum, [x, y, dx, dy]) => sum + rows(Math.max(0, Math.ceil((width - x) / dx)), Math.max(0, Math.ceil((height - y) / dy))), 0);
}

/**
 * Walks every chunk up to IEND: its length fits, its CRC is right, IHDR comes first with sane values, there is at least one
 * IDAT (in one run), and nothing follows IEND. Gives what the header says and the image data, which is not inflated yet.
 */
export function pngParts(bytes: Uint8Array, crc: (part: Uint8Array) => number = crc32): PngParts | { problem: string } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 8 || view.getUint32(0) !== 0x89504e47 || view.getUint32(4) !== 0x0d0a1a0a) return { problem: 'geen PNG-handtekening' };
  let at = 8, index = 0, width = 0, height = 0, depth = 0, colorType = -1, interlaced = false, palette = false, idatDone = false;
  const idat: Uint8Array[] = [];
  while (at < bytes.length) {
    if (at + 12 > bytes.length) return { problem: 'afgebroken na byte ' + at };
    const length = view.getUint32(at), type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    if (length > 0x7fffffff || at + 12 + length > bytes.length) return { problem: `chunk ${index} (${type}) is afgebroken` };
    if (!/^[A-Za-z]{4}$/.test(type)) return { problem: `chunk ${index} heeft geen geldig type` };
    if (crc(bytes.subarray(at + 4, at + 8 + length)) !== view.getUint32(at + 8 + length)) return { problem: `chunk ${index} (${type}) heeft een verkeerde CRC` };
    const body = bytes.subarray(at + 8, at + 8 + length);
    if (index === 0 && type !== 'IHDR') return { problem: 'IHDR staat niet vooraan' };
    if (type === 'IHDR') {
      if (index !== 0 || length !== 13) return { problem: 'ongeldige IHDR' };
      width = view.getUint32(at + 8); height = view.getUint32(at + 12); depth = body[8]; colorType = body[9]; interlaced = body[12] === 1;
      const depths: Record<number, number[]> = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };
      if (width < 1 || height < 1 || width > 0x7fffffff || height > 0x7fffffff) return { problem: 'ongeldige afmetingen' };
      if (!depths[colorType]?.includes(depth) || body[10] !== 0 || body[11] !== 0 || body[12] > 1) return { problem: 'ongeldige IHDR' };
    } else if (type === 'PLTE') palette = true;
    else if (type === 'IDAT') {
      if (idatDone) return { problem: 'IDAT-chunks staan niet aaneen' };
      if (colorType === 3 && !palette) return { problem: 'palet ontbreekt' };
      idat.push(body);
    } else if (idat.length) idatDone = true;
    at += 12 + length; index++;
    if (type === 'IEND') {
      if (length !== 0) return { problem: 'ongeldige IEND' };
      if (!idat.length) return { problem: 'geen beeldgegevens (IDAT)' };
      if (at !== bytes.length) return { problem: 'gegevens na IEND' };
      return { width, height, depth, colorType, interlaced, idat };
    }
  }
  return { problem: 'IEND ontbreekt' };
}
