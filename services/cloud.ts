/**
 * Open Paint Studio as a stateless API service for an OpenAEC SuperCloud environment (issue #24).
 *
 *   GET  /v1/health        status and version (no key)
 *   GET  /v1/openapi.json  OpenAPI 3.1 (no key)
 *   GET  /v1/tools         the bewerkingen with their input schema
 *   POST /v1/tools/{naam}  run one, with its JSON input as the body
 *   POST /mcp              the same bewerkingen as MCP (Streamable HTTP, stateless, JSON responses)
 *
 * The service knows only SHA-256 digests of the permitted keys (API_KEY_SHA256 and OPENAEC_API_SLEUTELS, comma
 * separated). It has no users, keeps nothing between requests and writes nowhere: the result is the answer.
 * Run: `pnpm cloud` (HOST, default 0.0.0.0; PORT, default 8080).
 */
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from 'node:http';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { createMcpHandler, isLegacyRequest, Server, WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/server';
import { packageVersion } from '../shared/version.js';
import { ApiError, cloudToolDefinitions, cloudToolNames, openApiDocument, runsAlone, type CloudToolResult } from './cloud-tools.js';
import type { WorkerReply } from './cloud-worker.js';

/**
 * Options of {@link createCloudApi}. Everything has a default; tests pass their own.
 * - `keyDigests`: SHA-256 hex digests of the permitted bearer keys (array, or one comma-separated string). Default:
 *   API_KEY_SHA256 and OPENAEC_API_SLEUTELS together. None, or one that is not 64 hex characters: an Error (that never
 *   shows the value, which may be a key itself).
 * - `maxConcurrent`: requests that run a tool or MCP at the same time (default 2); one more gets a 503 with Retry-After: 1.
 *   A request runs its tools in a worker thread, one at a time, so at most this many workers run.
 * - `maxBodyBytes`: largest request body (default 2 MiB); larger gets a 413.
 * - `timeoutMs`: time per request (default 30 s); longer gets a 504, after the worker has been stopped.
 * - `log`: receives one record per request (method, path, status, time; never bodies or headers). Default: a JSON line on stdout.
 */
export interface CloudApiOptions {
  keyDigests?: string | readonly string[];
  maxConcurrent?: number;
  maxBodyBytes?: number;
  timeoutMs?: number;
  log?: (record: Record<string, unknown>) => void;
}

/** The permitted key digests from the environment: both variables mean the same; keys in either one are accepted. */
export const configuredKeyDigests = () => [process.env.API_KEY_SHA256, process.env.OPENAEC_API_SLEUTELS].filter(Boolean).join(',');

const remedies: Record<number, string> = {
  400: 'Stuur de invoer als één geldig JSON-document.',
  401: 'Stuur de header "Authorization: Bearer <sleutel>" met de sleutel die u van de beheerder kreeg.',
  403: 'Roep de dienst aan vanaf een server, niet vanuit een webpagina.',
  404: 'GET /v1/tools geeft de beschikbare bewerkingen.',
  405: 'Gebruik de methode uit de header Allow.',
  413: 'Stuur een kleinere tekening of afbeelding.',
  415: 'Stuur de header "Content-Type: application/json".',
  422: 'Corrigeer de invoer; GET /v1/tools geeft het invoerschema van elke bewerking.',
  503: 'Probeer het opnieuw na de tijd in Retry-After.',
  504: 'Stuur een kleinere tekening of afbeelding, of neem contact op met de beheerder.',
};

/** An error that is not an ApiError never reaches the caller with its own text: it can hold paths or input. */
function errorBody(error: unknown, requestId: string) {
  const known = error instanceof ApiError;
  return {
    error_code: known ? error.code : 'INTERNE_FOUT',
    melding: known ? error.message : 'De dienst kon het verzoek niet verwerken.',
    remedie: (known && (error.remedie || remedies[error.status])) || 'Neem contact op met de beheerder als dit blijft gebeuren, en noem de request_id.',
    request_id: requestId,
  };
}

function readBody(request: IncomingMessage, limit: number): Promise<Buffer> {
  const tooLarge = () => new ApiError(413, 'LICHAAM_TE_GROOT', `Het verzoek is groter dan ${limit} bytes.`);
  return new Promise((resolveBody, reject) => {
    // Answer without reading: Node discards the rest of the body after the answer, so the connection stays usable.
    if (Number(request.headers['content-length']) > limit) { request.resume(); return reject(tooLarge()); }
    let size = 0; const chunks: Buffer[] = [];
    const onData = (chunk: Buffer) => {
      size += chunk.length;
      if (size <= limit) { chunks.push(chunk); return; }
      // Keep the connection and drop the rest: breaking it off would lose the 413. requestTimeout bounds this.
      request.off('data', onData); chunks.length = 0; request.resume(); reject(tooLarge());
    };
    request.on('data', onData);
    request.once('error', () => reject(new ApiError(400, 'LICHAAM_ONLEESBAAR', 'De body van het verzoek kwam niet volledig aan.')));
    request.once('end', () => resolveBody(Buffer.concat(chunks)));
  });
}

function parseJson(bytes: Buffer): unknown {
  try { return JSON.parse(bytes.toString('utf8')); } catch { throw new ApiError(400, 'ONGELDIGE_JSON', 'De body is geen geldige JSON.'); }
}

function authorized(header: string | undefined, digests: Buffer[]) {
  const bearer = /^Bearer (\S+)$/i.exec(header ?? '');
  if (!bearer) return false;
  const digest = createHash('sha256').update(bearer[1]).digest();
  // Compare with every digest, so the time does not tell which one matched.
  return digests.reduce((found, expected) => timingSafeEqual(digest, expected) || found, false);
}

// Under tsx (pnpm cloud, tests) this file is services/cloud.ts and the worker is still TypeScript; the loader of tsx
// comes along through execArgv. Built, both are .js in dist-services.
const workerUrl = new URL(import.meta.url.endsWith('.ts') ? './cloud-worker.ts' : './cloud-worker.js', import.meta.url);
// The JavaScript heap of one call. Two of them and the service stay below 1 GB; canvas pixels are native memory
// outside this cap, bounded by the 8-megapixel limit of the tools.
const WORKER_LIMITS = { maxOldGenerationSizeMb: 320 };
const timedOut = () => new ApiError(504, 'TIJDSLIMIET', 'De bewerking duurde te lang.');
const internal = () => new ApiError(500, 'INTERNE_FOUT', 'De dienst kon het verzoek niet verwerken.');

/** Who may run: calls in order of arrival, side by side, but a call that needs much memory waits for the others and runs alone. */
class Turns {
  private readonly waiting: { alone: boolean; go: (done: () => void) => void }[] = [];
  private running = 0;
  private alone = false;

  /** Resolves when it is this call's turn, with the function that ends the turn. */
  take(alone: boolean) {
    return new Promise<() => void>(go => { this.waiting.push({ alone, go }); this.next(); });
  }

  private next() {
    while (this.waiting.length && !this.alone && !(this.waiting[0].alone && this.running)) {
      const { alone, go } = this.waiting.shift()!;
      this.running++; this.alone = alone;
      go(() => { this.running--; this.alone = false; this.next(); });
    }
  }
}

/**
 * The tool calls of one request: each in a fresh worker thread, one after another, so a request holds at most one
 * worker. A call settles once its worker has exited, so the slot is free when the caller gets the answer.
 */
class ToolRun {
  private worker: Worker | undefined;
  private stopped = false;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly turns: Turns) {}

  run(name: string, args: unknown): Promise<CloudToolResult> {
    const next = this.queue.then(async () => {
      const done = await this.turns.take(runsAlone(name, args));
      try { return await this.start(name, args); } finally { done(); }
    });
    this.queue = next.catch(() => {});
    return next;
  }

  /** Stops the running call (it gets a 504) and refuses later ones; resolves once the worker has exited. */
  async stop() {
    this.stopped = true;
    await this.worker?.terminate();
  }

  private start(name: string, args: unknown) {
    if (this.stopped) return Promise.reject(timedOut());
    if (!cloudToolNames.includes(name)) return Promise.reject(new ApiError(404, 'TOOL_ONBEKEND', 'Deze bewerking bestaat niet.'));
    return new Promise<CloudToolResult>((resolveCall, reject) => {
      let worker: Worker;
      // Copying the input to the worker fails only for input that is nested too deeply.
      try { worker = new Worker(workerUrl, { workerData: { name, args }, resourceLimits: WORKER_LIMITS }); }
      catch { return reject(new ApiError(422, 'TE_DIEP', 'De invoer is te diep genest.')); }
      this.worker = worker;
      let outcome: (() => void) | undefined;
      worker.once('message', (reply: WorkerReply) => {
        outcome ??= 'result' in reply ? () => resolveCall(reply.result)
          : () => reject(reply.error ? new ApiError(reply.error.status, reply.error.code, reply.error.melding, reply.error.remedie) : internal());
        void worker.terminate();
      });
      worker.once('error', (error: Error & { code?: string }) => {
        outcome ??= () => reject(error.code === 'ERR_WORKER_OUT_OF_MEMORY'
          ? new ApiError(422, 'TE_COMPLEX', 'De bewerking heeft meer geheugen nodig dan toegestaan.', 'Stuur een kleinere tekening of afbeelding.')
          : internal());
      });
      worker.once('exit', () => {
        this.worker = undefined;
        (outcome ?? (() => reject(this.stopped ? timedOut() : internal())))();
      });
    });
  }
}

/** The MCP server of one request: the same tools and the same code as POST /v1/tools/{naam}. */
function mcpServer(failed: (error: unknown) => Record<string, unknown>, run: ToolRun) {
  const server = new Server({ name: 'open-paint-studio', version: packageVersion }, { capabilities: { tools: {} } });
  server.setRequestHandler('tools/list', async () => ({ tools: cloudToolDefinitions.map(tool => ({ ...tool, inputSchema: { ...tool.inputSchema, type: 'object' as const } })) }));
  server.setRequestHandler('tools/call', async request => {
    try {
      const result = await run.run(request.params.name, request.params.arguments ?? {});
      return { content: [{ type: 'text' as const, text: JSON.stringify(result) }], structuredContent: result as unknown as Record<string, unknown> };
    } catch (error) {
      return { isError: true, content: [{ type: 'text' as const, text: JSON.stringify(failed(error)) }] };
    }
  });
  return server;
}

/** node:http → a web Request with the body already read. */
function webRequest(request: IncomingMessage, body: Buffer): Request {
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) {
    if (value === undefined) continue;
    for (const item of Array.isArray(value) ? value : [value]) headers.append(name, item);
  }
  return new Request(new URL(request.url ?? '/', 'http://localhost'), { method: request.method, headers, body: new Uint8Array(body) });
}

/** A web Response → node:http. */
async function sendWebResponse(response: Response, target: ServerResponse) {
  const headers: Record<string, string> = {};
  response.headers.forEach((value, name) => { headers[name] = value; });
  target.writeHead(response.status, headers);
  if (!response.body) { target.end(); return; }
  const reader = response.body.getReader();
  for (let part = await reader.read(); !part.done; part = await reader.read()) target.write(part.value);
  target.end();
}

/** Creates the service (not listening yet). See {@link CloudApiOptions}. */
export function createCloudApi({ keyDigests = configuredKeyDigests(), maxConcurrent = 2, maxBodyBytes = 2_097_152, timeoutMs = 30_000,
  log = record => console.log(JSON.stringify(record)) }: CloudApiOptions = {}): HttpServer {
  const listed = typeof keyDigests === 'string' ? keyDigests.split(/[\s,;]+/).filter(Boolean) : [...keyDigests];
  // Never show the value: someone may have filled in the key itself.
  if (!listed.length || listed.some(digest => !/^[a-f0-9]{64}$/i.test(digest))) {
    throw new Error('API_KEY_SHA256 or OPENAEC_API_SLEUTELS must hold the SHA-256 digests (64 hex characters, comma separated) of the permitted keys.');
  }
  if (!Number.isInteger(maxConcurrent) || maxConcurrent < 1 || !Number.isFinite(timeoutMs) || timeoutMs < 1 || !Number.isInteger(maxBodyBytes) || maxBodyBytes < 1) {
    throw new Error('Invalid limits for the API service.');
  }
  const digests = listed.map(digest => Buffer.from(digest, 'hex'));
  const knownPaths = new Set(['/v1/health', '/v1/openapi.json', '/v1/tools', '/mcp', ...cloudToolNames.map(name => `/v1/tools/${name}`)]);
  const apiDescription = openApiDocument(packageVersion);
  let inFlight = 0;
  const runs = new Set<ToolRun>(), turns = new Turns();

  /**
   * MCP: a 2025-era client gets a stateless transport with JSON responses, a 2026 client the modern handler. That one
   * answers with one JSON body too, as the tools send no notifications before their result.
   */
  async function serveMcp(request: Request, parsedBody: unknown, failed: (error: unknown) => Record<string, unknown>, run: ToolRun): Promise<Response> {
    if (await isLegacyRequest(request, parsedBody, { maxRequestBodySize: maxBodyBytes })) {
      const server = mcpServer(failed, run), transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      await server.connect(transport);
      try { return await transport.handleRequest(request, { parsedBody }); }
      finally { void transport.close().catch(() => {}); void server.close().catch(() => {}); }
    }
    const handler = createMcpHandler(() => mcpServer(failed, run), { legacy: 'reject', maxRequestBodySize: maxBodyBytes });
    try { return await handler.fetch(request, { parsedBody }); } finally { void handler.close().catch(() => {}); }
  }

  const server = createServer(async (request, response) => {
    const requestId = randomUUID(), started = Date.now();
    const path = new URL(request.url ?? '/', 'http://localhost').pathname;
    response.setHeader('Cache-Control', 'no-store'); response.setHeader('X-Content-Type-Options', 'nosniff'); response.setHeader('X-Request-Id', requestId);
    let errorCode: string | undefined;
    const failed = (error: unknown) => { const body = errorBody(error, requestId); errorCode = body.error_code; return body; };
    // An unknown path is text from the caller: it does not go into the log.
    response.once('finish', () => log({ requestId, method: request.method, path: knownPaths.has(path) ? path : '(onbekend)', status: response.statusCode, ms: Date.now() - started, ...(errorCode ? { errorCode } : {}) }));
    const reply = (status: number, body: unknown) => {
      if (response.headersSent) return; // the 504 went first
      const text = JSON.stringify(body);
      response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); response.end(text);
    };
    const allow = (methods: string) => { response.setHeader('Allow', methods); return new ApiError(405, 'METHODE_NIET_TOEGESTAAN', `Deze route kent alleen ${methods}.`); };
    try {
      if (path === '/v1/health' || path === '/v1/openapi.json') {
        if (request.method !== 'GET') throw allow('GET');
        return reply(200, path === '/v1/health' ? { status: 'ok', name: 'open-paint-studio', version: packageVersion, naam: 'open-paint-studio', versie: packageVersion } : apiDescription);
      }
      if (!authorized(request.headers.authorization, digests)) throw new ApiError(401, 'TOEGANG_GEWEIGERD', 'Een geldige sleutel is nodig.');
      if (request.headers.origin !== undefined) throw new ApiError(403, 'HERKOMST_GEWEIGERD', 'Aanroepen vanuit een browser zijn niet toegestaan.');
      const tool = /^\/v1\/tools\/([^/]+)$/.exec(path)?.[1];
      if (path === '/v1/tools') {
        if (request.method !== 'GET') throw allow('GET');
        return reply(200, { tools: cloudToolDefinitions });
      }
      if (tool === undefined && path !== '/mcp') throw new ApiError(404, 'ROUTE_ONBEKEND', 'Deze route bestaat niet.');
      if (request.method !== 'POST') throw allow('POST');
      if (tool !== undefined && !cloudToolNames.includes(tool)) throw new ApiError(404, 'TOOL_ONBEKEND', 'Deze bewerking bestaat niet.');
      if ((request.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase() !== 'application/json') throw new ApiError(415, 'GEEN_JSON', 'De body moet application/json zijn.');
      // Refuse before reading the body, so waiting requests take no memory.
      if (inFlight >= maxConcurrent) { response.setHeader('Retry-After', '1'); throw new ApiError(503, 'DIENST_BEZET', 'Alle plaatsen voor bewerkingen zijn bezet.'); }
      inFlight++;
      const run = new ToolRun(turns);
      runs.add(run);
      let released = false, expired = false, timer: NodeJS.Timeout | undefined;
      const release = () => { if (!released) { released = true; inFlight--; runs.delete(run); } };
      // Out of time: stop the worker, then free the slot and answer 504, so a caller that retries at once finds it free.
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => { expired = true; void run.stop().finally(() => { release(); reject(timedOut()); }); }, timeoutMs);
      });
      const work = (async () => {
        const body = await readBody(request, maxBodyBytes), payload = parseJson(body);
        if (tool !== undefined) return reply(200, await run.run(tool, payload));
        const answer = await serveMcp(webRequest(request, body), payload, failed, run);
        if (!expired) await sendWebResponse(answer, response);
      })();
      work.catch(() => {}).finally(() => { clearTimeout(timer); release(); });
      // Once expired, the 504 is the answer, whatever the work did.
      await Promise.race([work.then(() => expired ? timeout : undefined, error => { if (expired) return timeout; throw error; }), timeout]);
    } catch (error) {
      if (!response.headersSent) reply(error instanceof ApiError ? error.status : 500, failed(error));
      else if (!response.writableEnded) response.destroy();
    }
  });
  server.requestTimeout = 15_000; server.headersTimeout = 10_000;
  server.on('close', () => { for (const run of runs) void run.stop(); });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  let server: HttpServer;
  try { server = createCloudApi(); } catch (error) { console.error((error as Error).message); process.exit(1); }
  const port = Number(process.env.PORT || 8080), host = process.env.HOST || '0.0.0.0';
  if (!Number.isInteger(port) || port < 0 || port > 65535) { console.error('Invalid PORT'); process.exit(1); }
  server.on('error', error => { console.error(error.message); process.exitCode = 1; });
  server.listen(port, host, () => console.error(`Open Paint Studio API ${packageVersion}: http://${host}:${port}/v1/health`));
  const stop = () => { server.close(() => process.exit(0)); setTimeout(() => server.closeAllConnections(), 10_000).unref(); };
  process.on('SIGTERM', stop); process.on('SIGINT', stop);
}
