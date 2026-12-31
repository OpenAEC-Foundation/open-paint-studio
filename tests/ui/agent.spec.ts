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
type Mock = { calls: Call[]; handlers: Record<string, number>; info: unknown };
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
          case 'agent_info': return mock.info;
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
  await page.goto('/'); await saved(page);
  await expect(page.locator('.ai-status')).toHaveCount(0);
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
