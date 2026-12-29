import { z } from 'zod';
import { transformPoint } from './geometry.js';
import { newId } from '../src/openaec-kit/ids.js';

export const colorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/);
export const pointSchema = z.object({ x: z.number().finite().min(-8192).max(8192), y: z.number().finite().min(-8192).max(8192) });
const component = z.number().finite().min(-1_000_000).max(1_000_000);
const transform = z.tuple([component, component, component, component, component, component]).optional();
/** Names an object: its path in an IFCX file, and how a fill belongs to it (`on`), so they move, resize and go together. */
const id = z.string().min(1).max(400).optional();
const style = { id, transform, color: colorSchema, size: z.number().min(1).max(200), opacity: z.number().min(0).max(1).default(1) };
const embeddedPng = z.string().startsWith('data:image/png;base64,').max(48_000_000);
/** The pixels a fill covered when it was made, as a PNG at (x, y). Without it a fill is a seed that floods again on every render. */
export const regionSchema = z.object({ data: embeddedPng, x: z.number().int().min(0).max(4096), y: z.number().int().min(0).max(4096), width: z.number().int().min(1).max(4096), height: z.number().int().min(1).max(4096) });
export const operationSchema = z.discriminatedUnion('type', [
  z.object({ type: z.enum(['brush', 'eraser']), points: z.array(pointSchema).min(1).max(20000), ...style }),
  z.object({ type: z.enum(['line', 'rectangle', 'ellipse']), from: pointSchema, to: pointSchema, filled: z.boolean().default(false), ...style }),
  z.object({ type: z.literal('text'), at: pointSchema, text: z.string().min(1).max(2000), fontFamily:z.enum(['sans-serif','serif','monospace']).optional(), bold:z.boolean().optional(), ...style }),
  z.object({ type: z.literal('fill'), id, at: pointSchema, color: colorSchema, transform, region: regionSchema.optional(), on: id }),
  z.object({ type: z.literal('image'), id, data: embeddedPng, transform, sourceSize: z.object({width:z.number().int().min(1).max(4096),height:z.number().int().min(1).max(4096)}).optional() }),
]);
export type Operation = z.infer<typeof operationSchema>;
export const operationTypes: ReadonlySet<string> = new Set(['brush', 'eraser', 'line', 'rectangle', 'ellipse', 'text', 'fill', 'image'] satisfies Operation['type'][]);
export type Point = z.infer<typeof pointSchema>;
export const documentSchema = z.object({
  format: z.literal('openaec-paint'), version: z.literal(1), id,
  name: z.string().trim().min(1).max(120),
  width: z.number().int().min(1).max(4096), height: z.number().int().min(1).max(4096),
  retainVectors: z.boolean().default(true),
  background: z.union([colorSchema, z.literal('transparent')]),
  operations: z.array(operationSchema).max(2000),
}).refine(d => d.width * d.height <= 8_388_608, 'Canvas may contain at most 8 megapixels');
export type PaintDocument = z.infer<typeof documentSchema>;
export function newDocument(width = 1200, height = 800, name = 'Untitled'): PaintDocument {
  return documentSchema.parse({ format: 'openaec-paint', version: 1, name, width, height, background: '#ffffff', operations: [] });
}

/** The drawing with a name for itself and for every object, each its own. The same drawing when nothing was missing. */
export function withIds(doc: PaintDocument): PaintDocument {
  const known = new Set<string>(); let missing = !doc.id;
  const operations = doc.operations.map(op => {
    if (op.id && !known.has(op.id)) { known.add(op.id); return op; }
    missing = true; const id = newId(); known.add(id);
    return { ...op, id };
  });
  // Parsed, so the fields stand in the same order as when it is read back.
  return missing ? documentSchema.parse({ ...doc, id: doc.id ?? newId(), operations }) : doc;
}

/** The PNG an operation draws and where, before its transform; null for operations drawOperation can draw. */
export function embeddedImage(op: Operation, doc: { width: number; height: number }) {
  if (op.type === 'image') return { data: op.data, x: 0, y: 0, width: op.sourceSize?.width ?? doc.width, height: op.sourceSize?.height ?? doc.height };
  return op.type === 'fill' && op.region ? op.region : null;
}

/** Whether a stroke stays in one place. Not every browser draws a line without length, so it is drawn as a dot. */
export const isDot = (points: Point[]) => points.every(p => p.x === points[0].x && p.y === points[0].y);

// Used by both the browser canvas and the native headless renderer.
export function drawOperation(ctx: CanvasRenderingContext2D, op: Operation) {
  if (op.type === 'image') return;
  if (op.type === 'fill') { floodFill(ctx, transformPoint(op.at, op.transform), op.color); return; }
  ctx.save();
  if (op.transform) ctx.transform(...op.transform);
  ctx.globalAlpha = op.opacity;
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.strokeStyle = op.color; ctx.fillStyle = op.color; ctx.lineWidth = op.size;
  if (op.type === 'brush' || op.type === 'eraser') {
    if (op.type === 'eraser') ctx.globalCompositeOperation = 'destination-out';
    ctx.beginPath();
    if (isDot(op.points)) {
      ctx.arc(op.points[0].x, op.points[0].y, op.size / 2, 0, Math.PI * 2); ctx.fill();
    } else {
      ctx.moveTo(op.points[0].x, op.points[0].y);
      for (let i=1;i<op.points.length-1;i++) {
        const p=op.points[i],next=op.points[i+1];
        ctx.quadraticCurveTo(p.x,p.y,(p.x+next.x)/2,(p.y+next.y)/2);
      }
      const end=op.points[op.points.length-1];ctx.lineTo(end.x,end.y);
      ctx.stroke();
    }
  } else if (op.type === 'text') {
    ctx.font = `${op.bold?'bold ':''}${op.size}px ${op.fontFamily||'sans-serif'}`; ctx.textBaseline = 'top';
    op.text.split('\n').forEach((line, i) => ctx.fillText(line, op.at.x, op.at.y + i * op.size * 1.3));
  } else if ('from' in op) {
    ctx.beginPath();
    let { from: a, to: b } = op;
    // Align straight edges to device pixels so they are crisp instead of straddling two pixels.
    const m = ctx.getTransform(), upright = m.b === 0 && m.c === 0 && m.a > 0 && m.d > 0;
    if (upright && (op.type === 'rectangle' || (op.type === 'line' && (a.x === b.x || a.y === b.y)))) {
      const fillOnly = op.type !== 'line' && op.filled, w = Math.max(1, Math.round(op.size * m.a));
      if (!fillOnly) ctx.lineWidth = w / m.a;
      const half = !fillOnly && w % 2 === 1 ? 0.5 : 0;
      const snap = (p: Point): Point => ({ x: (Math.round(m.a * p.x + m.e - half) + half - m.e) / m.a, y: (Math.round(m.d * p.y + m.f - half) + half - m.f) / m.d });
      a = snap(a); b = snap(b);
    }
    if (op.type === 'line') { ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); }
    if (op.type === 'rectangle') ctx.rect(a.x, a.y, b.x - a.x, b.y - a.y);
    if (op.type === 'ellipse') ctx.ellipse((a.x + b.x) / 2, (a.y + b.y) / 2, Math.abs(b.x - a.x) / 2, Math.abs(b.y - a.y) / 2, 0, 0, Math.PI * 2);
    if (op.type !== 'line' && op.filled) ctx.fill(); else ctx.stroke();
  }
  ctx.restore();
}

export const rgb = (hex: string) => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];

/** The pixels connected to (x, y) with exactly its color: their indices and the box around them. Null outside the image. */
export function floodRegion(data: Uint8ClampedArray, width: number, height: number, x: number, y: number) {
  if (x < 0 || x >= width || y < 0 || y >= height) return null;
  const start = y * width + x, target = [0, 1, 2, 3].map(i => data[start * 4 + i]);
  const seen = new Uint8Array(width * height), queue = new Int32Array(width * height);
  let read = 0, write = 1, left = x, right = x, top = y, bottom = y;
  queue[0] = start; seen[start] = 1;
  const visit = (p: number) => {
    if (seen[p] || data[p * 4] !== target[0] || data[p * 4 + 1] !== target[1] || data[p * 4 + 2] !== target[2] || data[p * 4 + 3] !== target[3]) return;
    seen[p] = 1; queue[write++] = p;
  };
  while (read < write) {
    const p = queue[read++], col = p % width, row = (p - col) / width;
    if (col < left) left = col; if (col > right) right = col;
    if (row < top) top = row; if (row > bottom) bottom = row;
    if (col > 0) visit(p - 1);
    if (col < width - 1) visit(p + 1);
    if (row > 0) visit(p - width);
    if (row < height - 1) visit(p + width);
  }
  return { pixels: queue.subarray(0, write), x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

export function floodFill(ctx: CanvasRenderingContext2D, at: Point, hex: string) {
  const { width, height } = ctx.canvas;
  const m = ctx.getTransform(); // canvas may be rendered at higher resolution than the document
  const img = ctx.getImageData(0, 0, width, height), [r, g, b] = rgb(hex);
  const region = floodRegion(img.data, width, height, Math.floor(at.x * m.a), Math.floor(at.y * m.d));
  if (!region) return;
  for (const p of region.pixels) { img.data[p * 4] = r; img.data[p * 4 + 1] = g; img.data[p * 4 + 2] = b; img.data[p * 4 + 3] = 255; }
  ctx.putImageData(img, 0, 0);
}
