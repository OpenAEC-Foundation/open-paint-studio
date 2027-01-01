// The module of Open Paint Studio: what each command of commands.json does to a drawing (issue #22). The screen, the
// command line, an assistant and the API all come here. It runs in the window and without one (openaec_session::js, see
// the end of this file), so nothing here or in what it imports touches window, document, React or @tauri-apps: pixels
// come from `ctx.render`, and a file is written by `ctx.write`. A command never changes the drawing it gets; it gives a new one.
import { documentSchema, newDocument, operationSchema, withIds, type Operation, type PaintDocument, type Point } from '../../shared/document.js';
import { bytesOfDataUrl } from '../../shared/base64.js';
import { drawingIfcx, ifcxbBytes, places, rasterAttribute, textOfIfcx, type Places } from '../../shared/ifcx.js';
import { operationBounds, transformedOperation, withFills } from '../../shared/geometry.js';
import { documentSvg } from '../../shared/svg.js';
import { filterDocument, fixFills, flatten, recolorFill, transformDocument, type Render, type TransformAction } from '../documentCommands.js';
import { openProject } from '../project.js';
import { logoOperation, watermarkOperation } from './logo.js';
import list from './commands.json' with { type: 'json' };

export type Params = Record<string, unknown>;
export type Font = 'sans-serif' | 'serif' | 'monospace';
/** What the tool in the app draws with. A shape of draw.shapes that leaves something out gets it from here. */
export type Style = { color: string; size: number; opacity: number; filled: boolean; font: Font; bold: boolean };
export type ExportFormat = 'png' | 'jpeg' | 'webp' | 'svg' | 'ifcx' | 'ifcxb';
export interface Context {
  /** Draws the drawing on a canvas. Without one, a command that needs pixels says that it needs the app. */
  render?: Render;
  /** The drawing scaled to width × height, as a PNG or JPEG data URL. document.preview needs it for a PNG. */
  capture?(doc: PaintDocument, width: number, height: number, type?: 'image/png' | 'image/jpeg'): Promise<string>;
  /** The tool in the app; left out, it is the one the app starts with. */
  style?: Partial<Style>;
  /** Writes the drawing as a file and gives the path it went to. The window and the session without one each have their own. */
  write?(request: { path: string; format: ExportFormat; overwrite: boolean; doc: PaintDocument }): Promise<string>;
  /** The drawing as an image file at its own size. Without a window, file.export needs it for PNG, JPEG and WebP. */
  encode?(doc: PaintDocument, format: 'png' | 'jpeg' | 'webp'): Promise<Uint8Array>;
  /** The logo of the house style as a PNG, see-through for a watermark; null when the house style has none. Only the window has
   * the house style (src/huisstijl.ts): without it image.logo says so. */
  logo?(watermark: boolean): Promise<{ data: string; width: number; height: number } | null>;
  /** An image file as a PNG data URL, already within the limits of the app (src/images.ts). Without a window, opening an image needs it. */
  decode?(bytes: Uint8Array): Promise<{ data: string; width: number; height: number }>;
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

const article = (word: string) => /^[aeiou]/.test(word) ? `an ${word}` : `a ${word}`;
const isObject = (value: unknown): value is Params => typeof value === 'object' && value !== null && !Array.isArray(value);

// The checks below are those of openaec_command (find, check, members and fits in lib.rs), word for word, so a wrong call
// gets the same answer in the window as from the program without one. What Rust does not check yet (a pattern, the
// length of a text or a list, a number that is not finite) is said in the same way.

/** The command `id` of the list, or an error that names the ones that look like it (`find`). */
export function findCommand(id: string): Command {
  const command = byId.get(id);
  if (command) return command;
  const group = id.split('.')[0], near = commands.map(item => item.id).filter(item => item.split('.')[0] === group);
  throw new Error(near.length ? `Unknown command ${id}. There are: ${near.join(', ')}.` : `Unknown command ${id}. Searching for commands without words gives all their names.`);
}

/** Whether an object has the parts it has to have, and no others (`members`). */
function members(schema: Schema, given: Params, closed: boolean): string | null {
  const known = schema.properties ?? {};
  for (const name of schema.required ?? []) {
    // `null` is an answer only where the schema says so; anywhere else it is the same as not given.
    if (given[name] === undefined || (given[name] === null && fits(known[name] ?? {}, null) !== null)) return `${name} is required.`;
  }
  for (const [name, value] of Object.entries(given)) {
    if (value === undefined) continue; // JSON has no undefined: in JavaScript it is not given
    if (!Object.hasOwn(known, name)) {
      if (!closed) continue;
      const names = Object.keys(known);
      return `${name} is not a parameter. ${names.length ? `It takes: ${names.join(', ')}.` : 'It takes none.'}`;
    }
    if (value === null) continue;
    const why = fits(known[name], value);
    if (why !== null) return why.endsWith('.') ? `${name}: ${why}` : `${name} ${why}.`;
  }
  return null;
}

/** Whether a value fits the part of JSON Schema that commands use (`fits`): null, or what is wrong. */
function fits(schema: Schema, value: unknown): string | null {
  const ways = schema.anyOf ?? schema.oneOf;
  if (ways) {
    const why = ways.map(way => fits(way, value));
    if (!why.some(wrong => wrong === null) && why.length) return why[0];
  }
  if (schema.enum && !schema.enum.some(choice => choice === value)) return `is one of ${JSON.stringify(schema.enum)}`;
  const right = { string: typeof value === 'string', integer: Number.isInteger(value), number: typeof value === 'number', boolean: typeof value === 'boolean',
    array: Array.isArray(value), object: isObject(value), null: value === null }[schema.type as string] ?? true;
  if (!right) return `is a ${typeof schema.type === 'string' ? schema.type : 'value'}`;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return 'is a finite number';
    if (schema.minimum !== undefined && value < schema.minimum) return `is at least ${schema.minimum}`;
    if (schema.maximum !== undefined && value > schema.maximum) return `is at most ${schema.maximum}`;
  }
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) return `is at least ${schema.minLength} characters long`;
    if (schema.maxLength !== undefined && value.length > schema.maxLength) return `is at most ${schema.maxLength} characters long`;
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) return schema.description ? `is ${schema.description.split(/[;.](?: |$)/)[0]}` : `matches ${schema.pattern}`; // its description says what it looks like
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) return `has at least ${schema.minItems} item${schema.minItems === 1 ? '' : 's'}`;
    if (schema.maxItems !== undefined && value.length > schema.maxItems) return `has at most ${schema.maxItems} items`;
    if (schema.items) for (const item of value) { const why = fits(schema.items, item); if (why !== null) return why; }
  }
  return isObject(value) ? members(schema, value, schema.additionalProperties === false) : null;
}

/** Leaves out what is null: that is the same as not given. */
const given = (value: unknown): unknown => Array.isArray(value) ? value.map(given)
  : isObject(value) ? Object.fromEntries(Object.entries(value).filter(([, item]) => item !== null && item !== undefined).map(([name, item]) => [name, given(item)])) : value;

/** The parameters of a command once they are checked against commands.json (`check`), without what is null. */
export function checkParams(id: string, params: unknown = {}): Params {
  const command = findCommand(id);
  if (params === null || params === undefined) return {};
  if (!isObject(params)) throw new Error(`${command.id}: the parameters are a JSON object.`);
  const why = members(command.params, params, true);
  if (why !== null) throw new Error(`${command.id}: ${why}`);
  return given(params) as Params;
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

type Handler = (params: Params, doc: PaintDocument, ctx: Context & { render: Render }) => Result | Promise<Result>;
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
    if (!ctx.capture) throw new Error('document.preview needs the app for a PNG: there is no renderer here. Ask for format svg.');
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
  'image.logo': async ({ watermark }, doc, ctx) => {
    if (!ctx.logo) throw new Error('image.logo: the house style cannot be read here, without a window. Give it in the open app.');
    const png = await ctx.logo(watermark === true);
    if (!png) throw new Error('image.logo: the house style has no logo. The person chooses a house style with a logo in the app (House style).');
    if (doc.operations.length >= MAX_OBJECTS) throw new Error(`image.logo: a drawing holds at most ${MAX_OBJECTS} objects.`);
    const op = (watermark === true ? watermarkOperation : logoOperation)(png, doc);
    return changed('image.logo', await flatten({ ...doc, operations: [...doc.operations, op] }, ctx.render));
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

/** file.open with a kind: why this path is not of that kind, or null. The window and paint-cli (headless.rs) say the same. */
export function notOfKind(path: string, kind: unknown): string | null {
  if (kind !== 'project' || /\.ifcxb?$/i.test(path)) return null;
  return `file.open: kind is project, so path has to end in .ifcx or .ifcxb.`;
}

/** The commands this module carries out. The others are for the session (file.*, edit.*, document.select) or the window. */
export const moduleCommands: ReadonlySet<string> = new Set(Object.keys(handlers));

/**
 * Carries out a command of the module on `doc`, which stays as it is. Gives the new drawing when it changed, and what there
 * is to tell. Throws an Error in English that says what was wrong; then nothing changed.
 */
export async function apply(id: string, params: Params | undefined, doc: PaintDocument, ctx: Context): Promise<Result> {
  const command = findCommand(id), handler = handlers[id];
  if (!handler) throw new Error(`${id} is not a command of the module: the session or the window carries it out.`);
  const checked = checkParams(command.id, params);
  // Without a window there is no canvas: what needs pixels says so, and the rest works.
  const render: Render = ctx.render ?? (() => Promise.reject(new Error(`${id} needs the app: there is no renderer here.`)));
  return handler(checked, doc, { ...ctx, render });
}

// The program without a window (openaec_session::js::Script) bundles module.ts, which gives this file, with
// src/openaec-kit/bundle.mjs and calls create, open, write and run on the global `openaec`. The module keeps one drawing for
// it: the one in front. Files, tabs and undo are the session's. Pixels come from what the host gives with `provide`.
let current: PaintDocument = newDocument();
/** Where the parts of the drawing are in the file it came from, so they stay there. */
let placesInFile: Places = places;
let host: Context = {};

/** How many characters the lists below keep together, at most: what they keep stays small, also when each holds a photo. */
const KEPT_CHARACTERS = 100_000_000;
const charactersOf = (key: string, value: string | { text: string }) => key.length + (typeof value === 'string' ? value : value.text).length;
/** A few of the last ones, the oldest first, and the newest always: fewer when they are large (KEPT_CHARACTERS). */
function keep<T extends string | { text: string }>(list: Map<string, T>, key: string, value: T, most: number) {
  list.delete(key); list.set(key, value);
  let characters = 0;
  for (const [one, kept] of list) characters += charactersOf(one, kept);
  for (const [old, kept] of list) {
    if (list.size <= most && characters <= KEPT_CHARACTERS || old === key) break;
    list.delete(old); characters -= charactersOf(old, kept);
  }
}
/**
 * The picture of the whole. `inFile`: the one that came with the text the drawing in front was opened from (a file, or the
 * step the session went back to, after undo or in another tab), with the text of that drawing without it (plainOf). It is
 * of that drawing alone: a picture in a file can be old, so another drawing that looks the same, such as a new one, does
 * not get it. `rendered`: the last few made for a file, by what the drawing looks like, so that saving again renders
 * nothing. Only a write for a file renders (see write).
 */
let inFile: { plain: string; uri: string } | undefined;
const rendered = new Map<string, string>();
const look = (doc: PaintDocument) => JSON.stringify([doc.width, doc.height, doc.background, doc.operations]);
/**
 * The files that were opened and are no .ifcx (an .ifcxb, an image), by the text the session keeps of the drawing:
 * as long as the drawing is what came out of one, it is written as that file again, to the byte.
 */
const sources = new Map<string, { kind: string; text: string }>();
/** The kind of file that the drawing in front came from, when it is no .ifcx. */
let origin = '';
/** Set by the session of paint-cli (src-tauri/src/headless.rs) right before a write and an open: see run. */
let forFile = false, opening: string | undefined;
/** Puts back what was told for the next write and open as it is now: for when module.ts has to try once more. */
export function told(): () => void {
  const was = { forFile, opening };
  return () => { ({ forFile, opening } = was); };
}

/** What the host has: a renderer and the rest of the context. Without one, what needs pixels says it needs the app. */
export function provide(context: Partial<Context>): void {
  host = { ...host, ...context };
  inFile = undefined; rendered.clear();
}
/** The drawing in front. */
export const currentDocument = (): PaintDocument => current;
const noRenderer = (what: string): Render => () => Promise.reject(new Error(`${what} needs the app: there is no renderer here.`));
const render = (what: string) => host.render ?? noRenderer(what);

export function create(): void {
  current = newDocument();
  placesInFile = places;
  origin = '';
  inFile = undefined;
}

/** The .ifcx of the drawing without the picture of the whole: what is written without a renderer, and the key of `sources`. */
async function plainOf(drawing: PaintDocument, at: Places) {
  const doc = host.render ? await fixFills(drawing, host.render) : drawing, file = drawingIfcx(doc, '', at);
  return { doc, file, plain: JSON.stringify({ ...file, data: file.data.filter(node => node.path !== at.image) }) };
}
/** The bytes of a file as the session gives them: text, or `data:;base64,…` when it is not text. */
const bytesOf = (text: string) => text.startsWith('data:')
  ? bytesOfDataUrl(text) : new TextEncoder().encode(text);

/**
 * Takes the drawing out of a file: an .ifcx, an .ifcxb (as `data:;base64,…`), or an image when the host can decode one.
 * Throws when it is not understood; then nothing changed.
 */
export async function open(text: string, kind: string): Promise<void> {
  const name = opening;
  opening = undefined;
  if (kind !== 'ifcx' && kind !== 'ifcxb') return openImage(text, kind, name);
  const content = text.startsWith('data:') ? await textOfIfcx(bytesOf(text)) : text;
  const { doc, file } = await openProject(content, render('Opening a drawing with an unfinished fill'));
  // The picture in the file is that of this drawing, as the app takes it too (project.ts): saving it unchanged renders nothing.
  const uri = host.render ? file.uri : undefined;
  const plain = uri || kind === 'ifcxb' ? (await plainOf(doc, file.places)).plain : '';
  if (kind === 'ifcxb') keep(sources, plain, { kind, text }, 4);
  current = doc;
  placesInFile = file.places;
  inFile = uri ? { plain, uri } : undefined;
  if (kind === 'ifcxb') origin = kind;
}
/** An image as a new drawing of one image object, as the app opens one (App.tsx, openFile). */
async function openImage(text: string, kind: string, name?: string) {
  if (!host.decode) throw new Error(`Opening .${kind} needs the app; without one this module opens .ifcx and .ifcxb.`);
  const bytes = bytesOf(text);
  if (bytes.length > 64_000_000) throw new Error('File exceeds 64 MB');
  const image = await host.decode(bytes), { width, height } = image;
  // Named after its file, when the session says which (canvas.opening); otherwise as a new drawing is.
  const doc = withIds(documentSchema.parse({ ...newDocument(width, height, name?.trim().slice(0, 120) || undefined), background: 'transparent', retainVectors: current.retainVectors,
    operations: [{ type: 'image', data: image.data, sourceSize: { width, height } }] }));
  keep(sources, (await plainOf(doc, places)).plain, { kind, text }, 4);
  current = doc;
  placesInFile = places;
  inFile = undefined;
  origin = kind;
}

/**
 * The drawing as the text of an .ifcx. The same drawing gives the same text. The session writes after every step, for
 * undo, and only sometimes for a file: rendering the picture of the whole each time costs seconds for a photo. So the
 * text has the picture that came with the file while that is still right, and otherwise none. A write for a file
 * (canvas.forFile right before it) has the picture, made when needed. Without a renderer there is no picture: other
 * programs show the picture of before until the app saves it again.
 * Any other kind is the file the drawing was opened from, as long as it did not change: an image keeps no drawing.
 */
export async function write(kind: string): Promise<string> {
  const file = forFile;
  forFile = false;
  if (kind === 'ifcx') return ifcxText(current, placesInFile, file);
  const source = sources.get((await plainOf(current, placesInFile)).plain);
  if (source?.kind === kind) return source.text;
  const opened = origin === kind;
  if (kind === 'ifcxb') throw new Error(opened
    ? 'The drawing changed since it was opened from the .ifcxb. Save it as .ifcx with path; file.export writes an .ifcxb.'
    : 'Saving writes an .ifcx: give path a name that ends in .ifcx. file.export writes an .ifcxb.');
  throw new Error(opened
    ? `The drawing changed since it was opened from the .${kind}, and a .${kind} keeps no drawing. Save it as .ifcx with path, or write a .${kind} with file.export.`
    : `A .${kind} keeps no drawing. Save it as .ifcx with path${extensions[kind] ? `, or write a .${kind} with file.export` : ''}.`);
}
async function ifcxText(drawing: PaintDocument, at: Places, forFile: boolean): Promise<string> {
  const { doc, file, plain } = await plainOf(drawing, at);
  if (!host.render) return plain;
  let uri = inFile?.plain === plain ? inFile.uri : undefined;
  if (uri === undefined && forFile) { const key = look(doc); keep(rendered, key, uri = rendered.get(key) ?? (await host.render(doc)).toDataURL('image/png'), 3); }
  if (uri === undefined) return plain;
  return JSON.stringify({ ...file, data: file.data.map(node => node.path === at.image ? { ...node, attributes: { [rasterAttribute]: { ...(node.attributes as Record<string, object>)[rasterAttribute], uri } } } : node) });
}

/**
 * A command on the drawing in front; what it tells, or null. Three are for the session of paint-cli alone, and in no list:
 * canvas.new (see below), canvas.forFile (the next write is for a file) and canvas.opening (the name of the file it opens next).
 */
export async function run(id: string, params: Params): Promise<unknown> {
  if (id === 'canvas.new') return canvasNew(params);
  if (id === 'canvas.forFile') { forFile = true; return null; }
  if (id === 'canvas.opening') { opening = typeof params?.name === 'string' ? params.name : undefined; return null; }
  const { doc, value } = await apply(id, params, current, { ...host, capture: host.capture ?? captureWithHost(), write: host.write ?? writeWithHost });
  // Every object gets a name of its own, as in the app, so it keeps its place in the file.
  if (doc) current = withIds(doc);
  return value ?? null;
}

/**
 * file.new with sizes. The session makes a new drawing for file.new without its parameters; paint-cli sends them here, as
 * a command that makes a new document (newDocument). It is in no list: nobody can find or call it but the session.
 * The limits, defaults and messages are those of file.new, as in the app (App.tsx).
 */
function canvasNew(params: Params): null {
  const { name, width, height, background } = checkParams('file.new', params) as { name?: string; width?: number; height?: number; background?: string };
  if ((width ?? 1200) * (height ?? 800) > MAX_PIXELS) throw new Error('file.new: width × height is at most 8 megapixels (8,388,608 px).');
  current = withIds({ ...newDocument(width, height, name), background: background ?? '#ffffff' });
  placesInFile = places;
  origin = '';
  inFile = undefined;
  return null;
}

const dataUrl = (type: string, bytes: Uint8Array) => {
  let binary = '';
  for (let at = 0; at < bytes.length; at += 32_768) binary += String.fromCharCode(...bytes.subarray(at, at + 32_768));
  return `data:${type};base64,${btoa(binary)}`;
};
/** document.preview as PNG without a window: the drawing at the size asked for, encoded by the host. */
function captureWithHost(): Context['capture'] {
  const { render, encode } = host;
  if (!render || !encode) return undefined;
  return async (doc, width, height, type = 'image/png') => {
    const small = width === doc.width && height === doc.height ? doc : await transformDocument(doc, 'resize', render, { width, height });
    return dataUrl(type, await encode(await fixFills(small, render), type === 'image/jpeg' ? 'jpeg' : 'png'));
  };
}

/** file.export without a window: the files of the session (openaecHost). PNG, JPEG and WebP need a host that encodes. */
async function writeWithHost({ path, format, overwrite, doc }: { path: string; format: ExportFormat; overwrite: boolean; doc: PaintDocument }): Promise<string> {
  // In the SuperCloud workplace `openaecHost` is the host of the page around Paint (src/supercloud/host.ts): it cannot write files.
  const files = (globalThis as { openaecHost?: {
    writeText?: (path: string, kind: string, text: string, overwrite?: boolean) => string | Promise<string>;
    writeBytes?: (path: string, kind: string, bytes: Uint8Array, overwrite?: boolean) => string | Promise<string>;
  } }).openaecHost;
  const cannot = () => new Error('file.export: files cannot be written here.');
  if (typeof files?.writeText !== 'function') throw cannot();
  const writeBytes = async (bytes: Uint8Array) => { if (typeof files.writeBytes !== 'function') throw cannot(); return files.writeBytes(path, kind, bytes, overwrite); };
  // The session writes a file of the kind its extension says: .jpg is a JPEG as well.
  const extension = /\.([^./\\]+)$/.exec(path)?.[1].toLowerCase() ?? '', kind = extensions[extension] === format ? extension : format === 'jpeg' ? 'jpg' : format;
  if (format === 'svg') return files.writeText(path, kind, documentSvg(await fixFills(doc, render('file.export of a drawing with an unfinished fill'))), overwrite);
  if (format === 'ifcx') return files.writeText(path, kind, await ifcxText(doc, places, true), overwrite);
  if (format === 'ifcxb') return writeBytes(await ifcxbBytes(await ifcxText(doc, places, true)));
  if (!host.encode) throw new Error(`file.export as ${format} needs the app: ${host.render ? `nothing here encodes ${format}` : 'there is no renderer here'}. Export as svg, ifcx or ifcxb.`);
  return writeBytes(await host.encode(await fixFills(doc, render(`file.export as ${format}`)), format));
}
