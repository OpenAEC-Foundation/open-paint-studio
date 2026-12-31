// The screen and the list of commands belong together (openaec/GIDS.md 2a): what the screen gives is in
// src/module/commands.json, what needs the open app is carried out by it, and check_buttons.py of the Blueprint agrees.
// `pnpm test:wiring` runs this file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const commands = JSON.parse(readFileSync(join(root, 'src/module/commands.json'), 'utf8')) as { id: string; needsApp?: boolean }[];
const known = new Set(commands.map(command => command.id));

/** The source of the screen, as check_buttons.py reads it: not the kit of the Blueprint, not tests. */
function sources(folder = join(root, 'src')): { name: string; text: string }[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return entry.name === 'openaec-kit' ? [] : sources(path);
    if (!/\.(ts|tsx|js|jsx)$/.test(entry.name) || /\.(test|spec|stories)\.|\.d\.ts$/.test(entry.name)) return [];
    return [{ name: path.slice(root.length).replaceAll('\\', '/'), text: readFileSync(path, 'utf8') }];
  });
}
const ids = (pattern: RegExp) => sources().flatMap(({ name, text }) => [...text.matchAll(pattern)].map(match => ({ name, id: match[1] })));
const ID = String.raw`["'\`]([a-z][A-Za-z0-9]*\.[a-z][A-Za-z0-9]*)["'\`]`;

test('every command the screen gives or carries out is in commands.json', () => {
  const unknown = ids(new RegExp(String.raw`\b(?:runCommand|execute|onCommand)\s*\(\s*${ID}`, 'g')).filter(({ id }) => !known.has(id));
  assert.deepEqual(unknown, []);
});

test('every command that needs the open app is carried out by it (onCommand)', () => {
  const handled = new Set(ids(new RegExp(String.raw`\bonCommand\(\s*${ID}`, 'g')).map(({ id }) => id));
  // As in check_buttons.py: the session itself does these two.
  const missing = commands.filter(command => command.needsApp && !handled.has(command.id) && !['app.screenshot', 'document.select'].includes(command.id)).map(command => command.id);
  assert.deepEqual(missing, []);
});

test('the link for AI assistants carries out app.folders and app.screenshot (src/paintAgent.ts), as the kit does in startAgent', () => {
  const agent = sources().find(({ name }) => name === 'src/paintAgent.ts')!.text;
  for (const id of ['app.folders', 'app.screenshot']) assert.match(agent, new RegExp(String.raw`\bonCommand\(\s*'${id.replace('.', '\\.')}'`), id);
});

/** Python 3, wherever it is: PYTHON, the usual names, or the folder the installer of python.org uses on Windows. */
function python(): string[] | null {
  const local = process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Programs', 'Python') : '';
  let installed: string[] = [];
  try { installed = local ? readdirSync(local).filter(name => /^Python3\d+$/.test(name)).sort().reverse().map(name => join(local, name, 'python.exe')) : []; } catch { /* not there */ }
  const tries = [...(process.env.PYTHON ? [[process.env.PYTHON]] : []), ['python3'], ['python'], ['py', '-3'], ...installed.map(path => [path])];
  // The stubs of the Microsoft Store answer, but not with a version.
  return tries.find(([program, ...args]) => spawnSync(program, [...args, '-c', 'import sys; print(sys.version_info[0])'], { encoding: 'utf8' }).stdout?.trim() === '3') ?? null;
}

test('check_buttons.py of the Blueprint: every button gives a command, or has its reason in src/module/buttons.txt', t => {
  const found = python();
  if (!found) { t.skip('no Python 3 here (set PYTHON to it); CI runs check_buttons.py itself'); return; }
  const [program, ...args] = found;
  const run = spawnSync(program, [...args, join(root, 'openaec/check/check_buttons.py')], { cwd: root, encoding: 'utf8' });
  assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
});
