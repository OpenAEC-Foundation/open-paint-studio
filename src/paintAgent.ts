// AI assistants in the open desktop app (issue #22, part 4). The backend (src-tauri/src/openaec_agent.rs) lets them in and
// sends each command here as the event `agent-command`; it is carried out as `execute(…, "assistant")` of the session, so it
// waits for the person and becomes one step in the undo of Paint. Paint has its own tabs, so this takes the place of the
// kit's `startAgent` (src/openaec-kit/agent.ts): the kit's `goOn` and `inFront` know the one document of the session only.
// What is in front, and the document a session without a window hands over (`document.continue`), are Paint's tabs.
import { inApp, writeBytes, type Opened } from './openaec-kit/file';
import { execute, onCommand, type By, type Params } from './openaec-kit/session';

/** Not in the list, so no assistant gives it: the document that goes on in the app (openaec_command::link::CONTINUE). */
export const CONTINUE = 'document.continue';
/** How long an assistant waits for the answer to a command. The kit waits as long as it takes (link.rs `serve`), but an MCP
 * client gives a call about a minute (route.rs `LAUNCH`): a command that never ends would hold up every one after it. */
export const ANSWER_WITHIN = 50_000;

/**
 * What `document.continue` brings: a file (`path`, `chosen`), or the work of a session without a window (openaec-session
 * `kept`): `now` and `saved` are the drawing as .ifcx text, now and as it was saved. Its undo steps are not taken over yet.
 */
export interface Continue { path?: string | null; chosen?: boolean; part?: string; opened?: Opened | null; now?: string; saved?: string; unsaved?: boolean; undo?: string[]; redo?: string[] }

/** The drawing in front, for an assistant that goes on when the app closes (openaec_command::Front). */
export interface Front { path: string | null; chosen: boolean; elsewhere: boolean; unsaved: boolean; kept: boolean }

/** What the window gives the link. Read through a function: React makes new functions with every render. */
export interface AgentWindow {
  /** Resolves once the drafts are back: a session without a window may hand its work over right after `agent_start`. */
  loaded(): Promise<void>;
  /** Takes the document over in a tab (`continueStep` says how). Resolves when it is there; throws, in English, when it would
   * lose something. Then nothing changed, and the session without a window keeps its work. `risk` is `pathRisk` with the folders
   * the person chose, for `continueStep`. */
  goOn(kept: Continue, risk: (path: string) => string | null): Promise<void>;
  /** The command of an assistant that runs now, or null when it is done: the screen shows it. */
  doing(command: string | null): void;
  /** The file of every tab: an assistant does not write over one of those with an export. */
  openPaths(): string[];
}

/** The way to the backend; the tests give their own. */
export interface Link {
  inApp: boolean;
  invoke<T>(command: string, args?: Record<string, unknown>): Promise<T>;
  listen<T>(event: string, handler: (event: { payload: T }) => void): Promise<() => void>;
  execute(id: string, params: Params, by: By): Promise<unknown>;
  onCommand(id: string, handler: (params: Params) => unknown): () => void;
  /** ANSWER_WITHIN, or less in a test. */
  answerWithin?: number;
}

const tauri: Link = {
  inApp,
  invoke: async (command, args) => (await import('@tauri-apps/api/core')).invoke(command, args),
  listen: async (event, handler) => (await import('@tauri-apps/api/event')).listen(event, handler),
  execute,
  onCommand,
};

interface Asked { ticket: number; command: string; params: Params | null }

const said = (error: unknown) => (error instanceof Error ? error.message : String(error)) || 'Something went wrong in Paint.';

// ---------------------------------------------------------------------------------------------------------------------
// The paths an assistant gives.

/** A network folder by its text, the same however it was written: `\\?\UNC\server\share` is `\\server\share`. */
const network = (path: string) => path.replace(/^\\\\\?\\UNC\\/i, '\\\\').replace(/\\+$/, '').toLowerCase();
const isShare = (path: string) => /^\\\\[^\\/?.][^\\/]*\\[^\\/]+/.test(path);

/**
 * Why Paint does not give this path of an assistant to the backend, or null when it may. The backend makes a path whole
 * (canonicalize) before it looks at the folders, and on Windows a network path makes the computer log on to that server, with
 * the hash of the person's password. So a network or device path is refused by its text alone, before anything reads or
 * writes it: `\\server\share`, `//server/share`, mixed slashes, `\\?\UNC\…`, `\\.\…`, `\??\…`. Only in a network folder the
 * person chose (`folders`) it may be used, and then only what lies in it by its text. `..`, a path relative to a drive
 * (`C:name`) and a colon further on (a stream of a file) are refused too.
 */
export function pathRisk(path: string, folders: readonly string[] = []): string | null {
  const refuse = (why: string) => `${why} Nothing was done. Use a file in a folder the person chose (app.folders).`;
  if (/[\u0000-\u001f]/.test(path)) return refuse('This path has a control character in it.');
  if (/^[\\/][\\/?]\?[\\/]/.test(path) && !/^\\\\\?\\[a-zA-Z]:\\/.test(path) && !/^\\\\\?\\UNC\\/i.test(path)) return refuse('Paint does not take a device path from an assistant.');
  // \\?\C:\… is a long path on this computer.
  const rest = /^\\\\\?\\[a-zA-Z]:\\/.test(path) ? path.slice(4) : path;
  if (/^[\\/]{2}/.test(rest)) {
    const inShare = !rest.includes('/') && isShare(network(rest)) && folders.some(folder => {
      const share = network(folder);
      return !folder.includes('/') && isShare(share) && network(rest).startsWith(`${share}\\`);
    });
    if (!inShare) return refuse('Paint does not take a network or device path (\\\\server\\share, //server/share, \\\\?\\UNC\\…, \\\\.\\…) from an assistant.');
  }
  // Windows drops dots and spaces at the end of a name: `.. ` and `...` climb as `..` does.
  if (rest.split(/[\\/]/).some(part => /^\.\.[. ]*$/.test(part))) return refuse('Paint does not take a path with .. in it from an assistant.');
  if (/^[a-zA-Z]:(?![\\/])/.test(rest)) return refuse('Paint does not take a path relative to a drive (C:name) from an assistant.');
  if (rest.indexOf(':', /^[a-zA-Z]:/.test(rest) ? 2 : 0) >= 0) return refuse('Paint does not take a path with a colon further on in it from an assistant.');
  return null;
}

// ---------------------------------------------------------------------------------------------------------------------
// The files the person chose in this app: only for those `chosen` of a hand-over counts.

const CHOSEN_KEY = 'paint-agent-chosen', CHOSEN_MAX = 200;
let chosenFiles: string[] | null = null;
const chosenList = () => chosenFiles ??= (() => {
  try { const list: unknown = JSON.parse(globalThis.localStorage?.getItem(CHOSEN_KEY) ?? '[]'); return Array.isArray(list) ? list.filter((one): one is string => typeof one === 'string') : []; }
  catch { return []; }
})();
/** The person opened or saved this file in Paint. The last 200 are kept, also after a restart. */
export function rememberChosen(path: string): void {
  if (!path) return;
  chosenFiles = [path, ...chosenList().filter(one => !samePath(one, path))].slice(0, CHOSEN_MAX);
  try { globalThis.localStorage?.setItem(CHOSEN_KEY, JSON.stringify(chosenFiles)); } catch { /* only for this session then */ }
}
export const chosenBefore = (path: string): boolean => chosenList().some(one => samePath(one, path));

// ---------------------------------------------------------------------------------------------------------------------
// What assistants did, for the person (the window "Verbinden met AI").

export interface Action { at: number; command: string; file: string | null; error: string | null }
let recent: readonly Action[] = [];
const watchers = new Set<() => void>();
/** The last 20, the newest first. Only in memory. */
export const recentActions = (): readonly Action[] => recent;
export function onRecent(listener: () => void): () => void { watchers.add(listener); return () => void watchers.delete(listener); }
function remember(command: string, params: Params, ok: unknown, error: string | null) {
  const value = ok && typeof ok === 'object' ? ok as { path?: unknown; closed?: unknown } : {};
  const file = [value.path, value.closed, params.path].find((one): one is string => typeof one === 'string' && one !== '') ?? null;
  recent = [{ at: Date.now(), command, file, error }, ...recent].slice(0, 20);
  watchers.forEach(listener => listener());
}

// ---------------------------------------------------------------------------------------------------------------------
// The drawing in front.

/** The `Front` of a tab: its file (none when it has no place on this computer yet), and whether it has unsaved work. */
export function frontOf(tab: { path?: string | null; chosen: boolean; unsaved: boolean; elsewhere?: boolean }): Front {
  return { path: tab.path || null, chosen: tab.chosen, elsewhere: tab.elsewhere === true, unsaved: tab.unsaved, kept: false };
}

let link: Link | null = null;
let latest: Front | null = null;
let told = '';
/** Tell the backend which drawing is in front, when that changed. Before the link started it waits for it. */
export function tellFront(front: Front): void {
  latest = front;
  const text = JSON.stringify(front);
  if (!link || text === told) return;
  told = text;
  link.invoke('agent_front', { front }).catch(() => { told = ''; });
}

// ---------------------------------------------------------------------------------------------------------------------
// Going on with a document (`document.continue`), as the kit's `goOn` does (session.ts), for the tabs of Paint.

/** A tab as `continueStep` needs it. `openedText`: the text of its file when it was opened or saved here. */
export interface OpenTab { id: string; path: string | null; unsaved: boolean; openedText: string | null }

/** Whether two paths are the same file. On Windows without case, the kind of slash and a `\\?\` in front: else one file
 * opens in two tabs. */
export function samePath(a: string, b: string): boolean {
  const plain = (path: string) => path.replace(/^\\\\\?\\/, '').replace(/\\/g, '/');
  const [x, y] = [plain(a), plain(b)], windows = [x, y].some(path => /^[a-zA-Z]:\//.test(path) || path.startsWith('//'));
  return windows ? x.toLowerCase() === y.toLowerCase() : x === y;
}

/** What the window does with a `document.continue`. `reuse`: the tab in front is new and untouched, and the document goes
 * there; `replace`: the tab that has this file, without changes of its own, gets the work. Without either: a new tab. */
export type Step =
  | { kind: 'front'; id: string }
  | { kind: 'nothing' }
  | { kind: 'open'; path: string; chosen: boolean; reuse?: string }
  | { kind: 'work'; path: string | null; chosen: boolean; opened: Opened | null; now: string; saved: string; replace?: string; reuse?: string; apart?: 'tab' | 'path' };

/**
 * Decides what `document.continue` does with the tabs that are open; `limit` is how many tabs Paint keeps. Work that cannot go
 * into the tab of its file goes `apart`, in a new tab without a file: when that tab has changes of its own or was saved
 * meanwhile ('tab'), or when the path is one Paint does not take from an assistant (`risk`, as pathRisk) and is no file the
 * person chose (`chosen`) nor open in a tab ('path'). Without work such a path is refused: Paint would read it. Throws, in
 * English, when it would lose something; then the session without a window keeps the work.
 */
export function continueStep(kept: Continue, tabs: OpenTab[], front: { id: string; untouched: boolean } | null, limit: number, risk: (path: string) => string | null = () => null): Step {
  if (kept.part) throw new Error('Paint keeps one drawing in a file, so it cannot go on with a part of one. Nothing was taken over.');
  const path = kept.path || null, chosen = kept.chosen === true;
  const work = typeof kept.now === 'string' ? { now: kept.now, saved: typeof kept.saved === 'string' ? kept.saved : '' } : null;
  const there = path ? tabs.find(tab => tab.path !== null && samePath(tab.path, path)) : undefined;
  const apart = (why: 'tab' | 'path', reason: string): Step => {
    const reuse = front?.untouched ? front.id : undefined;
    if (!reuse && tabs.length >= limit) throw new Error(`${reason} Paint has ${limit} drawings open, so nothing was taken over; it can go on once the person closed a tab.`);
    return { kind: 'work', path: null, chosen: false, opened: null, now: work!.now, saved: '', apart: why, ...(reuse && { reuse }) };
  };
  // A tab that has the file already reads nothing; the person's own file they may open from anywhere.
  const risky = there ? null : [path, kept.opened?.path].map(one => one && !(chosen && path && samePath(one, path)) ? risk(one) : null).find(Boolean) ?? null;
  if (risky) {
    if (!work) throw new Error(risky);
    return apart('path', 'Paint does not give this path to the tab.');
  }
  if (!work || work.now === work.saved) {
    if (there) return { kind: 'front', id: there.id };
    // A new drawing that is still empty: only of use beside others.
    if (!path && (!work || front?.untouched)) return { kind: 'nothing' };
  } else if (there?.unsaved || (there?.openedText != null && kept.opened && there.openedText !== kept.opened.text)) {
    // The tab has changes of its own, or it was saved here meanwhile: saving would merge the two, but what the person did would be
    // gone from the screen.
    return apart('tab', 'The app has changes of its own in this file.');
  }
  const reuse = !there && front?.untouched ? front.id : undefined;
  if (!there && !reuse && tabs.length >= limit) throw new Error(`Paint has ${limit} drawings open. Nothing was taken over; it can go on once the person closed a tab.`);
  if (!work) return { kind: 'open', path: path!, chosen, ...(reuse && { reuse }) };
  return { kind: 'work', path, chosen, opened: kept.opened ?? null, now: work.now, saved: work.saved, ...(there ? { replace: there.id } : reuse ? { reuse } : {}) };
}

// ---------------------------------------------------------------------------------------------------------------------
// The link.

let current: (() => AgentWindow) | null = null;
/** Which start is the last: React may start the link again before the first one stopped. */
let starts = 0, owner = 0;

class TooLong extends Error {}
/** The answer of a command, or an error once it took too long. The command itself may still go on: the session has no way to
 * stop it. A hand-over is not limited: refusing it while it goes on would give the work twice. */
function within<T>(work: Promise<T>, limit: number, command: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new TooLong(`Paint did not finish ${command} within ${Math.round(limit / 1000)} s. It may still be done: look with document.inspect before you try again.`)), limit); });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** A command that took too long and still runs: nothing else runs beside it. */
let slow: string | null = null;

interface Choice { settings?: { allow?: boolean; readFolder?: string; writeFolder?: string } }
/** What the person chose, as it is when the command starts, not when it came in; and the paths it has. */
async function allowedNow(to: Link, command: string, params: Params) {
  const info = await to.invoke<Choice | null>('agent_info').catch(() => null), settings = info && typeof info === 'object' ? info.settings : undefined;
  // The person's own work moves along also when assistants may not come in (link.rs `serve`).
  if (command !== CONTINUE && settings?.allow === false) throw new Error('The person does not let AI assistants use Paint now. Nothing was done.');
  const folders = [settings?.readFolder, settings?.writeFolder].filter((one): one is string => !!one);
  const risk = (path: string) => pathRisk(path, folders);
  // A hand-over is looked at by continueStep: what it reads from the path, and what it only takes along.
  if (command === CONTINUE) return risk;
  for (const path of [params.path, (params.opened as Opened | null | undefined)?.path]) {
    const why = typeof path === 'string' ? risk(path) : null;
    if (why) throw new Error(why);
  }
  return risk;
}

/** Every request gets its answer with its ticket, also when the command throws or the answer cannot be sent. */
async function obey(to: Link, window: () => AgentWindow, { ticket, command, params }: Asked) {
  let answer: { ok: unknown; error: string | null };
  const assistant = command !== CONTINUE, given = params ?? {};
  let shown = false, stillRuns = false;
  try {
    if (slow) throw new Error(`Paint is still busy with ${slow}, which took too long. Nothing was done; try again in a while.`);
    const risk = await allowedNow(to, command, given);
    if (assistant) {
      window().doing(command); shown = true;
      const work = to.execute(command, given, 'assistant');
      try {
        answer = { ok: (await within(work, to.answerWithin ?? ANSWER_WITHIN, command)) ?? null, error: null };
      } catch (error) {
        // The sign stays, and the next command waits, until it really ended.
        if (error instanceof TooLong) {
          stillRuns = true; slow = command;
          void work.catch(() => {}).finally(() => { slow = null; try { window().doing(null); } catch { /* the sign only */ } });
        }
        throw error;
      }
    } else {
      await window().loaded();
      await window().goOn(given as Continue, risk);
      answer = { ok: null, error: null };
    }
  } catch (error) {
    answer = { ok: null, error: said(error) };
  }
  remember(command, given, answer.ok, answer.error);
  try {
    await to.invoke('agent_reply', { ticket, ...answer });
  } catch (error) {
    // Such as an answer that is no JSON. Without one the assistant would wait in vain, and a hand-over would count as taken.
    await to.invoke('agent_reply', { ticket, ok: null, error: `Paint could not send its answer: ${said(error)}` }).catch(() => {});
  } finally {
    // Only after the answer went back: a window that closes waits for the sign (App.tsx).
    if (shown && !stillRuns) try { window().doing(null); } catch { /* the sign only */ }
  }
}

/**
 * Let assistants in: `app.folders` and `app.screenshot`, the commands they send, and `agent_start` once the drafts are back.
 * Returns the function that stops listening. Nothing happens in a browser.
 */
export async function startPaintAgent(window: () => AgentWindow, to: Link = tauri): Promise<() => void> {
  if (!to.inApp) return () => {};
  const mine = ++starts;
  let line: Promise<void> = Promise.resolve();
  const ends = [
    to.onCommand('app.folders', () => to.invoke('agent_folders')),
    to.onCommand('app.screenshot', params => screenshot(to, params)),
  ];
  const stop = () => {
    ends.splice(0).forEach(end => end());
    if (owner === mine) { link = null; current = null; }
  };
  // One at a time, in the order they came: a hand-over goes after the commands before it.
  // Started again meanwhile (React does so): only the last one listens, or every command would run twice.
  const later = () => mine !== starts;
  ends.push(await to.listen<Asked>('agent-command', ({ payload }) => { line = line.then(() => obey(to, window, payload)).catch(() => {}); }));
  if (later()) { stop(); return () => {}; }
  await window().loaded();
  if (later()) { stop(); return () => {}; }
  await to.invoke('agent_start').catch(error => console.warn('The link for AI assistants did not start:', error));
  if (later()) { stop(); return () => {}; }
  owner = mine; current = window; link = to; told = '';
  if (latest) tellFront(latest);
  return stop;
}

/** A file an assistant writes, such as with file.export: only in the folder the person chose, never over an open drawing. */
export const assistantWrite = (path: string, kind: string, data: Uint8Array, overwrite: boolean) =>
  writeBytes(path, kind, data, overwrite, true, current?.().openPaths() ?? []);

/** app.screenshot, as the kit's `startAgent` does it, with the files of Paint's tabs. */
async function screenshot(to: Link, params: Params) {
  const { default: draw } = await import('html2canvas');
  const canvas = await draw(document.body, { logging: false });
  const data = canvas.toDataURL('image/png').split(',')[1] ?? '';
  const path = typeof params.path === 'string' ? await to.invoke<string>('host_write', { path: params.path, kind: 'png', data, overwrite: params.overwrite === true, assistant: true, open: current?.().openPaths() ?? [] }) : null;
  return { path, width: canvas.width, height: canvas.height, image: { data, mediaType: 'image/png' } };
}
