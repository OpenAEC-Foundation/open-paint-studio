import { encode, decode } from 'cborg';
import { z } from 'zod';
import { fromBase64 } from './base64.js';
import { packageVersion } from './version.js';
import { documentSchema, embeddedImage, newDocument, operationTypes, type PaintDocument } from './document.js';
import { idFrom } from '../src/openaec-kit/ids.js';
import { drawingAttribute, drawingDefinition, objectAttribute, objectDefinition, rasterAttribute, rasterDefinition, schemaUri, schemaVersion, schemaVersionOf } from './schema.js';

export { rasterAttribute };
/** A photo is in the file twice: as an object of the drawing and in the image of the whole. */
export const maxBytes = 128_000_000;
const tooLarge = () => new Error('IFCX exceeds 128 MB');
const rasterSchema = z.object({
  version: z.literal(1), name: z.string().min(1).max(120),
  width: z.number().int().min(1).max(4096), height: z.number().int().min(1).max(4096),
  mimeType: z.literal('image/png'), uri: z.string().startsWith('data:image/png;base64,').max(48_000_000),
}).refine(image => image.width * image.height <= 8_388_608, 'Image exceeds 8 megapixels');
const nodeSchema = z.object({ path: z.string(), children: z.record(z.string(), z.unknown()).nullish(), attributes: z.record(z.string(), z.unknown()).nullish() });
const containerSchema = z.object({
  header: z.object({ id: z.unknown().optional(), ifcxVersion: z.literal('ifcx_alpha'), openaecSchema: z.unknown().optional() }),
  imports: z.unknown().optional(),
  data: z.array(z.unknown()),
});

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
function crc32(bytes: Uint8Array, from: number, to: number) { let crc = 0xffffffff; for (let i = from; i < to; i++) crc = crcTable[(crc ^ bytes[i]) & 255] ^ (crc >>> 8); return (crc ^ 0xffffffff) >>> 0; }
function pngBytes(uri: string) {
  const bytes = fromBase64(uri.slice('data:image/png;base64,'.length));
  const signature = [137,80,78,71,13,10,26,10];
  if (bytes.length < 33 || signature.some((value,index) => bytes[index] !== value) ||
      String.fromCharCode(...bytes.slice(12,16)) !== 'IHDR') throw new Error('Invalid embedded PNG');
  // Cut off or changed halfway: a decoder would show the part before it as if nothing is wrong.
  const view = new DataView(bytes.buffer);
  let offset = 8, type = '';
  while (offset + 12 <= bytes.length && type !== 'IEND') {
    const end = offset + 8 + view.getUint32(offset); type = String.fromCharCode(...bytes.slice(offset + 4, offset + 8));
    if (end + 4 > bytes.length || crc32(bytes, offset + 4, end) !== view.getUint32(end)) { type = ''; break; }
    offset = end + 4;
  }
  if (type !== 'IEND') throw new Error('An image in this drawing is damaged');
  return bytes;
}
function pngSize(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer), width = view.getUint32(16), height = view.getUint32(20);
  if (width < 1 || height < 1 || width > 4096 || height > 4096 || width * height > 8_388_608) throw new Error('Embedded image exceeds canvas limits');
  return { width, height };
}
function rasterBytes(uri: string, width: number, height: number) {
  const bytes = pngBytes(uri), size = pngSize(bytes);
  if (size.width !== width || size.height !== height) throw new Error('Embedded PNG dimensions do not match IFCX metadata');
  return bytes;
}

/** The same drawing always gives the same text: no date of now, and no name that is made up here. */
export function rasterIfcx(name: string, width: number, height: number, uri: string, id = idFrom(name)) {
  const image = rasterSchema.parse({version:1,name,width,height,mimeType:'image/png',uri});
  rasterBytes(uri,width,height);
  return envelope(id, { [rasterAttribute]: rasterDefinition }, [{ path:places.image, attributes: { [rasterAttribute]:image } }]);
}
const envelope = <S extends object, D extends object>(id: string, schemas: S, data: D[]) => ({
  header: { id, ifcxVersion:'ifcx_alpha', dataVersion:'1.0.0', author:`OpenAEC Paint Studio ${packageVersion}`, timestamp:'', openaecSchema:schemaVersion },
  imports: [{ uri:schemaUri }],
  // Written out as well: the file stays complete offline, and release 2026.52.0 does not have these attributes yet.
  schemas, data,
});

/** Where the parts of a drawing are in its file, and the `order` of its objects by path. */
export type Places = { image: string; drawing: string; orders: ReadonlyMap<string, number> };
export const places: Places = { image: '/paint/image', drawing: '/paint/drawing', orders: new Map() };

/**
 * The `order` of every object. What did not move keeps its number, and what is new or moved gets one between its
 * neighbours: then only that object changes in the file, and two people can draw at the same time. The order of
 * `children` cannot say it: the library that merges files does not keep that.
 */
export function ordersOf(ids: string[], before: ReadonlyMap<string, number>): number[] {
  // The longest row of objects that are still in the same order.
  const tails: number[] = [], previous: number[] = [], known = ids.map(id => before.get(id));
  known.forEach((order, i) => {
    if (order === undefined) return;
    let low = 0, high = tails.length;
    while (low < high) { const middle = (low + high) >> 1; if (known[tails[middle]]! < order) low = middle + 1; else high = middle; }
    previous[i] = low ? tails[low - 1] : -1; tails[low] = i;
  });
  const orders: (number | undefined)[] = ids.map(() => undefined);
  for (let i = tails.length ? tails[tails.length - 1] : -1; i >= 0; i = previous[i]) orders[i] = known[i];
  for (let i = 0; i < orders.length; i++) {
    if (orders[i] !== undefined) continue;
    let end = i; while (end < orders.length && orders[end] === undefined) end++;
    const low = i ? orders[i - 1]! : undefined, high = orders[end], count = end - i;
    for (let n = 0; n < count; n++) orders[i + n] = low === undefined ? (high ?? count) - count + n : high === undefined ? low + 1 + n : low + (high - low) * (n + 1) / (count + 1);
    i = end - 1;
  }
  const row = orders as number[];
  // No room left between two of them.
  return row.every((order, i) => !i || order > row[i - 1]) ? row : ids.map((_, i) => i);
}

/** The image of the whole drawing for every reader, and next to it the drawing itself, one node per object. */
export function drawingIfcx(doc: PaintDocument, uri: string, at: Places = places) {
  // Not a file that cannot be opened again.
  for (const op of doc.operations) { const image = embeddedImage(op, doc); if (image) pngSize(pngBytes(image.data)); }
  const { name, width, height, background, retainVectors } = doc, ids = doc.operations.map((op, i) => op.id ?? idFrom(String(i), doc.id ?? name)), orders = ordersOf(ids, at.orders);
  const objects = doc.operations.map(({ id: _, ...op }, i) => ({ path: ids[i], attributes: { [objectAttribute]: { ...Object.fromEntries(Object.entries(op).filter(([, value]) => value !== undefined)), order: orders[i] } } }));
  return envelope(doc.id ?? idFrom(name), { [rasterAttribute]: rasterDefinition, [drawingAttribute]: drawingDefinition, [objectAttribute]: objectDefinition }, [
    { path: at.image, attributes: { [rasterAttribute]: { version: 1, name, width, height, mimeType: 'image/png', uri } } },
    { path: at.drawing, children: Object.fromEntries(ids.map(id => [id, id])), attributes: { [drawingAttribute]: { version: 1, name, width, height, background, retainVectors } } },
    ...objects,
  ]);
}
export const placesOf = (doc: PaintDocument, at: Places): Places => { const ids = doc.operations.map(op => op.id!), orders = ordersOf(ids, at.orders); return { ...at, orders: new Map(ids.map((id, i) => [id, orders[i]])) }; };

type Node = { children: Record<string, unknown>; attributes: Record<string, unknown> };
const damaged = (what = '') => new Error(`The drawing in this IFCX file is damaged${what}`);
/** The nodes by path. The same path may come back: the last value of a key counts. What this app does not know is skipped. */
function nodesOf(data: unknown[]): Map<string, Node> {
  const nodes = new Map<string, Node>();
  for (const item of data) {
    const node = nodeSchema.safeParse(item);
    if (!node.success) continue;
    const { path, children, attributes } = node.data, into = nodes.get(path) ?? { children: {}, attributes: {} };
    nodes.set(path, { children: { ...into.children, ...children }, attributes: { ...into.attributes, ...attributes } });
  }
  return nodes;
}
/** The editable drawing in a file, or undefined when there is none. Never a part of it: that would be lost on the next save. */
function readDrawing(nodes: Map<string, Node>, id?: string): { doc: PaintDocument; path: string; orders: Map<string, number> } | undefined {
  const having = (key: string) => [...nodes].filter(([, node]) => node.attributes[key] !== undefined && node.attributes[key] !== null).map(([path, node]) => {
    const value = node.attributes[key];
    if (typeof value !== 'object' || Array.isArray(value)) throw damaged();
    return [path, value as Record<string, unknown>] as const;
  });
  const drawings = having(drawingAttribute), objects = new Map(having(objectAttribute));
  if (!drawings.length) { if (objects.size) throw damaged(); return undefined; }
  if (drawings.length > 1) throw new Error('This IFCX file holds more than one Paint Studio drawing');
  const [[path, { version, ...canvas }]] = drawings;
  if (version !== 1) throw new Error('The drawing in this IFCX file was made with a newer version of Paint Studio');
  const found: { id: string; order: number; value: Record<string, unknown> }[] = [];
  for (const [name, target] of Object.entries(nodes.get(path)!.children)) {
    if (typeof target !== 'string') continue;
    const value = objects.get(target);
    // Paint gives a child the name of its path. Another one may be of other software, and then stays what it is.
    if (!value) { if (name === target && !nodes.has(target)) throw new Error('Objects are missing from the drawing in this IFCX file'); continue; }
    if (typeof value.order !== 'number' || !Number.isFinite(value.order)) throw damaged(' (order)');
    if (!operationTypes.has(value.type as string)) throw new Error(`The drawing in this IFCX file has an object that this version of Paint Studio does not know (${String(value.type).slice(0, 40)})`);
    if (!found.some(item => item.id === target)) found.push({ id: target, order: value.order, value });
  }
  // Two people may both have put something on top: then the path decides, the same everywhere.
  found.sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1));
  const parsed = documentSchema.safeParse({ ...canvas, format: 'openaec-paint', version: 1, id, operations: found.map(({ id, value }) => ({ ...value, id })) });
  if (!parsed.success) throw damaged(` (${parsed.error.issues[0].path.join('.')})`);
  for (const op of parsed.data.operations) {
    const image = embeddedImage(op, parsed.data);
    if (image) pngSize(pngBytes(image.data));
  }
  return { doc: parsed.data, path, orders: new Map(found.map(item => [item.id, item.order])) };
}

async function boundedBytes(stream: ReadableStream<Uint8Array>) {
  const reader = stream.getReader(), chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const {done,value} = await reader.read(); if (done) break;
      length += value.length;
      if (length > maxBytes) { await reader.cancel(); throw tooLarge(); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(length); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk,offset); offset += chunk.length; }
  return bytes;
}

/** IFCXB is IFCX in CBOR. A number that would get another value there is refused. */
function encodeBinary(text: string) {
  const digits = (value: string) => { const [, whole, part = '', power = '0'] = /^-?(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(value)!, all = `${whole}${part}`.replace(/^0+/, ''), short = all.replace(/0+$/, ''); return `${short}e${short ? Number(power) - part.length + all.length - short.length : 0}`; };
  return encode(JSON.parse(text.replace(/^\ufeff/, ''), ((_: string, value: unknown, context?: { source?: string }) => {
    const source = context?.source;
    if (typeof value !== 'number' || source === undefined || digits(String(value)) === digits(source)) return value;
    if (/^-?\d{1,18}$/.test(source)) return BigInt(source);
    throw new Error('This file holds a number that IFCXB cannot keep exactly. Save it as IFCX.');
  }) as (key: string, value: unknown) => unknown));
}
/** What is in CBOR as JSON text. What JSON cannot say is refused: saving would lose it. */
function jsonText(value: unknown): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'bigint') return String(value);
  if (typeof value === 'number' && Number.isFinite(value)) return Object.is(value, -0) ? '-0.0' : String(value);
  if (Array.isArray(value)) return `[${value.map(jsonText).join(',')}]`;
  if (typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) return `{${Object.entries(value).map(([key, item]) => `${JSON.stringify(key)}:${jsonText(item)}`).join(',')}}`;
  throw new Error('This IFCXB file holds data that Paint Studio cannot keep');
}

export async function encodeRasterIfcx(document: string | object, binary = false) {
  const text = typeof document === 'string' ? document : JSON.stringify(document);
  if (!binary) {
    const blob = new Blob([text], {type:'application/json'});
    if (blob.size > maxBytes) throw tooLarge(); // It could not be opened again.
    return blob;
  }
  return new Blob([await ifcxbBytes(text) as BlobPart],{type:'application/octet-stream'});
}
/** The bytes of an .ifcxb of this text. Where there is no CompressionStream (the program without a window), fflate packs it. */
export async function ifcxbBytes(text: string): Promise<Uint8Array> {
  const body = encodeBinary(text), bytes = new Uint8Array(body.length+3);
  bytes.set([0xd9,0xd9,0xf7]); bytes.set(body,3); // RFC 8949 self-described CBOR.
  if (bytes.length > maxBytes) throw tooLarge();
  if (typeof CompressionStream === 'function' && typeof Blob === 'function') return boundedBytes(new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip')));
  // Loaded only here, so the web page does not carry it. No time in the header: the same drawing gives the same bytes.
  const { gzipSync } = await import('fflate'), packed = gzipSync(bytes, { mtime: 0 });
  if (packed.length > maxBytes) throw tooLarge();
  return packed;
}
/** Unpacks gzip, at most maxBytes: a small file that unpacks to gigabytes is refused before it is there. */
async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'function' && typeof Blob === 'function') return boundedBytes(new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip')));
  const { Gunzip } = await import('fflate'), chunks: Uint8Array[] = [], step = 16_384;
  // fflate does not check what each part (member) of the file ends with: the CRC-32 and the length of what it unpacks to.
  // A browser does, so a file that is cut off, also in those last 8 bytes, does not open here either.
  let length = 0, crc = 0xffffffff, size = 0;
  const damaged = () => new Error('This .ifcxb is damaged or cut off.');
  const ends = (end: number) => {
    const view = new DataView(bytes.buffer, bytes.byteOffset + end - 8, 8);
    if (end < 8 || view.getUint32(0, true) !== (crc ^ 0xffffffff) >>> 0 || view.getUint32(4, true) !== size >>> 0) throw damaged();
    crc = 0xffffffff; size = 0;
  };
  const unpack = new Gunzip(chunk => {
    length += chunk.length; if (length > maxBytes) throw tooLarge();
    for (let i = 0; i < chunk.length; i++) crc = crcTable[(crc ^ chunk[i]) & 255] ^ (crc >>> 8);
    size += chunk.length; chunks.push(chunk);
  });
  // Where the next part starts, the one before it has ended: all it unpacks to has been given.
  unpack.onmember = ends;
  try {
    // A bit at a time: one step of 16 kB unpacks to at most about 16 MB.
    for (let at = 0; at < bytes.length; at += step) unpack.push(bytes.subarray(at, at + step), at + step >= bytes.length);
  } catch (error) { throw error instanceof Error && error.message === tooLarge().message ? error : damaged(); }
  ends(bytes.length);
  const all = new Uint8Array(length); let offset = 0;
  for (const chunk of chunks) { all.set(chunk, offset); offset += chunk.length; }
  return all;
}

/** The text of a file, exactly as it is: a number that goes through JavaScript can lose digits. */
export async function textOfIfcx(input: Uint8Array): Promise<string> {
  if (input.length > maxBytes) throw tooLarge();
  let bytes = input;
  if (bytes[0]===0x1f && bytes[1]===0x8b) bytes = await gunzip(bytes);
  return bytes[0]===0xd9 && bytes[1]===0xd9 && bytes[2]===0xf7
    ? jsonText(decode(bytes.subarray(3), {rejectDuplicateMapKeys:true}))
    : new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);
}
/** What Paint sees in a file. Without a drawing of Paint it is an empty canvas; what else is in the file is kept when saving. */
export function readIfcxText(text: string) {
  const container = containerSchema.parse(JSON.parse(text.replace(/^\ufeff/, ''))), nodes = nodesOf(container.data), { id: named } = container.header;
  const id = typeof named === 'string' && named && named.length <= 400 ? named : undefined;
  const images = [...nodes].filter(([, node]) => node.attributes[rasterAttribute] !== undefined && node.attributes[rasterAttribute] !== null);
  if (images.length > 1) throw new Error('This IFCX file holds more than one Paint Studio image');
  const image = images.length ? rasterSchema.parse(images[0][1].attributes[rasterAttribute]) : undefined, bytes = image && rasterBytes(image.uri, image.width, image.height);
  const found = readDrawing(nodes, id);
  const at: Places = { image: images[0]?.[0] ?? places.image, drawing: found?.path ?? places.drawing, orders: found?.orders ?? places.orders };
  const { name, width, height } = found?.doc ?? image ?? newDocument();
  return { name, width, height, uri: image?.uri, bytes, schemaVersion: schemaVersionOf(container), drawing: found?.doc, id, places: at };
}
export const readRasterIfcx = async (input: Uint8Array) => readIfcxText(await textOfIfcx(input));
