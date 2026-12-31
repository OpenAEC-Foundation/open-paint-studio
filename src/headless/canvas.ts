// The part of a 2D canvas that drawOperation (shared/document.ts) uses, straight on Skia. CanvasKit has a canvas of its own
// (MakeCanvas), but that has no getTransform, canvas, textBaseline, kerning or WebP, and keeps its colors unpremultiplied.
import type { Canvas, CanvasKit, Image, MallocObj, Paint, Paragraph, PathBuilder, Surface, TypefaceFontProvider } from 'canvaskit-wasm';
import type { Operation } from '../../shared/document.js';
import { compose, type Matrix } from '../../shared/geometry.js';

/** The file (.ttf) of `sans-serif`, `serif` or `monospace`, or of one of them with ` bold` after it. */
export type Fonts = (name: string) => Uint8Array;
type State = { matrix: Matrix; globalAlpha: number; globalCompositeOperation: string; strokeStyle: string; fillStyle: string; lineWidth: number; font: string };

/** How far below `top` the baseline lies, in ems, as Chrome has it: the typographic ascent of the font, on a box of one em. */
export function topOfFont(font: Uint8Array): number {
  const view = new DataView(font.buffer, font.byteOffset, font.byteLength);
  let typo = 0, hhea = 0;
  for (let i = 0; i < view.getUint16(4); i++) { const at = 12 + i * 16, tag = view.getUint32(at); if (tag === 0x4f532f32) typo = view.getUint32(at + 8) + 68; if (tag === 0x68686561) hhea = view.getUint32(at + 8) + 4; }
  const at = typo || hhea, ascent = view.getInt16(at), descent = -view.getInt16(at + 2);
  return ascent / (ascent + descent);
}

export class Typesetter {
  private provider: TypefaceFontProvider;
  private tops = new Map<string, number>();
  constructor(private kit: CanvasKit, private fonts: Fonts) { this.provider = kit.TypefaceFontProvider.Make(); }
  /** One line of text in a font as drawOperation writes it, and how far below the point it is drawn at its baseline lies. */
  line(text: string, font: string, color: Float32Array): { paragraph: Paragraph; top: number } {
    const { kit } = this, [, bold, px, family] = /^(bold )?([\d.e+-]+)px (.+)$/.exec(font)!, size = Number(px), name = bold ? `${family} bold` : family;
    // A font is only unpacked when a text has it.
    if (!this.tops.has(name)) { const file = this.fonts(name); this.provider.registerFont(file, name); this.tops.set(name, topOfFont(file)); }
    const style = new kit.ParagraphStyle({ textStyle: { color, fontFamilies: [name], fontSize: size }, applyRoundingHack: false } as ConstructorParameters<CanvasKit['ParagraphStyle']>[0]);
    const builder = kit.ParagraphBuilder.MakeFromFontProvider(style, this.provider);
    // A canvas draws one line: what would start another is a space.
    builder.addText(text.replace(/[\t\n\v\f\r\x85\u2028\u2029]/g, ' '));
    const paragraph = builder.build(); builder.delete();
    paragraph.layout(1e6);
    return { paragraph, top: this.tops.get(name)! * size };
  }
  /** How wide a text is drawn, for measureTextWith. */
  width(op: Extract<Operation, { type: 'text' }>): number {
    return Math.max(...op.text.split('\n').map(line => {
      const { paragraph } = this.line(line, `${op.bold ? 'bold ' : ''}${op.size}px ${op.fontFamily || 'sans-serif'}`, this.kit.BLACK), width = paragraph.getMaxIntrinsicWidth();
      paragraph.delete();
      return width;
    }));
  }
}

export class Canvas2D {
  readonly canvas: { width: number; height: number };
  private memory: MallocObj; private surface: Surface; private skia: Canvas; private paint: Paint; private path: PathBuilder;
  private state: State = { matrix: [1, 0, 0, 1, 0, 0], globalAlpha: 1, globalCompositeOperation: 'source-over', strokeStyle: '#000000', fillStyle: '#000000', lineWidth: 1, font: '10px sans-serif' };
  private saved: State[] = [];
  // Always round, as drawOperation asks.
  lineCap = 'round'; lineJoin = 'round'; textBaseline = 'top';
  constructor(private kit: CanvasKit, private type: Typesetter, width: number, height: number) {
    this.canvas = { width, height };
    // Premultiplied, as in a browser. MakeSurface of CanvasKit is not.
    this.memory = kit.Malloc(Uint8Array, width * height * 4);
    const surface = kit.MakeRasterDirectSurface({ width, height, colorType: kit.ColorType.RGBA_8888, alphaType: kit.AlphaType.Premul, colorSpace: kit.ColorSpace.SRGB }, this.memory, width * 4);
    if (!surface) { kit.Free(this.memory); throw new Error(`There is no memory for a canvas of ${width} × ${height}.`); }
    this.surface = surface; this.skia = surface.getCanvas(); this.skia.clear(kit.TRANSPARENT);
    this.paint = new kit.Paint(); this.paint.setAntiAlias(true); this.paint.setStrokeCap(kit.StrokeCap.Round); this.paint.setStrokeJoin(kit.StrokeJoin.Round);
    this.path = new kit.PathBuilder();
  }
  /** Gives the memory back to Skia. JavaScript does not do that by itself. */
  delete() { this.path.delete(); this.paint.delete(); this.surface.delete(); this.kit.Free(this.memory); }

  set globalAlpha(value: number) { this.state.globalAlpha = value; }
  set globalCompositeOperation(value: string) { this.state.globalCompositeOperation = value; }
  set strokeStyle(value: string) { this.state.strokeStyle = value; }
  set fillStyle(value: string) { this.state.fillStyle = value; }
  get lineWidth() { return this.state.lineWidth; }
  set lineWidth(value: number) { this.state.lineWidth = value; }
  set font(value: string) { this.state.font = value; }

  save() { this.saved.push({ ...this.state }); this.skia.save(); }
  restore() { const state = this.saved.pop(); if (state) { this.state = state; this.skia.restore(); } }
  transform(a: number, b: number, c: number, d: number, e: number, f: number) { this.state.matrix = compose(this.state.matrix, [a, b, c, d, e, f]); this.skia.concat([a, c, e, b, d, f, 0, 0, 1]); }
  scale(x: number, y: number) { this.transform(x, 0, 0, y, 0, 0); }
  getTransform() { const [a, b, c, d, e, f] = this.state.matrix; return { a, b, c, d, e, f }; }

  beginPath() { this.path.delete(); this.path = new this.kit.PathBuilder(); }
  moveTo(x: number, y: number) { this.path.moveTo(x, y); }
  lineTo(x: number, y: number) { this.path.lineTo(x, y); }
  quadraticCurveTo(cx: number, cy: number, x: number, y: number) { this.path.quadTo(cx, cy, x, y); }
  rect(x: number, y: number, w: number, h: number) { this.path.moveTo(x, y).lineTo(x + w, y).lineTo(x + w, y + h).lineTo(x, y + h).close(); }
  /** Only whole ones: that is all drawOperation draws. In two halves, as Chrome does. */
  ellipse(x: number, y: number, rx: number, ry: number) { const box = this.kit.LTRBRect(x - rx, y - ry, x + rx, y + ry); this.path.arcToOval(box, 0, 180, false).arcToOval(box, 180, 180, false); }
  arc(x: number, y: number, radius: number) { this.ellipse(x, y, radius, radius); }
  private use(color: string, stroke: boolean) {
    const { kit, paint, state } = this;
    paint.setColor(this.color(color)); paint.setStyle(stroke ? kit.PaintStyle.Stroke : kit.PaintStyle.Fill); paint.setStrokeWidth(state.lineWidth);
    paint.setBlendMode(state.globalCompositeOperation === 'destination-out' ? kit.BlendMode.DstOut : kit.BlendMode.SrcOver);
    return paint;
  }
  private color(hex: string) { const n = parseInt(hex.slice(1), 16); return this.kit.Color(n >> 16, n >> 8 & 255, n & 255, this.state.globalAlpha); }
  private draw(paint: Paint) { const path = this.path.snapshot(); this.skia.drawPath(path, paint); path.delete(); }
  stroke() { this.draw(this.use(this.state.strokeStyle, true)); }
  fill() { this.draw(this.use(this.state.fillStyle, false)); }
  fillRect(x: number, y: number, w: number, h: number) { this.skia.drawRect(this.kit.XYWHRect(x, y, w, h), this.use(this.state.fillStyle, false)); }
  fillText(text: string, x: number, y: number) {
    const { paragraph, top } = this.type.line(text, this.state.font, this.color(this.state.fillStyle));
    this.skia.drawParagraph(paragraph, x, y + top - paragraph.getAlphabeticBaseline()); paragraph.delete();
  }
  /** `smooth` for a picture that gets much smaller, as imageSmoothingQuality high. */
  drawImage(image: Image, x: number, y: number, w: number, h: number, smooth = false) {
    const { kit } = this, from = smooth ? image.makeCopyWithDefaultMipmaps() : image;
    this.skia.drawImageRectOptions(from, kit.LTRBRect(0, 0, image.width(), image.height()), kit.XYWHRect(x, y, w, h), kit.FilterMode.Linear, smooth ? kit.MipmapMode.Linear : kit.MipmapMode.None, this.use('#000000', false));
    if (from !== image) from.delete();
  }
  getImageData(x: number, y: number, width: number, height: number): ImageData {
    const { kit } = this, data = this.skia.readPixels(x, y, { width, height, colorType: kit.ColorType.RGBA_8888, alphaType: kit.AlphaType.Unpremul, colorSpace: kit.ColorSpace.SRGB }) as Uint8Array;
    return { data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength), width, height, colorSpace: 'srgb' } as unknown as ImageData;
  }
  putImageData({ data, width, height }: ImageData, x: number, y: number) {
    this.skia.writePixels(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), width, height, x, y, this.kit.AlphaType.Unpremul, this.kit.ColorType.RGBA_8888, this.kit.ColorSpace.SRGB);
  }
  /** What is on it now, as a picture of its own: Skia copies it. */
  snapshot(): Image { return this.surface.makeImageSnapshot(); }
}
