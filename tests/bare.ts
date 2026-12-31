// The engine of the program without a window (openaec-session/src/js.rs) in node:vm: its own prelude.js and the same steps,
// with nothing of Node. A module of the tool runs in it as it does in the program.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = fileURLToPath(new URL('..', import.meta.url));
/** src/module/module.ts in one file, as src-tauri/openaec_bundle.rs makes it. */
export function programBundle(): string {
  const folder = mkdtempSync(join(tmpdir(), 'paint-module-')), out = join(folder, 'module.js');
  try { execFileSync(process.execPath, ['src/openaec-kit/bundle.mjs', 'src/module/module.ts', out], { cwd: root }); return readFileSync(out, 'utf8'); } finally { rmSync(folder, { recursive: true, force: true }); }
}

/** `before` runs between the prelude and the bundle. `files` are what openaecHost can read; `written` is what it wrote. */
export function bareEngine(bundle: string, { before = '', files = {} }: { before?: string; files?: Record<string, Uint8Array> } = {}) {
  const written = new Map<string, Uint8Array>(), logged: string[] = [];
  let asked: string[] = [], answer: { ok: boolean; text: string } | undefined;
  const read = (path: string) => { if (!files[path]) throw new Error(`${path}: not found`); return new Uint8Array(files[path]); };
  const host = (what: string, ...args: any[]): unknown => {
    switch (what) {
      case 'asked': return asked;
      case 'answer': answer = { ok: args[0], text: args[1] }; return;
      case 'log': logged.push(args[0]); return;
      case 'random': return new Uint8Array(randomBytes(args[0]));
      case 'encode': return new Uint8Array(new TextEncoder().encode(args[0]));
      case 'decode': return new TextDecoder().decode(args[0]);
      case 'readText': return new TextDecoder().decode(read(args[0]));
      case 'readBytes': return read(args[0]);
      case 'writeText': written.set(args[0], new TextEncoder().encode(args[2])); return args[0];
      case 'writeBytes': written.set(args[0], new Uint8Array(args[2])); return args[0];
      case 'url': { const u = new URL(args[0], args[1]); return [u.href, u.protocol, u.username, u.password, u.host, u.hostname, u.port, u.pathname, u.search, u.hash, u.origin]; }
      default: throw new Error(`The program has no ${what}.`);
    }
  };
  // Promises go on when a step is done, as in the program.
  const engine = vm.createContext({ __host: host }, { microtaskMode: 'afterEvaluate' });
  for (const code of [readFileSync(join(root, 'openaec/crates/openaec-session/src/prelude.js'), 'utf8'), before, bundle]) vm.runInContext(code, engine);
  const call = (name: string, ...args: string[]): string => {
    asked = [name, ...args]; answer = undefined;
    for (let step = '__call()'; ; step = '__fire()') {
      vm.runInContext(step, engine);
      const got = answer as { ok: boolean; text: string } | undefined;
      if (got) { if (got.ok) return got.text; throw new Error(got.text); }
    }
  };
  return { engine, call, run: (id: string, params: object = {}) => JSON.parse(call('run', id, JSON.stringify(params))), written, logged };
}
