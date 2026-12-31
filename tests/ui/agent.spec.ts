// AI assistants in the open desktop app (issue #22 part 4, src/paintAgent.ts). The backend (src-tauri/src/openaec_agent.rs)
// is played in the page: it sends `agent-command` events and records the answers; no Rust is needed.
import { test, expect, type Page } from '@playwright/test';
import { createCanvas } from '@napi-rs/canvas';
import { drawingIfcx } from '../../shared/ifcx';
import { newDocument } from '../../shared/document';

const saved = (page: Page) => expect(page.getByText('Concept opgeslagen op dit apparaat', { exact: true })).toBeVisible();
const items = (page: Page) => page.locator('.history-item');
const tabs = (page: Page) => page.locator('.document-tab');
const aiButton = (page: Page) => page.locator('.statusbar').getByRole('button', { name: 'Verbinden met AI', exact: true });
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Verbinden met AI' });
const background = (page: Page) => page.locator('.paint-ribbon select[aria-label="Achtergrond"]');

type Call = { command: string; args: Record<string, unknown> };
type Mock = { calls: Call[]; handlers: Record<string, number>; info: unknown; infoFail?: string; settingsFail?: string; settingsDelay?: number };
const info = (launcher = false) => ({ settings: { allow: true, whenAppClosed: 'launch', readFolder: '', writeFolder: '' }, launcher, connect: 'paint-cli connect', json: '{"mcpServers": {}}' });

/** The desktop app, with the link for assistants answered in the page itself. */
async function desktop(page: Page, start: Partial<Mock> = {}) {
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
          case 'agent_info': if (mock.infoFail) throw mock.infoFail; return mock.info;
          case 'agent_settings': if (mock.settingsDelay) await new Promise(resolve => setTimeout(resolve, mock.settingsDelay)); if (mock.settingsFail) throw mock.settingsFail; return null;
          case 'launch_file': return null;
          case 'huisstijl_status': case 'huisstijl_logo': return null;
          default: return null;
        }
      } } });
  }, { calls: [], handlers: {}, info: info(), ...start });
  await page.goto('/'); await saved(page);
  await expect.poll(() => commands(page)).toContain('agent_start');
}
const mock = <T>(page: Page, look: (state: Mock) => T) => page.evaluate(`(${look.toString()})(window.agentMock)`) as Promise<T>;
const commands = (page: Page) => mock(page, state => state.calls.map(call => call.command));
const argsOf = (page: Page, command: string) => page.evaluate(name => (window as unknown as { agentMock: Mock }).agentMock.calls.filter(call => call.command === name).map(call => call.args), command);

/** An assistant gives a command, as the backend sends it. */
let tickets = 0;
async function send(page: Page, command: string, params: Record<string, unknown> = {}) {
  const ticket = ++tickets;
  await page.evaluate(([ticket, command, params]) => {
    const { agentMock, agentCallbacks } = window as unknown as { agentMock: Mock; agentCallbacks: Record<number, (event: unknown) => void> };
    agentCallbacks[agentMock.handlers['agent-command']]({ event: 'agent-command', id: 1, payload: { ticket, command, params } });
  }, [ticket, command, params] as const);
  return ticket;
}
/** The answer to a ticket, once it came. */
async function reply(page: Page, ticket: number) {
  await expect.poll(async () => (await argsOf(page, 'agent_reply')).some(args => args.ticket === ticket)).toBe(true);
  return (await argsOf(page, 'agent_reply')).find(args => args.ticket === ticket) as { ticket: number; ok: unknown; error: string | null };
}
const ask = async (page: Page, command: string, params: Record<string, unknown> = {}) => reply(page, await send(page, command, params));
const rectangle = { kind: 'rectangle', from: { x: 10, y: 10 }, to: { x: 120, y: 90 } };

async function line(page: Page, y: number) {
  await page.locator('.ribbon-tools').getByRole('button', { name: 'Lijn', exact: true }).click(); const before = await items(page).count();
  const box = (await page.getByLabel('Drawing surface', { exact: true }).boundingBox())!;
  await page.mouse.move(box.x + 60, box.y + y); await page.mouse.down(); await page.mouse.move(box.x + 300, box.y + y, { steps: 4 }); await page.mouse.up(); await expect(items(page)).toHaveCount(before + 1);
}

test('in the browser there is no AI button and no link', async ({ page }) => {
  const requests: string[] = [], said: string[] = [];
  page.on('request', request => requests.push(request.url())); page.on('console', message => said.push(message.text()));
  await page.goto('/'); await saved(page);
  await expect(page.locator('.ai-status')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Verbinden met AI' })).toHaveCount(0);
  await page.waitForTimeout(500);
  // Nothing of the link is asked for (the window of AI is not even loaded, nothing goes elsewhere), and nothing is said about it.
  const here = new URL(page.url()).origin;
  expect(requests.filter(url => /AiDialog/.test(url) || (!url.startsWith(here) && !/^(data|blob):/.test(url)))).toEqual([]);
  expect(said.filter(text => /\bAI\b|agent|assistant/i.test(text))).toEqual([]);
});

test.describe('desktop app', () => {
  test('a command of an assistant is one step to undo, and the AI sign shows it', async ({ page }) => {
    await desktop(page);
    await expect(aiButton(page)).toBeVisible();
    const answer = await ask(page, 'canvas.background', { color: '#ff0000' });
    expect(answer).toEqual({ ticket: answer.ticket, ok: null, error: null });
    await expect(page.locator('.ai-sign')).toHaveText('AI: canvas.background');
    await expect(background(page)).toHaveValue('#ff0000');
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(background(page)).toHaveValue('#ffffff');
    await expect(page.locator('.ai-sign')).toBeHidden({ timeout: 6000 });
  });

  test('while the person answers a question an assistant is refused, and nothing changes', async ({ page }) => {
    await desktop(page); await line(page, 100);
    await page.locator('.home-ribbon summary').filter({ hasText: 'Canvas' }).click(); await page.locator('.ribbon-menu[open] .ribbon-menu-panel').getByRole('button', { name: 'Canvas wissen', exact: true }).click();
    await expect(page.locator('dialog[open]')).toBeVisible();
    const answer = await ask(page, 'canvas.clear');
    expect(answer.error).toMatch(/answering a question/);
    await page.locator('dialog[open]').getByRole('button', { name: 'Annuleren', exact: true }).click();
    await expect(items(page)).toHaveCount(1);
  });

  test('while the person draws an assistant waits, and goes on after it', async ({ page }) => {
    await desktop(page);
    await page.locator('.ribbon-tools').getByRole('button', { name: 'Lijn', exact: true }).click();
    const box = (await page.getByLabel('Drawing surface', { exact: true }).boundingBox())!;
    await page.mouse.move(box.x + 60, box.y + 80); await page.mouse.down(); await page.mouse.move(box.x + 300, box.y + 80, { steps: 4 });
    const ticket = await send(page, 'canvas.background', { color: '#00ff00' });
    await page.waitForTimeout(500);
    expect((await argsOf(page, 'agent_reply')).some(args => args.ticket === ticket)).toBe(false);
    await page.mouse.up();
    expect((await reply(page, ticket)).error).toBeNull();
    await expect(items(page)).toHaveCount(1);
    await expect(background(page)).toHaveValue('#00ff00');
  });

  test('file.close with unsaved work is an error for an assistant, not a question to the person', async ({ page }) => {
    await desktop(page);
    expect((await ask(page, 'file.new', { name: 'Van de assistent' })).error).toBeNull(); await expect(tabs(page)).toHaveCount(2);
    expect((await ask(page, 'draw.shapes', { shapes: [rectangle] })).error).toBeNull(); await expect(items(page)).toHaveCount(1);
    const answer = await ask(page, 'file.close');
    expect(answer.error).toBe('The drawing has unsaved changes. Save it first, or pass discard: true.');
    await expect(page.locator('dialog[open]')).toHaveCount(0); await expect(items(page)).toHaveCount(1);
    expect((await ask(page, 'file.close', { discard: true })).error).toBeNull();
    await expect(tabs(page)).toHaveCount(1);
  });

  test('what is the person\'s an assistant cannot close, also with discard, nor take back', async ({ page }) => {
    await desktop(page); await line(page, 100);
    for (const params of [{}, { discard: true }]) expect((await ask(page, 'file.close', params)).error).toMatch(/is the person's.*ask the person to close it/);
    await expect(page.locator('dialog[open]')).toHaveCount(0); await expect(items(page)).toHaveCount(1);
    expect((await ask(page, 'edit.undo')).error).toMatch(/is the person's, so an assistant cannot take it back/);
    await expect(items(page)).toHaveCount(1);
    // Its own step it may take back and do again, not the person's before it.
    expect((await ask(page, 'draw.shapes', { shapes: [rectangle] })).error).toBeNull(); await expect(items(page)).toHaveCount(2);
    expect((await ask(page, 'edit.undo')).error).toBeNull(); await expect(items(page)).toHaveCount(1);
    expect((await ask(page, 'edit.redo')).error).toBeNull(); await expect(items(page)).toHaveCount(2);
    expect((await ask(page, 'edit.undo')).error).toBeNull();
    expect((await ask(page, 'edit.undo')).error).toMatch(/is the person's/);
    // Once the person undoes it, doing it again is theirs too.
    await page.getByRole('button', { name: 'Undo', exact: true }).click(); await expect(items(page)).toHaveCount(0);
    expect((await ask(page, 'edit.redo')).error).toMatch(/is the person's, so an assistant cannot do it/);
  });

  test('a network path of an assistant is refused before anything reads it', async ({ page }) => {
    await desktop(page);
    for (const path of ['\\\\attacker\\share\\plan.ifcx', '//attacker/share/plan.ifcx', '\\\\?\\UNC\\attacker\\share\\plan.ifcx']) expect((await ask(page, 'file.open', { path })).error).toMatch(/network or device path/);
    expect((await ask(page, 'file.export', { path: '\\\\attacker\\share\\plan.png', format: 'png' })).error).toMatch(/network or device path/);
    expect((await ask(page, 'document.continue', { path: '\\\\attacker\\share\\plan.ifcx', chosen: true })).error).toMatch(/network or device path/);
    expect((await commands(page)).filter(command => /^(host_read|host_write|document_read|document_save)$/.test(command))).toEqual([]);
  });

  test('errors of the session come back in English, also with the app in Dutch', async ({ page }) => {
    await desktop(page);
    expect((await ask(page, 'edit.undo')).error).toBe('There is nothing to take back.');
    expect((await ask(page, 'document.select', { index: 3 })).error).toMatch(/^There is no tab 3/);
    expect((await ask(page, 'file.save')).error).toMatch(/^path is needed/);
  });

  test('document.continue with work of an assistant without a window opens it in a tab, unsaved', async ({ page }) => {
    await desktop(page); await line(page, 100);
    const drawing = newDocument(400, 300, 'Van de assistent');
    drawing.operations = [{ type: 'rectangle', from: { x: 10, y: 10 }, to: { x: 200, y: 100 }, color: '#1b3a5c', size: 4, opacity: 1, filled: false }];
    const now = JSON.stringify(drawingIfcx(drawing, `data:image/png;base64,${createCanvas(400, 300).toBuffer('image/png').toString('base64')}`));
    const answer = await ask(page, 'document.continue', { path: null, chosen: false, now, saved: '', unsaved: true, undo: [], redo: [] });
    expect(answer.error).toBeNull();
    await expect(tabs(page)).toHaveCount(2);
    await expect(page.locator('.document-tab.active')).toContainText('Van de assistent');
    await expect(page.locator('.document-tab.active .tab-dot')).toBeVisible();
    await expect(items(page)).toHaveCount(1);
  });

  test('document.continue of a drawing that was made empty, with its file: the tab says it is not saved', async ({ page }) => {
    await desktop(page);
    const now = JSON.stringify(drawingIfcx(newDocument(400, 300, 'Leeg'), `data:image/png;base64,${createCanvas(400, 300).toBuffer('image/png').toString('base64')}`));
    expect((await ask(page, 'document.continue', { path: 'C:\\Werk\\leeg.ifcx', chosen: true, now, saved: 'what was saved', unsaved: true, undo: [], redo: [] })).error).toBeNull();
    await expect(page.locator('.document-tab.active')).toContainText('leeg.ifcx');
    await expect(page.locator('.document-tab.active .tab-dot')).toBeVisible();
    const inspect = (await ask(page, 'document.inspect')).ok as { unsaved: boolean; path: string };
    expect(inspect).toMatchObject({ unsaved: true, path: 'C:\\Werk\\leeg.ifcx' });
    await expect.poll(async () => (await argsOf(page, 'agent_front')).at(-1)).toEqual({ front: { path: 'C:\\Werk\\leeg.ifcx', chosen: false, elsewhere: false, unsaved: true, kept: false } });
    // chosen counted only for a file the person chose in this app: this one they did not.
    expect((await ask(page, 'file.close')).error).toMatch(/unsaved changes/);
  });

  test('which drawing is in front goes to the backend when it changes', async ({ page }) => {
    await desktop(page);
    await expect.poll(async () => (await argsOf(page, 'agent_front')).at(-1)).toEqual({ front: { path: null, chosen: false, elsewhere: false, unsaved: false, kept: false } });
    await line(page, 100);
    await expect.poll(async () => (await argsOf(page, 'agent_front')).at(-1)).toEqual({ front: { path: null, chosen: false, elsewhere: false, unsaved: true, kept: false } });
    const sent = (await argsOf(page, 'agent_front')).length;
    await page.getByRole('button', { name: 'Undo', exact: true }).click(); await page.getByRole('button', { name: 'Redo', exact: true }).click();
    await expect.poll(async () => (await argsOf(page, 'agent_front')).length).toBe(sent + 2); // unsaved, saved, unsaved: once each
  });

  test('Verbinden met AI: the line to copy, and what the person chooses is saved', async ({ page }) => {
    await desktop(page);
    await aiButton(page).click(); await expect(dialog(page)).toBeVisible();
    await expect(dialog(page)).toContainText('Koppel jezelf aan Open Paint Studio. Voer dit uit: paint-cli connect');
    await expect(dialog(page).getByText('Documenten').first()).toBeVisible();
    // The box follows what is saved, a moment after the click: uncheck() would look too early.
    const allow = dialog(page).getByLabel('AI-assistenten mogen Paint gebruiken');
    await allow.click(); await expect(allow).not.toBeChecked();
    await expect.poll(async () => (await argsOf(page, 'agent_settings')).at(-1)).toEqual({ settings: { allow: false, whenAppClosed: 'launch', readFolder: '', writeFolder: '' } });
    await dialog(page).getByLabel('Als Paint dicht is').selectOption('headless');
    await expect.poll(async () => (await argsOf(page, 'agent_settings')).at(-1)).toEqual({ settings: { allow: false, whenAppClosed: 'headless', readFolder: '', writeFolder: '' } });
    await page.keyboard.press('Escape'); await expect(dialog(page)).toHaveCount(0);
    // The focus goes back to the AI button, as with the other windows; opened again, it starts at the first field.
    await expect(aiButton(page)).toBeFocused();
    await page.keyboard.press('Enter'); await expect(dialog(page)).toBeVisible();
    await expect(dialog(page).getByLabel('AI-assistenten mogen Paint gebruiken')).toBeFocused();
  });

  test('Verbinden met AI: a choice shows at once; one made while saving is saved after it; a failed save puts back what is saved', async ({ page }) => {
    await desktop(page, { settingsDelay: 600 });
    await aiButton(page).click();
    const allow = dialog(page).getByLabel('AI-assistenten mogen Paint gebruiken'), closed = dialog(page).getByLabel('Als Paint dicht is');
    await allow.click(); await expect(allow).not.toBeChecked();
    await closed.selectOption('headless'); await expect(closed).toHaveValue('headless');
    await expect.poll(async () => (await argsOf(page, 'agent_settings')).at(-1), { timeout: 5000 }).toEqual({ settings: { allow: false, whenAppClosed: 'headless', readFolder: '', writeFolder: '' } });
    expect((await argsOf(page, 'agent_settings')).length).toBe(2);
    await page.waitForTimeout(800); // until that save is done
    await page.evaluate(() => { (window as unknown as { agentMock: Mock }).agentMock.settingsFail = 'The disk is full.'; });
    await allow.click(); await expect(allow).toBeChecked();
    await expect(dialog(page).getByRole('alert')).toContainText('Niet opgeslagen: The disk is full.');
    await expect(allow).not.toBeChecked(); await expect(closed).toHaveValue('headless');
  });

  test('Verbinden met AI: what assistants did, and the way back to Documenten', async ({ page }) => {
    await desktop(page, { info: { ...info(), settings: { ...info().settings, readFolder: 'D:\\Tekeningen' } } });
    await ask(page, 'canvas.background', { color: '#ff0000' });
    await ask(page, 'file.open', { path: '//attacker/share/plan.ifcx' });
    await aiButton(page).click();
    const recent = dialog(page).getByRole('region', { name: 'Laatste acties van assistenten' });
    await expect(recent.locator('li')).toHaveCount(2);
    await expect(recent.locator('li').first()).toContainText('file.open //attacker/share/plan.ifcx · geweigerd');
    await expect(recent.locator('li').nth(1)).toContainText('canvas.background');
    // The time as the app speaks: 24 h, without seconds.
    await expect(recent.locator('time').first()).toHaveText(/^\d\d:\d\d$/);
    await expect(dialog(page)).toContainText('D:\\Tekeningen');
    await dialog(page).getByRole('button', { name: 'Terug naar Documenten' }).click();
    await expect.poll(async () => (await argsOf(page, 'agent_settings')).at(-1)).toEqual({ settings: { allow: true, whenAppClosed: 'launch', readFolder: '', writeFolder: '' } });
    await expect(dialog(page).getByRole('button', { name: 'Terug naar Documenten' })).toHaveCount(0);
  });

  test('Verbinden met AI: when the launcher decides, nothing can be changed and it says why', async ({ page }) => {
    await desktop(page, { info: info(true) });
    await aiButton(page).click();
    await expect(dialog(page)).toContainText('De OpenAEC-launcher beslist dit.');
    await expect(dialog(page).getByLabel('AI-assistenten mogen Paint gebruiken')).toBeDisabled();
    await expect(dialog(page).getByLabel('Als Paint dicht is')).toBeDisabled();
    for (const button of await dialog(page).getByRole('button', { name: 'Kiezen…' }).all()) await expect(button).toBeDisabled();
    await expect(dialog(page).getByRole('button', { name: /Kopiëren/ }).first()).toBeEnabled();
  });
});

/** An assistant gives a command and the person clicks at the same moment: both in one turn of the page. */
async function sendAndClick(page: Page, command: string, params: Record<string, unknown>, selector: string) {
  const ticket = ++tickets;
  await page.evaluate(([ticket, command, params, selector]) => {
    const { agentMock, agentCallbacks } = window as unknown as { agentMock: Mock; agentCallbacks: Record<number, (event: unknown) => void> };
    agentCallbacks[agentMock.handlers['agent-command']]({ event: 'agent-command', id: 1, payload: { ticket, command, params } });
    (document.querySelector(selector as string) as HTMLElement).click();
  }, [ticket, command, params, selector] as const);
  return ticket;
}
const answered = async (page: Page, ticket: number) => (await argsOf(page, 'agent_reply')).some(args => args.ticket === ticket);
const surfaceBox = async (page: Page) => (await page.getByLabel('Drawing surface', { exact: true }).boundingBox())!;
const square = (x: number) => ({ kind: 'rectangle', from: { x, y: 500 }, to: { x: x + 30, y: 530 }, color: '#1b3a5c', size: 4 });
/** The window is asked to close, as Tauri does when the person clicks the cross. */
const closeWindow = (page: Page) => page.evaluate(() => {
  const { agentMock, agentCallbacks } = window as unknown as { agentMock: Mock; agentCallbacks: Record<number, (event: unknown) => void> };
  agentCallbacks[agentMock.handlers['tauri://close-requested']]({ event: 'tauri://close-requested', id: 2, payload: null });
});
const destroyed = async (page: Page) => (await commands(page)).includes('plugin:window|destroy');


test.describe('the person stays in charge', () => {
  test('while the person drags an object an assistant waits; the object lands where the person put it', async ({ page }) => {
    await desktop(page);
    expect((await ask(page, 'draw.shapes', { shapes: [{ kind: 'rectangle', from: { x: 100, y: 100 }, to: { x: 400, y: 300 }, color: '#1b3a5c', filled: true }] })).error).toBeNull();
    const left = async () => (await ask(page, 'object.list')).ok as { objects: { bounds: { x: number } }[] };
    const before = (await left()).objects[0].bounds.x;
    await page.locator('.ribbon-tools').getByRole('button', { name: 'Objecten selecteren', exact: true }).click();
    const box = await surfaceBox(page), scale = box.width / 1200;
    await page.mouse.move(box.x + 250 * scale, box.y + 200 * scale); await page.mouse.down(); await page.mouse.move(box.x + 250 * scale + 60, box.y + 200 * scale, { steps: 4 });
    const ticket = await send(page, 'draw.shapes', { shapes: [square(700)] });
    await page.waitForTimeout(500); expect(await answered(page, ticket)).toBe(false);
    await page.mouse.move(box.x + 250 * scale + 120, box.y + 200 * scale, { steps: 4 }); await page.mouse.up();
    expect((await reply(page, ticket)).error).toBeNull();
    await expect(items(page)).toHaveCount(2);
    const moved = (await left()).objects[0].bounds.x;
    expect(Math.abs(moved - before - 120 / scale)).toBeLessThan(3);
    // Undo: first the shape of the assistant, then the move of the person.
    await page.getByRole('button', { name: 'Undo', exact: true }).click(); await expect(items(page)).toHaveCount(1);
    expect((await left()).objects[0].bounds.x).toBeCloseTo(moved, 0);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect.poll(async () => (await left()).objects[0].bounds.x).toBeCloseTo(before, 0);
  });

  test('while the person types a text an assistant does not take the field away', async ({ page }) => {
    await desktop(page);
    await page.getByRole('button', { name: 'Tekst', exact: true }).click(); await page.getByLabel('Drawing surface', { exact: true }).click({ position: { x: 80, y: 80 } });
    const field = page.getByLabel('Tekstinhoud', { exact: true });
    await page.keyboard.type('Hallo');
    const ticket = await send(page, 'canvas.background', { color: '#00ff00' });
    await page.waitForTimeout(500);
    await page.keyboard.type(' brec');
    await expect(page.getByLabel('Drawing surface', { exact: true })).toHaveClass(/tool-text/);
    await expect(field).toHaveValue('Hallo brec');
    await page.keyboard.press('Control+Enter'); await expect(items(page).last()).toContainText('Tekst');
    expect((await reply(page, ticket)).error).toBeNull();
  });

  test('with a window of the person open an assistant goes on, and the window stays as it was', async ({ page }) => {
    await desktop(page);
    await page.locator('.document-bar').getByRole('button', { name: 'Nieuw canvas' }).click();
    const name = page.getByRole('dialog', { name: 'Nieuw canvas' }).getByLabel('Naam');
    await expect(name).toBeFocused(); await page.keyboard.type(' plan');
    expect((await ask(page, 'draw.shapes', { shapes: [square(100)] })).error).toBeNull();
    await expect(items(page)).toHaveCount(1);
    await expect(name).toBeFocused(); await expect(name).toHaveValue('Untitled 2 plan');
    await page.keyboard.press('Escape'); await expect(page.locator('dialog[open]')).toHaveCount(0); await expect(tabs(page)).toHaveCount(1);
  });

  test('a fill that is still being worked out comes first, then the assistant, each one step', async ({ page }) => {
    await desktop(page);
    // A drawing that takes the fill a while: an outline and many strokes inside it.
    const strokes = Array.from({ length: 49 }, (_, n) => ({ kind: 'brush', points: Array.from({ length: 400 }, (_, i) => ({ x: 120 + (i * 37 + n * 13) % 760, y: 120 + ((i * 53 + n * 29) % 560) })), color: '#0e7c66', size: 1 }));
    expect((await ask(page, 'draw.shapes', { shapes: [{ kind: 'rectangle', from: { x: 100, y: 100 }, to: { x: 900, y: 700 }, color: '#1b3a5c', size: 6 }, ...strokes] })).error).toBeNull();
    await page.locator('.ribbon-tools').getByRole('button', { name: 'Vullen', exact: true }).click();
    const box = await surfaceBox(page);
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    const ticket = await send(page, 'draw.shapes', { shapes: [square(950)] });
    expect((await reply(page, ticket)).error).toBeNull();
    // The list shows the objects by layer (a fill goes under its outline); Undo shows the order: first the assistant, then the fill.
    await expect(items(page)).toHaveCount(52); await expect(items(page).filter({ hasText: 'Vullen' })).toHaveCount(1);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(items(page)).toHaveCount(51); await expect(items(page).filter({ hasText: 'Vullen' })).toHaveCount(1);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(items(page)).toHaveCount(50); await expect(items(page).filter({ hasText: 'Vullen' })).toHaveCount(0);
  });

  test('an assistant and the Undo of the person at the same moment: each is one whole step', async ({ page }) => {
    await desktop(page); await line(page, 100);
    const ticket = await sendAndClick(page, 'canvas.background', { color: '#ff0000' }, '.titlebar button[aria-label="Undo"], button[aria-label="Undo"]');
    expect((await reply(page, ticket)).error).toBeNull();
    await page.waitForTimeout(300);
    const [count, color] = [await items(page).count(), await background(page).inputValue()];
    // Either the Undo came first (the line is gone, the background red) or the assistant (the line is there, its red undone).
    expect([[0, '#ff0000'], [1, '#ffffff']]).toContainEqual([count, color]);
    const redo = page.getByRole('button', { name: 'Redo', exact: true });
    if (count === 1) { await redo.click(); await expect(items(page)).toHaveCount(1); await expect(background(page)).toHaveValue('#ff0000'); }
    // The step of the assistant after the Undo of the person took the line out of Redo, as a step of the person would.
    else await expect(redo).toBeDisabled();
  });

  test('with two tabs an assistant works on the one in front, and the other stays as it was', async ({ page }) => {
    await desktop(page); await line(page, 100);
    await page.locator('.document-bar').getByRole('button', { name: 'Nieuw canvas' }).click();
    await page.getByRole('dialog', { name: 'Nieuw canvas' }).getByRole('button', { name: 'Canvas maken', exact: true }).click();
    await expect(tabs(page)).toHaveCount(2); await expect(items(page)).toHaveCount(0);
    expect((await ask(page, 'draw.shapes', { shapes: [square(100)] })).error).toBeNull();
    await expect(items(page)).toHaveCount(1);
    // The person goes to the first tab while an assistant gives a command: it lands in one tab only, in front when it ran.
    const ticket = await sendAndClick(page, 'canvas.background', { color: '#ff0000' }, '.document-tab:first-child .tab-select');
    expect((await reply(page, ticket)).error).toBeNull();
    await expect(page.locator('.document-tab').first()).toHaveClass(/active/);
    const first = await background(page).inputValue(); await expect(items(page)).toHaveCount(1);
    await tabs(page).nth(1).click(); const second = await background(page).inputValue(); await expect(items(page)).toHaveCount(1);
    expect([first, second].sort()).toEqual(['#ff0000', '#ffffff']);
  });

  test('a hand-over into a tab with changes of the person goes apart, in a tab "(assistent)", and a lasting message says so', async ({ page }) => {
    await desktop(page);
    const work = (name: string, shapes: number) => { const drawing = newDocument(400, 300, name); drawing.operations = Array.from({ length: shapes }, (_, n) => ({ type: 'rectangle' as const, from: { x: 10 + 20 * n, y: 10 }, to: { x: 30 + 20 * n, y: 40 }, color: '#1b3a5c', size: 4, opacity: 1, filled: false })); return JSON.stringify(drawingIfcx(drawing, `data:image/png;base64,${createCanvas(400, 300).toBuffer('image/png').toString('base64')}`)); };
    expect((await ask(page, 'document.continue', { path: 'C:\\Werk\\plan.ifcx', chosen: true, now: work('plan', 1), saved: 'what was saved', unsaved: true, undo: [], redo: [] })).error).toBeNull();
    await expect(tabs(page)).toHaveCount(1); await expect(page.locator('.document-tab.active')).toContainText('plan.ifcx');
    // The person works on in it.
    await line(page, 200); await expect(items(page)).toHaveCount(2);
    const answer = await ask(page, 'document.continue', { path: 'C:\\Werk\\plan.ifcx', chosen: true, now: work('plan', 3), saved: 'what was saved', unsaved: true, undo: [], redo: [] });
    expect(answer.error).toBeNull();
    await expect(tabs(page)).toHaveCount(2);
    await expect(page.locator('.document-tab.active')).toContainText('plan (assistent)'); await expect(items(page)).toHaveCount(3);
    const lasting = page.locator('.toast.lasting');
    await expect(lasting).toContainText('Zijn werk staat in een eigen tabblad, zonder bestand: plan (assistent)');
    // It covers no control: over the lower edge of the canvas, above the status bar, beside the inspector.
    const box = (await lasting.boundingBox())!, below = async (selector: string) => (await page.locator(selector).boundingBox())!;
    const [canvas, status, inspector] = await Promise.all(['.canvas-workspace', '.statusbar', '.inspector'].map(below));
    expect(box.y).toBeGreaterThan(canvas.y); expect(box.y + box.height).toBeLessThanOrEqual(status.y);
    expect(box.x).toBeGreaterThanOrEqual(canvas.x); expect(box.x + box.width).toBeLessThanOrEqual(inspector.x);
    // The tab of the person is as they left it.
    await tabs(page).first().locator('.tab-select').click(); await expect(items(page)).toHaveCount(2);
    // It stays until the person closes it.
    await page.waitForTimeout(6000); await expect(lasting).toBeVisible();
    await lasting.getByRole('button', { name: 'Dismiss' }).click(); await expect(lasting).toHaveCount(0);
  });

  test('a hand-over with 20 drawings open is refused, the assistant keeps the work, and a lasting message says so', async ({ page }) => {
    await desktop(page); await line(page, 100);
    for (let n = 1; n < 20; n++) expect((await ask(page, 'file.new', { name: `Tekening ${n}` })).error).toBeNull();
    await expect(tabs(page)).toHaveCount(20); await line(page, 120); // no tab is new and untouched
    const drawing = newDocument(400, 300, 'Van de assistent');
    drawing.operations = [{ type: 'rectangle', from: { x: 10, y: 10 }, to: { x: 200, y: 100 }, color: '#1b3a5c', size: 4, opacity: 1, filled: false }];
    const now = JSON.stringify(drawingIfcx(drawing, `data:image/png;base64,${createCanvas(400, 300).toBuffer('image/png').toString('base64')}`));
    const answer = await ask(page, 'document.continue', { path: null, chosen: false, now, saved: '', unsaved: true, undo: [], redo: [] });
    expect(answer.error).toMatch(/20 drawings open/);
    await expect(tabs(page)).toHaveCount(20);
    await expect(page.locator('.toast.lasting')).toContainText('Een AI-assistent kon zijn werk niet overdragen');
  });

  test('20 commands quickly in a row: each answered in order, each one step', async ({ page }) => {
    await desktop(page);
    const first = tickets + 1;
    await page.evaluate(([first, shapes]) => {
      const { agentMock, agentCallbacks } = window as unknown as { agentMock: Mock; agentCallbacks: Record<number, (event: unknown) => void> };
      shapes.forEach((shape, n) => agentCallbacks[agentMock.handlers['agent-command']]({ event: 'agent-command', id: 1, payload: { ticket: first + n, command: 'draw.shapes', params: { shapes: [shape] } } }));
    }, [first, Array.from({ length: 20 }, (_, n) => square(40 * n + 10))] as const);
    tickets += 20;
    await expect.poll(async () => (await argsOf(page, 'agent_reply')).length, { timeout: 20_000 }).toBe(20);
    const replies = await argsOf(page, 'agent_reply');
    expect(replies.map(args => args.ticket)).toEqual(Array.from({ length: 20 }, (_, n) => first + n));
    expect(replies.every(args => args.error === null)).toBe(true);
    await expect(items(page)).toHaveCount(20);
    await page.keyboard.press('Control+z'); await expect(items(page)).toHaveCount(19);
  });

  test('every command gets an answer: unknown, wrong, refused or failing', async ({ page }) => {
    await desktop(page);
    for (const [command, params] of [['no.such.command', {}], ['draw.shapes', { shapes: [] }], ['draw.shapes', { shapes: [{ kind: 'star' }] }], ['canvas.background', { color: 12 }], ['image.crop', { x: 0, y: 0, width: 0, height: 0 }], ['document.select', { index: -1 }], ['file.open', { path: 42 }], ['edit.redo', {}]] as const) {
      const answer = await ask(page, command, params);
      expect(answer.error, `${command} ${JSON.stringify(params)}`).toEqual(expect.any(String));
      expect(answer.ok, command).toBeNull();
    }
    // And Paint still listens.
    expect((await ask(page, 'canvas.background', { color: '#00ff00' })).error).toBeNull();
    await expect(items(page)).toHaveCount(0); await expect(background(page)).toHaveValue('#00ff00');
  });

  test('closing the window while an assistant works waits for its answer, at most 5 s', async ({ page }) => {
    await desktop(page);
    // It finishes: the answer goes back first, then the window closes.
    await page.locator('.ribbon-tools').getByRole('button', { name: 'Lijn', exact: true }).click();
    const box = await surfaceBox(page);
    await page.mouse.move(box.x + 60, box.y + 80); await page.mouse.down(); await page.mouse.move(box.x + 300, box.y + 80, { steps: 4 });
    await send(page, 'canvas.background', { color: '#00ff00' });
    await closeWindow(page); await page.waitForTimeout(800);
    expect(await destroyed(page)).toBe(false);
    await page.mouse.up();
    await expect.poll(() => destroyed(page)).toBe(true);
    const order = await commands(page);
    expect(order.indexOf('agent_reply')).toBeLessThan(order.indexOf('plugin:window|destroy'));
  });

  test('closing the window while an assistant waits for the person: it closes after 5 s', async ({ page }) => {
    await desktop(page);
    await page.locator('.ribbon-tools').getByRole('button', { name: 'Lijn', exact: true }).click();
    const box = await surfaceBox(page);
    await page.mouse.move(box.x + 60, box.y + 80); await page.mouse.down(); await page.mouse.move(box.x + 300, box.y + 80, { steps: 4 });
    await send(page, 'canvas.background', { color: '#00ff00' });
    const start = Date.now(); await closeWindow(page);
    await page.waitForTimeout(4000); expect(await destroyed(page)).toBe(false);
    await expect.poll(() => destroyed(page), { intervals: [100], timeout: 3000 }).toBe(true);
    expect(Date.now() - start).toBeLessThan(6000);
    await page.mouse.up();
  });
});
