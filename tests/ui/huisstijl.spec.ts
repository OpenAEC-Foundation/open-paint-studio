// The house style of the company (issue #23): in the browser always OpenAEC; in the desktop app a folder with brand.yaml, or
// a trade name of the SuperCloud with the OpenAEC account. The desktop app is played with a stand-in for the Tauri commands
// of openaec-huisstijl and openaec-account; no Rust is needed, and nothing signs in or goes over the network.
import { test, expect, type Page } from '@playwright/test';
import { createCanvas } from '@napi-rs/canvas';

const saved = (page: Page) => expect(page.getByText('Concept opgeslagen op dit apparaat', { exact: true })).toBeVisible();
const items = (page: Page) => page.locator('.history-item');
const status = (page: Page) => page.getByRole('button', { name: 'Huisstijl', exact: true });
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Huisstijl' });
const insertLogo = (page: Page) => page.getByRole('button', { name: 'Logo invoegen', exact: true });
const choose = (page: Page) => dialog(page).getByRole('button', { name: 'Map kiezen…', exact: true });
const reset = (page: Page) => dialog(page).getByRole('button', { name: 'OpenAEC-huisstijl gebruiken', exact: true });
const cloud = (page: Page) => dialog(page).getByRole('region', { name: 'Uit de SuperCloud' });
const cloudButton = (page: Page, name: string) => cloud(page).getByRole('button', { name, exact: true });
/** The color on the screen at a canvas pixel. */
const color = (page: Page, x: number, y: number) => page.locator('canvas.drawing').first().evaluate((element, [px, py]) => {
  const canvas = element as HTMLCanvasElement, [, w, h] = /(\d+) × (\d+)/.exec(document.querySelector('.canvas-caption')!.textContent!)!;
  return Array.from(canvas.getContext('2d')!.getImageData(Math.round(px * canvas.width / Number(w)), Math.round(py * canvas.height / Number(h)), 1, 1).data);
}, [x, y]);
const size = async (page: Page) => (/(\d+) × (\d+)/.exec((await page.locator('.canvas-caption').textContent())!)!).slice(1).map(Number) as [number, number];

/** A logo of 64 × 32 in one colour, as huisstijl_logo returns it. */
const rose = [225, 29, 72, 255];
const logo = (() => { const canvas = createCanvas(64, 32), ctx = canvas.getContext('2d'); ctx.fillStyle = '#e11d48'; ctx.fillRect(0, 0, 64, 32); return `data:image/png;base64,${canvas.toBuffer('image/png').toString('base64')}`; })();
const folder = 'C:\\Bedrijf\\Voorbeeldbouw\\huisstijl';
function installed(tradeName: string, colors: { key: string; hex: string }[], warnings: string[] = []) {
  return { dir: folder, summary: { origin: 'map', host: '', tradeName, brand: tradeName.toLowerCase(), tagline: null, view: '', colors, fonts: {}, logo: `${folder}\\logo.png`, stationery: [], drawingFrames: 0, warnings, updated: null, skipped: [] } };
}
// Out of order on purpose: primary, secondary and accent come first; a colour that is no hex is left out.
const voorbeeldbouw = installed('Voorbeeldbouw B.V.', [{ key: 'accent', hex: '#0E7C66' }, { key: 'extra', hex: '#C2410C' }, { key: 'primary', hex: '#1B3A5C' }, { key: 'kapot', hex: 'blauw' }, { key: 'secondary', hex: '#F2A900' }], ['Lettertype "Gotham" staat niet op deze computer']);
const brandColors = ['#1b3a5c', '#f2a900', '#0e7c66', '#c2410c'];

/** Someone signed in with the OpenAEC account, and what the environments of the SuperCloud give. */
const sam = { signedIn: true, name: 'Sam Voorbeeld', email: 'sam@example.com', environments: [{ host: 'voorbeeld', soort: 'Lid' }, { host: 'advies', soort: 'Lid' }], cloud: 'https://cloud.example' };
const nobody = { signedIn: false, name: null, email: null, environments: [], cloud: 'https://cloud.example' };
const names = { voorbeeld: [{ naam: 'Voorbeeld Infra', standaard: false, actief: true, bedrijf: null }, { naam: 'Voorbeeld Bouw', standaard: true, actief: true, bedrijf: null }], advies: [{ naam: 'Advies B.V.', standaard: true, actief: true, bedrijf: null }] };
const cloudStyle = (() => { const next = installed('Voorbeeld Bouw', [{ key: 'primary', hex: '#1F6F43' }]); Object.assign(next.summary, { origin: 'cloud', host: 'voorbeeld.cloud.example', view: 'lid', updated: '2026-12-01 10:00:00', skipped: ['logo white: not_found'] }); return next; })();

type Mock = {
  installed: unknown; logo: string | null; folder: string | null; next: unknown; fail: string | null; calls: { command: string; args: Record<string, unknown> }[];
  account: unknown; sam: unknown; nobody: unknown; names: Record<string, unknown>; cloudStyle: unknown; cloudFail: string | null;
  /** The browser comes back: signed in, or with an error. */
  finish?: (error?: string) => void;
};
/** The desktop app: the Tauri commands of the house style answered in the page itself. */
async function desktop(page: Page, start: Partial<Mock> = {}) {
  await page.addInitScript((state: Mock) => {
    const mock = state; Object.assign(window, { huisstijlMock: mock });
    Object.assign(window, { __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} }, __TAURI_INTERNALS__: { metadata: { currentWindow: { label: 'main' } }, transformCallback: () => 1, invoke: async (command: string, args: Record<string, unknown> = {}) => {
      mock.calls.push({ command, args });
      switch (command) {
        case 'huisstijl_status': return mock.installed;
        case 'huisstijl_logo': return mock.installed ? mock.logo : null;
        case 'plugin:dialog|open': return mock.folder;
        case 'huisstijl_open_folder': if (mock.fail) throw mock.fail; mock.installed = mock.next; return mock.next;
        case 'huisstijl_clear': mock.installed = null; return null;
        case 'account_status': return mock.account;
        case 'account_sign_in': return new Promise((resolve, reject) => { mock.finish = error => { mock.finish = undefined; if (error) reject(error); else { mock.account = mock.sam; resolve(mock.account); } }; });
        case 'account_cancel': mock.finish?.('cancelled'); return null;
        case 'account_sign_out': mock.account = mock.nobody; return mock.account;
        case 'huisstijl_trade_names': if (mock.cloudFail) throw mock.cloudFail; return mock.names[args.host as string];
        case 'huisstijl_fetch': if (mock.cloudFail) throw mock.cloudFail; mock.installed = mock.cloudStyle; return mock.cloudStyle;
        case 'launch_file': return null;
        default: return 1;
      }
    } } });
  }, { installed: null, logo, folder, next: voorbeeldbouw, fail: null, calls: [], account: nobody, sam, nobody, names, cloudStyle, cloudFail: null, ...start });
  await page.goto('/'); await saved(page);
}
const mock = <T>(page: Page, change: (state: Mock) => T) => page.evaluate(`(${change.toString()})(window.huisstijlMock)`) as Promise<T>;
const calls = (page: Page) => mock(page, state => state.calls.map(call => call.command));
/** The browser is open: the status shows a moment before the Tauri command arrives, so wait for the stand-in to wait. */
const waiting = (page: Page) => expect.poll(() => mock(page, state => typeof state.finish)).toBe('function');

/** OpenAEC everywhere: the palette of the app, no colours of a company and no logo, so no Logo invoegen either. */
async function openaec(page: Page) {
  await expect(status(page)).toHaveText('Huisstijl: OpenAEC');
  await expect(page.locator('.palette button')).toHaveCount(30);
  await expect(page.locator('.brand-palette')).toHaveCount(0);
  await expect(insertLogo(page)).toHaveCount(0);
}

test('in the browser the house style is OpenAEC, and cannot be chosen', async ({ page }) => {
  await page.goto('/'); await saved(page); await openaec(page);
  await status(page).click(); await expect(dialog(page)).toBeVisible();
  await expect(dialog(page).locator('.huisstijl-details')).toContainText('OpenAEC'); await expect(dialog(page).locator('.huisstijl-details')).toContainText('Ingebouwd in de app');
  await expect(dialog(page)).toContainText('De huisstijl kies je in de desktop-app.');
  await expect(dialog(page).getByRole('button', { name: 'Map kiezen…' })).toHaveCount(0); await expect(dialog(page).getByRole('button', { name: 'OpenAEC-huisstijl gebruiken' })).toHaveCount(0);
  await expect(dialog(page).locator('img.huisstijl-logo')).toHaveCount(0);
  await expect(cloud(page)).toHaveCount(0); await expect(dialog(page).getByRole('button', { name: 'Inloggen' })).toHaveCount(0);
});

test.describe('desktop app', () => {
  test('a folder with brand.yaml: its name, colours, logo and warnings', async ({ page }) => {
    await desktop(page); await openaec(page);
    await status(page).click(); await expect(reset(page)).toBeDisabled(); await choose(page).click();
    await expect(status(page)).toHaveText('Huisstijl: Voorbeeldbouw B.V.');
    expect((await mock(page, state => state.calls.find(call => call.command === 'huisstijl_open_folder')))?.args).toEqual({ path: folder });
    const details = dialog(page).locator('.huisstijl-details');
    await expect(details).toContainText('Voorbeeldbouw B.V.'); await expect(details).toContainText(`Uit de map ${folder}`);
    await expect(dialog(page).locator('img.huisstijl-logo')).toBeVisible(); await expect(dialog(page).locator('img.huisstijl-logo')).toHaveAttribute('src', logo);
    await expect(dialog(page).locator('.huisstijl-swatches span')).toHaveCount(brandColors.length);
    for (const hex of brandColors) await expect(dialog(page).locator(`.huisstijl-swatches span[title="${hex}"]`)).toBeVisible();
    await expect(dialog(page)).toContainText('Waarschuwingen'); await expect(dialog(page).locator('.help-notes li')).toHaveText(['Lettertype "Gotham" staat niet op deze computer']);
    await expect(dialog(page).locator('.huisstijl-error')).toHaveCount(0); await expect(reset(page)).toBeEnabled();
    await dialog(page).getByRole('button', { name: 'Close' }).click();
    // The ribbon: the palette of the app stays, and the colours of the company come below it, in order.
    await expect(page.locator('.palette button')).toHaveCount(30);
    await expect(page.locator('.brand-palette')).toHaveAttribute('aria-label', 'Kleuren van de huisstijl: Voorbeeldbouw B.V.');
    expect(await page.locator('.brand-palette button').evaluateAll(buttons => buttons.map(b => b.getAttribute('title')))).toEqual(brandColors);
    await page.locator('.brand-palette button[title="#f2a900"]').click();
    await expect(page.locator('.current-color input[type=color]')).toHaveValue('#f2a900');
    await expect(page.locator('.brand-palette button[title="#f2a900"]')).toHaveClass(/color-active/);
    await expect(insertLogo(page)).toBeEnabled();
  });

  test('the logo goes in as one image object bottom right, selected, and one undo takes it away', async ({ page }) => {
    await desktop(page, { installed: voorbeeldbouw });
    await expect(status(page)).toHaveText('Huisstijl: Voorbeeldbouw B.V.'); await expect(items(page)).toHaveCount(0);
    const [width, height] = await size(page), margin = 0.03 * Math.min(width, height);
    expect(await color(page, width - margin - 10, height - margin - 10)).toEqual([255, 255, 255, 255]);
    await insertLogo(page).click();
    await expect(items(page)).toHaveCount(1); await expect(items(page).first()).toContainText('Afbeelding'); await expect(items(page).first()).toHaveClass(/picked/);
    await expect(page.locator('.ribbon-tools').getByRole('button', { name: 'Objecten selecteren', exact: true })).toHaveAttribute('aria-pressed', 'true');
    // Selected, about a fifth of the width, inside the canvas in the bottom right corner.
    const surface = (await page.getByLabel('Drawing surface', { exact: true }).boundingBox())!, outline = (await page.locator('.selection-outline').boundingBox())!, scale = surface.width / width;
    expect(Math.abs(surface.x + surface.width - margin * scale - (outline.x + outline.width))).toBeLessThan(3);
    expect(Math.abs(surface.y + surface.height - margin * scale - (outline.y + outline.height))).toBeLessThan(3);
    expect(Math.abs(outline.width - 0.18 * surface.width)).toBeLessThan(3); expect(Math.abs(outline.width / outline.height - 2)).toBeLessThan(0.05);
    await expect.poll(() => color(page, width - margin - 10, height - margin - 10)).toEqual(rose);
    await expect.poll(() => color(page, width - margin - 0.18 * width + 10, height - margin - 0.09 * width + 10)).toEqual(rose);
    expect(await color(page, width / 2, height / 2)).toEqual([255, 255, 255, 255]);
    await page.keyboard.press('Control+z');
    await expect(items(page)).toHaveCount(0); await expect.poll(() => color(page, width - margin - 10, height - margin - 10)).toEqual([255, 255, 255, 255]);
  });

  test('the logo as a watermark: large, in the middle, see-through, and one undo takes it away', async ({ page }) => {
    await desktop(page, { installed: voorbeeldbouw });
    const [width, height] = await size(page);
    await page.getByRole('button', { name: 'Watermerk', exact: true }).click();
    await expect(items(page)).toHaveCount(1); await expect(items(page).first()).toContainText('Afbeelding'); await expect(items(page).first()).toHaveClass(/picked/);
    const surface = (await page.getByLabel('Drawing surface', { exact: true }).boundingBox())!, outline = (await page.locator('.selection-outline').boundingBox())!;
    expect(Math.abs(surface.x + surface.width / 2 - (outline.x + outline.width / 2))).toBeLessThan(3); expect(Math.abs(surface.y + surface.height / 2 - (outline.y + outline.height / 2))).toBeLessThan(3);
    expect(Math.abs(Math.max(outline.width / surface.width, outline.height / surface.height) - 0.6)).toBeLessThan(0.02);
    // 18% rose on white.
    const soft = [250, 214, 222, 255];
    await expect.poll(async () => Math.max(...(await color(page, width / 2, height / 2)).map((value, n) => Math.abs(value - soft[n])))).toBeLessThan(4);
    expect(await color(page, 5, 5)).toEqual([255, 255, 255, 255]);
    await page.keyboard.press('Control+z');
    await expect(items(page)).toHaveCount(0); await expect.poll(() => color(page, width / 2, height / 2)).toEqual([255, 255, 255, 255]);
  });

  test('from the SuperCloud: sign in, choose the environment and the trade name, fetch, sign out', async ({ page }) => {
    await desktop(page); await status(page).click();
    await expect(cloud(page)).toContainText('Log in met je OpenAEC-account');
    // Looking who is signed in is all that happens by itself.
    expect((await calls(page)).filter(command => /account|trade|fetch/.test(command)).every(command => command === 'account_status')).toBe(true);
    await cloudButton(page, 'Inloggen').click();
    await expect(cloud(page).getByRole('status')).toContainText('Ga verder in je browser');
    await waiting(page);
    expect((await mock(page, state => state.calls.find(call => call.command === 'account_sign_in')))?.args).toEqual({ language: 'nl' });
    await mock(page, state => state.finish!());
    await expect(cloud(page)).toContainText('Ingelogd als Sam Voorbeeld');
    const environment = cloud(page).getByLabel('Omgeving'), tradeName = cloud(page).getByLabel('Handelsnaam');
    await expect(environment).toHaveValue('voorbeeld'); await expect(tradeName).toHaveValue('Voorbeeld Bouw');
    await environment.selectOption('advies'); await expect(tradeName).toHaveValue('Advies B.V.');
    await environment.selectOption('voorbeeld'); await expect(tradeName).toHaveValue('Voorbeeld Bouw');
    await cloudButton(page, 'Ophalen').click();
    await expect(status(page)).toHaveText('Huisstijl: Voorbeeld Bouw');
    expect((await mock(page, state => state.calls.find(call => call.command === 'huisstijl_fetch')))?.args).toEqual({ host: 'voorbeeld', tradeName: 'Voorbeeld Bouw' });
    // A member does not see the admin fields (kvk, IBAN): no error. What could not be fetched is a warning.
    await expect(dialog(page).locator('.huisstijl-error')).toHaveCount(0); await expect(dialog(page).locator('.help-notes li')).toHaveText(['logo white: not_found']);
    await expect(dialog(page).locator('.huisstijl-details')).toContainText('Voorbeeld Bouw, uit de SuperCloud (voorbeeld.cloud.example)');
    expect(await page.locator('.brand-palette button').evaluateAll(buttons => buttons.map(b => b.getAttribute('title')))).toEqual(['#1f6f43']);
    // Signed out, the house style stays.
    await cloudButton(page, 'Uitloggen').click(); await expect(cloudButton(page, 'Inloggen')).toBeEnabled(); await expect(status(page)).toHaveText('Huisstijl: Voorbeeld Bouw');
  });

  test('signing in can be cancelled, with the button or by closing the window, and says what went wrong', async ({ page }) => {
    await desktop(page); await status(page).click();
    await cloudButton(page, 'Inloggen').click(); await cloudButton(page, 'Annuleren').click();
    await expect(cloudButton(page, 'Inloggen')).toBeEnabled(); await expect(dialog(page).locator('.huisstijl-error')).toHaveCount(0);
    await cloudButton(page, 'Inloggen').click(); await dialog(page).getByRole('button', { name: 'Close' }).click();
    await expect.poll(async () => (await calls(page)).filter(command => command === 'account_cancel').length).toBe(2);
    await status(page).click();
    for (const [code, message] of [['port_in_use', 'een andere OpenAEC-tool is al aan het inloggen'], ['access_denied', 'geen toegang gegeven'], ['offline', 'Geen verbinding met de OpenAEC-cloud'], ['credential_store', 'Een map kiezen werkt zonder account']]) {
      await cloudButton(page, 'Inloggen').click(); await expect(cloud(page).getByRole('status')).toBeVisible();
      await waiting(page);
      await page.evaluate(error => (window as unknown as { huisstijlMock: Mock }).huisstijlMock.finish!(error), code);
      await expect(cloud(page).locator('.huisstijl-error')).toContainText(message);
    }
    // The way with a folder does not need the account.
    await choose(page).click(); await expect(status(page)).toHaveText('Huisstijl: Voorbeeldbouw B.V.');
  });

  test('offline, no rights, no environments, signed out: a message, and the house style stays', async ({ page }) => {
    await desktop(page, { installed: voorbeeldbouw, account: sam, cloudFail: 'offline' });
    await status(page).click();
    await expect(cloud(page).locator('.huisstijl-error')).toHaveText('Geen verbinding met de omgeving. Controleer je internetverbinding.');
    await mock(page, state => { state.cloudFail = 'forbidden'; }); await cloudButton(page, 'Opnieuw proberen').click();
    await expect(cloud(page).locator('.huisstijl-error')).toHaveText('Je mag de huisstijl van deze omgeving niet lezen.');
    await mock(page, state => { state.cloudFail = 'signed_out'; }); await cloudButton(page, 'Opnieuw proberen').click();
    await expect(cloud(page).locator('.huisstijl-error')).toHaveText('Je bent niet meer ingelogd. Log opnieuw in.'); await expect(cloudButton(page, 'Inloggen')).toBeEnabled();
    await expect(status(page)).toHaveText('Huisstijl: Voorbeeldbouw B.V.');
    await dialog(page).getByRole('button', { name: 'Close' }).click();
    await mock(page, state => { state.account = { ...(state.sam as object), environments: [] }; }); await status(page).click();
    await expect(cloud(page)).toContainText('Je bent nog geen lid van een omgeving'); await expect(cloudButton(page, 'Ophalen')).toHaveCount(0); await expect(cloud(page).locator('.huisstijl-error')).toHaveCount(0);
  });

  test('trade names that did not load can be loaded again, and nothing is fetched without one', async ({ page }) => {
    await desktop(page, { account: sam, cloudFail: 'offline', names: { ...names, advies: [] } });
    const count = async (command: string) => (await calls(page)).filter(call => call === command).length;
    await status(page).click();
    await expect(cloudButton(page, 'Opnieuw proberen')).toBeEnabled(); await expect(cloudButton(page, 'Ophalen')).toHaveCount(0); await expect(cloud(page).getByLabel('Handelsnaam')).toBeDisabled();
    await cloudButton(page, 'Opnieuw proberen').click(); await expect.poll(() => count('huisstijl_trade_names')).toBe(2);
    await expect(cloud(page).locator('.huisstijl-error')).toContainText('Geen verbinding met de omgeving');
    await mock(page, state => { state.cloudFail = null; }); await cloudButton(page, 'Opnieuw proberen').click();
    await expect(cloud(page).getByLabel('Handelsnaam')).toHaveValue('Voorbeeld Bouw'); await expect(cloudButton(page, 'Ophalen')).toBeEnabled(); await expect(cloud(page).locator('.huisstijl-error')).toHaveCount(0);
    expect(await count('huisstijl_trade_names')).toBe(3); expect(await count('huisstijl_fetch')).toBe(0);
    // An environment without trade names says so: nothing to fetch, and nothing to try again.
    await cloud(page).getByLabel('Omgeving').selectOption('advies');
    await expect(cloud(page)).toContainText('Deze omgeving heeft nog geen handelsnaam in Beheer'); await expect(cloudButton(page, 'Ophalen')).toBeDisabled(); await expect(cloudButton(page, 'Opnieuw proberen')).toHaveCount(0);
    // Fetching failed, but the trade names are there: Ophalen stays.
    await cloud(page).getByLabel('Omgeving').selectOption('voorbeeld'); await expect(cloudButton(page, 'Ophalen')).toBeEnabled();
    await mock(page, state => { state.cloudFail = 'offline'; }); await cloudButton(page, 'Ophalen').click();
    await expect(cloud(page).locator('.huisstijl-error')).toBeVisible(); await expect(cloudButton(page, 'Ophalen')).toBeEnabled(); expect(await count('huisstijl_fetch')).toBe(1);
  });

  test('a sign-in that is only in memory: the window says it lasts until Paint closes, in Dutch and English', async ({ page }) => {
    await desktop(page, { account: sam });
    for (const [language, name, environment, fetch, message] of [
      ['nl', 'Huisstijl', 'Omgeving', 'Ophalen', 'Paint onthoudt deze aanmelding alleen tot je Paint sluit; de andere OpenAEC-tools hebben haar niet.'],
      ['en', 'House style', 'Environment', 'Fetch', 'Paint keeps this sign-in only until you close it; the other OpenAEC tools do not have it.'],
    ]) {
      if (language === 'en') { await page.evaluate(() => localStorage.setItem('paint-language', 'en')); await page.reload(); }
      const area = page.getByRole('dialog', { name }).locator('.huisstijl-cloud');
      await page.getByRole('button', { name, exact: true }).click();
      await expect(area.getByLabel(environment)).toHaveValue('voorbeeld'); await expect(area.getByRole('note')).toHaveCount(0);
      // Asking for the trade names renewed the sign-in, and the new one is in memory only: Paint asks who is signed in again.
      await mock(page, state => { state.account = { ...(state.account as object), untilClosed: true }; });
      await area.getByLabel(environment).selectOption('advies');
      await expect(area.getByRole('note')).toHaveText(message);
      // Fetching renewed it once more, and this one is in the credential store: Paint looks after that too.
      await mock(page, state => { state.account = { ...(state.account as object), untilClosed: false }; });
      await area.getByRole('button', { name: fetch, exact: true }).click();
      await expect(area.getByRole('note')).toHaveCount(0);
    }
  });

  test('back to the OpenAEC house style', async ({ page }) => {
    await desktop(page, { installed: voorbeeldbouw });
    await expect(page.locator('.brand-palette button')).toHaveCount(brandColors.length);
    await status(page).click(); await reset(page).click();
    await openaec(page); expect(await calls(page)).toContain('huisstijl_clear');
    await expect(dialog(page).locator('.huisstijl-details')).toContainText('Ingebouwd in de app'); await expect(dialog(page).locator('img.huisstijl-logo')).toHaveCount(0);
    await expect(reset(page)).toBeDisabled(); await expect(choose(page)).toBeEnabled();
  });

  test('another OpenAEC tool chose another house style: Paint looks again when the window comes back', async ({ page }) => {
    await desktop(page, { installed: voorbeeldbouw });
    await expect(status(page)).toHaveText('Huisstijl: Voorbeeldbouw B.V.');
    await mock(page, state => { const next = JSON.parse(JSON.stringify(state.installed)); next.summary.tradeName = 'Ander Bureau'; next.summary.colors = [{ key: 'primary', hex: '#123456' }]; state.installed = next; });
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(status(page)).toHaveText('Huisstijl: Ander Bureau');
    expect(await page.locator('.brand-palette button').evaluateAll(buttons => buttons.map(b => b.getAttribute('title')))).toEqual(['#123456']);
    // Chosen elsewhere: back to OpenAEC.
    await mock(page, state => { state.installed = null; }); await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await openaec(page);
  });

  test('a folder without a readable brand.yaml, or another error: a message, and nothing changes', async ({ page }) => {
    await desktop(page, { fail: 'Kan C:\\Bedrijf\\leeg\\brand.yaml niet lezen: het bestand bestaat niet' });
    await status(page).click(); await choose(page).click();
    await expect(dialog(page).locator('.huisstijl-error')).toHaveText('Dit is geen geldige brand.yaml: brand.name ontbreekt of het bestand is onleesbaar.');
    await expect(status(page)).toHaveText('Huisstijl: OpenAEC'); await expect(page.locator('.brand-palette')).toHaveCount(0);
    await mock(page, state => { state.fail = 'Toegang geweigerd'; }); await choose(page).click();
    await expect(dialog(page).locator('.huisstijl-error')).toHaveText('De huisstijl kon niet worden ingesteld. Probeer het opnieuw.');
    // The user closes the folder picker: no error, nothing changes.
    await mock(page, state => { state.folder = null; state.fail = null; }); await choose(page).click();
    await expect(dialog(page).locator('.huisstijl-error')).toHaveCount(0); await expect(status(page)).toHaveText('Huisstijl: OpenAEC');
    // Closing the window clears the message.
    await mock(page, state => { state.fail = 'brand.yaml ontbreekt'; state.folder = 'C:\\leeg'; }); await choose(page).click(); await expect(dialog(page).locator('.huisstijl-error')).toBeVisible();
    await dialog(page).getByRole('button', { name: 'Close' }).click(); await status(page).click(); await expect(dialog(page).locator('.huisstijl-error')).toHaveCount(0);
  });

  test('looking again when the window comes back reads the logo only when its file changed', async ({ page }) => {
    await desktop(page, { installed: voorbeeldbouw });
    await expect(status(page)).toHaveText('Huisstijl: Voorbeeldbouw B.V.'); await expect(insertLogo(page)).toBeEnabled();
    const logoCalls = async () => (await calls(page)).filter(command => command === 'huisstijl_logo').length;
    const before = await logoCalls();
    await mock(page, state => { const next = JSON.parse(JSON.stringify(state.installed)); next.summary.tradeName = 'Zelfde Logo'; state.installed = next; });
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(status(page)).toHaveText('Huisstijl: Zelfde Logo');
    expect(await logoCalls()).toBe(before); await expect(insertLogo(page)).toBeEnabled();
    await mock(page, state => { const next = JSON.parse(JSON.stringify(state.installed)); next.summary.logo = 'C:\\Bedrijf\\nieuw-logo.png'; state.installed = next; });
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect.poll(logoCalls).toBe(before + 1);
  });

  test('where it comes from: a folder without the \\\\?\\ prefix, or a trade name of the SuperCloud', async ({ page }) => {
    const long = JSON.parse(JSON.stringify(voorbeeldbouw)); long.dir = `\\\\?\\${folder}`;
    await desktop(page, { installed: long });
    await status(page).click();
    await expect(dialog(page).locator('.huisstijl-details')).toContainText(`Uit de map ${folder}`); await expect(dialog(page).locator('.huisstijl-details')).not.toContainText('\\\\?\\');
    await mock(page, state => { const next = JSON.parse(JSON.stringify(state.installed)); next.dir = '\\\\?\\UNC\\nas\\bedrijf\\huisstijl'; state.installed = next; });
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(dialog(page).locator('.huisstijl-details')).toContainText('Uit de map \\\\nas\\bedrijf\\huisstijl');
    await mock(page, state => { const next = JSON.parse(JSON.stringify(state.installed)); next.summary.origin = 'cloud'; next.summary.host = 'voorbeeldbouw.open-aec.com'; state.installed = next; });
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(dialog(page).locator('.huisstijl-details')).toContainText('Voorbeeldbouw B.V., uit de SuperCloud (voorbeeldbouw.open-aec.com)');
  });

  test('an SVG logo with only a viewBox keeps its shape', async ({ page }) => {
    const svg = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 100"><rect width="400" height="100" fill="#e11d48"/></svg>').toString('base64')}`;
    await desktop(page, { installed: voorbeeldbouw, logo: svg });
    await insertLogo(page).click(); await expect(items(page)).toHaveCount(1);
    const outline = (await page.locator('.selection-outline').boundingBox())!;
    expect(Math.abs(outline.width / outline.height - 4)).toBeLessThan(0.05);
    const [width, height] = await size(page), margin = 0.03 * Math.min(width, height);
    // Filled to its edges: the drawing is not squeezed into part of the object.
    await expect.poll(() => color(page, width - margin - 3, height - margin - 3)).toEqual(rose);
    await expect.poll(() => color(page, width - margin - 0.18 * width + 3, height - margin - 0.045 * width + 3)).toEqual(rose);
  });

  test.describe('at 1280 × 800', () => {
    test.use({ viewport: { width: 1280, height: 800 } });
    test('without a house style the ribbon of the desktop app fits, as in the browser', async ({ page }) => {
      await desktop(page); await openaec(page);
      expect(await page.locator('.paint-ribbon').evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    });
  });

  test.describe('at 1440 × 900', () => {
    test.use({ viewport: { width: 1440, height: 900 } });
    test('15 colours of a company: the ribbon shows 10 and gets no wider, the dialog shows all', async ({ page }) => {
      const colors = Array.from({ length: 15 }, (_, n) => ({ key: `kleur${n}`, hex: `#${(0x102030 + n * 0x0a0b0c).toString(16).padStart(6, '0')}` }));
      await desktop(page); await openaec(page);
      const group = page.locator('.ribbon-group').filter({ has: page.locator('.color-control') }), ribbon = page.locator('.paint-ribbon');
      const without = (await group.boundingBox())!.width;
      await page.evaluate(list => { const state = (window as unknown as { huisstijlMock: Mock }).huisstijlMock, next = JSON.parse(JSON.stringify(state.next)); next.summary.colors = list; state.installed = next; }, colors);
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await expect(page.locator('.brand-palette button')).toHaveCount(10);
      expect(await page.locator('.brand-palette button').evaluateAll(buttons => buttons.map(b => b.getAttribute('title')))).toEqual(colors.slice(0, 10).map(c => c.hex));
      expect(Math.abs((await group.boundingBox())!.width - without)).toBeLessThan(1);
      expect(await ribbon.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
      const box = (await page.locator('.brand-palette').boundingBox())!, row = (await page.locator('.palette').boundingBox())!;
      expect(Math.abs(box.x - row.x)).toBeLessThan(1); expect(Math.abs(box.width - row.width)).toBeLessThan(1);
      await status(page).click(); await expect(dialog(page).locator('.huisstijl-swatches span')).toHaveCount(15);
    });
  });
});
