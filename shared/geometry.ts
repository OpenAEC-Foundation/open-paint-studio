import type { Operation, Point } from './document.js';
export type Matrix = [number, number, number, number, number, number];
export const identity: Matrix = [1, 0, 0, 1, 0, 0];
export function compose(a: Matrix, b: Matrix = identity): Matrix {
  return [a[0]*b[0]+a[2]*b[1], a[1]*b[0]+a[3]*b[1], a[0]*b[2]+a[2]*b[3], a[1]*b[2]+a[3]*b[3], a[0]*b[4]+a[2]*b[5]+a[4], a[1]*b[4]+a[3]*b[5]+a[5]];
}
export function transformPoint(p: Point, m: Matrix = identity): Point { return { x: m[0]*p.x+m[2]*p.y+m[4], y: m[1]*p.x+m[3]*p.y+m[5] }; }
export type Bounds = { x: number; y: number; width: number; height: number };
type Text = Extract<Operation, { type: 'text' }>;
let textWidth = (op: Text) => Math.max(...op.text.split('\n').map(line => line.length)) * op.size * .65;
/** Lets the browser say how wide a text is; without that it is estimated, and on the wide side. */
export const measureTextWith = (measure: (op: Text) => number) => { textWidth = measure; };
export function operationBounds(op: Operation): Bounds | null {
  let points: Point[];
  if (op.type === 'fill' || op.type === 'eraser') return null;
  if ('points' in op) points = op.points;
  else if ('from' in op) points = [op.from, {x:op.from.x,y:op.to.y}, op.to, {x:op.to.x,y:op.from.y}];
  else if (op.type === 'text') {
    const width = textWidth(op), height = op.text.split('\n').length*op.size*1.3;
    points = [op.at,{x:op.at.x+width,y:op.at.y},{x:op.at.x,y:op.at.y+height},{x:op.at.x+width,y:op.at.y+height}];
  } else { const {width,height}=op.sourceSize || {width:1200,height:800}; points=[{x:0,y:0},{x:width,y:0},{x:0,y:height},{x:width,y:height}]; }
  const transformed=points.map(p=>transformPoint(p,op.transform)), xs=transformed.map(p=>p.x), ys=transformed.map(p=>p.y);
  const x=Math.min(...xs),y=Math.min(...ys);
  return {x,y,width:Math.max(1,Math.max(...xs)-x),height:Math.max(1,Math.max(...ys)-y)};
}
/** The box around what an operation shows: half the line width reaches outside the points of a stroke or outline. */
export function visibleBounds(op: Operation): Bounds | null {
  if (op.type === 'fill' && op.region) {
    const { x, y, width, height } = op.region, corners = [[x, y], [x + width, y], [x, y + height], [x + width, y + height]].map(([px, py]) => transformPoint({ x: px, y: py }, op.transform));
    const left = Math.min(...corners.map(p => p.x)), top = Math.min(...corners.map(p => p.y));
    return { x: left, y: top, width: Math.max(...corners.map(p => p.x)) - left, height: Math.max(...corners.map(p => p.y)) - top };
  }
  const box = operationBounds(op);
  if (!box || !('size' in op) || op.type === 'text' || ('filled' in op && op.filled && op.type !== 'line')) return box;
  const [a, b, c, d] = op.transform ?? identity, half = op.size / 2;
  const x = half * (Math.abs(a) + Math.abs(c)), y = half * (Math.abs(b) + Math.abs(d));
  return { x: box.x - x, y: box.y - y, width: box.width + 2 * x, height: box.height + 2 * y };
}
/** One side of an object's box: where it starts and how long it is. */
export type Span = { start: number; size: number };
// A third, because the corner of the box around a circle or a text is empty.
const visiblePart = (span: Span, length: number, margin: number) => Math.min(span.size, Math.max(margin, span.size * .3), length / 2);
/** How far objects can move along a canvas of this length with a part of each still on it: outside it nothing can be picked up. */
export function moveInView(spans: Span[], length: number, margin: number, delta: number) {
  let low = -Infinity, high = Infinity;
  for (const span of spans) {
    const part = visiblePart(span, length, margin);
    // What is out of sight already may come back, but not go further.
    low = Math.max(low, Math.min(0, part - span.size - span.start)); high = Math.min(high, Math.max(0, length - part - span.start));
  }
  return Math.max(low, Math.min(high, delta));
}
/** The same for resizing from `origin`, the side that stays where it is: the smallest and largest factor. */
export function scaleInView(spans: Span[], length: number, margin: number, origin: number): [number, number] {
  let low = .05, high = Infinity;
  for (const span of spans) {
    const part = visiblePart(span, length, margin), start = span.start - origin, end = start + span.size;
    // The end stays past `part`, the start before `length - part`.
    for (const [from, limit] of [[end, part - origin], [-start, origin + part - length]]) {
      if (from > 0) low = Math.max(low, Math.min(1, limit / from)); else if (from < 0) high = Math.min(high, Math.max(1, limit / from));
    }
  }
  return [low, high];
}
/** A corner (both not 0) or side of a box, or an end of a line. */
export type Handle = { x: -1 | 0 | 1; y: -1 | 0 | 1 } | 'from' | 'to';
/** The points an object can be pulled by, in order of preference where they are close together. Small objects have fewer. */
export function handlesOf(op: Operation | null, box: Bounds, pixel: number): { handle: Handle; at: Point }[] {
  if (op?.type === 'line') return (['to', 'from'] as const).map(handle => ({ handle, at: transformPoint(op[handle], op.transform) }));
  const wide = box.width >= 48 * pixel, high = box.height >= 48 * pixel, corners = box.width >= 24 * pixel && box.height >= 24 * pixel;
  const places: [-1 | 0 | 1, -1 | 0 | 1][] = [[1, 1], ...(corners ? [[-1, -1], [1, -1], [-1, 1]] as [-1 | 1, -1 | 1][] : [])];
  // Pulling a text or everything at once by a side only deforms it.
  if (op && op.type !== 'text') { if (high) places.push([1, 0], [-1, 0]); if (wide) places.push([0, 1], [0, -1]); }
  return places.map(([x, y]) => ({ handle: { x, y }, at: { x: box.x + box.width * (x + 1) / 2, y: box.y + box.height * (y + 1) / 2 } }));
}
const inverse = (p: Point, [a, b, c, d, e, f]: Matrix = identity): Point => { const det = a * d - b * c, x = p.x - e, y = p.y - f; return { x: (d * x - c * y) / det, y: (a * y - b * x) / det }; };
const round = (p: Point): Point => ({ x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 });
/** A line with one end somewhere else. */
export const moveEnd = (op: Extract<Operation, { type: 'line' | 'rectangle' | 'ellipse' }>, end: 'from' | 'to', to: Point): Operation => ({ ...op, [end]: round(inverse(to, op.transform)) });
/** A rectangle or ellipse, and the fills in it, in another box. The line keeps its thickness: scaling it along would make it thick on one side and thin on the other. */
export function reshape(shape: Extract<Operation, { type: 'line' | 'rectangle' | 'ellipse' }>, fills: Operation[], target: Bounds): { shape: Operation; fills: Operation[] } {
  const seen = visibleBounds(shape)!, a = transformPoint(shape.from, shape.transform), b = transformPoint(shape.to, shape.transform);
  const old = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
  const padX = Math.max(0, old.x - seen.x), padY = Math.max(0, old.y - seen.y);
  const next = { x: target.x + padX, y: target.y + padY, width: Math.max(1, target.width - 2 * padX), height: Math.max(1, target.height - 2 * padY) };
  const along = (value: number, start: number, size: number, to: number, length: number) => size ? to + (value - start) * length / size : to;
  const point = (p: Point) => round(inverse({ x: along(p.x, old.x, old.width, next.x, next.width), y: along(p.y, old.y, old.height, next.y, next.height) }, shape.transform));
  // An edge of a fill that lies under the line stays under it, also when the shape becomes much larger.
  const edge = (value: number, start: number, size: number, to: number, length: number, pad: number) =>
    Math.abs(value - start) <= pad + 2 ? to + value - start : Math.abs(value - start - size) <= pad + 2 ? to + length + value - start - size : along(value, start, size, to, length);
  return {
    shape: { ...shape, from: point(a), to: point(b) },
    fills: fills.map(fill => {
      const box = visibleBounds(fill); if (!box) return fill;
      const left = edge(box.x, old.x, old.width, next.x, next.width, padX), right = edge(box.x + box.width, old.x, old.width, next.x, next.width, padX);
      const top = edge(box.y, old.y, old.height, next.y, next.height, padY), bottom = edge(box.y + box.height, old.y, old.height, next.y, next.height, padY);
      const sx = Math.max(.01, (right - left) / box.width), sy = Math.max(.01, (bottom - top) / box.height);
      return { ...fill, transform: compose([sx, 0, 0, sy, left - box.x * sx, top - box.y * sy], fill.transform) } as Operation;
    }),
  };
}
/** The move that brings a box that is out of sight back onto the canvas; null when enough of it can be seen. */
export function moveBack(box: Bounds, size: { width: number; height: number }, margin: number): { x: number; y: number } | null {
  const seen = (span: Span, length: number) => Math.min(length, span.start + span.size) - Math.max(0, span.start) >= Math.min(span.size, margin, length / 2) - .5;
  const x = { start: box.x, size: box.width }, y = { start: box.y, size: box.height };
  if (seen(x, size.width) && seen(y, size.height)) return null;
  const back = (span: Span, length: number) => Math.max(0, Math.min(length - span.size, span.start)) - span.start;
  return { x: back(x, size.width), y: back(y, size.height) };
}

/** Whether a fill belongs to an object that is still there. */
export const isAttached = (operations: Operation[], op: Operation) => op.type === 'fill' && op.on !== undefined && operations.some(item => item.type !== 'fill' && 'id' in item && item.id === op.on);
/** The indices of an object and the fills in it. */
export function withFills(operations: Operation[], index: number): number[] {
  const op = operations[index], id = op.type === 'fill' ? undefined : op.id;
  return operations.flatMap((item, i) => i === index || (id !== undefined && item.type === 'fill' && item.on === id) ? [i] : []);
}
/** Whether two objects are the same one, apart from the name it may have got. Saving makes copies, so it is about what is in them. */
function sameObject(a: Operation, b: Operation): boolean {
  if (a === b) return true;
  if (a.type !== b.type) return false;
  const equal = (x: unknown, y: unknown): boolean => x === y || (typeof x === 'object' && typeof y === 'object' && x !== null && y !== null &&
    Object.keys({ ...x, ...y }).every(key => equal((x as Record<string, unknown>)[key], (y as Record<string, unknown>)[key])));
  return equal({ ...a, id: undefined }, { ...b, id: undefined });
}
/** The place of an object in a list that was made from the one it was in. -1 when it is gone or changed. */
export function follow(before: Operation[], after: Operation[], index: number): number {
  const old = before[index], exact = after.indexOf(old);
  if (!old || exact >= 0) return exact;
  let found = -1;
  after.forEach((op, i) => { if ((found < 0 || Math.abs(i - index) < Math.abs(found - index)) && !before.includes(op) && sameObject(op, old)) found = i; });
  return found;
}
const overlapping = (a: Bounds, b: Bounds) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
/**
 * The drawing order after an object, with its fills, was moved from one place to another: what is put down lies on top of what
 * it covers. Only what stood in it, such as a text in a filled box, stays on it.
 */
export function onTop(operations: Operation[], moved: number[], from: Bounds, to: Bounds, boundsOf: (op: Operation) => Bounds | null): Operation[] {
  const group = new Set(moved), low = Math.min(...moved), kept = new Set<number>(); let last = -1;
  for (let i = 0; i < operations.length; i++) {
    if (group.has(i)) continue;
    const op = operations[i], box = boundsOf(op.type === 'eraser' ? { ...op, type: 'brush' } : op);
    if (!box) continue;
    const was = overlapping(box, from), is = overlapping(box, to);
    // Above an eraser, what it took away would be back.
    if (op.type === 'eraser') { if (i > low && (was || is)) return operations; continue; }
    if (!is) continue;
    // By its middle: a name may stick out of its box a little.
    const x = box.x + box.width / 2, y = box.y + box.height / 2, stoodIn = x >= from.x && x <= from.x + from.width && y >= from.y && y <= from.y + from.height;
    if (!stoodIn || op.type === 'fill') last = i; else if (i > low) kept.add(i);
  }
  if (last < low) return operations;
  const lifted = [...moved].sort((a, b) => a - b).concat([...kept].filter(i => i < last));
  return operations.flatMap((op, i) => [...(lifted.includes(i) ? [] : [op]), ...(i === last ? lifted.map(n => operations[n]) : [])]);
}
export function transformedOperation(op: Operation, matrix: Matrix, oldSize: {width:number;height:number}): Operation {
  return { ...op, ...(op.type==='image' ? {sourceSize:op.sourceSize || oldSize} : {}), transform: compose(matrix, op.transform) };
}
