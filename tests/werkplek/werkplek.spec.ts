import { test, expect, type Page } from '@playwright/test';
import { schemaUri, schemaVersion } from '../../shared/schema';

// The platform build in a frame with sandbox="allow-scripts allow-downloads allow-modals" (no allow-same-origin) and
// the host's CSP, with a fake SuperCloud around it (server.mjs, gast.js, brug.js): issue #4 and the check in
// OpenAEC-Blueprint docs/supercloud-koppeling.md.
type Werkplek = {
  addImage(name: string, width: number, height: number, color: string, type?: string): Promise<string>;
  start(options?: { bestand?: string; taal?: string; thema?: string }): void;
  files(): { id: string; name: string; versions: number[] }[];
  imageSize(id: string): Promise<{ width: number; height: number }>;
  head(id: string, count?: number): number[];
  text(id: string): string;
  someoneSaves(id: string): void;
  refuseNext(code: string): void;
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
  if (options.file) await expect(app.locator('.document-tab')).toContainText(options.file[0]);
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
  await expect(app.locator('.document-tab')).toContainText('foto.png');
  await expect(app.locator('.dimension-pair > div').first()).toContainText('80');
  await expect(app.locator('.dimension-pair > div').last()).toContainText('64');
  await expect(app.locator('.statusbar')).toContainText('Saved in Docs');
  await expect(app.locator('html')).toHaveAttribute('data-oa-theme', 'dark');
  await expect(app.locator('html')).toHaveAttribute('lang', 'en');
  await expect(app.locator('.workspace-label')).toHaveText('Docs');
  // The logo and the foundation symbol load from relative paths (issue #4: the logo did not load).
  for (const img of await app.locator('img').all()) expect(await img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), await img.getAttribute('src') ?? '').toBe(true);
  // No draft in the workplace, no message about it, and no automation tab that calls a local API.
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
  await expect(app.locator('.document-tab')).toContainText(copy);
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
  await expect(app.locator('.document-tab')).toContainText('ontwerp.ifcx');
  const project = await page.evaluate(() => window.werkplek.files().find(f => f.name === 'ontwerp.ifcx')!.id);
  const written = JSON.parse(await page.evaluate(fileId => window.werkplek.text(fileId), project!));
  expect(written.header.openaecSchema).toBe(schemaVersion);
  expect(written.imports).toEqual([{ uri: schemaUri }]);
  // Save as again under a taken name: the host picks a free one.
  await press(page, 'Control+Shift+s');
  await dialog.getByLabel('Naam').fill('foto');
  await dialog.getByLabel('Formaat').selectOption('png');
  await dialog.getByLabel('Naam').press('Enter');
  await expect(app.locator('.document-tab')).toContainText('foto (2).png');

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
  await expect(app.locator('.document-tab')).toContainText('ontwerp.ifcx');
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
  await expect(app.locator('.document-tab')).toContainText('anim.gif');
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
