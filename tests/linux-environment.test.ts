import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chooseFiles, choosePath, placeFor, saveFile } from '../src/storage.js';

const root = join(import.meta.dirname, '..'), read = (...path: string[]) => readFileSync(join(root, ...path), 'utf8');

/** What the dialogs are asked for, with the work folder the desktop app gives the page. */
async function asked(folder: string | undefined, run: () => Promise<unknown>, answers: (string | null)[] = []) {
  const calls: Record<string, unknown>[] = [], before = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const invoke = async (command: string, args: { options: Record<string, unknown> }) => { assert.match(command, /^plugin:dialog\|/); calls.push(args.options); return answers.shift() ?? null; };
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { __TAURI_INTERNALS__: { invoke }, ...(folder && { __PAINT_WORK_FOLDER__: folder }) } });
  try { await run(); } finally { if (before) Object.defineProperty(globalThis, 'window', before); else delete (globalThis as { window?: unknown }).window; }
  return calls;
}

test('without OPENAEC_MAP the dialogs are asked for exactly what they were', async () => {
  assert.deepEqual(await asked(undefined, () => saveFile('Plan.png', new Blob([]), 'png')), [{ defaultPath: 'Plan.png', filters: [{ name: 'PNG', extensions: ['png'] }] }]);
  assert.deepEqual(await asked(undefined, () => choosePath('Plan.ifcx', 'ifcx')), [{ defaultPath: 'Plan.ifcx', filters: [{ name: 'IFCX', extensions: ['ifcx'] }] }]);
  const open = await asked(undefined, () => chooseFiles('Paint Studio', ['png']));
  assert.deepEqual(open, [{ multiple: false, directory: false, filters: [{ name: 'Paint Studio', extensions: ['png'] }] }]);
  assert.ok(!('defaultPath' in open[0]));
});

test('with OPENAEC_MAP the dialogs start there', async () => {
  assert.equal((await asked('/openaec', () => saveFile('Plan.png', new Blob([]), 'png')))[0].defaultPath, '/openaec/Plan.png');
  assert.equal((await asked('/openaec', () => choosePath('Plan.ifcx', 'ifcx')))[0].defaultPath, '/openaec/Plan.ifcx');
  assert.equal((await asked('/openaec', () => chooseFiles('Paint Studio', ['png'])))[0].defaultPath, '/openaec');
  assert.equal(placeFor('Plan.png', '/'), '/Plan.png');
});

test('a document with a path keeps its own folder', async () => {
  for (const path of ['/openaec/project/Plan.ifcx', 'C:\\Projects\\Plan.ifcx']) for (const folder of [undefined, '/openaec']) {
    assert.equal((await asked(folder, () => choosePath(path, 'ifcx')))[0].defaultPath, path);
  }
  // Asked again when the extension is missing: in the folder the user just chose.
  assert.deepEqual((await asked('/openaec', () => choosePath('Plan.ifcx', 'ifcx'), ['/elsewhere/Plan'])).map(options => options.defaultPath), ['/openaec/Plan.ifcx', '/elsewhere/Plan.ifcx']);
});

test('on SIGTERM the page writes what waits and answers after that', async () => {
  const script = read('src-tauri', 'src', 'finish-drafts.js');
  const run = async (exists: boolean) => {
    const steps: string[] = [];
    let answer: unknown;
    const later = (call: () => void) => { setTimeout(call, 5); };
    const request: Record<string, unknown> = { result: { transaction: (store: string, mode: string) => {
      steps.push(`${mode} ${store}`);
      const tx: Record<string, unknown> = { objectStore: () => ({ count: () => undefined }) };
      later(() => { steps.push('written'); (tx.oncomplete as () => void)(); });
      return tx;
    } }, error: new Error('aborted'), transaction: { abort: () => steps.push('abort') } };
    const context = {
      setTimeout, Event,
      document: { dispatchEvent: (event: Event) => steps.push(event.type) },
      indexedDB: { open: (name: string) => { steps.push(name); later(() => { if (exists) (request.onsuccess as () => void)(); else { (request.onupgradeneeded as () => void)(); (request.onerror as () => void)(); } }); return request; } },
    };
    await new Promise<void>(done => {
      const window = { __TAURI_INTERNALS__: { invoke: async (command: string, args: unknown) => { steps.push('answer'); answer = [command, args]; done(); } } };
      new Function(...Object.keys(context), 'window', script)(...Object.values(context), window);
    });
    return { steps, answer };
  };
  // Named here as they are in the app: the database, its store and what it listens to.
  assert.deepEqual(await run(true), { steps: ['visibilitychange', 'openaec-paint', 'readwrite drafts', 'written', 'answer'], answer: ['plugin:event|emit', { event: 'paint-drafts-written', payload: true }] });
  assert.deepEqual(await run(false), { steps: ['visibilitychange', 'openaec-paint', 'abort', 'answer'], answer: ['plugin:event|emit', { event: 'paint-drafts-written', payload: false }] });
  assert.match(read('src', 'App.tsx'), /document\.addEventListener\('visibilitychange', flushDraft\)/);
  assert.match(read('src', 'storage.ts'), /drafts = 'drafts'[\s\S]*indexedDB\.open\('openaec-paint', 1\)/);
});

test('both workflows build without the display libraries and check the AppImage', () => {
  for (const name of ['build.yml', 'release.yml']) {
    const text = read('.github', 'workflows', name), at = (part: string) => { const found = text.indexOf(part); assert.ok(found >= 0, `${name}: ${part}`); return found; };
    const steps = [at('LINUXDEPLOY_EXCLUDED_LIBRARIES=$(bash scripts/check-appimage.sh --excluded)'), at('- name: Native build'), at('bash scripts/check-appimage.sh src-tauri/')];
    if (name === 'release.yml') steps.push(at('scripts/sign-linux.sh release-assets'), at('gh release upload "$TAG" release-assets/*'), at('cat appimage-check/memory.txt; } >> notes.md'));
    assert.deepEqual(steps, [...steps].sort((a, b) => a - b), `${name}: in this order`);
  }
});

test('the container is a fixed one and Paint does not run as root in it', () => {
  const script = read('scripts', 'check-appimage.sh');
  assert.match(script, /^image=debian:13-slim@sha256:[0-9a-f]{64}$/m);
  assert.match(script, /runuser -u paint -- bash \/input\/check\.sh --inside/);
});

// On Windows, plain `bash` can be WSL; use the bash that ships with Git for Windows instead.
function findBash(): string | undefined {
  if (process.platform !== 'win32') return 'bash';
  const execPath = spawnSync('git', ['--exec-path'], { encoding: 'utf8' }).stdout?.trim();
  const bash = execPath && resolve(execPath, '../../../bin/bash.exe');
  return bash && existsSync(bash) ? bash : undefined;
}
const bash = findBash();

test('the check of the AppImage passes a good one and stops at every fault', { skip: !bash && 'needs bash' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'paint-appimage-')), unix = (path: string) => path.replaceAll('\\', '/');
  const program = (name: string, text: string) => { const path = join(dir, name); writeFileSync(path, `#!/bin/bash\n${text}\n`); chmodSync(path, 0o755); return unix(path); };
  // Screenshots: an empty window with a small title, the window of Paint, and that with the image in it.
  const screen = (name: string, pixel: (n: number) => number[]) => writeFileSync(join(dir, `${name}.ppm`), Buffer.concat([Buffer.from('P6\n100 100\n255\n'), Buffer.from(Array.from({ length: 10000 }, (_, n) => pixel(n)).flat())]));
  screen('blank', n => n < 300 ? [n % 100, n % 100, n % 100] : [255, 255, 255]);
  screen('window', n => n < 3000 ? [n % 100, 40, 80] : [240, 240, 240]);
  screen('image', n => n < 3000 ? [n % 100, 40, 80] : n < 5000 ? [10, 230, 90] : [240, 240, 240]);
  try {
    // The made-up app keeps its draft in its home folder, and what is on its screen where the screenshot finds it.
    const compositor = program('compositor', ': > "$XDG_RUNTIME_DIR/wayland-0"; exec sleep 300');
    const grim = program('grim', `if [ "$1" = -t ]; then cat "${unix(dir)}/$(cat "$XDG_RUNTIME_DIR/screen").ppm" > "$3"; else : > "$1"; fi`);
    const check = (mode: string) => {
      const appimage = program(`${mode}.AppImage`, `[ "$1" = --appimage-extract ] || exit 3
mkdir -p squashfs-root/usr/lib
if [ ${mode} = wayland ]; then : > squashfs-root/usr/lib/libwayland-client.so.0; fi
cat > squashfs-root/AppRun <<'APP'
#!/bin/bash
mode=${mode}; [ $mode != stops ] || exit 0
echo "[openaec] managed=$([ -n "\${OPENAEC_BEHEERD:-}" ] && echo true || echo false) updates=$([ $mode = updates ] || [ -z "\${OPENAEC_BEHEERD:-}" ] && echo true || echo false) gpu=false folder=\${OPENAEC_MAP:-}"
case "\${1:-}" in '') file= ;; /*) file=$1; [ $mode != relative ] || file= ;; *) file=$PWD/$1 ;; esac
if [ -f "$file" ]; then echo image > "$HOME/draft"; fi
if [ $mode = blank ]; then echo blank; else cat "$HOME/draft" 2>/dev/null || echo window; fi > "$XDG_RUNTIME_DIR/screen"
end() { rm -f "$XDG_RUNTIME_DIR/screen"; [ $mode != forgets ] || rm -f "$HOME/draft"; echo '[openaec] SIGTERM: '"$([ $mode = late ] && echo 'the page did not answer in time' || echo 'the drafts are on disk')"; exit $([ $mode = crashes ] && echo 1 || echo 0); }
if [ $mode = stays ]; then trap '' TERM; else trap end TERM; fi
while :; do sleep 0.1; done
APP
chmod +x squashfs-root/AppRun`);
      const out = join(dir, `out-${mode}`); mkdirSync(out);
      const result = spawnSync(bash!, [unix(join(root, 'scripts', 'check-appimage.sh')), '--inside', appimage, unix(out)], { encoding: 'utf8', timeout: 120000, env: { ...process.env, CHECK_COMPOSITOR: compositor, CHECK_SCREENSHOT: grim, CHECK_WAIT: '3', CHECK_REST: '0', CHECK_STOP: '3' } });
      return { status: result.status, output: result.stdout + result.stderr, out };
    };
    const good = check('good');
    assert.equal(good.status, 0, good.output);
    assert.match(good.output, /AppImage check: passed/);
    assert.match(readFileSync(join(good.out, 'memory.txt'), 'utf8'), /^OpenAEC Linux: \d+ MiB geheugen in rust \/ memory at rest .*\n$/);
    for (const [mode, message] of Object.entries({
      wayland: /libwayland-client\.so\.0 is in the AppImage/, stops: /empty: the app stopped by itself/, blank: /empty: the window is empty or incomplete/,
      updates: /the environment is not recognised/, stays: /still running 3 seconds after SIGTERM/, late: /the drafts were not finished on SIGTERM/,
      crashes: /exit code 1 after SIGTERM/, forgets: /draft: the window is empty or incomplete/, relative: /bare: the window is empty or incomplete/,
    })) { const { status, output } = check(mode); assert.equal(status, 1, `${mode}\n${output}`); assert.match(output, message); }
  } finally { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
});
