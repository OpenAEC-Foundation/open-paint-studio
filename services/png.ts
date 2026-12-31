import { crc32 } from 'node:zlib';

/**
 * Whether these bytes are a complete PNG, checked before `loadImage` of @napi-rs/canvas sees them: that ends the
 * whole process (a segmentation fault, not an Error) on a PNG that is cut off, or that has a header and no image data.
 * So every chunk is walked up to IEND: its length fits, its CRC is right, IHDR comes first with sane values, there is
 * at least one IDAT (in one run), and nothing follows IEND. Returns the size, or the reason it is refused.
 */
export function checkPng(bytes: Uint8Array): { width: number; height: number } | { problem: string } {
  const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (data.length < 8 || data.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') return { problem: 'geen PNG-handtekening' };
  let at = 8, index = 0, width = 0, height = 0, colorType = -1, palette = false, idat = 0, idatDone = false;
  while (at < data.length) {
    if (at + 12 > data.length) return { problem: 'afgebroken na byte ' + at };
    const length = data.readUInt32BE(at), type = data.toString('latin1', at + 4, at + 8);
    if (length > 0x7fffffff || at + 12 + length > data.length) return { problem: `chunk ${index} (${type}) is afgebroken` };
    if (!/^[A-Za-z]{4}$/.test(type)) return { problem: `chunk ${index} heeft geen geldig type` };
    if (crc32(data.subarray(at + 4, at + 8 + length)) !== data.readUInt32BE(at + 8 + length)) return { problem: `chunk ${index} (${type}) heeft een verkeerde CRC` };
    const body = data.subarray(at + 8, at + 8 + length);
    if (index === 0 && type !== 'IHDR') return { problem: 'IHDR staat niet vooraan' };
    if (type === 'IHDR') {
      if (index !== 0 || length !== 13) return { problem: 'ongeldige IHDR' };
      width = body.readUInt32BE(0); height = body.readUInt32BE(4); colorType = body[9];
      const depth = body[8], depths: Record<number, number[]> = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };
      if (width < 1 || height < 1 || width > 0x7fffffff || height > 0x7fffffff) return { problem: 'ongeldige afmetingen' };
      if (!depths[colorType]?.includes(depth) || body[10] !== 0 || body[11] !== 0 || body[12] > 1) return { problem: 'ongeldige IHDR' };
    } else if (type === 'PLTE') palette = true;
    else if (type === 'IDAT') {
      if (idatDone) return { problem: 'IDAT-chunks staan niet aaneen' };
      if (colorType === 3 && !palette) return { problem: 'palet ontbreekt' };
      idat++;
    } else if (idat) idatDone = true;
    at += 12 + length; index++;
    if (type === 'IEND') {
      if (length !== 0) return { problem: 'ongeldige IEND' };
      if (!idat) return { problem: 'geen beeldgegevens (IDAT)' };
      if (at !== data.length) return { problem: 'gegevens na IEND' };
      return { width, height };
    }
  }
  return { problem: 'IEND ontbreekt' };
}
