// A first check of the API service (services/cloud.ts); the full contract and parity tests are elsewhere.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { createCloudApi } from '../services/cloud.js';

const key = 'proefsleutel-voor-de-dienst';
const digest = createHash('sha256').update(key).digest('hex');

test('cloud API: health, key, tools and paint_schalen on a PNG', async () => {
  const server = createCloudApi({ keyDigests: [digest], log: () => {} });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const health = await fetch(`${base}/v1/health`);
    assert.equal(health.status, 200);
    assert.equal((await health.json() as { status: string }).status, 'ok');

    assert.equal((await fetch(`${base}/v1/tools`)).status, 401);
    const listed = await fetch(`${base}/v1/tools`, { headers: { Authorization: `Bearer ${key}` } });
    assert.equal(listed.status, 200);
    const { tools } = await listed.json() as { tools: { name: string }[] };
    assert.deepEqual(tools.map(tool => tool.name).sort(), ['paint_bijsnijden', 'paint_lagen', 'paint_omzetten', 'paint_schalen', 'paint_tekenen']);

    const canvas = createCanvas(40, 30), ctx = canvas.getContext('2d');
    ctx.fillStyle = '#dc2626'; ctx.fillRect(0, 0, 40, 30);
    const call = await fetch(`${base}/v1/tools/paint_schalen`, {
      method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ breedte: 20, hoogte: 15, afbeelding: { format: 'png', data: canvas.toBuffer('image/png').toString('base64'), name: 'rood.png' } }),
    });
    assert.equal(call.status, 200);
    const { afbeelding } = await call.json() as { afbeelding: { format: string; media_type: string; file_name: string; bytes: number; data: string } };
    assert.equal(afbeelding.format, 'png');
    assert.equal(afbeelding.media_type, 'image/png');
    assert.equal(afbeelding.file_name, 'rood.png');
    const bytes = Buffer.from(afbeelding.data, 'base64');
    assert.equal(bytes.length, afbeelding.bytes);
    const image = await loadImage(bytes);
    assert.deepEqual([image.width, image.height], [20, 15]);
  } finally {
    await new Promise(done => server.close(done));
  }
});

test('cloud API: a tool that takes too long is stopped with a 504, and its slot is free at once', async () => {
  const server = createCloudApi({ keyDigests: [digest], maxConcurrent: 1, timeoutMs: 1500, log: () => {} });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) => fetch(`${base}${path}`, {
    method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  // Each fill of 8 megapixel takes a few hundred ms: this drawing needs well over ten seconds.
  const fills = Array.from({ length: 40 }, (_, i) => ({ type: 'fill', at: { x: 10, y: 10 }, color: i % 2 ? '#ff0000' : '#00ff00' }));
  const heavy = { format: 'openaec-paint', version: 1, name: 'zwaar', width: 4096, height: 2048, background: '#ffffff', operations: fills };
  const small = { format: 'openaec-paint', version: 1, name: 'klein', width: 40, height: 30, background: '#ffffff', operations: [] };
  try {
    let started = Date.now();
    const slow = await post('/v1/tools/paint_omzetten', { formaat: 'png', tekening: heavy });
    assert.equal(slow.status, 504);
    assert.equal((await slow.json() as { error_code: string }).error_code, 'TIJD_VERSTREKEN');
    // In the request's own thread the answer would wait for the whole drawing.
    assert.ok(Date.now() - started < 6000, `504 after ${Date.now() - started} ms`);

    // The same over MCP: the worker is stopped and the request gets a 504.
    started = Date.now();
    const mcp = await post('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'paint_omzetten', arguments: { formaat: 'png', tekening: heavy } } },
      { Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-06-18' });
    assert.equal(mcp.status, 504);
    assert.ok(Date.now() - started < 6000, `504 after ${Date.now() - started} ms`);

    // With one slot, a call right after a 504 runs (no 503) and works.
    const next = await post('/v1/tools/paint_schalen', { breedte: 20, hoogte: 15, tekening: small });
    assert.equal(next.status, 200);
    assert.deepEqual([(await next.json() as { tekening: { width: number; height: number } }).tekening].map(doc => [doc.width, doc.height]), [[20, 15]]);
  } finally {
    await new Promise(done => server.close(done));
  }
});
