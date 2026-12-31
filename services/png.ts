import { crc32, createInflate } from 'node:zlib';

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
  const structure = checkChunks(bytes);
  if ('problem' in structure) return structure;
  const { width, height, depth, colorType, interlaced, idat } = structure;
  if (width * height > maxPixels) return { width, height, tooLarge: true };
  const expected = rawSize(width, height, depth, colorType, interlaced);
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

const channels: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
/** The bytes of the filtered rows: one filter byte per row, for the whole image or for each of the 7 Adam7 passes. */
function rawSize(width: number, height: number, depth: number, colorType: number, interlaced: boolean) {
  const bits = channels[colorType] * depth, rows = (w: number, h: number) => w && h ? h * (1 + Math.ceil(w * bits / 8)) : 0;
  if (!interlaced) return rows(width, height);
  const passes = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];
  return passes.reduce((sum, [x, y, dx, dy]) => sum + rows(Math.max(0, Math.ceil((width - x) / dx)), Math.max(0, Math.ceil((height - y) / dy))), 0);
}

function checkChunks(bytes: Uint8Array): { width: number; height: number; depth: number; colorType: number; interlaced: boolean; idat: Buffer[] } | { problem: string } {
  const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (data.length < 8 || data.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') return { problem: 'geen PNG-handtekening' };
  let at = 8, index = 0, width = 0, height = 0, depth = 0, colorType = -1, interlaced = false, palette = false, idatDone = false;
  const idat: Buffer[] = [];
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
      width = body.readUInt32BE(0); height = body.readUInt32BE(4); depth = body[8]; colorType = body[9]; interlaced = body[12] === 1;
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
      if (at !== data.length) return { problem: 'gegevens na IEND' };
      return { width, height, depth, colorType, interlaced, idat };
    }
  }
  return { problem: 'IEND ontbreekt' };
}
