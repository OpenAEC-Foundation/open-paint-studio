// The module of Open Paint Studio: what each command of commands.json does to a drawing (issue #22). The screen, the
// command line, an assistant and the API all come here through execute(id, params). It runs in the window and without
// one, so nothing here or in what it imports touches window, document, React or @tauri-apps: pixels come from
// `ctx.render`, and a file is written by `ctx.write`. A command never changes the drawing it gets; it gives a new one.
import { documentSchema, operationSchema, type Operation, type PaintDocument, type Point } from '../../shared/document.js';
import { operationBounds, transformedOperation, withFills } from '../../shared/geometry.js';
import { documentSvg } from '../../shared/svg.js';
import { filterDocument, fixFills, flatten, recolorFill, transformDocument, type Render, type TransformAction } from '../documentCommands.js';
import list from './commands.json';

export type Params = Record<string, unknown>;
export type Font = 'sans-serif' | 'serif' | 'monospace';
/** What the tool in the app draws with. A shape of draw.shapes that leaves something out gets it from here. */
export type Style = { color: string; size: number; opacity: number; filled: boolean; font: Font; bold: boolean };
export type ExportFormat = 'png' | 'jpeg' | 'webp' | 'svg' | 'ifcx' | 'ifcxb';
export interface Context {
  render: Render;
  /** The drawing scaled to width × height, as a PNG or JPEG data URL. document.preview needs it for a PNG. */
  capture?(doc: PaintDocument, width: number, height: number, type?: 'image/png' | 'image/jpeg'): Promise<string>;
  /** The tool in the app; left out, it is the one the app starts with. */
  style?: Partial<Style>;
  /** Writes the drawing as a file and gives the path it went to. The window and the session without one each have their own. */
  write?(request: { path: string; format: ExportFormat; overwrite: boolean; doc: PaintDocument }): Promise<string>;
}
/** `doc` when the drawing changed, `value` when there is something to tell. */
export type Result = { doc?: PaintDocument; value?: unknown };

type Schema = {
  type?: string | string[]; enum?: unknown[]; anyOf?: Schema[]; oneOf?: Schema[]; pattern?: string; minLength?: number; maxLength?: number;
  minimum?: number; maximum?: number; items?: Schema; minItems?: number; maxItems?: number;
  properties?: Record<string, Schema>; required?: string[]; additionalProperties?: boolean | Schema; format?: string; description?: string;
};
/** One command, as in openaec_command::Command. */
export interface Command {
  id: string; description: string; params: Schema & { type: 'object'; properties: Record<string, Schema>; additionalProperties: false };
  needsApp: boolean; changes: boolean; newDocument?: boolean; typing?: boolean; keywords: string[];
}
export const commands = list as unknown as Command[];
const byId = new Map(commands.map(command => [command.id, command]));

/** The style the app starts with (App.tsx). */
export const startStyle: Style = { color: '#1C1917', size: 8, opacity: 1, filled: false, font: 'sans-serif', bold: false };
/** The contract with the SuperCloud keeps answers at about 30,000 characters; a PNG preview gets smaller (and JPEG) until it fits. */
export const MAX_CAPTURE_CHARS = 30_000;
const MAX_PIXELS = 8_388_608, MAX_OBJECTS = 2000;

const kindOf = (value: unknown) => value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value === 'number' ? Number.isInteger(value) ? 'integer' : 'number' : typeof value;
const article = (word: string) => /^[aeiou]/.test(word) ? `an ${word}` : `a ${word}`;
const listed = (names: string[]) => names.length ? names.join(', ') : 'no parameters';

/** What is wrong with a value for its schema, or null. `at` names the place, such as shapes[0].to. */
function problem(value: unknown, schema: Schema, at: string): string | null {
  const choices = schema.anyOf ?? schema.oneOf;
  if (choices) {
    const wrong = choices.map(choice => problem(value, choice, at));
    if (wrong.every(Boolean)) return wrong[0];
  }
  if (typeof value === 'number' && !Number.isFinite(value)) return `${at} has to be a finite number.`;
  if (schema.enum && !schema.enum.includes(value)) return `${at} is ${JSON.stringify(value)}, but has to be one of ${schema.enum.map(item => JSON.stringify(item)).join(', ')}.`;
  const kinds = schema.type === undefined ? [] : Array.isArray(schema.type) ? schema.type : [schema.type], kind = kindOf(value);
  if (kinds.length && !kinds.some(want => want === kind || (want === 'number' && kind === 'integer'))) return `${at} has to be ${kinds.map(article).join(' or ')}, not ${article(kind)}.`;
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) return `${at} is ${value}, but has to be at least ${schema.minimum}.`;
    if (schema.maximum !== undefined && value > schema.maximum) return `${at} is ${value}, but has to be at most ${schema.maximum}.`;
  }
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) return `${at} has to be at least ${schema.minLength} characters long.`;
    if (schema.maxLength !== undefined && value.length > schema.maxLength) return `${at} has to be at most ${schema.maxLength} characters long.`;
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) return `${at} is ${JSON.stringify(value)}, which is not ${schema.description ?? `like ${schema.pattern}`}`.replace(/\.?$/, '.');
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) return `${at} has to have at least ${schema.minItems} item${schema.minItems === 1 ? '' : 's'}.`;
    if (schema.maxItems !== undefined && value.length > schema.maxItems) return `${at} can have at most ${schema.maxItems} items.`;
    if (schema.items) for (const [i, item] of value.entries()) { const wrong = problem(item, schema.items, `${at}[${i}]`); if (wrong) return wrong; }
  }
  if (kind === 'object') {
    const fields = value as Params, known = schema.properties ?? {}, place = (name: string) => at ? `${at}.${name}` : name;
    if (schema.additionalProperties === false) {
      const unknown = Object.keys(fields).find(name => !Object.hasOwn(known, name));
      if (unknown !== undefined) return `${at || 'It'} has no ${JSON.stringify(unknown)}. It takes ${listed(Object.keys(known))}.`;
    }
    const missing = (schema.required ?? []).find(name => fields[name] === undefined);
    if (missing) return `${place(missing)} is missing.`;
    for (const [name, field] of Object.entries(fields)) {
      if (field === undefined) continue;
      const wrong = Object.hasOwn(known, name) ? problem(field, known[name], place(name)) : null;
      if (wrong) return wrong;
    }
  }
  return null;
}

/** The parameters of a command after a look at commands.json; an Error that says what it takes when they are not right. */
export function checkParams(id: string, params: unknown = {}): Params {
  const command = byId.get(id);
  if (!command) throw new Error(`There is no command ${JSON.stringify(id)}. Search the list of commands for the right name.`);
  if (kindOf(params) !== 'object') throw new Error(`${id}: the parameters have to be an object, not ${article(kindOf(params))}.`);
  const wrong = problem(params, command.params, '');
  if (wrong) throw new Error(`${id}: ${wrong.replace(/^It has/, 'it has')}`);
  return params as Params;
}

const style = (ctx: Context): Style => ({ ...startStyle, ...ctx.style });
/** The result of a change, if it is a drawing the app can show and save. */
function changed(id: string, next: PaintDocument): Result {
  const parsed = documentSchema.safeParse(next);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new Error(`${id}: the result is not a drawing the app can keep (${[...issue.path].join('.') || 'drawing'}: ${issue.message}).`);
  }
  return { doc: parsed.data };
}
function object(id: string, doc: PaintDocument, index: number): Operation {
  if (index >= doc.operations.length) throw new Error(`${id}: there is no object ${index}; the drawing has ${doc.operations.length}, from 0 on (object.list).`);
  return doc.operations[index];
}
const round = (value: number) => Math.round(value * 10) / 10;

/** One line of object.list. */
function row(doc: PaintDocument, op: Operation, index: number) {
  const line: Record<string, unknown> = { index, kind: op.type };
  if (op.id) line.id = op.id;
  if ('color' in op) line.color = op.color;
  if ('size' in op) { line.size = op.size; line.opacity = op.opacity; }
  if (op.type === 'rectangle' || op.type === 'ellipse') line.filled = op.filled;
  if (op.type === 'text') Object.assign(line, { text: op.text.length > 200 ? `${op.text.slice(0, 200)}…` : op.text, font: op.fontFamily ?? 'sans-serif', bold: op.bold ?? false });
  if (op.type === 'brush' || op.type === 'eraser') line.points = op.points.length;
  if (op.type === 'fill' && op.on) line.in = op.on;
  const box = operationBounds(op.type === 'image' ? { ...op, sourceSize: op.sourceSize ?? { width: doc.width, height: doc.height } } : op);
  if (box) line.bounds = { x: round(box.x), y: round(box.y), width: round(box.width), height: round(box.height) };
  return line;
}

type Shape = { kind: 'rectangle' | 'ellipse' | 'line' | 'text' | 'brush'; from?: Point; to?: Point; at?: Point; text?: string; points?: Point[]; color?: string; size?: number; opacity?: number; filled?: boolean; font?: Font; bold?: boolean };
const shapeFields: Record<Shape['kind'], (keyof Shape)[]> = {
  rectangle: ['from', 'to', 'color', 'size', 'opacity', 'filled'], ellipse: ['from', 'to', 'color', 'size', 'opacity', 'filled'],
  line: ['from', 'to', 'color', 'size', 'opacity'], text: ['at', 'text', 'color', 'size', 'opacity', 'font', 'bold'], brush: ['points', 'color', 'size', 'opacity'],
};
function shapeOperation(shape: Shape, tool: Style, i: number): Operation {
  const at = `draw.shapes: shapes[${i}]`, fields = shapeFields[shape.kind];
  const extra = Object.keys(shape).find(name => name !== 'kind' && !fields.includes(name as keyof Shape));
  if (extra) throw new Error(`${at}.${extra} is not for a ${shape.kind}. A ${shape.kind} takes ${fields.join(', ')}.`);
  const missing = (field: string) => new Error(`${at}.${field} is missing; a ${shape.kind} needs it.`);
  const look = { color: shape.color ?? tool.color, size: shape.size ?? tool.size, opacity: shape.opacity ?? tool.opacity };
  let op: unknown;
  if (shape.kind === 'text') {
    if (!shape.at) throw missing('at');
    if (!shape.text) throw missing('text');
    op = { type: 'text', at: shape.at, text: shape.text, ...look, size: shape.size ?? Math.max(tool.size, 32), fontFamily: shape.font ?? tool.font, bold: shape.bold ?? tool.bold };
  } else if (shape.kind === 'brush') {
    if (!shape.points) throw missing('points');
    op = { type: 'brush', points: shape.points, ...look };
  } else {
    if (!shape.from) throw missing('from');
    if (!shape.to) throw missing('to');
    op = { type: shape.kind, from: shape.from, to: shape.to, filled: shape.kind === 'line' ? false : shape.filled ?? tool.filled, ...look };
  }
  const parsed = operationSchema.safeParse(op);
  if (!parsed.success) { const issue = parsed.error.issues[0]; throw new Error(`${at}.${[...issue.path].join('.')}: ${issue.message}`); }
  return parsed.data;
}

const turns: Record<string, TransformAction> = { right: 'rotate', left: 'rotateLeft', horizontal: 'flip', vertical: 'flipVertical' };
const extensions: Record<string, ExportFormat> = { png: 'png', jpg: 'jpeg', jpeg: 'jpeg', webp: 'webp', svg: 'svg', ifcx: 'ifcx', ifcxb: 'ifcxb' };

type Handler = (params: Params, doc: PaintDocument, ctx: Context) => Result | Promise<Result>;
const handlers: Record<string, Handler> = {
  'document.inspect': (_, doc, ctx) => ({ value: {
    name: doc.name, width: doc.width, height: doc.height, background: doc.background, keepObjects: doc.retainVectors, objects: doc.operations.length, tool: style(ctx),
  } }),
  'object.list': ({ from = 0, count = 50 }, doc) => {
    const start = from as number;
    return { value: { total: doc.operations.length, from: start, objects: doc.operations.slice(start, start + (count as number)).map((op, i) => row(doc, op, start + i)) } };
  },
  'document.preview': async ({ format = 'svg', size = 256 }, doc, ctx) => {
    if (format === 'svg') return { value: { svg: documentSvg(await fixFills(doc, ctx.render)), width: doc.width, height: doc.height } };
    if (!ctx.capture) throw new Error('document.preview: there is nothing here that makes a PNG; ask for format svg.');
    let scale = Math.min(1, (size as number) / Math.max(doc.width, doc.height));
    for (let attempt = 0; attempt < 6; attempt++, scale /= 2) {
      const width = Math.max(1, Math.round(doc.width * scale)), height = Math.max(1, Math.round(doc.height * scale));
      for (const type of ['image/png', 'image/jpeg'] as const) {
        const image = await ctx.capture(doc, width, height, type);
        if (image.length <= MAX_CAPTURE_CHARS) return { value: { image, width, height, original: { width: doc.width, height: doc.height } } };
      }
    }
    throw new Error(`document.preview: no image of the drawing fits in ${MAX_CAPTURE_CHARS} characters; ask for format svg.`);
  },
  'draw.shapes': async ({ shapes }, doc, ctx) => {
    const tool = style(ctx), added = (shapes as Shape[]).map((shape, i) => shapeOperation(shape, tool, i));
    if (doc.operations.length + added.length > MAX_OBJECTS) throw new Error(`draw.shapes: a drawing holds at most ${MAX_OBJECTS} objects, and this one has ${doc.operations.length}.`);
    return changed('draw.shapes', await flatten({ ...doc, operations: [...doc.operations, ...added] }, ctx.render));
  },
  'draw.fill': async ({ at, color }, doc, ctx) => {
    const point = at as Point;
    if (doc.operations.length >= MAX_OBJECTS) throw new Error(`draw.fill: a drawing holds at most ${MAX_OBJECTS} objects.`);
    const seed: Operation = { type: 'fill', at: point, color: (color as string | undefined) ?? style(ctx).color };
    const fixed = await fixFills({ ...doc, operations: [...doc.operations, seed] }, ctx.render);
    if (fixed.operations.length === doc.operations.length && fixed.operations.every((op, i) => op === doc.operations[i])) {
      throw new Error(`draw.fill: nothing to color at (${point.x}, ${point.y}): it lies outside the canvas, or has this color already.`);
    }
    return changed('draw.fill', await flatten(fixed, ctx.render));
  },
  'object.update': async ({ index, color, size, opacity, filled, text, font, bold, move }, doc, ctx) => {
    const i = index as number;
    let op = object('object.update', doc, i);
    if ([color, size, opacity, filled, text, font, bold, move].every(value => value === undefined)) throw new Error('object.update: give at least one of color, size, opacity, filled, text, font, bold or move.');
    const refuse = (field: string): never => { throw new Error(`object.update: ${field} does not go with object ${i}, which is ${article(op.type)}.`); };
    if (color !== undefined) op = op.type === 'fill' ? await recolorFill(op, color as string, ctx.render) : 'color' in op ? { ...op, color: color as string } as Operation : refuse('color');
    if (size !== undefined) op = 'size' in op ? { ...op, size: size as number } as Operation : refuse('size');
    if (opacity !== undefined) op = 'opacity' in op ? { ...op, opacity: opacity as number } as Operation : refuse('opacity');
    if (filled !== undefined) op = op.type === 'rectangle' || op.type === 'ellipse' ? { ...op, filled: filled as boolean } : refuse('filled');
    if (text !== undefined) op = op.type === 'text' ? { ...op, text: text as string } : refuse('text');
    if (font !== undefined) op = op.type === 'text' ? { ...op, fontFamily: font as Font } : refuse('font');
    if (bold !== undefined) op = op.type === 'text' ? { ...op, bold: bold as boolean } : refuse('bold');
    const shift = move as Point | undefined, along = new Set(withFills(doc.operations, i));
    return changed('object.update', { ...doc, operations: doc.operations.map((item, j) => {
      const next = j === i ? op : item;
      return shift && along.has(j) ? transformedOperation(next, [1, 0, 0, 1, shift.x, shift.y], doc) : next;
    }) });
  },
  'object.delete': ({ indices }, doc) => {
    const remove = new Set<number>();
    for (const i of indices as number[]) { object('object.delete', doc, i); for (const j of withFills(doc.operations, i)) remove.add(j); }
    return changed('object.delete', { ...doc, operations: doc.operations.filter((_, i) => !remove.has(i)) });
  },
  'image.crop': async ({ x, y, width, height }, doc, ctx) => {
    const [left, top, w, h] = [x, y, width, height] as number[];
    if (Math.min(doc.width, left + w) - Math.max(0, left) < 1 || Math.min(doc.height, top + h) - Math.max(0, top) < 1) {
      throw new Error(`image.crop: the area does not lie on the drawing, which is ${doc.width} × ${doc.height} px.`);
    }
    return changed('image.crop', await transformDocument(doc, 'crop', ctx.render, { from: { x: left, y: top }, to: { x: left + w, y: top + h } }));
  },
  'image.resize': async ({ width, height }, doc, ctx) => {
    if ((width as number) * (height as number) > MAX_PIXELS) throw new Error('image.resize: width × height is at most 8 megapixels (8,388,608 px).');
    return changed('image.resize', await transformDocument(doc, 'resize', ctx.render, { width: width as number, height: height as number }));
  },
  'image.rotate': async ({ direction }, doc, ctx) => changed('image.rotate', await transformDocument(doc, turns[direction as string], ctx.render)),
  'image.flip': async ({ direction }, doc, ctx) => changed('image.flip', await transformDocument(doc, turns[direction as string], ctx.render)),
  'image.filter': async ({ kind, brightness, contrast, saturation }, doc, ctx) => {
    if (kind !== 'adjust' && [brightness, contrast, saturation].some(value => value !== undefined)) throw new Error(`image.filter: brightness, contrast and saturation go with kind adjust, not with ${kind}.`);
    const corrections = { brightness: (brightness as number | undefined) ?? 0, contrast: (contrast as number | undefined) ?? 0, saturation: (saturation as number | undefined) ?? 100 };
    return changed('image.filter', await filterDocument(doc, kind as 'grayscale' | 'invert' | 'sepia' | 'adjust', ctx.render, corrections));
  },
  'canvas.background': ({ color }, doc) => changed('canvas.background', { ...doc, background: color as string }),
  'canvas.clear': (_, doc) => changed('canvas.clear', { ...doc, operations: [] }),
  'canvas.keepObjects': async ({ keep }, doc, ctx) =>
    changed('canvas.keepObjects', keep ? { ...doc, retainVectors: true } : await flatten({ ...doc, retainVectors: false }, ctx.render)),
  'file.export': async ({ path, format, overwrite }, doc, ctx) => {
    const file = path as string, extension = /\.([^./\\]+)$/.exec(file)?.[1].toLowerCase() ?? '', named = extensions[extension];
    const kind = (format as ExportFormat | undefined) ?? named;
    if (!kind) throw new Error(`file.export: give format, or end path in .png, .jpg, .webp, .svg, .ifcx or .ifcxb.`);
    if (named && named !== kind) throw new Error(`file.export: path ends in .${extension}, but format is ${kind}.`);
    if (!ctx.write) throw new Error('file.export: files cannot be written here.');
    return { value: { path: await ctx.write({ path: file, format: kind, overwrite: overwrite === true, doc }), format: kind } };
  },
};

/** The commands this module carries out. The others are for the session (file.*, edit.*, document.select) or the window. */
export const moduleCommands: ReadonlySet<string> = new Set(Object.keys(handlers));

/**
 * Carries out a command of the module on `doc`, which stays as it is. Gives the new drawing when it changed, and what there
 * is to tell. Throws an Error in English that says what was wrong; then nothing changed.
 */
export async function apply(id: string, params: Params | undefined, doc: PaintDocument, ctx: Context): Promise<Result> {
  const handler = handlers[id];
  if (!handler) throw new Error(byId.has(id) ? `${id} is not a command of the module: the session or the window carries it out.` : `There is no command ${JSON.stringify(id)}. Search the list of commands for the right name.`);
  return handler(checkParams(id, params ?? {}), doc, ctx);
}
