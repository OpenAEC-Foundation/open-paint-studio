// The last buttons that became commands (issue #22): the logo (image.logo), a text placed on the canvas (draw.shapes and
// object.update), an object picked in the history list (selection.object), Open again (file.reopen) and opening only
// projects (file.open with kind project). The person notices nothing; an assistant gets the same command, or a clear no.
import { test, expect, type Page } from '@playwright/test';
import { createCanvas } from '@napi-rs/canvas';

const saved = (page: Page) => expect(page.getByText('Concept opgeslagen op dit apparaat', { exact: true })).toBeVisible();
const items = (page: Page) => page.locator('.history-item');
const tabs = (page: Page) => page.locator('.document-tab');
const surface = (page: Page) => page.getByLabel('Drawing surface', { exact: true });
const tool = (page: Page, name: string) => page.locator('.ribbon-tools').getByRole('button', { name, exact: true });
const textField = (page: Page) => page.getByLabel('Tekstinhoud', { exact: true });

/** A logo of 64 × 32 in one colour, as huisstijl_logo returns it. */
const logo = (() => { const canvas = createCanvas(64, 32), ctx = canvas.getContext('2d'); ctx.fillStyle = '#e11d48'; ctx.fillRect(0, 0, 64, 32); return `data:image/png;base64,${canvas.toBuffer('image/png').toString('base64')}`; })();
const folder = 'C:\\Bedrijf\\Voorbeeldbouw\\huisstijl';
const style = { dir: folder, summary: { origin: 'map', host: '', tradeName: 'Voorbeeldbouw B.V.', brand: 'voorbeeldbouw', tagline: null, view: '', colors: [], fonts: {}, logo: `${folder}\\logo.png`, stationery: [], drawingFrames: 0, warnings: [], updated: null, skipped: [] } };

type Call = { command: string; args: Record<string, unknown> };
type Mock = { calls: Call[]; handlers: Record<string, number>; style: unknown; logo: string };
/** The desktop app with a house style, and the link for assistants answered in the page itself (as in agent.spec.ts). */
async function desktop(page: Page, withStyle = true) {
  await page.addInitScript((state: Mock) => {
    const mock = state, callbacks: Record<number, (event: unknown) => void> = {};
    let next = 1;
    Object.assign(window, { agentMock: mock, agentCallbacks: callbacks });
    Object.assign(window, { __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} }, __TAURI_INTERNALS__: { metadata: { currentWindow: { label: 'main' } },
      transformCallback: (callback: (event: unknown) => void) => { const id = next++; callbacks[id] = callback; return id; },
      invoke: async (command: string, args: Record<string, unknown> = {}) => {
        mock.calls.push({ command, args });
        switch (command) {
          case 'plugin:event|listen': mock.handlers[args.event as string] = args.handler as number; return next++;
          case 'agent_info': return { settings: { allow: true, whenAppClosed: 'launch', readFolder: '', writeFolder: '' }, launcher: false, connect: 'paint-cli connect', json: '{"mcpServers": {}}' };
          case 'huisstijl_status': return mock.style;
          case 'huisstijl_logo': return mock.style ? mock.logo : null;
          default: return null;
        }
      } } });
  }, { calls: [], handlers: {}, style: withStyle ? style : null, logo });
  await page.goto('/'); await saved(page);
  await expect.poll(() => page.evaluate(() => (window as unknown as { agentMock: Mock }).agentMock.calls.some(call => call.command === 'agent_start'))).toBe(true);
}
let tickets = 0;
/** An assistant gives a command, as the backend sends it, and gets its answer. */
async function ask(page: Page, command: string, params: Record<string, unknown> = {}) {
  const ticket = ++tickets;
  await page.evaluate(([ticket, command, params]) => {
    const { agentMock, agentCallbacks } = window as unknown as { agentMock: Mock; agentCallbacks: Record<number, (event: unknown) => void> };
    agentCallbacks[agentMock.handlers['agent-command']]({ event: 'agent-command', id: 1, payload: { ticket, command, params } });
  }, [ticket, command, params] as const);
  const replies = () => page.evaluate(() => (window as unknown as { agentMock: Mock }).agentMock.calls.filter(call => call.command === 'agent_reply').map(call => call.args));
  await expect.poll(async () => (await replies()).some(args => args.ticket === ticket)).toBe(true);
  return (await replies()).find(args => args.ticket === ticket) as { ticket: number; ok: unknown; error: string | null };
}
async function line(page: Page, y: number) {
  await tool(page, 'Lijn').click(); const before = await items(page).count(), box = (await surface(page).boundingBox())!;
  await page.mouse.move(box.x + 60, box.y + y); await page.mouse.down(); await page.mouse.move(box.x + 300, box.y + y, { steps: 4 }); await page.mouse.up();
  await expect(items(page)).toHaveCount(before + 1);
}
/** A text typed at a place on the canvas, in the field that opens there. */
async function type(page: Page, at: { x: number; y: number }, text: string) {
  await tool(page, 'Tekst').click(); await surface(page).click({ position: at }); await textField(page).fill(text);
}

test.describe('desktop app', () => {
  test('an assistant puts the logo in with image.logo, small or as a watermark, each one step to undo', async ({ page }) => {
    await desktop(page);
    await expect(page.getByText('Huisstijl: Voorbeeldbouw B.V.')).toBeVisible();
    expect((await ask(page, 'image.logo')).error).toBeNull();
    await expect(items(page)).toHaveCount(1); await expect(items(page).first()).toContainText('Afbeelding');
    expect((await ask(page, 'image.logo', { watermark: true })).error).toBeNull();
    await expect(items(page)).toHaveCount(2);
    await page.getByRole('button', { name: 'Undo', exact: true }).click(); await expect(items(page)).toHaveCount(1);
    expect((await ask(page, 'image.logo', { watermark: 'yes' })).error).toMatch(/watermark/);
    await expect(items(page)).toHaveCount(1);
  });

  test('without a logo in the house style image.logo says so, and nothing changes', async ({ page }) => {
    await desktop(page, false);
    expect((await ask(page, 'image.logo')).error).toMatch(/the house style has no logo/);
    await expect(items(page)).toHaveCount(0);
  });

  test('an assistant picks an object with selection.object; one that is not there is refused', async ({ page }) => {
    await desktop(page); await line(page, 100); await line(page, 200);
    await tool(page, 'Lijn').click();
    expect((await ask(page, 'selection.object', { index: 0 })).error).toBeNull();
    await expect(items(page).last()).toHaveClass(/picked/); await expect(items(page).first()).not.toHaveClass(/picked/);
    await expect(tool(page, 'Objecten selecteren')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.selection-outline')).toBeVisible();
    expect((await ask(page, 'selection.object', { index: 2 })).error).toMatch(/There is no object 2; the drawing has 2/);
    await expect(items(page).last()).toHaveClass(/picked/); await expect(items(page)).toHaveCount(2);
  });

  test('only the person opens a closed drawing again: file.reopen is refused for an assistant', async ({ page }) => {
    await desktop(page); await line(page, 100);
    // The last tab closed leaves an empty one.
    await page.getByRole('button', { name: /^Tabblad sluiten: / }).click();
    await page.locator('dialog[open]').getByRole('button', { name: 'Sluiten zonder opslaan' }).click(); await expect(items(page)).toHaveCount(0);
    expect((await ask(page, 'file.reopen')).error).toBe('Only the person can open a closed drawing again.');
    await expect(tabs(page)).toHaveCount(1);
    await page.locator('.toast').getByRole('button', { name: 'Weer openen' }).click();
    await expect(tabs(page)).toHaveCount(2); await expect(items(page)).toHaveCount(1);
  });

  test('the export of the person asks where in the save window, as before; cancelled, nothing is said', async ({ page }) => {
    await desktop(page); await line(page, 100);
    await page.locator('.home-ribbon summary').filter({ hasText: 'Exporteren' }).click(); await page.getByRole('button', { name: 'JPEG', exact: true }).click();
    const asked = () => page.evaluate(() => (window as unknown as { agentMock: Mock }).agentMock.calls.filter(call => call.command === 'plugin:dialog|save').map(call => call.args.options));
    await expect.poll(asked).toEqual([expect.objectContaining({ defaultPath: 'Untitled.jpg', filters: [{ name: 'JPG', extensions: ['jpg'] }] })]);
    await page.waitForTimeout(300); await expect(page.locator('.toast')).toHaveCount(0);
    await expect(page.locator('.processing-indicator')).toHaveCount(0);
  });

  test('file.open with kind project takes only an .ifcx or .ifcxb', async ({ page }) => {
    await desktop(page);
    expect((await ask(page, 'file.open', { path: 'C:\\Tekeningen\\foto.png', kind: 'project' })).error).toBe('file.open: kind is project, so path has to end in .ifcx or .ifcxb.');
    expect((await ask(page, 'file.open', { kind: 'drawing' })).error).toMatch(/kind/);
    await expect(tabs(page)).toHaveCount(1);
  });
});

test('a placed text is one object and one step to undo; a changed text stays the same object', async ({ page }) => {
  await page.goto('/'); await saved(page);
  await type(page, { x: 60, y: 60 }, 'Keuken'); await page.getByRole('button', { name: 'Tekst toepassen', exact: true }).click();
  await expect(textField(page)).toHaveCount(0);
  await expect(items(page)).toHaveCount(1);
  // Opened again and changed with Ctrl+Enter: the same object, with the new text.
  await tool(page, 'Tekst').click(); await surface(page).click({ position: { x: 64, y: 66 } });
  await expect(textField(page)).toHaveValue('Keuken'); await textField(page).fill('Badkamer'); await textField(page).press('Control+Enter');
  await expect(textField(page)).toHaveCount(0); await expect(items(page)).toHaveCount(1);
  await tool(page, 'Tekst').click(); await surface(page).click({ position: { x: 64, y: 66 } }); await expect(textField(page)).toHaveValue('Badkamer');
  await page.getByRole('button', { name: 'Annuleren', exact: true }).click();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await tool(page, 'Tekst').click(); await surface(page).click({ position: { x: 64, y: 66 } }); await expect(textField(page)).toHaveValue('Keuken');
  await page.getByRole('button', { name: 'Annuleren', exact: true }).click();
  await page.getByRole('button', { name: 'Undo', exact: true }).click(); await expect(items(page)).toHaveCount(0);
});

test('without vectors a placed text becomes part of the one image, as before', async ({ page }) => {
  await page.goto('/'); await saved(page);
  await line(page, 100);
  await page.getByRole('checkbox', { name: 'Vectorobjecten behouden', exact: true }).uncheck(); await expect(items(page)).toHaveCount(1);
  await type(page, { x: 60, y: 160 }, 'Peil'); await textField(page).press('Control+Enter');
  await expect(textField(page)).toHaveCount(0);
  await expect(items(page)).toHaveCount(1); await expect(items(page).first()).toContainText('Afbeelding');
  await expect(page.locator('.processing-indicator')).toHaveCount(0);
});

test('a text that is left empty places nothing', async ({ page }) => {
  await page.goto('/'); await saved(page);
  await type(page, { x: 60, y: 60 }, '   '); await page.getByRole('button', { name: 'Tekst toepassen', exact: true }).click();
  await expect(items(page)).toHaveCount(0);
});
