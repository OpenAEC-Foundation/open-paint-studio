// Draws a drawing without a window: src/render.ts and services/renderer.ts, on CanvasKit. Only the program without a
// window has it (src/module/module.ts); the app must not import it.
import type { CanvasKit, Image } from 'canvaskit-wasm';
import { drawOperation, embeddedImage, type PaintDocument } from '../../shared/document.js';
import type { RenderedCanvas } from '../documentCommands.js';
import { Canvas2D, Typesetter, type Fonts } from './canvas.js';
import { bytesOfDataUrl, toBase64 } from '../../shared/base64.js';
import { imageHeader, wholePng } from './images.js';

export type PixelFormat = 'png' | 'jpeg' | 'webp';
const MAX_PIXELS = 8_388_608, MAX_SIDE = 4096;
/** What libpng of CanvasKit reads at most on a side. */
const MOST_ON_A_SIDE = 1_000_000;

export function makeRenderer(kit: CanvasKit, fonts: Fonts) {
  const type = new Typesetter(kit, fonts);

  // A command draws the same photo several times; reading it is most of the work. One is kept, until there is another.
  let last: { url: string; image: Image } | undefined;
  /**
   * The picture of an object. CanvasKit reads a PNG to colors that are not premultiplied, and mixing those with a see-through
   * neighbour, where a picture is turned or scaled, gives a dark edge. A browser premultiplies first, so this does as well.
   */
  function picture(url: string): Image {
    if (last?.url === url) return last.image;
    last?.image.delete(); last = undefined;
    let bytes: Uint8Array; try { bytes = bytesOfDataUrl(url); } catch { throw new Error('Invalid PNG'); }
    const size = wholePng(bytes);
    if (!size) throw new Error('Invalid PNG');
    const { width, height } = size;
    if (width > MAX_SIDE || height > MAX_SIDE || width * height > MAX_PIXELS) throw new Error('Embedded image exceeds canvas limits');
    const read = kit.MakeImageFromEncoded(bytes);
    if (!read) throw new Error('Invalid PNG');
    const canvas = new Canvas2D(kit, type, width, height);
    try { canvas.drawImage(read, 0, 0, width, height); last = { url, image: canvas.snapshot() }; } finally { read.delete(); canvas.delete(); }
    return last.image;
  }
  /** The drawing on a canvas of Skia, which `use` gets and which is gone afterwards, also after an error. */
  function draw<T>(doc: PaintDocument, use: (canvas: Canvas2D) => T): T {
    const { width, height } = doc, ink = new Canvas2D(kit, type, width, height);
    try {
      for (const op of doc.operations) {
        const embedded = embeddedImage(op, doc);
        if (embedded) {
          ink.save(); if (op.transform) ink.transform(...op.transform);
          ink.drawImage(picture(embedded.data), embedded.x, embedded.y, embedded.width, embedded.height); ink.restore();
        } else drawOperation(ink as unknown as CanvasRenderingContext2D, op);
      }
      if (doc.background === 'transparent') return use(ink);
      const out = new Canvas2D(kit, type, width, height), image = ink.snapshot();
      try { out.fillStyle = doc.background; out.fillRect(0, 0, width, height); out.drawImage(image, 0, 0, width, height); return use(out); } finally { image.delete(); out.delete(); }
    } finally { ink.delete(); }
  }
  function encodeImage(image: Image, format: PixelFormat, quality: number): Uint8Array {
    const bytes = image.encodeToBytes({ png: kit.ImageFormat.PNG, jpeg: kit.ImageFormat.JPEG, webp: kit.ImageFormat.WEBP }[format], quality);
    image.delete();
    if (!bytes) throw new Error(`The picture cannot be written as ${format}.`);
    return bytes;
  }
  const encodeCanvas = (canvas: Canvas2D, format: PixelFormat, quality = 94) => encodeImage(canvas.snapshot(), format, quality);

  /** The drawing as pixels of JavaScript itself: whoever has it need not give anything back. */
  async function render(doc: PaintDocument): Promise<RenderedCanvas> {
    const { width, height } = doc, pixels = draw(doc, canvas => canvas.getImageData(0, 0, width, height).data);
    const context = {
      getImageData(x: number, y: number, w: number, h: number): ImageData {
        const data = new Uint8ClampedArray(w * h * 4), left = Math.max(0, x), right = Math.min(width, x + w);
        if (right > left) for (let row = Math.max(0, -y); row < h && y + row < height; row++) data.set(pixels.subarray(((y + row) * width + left) * 4, ((y + row) * width + right) * 4), (row * w + left - x) * 4);
        return { data, width: w, height: h, colorSpace: 'srgb' } as unknown as ImageData;
      },
      putImageData({ data, width: w, height: h }: ImageData, x: number, y: number) {
        const left = Math.max(0, x), right = Math.min(width, x + w);
        if (right > left) for (let row = Math.max(0, -y); row < h && y + row < height; row++) pixels.set(data.subarray((row * w + left - x) * 4, (row * w + right - x) * 4), ((y + row) * width + left) * 4);
      },
    };
    return {
      getContext: () => context,
      toDataURL() {
        const image = kit.MakeImage({ width, height, colorType: kit.ColorType.RGBA_8888, alphaType: kit.AlphaType.Unpremul, colorSpace: kit.ColorSpace.SRGB }, pixels as unknown as Uint8Array, width * 4);
        if (!image) throw new Error('There is no memory for the picture.');
        return `data:image/png;base64,${toBase64(encodeImage(image, 'png', 100))}`;
      },
    };
  }
  /** As `capture` in App.tsx. */
  async function capture(doc: PaintDocument, width: number, height: number, mime: 'image/png' | 'image/jpeg' = 'image/png'): Promise<string> {
    const bytes = draw(doc, canvas => {
      const small = new Canvas2D(kit, type, width, height), image = canvas.snapshot();
      try {
        if (mime === 'image/jpeg') { small.fillStyle = '#ffffff'; small.fillRect(0, 0, width, height); }
        small.drawImage(image, 0, 0, width, height, true);
        return encodeCanvas(small, mime === 'image/jpeg' ? 'jpeg' : 'png', 80);
      } finally { image.delete(); small.delete(); }
    });
    return `data:${mime};base64,${toBase64(bytes)}`;
  }
  /** The file of an export, as `encode` in App.tsx: a JPEG has no transparency, and the quality is .94. */
  const encode = async (doc: PaintDocument, format: PixelFormat): Promise<Uint8Array> =>
    draw(format === 'jpeg' && doc.background === 'transparent' ? { ...doc, background: '#ffffff' } : doc, canvas => encodeCanvas(canvas, format));
  /**
   * An image file as the picture of an object, with the limits of decodeFile in images.ts: up to 64 MB and 64 megapixels,
   * scaled to at most 4096 px on a side and 8.39 megapixels, and turned as the camera says. Of an animation it is the first picture.
   */
  async function decode(bytes: Uint8Array): Promise<{ data: string; width: number; height: number }> {
    if (bytes.length > 64_000_000) throw new Error('File exceeds 64 MB');
    const header = imageHeader(bytes);
    if (!header) throw new Error('Opening this kind of image needs the app: without it Paint reads PNG, JPEG, WebP, GIF and BMP.');
    if (header.width * header.height > 64_000_000) throw new Error('Image exceeds 64 megapixels');
    // libpng reads no more than this; the other kinds are not even that large.
    if (header.width > MOST_ON_A_SIDE || header.height > MOST_ON_A_SIDE) throw new Error('Image exceeds 1,000,000 pixels on a side');
    if (header.kind === 'PNG' && !wholePng(bytes)) throw new Error('This image is damaged or cut off');
    // Room for the file and its pixels, first: Skia gives no image when it has none, as when the file is damaged, and
    // CanvasKit would copy the file to nowhere.
    const heap = kit as unknown as { _malloc(size: number): number; _free(at: number): void }, room = heap._malloc(bytes.length + header.width * header.height * 4);
    if (!room) throw new Error('The image could not be read: there is not enough memory for it.');
    heap._free(room);
    const image = kit.MakeImageFromEncoded(bytes);
    if (!image) throw new Error('This image is damaged or cut off');
    try {
      const [w, h] = [image.width(), image.height()], scale = Math.min(1, MAX_SIDE / w, MAX_SIDE / h, Math.sqrt(MAX_PIXELS / (w * h)));
      const width = Math.max(1, Math.floor(w * scale)), height = Math.max(1, Math.floor(h * scale)), canvas = new Canvas2D(kit, type, width, height);
      try { canvas.drawImage(image, 0, 0, width, height, scale < .5); return { data: `data:image/png;base64,${toBase64(encodeCanvas(canvas, 'png'))}`, width, height }; } finally { canvas.delete(); }
    } finally { image.delete(); }
  }
  /** How much memory Skia has taken, which only grows. */
  const memory = () => (kit as unknown as { HEAPU8: Uint8Array }).HEAPU8.length;
  return { render, capture, encode, decode, memory, textWidth: type.width.bind(type) };
}
export type Renderer = ReturnType<typeof makeRenderer>;
