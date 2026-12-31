// What every button, ribbon action and key does today (issue #22, part 2). These tests pin the behaviour of main before the
// input of App.tsx goes through the commands of src/module/commands.json, so the change can be made without anyone noticing.
// Only what can be seen is checked: the screen, downloads, and the assistant of the browser build (window.__OPDS_APP__).
import { test, expect, type Page } from '@playwright/test';
import { createCanvas } from '@napi-rs/canvas';
import { readFileSync } from 'node:fs';

const saved = (page: Page) => expect(page.getByText('Concept opgeslagen op dit apparaat', { exact: true })).toBeVisible();
const items = (page: Page) => page.locator('.history-item');
const surface = (page: Page) => page.getByLabel('Drawing surface', { exact: true });
const tool = (page: Page, name: string) => page.locator('.ribbon-tools').getByRole('button', { name, exact: true }).click();
const ribbonTab = (page: Page, name: string) => page.locator('.ribbon-tabs').getByRole('button', { name, exact: true }).click();
const ribbon = (page: Page) => page.locator('.paint-ribbon');
/** Opens a menu of the Start ribbon; its buttons are in the panel that is open. */
async function menu(page: Page, name: string) { await page.locator('.home-ribbon summary').filter({ hasText: name }).click(); return page.locator('.ribbon-menu[open] .ribbon-menu-panel'); }
const caption = (page: Page) => page.locator('.canvas-caption');
const zoomNumber = (page: Page) => page.locator('.zoom-number');
const statusbar = (page: Page) => page.locator('.statusbar');
const input = (page: Page) => page.locator('canvas.input-canvas');
const sizeField = (page: Page) => page.getByLabel('Grootte', { exact: true });
const processing = (page: Page) => page.locator('.processing-indicator');
const toast = (page: Page) => page.locator('.toast');
const tabs = (page: Page) => page.locator('.document-tab'), front = (page: Page) => page.locator('.document-tab.active');
const question = (page: Page) => page.locator('dialog[open]').filter({ hasText: 'Weet je het zeker?' });
/** Somewhere to click that takes the focus away from fields and buttons, so keys go to the app. */
const away = (page: Page) => page.locator('.workspace-topline').click({ position: { x: 5, y: 5 } });
/** Drags in canvas pixels. */
async function drag(page: Page, from: [number, number], to: [number, number]) {
  const box = (await surface(page).boundingBox())!, scale = box.width / Number(/(\d+) ×/.exec((await caption(page).textContent())!)![1]);
  await page.mouse.move(box.x + from[0] * scale, box.y + from[1] * scale); await page.mouse.down();
  await page.mouse.move(box.x + to[0] * scale, box.y + to[1] * scale, { steps: 6 }); await page.mouse.up();
}
/** The color on the screen at a canvas pixel. */
const color = (page: Page, x: number, y: number) => page.locator('canvas.drawing').first().evaluate((element, [px, py]) => {
  const canvas = element as HTMLCanvasElement, [, w, h] = /(\d+) × (\d+)/.exec(document.querySelector('.canvas-caption')!.textContent!)!;
  return Array.from(canvas.getContext('2d')!.getImageData(Math.round(px * canvas.width / Number(w)), Math.round(py * canvas.height / Number(h)), 1, 1).data);
}, [x, y]);
/** Which corners are red, as [right, bottom] (as in editor.spec.ts). */
const corner = (page: Page) => page.locator('canvas.drawing').first().evaluate(element => {
  const canvas = element as HTMLCanvasElement, at = (x: number, y: number) => canvas.getContext('2d')!.getImageData(Math.round(x * (canvas.width - 1)), Math.round(y * (canvas.height - 1)), 1, 1).data[1] < 60;
  return [[0, 0], [1, 0], [0, 1], [1, 1]].filter(([x, y]) => at(.05 + x * .9, .05 + y * .9));
});
/** Blue, with the top left fifth red. */
function photo(width: number, height: number) {
  const canvas = createCanvas(width, height), ctx = canvas.getContext('2d');
  ctx.fillStyle = '#2563eb'; ctx.fillRect(0, 0, width, height); ctx.fillStyle = '#ff0000'; ctx.fillRect(0, 0, width / 5, height / 5);
  return canvas.toBuffer('image/png');
}
const red = [255, 0, 0, 255], blue = [37, 99, 235, 255], grey = [28, 25, 23, 255];
async function openPhoto(page: Page, width: number, height: number) {
  await page.locator('input[type=file][accept^="image/"]').setInputFiles({ name: 'foto.png', mimeType: 'image/png', buffer: photo(width, height) });
  await expect(caption(page)).toContainText(`${width} × ${height}`); await expect(processing(page)).toHaveCount(0);
}
/** What the assistant of the browser build sees: tool, size, layers and history. */
type Stand = { breedte: number; hoogte: number; achtergrond: string; vectorenBewaren: boolean; lagen: number; gereedschap: { soort: string; kleur: string; dikte: number; dekking: number; gevuld: boolean }; kanOngedaanMaken: boolean; kanOpnieuw: boolean };
type Assistant = { run(name: string, args?: object): Promise<unknown> };
const assistant = (page: Page, name: string, args?: object) => page.evaluate(([tool, values]) => (window as unknown as { __OPDS_APP__: Assistant }).__OPDS_APP__.run(tool as string, values as object | undefined), [name, args] as const);
const stand = (page: Page) => assistant(page, 'paint_stand') as Promise<Stand>;
async function download(page: Page, click: () => Promise<unknown>) { const event = page.waitForEvent('download'); await click(); return (await event).suggestedFilename(); }
async function idle(page: Page) { await expect(processing(page)).toHaveCount(0); await page.waitForTimeout(300); }

/**
 * Something done in the middle of the next render of a command: `toDataURL` is called by the render of a command (a filter of a
 * photo; rotate and the like only without vector objects), never by the screen. A hook on `HTMLImageElement.decode` would also
 * catch the screen after the change, where the old key handler still runs. `window.fired` says that it happened.
 */
type During = { keys?: { key: string; ctrlKey?: boolean; shiftKey?: boolean }[]; click?: string; tab?: number; rotate?: boolean; background?: string };
const during = (page: Page, what: During) => page.evaluate(({ keys, click, tab, rotate, background }) => {
  const original = HTMLCanvasElement.prototype.toDataURL, place = window as unknown as { fired?: boolean; answer?: string; __OPDS_APP__: Assistant };
  place.fired = false; place.answer = undefined;
  HTMLCanvasElement.prototype.toDataURL = function (...args: Parameters<HTMLCanvasElement['toDataURL']>) {
    HTMLCanvasElement.prototype.toDataURL = original; place.fired = true;
    for (const key of keys ?? []) window.dispatchEvent(new KeyboardEvent('keydown', { ...key, bubbles: true, cancelable: true }));
    if (click === 'undo') document.querySelector<HTMLButtonElement>('.titlebar [aria-label=Undo]')!.click();
    else if (click) [...document.querySelectorAll<HTMLButtonElement>('.paint-ribbon button')].find(button => button.textContent === click || button.getAttribute('aria-label') === click)!.click();
    if (tab !== undefined) document.querySelectorAll<HTMLElement>('.document-tab .tab-select')[tab].click();
    if (background) { const select = document.querySelector<HTMLSelectElement>('.paint-ribbon select[aria-label=Achtergrond]')!; select.value = background; select.dispatchEvent(new Event('change', { bubbles: true })); }
    if (rotate) place.__OPDS_APP__.run('paint_draaien', { richting: 'rechts' }).then(() => { place.answer = 'done'; }, (error: Error) => { place.answer = error.message; });
    return original.apply(this, args);
  };
}, what);
const fired = (page: Page) => page.evaluate(() => (window as unknown as { fired?: boolean }).fired);
const grayscale = (page: Page) => ribbon(page).getByRole('button', { name: 'Grijswaarden', exact: true }).click();
/** A photo large enough that a filter takes a moment, in the Image tab. */
async function largePhoto(page: Page) { await page.goto('/'); await saved(page); await openPhoto(page, 3400, 2400); await ribbonTab(page, 'Afbeelding'); await idle(page); }
const isGrey = (value: number[]) => value[0] === value[1] && value[1] === value[2];

test.describe('the Start ribbon', () => {
  test('Project: open, every export, save and new', async ({ page }) => {
    await page.goto('/'); await saved(page);
    const chooser = page.waitForEvent('filechooser'); await ribbon(page).getByRole('button', { name: 'Openen', exact: true }).click();
    const picker = await chooser; expect(await picker.element().getAttribute('accept')).toContain('image/*'); await picker.setFiles([]);
    for (const [format, name] of [['PNG', 'Untitled.png'], ['JPEG', 'Untitled.jpg'], ['WebP', 'Untitled.webp'], ['SVG', 'Untitled.svg'], ['IFCX', 'Untitled.ifcx'], ['IFCXB', 'Untitled.ifcxb']]) {
      expect(await download(page, async () => (await menu(page, 'Exporteren')).getByRole('button', { name: format, exact: true }).click()), format).toBe(name);
    }
    await tool(page, 'Rechthoek'); await drag(page, [100, 100], [300, 300]); await expect(front(page).locator('.tab-dot')).toHaveCount(1);
    expect(await download(page, async () => (await menu(page, 'Exporteren')).getByRole('button', { name: 'IFCX opslaan', exact: true }).click())).toBe('Untitled.ifcx');
    await expect(front(page).locator('.tab-dot')).toHaveCount(0);
    await (await menu(page, 'Exporteren')).getByRole('button', { name: 'Nieuw canvas', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Nieuw canvas' }); await expect(dialog).toBeVisible(); await expect(dialog.getByLabel('Naam')).toHaveValue('Untitled 2');
    await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0); await expect(tabs(page)).toHaveCount(1);
  });

  test('Tools, vector objects, properties and colors', async ({ page }) => {
    await page.goto('/'); await saved(page);
    for (const [name, id] of [['Penseel', 'brush'], ['Gum', 'eraser'], ['Vullen', 'fill'], ['Pipet', 'picker'], ['Lijn', 'line'], ['Rechthoek', 'rectangle'], ['Ellips', 'ellipse'], ['Objecten selecteren', 'select'], ['Tekst', 'text']]) {
      await tool(page, name);
      await expect(page.locator('.ribbon-tools').getByRole('button', { name, exact: true }), name).toHaveAttribute('aria-pressed', 'true');
      await expect(page.locator('.ribbon-tools [aria-pressed=true]'), name).toHaveCount(1);
      await expect(input(page), name).toHaveClass(new RegExp(`tool-${id}\\b`)); await expect(statusbar(page), name).toContainText(name);
    }
    await expect(sizeField(page)).toHaveValue('32'); // Text makes a size below 24 readable
    // Vector objects off and on again: each one step back.
    await tool(page, 'Rechthoek'); await sizeField(page).fill('8'); await drag(page, [100, 100], [300, 300]); await expect(items(page)).toHaveCount(1);
    const vectors = page.getByRole('checkbox', { name: 'Vectorobjecten behouden', exact: true });
    await vectors.click(); await idle(page); await expect(vectors).not.toBeChecked(); expect((await stand(page)).vectorenBewaren).toBe(false); await expect(items(page)).toContainText('Afbeelding');
    await vectors.click(); await idle(page); await expect(vectors).toBeChecked(); expect((await stand(page)).vectorenBewaren).toBe(true);
    await away(page); await page.keyboard.press('Control+z'); await page.keyboard.press('Control+z'); await expect(items(page)).toContainText('Rechthoek'); expect((await stand(page)).vectorenBewaren).toBe(true);
    // Opacity, filled, color.
    await page.getByLabel('Dekking').fill('40'); expect((await stand(page)).gereedschap.dekking).toBe(.4);
    await page.getByRole('checkbox', { name: 'Gevulde vorm', exact: true }).check(); expect((await stand(page)).gereedschap.gevuld).toBe(true);
    await page.locator('.palette button[title="#dc2626"]').click(); await expect(page.locator('.current-color input[type=color]')).toHaveValue('#dc2626');
    await expect(page.locator('.palette button[title="#dc2626"]')).toHaveClass(/color-active/); expect((await stand(page)).gereedschap.kleur).toBe('#dc2626');
    // Font and bold of a text.
    await page.getByLabel('Dekking').fill('100'); await tool(page, 'Tekst'); await page.getByLabel('Font').selectOption('serif'); await page.getByRole('checkbox', { name: 'Vet', exact: true }).check();
    await surface(page).click({ position: { x: 400, y: 300 } }); await page.keyboard.type('Peil'); await page.keyboard.press('Control+Enter'); await expect(items(page)).toHaveCount(2);
    const event = page.waitForEvent('download'); await (await menu(page, 'Exporteren')).getByRole('button', { name: 'SVG', exact: true }).click();
    const svg = readFileSync((await (await event).path())!, 'utf8'); expect(svg).toContain('font-family="serif"'); expect(svg).toContain('font-weight="bold"'); expect(svg).toContain('Peil');
  });

  test('Object: apply the style of the tool, and delete', async ({ page }) => {
    await page.goto('/'); await saved(page);
    await tool(page, 'Rechthoek'); await drag(page, [300, 200], [600, 500]); await expect.poll(() => color(page, 300, 350)).toEqual(grey);
    await tool(page, 'Objecten selecteren'); await drag(page, [300, 350], [300, 350]); await expect(page.locator('.selection-outline')).toBeVisible();
    await page.locator('.palette button[title="#2563eb"]').click();
    await (await menu(page, 'Object')).getByRole('button', { name: 'Toepassen op object', exact: true }).click();
    await expect.poll(() => color(page, 300, 350)).toEqual(blue); await expect(items(page)).toHaveCount(1);
    await away(page); await page.keyboard.press('Control+z'); await expect.poll(() => color(page, 300, 350)).toEqual(grey);
    await drag(page, [300, 350], [300, 350]); await (await menu(page, 'Object')).getByRole('button', { name: 'Object verwijderen', exact: true }).click();
    await expect(items(page)).toHaveCount(0); await away(page); await page.keyboard.press('Control+z'); await expect(items(page)).toHaveCount(1);
  });

  test('Image: crop, resize, rotate, flip, corrections, filters and canvas', async ({ page }) => {
    await page.goto('/'); await saved(page);
    // The background and Clear of the canvas, on an empty drawing (a photo is transparent).
    await (await menu(page, 'Canvas')).getByLabel('Achtergrond').selectOption('transparent'); expect((await stand(page)).achtergrond).toBe('transparent');
    await away(page); await page.keyboard.press('Control+z'); expect((await stand(page)).achtergrond).toBe('#ffffff');
    await tool(page, 'Rechthoek'); await drag(page, [100, 100], [300, 300]);
    await (await menu(page, 'Canvas')).getByRole('button', { name: 'Canvas wissen', exact: true }).click(); await question(page).getByRole('button', { name: 'Annuleren' }).click(); await expect(items(page)).toHaveCount(1);
    await openPhoto(page, 100, 60); await expect.poll(() => corner(page)).toEqual([[0, 0]]);
    await ribbon(page).getByRole('button', { name: 'Bijsnijden', exact: true }).click(); await expect(statusbar(page)).toContainText('Bijsnijden'); await expect(toast(page)).toContainText('Sleep een rechthoek');
    await away(page); await page.keyboard.press('Escape'); await expect(input(page)).toHaveClass(/tool-select/);
    await ribbon(page).getByRole('button', { name: 'Formaat wijzigen', exact: true }).click();
    const resize = page.getByRole('dialog', { name: 'Formaat wijzigen' }); await expect(resize.getByLabel('Breedte')).toHaveValue('100'); await expect(resize.getByLabel('Hoogte')).toHaveValue('60');
    await resize.getByLabel('Breedte').fill('50'); await resize.getByLabel('Hoogte').fill('30'); await resize.getByRole('button', { name: 'Toepassen' }).click();
    await expect(caption(page)).toContainText('50 × 30'); await away(page); await page.keyboard.press('Control+z'); await expect(caption(page)).toContainText('100 × 60');
    for (const [name, size, corners] of [['90° links', '60 × 100', [[0, 1]]], ['90° rechts', '60 × 100', [[1, 0]]], ['Horizontaal spiegelen', '100 × 60', [[1, 0]]], ['Verticaal spiegelen', '100 × 60', [[0, 1]]]] as const) {
      await (await menu(page, 'Draaien / spiegelen')).getByRole('button', { name, exact: true }).click();
      await expect(caption(page), name).toContainText(size); await expect.poll(() => corner(page), name).toEqual(corners);
      await away(page); await page.keyboard.press('Control+z'); await expect(caption(page)).toContainText('100 × 60'); await expect.poll(() => corner(page), name).toEqual([[0, 0]]);
    }
    await ribbon(page).getByRole('button', { name: 'Kleurcorrecties', exact: true }).click();
    const adjust = page.getByRole('dialog', { name: 'Kleurcorrecties' }); await expect(adjust.locator('input[type=range]')).toHaveCount(3);
    await adjust.locator('input[type=range]').first().fill('100'); await adjust.getByRole('button', { name: 'Toepassen' }).click(); await idle(page);
    await expect(adjust).toHaveCount(0); const brighter = await color(page, 80, 40); expect(brighter[0]).toBeGreaterThan(blue[0] + 50);
    await away(page); await page.keyboard.press('Control+z'); await expect.poll(() => color(page, 80, 40)).toEqual(blue);
    for (const [name, check] of [['Grijswaarden', (value: number[]) => isGrey(value)], ['Kleuren omkeren', (value: number[]) => value.join() === '218,156,20,255'], ['Sepia', (value: number[]) => value[0] > value[1] && value[1] > value[2]]] as const) {
      await (await menu(page, 'Filters')).getByRole('button', { name, exact: true }).click(); await idle(page);
      expect(check(await color(page, 80, 40)), `${name}: ${await color(page, 80, 40)}`).toBe(true);
      await away(page); await page.keyboard.press('Control+z'); await expect.poll(() => color(page, 80, 40), name).toEqual(blue);
    }
  });

  test('View: fit, grid, actual size, zoom, properties, focus mode and settings', async ({ page }) => {
    await page.goto('/'); await saved(page); await page.waitForTimeout(300);
    const fitted = await zoomNumber(page).textContent();
    await page.getByRole('slider', { name: 'Zoom' }).fill('63'); await expect(zoomNumber(page)).toHaveText('63%');
    await ribbon(page).getByRole('button', { name: 'Passend maken', exact: true }).click(); await expect(zoomNumber(page)).toHaveText(fitted!);
    await (await menu(page, 'Beeld')).getByRole('button', { name: 'Raster' }).click(); await expect(page.locator('.grid-overlay')).toBeVisible();
    const view = await menu(page, 'Beeld'); await expect(view.getByRole('button', { name: 'Raster' })).toHaveAttribute('aria-pressed', 'true'); await view.getByRole('button', { name: 'Raster' }).click(); await expect(page.locator('.grid-overlay')).toHaveCount(0);
    await (await menu(page, 'Beeld')).getByRole('button', { name: 'Ware grootte', exact: true }).click(); await expect(zoomNumber(page)).toHaveText('100%');
    await (await menu(page, 'Beeld')).getByRole('button', { name: '−', exact: true }).click(); await expect(zoomNumber(page)).toHaveText('75%');
    await (await menu(page, 'Beeld')).getByRole('button', { name: '+', exact: true }).click(); await expect(zoomNumber(page)).toHaveText('100%');
    await (await menu(page, 'Beeld')).getByRole('button', { name: 'Eigenschappen', exact: true }).click(); await expect(page.locator('.inspector')).toHaveCount(0);
    await (await menu(page, 'Beeld')).getByRole('button', { name: 'Eigenschappen', exact: true }).click(); await expect(page.locator('.inspector')).toHaveCount(1);
    await (await menu(page, 'Beeld')).getByRole('button', { name: 'Focusmodus', exact: true }).click(); await expect(page.locator('.studio')).toHaveClass(/focus-mode/); await expect(ribbon(page)).not.toBeVisible();
    await page.locator('.workspace-topline').getByRole('button', { name: 'Focusmodus', exact: true }).click(); await expect(page.locator('.studio')).not.toHaveClass(/focus-mode/);
    await ribbon(page).locator('.view-commands > button').filter({ hasText: 'Focusmodus' }).click(); await expect(page.locator('.studio')).toHaveClass(/focus-mode/);
    await page.keyboard.press('F11'); await expect(page.locator('.studio')).not.toHaveClass(/focus-mode/);
    await (await menu(page, 'Beeld')).getByRole('button', { name: 'Instellingen', exact: true }).click(); await expect(page.getByRole('dialog', { name: 'Instellingen' })).toBeVisible();
  });
});

test('every button of the Image and View tabs still does what it did', async ({ page }) => {
  await page.goto('/'); await saved(page); await openPhoto(page, 100, 60); await ribbonTab(page, 'Afbeelding');
  const button = (name: string) => ribbon(page).getByRole('button', { name, exact: true });
  await button('Bijsnijden').click(); await expect(button('Bijsnijden')).toHaveClass(/selected/); await expect(statusbar(page)).toContainText('Bijsnijden');
  await away(page); await page.keyboard.press('Escape');
  await button('Formaat wijzigen').click(); await expect(page.getByRole('dialog', { name: 'Formaat wijzigen' }).getByLabel('Breedte')).toHaveValue('100'); await page.keyboard.press('Escape');
  for (const [name, corners] of [['90° links', [[0, 1]]], ['90° rechts', [[1, 0]]], ['Horizontaal spiegelen', [[1, 0]]], ['Verticaal spiegelen', [[0, 1]]]] as const) {
    await button(name).click(); await expect.poll(() => corner(page), name).toEqual(corners);
    await away(page); await page.keyboard.press('Control+z'); await expect.poll(() => corner(page), name).toEqual([[0, 0]]); await expect(caption(page)).toContainText('100 × 60');
  }
  for (const [name, check] of [['Grijswaarden', isGrey], ['Kleuren omkeren', (value: number[]) => value.join() === '218,156,20,255']] as const) {
    await button(name).click(); await idle(page); expect(check(await color(page, 80, 40)), name).toBe(true);
    await away(page); await page.keyboard.press('Control+z'); await expect.poll(() => color(page, 80, 40), name).toEqual(blue);
  }
  await button('Kleurcorrecties').click(); await expect(page.getByRole('dialog', { name: 'Kleurcorrecties' })).toBeVisible(); await page.keyboard.press('Escape');
  await ribbonTab(page, 'Beeld');
  await button('Ware grootte').click(); await expect(zoomNumber(page)).toHaveText('100%');
  await button('−').click(); await expect(zoomNumber(page)).toHaveText('75%'); await button('+').click(); await expect(zoomNumber(page)).toHaveText('100%');
  await button('Passend maken').click(); await expect(zoomNumber(page)).not.toHaveText('100%');
  await button('Raster').click(); await expect(page.locator('.grid-overlay')).toBeVisible(); await expect(button('Raster')).toHaveClass(/selected/);
  await button('Raster').click(); await expect(page.locator('.grid-overlay')).toHaveCount(0);
});

test('the File panel, the title bar, the status bar and the tab bar still work', async ({ page }) => {
  await page.goto('/'); await saved(page);
  const panel = page.getByRole('region', { name: 'Bestand' }), open = async () => { await ribbonTab(page, 'Bestand'); await expect(panel).toBeVisible(); };
  await open(); await panel.getByRole('button', { name: 'Nieuw canvas', exact: true }).click(); await expect(panel).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'Nieuw canvas' })).toBeVisible(); await page.keyboard.press('Escape');
  for (const [name, accept] of [['Openen', 'image/*'], ['IFCX openen', '.ifcx,.ifcxb']]) {
    await open(); const chooser = page.waitForEvent('filechooser'); await panel.getByRole('button', { name, exact: true }).click();
    const picker = await chooser; expect(await picker.element().getAttribute('accept'), name).toContain(accept); await picker.setFiles([]); await expect(panel).toHaveCount(0);
  }
  await expect(panel.getByRole('button', { name: 'Opslaan als' })).toHaveCount(0); // only in the desktop app and in Docs
  for (const [name, file] of [['IFCX opslaan', 'Untitled.ifcx'], ['PNG exporteren', 'Untitled.png'], ['SVG exporteren', 'Untitled.svg'], ['IFCX', 'Untitled.ifcx'], ['IFCXB', 'Untitled.ifcxb'], ['JPEG', 'Untitled.jpg'], ['WebP', 'Untitled.webp']]) {
    await open(); expect(await download(page, () => panel.getByRole('button', { name, exact: true }).click()), name).toBe(file); await expect(panel).toHaveCount(0);
  }
  await open(); await panel.getByRole('button', { name: 'Ondersteunde formaten' }).click(); const formats = page.getByRole('dialog', { name: 'Ondersteunde formaten' });
  await expect(formats).toBeVisible(); await expect.poll(() => formats.locator('.format-list span').count()).toBeGreaterThan(10); await page.keyboard.press('Escape');
  // The title bar.
  const titlebar = page.locator('.titlebar'), undo = titlebar.getByRole('button', { name: 'Undo' }), redo = titlebar.getByRole('button', { name: 'Redo' });
  await expect(undo).toBeDisabled(); await expect(redo).toBeDisabled();
  await tool(page, 'Rechthoek'); await drag(page, [100, 100], [300, 300]); await expect(undo).toBeEnabled();
  await undo.click(); await expect(items(page)).toHaveCount(0); await expect(redo).toBeEnabled(); await redo.click(); await expect(items(page)).toHaveCount(1); await expect(redo).toBeDisabled();
  expect(await download(page, () => titlebar.getByRole('button', { name: 'Save' }).click())).toBe('Untitled.ifcx');
  await titlebar.getByRole('button', { name: 'Settings' }).click(); await expect(page.getByRole('dialog', { name: 'Instellingen' })).toBeVisible(); await page.keyboard.press('Escape');
  // The status bar.
  await page.getByRole('slider', { name: 'Zoom' }).fill('63');
  await statusbar(page).getByRole('button', { name: 'Zoom out' }).click(); await expect(zoomNumber(page)).toHaveText('53%');
  await statusbar(page).getByRole('button', { name: 'Zoom in' }).click(); await expect(zoomNumber(page)).toHaveText('63%');
  await zoomNumber(page).click(); await expect(zoomNumber(page)).toHaveText('100%');
  await statusbar(page).getByRole('button', { name: 'Passend maken' }).click(); await expect(zoomNumber(page)).not.toHaveText('100%');
  await statusbar(page).getByRole('button', { name: 'Huisstijl' }).click(); await expect(page.getByRole('dialog', { name: 'Huisstijl' })).toBeVisible(); await page.keyboard.press('Escape');
  // The tab bar.
  await page.locator('.document-bar').getByRole('button', { name: 'Nieuw canvas' }).click(); await expect(page.getByRole('dialog', { name: 'Nieuw canvas' })).toBeVisible();
  await page.getByRole('button', { name: 'Canvas maken' }).click(); await expect(tabs(page)).toHaveCount(2); await expect(front(page)).toContainText('Untitled 2');
});

test('every shortcut still does what it did', async ({ page }) => {
  await page.goto('/'); await saved(page);
  // What reached the browser: every key the app uses is kept from it.
  await page.evaluate(() => { const seen: string[] = []; (window as unknown as { seen: string[] }).seen = seen; window.addEventListener('keydown', event => { setTimeout(() => seen.push(`${event.ctrlKey ? 'Ctrl+' : ''}${event.key.toLowerCase()}:${event.defaultPrevented}`)); }, true); });
  await away(page);
  for (const [key, id, label] of [['b', 'brush', 'Penseel'], ['e', 'eraser', 'Gum'], ['f', 'fill', 'Vullen'], ['i', 'picker', 'Pipet'], ['l', 'line', 'Lijn'], ['r', 'rectangle', 'Rechthoek'], ['o', 'ellipse', 'Ellips'], ['c', 'crop', 'Bijsnijden'], ['v', 'select', 'Objecten selecteren'], ['t', 'text', 'Tekst']]) {
    await page.keyboard.press(key); await expect(input(page), key).toHaveClass(new RegExp(`tool-${id}\\b`)); await expect(statusbar(page), key).toContainText(label);
  }
  await expect(sizeField(page)).toHaveValue('32'); // t: a size that can be read
  for (let i = 0; i < 3; i++) await page.keyboard.press('['); await expect(sizeField(page)).toHaveValue('29'); await page.keyboard.press(']'); await expect(sizeField(page)).toHaveValue('30');
  await sizeField(page).fill('1'); await away(page); await page.keyboard.press('['); await expect(sizeField(page)).toHaveValue('1');
  await sizeField(page).fill('200'); await away(page); await page.keyboard.press(']'); await expect(sizeField(page)).toHaveValue('200');
  await sizeField(page).fill('8'); await away(page);
  await page.keyboard.press('F11'); await expect(page.locator('.studio')).toHaveClass(/focus-mode/); await page.keyboard.press('F11'); await expect(page.locator('.studio')).not.toHaveClass(/focus-mode/);
  // Undo and redo, all three ways.
  await page.keyboard.press('r'); await drag(page, [100, 100], [300, 300]); await drag(page, [400, 100], [600, 300]); await expect(items(page)).toHaveCount(2);
  await page.keyboard.press('Control+z'); await expect(items(page)).toHaveCount(1); await page.keyboard.press('Control+Shift+z'); await expect(items(page)).toHaveCount(2);
  await page.keyboard.press('Control+z'); await expect(items(page)).toHaveCount(1); await page.keyboard.press('Control+y'); await expect(items(page)).toHaveCount(2);
  // Select everything and delete it.
  await page.keyboard.press('Control+a'); await expect(input(page)).toHaveClass(/tool-select/); await expect(page.locator('.selection-outline')).toBeVisible();
  expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('');
  await page.keyboard.press('Delete'); await expect(items(page)).toHaveCount(0); await page.keyboard.press('Control+z'); await expect(items(page)).toHaveCount(2);
  // Save, save elsewhere (in the browser that is a download as well) and open.
  expect(await download(page, () => page.keyboard.press('Control+s'))).toBe('Untitled.ifcx');
  await page.waitForTimeout(900); // the same drawing saved again within 800 ms is a double click
  expect(await download(page, () => page.keyboard.press('Control+Shift+s'))).toBe('Untitled.ifcx');
  const chooser = page.waitForEvent('filechooser'); await page.keyboard.press('Control+o'); const picker = await chooser;
  expect(await picker.element().getAttribute('accept')).toContain('image/*'); await picker.setFiles([]);
  // Escape while drawing: nothing drawn, and the select tool.
  await away(page); await page.keyboard.press('b'); const box = (await surface(page).boundingBox())!;
  await page.mouse.move(box.x + 300, box.y + 300); await page.mouse.down(); await page.mouse.move(box.x + 400, box.y + 350, { steps: 3 }); await page.keyboard.press('Escape'); await page.mouse.up();
  await expect(items(page)).toHaveCount(2); await expect(input(page)).toHaveClass(/tool-select/);
  await page.waitForTimeout(100);
  const seen = await page.evaluate(() => (window as unknown as { seen: string[] }).seen);
  for (const key of ['Ctrl+s', 'Ctrl+o', 'Ctrl+a', 'Ctrl+z', 'Ctrl+y', 'f11']) { const found = seen.filter(item => item.startsWith(`${key}:`)); expect(found.length, key).toBeGreaterThan(0); expect(found.every(item => item.endsWith(':true')), `${key}: ${found}`).toBe(true); }
});

test.describe('keys that are not for the drawing', () => {
  test('while typing, in a window, in the File panel, in a question, in a field and during a drag', async ({ page }) => {
    await page.goto('/'); await saved(page);
    await tool(page, 'Rechthoek'); await drag(page, [300, 200], [600, 500]); await expect(items(page)).toHaveCount(1);
    const unchanged = async (what: string, toolId = 'select') => {
      await expect(items(page), what).toHaveCount(1); await expect(input(page), what).toHaveClass(new RegExp(`tool-${toolId}\\b`));
      await expect(page.locator('.studio'), what).not.toHaveClass(/focus-mode/); await expect(page.locator('.inline-text-editor'), what).toHaveCount(0);
    };
    // Typing a text: the letters go in the text, Undo and Delete belong to the field.
    await tool(page, 'Tekst'); await surface(page).click({ position: { x: 60, y: 60 } }); const field = page.getByLabel('Tekstinhoud', { exact: true });
    await page.keyboard.type('bef[]'); await expect(field).toHaveValue('bef[]'); await expect(input(page)).toHaveClass(/tool-text/); await expect(sizeField(page)).toHaveValue('32');
    await page.keyboard.press('Control+z'); await page.keyboard.press('Delete'); await expect(items(page)).toHaveCount(1); await expect(field).toBeVisible();
    await page.keyboard.press('Escape'); await unchanged('text field'); await expect(sizeField(page)).toHaveValue('32');
    // The object selected, for Delete below; the tool takes its size.
    await drag(page, [300, 350], [300, 350]); await expect(page.locator('.selection-outline')).toBeVisible();
    const keys = async (list: string[]) => { for (const key of list) await page.keyboard.press(key); };
    // A window: the field of the name, and the heading of Settings.
    await page.locator('.document-bar').getByRole('button', { name: 'Nieuw canvas' }).click(); await expect(page.getByRole('dialog', { name: 'Nieuw canvas' }).getByLabel('Naam')).toBeFocused();
    await keys(['r', '[', 'Delete', 'Control+z', 'Control+a', 'F11']); await page.keyboard.press('Escape'); await expect(page.locator('dialog[open]')).toHaveCount(0);
    await unchanged('new canvas window'); await expect(sizeField(page)).toHaveValue('8'); await expect(tabs(page)).toHaveCount(1);
    await page.locator('.titlebar').getByRole('button', { name: 'Settings' }).click(); await page.getByRole('dialog', { name: 'Instellingen' }).getByRole('heading', { name: 'Instellingen' }).click();
    await keys(['r', '[', 'Delete', 'Control+z', 'F11']); await page.keyboard.press('Escape'); await expect(page.locator('dialog[open]')).toHaveCount(0); await unchanged('settings');
    // The File panel.
    await ribbonTab(page, 'Bestand'); await page.waitForTimeout(400); await keys(['r', 'Delete', 'Control+z', 'F11']); await page.keyboard.press('Escape'); await expect(page.getByRole('region', { name: 'Bestand' })).toHaveCount(0); await unchanged('File panel');
    // A question.
    await (await menu(page, 'Canvas')).getByRole('button', { name: 'Canvas wissen', exact: true }).click(); await expect(question(page)).toBeVisible();
    await keys(['r', 'Delete', 'Control+z']); await expect(question(page)).toBeVisible(); await page.keyboard.press('Escape'); await expect(question(page)).toHaveCount(0); await unchanged('question');
    // A number is typed in the size; a slider only needs the arrows, so letters still choose a tool there.
    await sizeField(page).focus(); await page.keyboard.press('e'); await unchanged('size field');
    await page.getByLabel('Dekking').focus(); await page.keyboard.press('r'); await expect(input(page)).toHaveClass(/tool-rectangle/);
    // While an object is dragged.
    await tool(page, 'Objecten selecteren'); const box = (await surface(page).boundingBox())!, k = box.width / 1200;
    await page.mouse.move(box.x + 300 * k, box.y + 350 * k); await page.mouse.down(); await page.mouse.move(box.x + 350 * k, box.y + 400 * k, { steps: 4 });
    await keys(['Delete', 'r']); await page.mouse.up(); await expect(items(page)).toHaveCount(1); await expect(input(page)).toHaveClass(/tool-select/);
  });

  test('while a command is busy', async ({ page }) => {
    await largePhoto(page);
    await during(page, { keys: [{ key: 'r' }, { key: ']' }, { key: 'F11' }, { key: 'z', ctrlKey: true }, { key: 'Delete' }] }); await grayscale(page); await idle(page);
    expect(await fired(page)).toBe(true); expect(isGrey(await color(page, 5, 5))).toBe(true);
    await expect(input(page)).toHaveClass(/tool-brush/); expect((await stand(page)).gereedschap.dikte).toBe(8); await expect(page.locator('.studio')).not.toHaveClass(/focus-mode/); await expect(items(page)).toHaveCount(1);
  });

  test('Delete removes only with the select tool, not on a tab, and Backspace does nothing', async ({ page }) => {
    await page.goto('/'); await saved(page); await tool(page, 'Rechthoek'); await drag(page, [300, 200], [600, 500]); await drag(page, [700, 200], [900, 400]); await expect(items(page)).toHaveCount(2);
    await tool(page, 'Objecten selecteren'); await drag(page, [300, 350], [300, 350]); await expect(page.locator('.selection-outline')).toBeVisible();
    await tool(page, 'Penseel'); await away(page); await page.keyboard.press('Delete'); await page.waitForTimeout(200); await expect(items(page)).toHaveCount(2);
    await page.keyboard.press('v'); await page.keyboard.press('Backspace'); await page.waitForTimeout(200); await expect(items(page)).toHaveCount(2);
    await front(page).locator('.tab-select').focus(); await page.keyboard.press('Delete'); await page.waitForTimeout(200); await expect(items(page)).toHaveCount(2); await expect(tabs(page)).toHaveCount(1);
    await away(page); await page.keyboard.press('Delete'); await expect(items(page)).toHaveCount(1); await expect.poll(() => color(page, 300, 350)).toEqual([255, 255, 255, 255]);
    await page.keyboard.press('Control+z'); await expect(items(page)).toHaveCount(2);
  });
});

test.describe('a second command while one is busy', () => {
  test('is ignored: a click, a double click, a key, the assistant', async ({ page }) => {
    await largePhoto(page);
    // Flipping during a filter: only the filter happened. Red turns dark grey; flipped, the blue would be there.
    await during(page, { click: 'Horizontaal spiegelen' }); await grayscale(page); await idle(page); expect(await fired(page)).toBe(true);
    const dark = await color(page, 5, 5); expect(isGrey(dark) && dark[0] < 80, String(dark)).toBe(true);
    await away(page); await page.keyboard.press('Control+z'); await expect.poll(() => color(page, 5, 5)).toEqual(red); await expect(items(page)).toHaveCount(1);
    // Rotating, or the filter once more: the same.
    for (const click of ['90° rechts', 'Grijswaarden']) {
      await during(page, { click }); await grayscale(page); await idle(page); expect(await fired(page), click).toBe(true); await expect(caption(page)).toContainText('3400 × 2400');
      await away(page); await page.keyboard.press('Control+z'); await expect.poll(() => color(page, 5, 5), click).toEqual(red);
    }
    // A double click on the filter: still busy at the second click.
    await ribbon(page).getByRole('button', { name: 'Grijswaarden', exact: true }).dblclick(); await idle(page); expect(isGrey(await color(page, 5, 5))).toBe(true);
    await away(page); await page.keyboard.press('Control+z'); await expect.poll(() => color(page, 5, 5)).toEqual(red);
    // The assistant is told to wait.
    await stand(page); // its tools are loaded before the render
    await during(page, { rotate: true }); await grayscale(page); await idle(page);
    await expect.poll(() => page.evaluate(() => (window as unknown as { answer?: string }).answer)).toMatch(/^bezig/); await expect(caption(page)).toContainText('3400 × 2400');
  });

  test('a double click on 90° rotates twice, and Export once', async ({ page }) => {
    // Today: the rotation is done before the second click comes, so a double click turns it twice. Only saving and exporting
    // have a guard against a double click (twice() in App.tsx). PR 2 changes no behaviour, so this stays.
    await page.goto('/'); await saved(page); await openPhoto(page, 100, 60); await ribbonTab(page, 'Afbeelding');
    await ribbon(page).getByRole('button', { name: '90° rechts', exact: true }).dblclick(); await idle(page);
    await expect(caption(page)).toContainText('100 × 60'); await expect.poll(() => corner(page)).toEqual([[1, 1]]);
    await away(page); await page.keyboard.press('Control+z'); await expect(caption(page)).toContainText('60 × 100'); await page.keyboard.press('Control+z'); await expect.poll(() => corner(page)).toEqual([[0, 0]]);
    const downloads: string[] = []; page.on('download', file => downloads.push(file.suggestedFilename()));
    await ribbonTab(page, 'Start'); await page.locator('.home-ribbon summary').filter({ hasText: 'Exporteren' }).click();
    await page.locator('.ribbon-menu[open] .ribbon-menu-panel').getByRole('button', { name: 'PNG', exact: true }).dblclick(); await page.waitForTimeout(1200);
    expect(downloads).toEqual(['foto.png']);
    // TODO(#22): with a hook on the command session (one click gives one runCommand/onCommand), also check that the double
    // click on 90° gives two image.rotate commands and the one on Export one file.export.
  });
});

test.describe('Undo during a render', () => {
  test('Ctrl+Z is not taken while busy, and afterwards undoes the command, not the step before', async ({ page }) => {
    await largePhoto(page); await ribbonTab(page, 'Start'); await tool(page, 'Rechthoek'); await drag(page, [2000, 1500], [3000, 2200]); await expect(items(page)).toHaveCount(2); await ribbonTab(page, 'Afbeelding'); await idle(page);
    await during(page, { keys: [{ key: 'z', ctrlKey: true }] }); await grayscale(page); await idle(page); expect(await fired(page)).toBe(true);
    await expect(items(page)).toHaveCount(2); expect(isGrey(await color(page, 5, 5))).toBe(true);
    await away(page); await page.keyboard.press('Control+z'); await expect.poll(() => color(page, 5, 5)).toEqual(red); await expect(items(page)).toHaveCount(2);
    await page.keyboard.press('Control+z'); await expect(items(page)).toHaveCount(1);
  });

  test('the Undo button is taken: it undoes the step before, and the command says the drawing changed', async ({ page }) => {
    // Today's behaviour, pinned for PR 2 (the button is not disabled while busy).
    await largePhoto(page); await ribbonTab(page, 'Start'); await tool(page, 'Rechthoek'); await drag(page, [2000, 1500], [3000, 2200]); await expect(items(page)).toHaveCount(2); await ribbonTab(page, 'Afbeelding'); await idle(page);
    await during(page, { click: 'undo' }); await grayscale(page); await idle(page); expect(await fired(page)).toBe(true);
    await expect(items(page)).toHaveCount(1); await expect.poll(() => color(page, 5, 5)).toEqual(red);
    await expect(toast(page)).toContainText('De tekening is intussen veranderd. Probeer het opnieuw.');
  });
  test('the background chosen during a render waits for it, and both are a step of their own', async ({ page }) => {
    // Since #22 part 2 the commands go one at a time: the background no longer goes in at once over the render, which then
    // said that the drawing had changed. Now it follows the render, and Undo takes them back in order.
    await largePhoto(page); await ribbonTab(page, 'Start'); await idle(page); expect((await stand(page)).achtergrond).toBe('transparent');
    await during(page, { background: '#ffffff' }); await (await menu(page, 'Filters')).getByRole('button', { name: 'Grijswaarden', exact: true }).click(); await idle(page);
    expect(await fired(page)).toBe(true);
    await expect.poll(async () => (await stand(page)).achtergrond).toBe('#ffffff'); expect(isGrey(await color(page, 5, 5))).toBe(true);
    await expect(toast(page).filter({ hasText: 'intussen veranderd' })).toHaveCount(0); await expect(items(page)).toHaveCount(1);
    await away(page); await page.keyboard.press('Control+z'); await expect.poll(async () => (await stand(page)).achtergrond).toBe('transparent'); expect(isGrey(await color(page, 5, 5))).toBe(true);
    await page.keyboard.press('Control+z'); await expect.poll(() => color(page, 5, 5)).toEqual(red); expect((await stand(page)).achtergrond).toBe('transparent'); await expect(items(page)).toHaveCount(1);
  });
});

test('commands work on the tab in front, and tabs and drafts survive them', async ({ page }) => {
  await page.goto('/'); await saved(page); await tool(page, 'Rechthoek'); await drag(page, [300, 200], [600, 500]); await expect(items(page)).toHaveCount(1);
  await openPhoto(page, 400, 300); await expect(tabs(page)).toHaveCount(2); await expect(front(page)).toContainText('foto');
  await ribbonTab(page, 'Afbeelding'); await ribbon(page).getByRole('button', { name: '90° rechts', exact: true }).click(); await expect(caption(page)).toContainText('300 × 400');
  await grayscale(page); await idle(page); await expect.poll(async () => isGrey(await color(page, 250, 5))).toBe(true);
  await away(page); await page.keyboard.press(']'); await expect.poll(async () => (await stand(page)).gereedschap.dikte).toBe(9);
  await page.keyboard.press('Control+z'); await expect.poll(() => color(page, 250, 5)).toEqual(red); await expect(caption(page)).toContainText('300 × 400');
  // The other tab did not change, and has its own history.
  await tabs(page).first().locator('.tab-select').click(); await expect(front(page)).toContainText('Untitled'); await expect(caption(page)).toContainText('1200 × 800'); await expect(items(page)).toHaveCount(1);
  await expect.poll(() => color(page, 300, 350)).toEqual(grey);
  await away(page); await page.keyboard.press('Control+z'); await expect(items(page)).toHaveCount(0); await page.keyboard.press('Control+y'); await expect(items(page)).toHaveCount(1);
  // Another tab while a command is busy: not yet.
  await tabs(page).last().locator('.tab-select').click(); await expect(front(page)).toContainText('foto'); await idle(page);
  await during(page, { tab: 0 }); await grayscale(page); await idle(page); expect(await fired(page)).toBe(true);
  await expect(toast(page)).toContainText('Afbeelding verwerken'); await expect(front(page)).toContainText('foto'); expect(isGrey(await color(page, 250, 5))).toBe(true);
  // Everything is in the drafts.
  await page.waitForTimeout(600); await saved(page); await page.reload(); await saved(page);
  await expect(tabs(page)).toHaveCount(2); await expect(front(page)).toContainText('foto'); await expect(caption(page)).toContainText('300 × 400'); await expect.poll(async () => isGrey(await color(page, 250, 5))).toBe(true);
  await tabs(page).first().locator('.tab-select').click(); await expect(items(page)).toHaveCount(1);
  // Closed and opened again.
  await tabs(page).last().locator('.tab-select').click(); await page.getByRole('button', { name: 'Tabblad sluiten: foto.ifcx', exact: true }).click();
  await question(page).getByRole('button', { name: 'Sluiten zonder opslaan' }).click(); await expect(tabs(page)).toHaveCount(1);
  await toast(page).getByRole('button', { name: 'Weer openen' }).click(); await expect(tabs(page)).toHaveCount(2); await expect(front(page)).toContainText('foto'); await expect(caption(page)).toContainText('300 × 400');
});

test('the assistant and the screen share one history', async ({ page }) => {
  await page.goto('/'); await saved(page);
  const undo = page.locator('.titlebar').getByRole('button', { name: 'Undo' });
  expect((await stand(page)).kanOngedaanMaken).toBe(false); await expect(undo).toBeDisabled();
  await assistant(page, 'paint_tekenen', { vormen: [{ soort: 'lijn', van: { x: 100, y: 100 }, naar: { x: 500, y: 100 } }] });
  await expect(items(page)).toHaveCount(1); await expect(undo).toBeEnabled(); expect((await stand(page)).kanOngedaanMaken).toBe(true);
  await away(page); await page.keyboard.press('Control+z'); await expect(items(page)).toHaveCount(0); expect((await stand(page)).kanOpnieuw).toBe(true);
  await ribbonTab(page, 'Afbeelding'); await ribbon(page).getByRole('button', { name: '90° rechts', exact: true }).click(); await expect(caption(page)).toContainText('800 × 1200');
  await assistant(page, 'paint_undo'); await expect(caption(page)).toContainText('1200 × 800');
  await away(page); await page.keyboard.press('v'); await page.keyboard.press(']');
  const { gereedschap } = await stand(page); expect(gereedschap.soort).toBe('selecteren'); expect(gereedschap.dikte).toBe(9);
  // TODO(#22): once the command session can be watched from the page, check here that each click and key gives exactly one
  // command (image.rotate { direction: 'right' }, tool.select { tool: 'select' }, tool.larger {}), and a key while typing none.
});
