/**
 * The bewerkingen of the API service (services/cloud.ts): the `paint_*` tools of the app (src/siteAppTools.ts), run on
 * a drawing or image that comes with the request. Every call builds its own in-memory `PaintHost` and calls
 * `createSiteAppTools(host).run(name, args)`, the same code the editor runs for the assistant. Nothing is kept between
 * calls and nothing is written: the result goes back in the answer. Tools that save (paint_exporteren), undo or
 * capture are not offered.
 */
import { createHash } from 'node:crypto';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { z } from 'zod';
import { documentSchema, embeddedImage, newDocument, type PaintDocument } from '../shared/document.js';
import { documentSvg } from '../shared/svg.js';
import { fixFills, type Render, type RenderedCanvas } from '../src/documentCommands.js';
import { createSiteAppTools, siteAppReadOnlyTools, siteAppToolDefinitions, type PaintHost, type SiteAppToolName } from '../src/siteAppTools.js';
import { checkPng } from './png.js';
import { renderCanvas, renderPng } from './renderer.js';

/** A refusal with its HTTP status; `melding` is the message, `remedie` what the caller can do. */
export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, melding: string, readonly remedie?: string) { super(melding); }
}

/** The tools of the app that the service offers, plus paint_omzetten (only here). */
const appTools = ['paint_lagen', 'paint_tekenen', 'paint_schalen', 'paint_bijsnijden'] as const satisfies readonly SiteAppToolName[];
export const cloudToolNames: readonly string[] = [...appTools, 'paint_omzetten'];

/** Like the editor: what a new drawing gets when a shape has no color or size of its own. */
const settings = { tool: 'brush', color: '#1C1917', size: 8, opacity: 1, filled: false } as const;
const MAX_PIXELS = 8_388_608, MAX_SIDE = 4096, MAX_SOURCE_PIXELS = 32_000_000;
/** The images in one answer, as base64. The service holds an answer a few times over while it sends it. */
const MAX_ANSWER = 48_000_000;

const imageInputSchema = z.object({
  format: z.literal('png').describe('alleen png'),
  data: z.string().min(1).max(16_000_000).describe('de PNG als base64'),
  name: z.string().trim().min(1).max(120).optional().describe('bestandsnaam, voor de naam van het resultaat'),
}).strict();
const convertSchema = z.object({ formaat: z.enum(['png', 'svg']).describe('png: de afbeelding; svg: de vormen als vectoren') }).strict();

/** The formats of JSON Schema itself. zod adds its own (`starts_with` next to the pattern of a data URL); clients reject those. */
export const standardFormats: ReadonlySet<string> = new Set(['date-time', 'date', 'time', 'duration', 'email', 'idn-email', 'hostname', 'idn-hostname',
  'ipv4', 'ipv6', 'uri', 'uri-reference', 'iri', 'iri-reference', 'uuid', 'uri-template', 'json-pointer', 'relative-json-pointer', 'regex']);
function withoutOwnFormats(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutOwnFormats);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).filter(([key, item]) => !(key === 'format' && typeof item === 'string' && !standardFormats.has(item)))
    .map(([key, item]) => [key, withoutOwnFormats(item)]));
}
const jsonSchema = (schema: z.ZodType) => {
  const { $schema: _ignored, ...rest } = withoutOwnFormats(z.toJSONSchema(schema, { io: 'input' })) as Record<string, unknown>;
  return rest;
};
const drawingJsonSchema = { ...jsonSchema(documentSchema), description: 'Een Paint-tekening (openaec-paint, zoals in een .ifcx- of conceptbestand van de app).' };
const imageJsonSchema = { ...jsonSchema(imageInputSchema), description: 'Een afbeelding: { format: "png", data: "<base64>", name? }, hoogstens 32 megapixel; groter dan 8 megapixel wordt verkleind.' };
const inputNote = ' Geef de tekening mee als `tekening` (een Paint-tekening) of als `afbeelding` (PNG, base64).';
const outputNote = ' Het antwoord bevat de nieuwe `tekening`, of bij een afbeelding de nieuwe `afbeelding` (PNG).';

export interface CloudToolDefinition { name: string; description: string; inputSchema: Record<string, unknown> }

/**
 * A tool's own arguments plus `tekening` and `afbeelding`. Exactly one of the two is checked when the tool runs (422
 * TEKENING_OF_AFBEELDING): the schema has no top-level oneOf, which the Claude API refuses in a tool schema.
 */
function withSource(schema: Record<string, unknown>): Record<string, unknown> {
  const properties = { ...(schema.properties as Record<string, unknown> | undefined), tekening: drawingJsonSchema, afbeelding: imageJsonSchema };
  return { ...schema, type: 'object', properties, additionalProperties: false };
}

export const cloudToolDefinitions: CloudToolDefinition[] = [
  ...appTools.map(name => {
    const own = siteAppToolDefinitions.find(def => def.name === name)!;
    const changes = !siteAppReadOnlyTools.includes(name);
    return { name, description: own.description + inputNote + (changes ? outputNote : ''), inputSchema: withSource(own.inputSchema as Record<string, unknown>) };
  }),
  {
    name: 'paint_omzetten',
    description: 'Zet de tekening om naar een bestand: PNG (de afbeelding) of SVG (vormen en tekst als vectoren, afbeeldingen ingesloten). Het bestand staat in `bestand`.' + inputNote,
    inputSchema: withSource(jsonSchema(convertSchema)),
  },
];

/** A file in an answer: the bytes as base64, with their size and SHA-256. */
export interface CloudFile { format: 'png' | 'svg'; media_type: string; file_name: string; bytes: number; sha256: string; data: string }
export interface CloudToolResult { resultaat: unknown; tekening?: PaintDocument; afbeelding?: CloudFile; bestand?: CloudFile }

function fileOf(format: CloudFile['format'], bytes: Buffer, name: string): CloudFile {
  const base = name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').replace(/^[.\s]+|[.\s]+$/g, '') || 'tekening';
  return {
    format, media_type: format === 'png' ? 'image/png' : 'image/svg+xml', file_name: `${base}.${format}`,
    bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), data: bytes.toString('base64'),
  };
}

const render: Render = async doc => await renderCanvas(doc) as unknown as RenderedCanvas;

/** The host of one call: the drawing lives in a local variable; no undo, never busy, the editor's default settings. */
function cloudHost(start: PaintDocument) {
  let current = start;
  const host: PaintHost = {
    document: () => current,
    commit(next) { current = next; },
    undo: () => false,
    canUndo: () => false,
    canRedo: () => false,
    settings: () => ({ ...settings }),
    busy: () => false,
    render,
    // As the editor does: scaled, and on white for a JPEG.
    async capture(doc, width, height, type = 'image/png') {
      const rendered = await renderCanvas(doc), small = createCanvas(width, height), ctx = small.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      if (type === 'image/jpeg') { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, width, height); }
      ctx.drawImage(rendered, 0, 0, width, height);
      return type === 'image/jpeg' ? small.toDataURL('image/jpeg', 80) : small.toDataURL('image/png');
    },
  };
  return { host, current: () => current };
}

const remedies: Record<string, string> = {
  ongeldige_argumenten: 'Corrigeer de invoer; GET /v1/tools geeft het invoerschema van elke bewerking.',
  te_groot: 'Kies kleinere afmetingen: hoogstens 4096 px per zijde en samen 8 megapixel.',
  buiten_afbeelding: 'Kies een gebied dat op de afbeelding valt; de afmetingen staan in de tekening.',
  te_veel_lagen: 'Teken minder vormen: een tekening heeft hoogstens 2000 lagen.',
  laag_bestaat_niet: 'Vraag de lagen op met paint_lagen en kies een bestaande index.',
};

/** A refusal of the app's tools is an Error "code: text"; anything else is input the tools cannot handle. */
function toolError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  const message = error instanceof Error ? error.message : '';
  const coded = /^([a-z_]+)(?::\s*([\s\S]*))?$/.exec(message);
  if (coded && coded[1] === 'onbekende_tool') return new ApiError(404, 'TOOL_ONBEKEND', 'Deze bewerking bestaat niet.');
  if (coded) return new ApiError(422, coded[1].toUpperCase(), coded[2] || 'De bewerking weigert deze invoer.', remedies[coded[1]]);
  // The tools depend on their input alone. Their own text stays inside: it can hold input or code locations.
  return new ApiError(422, 'VERWERKING_MISLUKT', 'Deze invoer kan niet worden verwerkt; een deel ervan heeft een onverwachte vorm.',
    'Controleer de tekening of afbeelding, bijvoorbeeld door hem te openen in Open Paint Studio.');
}

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
/** A file path or file URL; `..` as part of a path. Free text (`tekst`) and the image data are not paths. */
const pathLike = (value: string) => /^(?:[a-zA-Z]:[\\/]|[\\/]|~[\\/]|file:)/i.test(value) || /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(value);
function refusePaths(value: unknown, depth = 0): void {
  if (depth > 32) throw new ApiError(422, 'TE_DIEP', 'De invoer is te diep genest.');
  if (typeof value === 'string') {
    if (pathLike(value)) throw new ApiError(422, 'PAD_NIET_TOEGESTAAN', 'Deze dienst leest en schrijft geen bestanden; een pad als argument wordt geweigerd.',
      'Stuur de tekening of afbeelding zelf mee in de body, als `tekening` of `afbeelding`.');
  } else if (Array.isArray(value)) value.forEach(item => refusePaths(item, depth + 1));
  else if (isObject(value)) for (const [key, item] of Object.entries(value)) if (key !== 'tekst') refusePaths(item, depth + 1);
}

function invalid(code: string, error: z.ZodError, what: string): ApiError {
  const issue = error.issues[0];
  return new ApiError(422, code, `${[what, ...issue.path].join('.')} ${issue.message}`, 'Corrigeer de invoer; GET /v1/tools geeft het invoerschema van elke bewerking.');
}

/** Like opening an image in the app (decodeFile): at most 4096 px a side and 8 megapixel, else scaled down; one image layer. */
async function imageDocument(input: unknown): Promise<PaintDocument> {
  const parsed = imageInputSchema.safeParse(input);
  if (!parsed.success) throw invalid('ONGELDIGE_AFBEELDING', parsed.error, 'afbeelding');
  const { data, name } = parsed.data;
  const notPng = () => new ApiError(422, 'GEEN_PNG', 'afbeelding.data is geen PNG-bestand in base64.', 'Stuur een PNG als base64 (zonder "data:"-voorvoegsel).');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw notPng();
  const bytes = Buffer.from(data, 'base64');
  // loadImage ends the whole process on a PNG that is cut off: every chunk is checked first.
  const original = await checkPng(bytes, { maxPixels: MAX_SOURCE_PIXELS });
  if ('problem' in original) throw notPng();
  if (original.width * original.height > MAX_SOURCE_PIXELS) throw new ApiError(422, 'TE_GROOT', 'De afbeelding is groter dan 32 megapixel.', 'Stuur een kleinere afbeelding.');
  let image;
  try { image = await loadImage(bytes); } catch { throw notPng(); }
  const scale = Math.min(1, MAX_SIDE / original.width, MAX_SIDE / original.height, Math.sqrt(MAX_PIXELS / (original.width * original.height)));
  const width = Math.max(1, Math.floor(original.width * scale)), height = Math.max(1, Math.floor(original.height * scale));
  const canvas = createCanvas(width, height);
  canvas.getContext('2d').drawImage(image, 0, 0, width, height);
  const doc = newDocument(width, height, (name ?? '').replace(/\.[^.]+$/, '').trim() || 'afbeelding');
  return documentSchema.parse({ ...doc, background: 'transparent',
    operations: [{ type: 'image', data: `data:image/png;base64,${canvas.toBuffer('image/png').toString('base64')}`, sourceSize: { width, height } }] });
}

/**
 * Whether a call may need too much memory to run next to another one in 1 GB. Measured, on top of an empty service, in
 * canvases of the drawing's size (32 MB at 8 megapixel): 4 to draw it, 12 with a fill that still has to flow, 18 when a
 * tool fixes such fills or cuts images; and up to 160 MB for the images themselves. The input is not checked yet.
 */
export function runsAlone(name: string, input: unknown): boolean {
  if (name === 'paint_lagen' || !isObject(input) || !isObject(input.tekening) || !Array.isArray(input.tekening.operations)) return false;
  const { width, height, operations } = input.tekening, layers = operations.filter(isObject);
  const flows = layers.some(op => op.type === 'fill' && !op.region), images = layers.some(op => op.type === 'image' || op.region);
  const fixes = name === 'paint_schalen' || name === 'paint_bijsnijden' || input.formaat === 'svg';
  const canvases = flows ? fixes ? 18 : 12 : images && name === 'paint_bijsnijden' ? 18 : 4;
  const pixels = Math.min(MAX_PIXELS, Math.max(Number(width) * Number(height), Number(input.breedte) * Number(input.hoogte) || 0));
  return canvases * pixels * 4 + (images ? 160 * 1_048_576 : 0) > 350 * 1_048_576;
}

/** Refuses an answer that does not fit in the memory of the service, such as many small images enlarged by a crop. */
function fits(result: CloudToolResult): CloudToolResult {
  const { tekening, afbeelding, bestand } = result;
  const size = tekening ? tekening.operations.reduce((sum, op) => sum + (embeddedImage(op, tekening)?.data.length ?? 0), 0) : (afbeelding ?? bestand)?.data.length ?? 0;
  if (size > MAX_ANSWER) throw new ApiError(422, 'TE_GROOT', 'Het resultaat is te groot om terug te sturen.', 'Stuur een kleinere tekening, of een met minder afbeeldingen.');
  return result;
}

/** The images in a drawing (image layers and fixed fills) must be complete PNGs, for the same reason as above. */
async function checkLayers(doc: PaintDocument) {
  for (const [i, op] of doc.operations.entries()) {
    const image = embeddedImage(op, doc);
    if (!image) continue;
    const png = await checkPng(Buffer.from(image.data.slice('data:image/png;base64,'.length), 'base64'), { maxPixels: MAX_PIXELS });
    if ('problem' in png) {
      throw new ApiError(422, 'GEEN_PNG', `tekening.operations.${i}.${op.type === 'image' ? 'data' : 'region.data'} is geen volledig PNG-bestand (${png.problem}).`,
        'Sla de tekening opnieuw op in Open Paint Studio, of laat deze laag weg.');
    }
  }
}

/**
 * What a changing tool says about the new drawing (naam, breedte, hoogte, achtergrond, vectorenBewaren, lagen), without
 * the state of an editor (gereedschap, kanOngedaanMaken, kanOpnieuw, bestand): the service has no editor.
 */
function drawingSummary(resultaat: unknown) {
  if (!isObject(resultaat)) return resultaat;
  const { gereedschap: _tool, kanOngedaanMaken: _undo, kanOpnieuw: _redo, bestand: _file, ...summary } = resultaat;
  return summary;
}

/**
 * Runs one tool on the drawing or image in `input`. Refusals are ApiErrors: 404 for an unknown tool, 422 for input
 * that is incomplete or that the tool refuses (`error_code` is the app's code in capitals, such as TE_GROOT).
 */
export async function runCloudTool(name: string, input: unknown): Promise<CloudToolResult> {
  if (!cloudToolNames.includes(name)) throw new ApiError(404, 'TOOL_ONBEKEND', 'Deze bewerking bestaat niet.');
  if (!isObject(input)) throw new ApiError(422, 'ONGELDIGE_INVOER', 'De invoer moet een JSON-object zijn.', 'Stuur de argumenten als één JSON-object.');
  const { tekening, afbeelding, ...args } = input;
  if ((tekening === undefined) === (afbeelding === undefined)) {
    throw new ApiError(422, 'TEKENING_OF_AFBEELDING', 'Geef precies één van `tekening` en `afbeelding` mee.', 'Stuur de tekening als `tekening`, of een PNG als `afbeelding`.');
  }
  refusePaths(args);
  if (isObject(afbeelding)) refusePaths(afbeelding.name);
  let start: PaintDocument;
  if (tekening !== undefined) {
    const parsed = documentSchema.safeParse(tekening);
    if (!parsed.success) throw invalid('ONGELDIGE_TEKENING', parsed.error, 'tekening');
    start = parsed.data;
    await checkLayers(start);
  } else start = await imageDocument(afbeelding);

  try {
    if (name === 'paint_omzetten') {
      const parsed = convertSchema.safeParse(args);
      if (!parsed.success) throw invalid('ONGELDIGE_ARGUMENTEN', parsed.error, 'argumenten');
      const { formaat } = parsed.data;
      // As the export of the app: SVG after the fills are fixed (App.tsx, encode).
      const bytes = formaat === 'svg' ? Buffer.from(documentSvg(await fixFills(start, render)), 'utf8') : await renderPng(start);
      return fits({ resultaat: { formaat, breedte: start.width, hoogte: start.height }, bestand: fileOf(formaat, bytes, start.name) });
    }
    const { host, current } = cloudHost(start);
    const resultaat = await createSiteAppTools(host).run(name, args);
    if (siteAppReadOnlyTools.includes(name as SiteAppToolName)) return { resultaat };
    const doc = current(), summary = drawingSummary(resultaat);
    return fits(tekening !== undefined ? { resultaat: summary, tekening: doc } : { resultaat: summary, afbeelding: fileOf('png', await renderPng(doc), doc.name) });
  } catch (error) {
    throw toolError(error);
  }
}

const errorSchema = {
  type: 'object', required: ['error_code', 'melding', 'remedie', 'request_id'], properties: {
    error_code: { type: 'string', description: 'Vaste code om op te handelen.' }, melding: { type: 'string', description: 'Wat er mis is.' },
    remedie: { type: 'string', description: 'Wat eraan te doen is.' }, request_id: { type: 'string', description: 'Dezelfde id als in het log en de header x-request-id.' },
  },
};
const fileSchema = {
  type: 'object', required: ['format', 'media_type', 'file_name', 'bytes', 'sha256', 'data'], properties: {
    format: { type: 'string', enum: ['png', 'svg'] }, media_type: { type: 'string' }, file_name: { type: 'string' },
    bytes: { type: 'integer', description: 'grootte in bytes' }, sha256: { type: 'string', description: 'SHA-256 van de bytes, hex' }, data: { type: 'string', description: 'de bytes als base64' },
  },
};
const resultSchema = {
  type: 'object', required: ['resultaat'], properties: {
    resultaat: { description: 'Wat de bewerking in de app teruggeeft; bij een bewerking die iets wijzigt zonder de stand van de editor: naam, breedte, hoogte, achtergrond, vectorenBewaren en lagen.' },
    tekening: { type: 'object', description: 'De nieuwe tekening, als de invoer een tekening was en de bewerking iets wijzigt.' },
    afbeelding: { $ref: '#/components/schemas/Bestand', description: 'De nieuwe afbeelding (PNG), als de invoer een afbeelding was en de bewerking iets wijzigt.' },
    bestand: { $ref: '#/components/schemas/Bestand', description: 'paint_omzetten: het bestand.' },
  },
};

/** OpenAPI 3.1, from the same definitions as GET /v1/tools and the MCP tools. */
export function openApiDocument(version: string) {
  const failure = (description: string) => ({ description, content: { 'application/json': { schema: { $ref: '#/components/schemas/Fout' } } } });
  const denied = { 401: failure('Geen of ongeldige sleutel'), 403: failure('Aanroep vanuit een browser (Origin) niet toegestaan') };
  const posted = { ...denied, 400: failure('De body is geen geldige JSON'), 413: failure('De body is groter dan de limiet'), 415: failure('De body is geen application/json') };
  const responses = {
    200: { description: 'Het resultaat', content: { 'application/json': { schema: { $ref: '#/components/schemas/Resultaat' } } } },
    ...posted, 404: failure('Onbekende bewerking'), 422: failure('Onvolledige of onjuiste invoer, of de bewerking weigert hem'),
    500: failure('De dienst faalde'), 503: failure('Bezet; probeer opnieuw na Retry-After'), 504: failure('De bewerking duurde te lang'),
  };
  return {
    openapi: '3.1.0',
    info: { title: 'Open Paint Studio API', version, description: 'Bewerkingen op een tekening of afbeelding die met het verzoek meekomt. De dienst bewaart niets.' },
    components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } }, schemas: { Fout: errorSchema, Bestand: fileSchema, Resultaat: resultSchema } },
    security: [{ bearer: [] }],
    paths: Object.fromEntries([
      ['/v1/health', { get: { security: [], responses: { 200: { description: 'Status en versie' } } } }],
      ['/v1/openapi.json', { get: { security: [], responses: { 200: { description: 'Dit document' } } } }],
      ['/v1/tools', { get: { responses: { 200: { description: 'De bewerkingen met hun invoerschema' }, ...denied } } }],
      ...cloudToolDefinitions.map(tool => ['/v1/tools/' + tool.name, { post: {
        operationId: tool.name, description: tool.description,
        requestBody: { required: true, content: { 'application/json': { schema: tool.inputSchema } } }, responses,
      } }]),
      ['/mcp', { post: {
        description: 'Dezelfde bewerkingen als MCP (Streamable HTTP, stateless, JSON-antwoorden). Een geweigerde aanroep is een 200 met isError en de fout als tekst.',
        responses: { 200: { description: 'MCP JSON-RPC-antwoord' }, 202: { description: 'MCP-notificatie aangenomen' }, ...posted, 503: failure('Bezet'), 504: failure('Te lang') },
      } }],
    ]),
  };
}
