// Contract, OpenAPI, parity and MCP tests of the API service (services/cloud.ts), all through HTTP on a real port.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';
import { request as httpRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { z } from 'zod';
import { newDocument, type PaintDocument } from '../shared/document.js';
import { documentSvg } from '../shared/svg.js';
import { packageVersion } from '../shared/version.js';
import { fixFills, type RenderedCanvas } from '../src/documentCommands.js';
import { createSiteAppTools, siteAppReadOnlyTools, siteAppToolSchemas, type PaintHost, type SiteAppToolName } from '../src/siteAppTools.js';
import { renderCanvas, renderPng } from '../services/renderer.js';
import { configuredKeyDigests, createCloudApi, type CloudApiOptions } from '../services/cloud.js';
import { ApiError, runCloudTool, runsAlone, standardFormats } from '../services/cloud-tools.js';

/** Every error code the tests expect, in one place: a rename in the service is a change here only. */
const codes = {
  noAccess: 'TOEGANG_GEWEIGERD',
  origin: 'HERKOMST_GEWEIGERD',
  unknownRoute: 'ROUTE_ONBEKEND',
  unknownTool: 'TOOL_ONBEKEND',
  method: 'METHODE_NIET_TOEGESTAAN',
  notJson: 'GEEN_JSON',
  badJson: 'ONGELDIGE_JSON',
  tooLarge: 'LICHAAM_TE_GROOT',
  busy: 'DIENST_BEZET',
  timeout: 'TIJDSLIMIET',
  invalidInput: 'ONGELDIGE_INVOER',
  drawingOrImage: 'TEKENING_OF_AFBEELDING',
  path: 'PAD_NIET_TOEGESTAAN',
  notPng: 'GEEN_PNG',
  invalidImage: 'ONGELDIGE_AFBEELDING',
  invalidDrawing: 'ONGELDIGE_TEKENING',
  invalidArguments: 'ONGELDIGE_ARGUMENTEN',
  outside: 'BUITEN_AFBEELDING',
  tooBig: 'TE_GROOT',
} as const;

const keys = ['proefsleutel-een-voor-de-cloudtests-0123456789', 'proefsleutel-twee-voor-de-cloudtests-9876543210'];
const sha256 = (text: string | Buffer) => createHash('sha256').update(text).digest('hex');
const digests = keys.map(key => sha256(key));
const auth = (key = keys[0]) => ({ authorization: `Bearer ${key}` });
const json = { 'content-type': 'application/json' };

type Logged = Record<string, unknown>;
async function start(options: CloudApiOptions = {}) {
  const logs: Logged[] = [];
  const server = createCloudApi({ keyDigests: digests, log: record => logs.push(record), ...options });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  return { server, logs, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}
async function stop(server: Server) {
  await new Promise(done => { server.close(done); server.closeAllConnections(); });
}

/** An error answer: JSON with a fixed code, a message, a remedy and the request id of the header. */
async function expectError(response: Response, status: number, code: string) {
  const text = await response.text();
  assert.equal(response.status, status, `${status} expected, got ${response.status}: ${text}`);
  assert.match(response.headers.get('content-type') ?? '', /^application\/json/);
  const body = JSON.parse(text) as Record<string, unknown>;
  assert.equal(body.error_code, code, text);
  assert.ok(typeof body.melding === 'string' && body.melding.length > 0, text);
  assert.ok(typeof body.remedie === 'string' && body.remedie.length > 0, text);
  assert.equal(body.request_id, response.headers.get('x-request-id'));
  return { body, text };
}

/** A small drawing with every kind of shape the tools make (no fills: those get a random id). */
function drawing(): PaintDocument {
  return {
    ...newDocument(64, 48, 'Proef'), id: 'tekening-1',
    operations: [
      { type: 'rectangle', id: 'r', from: { x: 4, y: 4 }, to: { x: 30, y: 20 }, filled: true, color: '#dc2626', size: 2, opacity: 1 },
      { type: 'ellipse', id: 'e', from: { x: 34, y: 6 }, to: { x: 60, y: 26 }, filled: false, color: '#2563eb', size: 3, opacity: 0.8 },
      { type: 'line', id: 'l', from: { x: 0, y: 47 }, to: { x: 63, y: 30 }, filled: false, color: '#16a34a', size: 4, opacity: 1 },
      { type: 'brush', id: 'b', points: [{ x: 10, y: 30 }, { x: 14, y: 36 }, { x: 20, y: 32 }], color: '#1c1917', size: 5, opacity: 1 },
      { type: 'text', id: 't', at: { x: 6, y: 34 }, text: 'Hoi', color: '#000000', size: 10, opacity: 1, fontFamily: 'sans-serif', bold: false },
    ],
  };
}
/** A PNG of width × height: red with a blue square, as base64. */
function png(width: number, height: number) {
  const canvas = createCanvas(width, height), ctx = canvas.getContext('2d');
  ctx.fillStyle = '#dc2626'; ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#2563eb'; ctx.fillRect(2, 2, Math.ceil(width / 3), Math.ceil(height / 3));
  return canvas.toBuffer('image/png').toString('base64');
}
const plain = <T,>(value: T): T => JSON.parse(JSON.stringify(value));

/** The in-memory host of the parity tests, as the editor would be for one call: its default settings, no undo. */
function localRun(start: PaintDocument, name: string, args: Record<string, unknown>) {
  let current = start;
  const host: PaintHost = {
    document: () => current,
    commit(next) { current = next; },
    undo: () => false, canUndo: () => false, canRedo: () => false,
    settings: () => ({ tool: 'brush', color: '#1C1917', size: 8, opacity: 1, filled: false }),
    busy: () => false,
    render: async doc => await renderCanvas(doc) as unknown as RenderedCanvas,
    capture: async () => { throw new Error('not used'); },
  };
  // The service gives the summary of a changed drawing without the state of the editor.
  const strip = (resultaat: unknown) => {
    if (siteAppReadOnlyTools.includes(name as SiteAppToolName)) return resultaat;
    const { gereedschap: _tool, kanOngedaanMaken: _undo, kanOpnieuw: _redo, bestand: _file, ...summary } = resultaat as Record<string, unknown>;
    return summary;
  };
  return createSiteAppTools(host).run(name, args).then(resultaat => ({ resultaat: strip(resultaat), tekening: current }));
}
/** The document the app makes when it opens a PNG (decodeFile), at its own size: one image layer, transparent. */
async function imageDoc(base64: string, name: string): Promise<PaintDocument> {
  const image = await loadImage(Buffer.from(base64, 'base64')), canvas = createCanvas(image.width, image.height);
  canvas.getContext('2d').drawImage(image, 0, 0, image.width, image.height);
  return { ...newDocument(image.width, image.height, name), background: 'transparent',
    operations: [{ type: 'image', data: `data:image/png;base64,${canvas.toBuffer('image/png').toString('base64')}`, sourceSize: { width: image.width, height: image.height } }] };
}
type CloudFile = { format: string; media_type: string; file_name: string; bytes: number; sha256: string; data: string };
function fileBytes(file: CloudFile, format: 'png' | 'svg') {
  assert.equal(file.format, format);
  assert.equal(file.media_type, format === 'png' ? 'image/png' : 'image/svg+xml');
  const bytes = Buffer.from(file.data, 'base64');
  assert.equal(bytes.length, file.bytes);
  assert.equal(sha256(bytes), file.sha256);
  return bytes;
}

describe('cloud API', () => {
  let base = '', server: Server, logs: Logged[] = [];
  before(async () => { ({ base, server, logs } = await start()); });
  after(() => stop(server));

  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(base + path, { method: 'POST', headers: { ...auth(), ...json, ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
  const tool = (name: string, body: unknown) => post(`/v1/tools/${name}`, body);
  async function ok(name: string, body: unknown) {
    const response = await tool(name, body), text = await response.text();
    assert.equal(response.status, 200, text);
    return JSON.parse(text) as { resultaat: unknown; tekening?: PaintDocument; afbeelding?: CloudFile; bestand?: CloudFile };
  }

  describe('contract', () => {
    test('health and openapi need no key; both are JSON and never cached', async () => {
      const health = await fetch(`${base}/v1/health`);
      assert.equal(health.status, 200);
      assert.match(health.headers.get('content-type') ?? '', /^application\/json/);
      assert.equal(health.headers.get('cache-control'), 'no-store');
      assert.ok(health.headers.get('x-request-id'));
      const body = await health.json() as Record<string, unknown>;
      assert.equal(body.status, 'ok');
      assert.equal(body.name, 'open-paint-studio');
      assert.equal(body.version, packageVersion);
      const openapi = await fetch(`${base}/v1/openapi.json`);
      assert.equal(openapi.status, 200);
      assert.match(openapi.headers.get('content-type') ?? '', /^application\/json/);
      // A browser may read these two: they hold nothing secret.
      assert.equal((await fetch(`${base}/v1/health`, { headers: { origin: 'https://example.test' } })).status, 200);
    });

    test('no key, a wrong key, the digest itself or another scheme: 401 on every other route', async () => {
      const routes: [string, string][] = [['GET', '/v1/tools'], ['POST', '/v1/tools/paint_lagen'], ['POST', '/v1/tools/paint_onbekend'], ['POST', '/mcp'], ['GET', '/mcp'], ['GET', '/'], ['GET', '/v1/onbekend']];
      const headers = [undefined, '', 'Bearer', 'Bearer verkeerde-sleutel', `Bearer ${digests[0]}`, `Bearer ${keys[0]}x`, `Basic ${keys[0]}`, keys[0], `Bearer ${keys[0]} ${keys[1]}`];
      for (const [method, path] of routes) for (const authorization of headers) {
        const response = await fetch(base + path, { method, headers: authorization === undefined ? {} : { authorization } });
        const { text } = await expectError(response, 401, codes.noAccess);
        assert.ok(!text.includes('verkeerde-sleutel') && !text.includes(digests[0]) && !text.includes(keys[0]), `${method} ${path}`);
      }
    });

    test('every permitted key works, and the scheme name is not case-sensitive', async () => {
      for (const key of keys) assert.equal((await fetch(`${base}/v1/tools`, { headers: auth(key) })).status, 200);
      assert.equal((await fetch(`${base}/v1/tools`, { headers: { authorization: `bearer ${keys[1]}` } })).status, 200);
    });

    test('a request from a browser (Origin) is refused with 403 after the key check', async () => {
      const origin = { origin: 'https://example.test' };
      await expectError(await fetch(`${base}/v1/tools`, { headers: { ...auth(), ...origin } }), 403, codes.origin);
      await expectError(await post('/v1/tools/paint_lagen', { tekening: drawing() }, origin), 403, codes.origin);
      await expectError(await post('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' }, origin), 403, codes.origin);
      await expectError(await fetch(`${base}/v1/tools`, { headers: origin }), 401, codes.noAccess);
    });

    test('unknown routes and tools are a 404; tools of the app that save or undo are not offered', async () => {
      await expectError(await fetch(`${base}/v1/onbekend`, { headers: auth() }), 404, codes.unknownRoute);
      await expectError(await post('/v1/onbekend', {}), 404, codes.unknownRoute);
      await expectError(await post('/v1/tools/', {}), 404, codes.unknownRoute);
      await expectError(await post('/v1/tools/paint_lagen/extra', {}), 404, codes.unknownRoute);
      for (const name of ['paint_onbekend', 'paint_exporteren', 'paint_undo', 'paint_vastleggen', 'paint_stand', '__proto__', 'constructor']) {
        await expectError(await tool(name, { tekening: drawing() }), 404, codes.unknownTool);
      }
    });

    test('a wrong method is a 405 with Allow', async () => {
      for (const [method, path, allow] of [['GET', '/mcp', 'POST'], ['DELETE', '/mcp', 'POST'], ['PUT', '/mcp', 'POST'], ['POST', '/v1/tools', 'GET'],
        ['GET', '/v1/tools/paint_lagen', 'POST'], ['DELETE', '/v1/tools/paint_schalen', 'POST'], ['POST', '/v1/health', 'GET'], ['POST', '/v1/openapi.json', 'GET']]) {
        const response = await fetch(base + path, { method, headers: auth() });
        assert.equal(response.headers.get('allow'), allow, `${method} ${path}`);
        await expectError(response, 405, codes.method);
      }
    });

    test('a body that is not application/json is a 415; a charset is fine', async () => {
      for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'application/jsonx']) {
        await expectError(await post('/v1/tools/paint_lagen', { tekening: drawing() }, { 'content-type': type }), 415, codes.notJson);
      }
      const missing = await fetch(`${base}/v1/tools/paint_lagen`, { method: 'POST', headers: auth(), body: new Blob([JSON.stringify({ tekening: drawing() })]) });
      await expectError(missing, 415, codes.notJson);
      await expectError(await post('/mcp', '{}', { 'content-type': 'text/plain' }), 415, codes.notJson);
      assert.equal((await post('/v1/tools/paint_lagen', { tekening: drawing() }, { 'content-type': 'Application/JSON; charset=utf-8' })).status, 200);
    });

    test('invalid JSON is a 400, on the tools and on /mcp', async () => {
      for (const body of ['', '{', '{"tekening":', 'geen json', '\u0000']) {
        await expectError(await post('/v1/tools/paint_lagen', body), 400, codes.badJson);
        await expectError(await post('/mcp', body), 400, codes.badJson);
      }
    });

    test('input that is not an object, or has both or neither of tekening and afbeelding, is a 422', async () => {
      for (const body of [null, [], 3, '"tekst"']) await expectError(await tool('paint_lagen', body), 422, codes.invalidInput);
      await expectError(await tool('paint_lagen', {}), 422, codes.drawingOrImage);
      await expectError(await tool('paint_schalen', { breedte: 10, hoogte: 10 }), 422, codes.drawingOrImage);
      await expectError(await tool('paint_lagen', { tekening: drawing(), afbeelding: { format: 'png', data: png(4, 4) } }), 422, codes.drawingOrImage);
    });

    test('arguments that look like a path are refused, and the path is not echoed', async () => {
      const paths = ['/etc/passwd', 'C:\\Windows\\win.ini', 'c:/temp/x.png', 'file:///etc/passwd', 'FILE:C:/x', '../geheim.png', 'map/../../x', '..\\x', '~/x.png', '\\\\server\\share\\x'];
      for (const path of paths) {
        const { text } = await expectError(await tool('paint_lagen', { bestand: path, tekening: drawing() }), 422, codes.path);
        assert.ok(!text.includes(path), path);
        await expectError(await tool('paint_tekenen', { vormen: [{ soort: 'lijn', van: { x: 1, y: 1 }, naar: { x: 9, y: 9 }, kleur: path }], tekening: drawing() }), 422, codes.path);
        await expectError(await tool('paint_schalen', { breedte: 8, hoogte: 8, afbeelding: { format: 'png', data: png(4, 4), name: path } }), 422, codes.path);
      }
      // Free text is not a path.
      const drawn = await ok('paint_tekenen', { vormen: [{ soort: 'tekst', op: { x: 1, y: 1 }, tekst: '/etc/passwd ../x' }], tekening: drawing() });
      assert.equal(drawn.tekening!.operations.at(-1)!.type, 'text');
    });

    test('an image that is not a PNG is refused', async () => {
      const gif = Buffer.from('GIF89a\u0001\u0000\u0001\u0000\u0000\u0000\u0000;').toString('base64');
      for (const data of [gif, `data:image/png;base64,${png(4, 4)}`, 'geen base64!', Buffer.from('kort').toString('base64')]) {
        await expectError(await tool('paint_schalen', { breedte: 8, hoogte: 8, afbeelding: { format: 'png', data } }), 422, codes.notPng);
      }
      for (const afbeelding of [{ format: 'jpeg', data: png(4, 4) }, { format: 'png' }, { format: 'png', data: '' }, { format: 'png', data: png(4, 4), pad: 'x' }, 'x', null]) {
        await expectError(await tool('paint_schalen', { breedte: 8, hoogte: 8, afbeelding }), 422, codes.invalidImage);
      }
    });

    // loadImage of @napi-rs/canvas ends the whole process (segmentation fault) on a PNG that is cut off after its header.
    /** A PNG of RGBA rows with every chunk complete and its CRC right, around the given IDAT data. */
    function pngWith(width: number, height: number, idat: Buffer) {
      const chunk = (type: string, data: Buffer) => {
        const length = Buffer.alloc(4), crc = Buffer.alloc(4), typed = Buffer.concat([Buffer.from(type, 'latin1'), data]);
        length.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(typed));
        return Buffer.concat([length, typed, crc]);
      };
      const header = Buffer.alloc(13);
      header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6;
      return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]).toString('base64');
    }

    // Checked on Windows here; the Linux binaries of @napi-rs/canvas get only valid PNGs, in the container smoke test of CI.
    test('a PNG with complete chunks but broken image data (zlib) is refused, and the service goes on', async () => {
      const packed = deflateSync(Buffer.alloc(16 * (1 + 16 * 4)));
      const scrambled = Buffer.from(packed); for (let i = 2; i < scrambled.length; i++) scrambled[i] ^= 0x5a;
      for (const idat of [scrambled, packed.subarray(0, packed.length - 6), Buffer.from('geen zlib')]) {
        const data = pngWith(16, 16, idat);
        await expectError(await tool('paint_schalen', { breedte: 8, hoogte: 8, afbeelding: { format: 'png', data } }), 422, codes.notPng);
        const tekening = { ...newDocument(16, 16, 'x'), operations: [{ type: 'image', data: `data:image/png;base64,${data}` }] };
        await expectError(await tool('paint_omzetten', { formaat: 'png', tekening }), 422, codes.notPng);
      }
      assert.equal((await fetch(`${base}/v1/health`)).status, 200);
    });

    test('an image over 32 megapixel is refused before it is decoded', async () => {
      // 6000 × 6000 = 36 megapixel; the image data is never read.
      const data = pngWith(6000, 6000, Buffer.from('niet gelezen'));
      const { body } = await expectError(await tool('paint_schalen', { breedte: 8, hoogte: 8, afbeelding: { format: 'png', data } }), 422, codes.tooBig);
      assert.match(String(body.melding), /32 megapixel/);
    });

    test('a PNG that is cut off is refused, as afbeelding and inside a tekening', async () => {
      const truncated = Buffer.from(png(16, 16), 'base64').subarray(0, 40).toString('base64');
      await expectError(await tool('paint_schalen', { breedte: 8, hoogte: 8, afbeelding: { format: 'png', data: truncated } }), 422, codes.notPng);
      const tekening = { ...newDocument(16, 16, 'x'), operations: [{ type: 'image', data: `data:image/png;base64,${truncated}` }] };
      const { body } = await expectError(await tool('paint_omzetten', { formaat: 'png', tekening }), 422, codes.notPng);
      assert.match(String(body.melding), /^tekening\.operations\.0\.data /);
      // The service is still there.
      assert.equal((await fetch(`${base}/v1/health`)).status, 200);
    });

    test('an invalid drawing is refused with the field in the message', async () => {
      const cases: [unknown, string][] = [
        [{}, 'tekening.format'], [{ ...drawing(), width: 0 }, 'tekening.width'], [{ ...drawing(), format: 'iets' }, 'tekening.format'],
        [{ ...drawing(), operations: [{ type: 'driehoek' }] }, 'tekening.operations.0'], [{ ...drawing(), width: 4096, height: 4096 }, 'tekening'], ['x', 'tekening'],
      ];
      for (const [tekening, field] of cases) {
        const { body } = await expectError(await tool('paint_lagen', { tekening }), 422, codes.invalidDrawing);
        assert.ok(String(body.melding).startsWith(field), `${body.melding} should name ${field}`);
      }
    });

    test('a refusal of the tool is a 422 with the code of the app', async () => {
      await expectError(await tool('paint_bijsnijden', { x: 500, y: 500, breedte: 10, hoogte: 10, tekening: drawing() }), 422, codes.outside);
      await expectError(await tool('paint_schalen', { breedte: 4096, hoogte: 4096, tekening: drawing() }), 422, codes.tooBig);
      await expectError(await tool('paint_schalen', { breedte: 0, hoogte: 10, tekening: drawing() }), 422, codes.invalidArguments);
      await expectError(await tool('paint_lagen', { extra: 1, tekening: drawing() }), 422, codes.invalidArguments);
      await expectError(await tool('paint_tekenen', { vormen: [{ soort: 'rechthoek', van: { x: 1, y: 1 } }], tekening: drawing() }), 422, codes.invalidArguments);
      await expectError(await tool('paint_omzetten', { formaat: 'gif', tekening: drawing() }), 422, codes.invalidArguments);
    });

    test('the log has one record per request, without keys, bodies or unknown paths', async () => {
      const secret = 'Geheime-klantnaam';
      await tool('paint_lagen', { tekening: { ...drawing(), name: secret } });
      await tool('paint_lagen', { tekening: { ...drawing(), name: secret, width: -1 } });
      await fetch(`${base}/v1/${keys[0]}?sleutel=${keys[0]}`, { headers: auth() });
      const text = JSON.stringify(logs);
      assert.ok(!text.includes(keys[0]) && !text.includes(secret) && !text.includes(digests[0]));
      assert.ok(logs.some(record => record.path === '(onbekend)' && record.status === 404));
      assert.ok(logs.some(record => record.path === '/v1/tools/paint_lagen' && record.errorCode === codes.invalidDrawing));
      for (const record of logs) assert.deepEqual(Object.keys(record).filter(key => !['requestId', 'method', 'path', 'status', 'ms', 'errorCode'].includes(key)), []);
    });
  });

  describe('OpenAPI', () => {
    test('a valid 3.x document: every tool of /v1/tools has a path with its input schema, every $ref resolves', async () => {
      const spec = await (await fetch(`${base}/v1/openapi.json`)).json() as {
        openapi: string; info: { title: string; version: string }; paths: Record<string, Record<string, { responses: Record<string, unknown>; requestBody?: { content: Record<string, { schema: unknown }> } }>>;
        components: { schemas: Record<string, { required?: string[] }>; securitySchemes: Record<string, { type: string; scheme: string }> };
      };
      const { tools } = await (await fetch(`${base}/v1/tools`, { headers: auth() })).json() as { tools: { name: string; description: string; inputSchema: Record<string, unknown> }[] };
      assert.match(spec.openapi, /^3\.\d+\.\d+$/);
      assert.equal(spec.info.version, packageVersion);
      assert.ok(spec.info.title);
      assert.deepEqual(spec.components.securitySchemes.bearer, { type: 'http', scheme: 'bearer' });
      for (const field of ['error_code', 'melding', 'remedie']) assert.ok(spec.components.schemas.Fout.required!.includes(field));
      assert.deepEqual(Object.keys(spec.paths).sort(), ['/mcp', '/v1/health', '/v1/openapi.json', '/v1/tools', ...tools.map(tool => `/v1/tools/${tool.name}`)].sort());
      for (const [path, item] of Object.entries(spec.paths)) for (const [method, operation] of Object.entries(item)) {
        assert.ok(['get', 'post'].includes(method), `${method} ${path}`);
        assert.ok(operation.responses && Object.keys(operation.responses).every(status => /^[1-5]\d\d$/.test(status)), `${method} ${path}`);
      }
      for (const tool of tools) {
        const operation = spec.paths[`/v1/tools/${tool.name}`].post;
        assert.deepEqual(operation.requestBody!.content['application/json'].schema, tool.inputSchema);
        for (const status of ['200', '401', '404', '413', '422', '503', '504']) assert.ok(operation.responses[status], `${tool.name} ${status}`);
      }
      const refs = JSON.stringify(spec).match(/"\$ref":"[^"]*"/g) ?? [];
      assert.ok(refs.length > 0);
      for (const ref of refs) {
        const target = /#\/components\/schemas\/([^"]+)/.exec(ref)?.[1];
        assert.ok(target && spec.components.schemas[target], ref);
      }
    });

    test('the input schemas are those of the app (siteAppToolSchemas), plus tekening and afbeelding', async () => {
      const { tools } = await (await fetch(`${base}/v1/tools`, { headers: auth() })).json() as { tools: { name: string; description: string; inputSchema: Record<string, unknown> }[] };
      assert.deepEqual(tools.map(tool => tool.name).sort(), ['paint_bijsnijden', 'paint_lagen', 'paint_omzetten', 'paint_schalen', 'paint_tekenen']);
      for (const tool of tools) {
        // No oneOf, anyOf or allOf at the top: the Claude API refuses those in a tool schema.
        for (const key of ['oneOf', 'anyOf', 'allOf']) assert.equal(tool.inputSchema[key], undefined, `${tool.name} ${key}`);
        const { properties, ...rest } = tool.inputSchema as { properties: Record<string, unknown>; [key: string]: unknown };
        const { tekening, afbeelding, ...own } = properties;
        assert.ok(tekening && afbeelding, tool.name);
        assert.equal(rest.type, 'object');
        assert.equal(rest.additionalProperties, false);
        assert.ok(tool.description.length > 20);
        if (tool.name === 'paint_omzetten') { assert.deepEqual(Object.keys(own), ['formaat']); continue; }
        const { $schema: _schema, ...expected } = z.toJSONSchema(siteAppToolSchemas[tool.name as SiteAppToolName], { io: 'input' }) as Record<string, unknown>;
        assert.deepEqual({ ...rest, properties: own }, { ...expected, properties: expected.properties ?? {} }, tool.name);
      }
    });
  });

  describe('parity with the tools of the app', () => {
    const cases: [string, Record<string, unknown>][] = [
      ['paint_lagen', {}],
      ['paint_lagen', { van: 1, aantal: 2 }],
      ['paint_tekenen', { vormen: [
        { soort: 'rechthoek', van: { x: 2, y: 2 }, naar: { x: 20, y: 12 }, kleur: '#7c3aed', dikte: 3, gevuld: true },
        { soort: 'ellips', van: { x: 30, y: 10 }, naar: { x: 50, y: 30 } },
        { soort: 'lijn', van: { x: 0, y: 0 }, naar: { x: 63, y: 47 }, dekking: 0.5 },
        { soort: 'tekst', op: { x: 4, y: 20 }, tekst: 'Scheur', lettertype: 'serif', vet: true },
        { soort: 'penseel', punten: [{ x: 5, y: 40 }, { x: 15, y: 44 }] },
      ] }],
      ['paint_schalen', { breedte: 32, hoogte: 20 }],
      ['paint_bijsnijden', { x: 8, y: 4, breedte: 40, hoogte: 30 }],
      ['paint_bijsnijden', { x: -10, y: -10, breedte: 30, hoogte: 30 }],
    ];
    for (const [name, args] of cases) {
      test(`${name} ${JSON.stringify(args).slice(0, 60)} on a drawing`, async () => {
        const expected = await localRun(drawing(), name, args);
        const answer = await ok(name, { ...args, tekening: drawing() });
        assert.deepEqual(answer.resultaat, plain(expected.resultaat));
        if (siteAppReadOnlyTools.includes(name as SiteAppToolName)) assert.deepEqual(Object.keys(answer), ['resultaat']);
        else {
          assert.deepEqual(answer.tekening, plain(expected.tekening));
          assert.deepEqual(Object.keys(answer.resultaat as object), ['naam', 'breedte', 'hoogte', 'achtergrond', 'vectorenBewaren', 'lagen']);
        }
        assert.equal(answer.afbeelding, undefined);
      });
    }

    test('paint_schalen, paint_tekenen and paint_lagen on a PNG give a PNG of the new drawing', async () => {
      const data = png(30, 20), start = await imageDoc(data, 'gevel');
      for (const [name, args] of cases) {
        const expected = await localRun(start, name, args);
        const answer = await ok(name, { ...args, afbeelding: { format: 'png', data, name: 'gevel.png' } });
        assert.deepEqual(answer.resultaat, plain(expected.resultaat), name);
        assert.equal(answer.tekening, undefined);
        if (siteAppReadOnlyTools.includes(name as SiteAppToolName)) { assert.equal(answer.afbeelding, undefined); continue; }
        const bytes = fileBytes(answer.afbeelding!, 'png');
        assert.equal(answer.afbeelding!.file_name, 'gevel.png');
        const image = await loadImage(bytes);
        assert.deepEqual([image.width, image.height], [expected.tekening.width, expected.tekening.height], name);
        assert.equal(sha256(bytes), sha256(await renderPng(expected.tekening)), name);
      }
    });

    test('paint_omzetten: PNG as the app renders it, SVG as the app exports it', async () => {
      const png = await ok('paint_omzetten', { formaat: 'png', tekening: drawing() });
      assert.deepEqual(png.resultaat, { formaat: 'png', breedte: 64, hoogte: 48 });
      assert.equal(png.tekening, undefined);
      const bytes = fileBytes(png.bestand!, 'png');
      assert.equal(png.bestand!.file_name, 'Proef.png');
      const image = await loadImage(bytes);
      assert.deepEqual([image.width, image.height], [64, 48]);
      assert.equal(sha256(bytes), sha256(await renderPng(drawing())));

      const svg = await ok('paint_omzetten', { formaat: 'svg', tekening: drawing() });
      assert.deepEqual(svg.resultaat, { formaat: 'svg', breedte: 64, hoogte: 48 });
      const text = fileBytes(svg.bestand!, 'svg').toString('utf8');
      assert.ok(text.startsWith('<svg'), text.slice(0, 40));
      assert.equal(svg.bestand!.file_name, 'Proef.svg');
      assert.equal(text, documentSvg(await fixFills(drawing(), async doc => await renderCanvas(doc) as unknown as RenderedCanvas)));
    });

    test('paint_omzetten on a large PNG: scaled down to 8 megapixel, like opening it in the app', async () => {
      const canvas = createCanvas(4096, 2100);
      canvas.getContext('2d').fillRect(0, 0, 10, 10);
      const data = canvas.toBuffer('image/png').toString('base64');
      const answer = await ok('paint_omzetten', { formaat: 'png', afbeelding: { format: 'png', data, name: 'groot.png' } });
      const { breedte, hoogte } = answer.resultaat as { breedte: number; hoogte: number };
      assert.ok(breedte * hoogte <= 8_388_608 && breedte <= 4096 && Math.abs(breedte / hoogte - 4096 / 2100) < 0.01, `${breedte} × ${hoogte}`);
      const image = await loadImage(fileBytes(answer.bestand!, 'png'));
      assert.deepEqual([image.width, image.height], [breedte, hoogte]);
    });
  });

  describe('MCP', () => {
    type ToolResult = { isError?: boolean; content: { type: string; text: string }[]; structuredContent?: unknown };
    for (const era of ['legacy', 'modern'] as const) {
      test(`an MCP client of the ${era} era: initialize, tools/list and tools/call`, async () => {
        const client = new Client({ name: 'cloud-test', version: '1.0.0' }, era === 'modern' ? { versionNegotiation: { mode: 'auto' } } : {});
        const transport = new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: auth(keys[1]) } });
        try {
          await client.connect(transport);
          assert.equal(client.getProtocolEra(), era);
          assert.equal(client.getServerVersion()?.name, 'open-paint-studio');
          const { tools: rest } = await (await fetch(`${base}/v1/tools`, { headers: auth() })).json() as { tools: { name: string; inputSchema: Record<string, unknown> }[] };
          const listed = await client.listTools();
          assert.deepEqual(listed.tools.map(tool => tool.name).sort(), rest.map(tool => tool.name).sort());
          for (const tool of listed.tools) assert.deepEqual(tool.inputSchema, rest.find(item => item.name === tool.name)!.inputSchema);

          const args = { vormen: [{ soort: 'rechthoek', van: { x: 1, y: 1 }, naar: { x: 9, y: 9 } }], tekening: drawing() };
          const result = await client.callTool({ name: 'paint_tekenen', arguments: args }) as ToolResult;
          assert.ok(!result.isError, JSON.stringify(result).slice(0, 300));
          const viaRest = await ok('paint_tekenen', args);
          assert.deepEqual(JSON.parse(result.content[0].text), viaRest);
          assert.deepEqual(result.structuredContent, viaRest);

          const refused = await client.callTool({ name: 'paint_bijsnijden', arguments: { x: 900, y: 900, breedte: 5, hoogte: 5, tekening: drawing() } }) as ToolResult;
          assert.equal(refused.isError, true);
          const error = JSON.parse(refused.content[0].text) as Record<string, string>;
          assert.equal(error.error_code, codes.outside);
          assert.ok(error.melding && error.remedie && error.request_id);

          const unknown = await client.callTool({ name: 'paint_exporteren', arguments: { tekening: drawing() } }) as ToolResult;
          assert.equal(unknown.isError, true);
          assert.equal((JSON.parse(unknown.content[0].text) as Record<string, string>).error_code, codes.unknownTool);
        } finally {
          await client.close();
        }
      });
    }

    test('no schema has a format outside JSON Schema (zod adds starts_with), in /v1/tools, OpenAPI or MCP', async () => {
      const formats = (value: unknown, found: string[] = []): string[] => {
        if (Array.isArray(value)) value.forEach(item => formats(item, found));
        else if (value && typeof value === 'object') {
          for (const [key, item] of Object.entries(value)) {
            if (key === 'format' && typeof item === 'string') found.push(item);
            else formats(item, found);
          }
        }
        return found;
      };
      const rest = await (await fetch(`${base}/v1/tools`, { headers: auth() })).json();
      const openapi = await (await fetch(`${base}/v1/openapi.json`)).json();
      const mcp = await (await post('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' }, { accept: 'application/json, text/event-stream' })).json();
      for (const [where, value] of [['/v1/tools', rest], ['openapi', openapi], ['mcp', mcp]] as const) {
        assert.deepEqual(formats(value).filter(format => !standardFormats.has(format)), [], where);
      }
      // The data URL of a layer keeps its pattern.
      assert.ok(JSON.stringify(rest).includes('"pattern":"^data:image'));
    });

    test('plain JSON-RPC: initialize and tools/list in one JSON answer each, without a session', async () => {
      const rpc = (body: unknown) => post('/mcp', body, { accept: 'application/json, text/event-stream' });
      const init = await rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'curl', version: '1' } } });
      assert.equal(init.status, 200);
      assert.match(init.headers.get('content-type') ?? '', /^application\/json/);
      assert.equal(init.headers.get('mcp-session-id'), null);
      const { result } = await init.json() as { result: { serverInfo: { name: string }; capabilities: { tools?: unknown } } };
      assert.equal(result.serverInfo.name, 'open-paint-studio');
      assert.ok(result.capabilities.tools);
      const list = await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
      assert.equal(list.status, 200);
      const listed = await list.json() as { result: { tools: { name: string }[] } };
      assert.equal(listed.result.tools.length, 5);
    });
  });
});

describe('limits', () => {
  // A drawing that takes a while to render: a few hundred long brush strokes on a large canvas.
  function slowDrawing(): PaintDocument {
    const operations = Array.from({ length: 300 }, (_, i) => ({ type: 'brush' as const, color: '#1c1917', size: 40, opacity: 0.5,
      points: Array.from({ length: 200 }, (_, j) => ({ x: (j * 37 + i * 13) % 2000, y: (j * 53 + i * 7) % 2000 })) }));
    return { ...newDocument(2000, 2000, 'Traag'), operations };
  }
  const slowCall = (base: string) => fetch(`${base}/v1/tools/paint_omzetten`, { method: 'POST', headers: { ...auth(), ...json }, body: JSON.stringify({ formaat: 'png', tekening: slowDrawing() }) });

  test('a body over the limit is a 413, with a stated length and streamed, and the service goes on', async () => {
    const { server, base } = await start({ maxBodyBytes: 4096 });
    try {
      const streamed = () => new ReadableStream<Uint8Array>({ start(controller) { for (let i = 0; i < 16; i++) controller.enqueue(new Uint8Array(1024).fill(32)); controller.close(); } });
      for (const path of ['/v1/tools/paint_lagen', '/mcp']) {
        for (const body of [' '.repeat(4097), ' '.repeat(1_000_000)]) {
          await expectError(await fetch(base + path, { method: 'POST', headers: { ...auth(), ...json }, body }), 413, codes.tooLarge);
        }
        const response = await fetch(base + path, { method: 'POST', headers: { ...auth(), ...json }, body: streamed(), duplex: 'half' } as RequestInit);
        await expectError(response, 413, codes.tooLarge);
      }
      // Exactly at the limit is fine.
      const body = JSON.stringify({ tekening: newDocument(8, 8, 'x') });
      const response = await fetch(`${base}/v1/tools/paint_lagen`, { method: 'POST', headers: { ...auth(), ...json }, body: body + ' '.repeat(4096 - Buffer.byteLength(body)) });
      assert.equal(response.status, 200);
    } finally { await stop(server); }
  });

  test('a stated length over the limit is answered without waiting for the body', async () => {
    const { server, base } = await start({ maxBodyBytes: 4096 });
    try {
      const { port } = new URL(base);
      const status = await new Promise<number>((done, fail) => {
        const request = httpRequest({ host: '127.0.0.1', port, method: 'POST', path: '/v1/tools/paint_lagen', headers: { ...auth(), ...json, 'content-length': '10000000' } }, response => { response.resume(); done(response.statusCode ?? 0); request.destroy(); });
        request.on('error', fail);
        request.write('{"tekening":');
      });
      assert.equal(status, 413);
    } finally { await stop(server); }
  });

  test('the default limit is 2 MiB', async () => {
    const { server, base } = await start();
    try {
      await expectError(await fetch(`${base}/v1/tools/paint_lagen`, { method: 'POST', headers: { ...auth(), ...json }, body: ' '.repeat(2 * 1024 * 1024 + 1) }), 413, codes.tooLarge);
    } finally { await stop(server); }
  });

  /** A call whose body arrives in two parts: the second only when `finish` is called. */
  function halfSent(base: string, body: string) {
    const { port } = new URL(base);
    let finish = () => {};
    const answer = new Promise<{ status: number; headers: Record<string, unknown>; text: string }>((done, fail) => {
      const request = httpRequest({ host: '127.0.0.1', port, method: 'POST', path: '/v1/tools/paint_lagen', headers: { ...auth(), ...json, 'content-length': String(Buffer.byteLength(body)) } }, response => {
        const parts: Buffer[] = [];
        response.on('data', part => parts.push(part));
        response.on('end', () => { done({ status: response.statusCode ?? 0, headers: response.headers, text: Buffer.concat(parts).toString('utf8') }); request.destroy(); });
      });
      request.on('error', fail);
      request.write(body.slice(0, 10));
      finish = () => request.end(body.slice(10));
    });
    return { answer, finish: () => finish() };
  }

  test('a call that is still sending its body holds its place: the next one gets a 503 with Retry-After', async () => {
    const { server, base } = await start({ maxConcurrent: 1 });
    try {
      const first = halfSent(base, JSON.stringify({ tekening: drawing() }));
      await new Promise(done => setTimeout(done, 100));
      const refused = await fetch(`${base}/v1/tools/paint_lagen`, { method: 'POST', headers: { ...auth(), ...json }, body: JSON.stringify({ tekening: drawing() }) });
      assert.equal(refused.headers.get('retry-after'), '1');
      await expectError(refused, 503, codes.busy);
      // Also on /mcp, which shares the places.
      await expectError(await fetch(`${base}/mcp`, { method: 'POST', headers: { ...auth(), ...json }, body: '{}' }), 503, codes.busy);
      first.finish();
      assert.equal((await first.answer).status, 200);
      // The place is free again.
      assert.equal((await fetch(`${base}/v1/tools/paint_lagen`, { method: 'POST', headers: { ...auth(), ...json }, body: JSON.stringify({ tekening: drawing() }) })).status, 200);
    } finally { await stop(server); }
  });

  test('a call that is not done within timeoutMs, here while sending its body, is a 504', async () => {
    const { server, base } = await start({ timeoutMs: 50 });
    try {
      const { answer } = halfSent(base, JSON.stringify({ tekening: drawing() }));
      const { status, text } = await answer;
      assert.equal(status, 504, text);
      assert.equal(JSON.parse(text).error_code, codes.timeout);
    } finally { await stop(server); }
  });

  // A tool renders in its own worker thread, so the service goes on reading requests and counting the time meanwhile.
  test('with one place, two slow calls at the same time: one gets a 503 with Retry-After', async () => {
    const { server, base } = await start({ maxConcurrent: 1 });
    try {
      const responses = await Promise.all([slowCall(base), slowCall(base)]);
      assert.deepEqual(responses.map(response => response.status).sort(), [200, 503]);
      const refused = responses.find(response => response.status === 503)!;
      assert.equal(refused.headers.get('retry-after'), '1');
      await expectError(refused, 503, codes.busy);
      await responses.find(response => response.status === 200)!.arrayBuffer();
    } finally { await stop(server); }
  });

  test('a tool that renders longer than timeoutMs is a 504', async () => {
    // The body is read within this time; rendering the drawing takes over a second.
    const { server, base } = await start({ timeoutMs: 500 });
    try {
      await expectError(await slowCall(base), 504, codes.timeout);
    } finally { await stop(server); }
  });
});

describe('memory', () => {
  const flow = { type: 'fill', at: { x: 5, y: 5 }, color: '#ff0000' }, image = { type: 'image', data: '' };
  const large = (...operations: object[]) => ({ ...newDocument(4096, 2048), operations });

  test('only a call that needs much memory runs alone; input that is not a drawing does not', () => {
    for (const [expected, name, input] of [
      [true, 'paint_omzetten', { formaat: 'png', tekening: large(flow) }],
      [true, 'paint_omzetten', { formaat: 'svg', tekening: large(flow) }],
      [true, 'paint_bijsnijden', { x: 0, y: 0, breedte: 9, hoogte: 9, tekening: large(image) }],
      [false, 'paint_omzetten', { formaat: 'png', tekening: large(image, image) }],
      [false, 'paint_omzetten', { formaat: 'svg', tekening: { ...large(flow), width: 1200, height: 800 } }],
      [false, 'paint_lagen', { tekening: large(flow) }],
      [false, 'paint_schalen', { breedte: 4096, hoogte: 2048, afbeelding: { format: 'png', data: '' } }],
      ...[null, 7, {}, { tekening: null }, { tekening: { operations: 'x' } }, { tekening: { operations: [null, 1] } }].map(input => [false, 'paint_omzetten', input] as const),
    ] as const) assert.equal(runsAlone(name, input), expected, `${name} ${JSON.stringify(input)?.slice(0, 80)}`);
  });

  const convert = (base: string, tekening: object) => fetch(`${base}/v1/tools/paint_omzetten`, { method: 'POST', headers: { ...auth(), ...json }, body: JSON.stringify({ formaat: 'png', tekening }) });

  test('a call next to a heavy one waits for it, and both get their answer', async () => {
    const { server, base } = await start({});
    try {
      const order: string[] = [], call = async (name: string, tekening: object) => { const { status } = await convert(base, tekening); order.push(name); return status; };
      const heavy = call('heavy', large(...Array.from({ length: 6 }, (_, i) => ({ ...flow, color: i % 2 ? '#ff0000' : '#00ff00' }))));
      await new Promise(done => setTimeout(done, 100));
      assert.deepEqual(await Promise.all([heavy, call('light', drawing())]), [200, 200]);
      assert.deepEqual(order, ['heavy', 'light']);
    } finally { await stop(server); }
  });

  test('a call whose time is up while it waits gets a 504 and holds nobody up', async () => {
    const { server, base } = await start({ timeoutMs: 1000 });
    try {
      const long = large(...Array.from({ length: 80 }, (_, i) => ({ ...flow, color: i % 2 ? '#ff0000' : '#00ff00' })));
      const answers = await Promise.all([convert(base, long), convert(base, long)]);
      for (const answer of answers) await expectError(answer, 504, codes.timeout);
      assert.equal((await convert(base, drawing())).status, 200);
    } finally { await stop(server); }
  });

  test('an answer with more than 48 MB of images is refused', async () => {
    const canvas = createCanvas(2000, 1400), ctx = canvas.getContext('2d'), noise = ctx.createImageData(2000, 1400);
    for (let i = 0, n = 1; i < noise.data.length; i++) { n = n * 48271 % 2147483647; noise.data[i] = i % 4 === 3 ? 255 : n & 255; }
    ctx.putImageData(noise, 0, 0);
    const layer = { type: 'image', data: canvas.toDataURL('image/png'), sourceSize: { width: 2000, height: 1400 } }, count = Math.floor(48_000_000 / layer.data.length);
    const call = (layers: number) => runCloudTool('paint_tekenen', { vormen: [{ soort: 'lijn', van: { x: 1, y: 1 }, naar: { x: 9, y: 9 } }], tekening: { ...newDocument(2000, 1400), operations: Array(layers).fill(layer) } });
    assert.equal((await call(count)).tekening?.operations.length, count + 1);
    await assert.rejects(call(count + 1), (error: unknown) => error instanceof ApiError && error.status === 422 && error.code === codes.tooBig);
  });
});

describe('keys and settings', () => {
  const tryKey = async (server: Server, key: string) => {
    await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
    try { return (await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/tools`, { headers: auth(key) })).status; } finally { await stop(server); }
  };

  test('keyDigests as an array or as one comma-separated string', async () => {
    for (const keyDigests of [digests, digests.join(','), ` ${digests[0]} , ${digests[1].toUpperCase()} `, digests.join(';')]) {
      for (const key of keys) assert.equal(await tryKey(createCloudApi({ keyDigests, log: () => {} }), key), 200, String(keyDigests));
    }
    assert.equal(await tryKey(createCloudApi({ keyDigests: digests[0], log: () => {} }), keys[1]), 401);
  });

  test('from the environment: API_KEY_SHA256 and OPENAEC_API_SLEUTELS both count', async () => {
    const saved = { single: process.env.API_KEY_SHA256, list: process.env.OPENAEC_API_SLEUTELS };
    const restore = () => {
      for (const [name, value] of [['API_KEY_SHA256', saved.single], ['OPENAEC_API_SLEUTELS', saved.list]] as const) {
        if (value === undefined) delete process.env[name]; else process.env[name] = value;
      }
    };
    const extra = 'derde-proefsleutel-voor-de-omgeving-0000000000';
    try {
      process.env.API_KEY_SHA256 = digests[0]; process.env.OPENAEC_API_SLEUTELS = `${digests[1]},${sha256(extra)}`;
      for (const key of [...keys, extra]) assert.equal(await tryKey(createCloudApi({ log: () => {} }), key), 200);
      delete process.env.OPENAEC_API_SLEUTELS;
      assert.equal(configuredKeyDigests(), digests[0]);
      assert.equal(await tryKey(createCloudApi({ log: () => {} }), keys[1]), 401);
      delete process.env.API_KEY_SHA256; process.env.OPENAEC_API_SLEUTELS = digests.join(', ');
      for (const key of keys) assert.equal(await tryKey(createCloudApi({ log: () => {} }), key), 200);
      delete process.env.OPENAEC_API_SLEUTELS;
      assert.throws(() => createCloudApi({ log: () => {} }));
    } finally { restore(); }
  });

  test('no digest, or one that is not a SHA-256, stops the service without showing the value', () => {
    for (const keyDigests of [[], '', ' , ', 'geheime-sleutel-in-plaats-van-digest', [digests[0], digests[1].slice(1)], `${digests[0]}x`, 'g'.repeat(64)]) {
      assert.throws(() => createCloudApi({ keyDigests, log: () => {} }), (error: Error) => !error.message.includes('geheime-sleutel') && !error.message.includes('g'.repeat(64)) && !error.message.includes(digests[1].slice(1)));
    }
  });

  test('invalid limits are refused', () => {
    for (const limits of [{ maxConcurrent: 0 }, { maxConcurrent: 1.5 }, { timeoutMs: 0 }, { timeoutMs: Number.NaN }, { maxBodyBytes: 0 }, { maxBodyBytes: 10.5 }]) {
      assert.throws(() => createCloudApi({ keyDigests: digests, log: () => {}, ...limits }), /Invalid limits/);
    }
  });
});
