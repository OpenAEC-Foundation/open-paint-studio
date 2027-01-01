import { test, expect, chromium, type Page } from '@playwright/test';
import { createCanvas } from '@napi-rs/canvas';
import { readFileSync } from 'node:fs';

const saved = (page: Page) => expect(page.getByText('Concept opgeslagen op dit apparaat', { exact: true })).toBeVisible();
const items = (page: Page) => page.locator('.history-item');
const surface = (page: Page) => page.getByLabel('Drawing surface', { exact: true });
const tool = (page: Page, name: string) => page.locator('.ribbon-tools').getByRole('button', { name, exact: true }).click();
/** Drags in canvas pixels. */
async function drag(page: Page, from: [number, number], to: [number, number]) {
  const box = (await surface(page).boundingBox())!, scale = box.width / Number(/(\d+) ×/.exec((await page.locator('.canvas-caption').textContent())!)![1]);
  await page.mouse.move(box.x + from[0] * scale, box.y + from[1] * scale); await page.mouse.down();
  await page.mouse.move(box.x + to[0] * scale, box.y + to[1] * scale, { steps: 6 }); await page.mouse.up();
}
/** The color on the screen at a canvas pixel. */
const color = (page: Page, x: number, y: number) => page.locator('canvas.drawing').first().evaluate((element, [px, py]) => {
  const canvas = element as HTMLCanvasElement, [, w, h] = /(\d+) × (\d+)/.exec(document.querySelector('.canvas-caption')!.textContent!)!;
  return Array.from(canvas.getContext('2d')!.getImageData(Math.round(px * canvas.width / Number(w)), Math.round(py * canvas.height / Number(h)), 1, 1).data);
}, [x, y]);
async function exported(page: Page, name: string) {
  await page.locator('.home-ribbon summary').filter({ hasText: 'Exporteren' }).click();
  const event = page.waitForEvent('download'); await page.getByRole('button', { name, exact: true }).click();
  return readFileSync((await (await event).path())!);
}
const picker = (page: Page) => page.locator('input[type=file][accept^="image/"]');
function photo(width: number, height: number, type: 'image/png' | 'image/jpeg' = 'image/png') {
  const canvas = createCanvas(width, height), ctx = canvas.getContext('2d'); ctx.fillStyle = '#2563eb'; ctx.fillRect(0, 0, width, height);
  return type === 'image/png' ? canvas.toBuffer('image/png') : canvas.toBuffer('image/jpeg');
}
const question = (page: Page) => page.locator('dialog[open]').filter({ hasText: 'Weet je het zeker?' });
const tabs = (page: Page) => page.locator('.document-tab'), front = (page: Page) => page.locator('.document-tab.active');
const tab = (page: Page, name: string) => page.locator('.document-tab').filter({ has: page.getByTitle(name, { exact: true }) });
async function select(page: Page, name: string) { await tab(page, name).locator('.tab-select').click(); await expect(front(page)).toContainText(name); }
const close = (page: Page, name: string) => page.getByRole('button', { name: `Tabblad sluiten: ${name}`, exact: true }).click();
async function create(page: Page) {
  const count = await tabs(page).count(); await page.locator('.document-bar').getByRole('button', { name: 'Nieuw canvas' }).click();
  await page.getByRole('button', { name: 'Canvas maken' }).click(); await expect(tabs(page)).toHaveCount(count + 1);
}
/** The color the app starts with. */
const grey = [28, 25, 23, 255], white = [255, 255, 255, 255];

test('opening and New never replace a drawing; closing and Clear ask in the app itself', async ({ page }) => {
  // The desktop window replaces confirm by a version that answers later, and is not allowed to show it.
  await page.addInitScript(() => { window.confirm = (() => Promise.reject(new Error('not allowed'))) as unknown as typeof window.confirm; });
  await page.goto('/'); await saved(page);
  await tool(page, 'Rechthoek'); await drag(page, [100, 100], [300, 300]); await expect(items(page)).toHaveCount(1);
  await picker(page).setInputFiles({ name: 'foto.png', mimeType: 'image/png', buffer: photo(80, 60) });
  await expect(tabs(page)).toHaveCount(2); await expect(front(page)).toContainText('foto'); await expect(page.locator('.canvas-caption')).toContainText('80 × 60');
  await select(page, 'Untitled.ifcx'); await expect(items(page)).toContainText('Rechthoek');
  await create(page); await expect(tabs(page)).toHaveCount(3); await expect(front(page)).toContainText('Untitled 2.ifcx'); await expect(items(page)).toHaveCount(0);
  await select(page, 'Untitled.ifcx');
  await page.locator('.home-ribbon summary').filter({ hasText: 'Canvas' }).click(); await page.getByRole('button', { name: 'Canvas wissen' }).click();
  await question(page).getByRole('button', { name: 'Canvas wissen' }).click(); await expect(items(page)).toHaveCount(0);
  await page.keyboard.press('Control+z'); await expect(items(page)).toHaveCount(1);
  // Closing: the opened photo and the empty tab at once, the drawing only after the question.
  await close(page, 'foto.ifcx'); await close(page, 'Untitled 2.ifcx'); await expect(tabs(page)).toHaveCount(1);
  await close(page, 'Untitled.ifcx'); await expect(question(page)).toBeVisible(); await page.keyboard.press('Escape'); await expect(question(page)).toHaveCount(0); await expect(items(page)).toHaveCount(1);
  await close(page, 'Untitled.ifcx'); await question(page).getByRole('button', { name: 'Sluiten zonder opslaan' }).click();
  await expect(tabs(page)).toHaveCount(1); await expect(items(page)).toHaveCount(0); // never without a tab
});

test('every tab keeps its own drawing, undo steps and draft', async ({ page }) => {
  await page.goto('/'); await saved(page);
  await tool(page, 'Rechthoek'); await drag(page, [100, 100], [300, 300]); await drag(page, [400, 100], [600, 300]); await expect(items(page)).toHaveCount(2);
  await create(page); await tool(page, 'Ellips'); await drag(page, [100, 100], [300, 300]); await expect(items(page)).toHaveCount(1); await expect(items(page)).toContainText('Ellips');
  await select(page, 'Untitled.ifcx'); await expect(items(page)).toHaveCount(2); await expect.poll(() => color(page, 100, 200)).toEqual(grey);
  await page.keyboard.press('Control+z'); await expect(items(page)).toHaveCount(1); await page.keyboard.press('Control+z'); await page.keyboard.press('Control+z'); await expect(items(page)).toHaveCount(0);
  await select(page, 'Untitled 2.ifcx'); await expect(items(page)).toHaveCount(1); await page.keyboard.press('Control+y'); await expect(items(page)).toHaveCount(1); // nothing to redo here
  await select(page, 'Untitled.ifcx'); await page.keyboard.press('Control+y'); await expect(items(page)).toHaveCount(1); await expect(items(page)).toContainText('Rechthoek');
  // Drawing, changing tab and reloading at once: all of it is in the drafts, with the same tab in front.
  await drag(page, [500, 500], [700, 700]); await expect(items(page)).toHaveCount(2); await select(page, 'Untitled 2.ifcx'); await drag(page, [500, 500], [700, 700]); await expect(items(page)).toHaveCount(2);
  await page.reload(); await expect(tabs(page)).toHaveCount(2); await expect(front(page)).toContainText('Untitled 2.ifcx'); await expect(items(page)).toHaveCount(2); await expect(items(page).first()).toContainText('Ellips');
  await select(page, 'Untitled.ifcx'); await expect(items(page)).toHaveCount(2); await expect(items(page).first()).toContainText('Ellips'); await expect(items(page).last()).toContainText('Rechthoek');
  // The first tab closed: its draft goes, and the other one still comes back.
  await close(page, 'Untitled.ifcx'); await question(page).getByRole('button', { name: 'Sluiten zonder opslaan' }).click(); await expect(tabs(page)).toHaveCount(1); await saved(page);
  await page.reload(); await expect(tabs(page)).toHaveCount(1); await expect(front(page)).toContainText('Untitled 2.ifcx'); await expect(items(page)).toHaveCount(2);
});

test('a saved drawing closes without a question, also after reloading; the dot shows what is not saved', async ({ page }) => {
  await page.goto('/'); await saved(page); const dot = front(page).locator('.tab-dot'); await expect(dot).toHaveCount(0);
  await tool(page, 'Rechthoek'); await drag(page, [100, 100], [300, 300]); await expect(dot).toHaveCount(1);
  const event = page.waitForEvent('download'); await page.keyboard.press('Control+s'); await event; await expect(dot).toHaveCount(0);
  await drag(page, [400, 100], [600, 300]); await expect(dot).toHaveCount(1); await page.keyboard.press('Control+z'); await expect(dot).toHaveCount(0);
  await saved(page); await page.reload(); await expect(items(page)).toHaveCount(1); await expect(dot).toHaveCount(0);
  await close(page, 'Untitled.ifcx'); await expect(question(page)).toHaveCount(0); await expect(items(page)).toHaveCount(0);
});

test('text being typed stays in its own drawing, and a fill is finished before another tab comes in front', async ({ page }) => {
  await page.goto('/'); await saved(page); await create(page); await select(page, 'Untitled.ifcx');
  await tool(page, 'Tekst'); await surface(page).click({ position: { x: 60, y: 60 } }); await page.getByLabel('Tekstinhoud', { exact: true }).fill('Hoort bij 1');
  await select(page, 'Untitled 2.ifcx'); await expect(items(page)).toHaveCount(0); await expect(page.getByLabel('Tekstinhoud', { exact: true })).toHaveCount(0);
  await select(page, 'Untitled.ifcx'); await expect(items(page)).toContainText('Tekst');
  await tool(page, 'Vullen'); await drag(page, [600, 600], [600, 600]); await tab(page, 'Untitled 2.ifcx').locator('.tab-select').click(); await page.waitForTimeout(600);
  await select(page, 'Untitled 2.ifcx'); await expect(items(page)).toHaveCount(0); await select(page, 'Untitled.ifcx'); await expect(items(page)).toHaveCount(2);
});

test('there is room for twenty tabs, and no more', async ({ page }) => {
  await page.goto('/'); await saved(page); for (let i = 0; i < 19; i++) await create(page);
  await expect(tabs(page)).toHaveCount(20); await expect(front(page).locator('.tab-close')).toBeInViewport({ ratio: 1 });
  await page.locator('.document-bar').getByRole('button', { name: 'Nieuw canvas' }).click(); await page.getByRole('button', { name: 'Canvas maken' }).click();
  await expect(page.locator('.toast')).toContainText('20 tekeningen'); await expect(tabs(page)).toHaveCount(20);
});

test('Ctrl+S keeps shapes and text editable after opening the file again', async ({ page }) => {
  page.on('dialog', dialog => void dialog.accept()); // before the question was in the app
  await page.goto('/'); await saved(page);
  await tool(page, 'Rechthoek'); await drag(page, [100, 100], [400, 300]);
  await tool(page, 'Tekst'); const box = (await surface(page).boundingBox())!; await surface(page).click({ position: { x: box.width / 2, y: box.height / 2 } });
  await page.getByLabel('Tekstinhoud', { exact: true }).fill('Peil = 0'); await page.getByRole('button', { name: 'Tekst toepassen' }).click();
  await expect(items(page)).toHaveCount(2);
  const event = page.waitForEvent('download'); await page.keyboard.press('Control+s');
  const buffer = readFileSync((await (await event).path())!);
  await page.locator('.document-bar').getByRole('button', { name: 'Nieuw canvas' }).click(); await page.getByRole('button', { name: 'Canvas maken' }).click();
  await expect(items(page)).toHaveCount(0);
  await page.locator('input[accept^=".ifcx"]').setInputFiles({ name: 'tekening.ifcx', mimeType: 'application/json', buffer });
  await page.getByRole('dialog', { name: 'IFCX openen' }).getByRole('button', { name: 'Openen', exact: true }).click();
  await expect(items(page)).toHaveCount(2); await expect(items(page).first()).toContainText('Tekst');
  await tool(page, 'Tekst'); await surface(page).click({ position: { x: box.width / 2 + 5, y: box.height / 2 + 5 } });
  await expect(page.getByLabel('Tekstinhoud', { exact: true })).toHaveValue('Peil = 0');
});

test('a cropped photo is really cut: the SVG holds no more than the canvas shows', async ({ page }) => {
  await page.goto('/'); await saved(page);
  await picker(page).setInputFiles({ name: 'foto.png', mimeType: 'image/png', buffer: photo(400, 300) }); await expect(page.locator('.canvas-caption')).toContainText('400 × 300');
  await page.getByRole('button', { name: 'Bijsnijden', exact: true }).click(); await drag(page, [100, 100], [200, 180]);
  await expect(page.locator('.canvas-caption')).toContainText('100 × 80');
  const svg = (await exported(page, 'SVG')).toString(), png = Buffer.from(/base64,([^"]+)"/.exec(svg)![1], 'base64');
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([100, 80]);
});

test('a photo above the limit says that it was made smaller', async ({ page }) => {
  await page.goto('/'); await saved(page);
  await picker(page).setInputFiles({ name: 'groot.jpg', mimeType: 'image/jpeg', buffer: photo(6000, 4000, 'image/jpeg') });
  await expect(page.locator('.canvas-caption')).toContainText('3547 × 2364', { timeout: 20000 });
  await expect(page.locator('.toast')).toContainText('6000 × 4000 → 3547 × 2364');
});

test('a fill belongs to the shape it is in: it moves, resizes and goes with it', async ({ page }) => {
  await page.goto('/'); await saved(page);
  await tool(page, 'Rechthoek'); await drag(page, [300, 200], [600, 500]); await page.locator('.palette button[title="#dc2626"]').click();
  await tool(page, 'Vullen'); await drag(page, [450, 350], [450, 350]); await expect(items(page)).toHaveCount(2);
  const red = [220, 38, 38, 255]; await expect.poll(() => color(page, 450, 350)).toEqual(red); expect(await color(page, 50, 50)).toEqual(white);
  // Picked up in the middle, on the fill: the shape and the fill go together, and nothing runs over the canvas.
  await tool(page, 'Objecten selecteren'); await drag(page, [450, 350], [850, 400]);
  await expect.poll(() => color(page, 850, 400)).toEqual(red); await expect.poll(() => color(page, 450, 350)).toEqual(white); expect(await color(page, 50, 50)).toEqual(white); expect(await color(page, 700, 400)).toEqual(grey);
  // Resized by its corner, half as large.
  await drag(page, [1004, 554], [852, 402]); await expect.poll(() => color(page, 960, 500)).toEqual(white); expect(await color(page, 775, 325)).toEqual(red);
  await page.keyboard.press('Delete'); await expect(items(page)).toHaveCount(0); await expect.poll(() => color(page, 775, 325)).toEqual(white);
  await page.keyboard.press('Control+z'); await expect(items(page)).toHaveCount(2); await expect.poll(() => color(page, 775, 325)).toEqual(red);
});

test('a text in a filled shape can still be picked up, and a fill between loose lines can be deleted', async ({ page }) => {
  await page.goto('/'); await saved(page);
  await tool(page, 'Tekst'); const box = (await surface(page).boundingBox())!, scale = box.width / 1200; await surface(page).click({ position: { x: 380 * scale, y: 320 * scale } });
  await page.getByLabel('Tekstinhoud', { exact: true }).fill('Keuken'); await page.getByRole('button', { name: 'Tekst toepassen' }).click();
  await tool(page, 'Rechthoek'); await drag(page, [300, 200], [600, 500]); await tool(page, 'Vullen'); await drag(page, [330, 230], [330, 230]); await expect(items(page)).toHaveCount(3);
  // The rectangle lies on top; move it off the text and the text is still there, without the fill.
  await tool(page, 'Objecten selecteren'); await drag(page, [330, 230], [830, 230]); await page.keyboard.press('Delete'); await expect(items(page)).toHaveCount(1); await expect(items(page)).toContainText('Tekst');
  await page.keyboard.press('Control+a'); await page.keyboard.press('Delete'); await expect(items(page)).toHaveCount(0);
  await tool(page, 'Lijn'); for (const [from, to] of [[[200, 200], [500, 200]], [[500, 200], [500, 500]], [[500, 500], [200, 500]], [[200, 500], [200, 200]]] as [[number, number], [number, number]][]) await drag(page, from, to);
  await tool(page, 'Vullen'); await drag(page, [350, 350], [350, 350]); await expect(items(page)).toHaveCount(5); await expect.poll(() => color(page, 350, 350)).toEqual(grey);
  await tool(page, 'Objecten selecteren'); await drag(page, [350, 350], [350, 350]); await expect(page.locator('.selection-outline')).toBeVisible();
  await page.keyboard.press('Delete'); await expect(items(page)).toHaveCount(4); await expect.poll(() => color(page, 350, 350)).toEqual(white);
});

test('a fill on a zoomed-out screen shows what the PNG gets', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 700 });
  await page.goto('/'); await saved(page);
  // An outline with a gap of a few pixels, which disappears when zoomed out.
  const line = (from: object, to: object) => ({ type: 'line', from, to, filled: false, color: '#000000', size: 2, opacity: 1 });
  await page.evaluate(async operations => {
    const db = await new Promise<IDBDatabase>(resolve => { const request = indexedDB.open('openaec-paint', 1); request.onsuccess = () => resolve(request.result); });
    await new Promise<void>(resolve => { const tx = db.transaction('drafts', 'readwrite'); tx.objectStore('drafts').put({ format: 'openaec-paint', version: 1, name: 'Kier', width: 2400, height: 1600, retainVectors: true, background: '#ffffff', operations }, 'current'); tx.oncomplete = () => resolve(); }); db.close();
  }, [line({ x: 600, y: 400 }, { x: 1200, y: 400 }), line({ x: 1206, y: 400 }, { x: 1800, y: 400 }), line({ x: 1800, y: 400 }, { x: 1800, y: 1200 }), line({ x: 1800, y: 1200 }, { x: 600, y: 1200 }), line({ x: 600, y: 1200 }, { x: 600, y: 400 })]);
  await page.reload(); await expect(items(page)).toHaveCount(5); await expect(page.locator('.canvas-caption')).toContainText('2400 × 1600');
  await tool(page, 'Vullen'); await drag(page, [1200, 800], [1200, 800]); await expect(items(page)).toHaveCount(6); await page.waitForTimeout(500);
  const screen = await color(page, 40, 40), url = `data:image/png;base64,${(await exported(page, 'PNG')).toString('base64')}`;
  expect(screen).toEqual(await page.evaluate(async source => { const image = new Image(); image.src = source; await image.decode(); const canvas = document.createElement('canvas'); canvas.width = 2400; canvas.height = 1600; const ctx = canvas.getContext('2d')!; ctx.drawImage(image, 0, 0); return Array.from(ctx.getImageData(40, 40, 1, 1).data); }, url));
});

test('a stroke is in the draft right after drawing it', async ({ page }) => {
  await page.goto('/'); await saved(page); await page.waitForTimeout(600);
  await drag(page, [100, 100], [300, 300]); await expect(items(page)).toHaveCount(1); await page.reload();
  await expect(items(page)).toHaveCount(1);
  await drag(page, [100, 300], [300, 100]); await drag(page, [500, 300], [700, 100]); await expect(items(page)).toHaveCount(3); await page.reload();
  await expect(items(page)).toHaveCount(3);
});

test('two windows keep their own draft; a new window continues one that is no longer open', async ({ page, context }) => {
  await page.goto('/'); await saved(page);
  await tool(page, 'Rechthoek'); await drag(page, [100, 100], [300, 300]); await expect(items(page)).toHaveCount(1); await saved(page);
  const second = await context.newPage(); await second.goto('/'); await saved(second);
  await expect(items(second)).toHaveCount(0);
  await tool(second, 'Ellips'); await drag(second, [100, 100], [300, 300]); await expect(items(second)).toContainText('Ellips'); await saved(second);
  await page.bringToFront(); await page.reload(); await expect(items(page)).toContainText('Rechthoek');
  await second.bringToFront(); await second.reload(); await expect(items(second)).toContainText('Ellips');
  await second.close();
  const third = await context.newPage(); await third.goto('/'); await expect(items(third)).toContainText('Ellips');
  await page.reload(); await expect(items(page)).toContainText('Rechthoek');
});

test('a stroke that is undone at once does not come back from the draft', async ({ page }) => {
  await page.goto('/'); await saved(page); await drag(page, [100, 100], [300, 300]); await saved(page);
  await drag(page, [500, 100], [700, 300]); await page.keyboard.press('Control+z'); await expect(items(page)).toHaveCount(1); await saved(page);
  await page.reload(); await saved(page); await expect(items(page)).toHaveCount(1);
});

test('a draft that cannot be read is kept', async ({ page }) => {
  await page.goto('/'); await saved(page);
  const store = (value?: object) => page.evaluate(async put => {
    const db = await new Promise<IDBDatabase>(resolve => { const request = indexedDB.open('openaec-paint', 1); request.onsuccess = () => resolve(request.result); });
    const values = await new Promise<unknown[]>(resolve => { const tx = db.transaction('drafts', 'readwrite'), drafts = tx.objectStore('drafts'); if (put) drafts.put(put, 'current'); const all = drafts.getAll(); tx.oncomplete = () => resolve(all.result); }); db.close(); return JSON.stringify(values);
  }, value);
  await store({ format: 'openaec-paint', version: 9, name: 'Werk van een nieuwere versie' }); await page.reload();
  await expect(page.locator('.toast')).toContainText('niet leesbaar'); await saved(page);
  expect(await store()).toContain('Werk van een nieuwere versie');
});

test('the selection box of a thick stroke covers it, and its edge can be picked up', async ({ page }) => {
  await page.goto('/'); await saved(page);
  await page.getByLabel('Grootte', { exact: true }).fill('70'); await drag(page, [300, 300], [700, 300]); await expect(items(page)).toHaveCount(1);
  await tool(page, 'Objecten selecteren'); await drag(page, [420, 330], [420, 330]); // 30 px from the middle, on the paint
  const outline = page.locator('.selection-outline'); await expect(outline).toBeVisible();
  const box = (await outline.boundingBox())!, scale = (await surface(page).boundingBox())!.width / 1200;
  for (const [found, drawn] of [[box.height / scale, 70], [box.width / scale, 470]]) { expect(found).toBeGreaterThanOrEqual(drawn - .5); expect(found).toBeLessThan(drawn + 3); }
  await drag(page, [420, 330], [420, 430]); await expect.poll(() => color(page, 500, 425)).toEqual(grey);
  expect(await color(page, 500, 300)).toEqual(white);
});

test('large and small drawings come back after closing the whole browser, with the tab that was in front', async ({}, info) => {
  // A reload is not enough: only a restart reads the drafts from disk again.
  const profile = info.outputPath('profile'), options = { channel: info.project.use.channel, viewport: { width: 1440, height: 1000 } }, url = info.project.use.baseURL!;
  const start = async () => { const context = await chromium.launchPersistentContext(profile, options), page = context.pages()[0] ?? await context.newPage(); await page.goto(url); await saved(page); return { context, page }; };
  const canvas = createCanvas(1600, 1200), ctx = canvas.getContext('2d'); for (let i = 0; i < 4000; i++) { ctx.fillStyle = `hsl(${i * 7 % 360} 60% ${30 + i % 50}%)`; ctx.fillRect(i * 97 % 1600, i * 61 % 1200, 50, 30); }
  let { context, page } = await start();
  await tool(page, 'Rechthoek'); await drag(page, [100, 100], [300, 300]); await picker(page).setInputFiles({ name: 'foto.png', mimeType: 'image/png', buffer: canvas.toBuffer('image/png') });
  await expect(tabs(page)).toHaveCount(2); await expect(items(page)).toContainText('Afbeelding'); await page.waitForTimeout(700); await saved(page); await context.close();
  ({ context, page } = await start());
  await expect(tabs(page)).toHaveCount(2); await expect(front(page)).toContainText('foto'); await expect(page.locator('.canvas-caption')).toContainText('1600 × 1200'); await expect(items(page)).toHaveCount(1);
  await select(page, 'Untitled.ifcx'); await expect(items(page)).toContainText('Rechthoek'); await context.close();
});

test('a window that starts brings back every drawing of windows that were closed, whatever was closed last', async ({ page, context }) => {
  await page.goto('/'); await saved(page); await tool(page, 'Rechthoek'); await drag(page, [100, 100], [300, 300]); await saved(page);
  const empty = await context.newPage(); await empty.goto('/'); await saved(empty);
  const other = await context.newPage(); await other.goto('/'); await saved(other); await tool(other, 'Ellips'); await drag(other, [100, 100], [300, 300]); await saved(other);
  await page.close(); await other.close(); await empty.waitForTimeout(700); await empty.close();
  const next = await context.newPage(); await next.goto('/'); await saved(next); await expect(tabs(next)).toHaveCount(2);
  const found: (string | null)[] = []; for (const i of [0, 1]) { await tabs(next).nth(i).locator('.tab-select').click(); await expect(items(next)).toHaveCount(1); found.push(await items(next).textContent()); }
  expect(found.join()).toMatch(/Rechthoek.*Ellips|Ellips.*Rechthoek/);
  await next.reload(); await saved(next); await expect(tabs(next)).toHaveCount(2);
});

test('drafts that cannot be reached for a moment are not written over', async ({ page }) => {
  await page.goto('/'); await saved(page); await tool(page, 'Rechthoek'); await drag(page, [100, 100], [300, 300]); await saved(page);
  await page.addInitScript(() => { const open = indexedDB.open.bind(indexedDB); let refuse = Number(sessionStorage.getItem('refuse') ?? 0); indexedDB.open = (...args) => { if (refuse-- > 0) throw new Error('de schijf reageert niet'); return open(...args); }; });
  // Once: it tries again. Longer: an empty canvas and a message, and the drawing is there the next time.
  await page.evaluate(() => sessionStorage.setItem('refuse', '1')); await page.reload(); await saved(page); await expect(items(page)).toContainText('Rechthoek');
  await page.evaluate(() => sessionStorage.setItem('refuse', '2')); await page.reload(); await expect(page.locator('.toast')).toContainText('de schijf reageert niet'); await saved(page); await expect(items(page)).toHaveCount(0); await page.waitForTimeout(700);
  await page.evaluate(() => { sessionStorage.setItem('refuse', '0'); sessionStorage.removeItem('paint-draft'); }); await page.reload(); await saved(page); await expect(items(page)).toContainText('Rechthoek');
});

test('the status keeps saying that a draft failed until that draft is stored', async ({ page }) => {
  await page.addInitScript(() => { const put = IDBObjectStore.prototype.put; IDBObjectStore.prototype.put = function (value, key) { const request = put.call(this, value, key); if ((window as { full?: string }).full && String(key) === 'current') this.transaction.abort(); return request; }; });
  await page.goto('/'); await saved(page); await create(page); await select(page, 'Untitled.ifcx'); await saved(page);
  await page.evaluate(() => { (window as { full?: string }).full = 'yes'; }); await tool(page, 'Rechthoek'); await drag(page, [100, 100], [300, 300]);
  const failed = page.getByText('Concept opslaan mislukt', { exact: false }).first(); await expect(failed).toBeVisible();
  await select(page, 'Untitled 2.ifcx'); await drag(page, [100, 100], [300, 300]); await page.waitForTimeout(900); await expect(failed).toBeVisible();
  await page.evaluate(() => { (window as { full?: string }).full = ''; }); await drag(page, [400, 100], [600, 300]); await saved(page);
  await page.reload(); await saved(page); await select(page, 'Untitled.ifcx'); await expect(items(page)).toContainText('Rechthoek');
});

test('typed text is never lost by opening, making, closing or saving something else', async ({ page }) => {
  await page.goto('/'); await saved(page); await create(page); await create(page);
  let at = 0; const type = async (text: string) => { await tool(page, 'Tekst'); const box = (await surface(page).boundingBox())!; await surface(page).click({ position: { x: box.width / 2, y: 60 + 50 * at++ } }); await page.keyboard.type(text); };
  const field = page.getByLabel('Tekstinhoud', { exact: true });
  // Closing another, empty tab leaves the text field alone.
  await type('een'); await close(page, 'Untitled 2.ifcx'); await expect(tabs(page)).toHaveCount(2); await expect(field).toHaveValue('een');
  // A new canvas, and a file.
  await create(page); await select(page, 'Untitled 3.ifcx'); await expect(items(page)).toHaveCount(1);
  await type('twee'); await picker(page).setInputFiles({ name: 'foto.png', mimeType: 'image/png', buffer: photo(80, 60) }); await expect(front(page)).toContainText('foto'); await select(page, 'Untitled 3.ifcx'); await expect(items(page)).toHaveCount(2);
  // The question about another tab, answered with Cancel.
  await select(page, 'Untitled.ifcx'); await type('drie'); await close(page, 'Untitled 3.ifcx'); await question(page).getByRole('button', { name: 'Annuleren' }).click(); await select(page, 'Untitled.ifcx'); await expect(items(page)).toHaveCount(1);
  // Saving, without vector objects.
  await page.getByRole('checkbox', { name: 'Vectorobjecten behouden' }).click(); await expect(page.locator('.processing-indicator')).toHaveCount(0);
  await type('vier'); const event = page.waitForEvent('download'); await page.getByRole('button', { name: 'Save', exact: true }).click(); const file = JSON.parse(readFileSync((await (await event).path())!, 'utf8')); expect(file.data).toHaveLength(3); await expect(field).toHaveCount(0);
  await type('vijf'); await tab(page, 'Untitled 3.ifcx').locator('.tab-select').click(); await expect(front(page)).toContainText('Untitled 3'); await expect(items(page)).toHaveCount(2);
  await select(page, 'Untitled.ifcx'); await expect(front(page).locator('.tab-dot')).toHaveCount(1); await page.keyboard.press('Control+z'); await expect(front(page).locator('.tab-dot')).toHaveCount(0);
});

test('fills one after the other on a large photo all arrive, and Undo takes back one that is still coming', async ({ page }) => {
  test.setTimeout(100000);
  await page.goto('/'); await saved(page); await picker(page).setInputFiles({ name: 'groot.png', mimeType: 'image/png', buffer: photo(3400, 2400) }); await expect(page.locator('.canvas-caption')).toContainText('3400');
  await page.getByLabel('Grootte', { exact: true }).fill('20'); await tool(page, 'Rechthoek'); for (let i = 0; i < 6; i++) await drag(page, [200 + i * 500, 300], [600 + i * 500, 900]);
  await page.locator('.palette button[title="#dc2626"]').click(); await tool(page, 'Vullen'); await expect(items(page)).toHaveCount(7);
  const box = (await surface(page).boundingBox())!; for (let i = 0; i < 6; i++) await page.mouse.click(box.x + (400 + i * 500) * box.width / 3400, box.y + 600 * box.height / 2400);
  await expect(page.locator('.history-heading b')).toHaveText('13', { timeout: 60000 }); await expect(page.locator('.processing-indicator')).toHaveCount(0);
  for (let i = 0; i < 6; i++) await expect.poll(() => color(page, 400 + i * 500, 600)).toEqual([220, 38, 38, 255]);
  await page.mouse.click(box.x + 100 * box.width / 3400, box.y + 2000 * box.height / 2400); await page.keyboard.press('Control+z'); await expect(page.locator('.processing-indicator')).toHaveCount(0, { timeout: 15000 }); await page.waitForTimeout(300);
  await expect(page.locator('.history-heading b')).toHaveText('13'); expect(await color(page, 100, 2000)).not.toEqual([220, 38, 38, 255]);
});

test('text in a filled shape can be moved, and there is no line between fill and outline at any zoom', async ({ page }) => {
  await page.goto('/'); await saved(page); await page.getByLabel('Grootte', { exact: true }).fill('4');
  await tool(page, 'Rechthoek'); await drag(page, [300, 200], [600, 500]);
  await tool(page, 'Tekst'); const box = (await surface(page).boundingBox())!, scale = box.width / 1200; await surface(page).click({ position: { x: 340 * scale, y: 260 * scale } }); await page.keyboard.type('Keuken'); await page.keyboard.press('Control+Enter');
  await page.locator('.palette button[title="#dc2626"]').click(); await tool(page, 'Vullen'); await drag(page, [330, 470], [330, 470]); await expect(items(page)).toHaveCount(3);
  const inBox = (x0: number, y0: number, x1: number, y1: number) => page.locator('canvas.drawing').first().evaluate((element, [a, b, c, d]) => {
    const canvas = element as HTMLCanvasElement, s = canvas.width / 1200, data = canvas.getContext('2d')!.getImageData(Math.round(a * s), Math.round(b * s), Math.round((c - a) * s), Math.round((d - b) * s)).data; let dark = 0, pale = 0;
    for (let i = 0; i < data.length; i += 4) { if (data[i] < 90) dark++; if (data[i] > 200 && data[i + 1] > 60) pale++; } return { dark, pale };
  }, [x0, y0, x1, y1]);
  const before = await inBox(330, 250, 580, 330); expect(before.dark).toBeGreaterThan(50); expect(before.pale).toBe(0);
  await tool(page, 'Objecten selecteren'); await drag(page, [380, 275], [380, 395]); await page.waitForTimeout(300);
  const after = await inBox(330, 370, 580, 450), old = await inBox(330, 250, 580, 330); expect(after.dark).toBeGreaterThan(before.dark * .8); expect(old).toEqual({ dark: 0, pale: 0 });
  for (const zoom of [33, 50, 67, 79, 100, 133, 210]) { await page.getByRole('slider', { name: 'Zoom' }).fill(String(zoom)); await page.waitForTimeout(250); expect((await inBox(304, 204, 596, 496)).pale, `${zoom}%`).toBe(0); }
});

test('with many tabs middle click closes, the wheel moves the strip, and the keyboard keeps its place', async ({ page }) => {
  await page.goto('/'); await saved(page); for (let i = 0; i < 11; i++) await create(page);
  const strip = page.locator('.document-tabs'); expect(await strip.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true);
  await tab(page, 'Untitled 11.ifcx').click({ button: 'middle' }); await expect(tabs(page)).toHaveCount(11); await front(page).click({ button: 'middle' }); await expect(tabs(page)).toHaveCount(10);
  const scrolled = () => strip.evaluate(element => element.scrollLeft), from = await scrolled(); await strip.hover(); await page.mouse.wheel(0, -300); await expect.poll(scrolled).toBeLessThan(from);
  await front(page).locator('.tab-close').focus(); await page.keyboard.press('Enter'); await expect(tabs(page)).toHaveCount(9); await expect(front(page).locator('.tab-select')).toBeFocused();
  await tool(page, 'Rechthoek'); await drag(page, [100, 100], [300, 300]); await front(page).locator('.tab-close').focus(); await page.keyboard.press('Enter');
  await expect(page.getByRole('alertdialog')).toHaveAccessibleDescription(/Dit tabblad sluiten/); await page.keyboard.press('Escape'); await expect(tabs(page)).toHaveCount(9); await expect(front(page).locator('.tab-close')).toBeFocused();
});

test('correcting a text keeps its opacity', async ({ page }) => {
  await page.goto('/'); await saved(page); const opacity = page.getByLabel('Dekking'); await opacity.fill('30'); await tool(page, 'Tekst'); await surface(page).click({ position: { x: 80, y: 80 } }); await page.keyboard.type('Zacht'); await page.keyboard.press('Control+Enter');
  await opacity.fill('100'); await surface(page).click({ position: { x: 90, y: 90 } }); await expect(page.getByLabel('Tekstinhoud', { exact: true })).toHaveValue('Zacht'); await expect(opacity).toHaveValue('30');
});

test('opening several files from the desktop: one that cannot be read does not stop the others', async ({ page }) => {
  await page.addInitScript(bytes => {
    const files: [string, number[] | null][] = [['een.png', bytes], ['te groot.png', null], ['kapot.png', [1, 2, 3]], ['twee.png', bytes]];
    Object.assign(window, { __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} }, __TAURI_INTERNALS__: { metadata: { currentWindow: { label: 'main' } }, transformCallback: () => 1, invoke: async (command: string) => {
      if (command === 'launch_file') return files[0]?.[0] ?? null;
      if (command === 'read_launch_file') { const [, data] = files.shift()!; if (!data) throw 'Only files up to 64 MB can be opened'; return Uint8Array.from(data).buffer; }
      return 1;
    } } });
  }, Array.from(photo(73, 41)));
  await page.goto('/'); await expect(tabs(page)).toHaveCount(2, { timeout: 20000 }); await expect(tabs(page).first()).toContainText('een'); await expect(front(page)).toContainText('twee');
  await expect(page.locator('.toast')).toContainText('Kon niet worden geopend: te groot.png, kapot.png');
});

test('an object cannot be dragged out of reach, and one that is out of sight comes back from the list', async ({ page }) => {
  await page.goto('/'); await saved(page); const outline = page.locator('.selection-outline');
  // How much of the selection lies on the canvas, in canvas pixels.
  const inSight = async () => { const box = (await outline.boundingBox())!, area = (await surface(page).boundingBox())!, scale = area.width / 1200; return [Math.min(area.x + area.width, box.x + box.width) - Math.max(area.x, box.x), Math.min(area.y + area.height, box.y + box.height) - Math.max(area.y, box.y)].map(value => value / scale); };
  await tool(page, 'Ellips'); await drag(page, [500, 300], [700, 500]); await tool(page, 'Objecten selecteren');
  for (const [from, to] of [[[600, 400], [1400, 1100]], [[1160, 760], [-900, -700]]] as [[number, number], [number, number]][]) {
    await drag(page, from, to); const [w, h] = await inSight(); expect(w).toBeGreaterThan(45); expect(h).toBeGreaterThan(45);
  }
  // Still there to pick up, and to bring back.
  await drag(page, [20, 20], [600, 400]); const [w, h] = await inSight(); expect(w).toBeGreaterThan(200); expect(h).toBeGreaterThan(200);
  // Everything at once: none of them goes out of sight.
  await tool(page, 'Rechthoek'); await drag(page, [50, 50], [150, 150]); await page.keyboard.press('Control+a'); await drag(page, [100, 100], [1190, 100]);
  for (const name of ['Ellips', 'Rechthoek']) { await items(page).filter({ hasText: name }).click(); const [seen] = await inSight(); expect(seen, name).toBeGreaterThan(25); } await expect(page.locator('.toast').filter({ hasText: 'buiten beeld' })).toHaveCount(0);
  // A drawing from before: the object lies outside, with its fill.
  await page.waitForTimeout(600); await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>(resolve => { const request = indexedDB.open('openaec-paint', 1); request.onsuccess = () => resolve(request.result); });
    await new Promise<void>(resolve => { const tx = db.transaction('drafts', 'readwrite'); tx.objectStore('drafts').put({ format: 'openaec-paint', version: 1, name: 'Kwijt', width: 1200, height: 800, retainVectors: true, background: '#ffffff', operations: [{ type: 'rectangle', from: { x: 1500, y: 200 }, to: { x: 1700, y: 400 }, filled: true, color: '#dc2626', size: 4, opacity: 1 }] }, 'current'); tx.oncomplete = () => resolve(); }); db.close();
  });
  await page.reload(); await saved(page); await expect(items(page)).toHaveCount(1); await items(page).click();
  await expect(page.locator('.toast')).toContainText('buiten beeld'); await expect.poll(() => color(page, 1100, 300)).toEqual([220, 38, 38, 255]); await expect(outline).toBeVisible();
  await drag(page, [1100, 300], [600, 300]); await expect.poll(() => color(page, 600, 300)).toEqual([220, 38, 38, 255]);
});

test('every corner and side of a shape can be pulled, and both ends of a line', async ({ page }) => {
  await page.goto('/'); await saved(page); const outline = page.locator('.selection-outline');
  const bounds = async () => { const box = (await outline.boundingBox())!, area = (await surface(page).boundingBox())!, scale = area.width / 1200; return [box.x - area.x, box.y - area.y, box.x - area.x + box.width, box.y - area.y + box.height].map(value => Math.round(value / scale)); };
  const near = async (expected: number[]) => { const found = await bounds(); found.forEach((value, i) => expect(Math.abs(value - expected[i]), `${found} for ${expected}`).toBeLessThanOrEqual(3)); };
  await tool(page, 'Rechthoek'); await drag(page, [304, 304], [596, 496]); await page.locator('.palette button[title="#dc2626"]').click(); await tool(page, 'Vullen'); await drag(page, [450, 400], [450, 400]); await expect(items(page)).toHaveCount(2);
  await tool(page, 'Objecten selecteren'); await drag(page, [450, 400], [450, 400]); await near([300, 300, 600, 500]); await expect(outline.locator('i')).toHaveCount(8);
  await drag(page, [600, 400], [700, 420]); await near([300, 300, 700, 500]); // right side: the height stays
  await drag(page, [500, 300], [480, 200]); await near([300, 200, 700, 500]); // top
  await drag(page, [300, 200], [200, 150]); await near([200, 150, 700, 500]); // top left
  await drag(page, [200, 500], [250, 600]); await near([250, 150, 700, 600]); // bottom left
  await drag(page, [250, 375], [100, 375]); await near([100, 150, 700, 600]); // left
  for (const [x, y] of [[115, 165], [685, 585], [115, 585], [685, 165], [400, 375]]) await expect.poll(() => color(page, x, y)).toEqual([220, 38, 38, 255]); // the fill came along, up to the line
  expect(await color(page, 103, 375)).toEqual(grey); expect(await color(page, 90, 375)).toEqual(white);
  // Past the other side it stops; Shift keeps the proportions; every pull is one step to undo.
  await drag(page, [700, 375], [20, 375]); const [left, , right] = await bounds(); expect(left).toBeGreaterThanOrEqual(97); expect(right).toBeGreaterThan(left); await page.keyboard.press('Control+z'); await near([100, 150, 700, 600]);
  await page.keyboard.down('Shift'); await drag(page, [700, 600], [1000, 610]); await page.keyboard.up('Shift'); const [x0, y0, x1, y1] = await bounds(); expect((x1 - x0) / (y1 - y0)).toBeCloseTo(600 / 450, 1);
  await page.keyboard.press('Control+a'); await page.keyboard.press('Delete');
  await tool(page, 'Lijn'); await drag(page, [200, 200], [500, 200]); await tool(page, 'Objecten selecteren'); await drag(page, [350, 200], [350, 200]); await expect(outline.locator('i')).toHaveCount(2);
  await drag(page, [500, 200], [500, 600]); await expect.poll(() => color(page, 350, 400)).toEqual(grey); await drag(page, [200, 200], [900, 600]); await expect.poll(() => color(page, 700, 600)).toEqual(grey); await expect(items(page)).toHaveCount(1);
});

test('a photo and a text keep their proportions at the corners', async ({ page }) => {
  await page.goto('/'); await saved(page); await picker(page).setInputFiles({ name: 'foto.png', mimeType: 'image/png', buffer: photo(800, 400) }); await expect(page.locator('.canvas-caption')).toContainText('800 × 400');
  const pull = async (from: [number, number], to: [number, number]) => { const box = (await surface(page).boundingBox())!, scale = box.width / 800; await page.mouse.move(box.x + from[0] * scale, box.y + from[1] * scale); await page.mouse.down(); await page.mouse.move(box.x + to[0] * scale, box.y + to[1] * scale, { steps: 6 }); await page.mouse.up(); };
  const ratio = async () => { const box = (await page.locator('.selection-outline').boundingBox())!; return box.width / box.height; };
  await tool(page, 'Objecten selecteren'); await pull([400, 200], [400, 200]); await pull([797, 397], [400, 390]); expect(await ratio()).toBeCloseTo(2, 1);
  await tool(page, 'Tekst'); await surface(page).click({ position: { x: 60, y: 40 } }); await page.keyboard.type('Balk'); await page.keyboard.press('Control+Enter'); await tool(page, 'Objecten selecteren'); await expect(page.locator('.selection-outline i')).toHaveCount(4);
  const before = await ratio(), box = (await page.locator('.selection-outline').boundingBox())!; await page.mouse.move(box.x + box.width - 1, box.y + box.height - 1); await page.mouse.down(); await page.mouse.move(box.x + box.width * 2, box.y + box.height + 5, { steps: 5 }); await page.mouse.up();
  expect(await ratio()).toBeCloseTo(before, 1); expect((await page.locator('.selection-outline').boundingBox())!.width).toBeGreaterThan(box.width * 1.6);
});

/** Every key and what is in it, and a way to add drafts as an earlier version or a failed save left them. */
const stored = (page: Page, put: Record<string, unknown> = {}, remove: string[] = []) => page.evaluate(async ([values, gone]) => {
  const db = await new Promise<IDBDatabase>(resolve => { const request = indexedDB.open('openaec-paint', 1); request.onsuccess = () => resolve(request.result); });
  const tx = db.transaction('drafts', 'readwrite'), drafts = tx.objectStore('drafts'); for (const [key, value] of Object.entries(values)) drafts.put(value, key); for (const key of gone) drafts.delete(key);
  const keys = drafts.getAllKeys(); await new Promise<void>(resolve => { tx.oncomplete = () => resolve(); }); db.close(); return keys.result.map(String);
}, [put, remove] as const);
const sketch = (type: string, name: string) => ({ format: 'openaec-paint', version: 1, name, width: 1200, height: 800, retainVectors: true, background: '#ffffff', operations: [{ type, from: { x: 100, y: 100 }, to: { x: 300, y: 300 }, filled: false, color: '#000000', size: 4, opacity: 1 }] });
/** A window without the memory of an earlier one, after all others are closed. */
const fresh = async (page: Page) => { await page.evaluate(() => sessionStorage.removeItem('paint-draft')); await page.reload(); await saved(page); };

test('a failed write while taking over closed windows is tried again, and hides nothing', async ({ page }) => {
  await page.goto('/'); await saved(page); await stored(page, { current: sketch('rectangle', 'Een'), 'draft-a': sketch('ellipse', 'Twee'), 'draft-b': sketch('line', 'Drie') }, ['tabs-current']);
  await page.addInitScript(() => { let refuse = sessionStorage.getItem('refuse') === 'yes'; const put = IDBObjectStore.prototype.put; IDBObjectStore.prototype.put = function (value, key) { const request = put.call(this, value, key); if (refuse && String(key).startsWith('tabs-')) { refuse = false; this.transaction.abort(); } return request; }; });
  await page.evaluate(() => sessionStorage.setItem('refuse', 'yes')); await fresh(page); await expect(tabs(page)).toHaveCount(3);
  await page.evaluate(() => sessionStorage.removeItem('refuse')); await fresh(page); await expect(tabs(page)).toHaveCount(3);
  // The drawings stay where they were; nothing is copied, so a full disk is no obstacle.
  expect((await stored(page)).filter(key => !key.startsWith('saved-at') && !key.startsWith('tabs-')).sort()).toEqual(['current', 'draft-a', 'draft-b']);
});

test('a new drawing is stored together with the list that names it, and one without a list is found', async ({ page }) => {
  await page.addInitScript(() => { const put = IDBObjectStore.prototype.put; IDBObjectStore.prototype.put = function (value, key) { const request = put.call(this, value, key); if ((window as { full?: boolean }).full && String(key).startsWith('tabs-')) this.transaction.abort(); return request; }; });
  await page.goto('/'); await saved(page); await tool(page, 'Rechthoek'); await drag(page, [100, 100], [300, 300]); await saved(page);
  const failed = page.getByText('Concept opslaan mislukt', { exact: false }).first();
  await page.evaluate(() => { (window as { full?: boolean }).full = true; }); await create(page); await tool(page, 'Ellips'); await drag(page, [100, 100], [300, 300]); await expect(failed).toBeVisible();
  await page.evaluate(() => { (window as { full?: boolean }).full = false; }); await drag(page, [400, 100], [600, 300]); await saved(page); await expect(failed).toHaveCount(0);
  await page.reload(); await saved(page); await expect(tabs(page)).toHaveCount(2); await expect(items(page)).toHaveCount(2);
  await stored(page, { 'tab-kwijt': sketch('line', 'Zonder lijst') }); await fresh(page); await expect(tabs(page)).toHaveCount(3); await expect(page.locator('.document-tabs')).toContainText('Zonder lijst');
});

test('a window that comes back blank also takes over closed windows, and a change by an older version is seen', async ({ page }) => {
  await page.goto('/'); await saved(page); await stored(page, { 'draft-a': sketch('ellipse', 'Dicht venster') }); await page.reload(); await saved(page); await expect(front(page)).toContainText('Dicht venster');
  // In a file, then moved by a version that does not know the list: the same number of objects, but not the same drawing.
  const event = page.waitForEvent('download'); await page.keyboard.press('Control+s'); await event; await expect(front(page).locator('.tab-dot')).toHaveCount(0); await page.waitForTimeout(300);
  await page.reload(); await saved(page); await expect(front(page).locator('.tab-dot')).toHaveCount(0);
  await page.waitForTimeout(300); const moved = sketch('ellipse', 'Dicht venster'); moved.operations[0].to.x = 500; await stored(page, { 'draft-a': moved }); await page.reload(); await saved(page); await expect(front(page).locator('.tab-dot')).toHaveCount(1);
});

test('doing something twice by accident does it once', async ({ page }) => {
  await page.goto('/'); await saved(page); const downloads: string[] = []; page.on('download', file => downloads.push(file.suggestedFilename()));
  // A shape without dragging, and a crop without dragging: nothing.
  await tool(page, 'Rechthoek'); await drag(page, [500, 500], [500, 500]); await page.getByRole('button', { name: 'Bijsnijden', exact: true }).click(); await drag(page, [500, 500], [501, 500]); await expect(items(page)).toHaveCount(0); await expect(page.locator('.canvas-caption')).toContainText('1200 × 800');
  // Filling twice, in one color and then in another.
  await tool(page, 'Rechthoek'); await drag(page, [300, 200], [600, 500]); await tool(page, 'Vullen'); const box = (await surface(page).boundingBox())!, at = [box.x + 450 * box.width / 1200, box.y + 350 * box.height / 800] as const;
  await page.mouse.dblclick(...at); await expect(items(page)).toHaveCount(2); await expect(page.locator('.processing-indicator')).toHaveCount(0); await page.mouse.click(...at); await page.waitForTimeout(400); await expect(items(page)).toHaveCount(2);
  await page.locator('.palette button[title="#dc2626"]').click(); await page.mouse.click(...at); await expect.poll(() => color(page, 450, 350)).toEqual([220, 38, 38, 255]); await expect(items(page)).toHaveCount(2);
  for (const count of [2, 1, 0]) { await page.keyboard.press('Control+z'); await expect(items(page)).toHaveCount(count); } for (let i = 0; i < 3; i++) await page.keyboard.press('Control+y'); await expect(items(page)).toHaveCount(2);
  // Saving and exporting.
  await page.getByRole('button', { name: 'Save', exact: true }).dblclick(); await page.waitForTimeout(700); expect(downloads).toEqual(['Untitled.ifcx']);
  // A button in a window above the canvas: the second click does not draw.
  await tool(page, 'Penseel'); await page.locator('.document-bar').getByRole('button', { name: 'Nieuw canvas' }).click(); await page.getByRole('button', { name: 'Canvas maken' }).dblclick(); await expect(tabs(page)).toHaveCount(2); await page.waitForTimeout(300); await expect(items(page)).toHaveCount(0);
  // The cross of a tab: only that tab, although the next one moves under the pointer.
  await create(page); await create(page); await tab(page, 'Untitled 2.ifcx').locator('.tab-close').dblclick(); await page.waitForTimeout(300); await expect(tabs(page)).toHaveCount(3);
  // Drawing at once on the new canvas still works.
  await page.waitForTimeout(500); await drag(page, [200, 200], [400, 300]); await expect(items(page)).toHaveCount(1);
});

test('no drawing is ever in two windows', async ({ page, context }) => {
  await page.goto('/'); await saved(page); await tool(page, 'Rechthoek'); await drag(page, [100, 100], [300, 300]); await saved(page); await page.waitForTimeout(200);
  // The second window is blank, and takes the drawing over when it is reloaded after the first has closed.
  const second = await context.newPage(); await second.goto('/'); await saved(second); await expect(items(second)).toHaveCount(0); await page.close();
  for (let i = 0; i < 2; i++) { await second.reload(); await saved(second); await expect(items(second)).toHaveCount(1); }
  const third = await context.newPage(); await third.goto('/'); await saved(third); await expect(items(third)).toHaveCount(0);
  await tool(third, 'Ellips'); await drag(third, [100, 100], [300, 300]); await second.bringToFront(); await tool(second, 'Lijn'); await drag(second, [400, 100], [600, 300]); await saved(second); await saved(third); await second.waitForTimeout(300);
  await second.reload(); await saved(second); await expect(items(second)).toHaveCount(2); await third.reload(); await saved(third); await expect(items(third)).toHaveCount(1); await expect(items(third)).toContainText('Ellips');
  // A draft in no list, and two windows that start together: one of them gets it.
  await stored(second, { 'tab-los': sketch('line', 'Los') }); await third.close(); await second.close();
  const both = await Promise.all([context.newPage(), context.newPage()]); await Promise.all(both.map(item => item.goto('/'))); for (const item of both) { await item.bringToFront(); await saved(item); }
  const names = (await Promise.all(both.map(item => tabs(item).allTextContents()))).flat(); expect(names.filter(name => name === 'Los.ifcx')).toHaveLength(1);
  const lists = await both[0].evaluate(async () => { const db = await new Promise<IDBDatabase>(resolve => { const request = indexedDB.open('openaec-paint', 1); request.onsuccess = () => resolve(request.result); }); const drafts = db.transaction('drafts').objectStore('drafts'), all = drafts.getAll(IDBKeyRange.bound('tabs-', 'tabs-~')); await new Promise(resolve => { all.onsuccess = resolve; }); db.close(); return (all.result as { ids: string[] }[]).flatMap(list => list.ids); });
  expect(new Set(lists).size).toBe(lists.length);
});

test('a window that starts while another one saves does not take its drawings', async ({ page, context }) => {
  // Only the locks and the drafts of the other window matter, so a page without Paint plays it.
  await page.goto('/'); await saved(page); await page.route('**/other-window', route => route.fulfill({ contentType: 'text/html', body: '' })); await page.goto('/other-window');
  const list = (id: string) => ({ ids: [id], active: id, saved: {} });
  await stored(page, { 'tab-1': sketch('line', 'Een'), 'current': sketch('line', 'Twee'), 'tabs-draft-a': list('tab-1'), 'tabs-draft-b': list('current') }, ['tabs-current', 'saved-at-current']);
  // Window a is open, and has taken over the drawing of window b, which was closed.
  await page.evaluate(() => { for (const id of ['draft-a', 'draft-b']) void navigator.locks.request(`paint-draft-${id}`, () => new Promise(() => {})); });
  const second = await context.newPage();
  // It writes that in its list at the very moment the second window has read the old one.
  await second.addInitScript(() => {
    const get = IDBObjectStore.prototype.get, moment = window as { moved?: boolean };
    IDBObjectStore.prototype.get = function (key) {
      const request = get.call(this, key);
      if (key === 'tabs-draft-a' && !moment.moved) {
        moment.moved = true; const drafts = this.transaction.db.transaction('drafts', 'readwrite').objectStore('drafts');
        drafts.put({ ids: ['tab-1', 'current'], active: 'tab-1', saved: {} }, 'tabs-draft-a'); drafts.delete('tabs-draft-b');
      }
      return request;
    };
  });
  await second.goto('/'); await saved(second);
  expect(await second.evaluate(() => (window as { moved?: boolean }).moved)).toBe(true);
  await expect(tabs(second)).toHaveCount(1); await expect(tabs(second)).not.toContainText('Twee'); await expect(items(second)).toHaveCount(0);
});

test('a drawing in no list that another window lists at the last moment stays with that window', async ({ page, context }) => {
  await page.goto('/'); await saved(page); await page.route('**/other-window', route => route.fulfill({ contentType: 'text/html', body: '' })); await page.goto('/other-window');
  const list = (id: string) => ({ ids: [id], active: id, saved: {} });
  await stored(page, { 'tab-1': sketch('line', 'Een'), 'tab-2': sketch('line', 'Los'), 'tabs-draft-a': list('tab-1') }, ['current', 'tabs-current', 'saved-at-current']);
  await page.evaluate(() => { void navigator.locks.request('paint-draft-draft-a', () => new Promise(() => {})); });
  const second = await context.newPage();
  // Between the look at the lists and the claim, window a lists the drawing it had taken.
  await second.addInitScript(() => {
    const request = LockManager.prototype.request as (...all: unknown[]) => Promise<unknown>, moment = window as { moved?: boolean };
    LockManager.prototype.request = async function (this: LockManager, ...all: unknown[]) {
      if (all[0] === 'paint-draft-tab-2') {
        const db = await new Promise<IDBDatabase>(resolve => { const open = indexedDB.open('openaec-paint', 1); open.onsuccess = () => resolve(open.result); });
        const tx = db.transaction('drafts', 'readwrite'); tx.objectStore('drafts').put({ ids: ['tab-1', 'tab-2'], active: 'tab-1', saved: {} }, 'tabs-draft-a');
        await new Promise<void>(resolve => { tx.oncomplete = () => resolve(); }); db.close(); moment.moved = true;
      }
      return request.apply(this, all);
    } as typeof LockManager.prototype.request;
  });
  await second.goto('/'); await saved(second);
  expect(await second.evaluate(() => (window as { moved?: boolean }).moved)).toBe(true);
  await expect(tabs(second)).toHaveCount(1); await expect(tabs(second)).not.toContainText('Los'); await expect(items(second)).toHaveCount(0);
});

test('a save that failed is not repeated over newer work', async ({ page }) => {
  await page.addInitScript(() => { const put = IDBObjectStore.prototype.put; IDBObjectStore.prototype.put = function (value, key) { const request = put.call(this, value, key), slow = window as { once?: boolean }; if (slow.once && String(key) === 'current') { slow.once = false; const { transaction } = this, until = performance.now() + 300; (transaction as { commit?: unknown }).commit = () => {}; const wait = () => { if (performance.now() > until) transaction.abort(); else this.count().onsuccess = wait; }; wait(); } return request; }; });
  await page.goto('/'); await saved(page); await tool(page, 'Rechthoek'); await drag(page, [100, 100], [200, 200]); await saved(page); await page.waitForTimeout(600);
  await page.evaluate(() => { (window as { once?: boolean }).once = true; }); await drag(page, [300, 100], [400, 200]); await drag(page, [500, 100], [600, 200]); await expect(items(page)).toHaveCount(3); await page.waitForTimeout(900); await saved(page);
  await page.reload(); await saved(page); await expect(items(page)).toHaveCount(3);
});

test('after filling and Undo, Delete never takes another object', async ({ page }) => {
  await page.goto('/'); await saved(page); await tool(page, 'Rechthoek'); for (const x of [100, 400, 700]) await drag(page, [x, 200], [x + 200, 400]);
  await tool(page, 'Objecten selecteren'); await drag(page, [200, 300], [200, 300]); await tool(page, 'Vullen'); await drag(page, [200, 300], [200, 300]); await expect(items(page)).toHaveCount(4);
  await page.keyboard.press('Control+z'); await expect(items(page)).toHaveCount(3); await tool(page, 'Objecten selecteren'); await page.keyboard.press('Delete'); await expect(items(page)).toHaveCount(3);
  await drag(page, [200, 300], [200, 300]); await page.keyboard.press('Delete'); await expect(items(page)).toHaveCount(2);
  await expect.poll(() => color(page, 100, 300)).toEqual(white); for (const x of [400, 700]) expect(await color(page, x, 300)).toEqual(grey);
});

test('a filled shape dragged over another lies on top of it, and text can be dragged into it', async ({ page }) => {
  await page.goto('/'); await saved(page); const red = [220, 38, 38, 255], blue = [37, 99, 235, 255], pick = (value: string) => page.locator(`.palette button[title="${value}"]`).click();
  await tool(page, 'Rechthoek'); await drag(page, [100, 100], [300, 300]); await tool(page, 'Tekst'); const box = (await surface(page).boundingBox())!, scale = box.width / 1200; await surface(page).click({ position: { x: 900 * scale, y: 600 * scale } }); await page.keyboard.type('HHHH'); await page.keyboard.press('Control+Enter');
  await tool(page, 'Rechthoek'); await page.getByLabel('Grootte', { exact: true }).fill('8'); await drag(page, [500, 100], [700, 300]);
  await tool(page, 'Vullen'); await pick('#dc2626'); await drag(page, [200, 200], [200, 200]); await pick('#2563eb'); await drag(page, [600, 200], [600, 200]); await expect(items(page)).toHaveCount(5); await expect.poll(() => color(page, 600, 200)).toEqual(blue);
  await tool(page, 'Objecten selecteren'); await drag(page, [600, 200], [350, 260]); // blue over the corner of red
  await expect.poll(() => color(page, 330, 200)).toEqual(blue); await page.waitForTimeout(200); for (const [x, y] of [[320, 220], [270, 300], [300, 220]]) expect(await color(page, x, y), `${x},${y}`).toEqual(blue); expect(await color(page, 200, 200)).toEqual(red);
  await drag(page, [150, 200], [400, 350]); await expect.poll(() => color(page, 370, 300)).toEqual(red); expect(await color(page, 450, 300)).toEqual(red); // and red over blue
  // The text was drawn before both fills, and is in sight in the box; it stays there when the box moves a little.
  const letters = (x0: number, y0: number, x1: number, y1: number) => page.locator('canvas.drawing').first().evaluate((element, [a, b, c, d, w]) => { const canvas = element as HTMLCanvasElement, s = canvas.width / w, data = canvas.getContext('2d')!.getImageData(a * s, b * s, (c - a) * s, (d - b) * s).data; let n = 0; for (let i = 0; i < data.length; i += 4) if (data[i] < 90 && data[i + 1] < 90 && data[i + 2] < 90) n++; return n; }, [x0, y0, x1, y1, 1200]);
  await drag(page, [910, 615], [420, 395]); await expect.poll(() => letters(400, 375, 510, 425)).toBeGreaterThan(60);
  await expect(page.locator('.history-item.picked')).toContainText('Tekst'); await drag(page, [370, 300], [376, 303]); await page.waitForTimeout(300); expect(await letters(400, 375, 510, 425)).toBeGreaterThan(60);
});

test('dragging a box right after filling it takes the color along', async ({ page }) => {
  await page.goto('/'); await saved(page); await picker(page).setInputFiles({ name: 'groot.png', mimeType: 'image/png', buffer: photo(3400, 2400) }); await expect(page.locator('.canvas-caption')).toContainText('3400');
  await page.getByLabel('Grootte', { exact: true }).fill('20'); await tool(page, 'Rechthoek'); await drag(page, [300, 300], [900, 900]); await page.locator('.palette button[title="#dc2626"]').click(); await tool(page, 'Vullen'); await tool(page, 'Objecten selecteren'); await tool(page, 'Vullen');
  const box = (await surface(page).boundingBox())!, at = (x: number, y: number) => [box.x + x * box.width / 3400, box.y + y * box.height / 2400] as const;
  await page.mouse.click(...at(600, 600)); await page.keyboard.press('v'); await page.mouse.move(...at(500, 500)); await page.mouse.down(); await page.mouse.move(...at(1700, 1300), { steps: 3 }); await page.mouse.up();
  await expect(items(page)).toHaveCount(3, { timeout: 15000 }); await expect(page.locator('.processing-indicator')).toHaveCount(0, { timeout: 15000 });
  await expect.poll(() => color(page, 1800, 1400)).toEqual([220, 38, 38, 255]); for (const [x, y] of [[600, 600], [3000, 2000], [1300, 600]]) expect(await color(page, x, y), `${x},${y}`).toEqual([37, 99, 235, 255]);
});

test('small and thick objects are moved by their middle and do not creep, and a text grows by pulling sideways', async ({ page }) => {
  await page.goto('/'); await saved(page); const outline = page.locator('.selection-outline'), size = async () => { const box = (await outline.boundingBox())!, scale = (await surface(page).boundingBox())!.width / 1200; return { x: box.x / scale, width: box.width / scale, right: (box.x + box.width) / scale }; };
  await page.getByLabel('Grootte', { exact: true }).fill('14'); await drag(page, [300, 300], [300, 300]); await tool(page, 'Objecten selecteren'); await drag(page, [300, 300], [300, 300]); const dot = await size(); await drag(page, [300, 300], [500, 300]);
  expect((await size()).width).toBeCloseTo(dot.width, 0); await expect.poll(() => color(page, 500, 300)).toEqual(grey);
  await page.getByLabel('Grootte', { exact: true }).fill('60'); await tool(page, 'Rechthoek'); await drag(page, [600, 400], [900, 600]); await tool(page, 'Objecten selecteren'); await drag(page, [600, 450], [600, 450]); const thick = await size();
  await drag(page, [570, 500], [1100, 500]); expect(Math.abs((await size()).right - thick.right)).toBeLessThan(3);
  await tool(page, 'Tekst'); await page.getByLabel('Grootte', { exact: true }).fill('40'); await surface(page).click({ position: { x: 60, y: 60 } }); await page.keyboard.type('Balk'); await page.keyboard.press('Control+Enter'); await tool(page, 'Objecten selecteren');
  const box = (await outline.boundingBox())!; for (const factor of [1.8, .8]) { const now = (await outline.boundingBox())!; await page.mouse.move(now.x + now.width - 1, now.y + now.height - 1); await page.mouse.down(); await page.mouse.move(now.x + now.width * factor, now.y + now.height - 1, { steps: 4 }); await page.mouse.up(); expect((await outline.boundingBox())!.width / now.width).toBeCloseTo(factor, 1); } expect(box.width).toBeGreaterThan(0);
});

test('after inverting the colors, shapes and text are still objects of their own', async ({ page }) => {
  await page.goto('/'); await saved(page); await tool(page, 'Rechthoek'); await drag(page, [300, 200], [600, 500]); await page.locator('.palette button[title="#dc2626"]').click(); await tool(page, 'Vullen'); await drag(page, [450, 350], [450, 350]);
  await tool(page, 'Tekst'); await surface(page).click({ position: { x: 80, y: 80 } }); await page.keyboard.type('Peil'); await page.keyboard.press('Control+Enter'); await expect(items(page)).toHaveCount(3);
  const filter = async (name: string) => { await page.locator('.ribbon-tabs').getByRole('button', { name: 'Afbeelding', exact: true }).click(); await page.getByRole('button', { name, exact: true }).click(); await expect(page.locator('.processing-indicator')).toHaveCount(0); await page.locator('.ribbon-tabs').getByRole('button', { name: 'Start', exact: true }).click(); };
  await filter('Kleuren omkeren'); await expect.poll(() => color(page, 50, 700)).toEqual([0, 0, 0, 255]); expect(await color(page, 450, 350)).toEqual([35, 217, 217, 255]); expect(await color(page, 300, 350)).toEqual([227, 230, 232, 255]); await expect(items(page)).toHaveCount(3);
  await tool(page, 'Objecten selecteren'); await drag(page, [450, 350], [850, 350]); await expect.poll(() => color(page, 850, 350)).toEqual([35, 217, 217, 255]); expect(await color(page, 450, 350)).toEqual([0, 0, 0, 255]);
  await tool(page, 'Tekst'); await surface(page).click({ position: { x: 88, y: 92 } }); await expect(page.getByLabel('Tekstinhoud', { exact: true })).toHaveValue('Peil'); await page.keyboard.press('Escape');
  await filter('Kleuren omkeren'); await expect.poll(() => color(page, 50, 700)).toEqual(white); expect(await color(page, 850, 350)).toEqual([220, 38, 38, 255]);
  await page.keyboard.press('Control+z'); await expect.poll(() => color(page, 50, 700)).toEqual([0, 0, 0, 255]);
});
const ribbon = (page: Page, name: string) => page.locator('.ribbon-tabs').getByRole('button', { name, exact: true }).click();
const paintColor = (page: Page, hex: string) => page.locator(`.palette button[title="${hex}"]`).click();
test('the handles stand on the corners of the object', async ({ page }) => {
  await page.goto('/'); await saved(page); await tool(page, 'Rechthoek'); await drag(page, [300, 200], [600, 400]); await tool(page, 'Objecten selecteren'); await drag(page, [300, 300], [300, 300]);
  const [frame, first] = await Promise.all([page.locator('.selection-outline').boundingBox(), page.locator('.selection-outline i').first().boundingBox()]);
  const middles = await page.locator('.selection-outline i').evaluateAll(list => list.map(i => { const { x, y, width, height } = i.getBoundingClientRect(); return [x + width / 2, y + height / 2]; }));
  expect(first).toBeTruthy();
  for (const [x, y] of [[frame!.x, frame!.y], [frame!.x + frame!.width, frame!.y + frame!.height]]) expect(Math.min(...middles.map(([mx, my]) => Math.hypot(mx - x, my - y)))).toBeLessThan(2.5);
  expect(new Set(await page.locator('.selection-outline i').evaluateAll(list => list.map(i => getComputedStyle(i).backgroundColor))).size).toBe(1);
});
test('a text that just fits in a filled label stays in sight when the label is moved', async ({ page }) => {
  await page.goto('/'); await saved(page); await tool(page, 'Rechthoek'); await drag(page, [280, 180], [660, 290]); await paintColor(page, '#f59e0b'); await tool(page, 'Vullen'); await drag(page, [470, 235], [470, 235]); await expect(items(page)).toHaveCount(2);
  await paintColor(page, '#36363e'); await tool(page, 'Tekst'); await drag(page, [310, 210], [310, 210]); await page.keyboard.type('Scheur in kozijn 12'); await page.keyboard.press('Control+Enter'); await expect(items(page)).toHaveCount(3);
  const dark = () => page.locator('canvas.drawing').first().evaluate(element => { const c = element as HTMLCanvasElement, w = Number(/(\d+) ×/.exec(document.querySelector('.canvas-caption')!.textContent!)![1]), k = c.width / w, { data } = c.getContext('2d')!.getImageData(300 * k, 205 * k, 340 * k, 45 * k); let n = 0; for (let i = 0; i < data.length; i += 4) if (data[i] < 90) n++; return n; });
  const before = await dark(); expect(before).toBeGreaterThan(200);
  await tool(page, 'Objecten selecteren'); await drag(page, [900, 700], [900, 700]); await drag(page, [290, 280], [300, 286]);
  await expect.poll(async () => await dark() / before).toBeGreaterThan(.8);
});
test('Delete during a drag takes nothing away, and saving works from a slider and while typing', async ({ page }) => {
  await page.goto('/'); await saved(page); await tool(page, 'Rechthoek'); for (const x of [100, 400, 700]) await drag(page, [x, 200], [x + 150, 350]);
  await tool(page, 'Objecten selecteren'); const box = (await surface(page).boundingBox())!, k = box.width / Number(/(\d+) ×/.exec((await page.locator('.canvas-caption').textContent())!)![1]);
  await page.mouse.move(box.x + 100 * k, box.y + 275 * k); await page.mouse.down(); await page.mouse.move(box.x + 100 * k, box.y + 475 * k, { steps: 5 }); await page.keyboard.press('Delete'); await page.mouse.up();
  await expect(items(page)).toHaveCount(3); expect(await color(page, 400, 275)).toEqual(grey); expect(await color(page, 700, 275)).toEqual(grey); await expect.poll(() => color(page, 100, 475)).toEqual(grey);
  await page.locator('input[type=range]').first().focus(); let file = page.waitForEvent('download'); await page.keyboard.press('Control+s'); await file;
  await tool(page, 'Tekst'); await drag(page, [100, 650], [100, 650]); await page.keyboard.type('Zolder'); file = page.waitForEvent('download'); await page.keyboard.press('Control+s');
  expect(readFileSync((await (await file).path())!, 'utf8')).toContain('Zolder');
});
test('keys leave the drawing alone while the File panel is open, and Enter makes the new canvas', async ({ page }) => {
  await page.goto('/'); await saved(page); await tool(page, 'Rechthoek'); await drag(page, [300, 200], [600, 400]); await tool(page, 'Objecten selecteren'); await drag(page, [300, 300], [300, 300]);
  await ribbon(page, 'Bestand'); await page.waitForTimeout(400); await page.keyboard.press('Delete'); await page.keyboard.press('Escape'); await expect(items(page)).toHaveCount(1);
  await page.locator('.document-bar').getByRole('button', { name: 'Nieuw canvas' }).click(); await expect(page.locator('dialog[open]')).toBeVisible(); await page.keyboard.press('Enter'); await expect(tabs(page)).toHaveCount(2);
});
test('a closed tab can be opened again', async ({ page }) => {
  await page.goto('/'); await saved(page); await tool(page, 'Rechthoek'); await drag(page, [300, 200], [600, 400]);
  const file = page.waitForEvent('download'); await page.keyboard.press('Control+s'); await file; await create(page); await saved(page);
  await tabs(page).first().locator('.tab-select').click(); await expect(items(page)).toHaveCount(1); await tabs(page).first().getByRole('button', { name: /^Tabblad sluiten/ }).click(); await expect(tabs(page)).toHaveCount(1);
  await page.getByRole('button', { name: 'Weer openen' }).click(); await expect(tabs(page)).toHaveCount(2); await expect(items(page)).toHaveCount(1);
  await page.waitForTimeout(600); await saved(page); await page.reload(); await expect(tabs(page)).toHaveCount(2); await expect(items(page)).toHaveCount(1);
});
test('typed text can be read in every color and theme', async ({ page }) => {
  await page.goto('/'); await saved(page);
  for (const [hex, back] of [['#36363e', 'rgb(255, 255, 255)'], ['#ffffff', 'rgb(58, 58, 66)']]) {
    await paintColor(page, hex); await tool(page, 'Tekst'); await drag(page, [300, 300], [300, 300]);
    expect(await page.getByLabel('Tekstinhoud', { exact: true }).evaluate(field => getComputedStyle(field).backgroundColor)).toBe(back); await page.keyboard.press('Escape');
  }
});
test('everything deleted right after filling: the fill does not color the canvas', async ({ page }) => {
  await page.goto('/'); await saved(page); await picker(page).setInputFiles({ name: 'groot.png', mimeType: 'image/png', buffer: photo(3200, 2400) }); await expect(page.locator('.canvas-caption')).toContainText('3200'); await expect(page.locator('.processing-indicator')).toHaveCount(0);
  await tool(page, 'Rechthoek'); await drag(page, [600, 500], [1800, 1500]); await paintColor(page, '#dc2626'); await tool(page, 'Vullen'); await drag(page, [1200, 1000], [1200, 1000]);
  await page.keyboard.press('Control+a'); await page.keyboard.press('Delete'); await page.waitForTimeout(6000); await expect(items(page)).toHaveCount(0);
});
test('a drawing is called after its file', async ({ page }) => {
  await page.goto('/'); await saved(page); await tool(page, 'Rechthoek'); await drag(page, [300, 200], [600, 400]); const event = page.waitForEvent('download'); await page.keyboard.press('Control+s');
  const buffer = readFileSync((await (await event).path())!); await picker(page).setInputFiles({ name: 'Begane grond.ifcx', mimeType: 'application/json', buffer }); await page.locator('dialog[open] .primary').click(); await expect(front(page)).toContainText('Begane grond');
});
