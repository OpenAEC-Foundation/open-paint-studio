import { test, expect, type Page } from '@playwright/test';

// The buttons and keys of the platform build in the frame of the fake SuperCloud (issue #22, part 2): they work as in the
// browser, without errors or CSP violations. The workplace itself: werkplek.spec.ts.
type Werkplek = {
  addImage(name: string, width: number, height: number, color: string, type?: string): Promise<string>;
  start(options?: { bestand?: string; taal?: string; thema?: string }): void;
  run(name: string, args?: object): Promise<unknown>;
  problems: { soort: string }[];
};
type Host = Window & { werkplek: Werkplek };

async function press(page: Page, keys: string) {
  await page.frameLocator('iframe').locator('.workspace-topline').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press(keys);
}
const size = async (page: Page) => (await page.evaluate(() => (window as unknown as Host).werkplek.run('paint_stand')) as { gereedschap: { dikte: number } }).gereedschap.dikte;

test('ribbon buttons and keys work in the frame of the workplace', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  const id = await page.evaluate(() => (window as unknown as Host).werkplek.addImage('foto.png', 80, 64, '#2563eb'));
  await page.evaluate(bestand => (window as unknown as Host).werkplek.start({ bestand, taal: 'nl', thema: 'light' }), id);
  const app = page.frameLocator('iframe'), items = app.locator('.history-item'), width = app.locator('.dimension-pair > div').first();
  await expect(app.locator('.document-tab.active')).toContainText('foto.png'); await expect(app.locator('.processing-indicator')).toHaveCount(0);
  await expect(items).toHaveCount(1);
  // A button of the ribbon.
  await app.locator('.ribbon-tabs').getByRole('button', { name: 'Afbeelding', exact: true }).click();
  await app.locator('.paint-ribbon').getByRole('button', { name: '90° rechts', exact: true }).click(); await expect(width).toContainText('64');
  // A tool by its letter, and drawing with it.
  await press(page, 'r'); await expect(app.locator('canvas.input-canvas')).toHaveClass(/tool-rectangle/);
  const box = (await app.getByLabel('Drawing surface', { exact: true }).boundingBox())!;
  await page.mouse.move(box.x + box.width * .2, box.y + box.height * .2); await page.mouse.down(); await page.mouse.move(box.x + box.width * .8, box.y + box.height * .8, { steps: 5 }); await page.mouse.up();
  await expect(items).toHaveCount(2);
  // Undo and redo, the size and focus mode.
  await press(page, 'Control+z'); await expect(items).toHaveCount(1); await press(page, 'Control+y'); await expect(items).toHaveCount(2);
  await press(page, 'Control+z'); await press(page, 'Control+Shift+z'); await expect(items).toHaveCount(2);
  await press(page, 'Control+z'); await press(page, 'Control+z'); await expect(width).toContainText('80'); await press(page, 'Control+y'); await expect(width).toContainText('64');
  await press(page, '['); await press(page, ']'); await press(page, ']'); expect(await size(page)).toBe(9);
  await press(page, 'F11'); await expect(app.locator('.studio')).toHaveClass(/focus-mode/); await press(page, 'F11'); await expect(app.locator('.studio')).not.toHaveClass(/focus-mode/);
  // Save as in Docs.
  await press(page, 'Control+Shift+s'); await expect(app.getByRole('dialog')).toContainText('Opslaan als'); await app.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  expect(await page.evaluate(() => (window as unknown as Host).werkplek.problems), 'CSP violations or errors in the frame').toEqual([]);
  expect(errors, 'console errors').toEqual([]);
});

test('the frame of the workplace has no AI: no button, no request, nothing said about it', async ({ page }) => {
  const requests: string[] = [], said: string[] = [];
  page.on('request', request => requests.push(request.url())); page.on('console', message => said.push(message.text()));
  await page.goto('/');
  await page.evaluate(() => (window as unknown as Host).werkplek.start({ taal: 'nl', thema: 'light' }));
  const app = page.frameLocator('iframe');
  await expect(app.locator('.statusbar')).toBeVisible(); await page.waitForTimeout(1000);
  await expect(app.locator('.ai-status')).toHaveCount(0); await expect(app.getByRole('button', { name: 'Verbinden met AI' })).toHaveCount(0);
  // The window of AI is a chunk of its own: it is not even loaded, and nothing goes to the link of the desktop app.
  expect(requests.filter(url => /AiDialog|ipc\.localhost|127\.0\.0\.1:47831/.test(url))).toEqual([]);
  expect(said.filter(text => /\bAI\b|agent|assistant/i.test(text))).toEqual([]);
  expect(await page.evaluate(() => (window as unknown as Host).werkplek.problems)).toEqual([]);
});
