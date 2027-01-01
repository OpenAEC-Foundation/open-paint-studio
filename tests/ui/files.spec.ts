// Files with things of other software in them (docs/IFCX.md), in the browser and in the desktop app.
import { test, expect, type Page } from '@playwright/test';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

const shared = readFileSync('openaec/check/shared.ifcx');
const items = (page: Page) => page.locator('.history-item');
const tabs = (page: Page) => page.locator('.document-tab');
const toast = (page: Page) => page.locator('.toast');
const saved = (page: Page) => expect(page.getByText('Concept opgeslagen op dit apparaat', { exact: true })).toBeVisible();
async function line(page: Page, y: number) {
  await page.locator('.ribbon-tools').getByRole('button', { name: 'Lijn', exact: true }).click(); const before = await items(page).count();
  const box = (await page.getByLabel('Drawing surface', { exact: true }).boundingBox())!;
  await page.mouse.move(box.x + 60, box.y + y); await page.mouse.down(); await page.mouse.move(box.x + 300, box.y + y, { steps: 4 }); await page.mouse.up(); await expect(items(page)).toHaveCount(before + 1);
}
const pick = (page: Page, name: string, buffer: Buffer) => page.locator('input[type=file][accept^="image/"]').setInputFiles({ name, mimeType: 'application/json', buffer });
const confirm = (page: Page) => page.locator('dialog[open] .primary').click();
async function download(page: Page) {
  const event = page.waitForEvent('download'); await page.keyboard.press('Control+s');
  return readFileSync((await (await event).path())!, 'utf8');
}
const kept = (text: string) => { for (const part of ['9007199254740993123', '0.1234567890123456789012345', '"acmeField": [1, 2.0, 3]', '"a field of the file that we do not know"', '"colour": "red"']) expect(text).toContain(part); };

test('a file of other software opens as an empty canvas, and keeps everything when saving, also after a restart', async ({ page }) => {
  await page.goto('/'); await saved(page); await pick(page, 'huis.ifcx', shared);
  await expect(page.locator('dialog[open]')).toContainText('nog geen tekening van Paint'); await confirm(page);
  await expect(tabs(page).first()).toContainText('huis.ifcx'); await expect(items(page)).toHaveCount(0);
  expect(Buffer.from(await download(page)).equals(shared)).toBe(true); // nothing changed: not one byte
  await line(page, 100); const first = await download(page); kept(first); expect(JSON.parse(first).data.filter((node: { attributes?: object }) => node.attributes && 'openaec::paint::object' in node.attributes)).toHaveLength(1);
  await line(page, 200); await saved(page); await page.waitForTimeout(400); await page.reload(); await expect(items(page)).toHaveCount(2); await saved(page);
  const second = await download(page); kept(second);
  // What was saved opens again, with the drawing.
  await pick(page, 'huis 2.ifcx', Buffer.from(second)); await confirm(page); await expect(tabs(page)).toHaveCount(2); await expect(items(page)).toHaveCount(2);
  expect(await download(page)).toBe(second);
});

test('a file that cannot be read is refused', async ({ page }) => {
  await page.goto('/'); await saved(page);
  for (const text of ['', '{', '[]', '{"header": {}}']) { await pick(page, 'kapot.ifcx', Buffer.from(text)); await expect(toast(page)).toBeVisible(); await expect(page.locator('dialog[open]')).toHaveCount(0); await expect(items(page)).toHaveCount(0); await toast(page).getByLabel('Dismiss').click(); }
});

test.describe('desktop app', () => {
  const cargo = spawnSync('cargo', ['--version']).status === 0;
  test.skip(!cargo && !process.env.CI, 'Rust is not on this computer');
  const program = join('tests/saver/target/debug', process.platform === 'win32' ? 'paint-saver.exe' : 'paint-saver');
  test.beforeAll(() => { if (!existsSync(program)) { test.setTimeout(300_000); execFileSync('cargo', ['build', '--quiet', '--manifest-path', 'tests/saver/Cargo.toml']); } });

  /** The app with files of this computer. Only the dialogs are played; writing is done by the code of the desktop app. */
  async function desktop(page: Page, folder: string, launch: string[] = []) {
    mkdirSync(folder, { recursive: true });
    const allowed = new Set<string>(), dialogs: { open?: string; save?: string; asked: string[] } = { asked: [] }, queue = [...launch];
    await page.exposeFunction('native', async (command: string, args: Record<string, unknown>) => {
      const path = args.path as string;
      if (command === 'launch_file') return queue[0] ?? null;
      if (command === 'read_launch_file') { const file = queue.shift()!; allowed.add(file); return { bytes: readFileSync(file).toString('base64') }; }
      if (command === 'plugin:dialog|open') { if (dialogs.open) allowed.add(dialogs.open); return dialogs.open ?? null; }
      if (command === 'plugin:dialog|save') {
        const { defaultPath } = args.options as { defaultPath: string }; dialogs.asked.push(defaultPath);
        const chosen = dialogs.save && defaultPath === `${dialogs.save}.ifcx` ? defaultPath : dialogs.save; // a system that does not add the extension
        if (chosen) allowed.add(chosen); return chosen ?? null;
      }
      if (command === 'read_document') return allowed.has(path) ? { bytes: readFileSync(path).toString('base64') } : { refused: 'not_allowed' };
      if (command === 'save_document') {
        if (!allowed.has(path)) return { refused: { why: 'not_allowed', clash: false } };
        const ask = join(folder, 'ask.json'); writeFileSync(ask, JSON.stringify(args));
        const { status, stdout, stderr } = spawnSync(program, [ask], { encoding: 'utf8', maxBuffer: 1e9 });
        if (status !== 0 && status !== 3) throw new Error(stderr);
        return status === 3 ? { refused: JSON.parse(stdout) } : { value: JSON.parse(stdout) };
      }
      return 1;
    });
    await page.addInitScript(() => {
      const native = (window as unknown as { native(command: string, args: object): Promise<{ bytes?: string; refused?: unknown; value?: unknown } | null> }).native;
      Object.assign(window, { __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} }, __TAURI_INTERNALS__: { metadata: { currentWindow: { label: 'main' } }, transformCallback: () => 1, invoke: async (command: string, args: object = {}) => {
        const answer = await native(command, args);
        if (answer?.refused) throw answer.refused;
        if (answer?.bytes !== undefined) return Uint8Array.from(atob(answer.bytes), c => c.charCodeAt(0)).buffer;
        return answer?.value ?? answer;
      } } });
    });
    await page.goto('/'); await saved(page);
    return { dialogs, allowed };
  }
  const press = (page: Page) => page.keyboard.press('Control+s');

  test('saves in its own file without asking, and keeps what someone else saved meanwhile', async ({ page }, info) => {
    const folder = info.outputPath('files'), path = join(folder, 'huis.ifcx'); mkdirSync(folder, { recursive: true }); writeFileSync(path, shared);
    const { dialogs, allowed } = await desktop(page, folder, [path]);
    await expect(tabs(page).first()).toContainText('huis.ifcx'); await expect(toast(page)).toContainText('nog geen tekening van Paint');
    await line(page, 100); await press(page); await expect(toast(page)).toContainText('IFCX opgeslagen'); expect(dialogs.asked).toEqual([]); kept(readFileSync(path, 'utf8'));
    // Someone else adds something of their own.
    const other = readFileSync(path, 'utf8').replace(/\]\s*\}\s*$/, ', {"path":"van-een-ander","attributes":{"acme::note":"nieuw"}}]}'); writeFileSync(path, other);
    await line(page, 200); await press(page); await expect(toast(page)).toContainText('Iemand anders wijzigde dit bestand ook');
    kept(readFileSync(path, 'utf8')); expect(readFileSync(path, 'utf8')).toContain('van-een-ander');
    await toast(page).getByRole('button', { name: 'Tonen' }).click(); await expect(toast(page)).toContainText('Project geopend'); await expect(items(page)).toHaveCount(2); await expect(tabs(page)).toHaveCount(1);
    // After a restart the app may not write there by itself: the user points at it once more.
    allowed.clear(); await line(page, 260); await saved(page); await page.waitForTimeout(400); dialogs.save = path; await page.reload(); await expect(items(page)).toHaveCount(3); await expect(tabs(page).first()).toContainText('huis.ifcx');
    await press(page); await expect(toast(page)).toContainText('IFCX opgeslagen'); expect(dialogs.asked.map(name => basename(name))).toEqual(['huis.ifcx']); kept(readFileSync(path, 'utf8')); expect(readFileSync(path, 'utf8')).toContain('van-een-ander');
  });

  test('the same object changed by two people: nothing is saved, and the message says which', async ({ page }, info) => {
    const folder = info.outputPath('files'), path = join(folder, 'plan.ifcx'); mkdirSync(folder, { recursive: true });
    const { dialogs } = await desktop(page, folder); dialogs.save = path;
    await page.locator('.ribbon-tools').getByRole('button', { name: 'Tekst', exact: true }).click(); const box = (await page.getByLabel('Drawing surface', { exact: true }).boundingBox())!;
    await page.mouse.click(box.x + 100, box.y + 100); await page.keyboard.type('Zolder'); await page.keyboard.press('Control+Enter'); await expect(items(page)).toHaveCount(1);
    await press(page); await expect(toast(page)).toContainText('IFCX opgeslagen'); expect(dialogs.asked).toEqual(['Untitled.ifcx']); await expect(tabs(page).first()).toContainText('plan.ifcx');
    const theirs = readFileSync(path, 'utf8').replace('Zolder', 'Kelder'); writeFileSync(path, theirs);
    await page.mouse.click(box.x + 110, box.y + 112); await page.getByLabel('Tekstinhoud', { exact: true }).fill('Vliering'); await page.keyboard.press('Control+Enter');
    await press(page); await expect(toast(page)).toContainText('Niet opgeslagen. Iemand anders wijzigde intussen hetzelfde: Tekst “Vliering”'); expect(readFileSync(path, 'utf8')).toBe(theirs);
    dialogs.save = join(folder, 'plan van mij.ifcx'); await toast(page).getByRole('button', { name: 'Opslaan als' }).click(); await expect(tabs(page).first()).toContainText('plan van mij.ifcx');
    expect(readFileSync(dialogs.save, 'utf8')).toContain('Vliering'); expect(readFileSync(path, 'utf8')).toBe(theirs);
  });

  test('the first key after Openen counts: Ctrl+S saves and Ctrl+Shift+S asks where, with nothing of a closed window in focus', async ({ page }, info) => {
    const folder = info.outputPath('files'), path = join(folder, 'huis.ifcx'); mkdirSync(folder, { recursive: true }); writeFileSync(path, shared);
    const { dialogs } = await desktop(page, folder); dialogs.open = path;
    const hidden = () => page.evaluate(() => document.activeElement?.closest('dialog:not([open])') !== null);
    await page.keyboard.press('Control+o'); await confirm(page); await expect(tabs(page).first()).toContainText('huis.ifcx'); expect(await hidden()).toBe(false);
    await line(page, 100);
    // Opened once more: it is open already, so it comes in front; the window of the details closes by its own button.
    await page.keyboard.press('Control+o'); await confirm(page); await expect(toast(page)).toContainText('Staat al open'); expect(await hidden()).toBe(false);
    await page.keyboard.press('Control+s'); await expect(toast(page)).toContainText('IFCX opgeslagen'); expect(dialogs.asked).toEqual([]); kept(readFileSync(path, 'utf8'));
    await page.keyboard.press('Control+o'); await confirm(page); await expect(page.locator('dialog[open]')).toHaveCount(0);
    dialogs.save = join(folder, 'kopie'); await page.keyboard.press('Control+Shift+s'); await expect(tabs(page).first()).toContainText('kopie.ifcx'); expect(basename(dialogs.asked[0])).toBe('huis.ifcx');
  });

  test('a file that is open already comes in front instead of opening twice; Save as asks where', async ({ page }, info) => {
    const folder = info.outputPath('files'), path = join(folder, 'huis.ifcx'); mkdirSync(folder, { recursive: true }); writeFileSync(path, shared);
    const { dialogs } = await desktop(page, folder); dialogs.open = path;
    const open = async () => { await page.keyboard.press('Control+o'); await confirm(page); };
    await open(); await expect(tabs(page).first()).toContainText('huis.ifcx'); await line(page, 100); await open(); await expect(toast(page)).toContainText('Staat al open'); await expect(tabs(page)).toHaveCount(1); await expect(items(page)).toHaveCount(1);
    dialogs.save = join(folder, 'kopie'); await page.keyboard.press('Control+Shift+s'); await expect(tabs(page).first()).toContainText('kopie.ifcx'); kept(readFileSync(`${dialogs.save}.ifcx`, 'utf8')); expect(readFileSync(path).equals(shared)).toBe(true);
    dialogs.save = undefined; await line(page, 200); await page.keyboard.press('Control+Shift+s'); await page.waitForTimeout(300); await expect(page.locator('.tab-dot, .document-tab.unsaved, [title*="iet opgeslagen"]').first()).toBeAttached();
  });
});
