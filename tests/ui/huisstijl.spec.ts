// The house style of the company (issue #23): in the browser always OpenAEC; in the desktop app a folder with brand.yaml.
// The desktop app is played with a stand-in for the Tauri commands of openaec-huisstijl; no Rust is needed.
import { test, expect, type Page } from '@playwright/test';
import { createCanvas } from '@napi-rs/canvas';

const saved = (page: Page) => expect(page.getByText('Concept opgeslagen op dit apparaat', { exact: true })).toBeVisible();
const items = (page: Page) => page.locator('.history-item');
const status = (page: Page) => page.getByRole('button', { name: 'Huisstijl', exact: true });
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Huisstijl' });
const insertLogo = (page: Page) => page.getByRole('button', { name: 'Logo invoegen', exact: true });
const choose = (page: Page) => dialog(page).getByRole('button', { name: 'Map kiezen…', exact: true });
const reset = (page: Page) => dialog(page).getByRole('button', { name: 'OpenAEC-huisstijl gebruiken', exact: true });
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

type Mock = { installed: unknown; logo: string | null; folder: string | null; next: unknown; fail: string | null; calls: { command: string; args: Record<string, unknown> }[] };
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
        case 'launch_file': return null;
        default: return 1;
      }
    } } });
  }, { installed: null, logo, folder, next: voorbeeldbouw, fail: null, calls: [], ...start });
  await page.goto('/'); await saved(page);
}
const mock = <T>(page: Page, change: (state: Mock) => T) => page.evaluate(`(${change.toString()})(window.huisstijlMock)`) as Promise<T>;
const calls = (page: Page) => mock(page, state => state.calls.map(call => call.command));

/** OpenAEC everywhere: the palette of the app, no colours of a company and no logo. */
async function openaec(page: Page) {
  await expect(status(page)).toHaveText('Huisstijl: OpenAEC');
  await expect(page.locator('.palette button')).toHaveCount(30);
  await expect(page.locator('.brand-palette')).toHaveCount(0);
  await expect(insertLogo(page)).toBeDisabled();
}

test('in the browser the house style is OpenAEC, and cannot be chosen', async ({ page }) => {
  await page.goto('/'); await saved(page); await openaec(page);
  await status(page).click(); await expect(dialog(page)).toBeVisible();
  await expect(dialog(page).locator('.huisstijl-details')).toContainText('OpenAEC'); await expect(dialog(page).locator('.huisstijl-details')).toContainText('Ingebouwd in de app');
  await expect(dialog(page)).toContainText('De huisstijl kies je in de desktop-app.');
  await expect(dialog(page).getByRole('button', { name: 'Map kiezen…' })).toHaveCount(0); await expect(dialog(page).getByRole('button', { name: 'OpenAEC-huisstijl gebruiken' })).toHaveCount(0);
  await expect(dialog(page).locator('img.huisstijl-logo')).toHaveCount(0);
});

test.describe('desktop app', () => {
  test('a folder with brand.yaml: its name, colours, logo and warnings', async ({ page }) => {
    await desktop(page); await openaec(page);
    await status(page).click(); await expect(reset(page)).toBeDisabled(); await choose(page).click();
    await expect(status(page)).toHaveText('Huisstijl: Voorbeeldbouw B.V.');
    expect((await mock(page, state => state.calls.find(call => call.command === 'huisstijl_open_folder')))?.args).toEqual({ path: folder });
    const details = dialog(page).locator('.huisstijl-details');
    await expect(details).toContainText('Voorbeeldbouw B.V.'); await expect(details).toContainText(folder);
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
    await expect(dialog(page).locator('.huisstijl-error')).toHaveText('Deze map heeft geen leesbare brand.yaml.');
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
});
