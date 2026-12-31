/**
 * The `paint_*` tools for the assistant of OpenAEC SuperCloud (browser build only, `window.__OPDS_APP__`).
 *
 * The site sends a tool call through its bridge to `run(name, args)` in the frame of the app. The tools work on the
 * document of the editor through `PaintHost` (App.tsx): every change is one undo step, like an edit by hand. The image
 * commands are the ones of the ribbon. What they do to the drawing is the module of #22 (src/module/commands.ts), one implementation
 * for every way in; its English refusals become the codes of these tools. No network, no popups, no messages to other windows.
 * A refusal is an Error with a short code; a value is plain JSON.
 */
import { z } from 'zod';
import { colorSchema, documentSchema, newDocument, type Operation, type PaintDocument } from '../shared/document.js';
import type { Render } from './documentCommands.js';
import { apply, checkParams, MAX_CAPTURE_CHARS, type Params, type Result } from './module/commands.js';

export interface PaintHost {
  document(): PaintDocument;
  /** Replace the document as one undo step. */
  commit(next: PaintDocument): void;
  /** Undo the last step; false when there is none. */
  undo(): boolean;
  canUndo(): boolean;
  canRedo(): boolean;
  settings(): { tool: string; color: string; size: number; opacity: number; filled: boolean };
  busy(): boolean;
  render: Render;
  /** The rendered document scaled to width × height, as a PNG (default) or JPEG data URL. */
  capture(doc: PaintDocument, width: number, height: number, type?: 'image/png' | 'image/jpeg'): Promise<string>;
  /** The file from Docs that is open in the SuperCloud workplace, if any. */
  file?(): { naam: string; versie: string | number; alleenLezen: boolean; nietOpgeslagen: boolean } | null;
  /**
   * Save the drawing in Docs: without a name as a new version of the open file in its own format, with a name as a new
   * file. Only in the SuperCloud workplace; refusals are Errors with a short code.
   */
  exportToDocs?(request: { naam?: string; formaat?: ExportFormat }): Promise<ExportResult>;
}
export type ExportFormat = 'png' | 'jpeg' | 'webp' | 'svg' | 'ifcx';
/** A saved file (a conflict gives a copy under another name), or a download when the host had no place for it. */
export type ExportResult = { naam: string; versie: string | number; kopie: boolean } | { gedownload: string };
/** `bevestigen`: the tool changes the drawing, so the SuperCloud asks the user first (docs/supercloud-koppeling.md). */
export interface SiteAppToolDefinition { name: string; description: string; inputSchema: object; bevestigen?: true }
export interface SiteAppTools {
  tools(): string[];
  definitions(): Promise<SiteAppToolDefinition[]>;
  run(name: string, args?: Record<string, unknown>): Promise<unknown>;
}

const point = z.object({ x: z.number(), y: z.number() });
const index = z.number().int().min(0);
const shape = z.object({
  soort: z.enum(['rechthoek', 'ellips', 'lijn', 'tekst', 'penseel']),
  van: point.optional().describe('rechthoek, ellips, lijn: beginpunt'),
  naar: point.optional().describe('rechthoek, ellips, lijn: eindpunt'),
  op: point.optional().describe('tekst: linkerbovenhoek'),
  tekst: z.string().min(1).max(2000).optional(),
  punten: z.array(point).min(1).max(5000).optional().describe('penseel: de lijn door deze punten'),
  kleur: colorSchema.optional().describe('#RRGGBB; standaard de kleur van de app'),
  dikte: z.number().min(1).max(200).optional().describe('lijndikte of lettergrootte in px'),
  dekking: z.number().min(0).max(1).optional(),
  gevuld: z.boolean().optional(),
  lettertype: z.enum(['sans-serif', 'serif', 'monospace']).optional(),
  vet: z.boolean().optional(),
}).strict();

const schemas = {
  paint_stand: z.object({}).strict(),
  paint_lagen: z.object({ van: index.optional(), aantal: z.number().int().min(1).max(200).optional() }).strict(),
  paint_tekenen: z.object({ vormen: z.array(shape).min(1).max(50) }).strict(),
  paint_laag_wijzigen: z.object({
    index, kleur: colorSchema.optional(), dikte: z.number().min(1).max(200).optional(), dekking: z.number().min(0).max(1).optional(),
    gevuld: z.boolean().optional(), tekst: z.string().min(1).max(2000).optional(), verschuif: point.optional().describe('verplaatsing in px'),
  }).strict(),
  paint_laag_verwijderen: z.object({ indices: z.array(index).min(1).max(2000) }).strict(),
  paint_bijsnijden: z.object({ x: z.number(), y: z.number(), breedte: z.number().min(1), hoogte: z.number().min(1) }).strict(),
  paint_schalen: z.object({ breedte: z.number().int().min(1).max(4096), hoogte: z.number().int().min(1).max(4096) }).strict(),
  paint_draaien: z.object({ richting: z.enum(['rechts', 'links', 'horizontaal_spiegelen', 'verticaal_spiegelen']) }).strict(),
  paint_filter: z.object({
    soort: z.enum(['grijswaarden', 'negatief', 'sepia', 'aanpassen']),
    helderheid: z.number().min(-100).max(100).optional(), contrast: z.number().min(-100).max(100).optional(), verzadiging: z.number().min(0).max(200).optional(),
  }).strict(),
  paint_nieuw: z.object({
    breedte: z.number().int().min(1).max(4096), hoogte: z.number().int().min(1).max(4096), naam: z.string().trim().min(1).max(120).optional(),
    achtergrond: z.union([colorSchema, z.literal('transparent')]).optional(),
  }).strict(),
  paint_undo: z.object({}).strict(),
  paint_vastleggen: z.object({ maximaal: z.number().int().min(64).max(1024).optional().describe('langste zijde in px, standaard 256') }).strict(),
  paint_exporteren: z.object({
    naam: z.string().trim().min(1).max(120).optional().describe('een nieuw bestand met deze naam; zonder naam een nieuwe versie van het open bestand'),
    formaat: z.enum(['png', 'jpeg', 'webp', 'svg', 'ifcx']).optional().describe('alleen met een naam; standaard png, ifcx is het Paint-project'),
  }).strict(),
};
type ToolName = keyof typeof schemas;

const descriptions: Record<ToolName, string> = {
  paint_stand: 'Stand van de tekening: naam, afmetingen, achtergrond, aantal lagen, het actieve gereedschap met kleur en dikte, en of ongedaan maken kan.',
  paint_lagen: 'De lagen van onder naar boven (elke vorm, tekst of afbeelding is een laag) met index, soort, kleur, dikte en begrenzing in px.',
  paint_tekenen: 'Teken rechthoeken, ellipsen, lijnen, tekst of penseellijnen in px (oorsprong linksboven). Elke vorm wordt een nieuwe laag; alles samen is één stap om ongedaan te maken.',
  paint_laag_wijzigen: 'Wijzig een laag: kleur, dikte, dekking, gevuld, tekst, of verschuif hem. Eén stap om ongedaan te maken.',
  paint_laag_verwijderen: 'Verwijder lagen op index (zie paint_lagen). Eén stap om ongedaan te maken.',
  paint_bijsnijden: 'Snijd de afbeelding bij tot het gebied x, y, breedte, hoogte in px.',
  paint_schalen: 'Schaal de hele afbeelding naar breedte × hoogte px (maximaal 4096, samen maximaal 8 megapixel).',
  paint_draaien: 'Draai de afbeelding een kwartslag naar rechts of links, of spiegel hem horizontaal of verticaal.',
  paint_filter: 'Pas een filter toe op de hele afbeelding: grijswaarden, negatief, sepia, of aanpassen (helderheid en contrast -100..100, verzadiging 0..200, neutraal 100). Vormen en tekst blijven losse lagen.',
  paint_nieuw: 'Begin een nieuwe lege tekening (vervangt de huidige; ongedaan maken brengt hem terug). Achtergrond #RRGGBB of transparent, standaard wit.',
  paint_undo: 'Maak de laatste stap ongedaan, ook een stap van de gebruiker.',
  paint_vastleggen: 'Een kleine afbeelding van de tekening als data-URL (PNG, of JPEG als dat niet past; hoogstens 30.000 tekens), om te zien wat er staat.',
  paint_exporteren: 'Sla de tekening op in Docs. Zonder naam: een nieuwe versie van het open bestand, in zijn eigen formaat. Met naam: een nieuw bestand naast het open bestand, als PNG, JPEG, WebP, SVG of IFCX (het Paint-project); dat wordt het open bestand. Heeft iemand anders intussen een versie opgeslagen, dan komt er een kopie met een andere naam.',
};

/** The tools that only read; every other tool changes the drawing. */
const readOnlyTools: ToolName[] = ['paint_stand', 'paint_lagen', 'paint_vastleggen'];
/** The argument schemas and the read-only tools, for the API service (services/cloud-tools.ts). */
export type SiteAppToolName = ToolName;
export const siteAppToolSchemas = schemas;
export const siteAppReadOnlyTools: readonly SiteAppToolName[] = readOnlyTools;

export const siteAppToolDefinitions: SiteAppToolDefinition[] = (Object.keys(schemas) as ToolName[]).map(name => {
  const { $schema: _ignored, ...inputSchema } = z.toJSONSchema(schemas[name], { io: 'input' }) as Record<string, unknown>;
  return { name, description: descriptions[name], inputSchema, ...(readOnlyTools.includes(name) ? {} : { bevestigen: true as const }) };
});
const definitions = siteAppToolDefinitions;

const typeNames: Record<Operation['type'], string> = { brush: 'penseel', eraser: 'gum', fill: 'vulling', line: 'lijn', rectangle: 'rechthoek', ellipse: 'ellips', text: 'tekst', image: 'afbeelding' };
const tools: Record<string, string> = { ...typeNames, picker: 'pipet', crop: 'bijsnijden', select: 'selecteren' };
const kinds = { rechthoek: 'rectangle', ellips: 'ellipse', lijn: 'line', tekst: 'text', penseel: 'brush' } as const;
const turns: Record<z.infer<typeof schemas.paint_draaien>['richting'], [string, string]> = {
  rechts: ['image.rotate', 'right'], links: ['image.rotate', 'left'], horizontaal_spiegelen: ['image.flip', 'horizontal'], verticaal_spiegelen: ['image.flip', 'vertical'],
};
const filters = { grijswaarden: 'grayscale', negatief: 'invert', sepia: 'sepia', aanpassen: 'adjust' } as const;
/** The Dutch names of the fields, for the refusals that name one. */
const fields: Record<string, string> = { from: 'van', to: 'naar', at: 'op', text: 'tekst', points: 'punten', color: 'kleur', size: 'dikte', opacity: 'dekking', filled: 'gevuld' };
/** The contract keeps answers at about 30,000 characters; the capture gets smaller (and JPEG) until it fits. */
export { MAX_CAPTURE_CHARS };

function argumentError(error: z.ZodError): Error {
  const issue = error.issues[0];
  return new Error(`ongeldige_argumenten: ${issue.path.join('.') || 'argumenten'} ${issue.message}`);
}

/** A refusal of the module, in English, and what these tools have always said instead. */
type Codes = [RegExp, (found: RegExpExecArray) => string][];
const always: Codes = [[/the result is not a drawing the app can keep \(.*?: (.*)\)\.$/, found => `ongeldig_resultaat: ${found[1]}`]];
const message = (error: unknown) => error instanceof Error ? error.message : String(error);
const noLayer = (doc: PaintDocument): Codes => [[/there is no object (\d+);/, found => `laag_bestaat_niet: index ${found[1]}, er zijn ${doc.operations.length} lagen`]];
/** A coordinate beyond ±8192: the module names the field, these tools always named the place too (vormen.0.van.x, verschuif.x). */
const beyond = (bound: string, limit: string) => (point?: { x: number; y: number }, axis?: string) =>
  point !== undefined && (bound === 'most' ? point[axis as 'x' | 'y'] > Number(limit) : point[axis as 'x' | 'y'] < Number(limit));
function farShapes(shapes: Params[]): Codes {
  return [[/^draw\.shapes: shapes: (\w+): ([xy]) (is at (most|least) (-?\d+))\.$/, ([, field, axis, text, bound, limit]) => {
    const far = beyond(bound, limit);
    for (const [i, shape] of shapes.entries()) {
      const value = shape[field] as { x: number; y: number } | { x: number; y: number }[] | undefined;
      const j = Array.isArray(value) ? value.findIndex(point => far(point, axis)) : far(value, axis) ? 0 : -1;
      if (j >= 0) return `ongeldige_argumenten: vormen.${i}.${fields[field] ?? field}${Array.isArray(value) ? `.${j}` : ''}.${axis} ${text}`;
    }
    return `ongeldige_argumenten: vormen ${fields[field] ?? field}.${axis} ${text}`;
  }]];
}
const farMove: Codes = [[/^object\.update: move: ([xy]) (is at (?:most|least) -?\d+)\.$/, found => `ongeldige_argumenten: verschuif.${found[1]} ${found[2]}`]];

/** One layer of paint_lagen, from a line of object.list. */
function layer(row: Record<string, unknown>) {
  const line: Record<string, unknown> = { index: row.index, soort: typeNames[row.kind as Operation['type']] };
  if ('color' in row) line.kleur = row.color;
  if ('size' in row) { line.dikte = row.size; line.dekking = row.opacity; }
  if ('filled' in row) line.gevuld = row.filled;
  if ('text' in row) line.tekst = row.text;
  if ('points' in row) line.punten = row.points;
  const box = row.bounds as { x: number; y: number; width: number; height: number } | undefined;
  if (box) line.grenzen = { x: box.x, y: box.y, breedte: box.width, hoogte: box.height };
  return line;
}

/** A shape of paint_tekenen as draw.shapes takes it: only the fields of its kind, as this tool always ignored the others. */
function toShape(input: z.infer<typeof shape>): Params {
  const kind = kinds[input.soort], out: Params = { kind };
  const put = (name: string, value: unknown) => { if (value !== undefined) out[name] = value; };
  if (kind === 'text') { put('at', input.op); put('text', input.tekst); }
  else if (kind === 'brush') put('points', input.punten);
  else { put('from', input.van); put('to', input.naar); }
  put('color', input.kleur); put('size', input.dikte); put('opacity', input.dekking);
  if (kind === 'rectangle' || kind === 'ellipse') put('filled', input.gevuld);
  if (kind === 'text') { put('font', input.lettertype); put('bold', input.vet); }
  return out;
}

export function createSiteAppTools(host: PaintHost): SiteAppTools {
  /** A command of the module (src/module/commands.ts) on the drawing of the editor, with the style of its tool. */
  const command = async (id: string, params: Params, codes: Codes = []): Promise<Result> => {
    const dutch = (error: unknown) => { for (const [pattern, say] of [...codes, ...always]) { const found = pattern.exec(message(error)); if (found) return new Error(say(found)); } };
    try { checkParams(id, params); } catch (error) { throw dutch(error) ?? new Error(`ongeldige_argumenten: ${message(error)}`); }
    const doc = host.document(), settings = host.settings();
    try {
      return await apply(id, params, doc, {
        render: host.render, capture: (drawing, width, height, type) => host.capture(drawing, width, height, type),
        style: { color: settings.color, size: settings.size, opacity: settings.opacity, filled: settings.filled, font: 'sans-serif', bold: false },
      });
    } catch (error) {
      throw dutch(error) ?? error;
    }
  };
  const summary = async () => {
    const settings = host.settings(), inspected = (await command('document.inspect', {})).value as { name: string; width: number; height: number; background: string; keepObjects: boolean; objects: number };
    return {
      naam: inspected.name, breedte: inspected.width, hoogte: inspected.height, achtergrond: inspected.background, vectorenBewaren: inspected.keepObjects, lagen: inspected.objects,
      gereedschap: { soort: tools[settings.tool] ?? settings.tool, kleur: settings.color, dikte: settings.size, dekking: settings.opacity, gevuld: settings.filled },
      kanOngedaanMaken: host.canUndo(), kanOpnieuw: host.canRedo(),
      ...(host.file ? { bestand: host.file() } : {}),
    };
  };
  const save = (next: PaintDocument) => {
    const parsed = documentSchema.safeParse(next);
    if (!parsed.success) throw new Error(`ongeldig_resultaat: ${parsed.error.issues[0].message}`);
    host.commit(parsed.data);
    return summary();
  };
  /** A command that changes the drawing: its result is one undo step. */
  const change = async (id: string, params: Params, codes: Codes = []) => save((await command(id, params, codes)).doc!);
  const handlers: { [K in ToolName]: (args: z.infer<(typeof schemas)[K]>) => Promise<unknown> | unknown } = {
    paint_stand: summary,
    paint_lagen: async ({ van = 0, aantal = 50 }) => {
      const { total, objects } = (await command('object.list', { from: van, count: aantal })).value as { total: number; objects: Record<string, unknown>[] };
      return { totaal: total, van, lagen: objects.map(layer) };
    },
    paint_tekenen: ({ vormen }) => { const shapes = vormen.map(toShape); return change('draw.shapes', { shapes }, [...farShapes(shapes),
      [/shapes\[(\d+)\]\.(\w+) is missing;/, found => `ongeldige_argumenten: vormen.${found[1]}.${fields[found[2]] ?? found[2]} ontbreekt voor ${vormen[Number(found[1])].soort}`],
      [/^draw\.shapes: shapes\[(\d+)\]\.(\S*): (.*)$/, found => `ongeldige_argumenten: vormen.${found[1]}.${found[2]} ${found[3]}`],
      [/holds at most 2000 objects/, () => 'te_veel_lagen: maximaal 2000'],
    ]); },
    paint_laag_wijzigen: ({ index: i, kleur, dikte, dekking, gevuld, tekst, verschuif }) => {
      const doc = host.document();
      if (i >= doc.operations.length) throw new Error(`laag_bestaat_niet: index ${i}, er zijn ${doc.operations.length} lagen`);
      // Nothing to change: the drawing as it is, as one step, as this tool always did. The module refuses that.
      if ([kleur, dikte, dekking, gevuld, tekst, verschuif].every(value => value === undefined)) return save(doc);
      const params: Params = { index: i };
      for (const [name, value] of [['color', kleur], ['size', dikte], ['opacity', dekking], ['filled', gevuld], ['text', tekst], ['move', verschuif]] as const) if (value !== undefined) params[name] = value;
      return change('object.update', params, [...noLayer(doc), ...farMove,
        [/(\w+) does not go with object \d+/, found => `niet_voor_deze_laag: ${fields[found[1]] ?? found[1]} kan niet bij een ${typeNames[doc.operations[i].type]}`]]);
    },
    paint_laag_verwijderen: ({ indices }) => change('object.delete', { indices }, noLayer(host.document())),
    paint_bijsnijden: ({ x, y, breedte, hoogte }) => change('image.crop', { x, y, width: breedte, height: hoogte },
      [[/does not lie on the drawing/, () => 'buiten_afbeelding: het gebied valt niet op de afbeelding']]),
    paint_schalen: ({ breedte, hoogte }) => change('image.resize', { width: breedte, height: hoogte }, [[/at most 8 megapixels/, () => 'te_groot: maximaal 8 megapixel']]),
    paint_draaien: ({ richting }) => change(turns[richting][0], { direction: turns[richting][1] }),
    paint_filter: ({ soort, helderheid, contrast, verzadiging }) =>
      // The other filters ignore the corrections, as this tool always did; the module refuses them there.
      change('image.filter', soort === 'aanpassen' ? { kind: 'adjust', brightness: helderheid ?? 0, contrast: contrast ?? 0, saturation: verzadiging ?? 100 } : { kind: filters[soort] }),
    // A new drawing in the place of this one, as one undo step: the module has no command for that (file.new is a new tab).
    paint_nieuw: ({ breedte, hoogte, naam, achtergrond }) => {
      if (breedte * hoogte > 8_388_608) throw new Error('te_groot: maximaal 8 megapixel');
      const doc = host.document();
      return save({ ...newDocument(breedte, hoogte, naam ?? 'Untitled'), background: achtergrond ?? '#ffffff', retainVectors: doc.retainVectors });
    },
    paint_undo: () => {
      if (!host.undo()) throw new Error('niets_ongedaan_te_maken');
      return summary();
    },
    paint_vastleggen: async ({ maximaal = 256 }) => {
      const { image, width, height, original } = (await command('document.preview', { format: 'png', size: maximaal }, [[/no image of the drawing fits/, () => 'te_groot: de vastlegging past niet']])).value as
        { image: string; width: number; height: number; original: { width: number; height: number } };
      return { afbeelding: image, breedte: width, hoogte: height, origineel: { breedte: original.width, hoogte: original.height } };
    },
    // Saving in Docs belongs to the workplace of the SuperCloud, not to the module.
    paint_exporteren: ({ naam, formaat }) => {
      if (!host.exportToDocs) throw new Error('geen_docs: Paint is hier niet met Docs verbonden');
      if (formaat && !naam) throw new Error('ongeldige_argumenten: formaat alleen met een naam; een nieuwe versie houdt het formaat van het bestand');
      return host.exportToDocs({ naam, formaat });
    },
  };
  // One call at a time: a call reads the document the previous one left behind.
  let queue: Promise<unknown> = Promise.resolve();
  return {
    tools: () => definitions.map(def => def.name),
    definitions: async () => definitions,
    run(name, args = {}) {
      const call = queue.then(async () => {
        if (!Object.prototype.hasOwnProperty.call(schemas, name)) throw new Error('onbekende_tool');
        const parsed = schemas[name as ToolName].safeParse(args ?? {});
        if (!parsed.success) throw argumentError(parsed.error);
        if (host.busy() && name !== 'paint_stand') throw new Error('bezig: de app verwerkt nog een bewerking, probeer het zo opnieuw');
        return (handlers[name as ToolName] as (value: unknown) => unknown)(parsed.data);
      });
      queue = call.catch(() => undefined);
      return call;
    },
  };
}
