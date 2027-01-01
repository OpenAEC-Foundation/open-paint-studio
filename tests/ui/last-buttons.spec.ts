// The last buttons that became commands (issue #22): the logo (image.logo), a text placed on the canvas (draw.shapes and
// object.update), an object picked in the history list (selection.object), Open again (file.reopen) and opening only
// projects (file.open with kind project). The person notices nothing; an assistant gets the same command, or a clear no.
import { test, expect, type Page } from '@playwright/test';
import { createCanvas } from '@napi-rs/canvas';
import { drawingIfcx } from '../../shared/ifcx';
import { newDocument, type Operation } from '../../shared/document';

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
type Mock = {
  calls: Call[]; handlers: Record<string, number>; style: unknown; logo: string; written: string[];
  /** What was written: as text, and its first bytes in hex. */
  contents: { text: string; start: string }[];
  /** The save window and the reading of a file wait until the test answers them. */
  answerSave?: (path: string | null) => void; answerRead?: (base64: string) => void;
};
/** The desktop app with a house style, and the link for assistants answered in the page itself (as in agent.spec.ts). */
async function desktop(page: Page, withStyle = true) {
  await page.addInitScript((state: Mock) => {
    const mock = state, callbacks: Record<number, (event: unknown) => void> = {};
    let next = 1;
    Object.assign(window, { agentMock: mock, agentCallbacks: callbacks });
    Object.assign(window, { __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} }, __TAURI_INTERNALS__: { metadata: { currentWindow: { label: 'main' } },
      transformCallback: (callback: (event: unknown) => void) => { const id = next++; callbacks[id] = callback; return id; },
      invoke: async (command: string, args: Record<string, unknown> = {}, options?: { headers?: Record<string, string> }) => {
        mock.calls.push({ command, args });
        switch (command) {
          case 'plugin:dialog|save': return new Promise(resolve => { mock.answerSave = path => { mock.answerSave = undefined; resolve(path); }; });
          case 'plugin:fs|write_file': {
            const bytes = args as unknown as Uint8Array;
            mock.written.push(decodeURIComponent(options!.headers!.path));
            mock.contents.push({ text: new TextDecoder().decode(bytes), start: Array.from(bytes.slice(0, 3), byte => byte.toString(16).padStart(2, '0')).join('') });
            return null;
          }
          case 'host_read': return new Promise(resolve => { mock.answerRead = base64 => { mock.answerRead = undefined; resolve(base64); }; });
          case 'plugin:event|listen': mock.handlers[args.event as string] = args.handler as number; return next++;
          case 'agent_info': return { settings: { allow: true, whenAppClosed: 'launch', readFolder: '', writeFolder: '' }, launcher: false, connect: 'paint-cli connect', json: '{"mcpServers": {}}' };
          case 'huisstijl_status': return mock.style;
          case 'huisstijl_logo': return mock.style ? mock.logo : null;
          default: return null;
        }
      } } });
  }, { calls: [], handlers: {}, style: withStyle ? style : null, logo, written: [], contents: [] });
  await page.goto('/'); await saved(page);
  await expect.poll(() => page.evaluate(() => (window as unknown as { agentMock: Mock }).agentMock.calls.some(call => call.command === 'agent_start'))).toBe(true);
}
const mock = <T>(page: Page, look: (state: Mock) => T) => page.evaluate(`(${look.toString()})(window.agentMock)`) as Promise<T>;
let tickets = 0;
/** An assistant gives a command, as the backend sends it. */
async function send(page: Page, command: string, params: Record<string, unknown> = {}) {
  const ticket = ++tickets;
  await page.evaluate(([ticket, command, params]) => {
    const { agentMock, agentCallbacks } = window as unknown as { agentMock: Mock; agentCallbacks: Record<number, (event: unknown) => void> };
    agentCallbacks[agentMock.handlers['agent-command']]({ event: 'agent-command', id: 1, payload: { ticket, command, params } });
  }, [ticket, command, params] as const);
  return ticket;
}
/** An assistant gives a command and gets its answer. */
const ask = async (page: Page, command: string, params: Record<string, unknown> = {}) => reply(page, await send(page, command, params));
async function reply(page: Page, ticket: number) {
  const replies = () => page.evaluate(() => (window as unknown as { agentMock: Mock }).agentMock.calls.filter(call => call.command === 'agent_reply').map(call => call.args));
  await expect.poll(async () => (await replies()).some(args => args.ticket === ticket)).toBe(true);
  return (await replies()).find(args => args.ticket === ticket) as { ticket: number; ok: unknown; error: string | null };
}
async function line(page: Page, y: number) {
  await tool(page, 'Lijn').click(); const before = await items(page).count(), box = (await surface(page).boundingBox())!;
  await page.mouse.move(box.x + 60, box.y + y); await page.mouse.down(); await page.mouse.move(box.x + 300, box.y + y, { steps: 4 }); await page.mouse.up();
  await expect(items(page)).toHaveCount(before + 1);
}
/** An export of the ribbon. */
const exportFrom = async (page: Page, name: string) => { await page.locator('.home-ribbon summary').filter({ hasText: 'Exporteren' }).click(); await page.getByRole('button', { name, exact: true }).click(); };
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

  test('the export is of the drawing at the click: not of another drawing an assistant brought in front, nor of its change meanwhile', async ({ page }) => {
    await desktop(page);
    await type(page, { x: 60, y: 60 }, 'Keuken'); await page.getByRole('button', { name: 'Tekst toepassen', exact: true }).click(); await expect(items(page)).toHaveCount(1);
    const waiting = () => expect.poll(() => mock(page, state => typeof state.answerSave)).toBe('function');
    // An assistant changes the background while the window is open: the file has the drawing as it was at the click.
    await exportFrom(page, 'SVG'); await waiting();
    expect((await ask(page, 'canvas.background', { color: '#ff0000' })).error).toBeNull();
    await mock(page, state => state.answerSave!('C:\\Uit\\keuken.svg'));
    await expect.poll(() => mock(page, state => state.written)).toEqual(['C:\\Uit\\keuken.svg']);
    const [svg] = await mock(page, state => state.contents.map(content => content.text));
    expect(svg).toContain('Keuken'); expect(svg.toLowerCase()).toContain('#ffffff'); expect(svg.toLowerCase()).not.toContain('#ff0000');
    // An assistant brings a new drawing in front: the project file is still the one of the click.
    await page.waitForTimeout(900);
    await exportFrom(page, 'IFCX'); await waiting();
    expect((await ask(page, 'file.new', {})).error).toBeNull(); await expect(tabs(page)).toHaveCount(2); await expect(items(page)).toHaveCount(0);
    await mock(page, state => state.answerSave!('C:\\Uit\\keuken.ifcx'));
    await expect.poll(() => mock(page, state => state.written.length)).toBe(2);
    const ifcx = await mock(page, state => state.contents[1].text);
    expect(ifcx).toContain('Keuken'); expect(ifcx.toLowerCase()).toContain('#ff0000'); // the background the assistant gave before this click
  });

  test('the export is written also when its drawing was closed meanwhile', async ({ page }) => {
    await desktop(page);
    await type(page, { x: 60, y: 60 }, 'Zolder'); await page.getByRole('button', { name: 'Tekst toepassen', exact: true }).click(); await expect(items(page)).toHaveCount(1);
    await exportFrom(page, 'SVG'); await expect.poll(() => mock(page, state => typeof state.answerSave)).toBe('function');
    await page.getByRole('button', { name: /^Tabblad sluiten: / }).click();
    await page.locator('dialog[open]').getByRole('button', { name: 'Sluiten zonder opslaan' }).click(); await expect(items(page)).toHaveCount(0);
    await mock(page, state => state.answerSave!('C:\\Uit\\zolder.svg'));
    await expect.poll(() => mock(page, state => state.written)).toEqual(['C:\\Uit\\zolder.svg']);
    expect(await mock(page, state => state.contents[0].text)).toContain('Zolder');
  });

  test('what is typed in the save window is where it goes, as before: another extension, or none', async ({ page }) => {
    await desktop(page); await line(page, 100);
    await exportFrom(page, 'JPEG'); await expect.poll(() => mock(page, state => typeof state.answerSave)).toBe('function');
    await mock(page, state => state.answerSave!('C:\\Uit\\x.png'));
    await expect.poll(() => mock(page, state => state.written)).toEqual(['C:\\Uit\\x.png']);
    expect(await mock(page, state => state.contents[0].start)).toBe('ffd8ff'); // a JPEG, as asked
    await page.waitForTimeout(900);
    await exportFrom(page, 'JPEG'); await expect.poll(() => mock(page, state => typeof state.answerSave)).toBe('function');
    await mock(page, state => state.answerSave!('/home/ik/tekening')); // a system that adds no extension
    await expect.poll(() => mock(page, state => state.written.length)).toBe(2);
    expect(await mock(page, state => [state.written[1], state.contents[1].start])).toEqual(['/home/ik/tekening', 'ffd8ff']);
    await expect(page.locator('.toast')).toHaveCount(0);
  });

  test('the export of the person asks where in the save window first: an assistant gets its answer meanwhile, then the file is written', async ({ page }) => {
    await desktop(page); await line(page, 100);
    const exportAs = async (name: string) => { await page.locator('.home-ribbon summary').filter({ hasText: 'Exporteren' }).click(); await page.getByRole('button', { name, exact: true }).click(); };
    const asked = () => mock(page, state => state.calls.filter(call => call.command === 'plugin:dialog|save').map(call => call.args.options));
    await exportAs('JPEG');
    await expect.poll(asked).toEqual([expect.objectContaining({ defaultPath: 'Untitled.jpg', filters: [{ name: 'JPG', extensions: ['jpg'] }] })]);
    // The window is open: an assistant does not wait for the person's answer.
    const started = Date.now(), answer = await ask(page, 'document.inspect');
    expect(answer.error).toBeNull(); expect(Date.now() - started).toBeLessThan(4000);
    expect((await ask(page, 'canvas.background', { color: '#ff0000' })).error).toBeNull();
    await mock(page, state => state.answerSave!('C:\\Uit\\tekening.jpg'));
    await expect.poll(() => mock(page, state => state.written)).toEqual(['C:\\Uit\\tekening.jpg']);
    await page.waitForTimeout(300); await expect(page.locator('.toast')).toHaveCount(0); await expect(page.locator('.processing-indicator')).toHaveCount(0);
    // Cancelled, nothing is said or written; a PNG says it is done.
    await exportAs('PNG');  await expect.poll(() => mock(page, state => typeof state.answerSave)).toBe('function'); await mock(page, state => state.answerSave!(null));
    await page.waitForTimeout(300); await expect(page.locator('.toast')).toHaveCount(0); expect(await mock(page, state => state.written.length)).toBe(1);
    await page.waitForTimeout(600); // a second click within 800 ms of the first counts once, as ever
    await exportAs('PNG'); await expect.poll(() => mock(page, state => typeof state.answerSave)).toBe('function'); await mock(page, state => state.answerSave!('C:\\Uit\\tekening.png'));
    await expect(page.locator('.toast')).toContainText('PNG geëxporteerd'); expect(await mock(page, state => state.written.at(-1))).toBe('C:\\Uit\\tekening.png');
  });

  test('a text placed while an assistant opens a drawing stays in the drawing it was typed in', async ({ page }) => {
    await desktop(page);
    // An assistant opens a file; reading it waits, and the person's text waits for the assistant's turn.
    const opening = await send(page, 'file.open', { path: 'C:\\Tekeningen\\plan.ifcx' });
    await expect.poll(() => mock(page, state => typeof state.answerRead)).toBe('function');
    await type(page, { x: 60, y: 60 }, 'Keuken'); await page.getByRole('button', { name: 'Tekst toepassen', exact: true }).click();
    await expect(textField(page)).toHaveCount(0);
    const file = Buffer.from(JSON.stringify(drawingIfcx(newDocument(400, 300, 'Plan'), `data:image/png;base64,${createCanvas(400, 300).toBuffer('image/png').toString('base64')}`))).toString('base64');
    await page.evaluate(([base64]) => (window as unknown as { agentMock: Mock }).agentMock.answerRead!(base64), [file]);
    await expect(tabs(page)).toHaveCount(2);
    expect((await reply(page, opening)).error).toBeNull();
    await expect(tabs(page).last()).toContainText('plan.ifcx'); await expect(items(page)).toHaveCount(0);
    await tabs(page).first().locator('.tab-select').click(); await expect(items(page)).toHaveCount(1); await expect(items(page).first()).toContainText('Tekst');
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

test('a text that cannot go in comes back in its field, and the person hears why: nothing typed is lost', async ({ page }) => {
  // A drawing with as many objects as a drawing may hold: before, the text was gone with an error.
  const full = newDocument(400, 300, 'Vol');
  full.operations = Array.from({ length: 2000 }, (_, n): Operation => ({ type: 'line', from: { x: n % 400, y: 0 }, to: { x: n % 400, y: 5 }, color: '#000000', size: 1, opacity: 1, filled: false }));
  await page.goto('/'); await saved(page);
  await page.locator('input[type=file][accept^="image/"]').setInputFiles({ name: 'vol.ifcx', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(drawingIfcx(full, `data:image/png;base64,${createCanvas(400, 300).toBuffer('image/png').toString('base64')}`))) });
  await page.locator('dialog[open] .primary').click();
  await expect(page.locator('.history-item').first()).toBeVisible();
  await type(page, { x: 60, y: 160 }, 'Peil'); await textField(page).press('Control+Enter');
  await expect(page.locator('.toast')).toContainText('De tekst is niet geplaatst; hij staat weer in zijn tekstveld.'); await expect(page.locator('.toast')).toContainText('at most 2000 objects');
  await expect(textField(page)).toHaveValue('Peil');
  expect(await page.evaluate(() => (window as unknown as { __OPDS_APP__: { run(name: string): Promise<{ lagen: number }> } }).__OPDS_APP__.run('paint_stand').then(stand => stand.lagen))).toBe(2000);
});

test('a text that is left empty places nothing', async ({ page }) => {
  await page.goto('/'); await saved(page);
  await type(page, { x: 60, y: 60 }, '   '); await page.getByRole('button', { name: 'Tekst toepassen', exact: true }).click();
  await expect(items(page)).toHaveCount(0);
});
