import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { newDocument, documentSchema, type Operation } from '../shared/document.js';
import { renderPng } from '../services/renderer.js';

async function pixels(operations: Operation[], background = '#ffffff') {
  const png = await renderPng({ ...newDocument(64, 64), background, operations });
  const canvas = createCanvas(64, 64), ctx = canvas.getContext('2d'); ctx.drawImage(await loadImage(png), 0, 0);
  return (x: number, y: number) => Array.from(ctx.getImageData(x, y, 1, 1).data);
}
test('fill stays inside a closed shape and eraser reveals the background', async () => {
  const shape: Operation = { type: 'rectangle', from: { x: 8, y: 8 }, to: { x: 56, y: 56 }, color: '#36363e', size: 4, opacity: 1, filled: false };
  const at = await pixels([shape, { type: 'fill', at: { x: 20, y: 20 }, color: '#d97706' }, { type: 'eraser', points: [{ x: 32, y: 32 }], color: '#000000', size: 10, opacity: 1 }]);
  assert.deepEqual(at(20, 20), [217, 119, 6, 255]); assert.deepEqual(at(1, 1), [255, 255, 255, 255]); assert.deepEqual(at(32, 32), [255, 255, 255, 255]);
});
test('transparent export and single brush dots preserve alpha', async () => {
  const at = await pixels([{ type: 'brush', points: [{ x: 20, y: 20 }], color: '#dc2626', size: 8, opacity: 1 }], 'transparent');
  assert.deepEqual(at(20, 20), [220, 38, 38, 255]); assert.equal(at(1, 1)[3], 0);
});
test('document limits reject oversized or malformed input', () => {
  assert.throws(() => newDocument(4096, 4096)); assert.throws(() => newDocument(-1, 100));
  assert.equal(documentSchema.safeParse({ ...newDocument(), operations: [{ type: 'fill', at: { x: NaN, y: 0 }, color: 'red' }] }).success, false);
});
test('rectangle and straight line edges are pixel-aligned with no partial alpha for odd line widths', async () => {
  const rect: Operation = { type: 'rectangle', from: { x: 8, y: 8 }, to: { x: 50, y: 50 }, color: '#000000', size: 5, opacity: 1, filled: false };
  const line: Operation = { type: 'line', from: { x: 10, y: 60 }, to: { x: 50, y: 60 }, color: '#000000', size: 3, opacity: 1, filled: false };
  const at = await pixels([rect, line]);
  const solid = (x: number, y: number) => { const p = at(x, y); return p[0] === 0 && p[3] === 255; };
  const blank = (x: number, y: number) => at(x, y).slice(0, 3).every(v => v === 255);
  assert.ok(blank(5, 30) && solid(6, 30) && solid(10, 30) && blank(11, 30), 'vertical rectangle edge covers whole pixels');
  assert.ok(blank(30, 5) && solid(30, 6) && solid(30, 10) && blank(30, 11), 'horizontal rectangle edge covers whole pixels');
  assert.ok(blank(30, 58) && solid(30, 59) && solid(30, 61) && blank(30, 62), 'straight line covers whole pixels');
});
