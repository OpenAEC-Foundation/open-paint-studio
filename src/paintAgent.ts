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
   * lose something. Then nothing changed, and the session without a window keeps its work. */
  goOn(kept: Continue): Promise<void>;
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
  | { kind: 'work'; path: string | null; chosen: boolean; opened: Opened | null; now: string; saved: string; replace?: string; reuse?: string };

/** Decides what `document.continue` does with the tabs that are open; `limit` is how many tabs Paint keeps. Throws, in English,
 * when it would lose something. */
export function continueStep(kept: Continue, tabs: OpenTab[], front: { id: string; untouched: boolean } | null, limit: number): Step {
  if (kept.part) throw new Error('Paint keeps one drawing in a file, so it cannot go on with a part of one. Nothing was taken over.');
  const path = kept.path || null, chosen = kept.chosen === true;
  const work = typeof kept.now === 'string' ? { now: kept.now, saved: typeof kept.saved === 'string' ? kept.saved : '' } : null;
  const there = path ? tabs.find(tab => tab.path !== null && samePath(tab.path, path)) : undefined;
  if (!work || work.now === work.saved) {
    if (there) return { kind: 'front', id: there.id };
    // A new drawing that is still empty: only of use beside others.
    if (!path && (!work || front?.untouched)) return { kind: 'nothing' };
  } else if (there?.unsaved) throw new Error('The app has changes of its own in this file.');
  // Saving merges the two, but what the person saved would be gone from the screen.
  else if (there?.openedText != null && kept.opened && there.openedText !== kept.opened.text) throw new Error('This file was saved in the app in the meantime.');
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

/** The answer of a command, or an error once it took too long. The command itself may still go on: the session has no way to
 * stop it. A hand-over is not limited: refusing it while it goes on would give the work twice. */
function within<T>(work: Promise<T>, limit: number, command: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`Paint did not finish ${command} within ${Math.round(limit / 1000)} s. It may still be done: look with document.inspect before you try again.`)), limit); });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** Every request gets its answer with its ticket, also when the command throws or the answer cannot be sent. */
async function obey(to: Link, window: () => AgentWindow, { ticket, command, params }: Asked) {
  let answer: { ok: unknown; error: string | null };
  const assistant = command !== CONTINUE;
  try {
    if (assistant) {
      window().doing(command);
      answer = { ok: (await within(to.execute(command, params ?? {}, 'assistant'), to.answerWithin ?? ANSWER_WITHIN, command)) ?? null, error: null };
    } else {
      await window().loaded();
      await window().goOn((params ?? {}) as Continue);
      answer = { ok: null, error: null };
    }
  } catch (error) {
    answer = { ok: null, error: said(error) };
  } finally {
    if (assistant) try { window().doing(null); } catch { /* the sign only */ }
  }
  try {
    await to.invoke('agent_reply', { ticket, ...answer });
  } catch (error) {
    // Such as an answer that is no JSON. Without one the assistant would wait in vain, and a hand-over would count as taken.
    await to.invoke('agent_reply', { ticket, ok: null, error: `Paint could not send its answer: ${said(error)}` }).catch(() => {});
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
