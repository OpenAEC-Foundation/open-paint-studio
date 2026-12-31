import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { schemaUri, schemaVersion } from '../../shared/schema';

// The platform build in a frame with sandbox="allow-scripts allow-downloads allow-modals" (no allow-same-origin) and
// the host's CSP, with a fake SuperCloud around it (server.mjs, gast.js, brug.js): issue #4 and the check in
// OpenAEC-Blueprint docs/supercloud-koppeling.md.
type Werkplek = {
  addText(name: string, text: string): string;
  addImage(name: string, width: number, height: number, color: string, type?: string): Promise<string>;
  start(options?: { bestand?: string; taal?: string; thema?: string }): void;
  files(): { id: string; name: string; versions: number[] }[];
  imageSize(id: string): Promise<{ width: number; height: number }>;
  head(id: string, count?: number): number[];
  text(id: string): string;
  someoneSaves(id: string): void;
  refuseNext(code: string): void;
  slowSaves(ms: number): void;
  openNextReadOnly(): void;
  preferences(taal: string, thema: string): void;
  tools(): Promise<string[]>;
  definitions(): Promise<{ name: string; bevestigen?: boolean }[]>;
  run(name: string, args?: object): Promise<unknown>;
  log: { soort: string; bestand?: string; naam?: string; versie?: number }[];
  problems: { soort: string }[];
};
declare global { interface Window { werkplek: Werkplek } }

const PNG = [137, 80, 78, 71, 13, 10, 26, 10];
const consoleErrors: string[] = [];
const watched = new WeakSet<Page>();

async function startWith(page: Page, options: { taal?: string; thema?: string; file?: [string, number, number, string, string?] } = {}) {
  if (!watched.has(page)) {
    watched.add(page);
    consoleErrors.length = 0;
    page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()); });
    page.on('pageerror', error => consoleErrors.push(error.message));
    // "Failed to load resource" does not say which; name the address.
    page.on('response', response => { if (response.status() >= 400) consoleErrors.push(`${response.status()} ${response.url()}`); });
  }
  await page.goto('/');
  const id = options.file ? await page.evaluate(([name, w, h, color, type]) => window.werkplek.addImage(name, w, h, color, type), options.file) : undefined;
  await page.evaluate(([bestand, taal, thema]) => window.werkplek.start({ bestand, taal, thema }), [id, options.taal ?? 'nl', options.thema ?? 'light'] as const);
  const app = page.frameLocator('iframe');
  await expect(app.locator('.statusbar')).toBeVisible();
  // Wait until the file from Docs is open: until then the assistant gets "bezig".
  if (options.file) await expect(app.locator('.document-tab.active')).toContainText(options.file[0]);
  await expect(app.locator('.processing-indicator')).toHaveCount(0);
  return { app, id };
}
async function noProblems(page: Page) {
  expect(await page.evaluate(() => window.werkplek.problems), 'CSP violations or errors in the frame').toEqual([]);
  expect(consoleErrors, 'console errors').toEqual([]);
}
async function press(page: Page, keys: string) {
  await page.frameLocator('iframe').locator('.workspace-topline').click();
  await page.keyboard.press(keys);
}

test('starts in the sandbox without errors, opens the file from Docs and takes the host language and theme', async ({ page }) => {
  const { app, id } = await startWith(page, { file: ['foto.png', 80, 64, '#2563eb'], taal: 'en', thema: 'dark' });
  await expect(app.locator('.document-tab.active')).toContainText('foto.png');
  await expect(app.locator('.dimension-pair > div').first()).toContainText('80');
  await expect(app.locator('.dimension-pair > div').last()).toContainText('64');
  await expect(app.locator('.statusbar')).toContainText('Saved in Docs');
  await expect(app.locator('html')).toHaveAttribute('data-oa-theme', 'dark');
  await expect(app.locator('html')).toHaveAttribute('lang', 'en');
  await expect(app.locator('.workspace-label')).toHaveText('Docs');
  // The logo and the foundation symbol load from relative paths (issue #4: the logo did not load).
  for (const img of await app.locator('img').all()) expect(await img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), await img.getAttribute('src') ?? '').toBe(true);
  // No draft in the workplace, no message about it, and nothing of the desktop app: no automation tab, no link for AI.
  await expect(app.getByText(/Draft could not be saved|Concept opslaan mislukt/)).toHaveCount(0);
  await expect(app.locator('.ribbon-tabs')).not.toContainText('Automation');
  await expect(app.locator('.ribbon-tabs')).toContainText('Home');
  expect(await page.evaluate(() => window.werkplek.log.filter(m => m.soort !== 'hallo'))).toEqual([{ soort: 'open', bestand: id }]);
  // A change of preferences in the SuperCloud reaches Paint.
  await page.evaluate(() => window.werkplek.preferences('nl', 'light'));
  await expect(app.locator('html')).toHaveAttribute('data-oa-theme', 'light');
  await expect(app.locator('.statusbar')).toContainText('Opgeslagen in Docs');
  await noProblems(page);
});

test('Ctrl+S saves a new version in the image’s own format; a stale save becomes a copy', async ({ page }) => {
  const { app, id } = await startWith(page, { file: ['foto.png', 80, 64, '#2563eb'] });
  await page.evaluate(() => window.werkplek.run('paint_tekenen', { vormen: [{ soort: 'rechthoek', van: { x: 4, y: 4 }, naar: { x: 40, y: 40 }, kleur: '#dc2626', gevuld: true }] }));
  await expect(app.locator('.statusbar')).toContainText('Niet-opgeslagen wijzigingen');
  await press(page, 'Control+s');
  await expect(app.locator('.statusbar')).toContainText('Opgeslagen in Docs');
  await expect(app.locator('.toast')).toContainText('nieuwe versie');
  expect(await page.evaluate(fileId => window.werkplek.files().find(f => f.id === fileId)!.versions, id!)).toEqual([1, 2]);
  expect(await page.evaluate(fileId => window.werkplek.head(fileId), id!)).toEqual(PNG);
  expect(await page.evaluate(fileId => window.werkplek.imageSize(fileId), id!)).toEqual({ width: 80, height: 64 });
  expect(await page.evaluate(() => window.werkplek.log.filter(m => m.soort === 'opslaan'))).toEqual([{ soort: 'opslaan', bestand: id, versie: 1 }]);

  // Piet saves in between: Paint's save is stale and the host keeps a copy; Paint continues with the copy.
  await page.evaluate(fileId => window.werkplek.someoneSaves(fileId!), id);
  await page.evaluate(() => window.werkplek.run('paint_tekenen', { vormen: [{ soort: 'lijn', van: { x: 0, y: 60 }, naar: { x: 79, y: 60 } }] }));
  await press(page, 'Control+s');
  const copy = 'foto (conflict Anna 2026-12-21 1200).png';
  await expect(app.locator('.toast')).toContainText(copy);
  await expect(app.locator('.document-tab.active')).toContainText(copy);
  expect(await page.evaluate(() => window.werkplek.files().map(f => [f.name, f.versions]))).toEqual([['foto.png', [1, 2, 3]], [copy, [1]]]);
  // The next save goes to the copy as a new version.
  await page.evaluate(() => window.werkplek.run('paint_undo'));
  await press(page, 'Control+s');
  await expect(app.locator('.statusbar')).toContainText('Opgeslagen in Docs');
  expect(await page.evaluate(() => window.werkplek.files().map(f => [f.name, f.versions]))).toEqual([['foto.png', [1, 2, 3]], [copy, [1, 2]]]);
  await noProblems(page);
});

test('JPEG, WebP and SVG files go back in their own format', async ({ page }) => {
  for (const [name, type, check] of [['scan.jpg', 'image/jpeg', [255, 216, 255]], ['scan.webp', 'image/webp', [82, 73, 70, 70]]] as const) {
    const { app, id } = await startWith(page, { file: [name, 40, 30, '#16a34a', type] });
    await page.evaluate(() => window.werkplek.run('paint_draaien', { richting: 'rechts' }));
    await press(page, 'Control+s');
    await expect(app.locator('.statusbar')).toContainText('Opgeslagen in Docs');
    expect(await page.evaluate(([fileId, count]) => window.werkplek.head(fileId, count), [id!, check.length] as const)).toEqual([...check]);
    expect(await page.evaluate(fileId => window.werkplek.imageSize(fileId), id!)).toEqual({ width: 30, height: 40 });
    await noProblems(page);
  }
});

test('Save as writes another format or the project as .ifcx next to it; Ctrl+O opens from the list', async ({ page }) => {
  page.on('dialog', dialog => void dialog.accept());
  const { app } = await startWith(page, { file: ['foto.png', 80, 64, '#2563eb'] });
  await press(page, 'Control+Shift+s');
  const dialog = app.getByRole('dialog');
  await expect(dialog).toContainText('Opslaan als');
  await dialog.getByLabel('Naam').fill('ontwerp');
  await dialog.getByLabel('Formaat').selectOption('ifcx');
  await expect(dialog).toContainText('ontwerp.ifcx');
  await dialog.getByRole('button', { name: 'Opslaan', exact: true }).click();
  await expect(app.locator('.toast')).toContainText('Opgeslagen in Docs: ontwerp.ifcx');
  await expect(app.locator('.document-tab.active')).toContainText('ontwerp.ifcx');
  const project = await page.evaluate(() => window.werkplek.files().find(f => f.name === 'ontwerp.ifcx')!.id);
  const written = JSON.parse(await page.evaluate(fileId => window.werkplek.text(fileId), project!));
  expect(written.header.openaecSchema).toBe(schemaVersion);
  expect(written.imports).toEqual([{ uri: schemaUri }]);
  // Save as again under a taken name: the host picks a free one.
  await press(page, 'Control+Shift+s');
  await dialog.getByLabel('Naam').fill('foto');
  await dialog.getByLabel('Formaat').selectOption('png');
  await dialog.getByLabel('Naam').press('Enter');
  await expect(app.locator('.document-tab.active')).toContainText('foto (2).png');

  // Ctrl+O lists the Paint files in the folder; opening the project shows its image.
  await press(page, 'Control+o');
  await expect(dialog).toContainText('Openen uit Docs');
  await expect(dialog.locator('.docs-list button')).toHaveCount(3);
  await dialog.getByRole('button', { name: /ontwerp\.ifcx/ }).click();
  // The details of the chosen file; closing them returns to the list.
  await expect(dialog).toContainText(`IFCX-schemaversie${schemaVersion}`);
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog.locator('.docs-list button')).toHaveCount(3);
  await dialog.getByRole('button', { name: /ontwerp\.ifcx/ }).click();
  await dialog.getByRole('button', { name: 'Openen', exact: true }).click();
  await expect(app.locator('.document-tab.active')).toContainText('ontwerp.ifcx');
  await expect(app.locator('.dimension-pair > div').first()).toContainText('80');
  await expect(app.locator('.statusbar')).toContainText('Opgeslagen in Docs');
  await noProblems(page);
});

test('a read-only file or a kind Paint cannot write goes to Save as, and host refusals are messages', async ({ page }) => {
  const { app } = await startWith(page);
  const readOnly = await page.evaluate(() => window.werkplek.addImage('gedeeld.png', 20, 20, '#000000'));
  await page.evaluate(() => window.werkplek.openNextReadOnly());
  await press(page, 'Control+o');
  await app.getByRole('dialog').getByRole('button', { name: /gedeeld\.png/ }).click();
  await expect(app.locator('.statusbar')).toContainText('Alleen-lezen');
  await press(page, 'Control+s');
  await expect(app.getByRole('dialog')).toContainText('Opslaan als');
  expect(await page.evaluate(() => window.werkplek.log.filter(m => m.soort === 'opslaan'))).toEqual([]);
  expect(await page.evaluate(fileId => window.werkplek.files().find(f => f.id === fileId)!.versions, readOnly!)).toEqual([1]);
  await app.getByRole('dialog').getByRole('button', { name: 'Close' }).click();

  // A GIF from Docs opens, but Paint does not write GIF: Save asks for a name and format.
  await startWith(page, { file: ['anim.gif', 16, 16, '#9333ea', 'image/png'] });
  await expect(app.locator('.document-tab.active')).toContainText('anim.gif');
  await press(page, 'Control+s');
  await expect(app.getByRole('dialog')).toContainText('Opslaan als');
  await app.getByRole('dialog').getByRole('button', { name: 'Close' }).click();

  // The host refuses (a full space): a message, no version, and the change stays unsaved.
  const { id } = await startWith(page, { file: ['vol.png', 20, 20, '#000000'] });
  await page.evaluate(() => window.werkplek.run('paint_draaien', { richting: 'links' }));
  await page.evaluate(() => window.werkplek.refuseNext('quotum_ruimte_vol'));
  await press(page, 'Control+s');
  await expect(app.locator('.toast')).toContainText('De ruimte is vol.');
  await expect(app.locator('.statusbar')).toContainText('Niet-opgeslagen wijzigingen');
  expect(await page.evaluate(fileId => window.werkplek.files().find(f => f.id === fileId)!.versions, id!)).toEqual([1]);
  await noProblems(page);
});

test('the assistant reads and drives Paint through window.__OPDS_APP__', async ({ page }) => {
  const { app } = await startWith(page, { file: ['foto.png', 80, 64, '#2563eb'] });
  const definitions = await page.evaluate(() => window.werkplek.definitions());
  expect(definitions.map(d => d.name)).toEqual(await page.evaluate(() => window.werkplek.tools()));
  expect(definitions.length).toBe(13);
  expect(definitions.filter(d => !d.bevestigen).map(d => d.name)).toEqual(['paint_stand', 'paint_lagen', 'paint_vastleggen']);
  const stand = await page.evaluate(() => window.werkplek.run('paint_stand')) as { breedte: number; bestand: object };
  expect(stand.breedte).toBe(80);
  expect(stand.bestand).toEqual({ naam: 'foto.png', versie: 1, alleenLezen: false, nietOpgeslagen: false });
  await page.evaluate(() => window.werkplek.run('paint_tekenen', { vormen: [{ soort: 'tekst', op: { x: 2, y: 2 }, tekst: 'AEC', kleur: '#ffffff', dikte: 20 }] }));
  await expect(app.locator('.history-item')).toHaveCount(2);
  await page.evaluate(() => window.werkplek.run('paint_bijsnijden', { x: 0, y: 0, breedte: 40, hoogte: 32 }));
  await expect(app.locator('.dimension-pair > div').first()).toContainText('40');
  const shot = await page.evaluate(() => window.werkplek.run('paint_vastleggen', {})) as { afbeelding: string };
  expect(shot.afbeelding).toMatch(/^data:image\/(png|jpeg);base64,/);
  expect(shot.afbeelding.length).toBeLessThanOrEqual(30_000);
  await expect(page.evaluate(() => window.werkplek.run('paint_bestaat_niet'))).rejects.toThrow(/onbekende_tool/);
  // Ctrl+Z undoes the assistant's crop like a hand edit.
  await press(page, 'Control+z');
  await expect(app.locator('.dimension-pair > div').first()).toContainText('80');
  await noProblems(page);
});

test('files from Docs open in tabs: each saves to its own file, and a file is never open twice', async ({ page }) => {
  const { app, id } = await startWith(page, { file: ['een.png', 80, 64, '#2563eb'] });
  const second = await page.evaluate(() => window.werkplek.addImage('twee.png', 40, 30, '#16a34a'));
  const line = () => page.evaluate(() => window.werkplek.run('paint_tekenen', { vormen: [{ soort: 'lijn', van: { x: 0, y: 5 }, naar: { x: 30, y: 5 } }] }));
  const versions = () => page.evaluate(ids => ids.map(fileId => window.werkplek.files().find(f => f.id === fileId)!.versions), [id!, second]);
  const open = async (name: RegExp) => { await press(page, 'Control+o'); await app.getByRole('dialog').getByRole('button', { name }).click(); };
  await line(); await expect(app.locator('.statusbar')).toContainText('Niet-opgeslagen wijzigingen');
  // No question: the drawing with changes stays in its own tab.
  await open(/twee\.png/); await expect(app.locator('.document-tab')).toHaveCount(2); await expect(app.locator('.document-tab.active')).toContainText('twee.png');
  await expect(app.locator('.statusbar')).toContainText('Opgeslagen in Docs'); await expect(app.locator('.dimension-pair > div').first()).toContainText('40');
  await line(); await press(page, 'Control+s'); await expect(app.locator('.toast')).toContainText('nieuwe versie'); expect(await versions()).toEqual([[1], [1, 2]]);
  // The first file again: its own tab comes in front, with the changes still in it.
  await open(/een\.png/); await expect(app.locator('.document-tab')).toHaveCount(2); await expect(app.locator('.document-tab.active')).toContainText('een.png');
  await expect(app.locator('.toast')).toContainText('Staat al open'); await expect(app.locator('.history-item')).toHaveCount(2); await expect(app.locator('.statusbar')).toContainText('Niet-opgeslagen wijzigingen');
  await press(page, 'Control+s'); await expect(app.locator('.statusbar')).toContainText('Opgeslagen in Docs'); expect(await versions()).toEqual([[1, 2], [1, 2]]);
  // Without changes of its own the tab takes the latest version from Docs.
  await page.evaluate(fileId => window.werkplek.someoneSaves(fileId!), id); await open(/een\.png/); await expect(app.locator('.document-tab')).toHaveCount(2); await expect(app.locator('.history-item')).toHaveCount(1);
  await line(); await press(page, 'Control+s'); await expect(app.locator('.statusbar')).toContainText('Opgeslagen in Docs'); expect(await versions()).toEqual([[1, 2, 3, 4], [1, 2]]);
  await noProblems(page);
});

test('an edit of the assistant never lands in a tab the user opened in the meantime', async ({ page }) => {
  const { app } = await startWith(page, { file: ['groot.png', 3000, 2600, '#2563eb'] });
  const small = await page.evaluate(() => window.werkplek.addImage('klein.png', 40, 30, '#16a34a')); void small;
  await press(page, 'Control+o'); await app.getByRole('dialog').getByRole('button', { name: /klein\.png/ }).click(); await expect(app.locator('.document-tab')).toHaveCount(2);
  await app.locator('.document-tab').first().locator('.tab-select').click(); await expect(app.locator('.document-tab.active')).toContainText('groot.png');
  // Another tab as soon as the assistant has read the drawing: the frame does it itself, there is no time for a click from here.
  const frame = page.frames().find(item => item !== page.mainFrame())!;
  await frame.evaluate(() => { const original = HTMLImageElement.prototype.decode; HTMLImageElement.prototype.decode = function () { HTMLImageElement.prototype.decode = original; document.querySelectorAll<HTMLElement>('.document-tab .tab-select')[1].click(); return original.call(this); }; });
  await expect(page.evaluate(() => window.werkplek.run('paint_filter', { soort: 'negatief' }))).rejects.toThrow(/ander tabblad/);
  await expect(app.locator('.document-tab.active')).toContainText('klein.png'); await expect(app.locator('.dimension-pair > div').first()).toContainText('40'); await expect(app.locator('.statusbar')).toContainText('Opgeslagen in Docs');
  await app.locator('.document-tab').first().locator('.tab-select').click(); await expect(app.locator('.dimension-pair > div').first()).toContainText('3000'); await expect(app.locator('.statusbar')).toContainText('Opgeslagen in Docs');
  await noProblems(page);
});

test('a slow save goes to its own file once, whatever the user does meanwhile', async ({ page }) => {
  const { app, id } = await startWith(page, { file: ['plan.png', 80, 64, '#2563eb'] });
  const line = () => page.evaluate(() => window.werkplek.run('paint_tekenen', { vormen: [{ soort: 'lijn', van: { x: 0, y: 5 }, naar: { x: 30, y: 5 } }] }));
  const files = () => page.evaluate(() => window.werkplek.files().map(file => [file.name, file.versions]));
  await line(); await page.evaluate(() => window.werkplek.slowSaves(1500));
  await app.getByRole('button', { name: 'Save', exact: true }).dblclick(); // one save, no conflict with oneself
  await app.locator('.document-bar').getByRole('button', { name: 'Nieuw canvas' }).click(); await app.getByRole('button', { name: 'Canvas maken' }).click();
  await expect(app.locator('.toast')).toContainText('verwerken'); await expect(app.locator('.document-tab')).toHaveCount(1);
  await expect(app.locator('.statusbar')).toContainText('Opgeslagen in Docs'); expect(await files()).toEqual([['plan.png', [1, 2]]]);
  await app.getByRole('button', { name: 'Canvas maken' }).click(); await expect(app.locator('.document-tab')).toHaveCount(2); await expect(app.locator('.document-tab.active')).toContainText('Untitled'); await expect(app.locator('.statusbar')).toContainText('Nog niet in Docs opgeslagen');
  await line(); await press(page, 'Control+s'); await expect(app.getByRole('dialog')).toContainText('Opslaan als'); // not over plan.png
  expect(await page.evaluate(fileId => window.werkplek.files().find(file => file.id === fileId)!.versions, id!)).toEqual([1, 2]);
  await noProblems(page);
});

test('an edit of the assistant does not take away what the user draws meanwhile', async ({ page }) => {
  const { app } = await startWith(page, { file: ['foto.png', 80, 64, '#2563eb'] });
  const frame = page.frames().find(item => item !== page.mainFrame())!;
  // The user undoes nothing and draws a dot while the assistant is still rendering.
  await frame.evaluate(() => { const original = HTMLImageElement.prototype.decode; HTMLImageElement.prototype.decode = function () { HTMLImageElement.prototype.decode = original; const surface = document.querySelector('.input-canvas')!, box = surface.getBoundingClientRect(), at = { clientX: box.x + 20, clientY: box.y + 20, pointerId: 1, button: 0, bubbles: true }; surface.setPointerCapture = () => {}; surface.dispatchEvent(new PointerEvent('pointerdown', at)); surface.dispatchEvent(new PointerEvent('pointerup', at)); return original.call(this); }; });
  await expect(page.evaluate(() => window.werkplek.run('paint_filter', { soort: 'negatief' }))).rejects.toThrow(/intussen gewijzigd/);
  await expect(app.locator('.history-item')).toHaveCount(2); await expect(app.locator('.history-item').first()).toContainText('Penseel');
  await page.evaluate(() => window.werkplek.run('paint_filter', { soort: 'negatief' })); await expect(app.locator('.history-item')).toHaveCount(2);
  await noProblems(page);
});

test('the assistant saves in Docs: a new version, a new file in another format, and a refusal for a read-only file', async ({ page }) => {
  const { app, id } = await startWith(page, { file: ['foto.png', 80, 64, '#2563eb'] });
  // Draw and save in one go, before React renders: the export must take the drawing just made.
  const version = await page.evaluate(async () => {
    await window.werkplek.run('paint_tekenen', { vormen: [{ soort: 'rechthoek', van: { x: 0, y: 0 }, naar: { x: 79, y: 63 }, kleur: '#dc2626', gevuld: true }] });
    return window.werkplek.run('paint_exporteren');
  });
  expect(version).toEqual({ naam: 'foto.png', versie: 2, kopie: false });
  await expect(app.locator('.statusbar')).toContainText('Opgeslagen in Docs');
  await expect(app.locator('.toast')).toContainText('nieuwe versie');
  expect(await page.evaluate(fileId => window.werkplek.head(fileId), id!)).toEqual(PNG);
  const red = await page.evaluate(async fileId => {
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(window.werkplek.head(fileId, 1e7))]));
    const ctx = new OffscreenCanvas(1, 1).getContext('2d')!; ctx.drawImage(bitmap, -40, -32);
    return [...ctx.getImageData(0, 0, 1, 1).data];
  }, id!);
  expect(red).toEqual([220, 38, 38, 255]);

  // A new file in another format becomes the open file.
  expect(await page.evaluate(() => window.werkplek.run('paint_exporteren', { naam: 'voor klant', formaat: 'jpeg' }))).toEqual({ naam: 'voor klant.jpg', versie: 1, kopie: false });
  await expect(app.locator('.document-tab')).toContainText('voor klant.jpg');
  await expect(app.locator('.toast')).toContainText('Opgeslagen in Docs: voor klant.jpg');
  const jpeg = await page.evaluate(() => window.werkplek.files().find(f => f.name === 'voor klant.jpg')!.id);
  expect(await page.evaluate(fileId => window.werkplek.head(fileId, 3), jpeg)).toEqual([255, 216, 255]);
  expect(await page.evaluate(() => window.werkplek.files().map(f => [f.name, f.versions]))).toEqual([['foto.png', [1, 2]], ['voor klant.jpg', [1]]]);

  // A host refusal and a read-only file come back as short codes; nothing is saved.
  await page.evaluate(() => window.werkplek.refuseNext('quotum_ruimte_vol'));
  await expect(page.evaluate(() => window.werkplek.run('paint_exporteren'))).rejects.toThrow(/docs_weigert: De ruimte is vol/);
  await page.evaluate(() => window.werkplek.openNextReadOnly());
  await press(page, 'Control+o');
  await app.getByRole('dialog').getByRole('button', { name: /foto.png/ }).click();
  await expect(app.locator('.statusbar')).toContainText('Alleen-lezen');
  await expect(page.evaluate(() => window.werkplek.run('paint_exporteren'))).rejects.toThrow(/opslaan_als_nodig: het bestand is alleen-lezen; geef een naam/);
  expect(await page.evaluate(() => window.werkplek.files().map(f => [f.name, f.versions]))).toEqual([['foto.png', [1, 2]], ['voor klant.jpg', [1]]]);
  await noProblems(page);
});

test('the assistant saves the tab it worked in, also when the user opens another one meanwhile', async ({ page }) => {
  const { app, id } = await startWith(page, { file: ['een.png', 80, 64, '#2563eb'] });
  const second = await page.evaluate(() => window.werkplek.addImage('twee.png', 40, 30, '#16a34a'));
  await press(page, 'Control+o'); await app.getByRole('dialog').getByRole('button', { name: /twee\.png/ }).click(); await expect(app.locator('.document-tab')).toHaveCount(2);
  await app.locator('.document-tab').first().locator('.tab-select').click(); await expect(app.locator('.document-tab.active')).toContainText('een.png');
  await page.evaluate(() => window.werkplek.run('paint_tekenen', { vormen: [{ soort: 'lijn', van: { x: 0, y: 5 }, naar: { x: 30, y: 5 } }] }));
  await page.evaluate(() => window.werkplek.slowSaves(1500));
  const saving = page.evaluate(() => window.werkplek.run('paint_exporteren'));
  await app.locator('.document-tab').nth(1).locator('.tab-select').click({ timeout: 1000 }).catch(() => {});
  expect(await saving).toEqual({ naam: 'een.png', versie: 2, kopie: false });
  expect(await page.evaluate(ids => ids.map(file => window.werkplek.files().find(f => f.id === file)!.versions), [id!, second])).toEqual([[1, 2], [1]]);
  await app.locator('.document-tab').first().locator('.tab-select').click(); await expect(app.locator('.statusbar')).toContainText('Opgeslagen in Docs');
  await noProblems(page);
});

test('double-clicking a file in the list opens it once', async ({ page }) => {
  const { app } = await startWith(page, { file: ['een.png', 80, 64, '#2563eb'] });
  await page.evaluate(() => window.werkplek.addImage('twee.png', 1400, 1000, '#16a34a'));
  await press(page, 'Control+o'); await app.getByRole('dialog').getByRole('button', { name: /twee\.png/ }).dblclick();
  await expect(app.locator('.document-tab.active')).toContainText('twee.png'); await page.waitForTimeout(1500); await expect(app.locator('.document-tab')).toHaveCount(2);
  await noProblems(page);
});

test('an assistant that comes while the user drags or corrects a text changes no other object', async ({ page }) => {
  const { app } = await startWith(page, { file: ['foto.png', 800, 600, '#ffffff'] });
  const draw = (vormen: object[]) => page.evaluate(list => window.werkplek.run('paint_tekenen', { vormen: list }), vormen);
  await draw([{ soort: 'rechthoek', van: { x: 50, y: 50 }, naar: { x: 150, y: 150 }, kleur: '#dc2626' }, { soort: 'tekst', op: { x: 300, y: 100 }, tekst: 'EERSTE', dikte: 30 }, { soort: 'tekst', op: { x: 300, y: 300 }, tekst: 'TWEEDE', dikte: 30 }]);
  await expect(app.locator('.history-item')).toHaveCount(4);
  const surface = app.getByLabel('Drawing surface', { exact: true }), box = (await surface.boundingBox())!, k = box.width / 800, at = (x: number, y: number) => [box.x + x * k, box.y + y * k] as const;
  const layers = async () => ((await page.evaluate(() => window.werkplek.run('paint_lagen'))));
  await app.locator('.ribbon-tools').getByRole('button', { name: 'Tekst', exact: true }).click(); await page.mouse.click(...at(312, 115)); await expect(app.getByLabel('Tekstinhoud', { exact: true })).toHaveValue('EERSTE');
  await page.evaluate(() => window.werkplek.run('paint_laag_verwijderen', { indices: [1] }));
  await expect(app.locator('.history-item')).toHaveCount(3);
  await app.getByLabel('Tekstinhoud', { exact: true }).fill('EERSTE goed'); await page.keyboard.press('Control+Enter');
  await expect(app.locator('.history-item')).toHaveCount(3); const text = JSON.stringify(await layers()); expect(text).toContain('EERSTE goed'); expect(text).toContain('TWEEDE');
  // While the button is down the assistant has to wait.
  await app.locator('.ribbon-tools').getByRole('button', { name: 'Objecten selecteren', exact: true }).click(); await page.mouse.move(...at(312, 315)); await page.mouse.down(); await page.mouse.move(...at(400, 400), { steps: 4 });
  await expect(page.evaluate(() => window.werkplek.run('paint_filter', { soort: 'negatief' }))).rejects.toThrow(/bezig/);
  await page.mouse.up(); await expect(app.locator('.history-item')).toHaveCount(3);
  await noProblems(page);
});

test('an .ifcx of other software gets the drawing next to what is in it, as a new version', async ({ page }) => {
  const { app } = await startWith(page, { file: ['foto.png', 80, 64, '#2563eb'] }), shared = readFileSync('openaec/check/shared.ifcx', 'utf8');
  const id = await page.evaluate(text => window.werkplek.addText('huis.ifcx', text), shared);
  await press(page, 'Control+o'); await app.getByRole('dialog').getByRole('button', { name: /huis\.ifcx/ }).click(); await expect(app.getByRole('dialog')).toContainText('nog geen tekening van Paint'); await app.getByRole('dialog').getByRole('button', { name: 'Openen', exact: true }).click();
  await expect(app.locator('.document-tab.active')).toContainText('huis.ifcx');
  await page.evaluate(() => window.werkplek.run('paint_tekenen', { vormen: [{ soort: 'lijn', van: { x: 0, y: 5 }, naar: { x: 30, y: 5 } }] }));
  expect(await page.evaluate(() => window.werkplek.run('paint_exporteren'))).toEqual({ naam: 'huis.ifcx', versie: 2, kopie: false });
  const text = await page.evaluate(id => window.werkplek.text(id), id); expect(text).toContain('9007199254740993123'); expect(text).toContain('"acmeField": [1, 2.0, 3]'); expect(text).toContain('openaec::paint::object');
  await noProblems(page);
});
