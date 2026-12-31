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
