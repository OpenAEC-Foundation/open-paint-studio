import { floodRegion, newDocument, rgb, type Operation, type PaintDocument, type Point } from '../shared/document.js';
import { transformedOperation, transformPoint, visibleBounds, type Bounds, type Matrix } from '../shared/geometry.js';
import { adjustPixels, type Adjustments } from '../shared/adjustments.js';

// The image commands of the ribbon, shared by the editor and the assistant tools (siteAppTools.ts).
// `render` is renderDocument in the browser; tests pass a renderer on @napi-rs/canvas.
export type RenderedCanvas = {
  toDataURL(type: 'image/png'): string;
  getContext(id: '2d'): { getImageData(x: number, y: number, w: number, h: number): ImageData; putImageData(data: ImageData, x: number, y: number): void } | null;
};
export type Render = (doc: PaintDocument) => Promise<RenderedCanvas>;
export type TransformAction = 'rotate' | 'rotateLeft' | 'flip' | 'flipVertical' | 'resize' | 'crop';
export type FilterKind = 'adjust' | 'grayscale' | 'invert' | 'sepia';
const neutral: Adjustments = { brightness: 0, contrast: 0, saturation: 100 };

type Fill = Extract<Operation, { type: 'fill' }>;

/**
 * Records the pixels of fills that are still a seed. A seed floods again on every render: moving the outline would
 * let the color run over the canvas, and a zoomed-out screen could show another result than the export. The fill also
 * gets the object it is in (`on`), to go along when that is moved, resized or deleted.
 */
export async function fixFills(doc: PaintDocument, render: Render): Promise<PaintDocument> {
  if (!doc.operations.some(op => op.type === 'fill' && !op.region)) return doc;
  let operations: Operation[] = [];
  for (const op of doc.operations) operations = op.type === 'fill' && !op.region ? await placeFill({ ...doc, operations }, op, render) : [...operations, op];
  return { ...doc, operations };
}

type Box = { x: number; y: number; width: number; height: number };
const overlaps = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const contains = (a: Box, b: Box, slack = 0) => a.x <= b.x + slack && a.y <= b.y + slack && a.x + a.width >= b.x + b.width - slack && a.y + a.height >= b.y + b.height - slack;

/** Adds a fill to the operations, as low as it can lie: text and outlines stay on top and can be moved without a trace. */
async function placeFill(doc: PaintDocument, fill: Fill, render: Render): Promise<Operation[]> {
  const { width, height } = doc, size = width * height; let { operations } = doc;
  const breathe = () => size > 2_000_000 ? new Promise(resolve => setTimeout(resolve)) : undefined; // a large drawing: let the screen go on
  const at = transformPoint(fill.at, fill.transform);
  const pixelsOf = async (list: Operation[]) => (await render({ ...doc, background: 'transparent', operations: list })).getContext('2d')!.getImageData(0, 0, width, height).data;
  const visible = await pixelsOf(operations), clicked = await objectAt(doc, at, render), shown = clicked < 0 ? visible : visible.slice();
  if (clicked >= 0) {
    // On a filled shape or an earlier fill it is about that, also when an outline against it has the same color.
    const own = await pixelsOf([operations[clicked]]), above = await pixelsOf(operations.slice(clicked + 1).filter(op => op.type !== 'eraser'));
    for (let i = 3; i < shown.length; i += 4) if (own[i] !== 255 || above[i]) { shown[i - 3] = 1; shown[i - 2] = 2; shown[i - 1] = 3; shown[i] = 4; } // no color that occurs
  }
  const region = floodRegion(shown, width, height, Math.floor(at.x), Math.floor(at.y));
  if (!region) return operations; // Outside the canvas: it would never color anything.
  const first = region.pixels[0] * 4, start = [shown[first], shown[first + 1], shown[first + 2], shown[first + 3]];
  const isStart = (data: Uint8ClampedArray, p: number) => data[p * 4] === start[0] && data[p * 4 + 1] === start[1] && data[p * 4 + 2] === start[2] && data[p * 4 + 3] === start[3];

  const color = rgb(fill.color);
  if (start[3] === 255 && color.every((value, i) => value === start[i])) return operations; // it has this color already
  const inside = new Uint8Array(size); for (const p of region.pixels) inside[p] = 1;
  const right = region.x + region.width - 1, bottom = region.y + region.height - 1;

  // The fill goes above what has the color that was clicked on, and above erasers, which would erase it as well.
  let index = 0;
  for (let i = operations.length - 1; i >= 0 && !index; i--) {
    const op = operations[i], eraser = op.type === 'eraser';
    if (!eraser && start[3] === 0) continue; // nothing is visible here
    const stroke: Operation = eraser ? { ...op, type: 'brush', opacity: 1 } : op, box = coloredBounds(stroke, doc);
    if (!box || !overlaps(box, region)) continue;
    const x = Math.max(region.x, Math.floor(box.x)), y = Math.max(region.y, Math.floor(box.y)), w = Math.min(right + 1, Math.ceil(box.x + box.width)) - x, h = Math.min(bottom + 1, Math.ceil(box.y + box.height)) - y;
    if (w < 1 || h < 1) continue;
    const { data } = (await blank(w, h, render, [transformedOperation(stroke, [1, 0, 0, 1, -x, -y], doc)])).image;
    let solid = 0, some = 0;
    for (let row = 0, i4 = 3; row < h; row++) for (let p = (y + row) * width + x, end = p + w; p < end; p++, i4 += 4) if (data[i4] && inside[p]) { some++; if (data[i4] >= 128) solid++; }
    if (solid || some > region.pixels.length / 2) index = i + 1;
  }
  // Above an eraser it would cover the text and outlines that are older. They can lie on it, unless the eraser took part of them.
  if (operations[index - 1]?.type === 'eraser') for (let i = index - 1, tries = 0; i >= 0 && tries < 12; i--) {
    const op = operations[i], box = op.type === 'eraser' || op.type === 'fill' || op.type === 'image' ? null : coloredBounds(op, doc);
    if (!box || !overlaps(box, region)) continue;
    tries++;
    const lifted = [...operations.slice(0, i), ...operations.slice(i + 1, index), op, ...operations.slice(index)], look = await pixelsOf(lifted);
    if (look.every((value, n) => value === visible[n])) { operations = lifted; index--; }
  }
  await breathe();
  // A filled shape that is in sight as a whole gets the color itself, instead of a layer over it.
  const hit = operations[index - 1];
  if (hit && (hit.type === 'rectangle' || hit.type === 'ellipse') && hit.filled && hit.opacity === 1 && !await showsBeyond(hit)) return operations.map(op => op === hit ? { ...hit, color: fill.color } : op);
  /** Whether an object still shows its color outside the filled region. */
  async function showsBeyond(op: Operation): Promise<boolean> {
    const own = await pixelsOf([op]);
    for (let p = 0; p < size; p++) if (own[p * 4 + 3] === 255 && !inside[p] && isStart(shown, p)) return true;
    return false;
  }
  while (operations[index]?.type === 'fill') index++; // a later fill lies on an earlier one

  // Under the objects on top the color goes on: all the way below what stands free in the fill, and a little below the
  // edge around it, so nothing shows through between the two at any zoom.
  if (index < operations.length) {
    const below = index ? await pixelsOf(operations.slice(0, index)) : null;
    // Something see-through would change color with a fill below it.
    const sheer = operations.slice(index).filter(op => op.type === 'image' || ('opacity' in op && op.opacity < 1)), veil = sheer.length ? await pixelsOf(sheer) : null;
    // What a pixel is: part of the fill (1), ink of an object on top (2), open (3), or not to be colored (0).
    const kind = (p: number) => inside[p] ? 1 : below && !isStart(below, p) || veil && veil[p * 4 + 3] > 0 && veil[p * 4 + 3] < 255 ? 0 : isStart(shown, p) ? 3 : 2;
    const steps = [-width - 1, -width, -width + 1, -1, 1, width - 1, width, width + 1];
    const around = (p: number, visit: (q: number) => void) => {
      const x = p % width, y = (p - x) / width;
      for (let n = 0; n < 8; n++) { const dx = n < 3 ? n - 1 : n === 3 ? -1 : n === 4 ? 1 : n - 6, dy = n < 3 ? -1 : n < 5 ? 0 : 1; if (x + dx >= 0 && x + dx < width && y + dy >= 0 && y + dy < height) visit(p + steps[n]); }
    };
    const inBox = (p: number) => { const x = p % width; return x >= region.x && x <= right && p >= region.y * width && p < (bottom + 1) * width; };
    // Everything in the box around the fill that can be reached from its sides without crossing the fill is outside.
    const outside = new Uint8Array(size), stack = new Int32Array(region.width * region.height); let count = 0;
    const leave = (p: number) => { if (!inside[p] && !outside[p]) { outside[p] = 1; stack[count++] = p; } };
    for (let x = region.x; x <= right; x++) { leave(region.y * width + x); leave(bottom * width + x); }
    for (let y = region.y; y <= bottom; y++) { leave(y * width + region.x); leave(y * width + right); }
    while (count) {
      const p = stack[--count], x = p % width, y = (p - x) / width, w = x > region.x, e = x < right;
      if (w) leave(p - 1); if (e) leave(p + 1);
      if (y > region.y) { leave(p - width); if (w) leave(p - width - 1); if (e) leave(p - width + 1); }
      if (y < bottom) { leave(p + width); if (w) leave(p + width - 1); if (e) leave(p + width + 1); }
    }
    const texts = operations.slice(index).filter(op => op.type === 'text' && op.opacity === 1).map(op => visibleBounds(op)!);
    const inText = (p: number) => { const x = p % width, y = (p - x) / width; return texts.some(box => x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height); };
    // An opening in a letter lies in the box of the text as a whole; a shape that the text stands across does not.
    const refused = new Uint8Array(size);
    const opening = (p: number) => {
      if (refused[p]) return;
      const area = [p], known = new Set(area); let fits = true;
      for (let n = 0; n < area.length; n++) { if (!inText(area[n])) fits = false; around(area[n], q => { if (!known.has(q) && !refused[q] && kind(q) === 3 && inBox(q) && !outside[q]) { known.add(q); area.push(q); } }); if (!fits && area.length > 50_000) break; }
      for (const q of area) if (fits) { inside[q] = 1; added.push(q); } else refused[q] = 1;
    };
    const edge: number[] = [], added: number[] = [];
    for (const p of region.pixels) {
      const x = p % width;
      if (x && x < width - 1 && p >= width && p < size - width && inside[p - 1] && inside[p + 1] && inside[p - width] && inside[p + width] && inside[p - width - 1] && inside[p - width + 1] && inside[p + width - 1] && inside[p + width + 1]) continue; // in the middle
      around(p, q => {
        const what = kind(q); if (what < 2) return;
        if (inBox(q) && !outside[q]) { if (what === 2) { inside[q] = 1; added.push(q); } else if (inText(q)) opening(q); } else if (what === 2) edge.push(q);
      });
    }
    // Free-standing: follow the ink, and the openings in letters, but not the inside of a shape that was left open.
    while (added.length) around(added.pop()!, q => { const what = kind(q); if (!inBox(q) || outside[q]) return; if (what === 2) { inside[q] = 1; added.push(q); } else if (what === 3 && inText(q)) opening(q); });
    for (const p of edge) inside[p] = 1;
    const second = new Set<number>();
    for (const p of edge) around(p, q => { if (visible[q * 4 + 3] === 255 && kind(q) === 2) second.add(q); });
    for (const p of [...second]) { let covered = true; around(p, q => { const what = kind(q); if (what !== 1 && what !== 2) covered = false; }); if (!covered) second.delete(p); }
    for (const p of second) inside[p] = 1;
  }

  await breathe();
  let left = width, top = height, last = 0, low = 0;
  for (let p = 0; p < size; p++) if (inside[p]) { const x = p % width, y = (p - x) / width; if (x < left) left = x; if (x > last) last = x; if (y < top) top = y; if (y > low) low = y; }
  const w = last - left + 1, h = low - top + 1, [r, g, b] = color, { canvas, ctx, image } = await blank(w, h, render);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (inside[(y + top) * width + x + left]) { const i = (y * w + x) * 4; image.data[i] = r; image.data[i + 1] = g; image.data[i + 2] = b; image.data[i + 3] = 255; }
  ctx.putImageData(image, 0, 0);
  const placed: Fill = { type: 'fill', at, color: fill.color, region: { data: canvas.toDataURL('image/png'), x: left, y: top, width: w, height: h } };

  const result = [...operations], owner = await ownerOf({ ...doc, operations }, region, at, render);
  if (owner >= 0) { const item = operations[owner] as Exclude<Operation, Fill>; placed.on = item.id ?? crypto.randomUUID(); result[owner] = { ...item, id: placed.on }; }
  result.splice(index, 0, placed);
  // Another color takes the place of the fill that was there, unless a part of that is still in sight.
  if (hit?.type === 'fill' && hit.region && !await showsBeyond(hit)) result.splice(result.indexOf(hit), 1);
  return result;
}

/** The filled shape or fill that is seen at a point; -1 when that is something else. */
async function objectAt(doc: PaintDocument, at: Point, render: Render): Promise<number> {
  const x = Math.floor(at.x), y = Math.floor(at.y);
  if (x < 0 || y < 0 || x >= doc.width || y >= doc.height) return -1;
  for (let i = doc.operations.length - 1; i >= 0; i--) {
    const op = doc.operations[i], stroke: Operation = op.type === 'eraser' ? { ...op, type: 'brush', opacity: 1 } : op, box = coloredBounds(stroke, doc);
    if (!box || !overlaps(box, { x, y, width: 1, height: 1 })) continue;
    const alpha = (await blank(1, 1, render, [transformedOperation(stroke, [1, 0, 0, 1, -x, -y], doc)])).image.data[3];
    if (alpha) return alpha === 255 && (op.type === 'fill' || ((op.type === 'rectangle' || op.type === 'ellipse') && op.filled)) ? i : -1;
  }
  return -1;
}

/** The smallest object that really encloses a filled region: that is what the user filled. -1 when there is none. */
async function ownerOf(doc: PaintDocument, region: Box, at: Point, render: Render): Promise<number> {
  const candidates = doc.operations.flatMap((op, i) => {
    const box = op.type === 'line' || op.type === 'fill' ? null : visibleBounds(op.type === 'image' ? { ...op, sourceSize: op.sourceSize ?? doc } : op);
    return box && contains(box, region, 1) ? [{ op, i, box }] : [];
  }).sort((a, b) => a.box.width * a.box.height - b.box.width * b.box.height || b.i - a.i);
  for (const { op, i, box } of candidates) {
    if (op.type === 'ellipse') {
      const dx = (at.x + .5 - box.x - box.width / 2) / (box.width / 2), dy = (at.y + .5 - box.y - box.height / 2) / (box.height / 2);
      if (dx * dx + dy * dy <= 1) return i;
    } else if (op.type === 'brush' || op.type === 'text') {
      // On its own: does the color stay within the stroke, or does it run out of it?
      const x = Math.floor(box.x) - 1, y = Math.floor(box.y) - 1, w = Math.ceil(box.width) + 3, h = Math.ceil(box.height) + 3;
      if (w > 4096 || h > 4096 || w * h > 8_388_608) continue;
      const alone = floodRegion((await blank(w, h, render, [transformedOperation(op, [1, 0, 0, 1, -x, -y], doc)])).image.data, w, h, Math.floor(at.x) - x, Math.floor(at.y) - y);
      if (alone && alone.x > 0 && alone.y > 0 && alone.x + alone.width < w && alone.y + alone.height < h) return i;
    } else return i;
  }
  return -1;
}

async function blank(width: number, height: number, render: Render, operations: Operation[] = []) {
  const canvas = await render({ ...newDocument(width, height), background: 'transparent', operations }), ctx = canvas.getContext('2d')!;
  return { canvas, ctx, image: ctx.getImageData(0, 0, width, height) };
}

/** A fill in another color: the recorded pixels change along with it. */
export async function recolorFill(op: Fill, color: string, render: Render): Promise<Fill> {
  if (!op.region) return { ...op, color };
  const { data, width, height } = op.region, [r, g, b] = rgb(color);
  const { canvas, ctx, image } = await blank(width, height, render, [{ type: 'image', data, sourceSize: { width, height } }]);
  for (let i = 0; i < image.data.length; i += 4) if (image.data[i + 3]) { image.data[i] = r; image.data[i + 1] = g; image.data[i + 2] = b; }
  ctx.putImageData(image, 0, 0);
  return { ...op, color, region: { ...op.region, data: canvas.toDataURL('image/png') } };
}

/** The box an operation can color, or null when it colors nothing itself (an eraser). */
function coloredBounds(op: Operation, size: { width: number; height: number }): Bounds | null {
  const box = visibleBounds(op.type === 'image' ? { ...op, sourceSize: op.sourceSize ?? size } : op);
  if (!box || op.type !== 'text') return box;
  // The width of text is an estimate; take it wide, so text is only dropped when it is certainly outside.
  return { x: box.x - box.width, y: box.y - box.height, width: box.width * 3, height: box.height * 3 };
}

/**
 * Removes what lies outside the canvas after a crop, so it does not travel along in an SVG, IFCX file or draft. Images
 * are cut to the canvas, and an object of which nothing is visible any more goes. A shape or text that is still partly
 * visible stays a whole, editable object, with the fill in it.
 */
async function cutToCanvas(operations: Operation[], doc: PaintDocument, render: Render): Promise<Operation[]> {
  const cut = async (op: Operation): Promise<Operation | null> => {
    const box = coloredBounds(op, doc);
    if (!box || contains({ x: 0, y: 0, width: doc.width, height: doc.height }, box)) return op;
    const x = Math.max(0, Math.floor(box.x)), y = Math.max(0, Math.floor(box.y));
    const width = Math.min(doc.width, Math.ceil(box.x + box.width)) - x, height = Math.min(doc.height, Math.ceil(box.y + box.height)) - y;
    if (width < 1 || height < 1) return null;
    const { canvas, image } = await blank(width, height, render, [transformedOperation(op, [1, 0, 0, 1, -x, -y], doc)]);
    let visible = false;
    for (let i = 3; i < image.data.length && !visible; i += 4) visible = image.data[i] > 0;
    if (!visible) return null;
    if (op.type === 'image') return { ...op, data: canvas.toDataURL('image/png'), sourceSize: { width, height }, transform: [1, 0, 0, 1, x, y] };
    return op.type === 'fill' ? { ...op, at: { x, y }, transform: undefined, region: { data: canvas.toDataURL('image/png'), x, y, width, height } } : op;
  };
  const kept = new Map<Operation, Operation | null>(), whole = new Set<string>();
  for (const op of operations) if (op.type !== 'fill') {
    const result = await cut(op); kept.set(op, result);
    if (result && result.type !== 'image' && 'id' in result && result.id) whole.add(result.id);
  }
  for (const op of operations) if (op.type === 'fill') kept.set(op, op.on && whole.has(op.on) ? op : await cut(op));
  return operations.flatMap(op => kept.get(op) ?? []);
}

/** Without retained vectors every edit becomes one image operation. */
export async function flatten(doc: PaintDocument, render: Render): Promise<PaintDocument> {
  if (doc.retainVectors || !doc.operations.length) return doc;
  const image = await render({ ...doc, background: 'transparent' });
  return { ...doc, operations: [{ type: 'image', data: image.toDataURL('image/png'), sourceSize: { width: doc.width, height: doc.height } }] };
}

export async function transformDocument(doc: PaintDocument, action: TransformAction, render: Render, options: { width?: number; height?: number; from?: Point; to?: Point } = {}): Promise<PaintDocument> {
  const quarter = action === 'rotate' || action === 'rotateLeft';
  let w = quarter ? doc.height : action === 'resize' ? options.width ?? doc.width : doc.width, h = quarter ? doc.width : action === 'resize' ? options.height ?? doc.height : doc.height, x = 0, y = 0;
  const { from, to } = options;
  if (action === 'crop') {
    if (!from || !to) throw new Error('Select a crop region first');
    x = Math.max(0, Math.min(doc.width, Math.min(from.x, to.x))); y = Math.max(0, Math.min(doc.height, Math.min(from.y, to.y)));
    w = Math.min(doc.width, Math.max(from.x, to.x)) - x; h = Math.min(doc.height, Math.max(from.y, to.y)) - y;
    if (w < 1 || h < 1) throw new Error('Select a crop region first');
  }
  newDocument(w, h, doc.name);
  const matrices: Record<TransformAction, Matrix> = { rotate: [0, 1, -1, 0, w, 0], rotateLeft: [0, -1, 1, 0, 0, h], flip: [-1, 0, 0, 1, w, 0], flipVertical: [1, 0, 0, -1, 0, h], resize: [w / doc.width, 0, 0, h / doc.height, 0, 0], crop: [1, 0, 0, 1, -x, -y] };
  const { operations: sourceOperations } = await fixFills(doc, render);
  const operations = sourceOperations.map(op => transformedOperation(op, matrices[action], { width: doc.width, height: doc.height }));
  const next = { ...doc, width: w, height: h, operations };
  return flatten(action === 'crop' ? { ...next, operations: await cutToCanvas(operations, next, render) } : next, render);
}

/**
 * Changes the colors of every object by itself, and of the background, so shapes and text stay editable. It looks the same
 * as changing the picture as a whole; only a see-through object can differ, where sepia or a correction reaches pure white or black.
 */
export async function filterDocument(doc: PaintDocument, kind: FilterKind, render: Render, corrections: Adjustments = neutral): Promise<PaintDocument> {
  const settings = kind === 'adjust' ? corrections : neutral;
  const colorOf = (hex: string) => {
    const pixel = new Uint8ClampedArray([...rgb(hex), 255]); adjustPixels(pixel, settings, kind);
    return `#${[...pixel.slice(0, 3)].map(value => value.toString(16).padStart(2, '0')).join('')}`;
  };
  const operations: Operation[] = [];
  for (const op of (await fixFills(doc, render)).operations) {
    if (op.type === 'fill') operations.push(await recolorFill(op, colorOf(op.color), render));
    else if (op.type === 'image') {
      const { width, height } = op.sourceSize ?? doc, { canvas, ctx, image } = await blank(width, height, render, [{ type: 'image', data: op.data, sourceSize: { width, height } }]);
      adjustPixels(image.data, settings, kind); ctx.putImageData(image, 0, 0);
      operations.push({ ...op, data: canvas.toDataURL('image/png'), sourceSize: { width, height } });
    } else operations.push(op.type === 'eraser' ? op : { ...op, color: colorOf(op.color) });
  }
  return { ...doc, background: doc.background === 'transparent' ? doc.background : colorOf(doc.background), operations };
}
