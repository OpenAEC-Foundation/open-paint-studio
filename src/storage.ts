import type { PaintDocument } from '../shared/document';
import type { Opened, Ask, Disk } from './project';
import { textOfIfcx } from '../shared/ifcx';
import { documentSchema } from '../shared/document';
// Every tab has its own draft, and every window its own tabs, so two windows do not overwrite each other's work. A window
// holds a lock on its id, the key of its first draft. A window that starts takes over the tabs of every window that is no
// longer open, so no drawing stays behind out of sight. 'current' is the only draft of versions before this one.
const drafts = 'drafts', tabKey = 'paint-draft';
const savedAt = (id: string) => `saved-at-${id}`;
let database: Promise<IDBDatabase> | undefined, cleared = () => {};
/** Called when the browser throws the drafts away while the app is open: everything has to be stored again. */
export const onDraftsCleared = (call: () => void) => { cleared = call; };
// The connection stays open: a save while the window closes has no time left to open one.
const openDrafts = () => database ??= new Promise<IDBDatabase>((resolve, reject) => {
  const request = indexedDB.open('openaec-paint', 1);
  request.onupgradeneeded = () => request.result.createObjectStore(drafts);
  request.onsuccess = () => { const db = request.result; db.onversionchange = db.onclose = () => { db.close(); database = undefined; cleared(); }; resolve(db); };
  request.onerror = () => reject(request.error);
}).catch(error => { database = undefined; throw error; }); // the next one tries again
function transaction<T>(db: IDBDatabase, mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T> | void) {
  return new Promise<T | undefined>((resolve, reject) => {
    const tx = db.transaction(drafts, mode), request = run(tx.objectStore(drafts));
    // Writing: every request is made, do not wait for this window, which may be closing. Not when reading: a large
    // draft would then not have arrived yet.
    if (mode === 'readwrite') tx.commit();
    tx.oncomplete = () => { try { resolve(request?.result); } catch (error) { reject(error); } }; tx.onerror = tx.onabort = () => reject(tx.error);
  });
}
const held: (() => void)[] = [];
/** Holds the draft for as long as this window lives; false when another window has it. */
const claim = (id: string) => new Promise<boolean>((resolve, reject) => {
  navigator.locks.request(`paint-draft-${id}`, { ifAvailable: true }, lock => { resolve(lock !== null); return lock ? new Promise<void>(release => { held.push(release); }) : undefined; }).catch(reject);
});
/** When the window closes, after the last save: the browser itself may take a second, and a window opened right after would miss these tabs. */
export const releaseDrafts = () => { for (const release of held.splice(0)) release(); };
function rememberTab(id?: string) {
  try { if (id) sessionStorage.setItem(tabKey, id); return sessionStorage.getItem(tabKey); } catch { return null; }
}
/** The open tabs of a window: the keys of their drafts, the one in front, and for those that are in a file what was in them then. */
export type OpenTabs = { ids: string[]; active: string; saved: Record<string, string> };
/** `chosen` of the file: the person opened or saved it (App.tsx). Drafts of before #22 do not have it. */
type DraftTab = { id: string; document?: PaintDocument; saved: boolean; file?: Opened & { chosen?: boolean } };
/** The file a drawing came from: without it the next save would not know what someone else put in it. */
const fileOf = (id: string) => `file-${id}`;
export type Restored = { tabs: DraftTab[]; active: string; damaged: boolean; error?: unknown };
const prints = new WeakMap<PaintDocument, string>();
/** Short, and different after any change. Of a photo it takes the length and a sample, not all of its millions of characters. */
export function fingerprint(doc: PaintDocument): string {
  let print = prints.get(doc);
  if (!print) {
    const text = JSON.stringify(doc, (key, value) => key === 'data' && typeof value === 'string' && value.length > 400 ? [value.length, value.slice(-300), value.slice(value.length >> 1, (value.length >> 1) + 60)] : value);
    let a = 5381, b = 52711;
    for (let n = 0; n < text.length; n++) { const code = text.charCodeAt(n); a = Math.imul(a, 33) ^ code; b = Math.imul(b, 33) ^ code; }
    prints.set(doc, print = `${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`);
  }
  return print;
}
const tabsOf = (id: string) => `tabs-${id}`;
const drawn = (tab: DraftTab) => !!tab.document?.operations.length;
let windowId = 'current', draftDb: IDBDatabase | undefined, restoring: Promise<Restored> | undefined;
/** The drawings this window continues with. Asked once: React mounts twice in development, and a second claim would fail. */
export const restoreDrafts = () => restoring ??= oneByOne().catch(async () => {
  releaseDrafts(); // or the first attempt keeps this one out
  await new Promise(resolve => setTimeout(resolve, 300));
  return oneByOne();
}).catch(async (error): Promise<Restored> => {
  // Whatever is stored stays stored: this window starts under a name of its own and does not write over it.
  releaseDrafts();
  windowId = `draft-${crypto.randomUUID()}`;
  if (navigator.locks) await claim(windowId).catch(() => false);
  const id = `tab-${crypto.randomUUID()}`;
  return { tabs: [{ id, saved: false }], active: id, damaged: false, error };
});
/** Windows that start at the same moment wait for each other, or both would take the same drawings. Not for one that hangs. */
async function oneByOne(): Promise<Restored> {
  if (!navigator.locks) return restore();
  let started = false;
  try { return await navigator.locks.request('paint-drafts-start', { signal: AbortSignal.timeout(4000) }, () => { started = true; return restore(); }); }
  catch (error) { if (started) throw error; return restore(); }
}
async function restore(): Promise<Restored> {
  const db = draftDb = await openDrafts();
  const read = <T>(key: string) => transaction<T>(db, 'readonly', store => store.get(key));
  // All in one transaction: another window may save in between, and a drawing that just moved to its list would be in no list here.
  const look = async () => {
    const lists: Record<string, OpenTabs> = {};
    const keys = (await transaction(db, 'readonly', store => {
      const all = store.getAllKeys();
      all.onsuccess = () => { for (const key of all.result.map(String)) if (key.startsWith('tabs-')) { const list = store.get(key); list.onsuccess = () => { if (list.result) lists[key.slice(5)] = list.result; }; } };
      return all;
    }) ?? []).map(String);
    return { keys, lists, listed: new Set(Object.values(lists).flatMap(list => list.ids)) };
  };
  let { keys, lists, listed } = await look();
  // A window is known by its list of tabs, or, from an older version, by its only draft.
  const windows = [...new Set([...Object.keys(lists), ...keys.filter(key => (key === 'current' || key.startsWith('draft-')) && !listed.has(key))])];
  let damaged = false;
  const loadTabs = async (ids: string[], open?: OpenTabs) => {
    const tabs: DraftTab[] = [];
    for (const key of ids) {
      const value = await read<unknown>(key);
      if (value === undefined) continue;
      const parsed = documentSchema.safeParse(value);
      if (parsed.success) { tabs.push({ id: key, document: parsed.data, saved: open?.saved?.[key] === fingerprint(parsed.data), file: await read(fileOf(key)) }); continue; }
      // Keep what cannot be read: the empty canvas of this window would replace it.
      damaged = true;
      await transaction(db, 'readwrite', store => { store.put(value, `damaged-${crypto.randomUUID()}`); store.delete(key); });
    }
    return tabs;
  };
  const load = async (id: string) => {
    const open = lists[id], tabs = await loadTabs(open?.ids ?? (listed.has(id) ? [] : [id]), open); // listed: it moved to another window since
    // An older version only knows 'current', and may have drawn there after its tab was closed here.
    if (open && id === 'current' && !listed.has(id)) tabs.push(...(await loadTabs([id])).filter(drawn));
    return { id, tabs, active: open?.active ?? id, time: await read<number>(savedAt(id)) ?? 0 };
  };
  const own = rememberTab();
  let id = navigator.locks ? '' : 'current', reloaded = false;
  // After a reload the lock of the page before it may take a moment to go.
  for (let attempt = 0; !id && own && windows.includes(own) && attempt < 10; attempt++) {
    if (await claim(own)) { id = own; reloaded = true; } else await new Promise(resolve => setTimeout(resolve, 50));
  }
  // Not 'current' when that is the key of a drawing another window has taken over.
  for (const key of [...(windows.includes('current') || !listed.has('current') ? ['current'] : []), ...windows.filter(key => key !== 'current')]) if (!id && await claim(key)) id = key;
  if (!id) { id = `draft-${crypto.randomUUID()}`; await claim(id); }
  ({ keys, lists, listed } = await look()); // what these windows wrote last, now that they are ours
  let { tabs, active, time } = await load(id);
  // A window that starts takes over what closed windows left; one that reloads only when it has nothing of its own.
  // One that was closed a moment ago may still hold its lock.
  const others = navigator.locks && !(reloaded && tabs.some(drawn)) ? windows.filter(key => key !== id) : [], closed: string[] = [];
  for (let attempt = 0; attempt < 4 && closed.length < others.length; attempt++) {
    if (attempt) await new Promise(resolve => setTimeout(resolve, 80));
    for (const other of others) if (!closed.includes(other) && await claim(other)) closed.push(other);
  }
  if (closed.length) ({ keys, lists, listed } = await look());
  const blank: string[] = [], take = (found: DraftTab[]) => {
    if (found.length && !tabs.some(drawn)) { blank.push(...tabs.map(tab => tab.id)); tabs = []; }
    tabs = [...tabs, ...found];
  };
  for (const other of closed) {
    const found = await load(other), full = found.tabs.filter(drawn);
    blank.push(...found.tabs.filter(tab => !drawn(tab)).map(tab => tab.id));
    if (full.length && (found.time > time || !tabs.some(drawn))) { active = full.some(tab => tab.id === found.active) ? found.active : full[0].id; time = found.time; }
    take(full);
  }
  // Drafts in no list at all: their list could not be written. Each one goes to one window only: the window that takes
  // it lists it at its first save, and a window that starts before that would see it as loose still.
  if (others.length || !reloaded) {
    const loose: string[] = [];
    for (const key of keys) if (key.startsWith('tab-') && !listed.has(key) && (!navigator.locks || await claim(key))) loose.push(key);
    // The window that had one may have listed it and closed just before the claim. From here on nobody can.
    if (loose.length) ({ keys, lists, listed } = await look());
    take((await loadTabs(loose.filter(key => !listed.has(key)))).filter(drawn));
  }
  if (!tabs.length) tabs = [{ id: keys.includes(id) || listed.has(id) ? `tab-${crypto.randomUUID()}` : id, saved: false }];
  if (!tabs.some(tab => tab.id === active)) active = tabs[0].id;
  // The drawings stay where they are; only the lists change hands, with the first save of this window. Nothing is written
  // before that: with a full disk the drawings are at least in sight.
  takenOver = { windows: closed, blank: blank.filter(key => !tabs.some(tab => tab.id === key)) };
  windowId = id; rememberTab(id);
  return { tabs, active, damaged };
}
/** Writes drawings and the list that names them, all or nothing. At once when the drafts are open, so it also counts while the window is closing. */
let takenOver: { windows: string[]; blank: string[] } | undefined;
export async function saveDrafts(drawings: [id: string, doc: PaintDocument][], open: OpenTabs, closed: string[], files: [id: string, file: (Opened & { chosen?: boolean }) | null][] = []) {
  const db = draftDb && database ? draftDb : draftDb = await openDrafts();
  await transaction(db, 'readwrite', store => {
    for (const [id, value] of drawings) store.put(value, id);
    for (const [id, file] of files) if (file) store.put({ path: file.path, text: file.text, name: file.name, chosen: file.chosen }, fileOf(id)); else store.delete(fileOf(id));
    for (const id of [...closed, ...takenOver?.blank ?? []]) { store.delete(id); store.delete(fileOf(id)); }
    for (const other of takenOver?.windows ?? []) { store.delete(tabsOf(other)); store.delete(savedAt(other)); }
    store.put(open, tabsOf(windowId)); store.put(Date.now(), savedAt(windowId));
  });
  takenOver = undefined;
}
/** Windows does not take these characters in the name of a file; the dialog would refuse it or make folders of it. */
export const fileName = (name: string) => name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/[. ]+$/, '') || 'Untitled';
export const isDesktop = () => '__TAURI_INTERNALS__' in window;
// In the SuperCloud workplace the frame has an opaque origin: localStorage may throw or forget everything on reload.
export function readSetting(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
export function writeSetting(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* no storage in this frame; the setting lasts this session */ }
}
/** The folder of OPENAEC_MAP, where the dialogs start (src-tauri/src/environment.rs); without it the system chooses, as ever. */
const workFolder = () => (window as { __PAINT_WORK_FOLDER__?: string }).__PAINT_WORK_FOLDER__;
/** A name goes in the work folder; a path keeps its own. */
export const placeFor = (name: string, folder = workFolder()) => folder && !/[/\\]/.test(name) ? `${folder.replace(/[/\\]$/, '')}/${name}` : name;
/** The save window of the desktop app for a file of one kind, asked once; null when the person cancels. */
export async function askSavePath(title: string, extension: string) {
  const { save } = await import('@tauri-apps/plugin-dialog');
  const name = `${fileName(title.replace(/\.[^.]*$/, ''))}.${extension}`;
  return save({ defaultPath: placeFor(name), filters: [{ name: extension.toUpperCase(), extensions: [extension] }] });
}
export async function saveFile(title: string, data: Blob, extension: string) {
  const name = `${fileName(title.replace(/\.[^.]*$/, ''))}.${extension}`;
  if (isDesktop()) {
    const { writeFile } = await import('@tauri-apps/plugin-fs');
    const path = await askSavePath(title, extension);
    if (!path) return false;
    await writeFile(path, new Uint8Array(await data.arrayBuffer()));
  } else {
    const url = URL.createObjectURL(data), a = document.createElement('a');
    a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return true;
}
const invoke = async <T>(command: string, parameters: object) => (await import('@tauri-apps/api/core')).invoke<T>(command, parameters as Record<string, unknown>);
/** Lets the user choose files on this computer (desktop app); null when they did not. */
export async function chooseFiles(name: string, extensions: string[]): Promise<File & { path: string } | null> {
  const { open } = await import('@tauri-apps/plugin-dialog');
  const folder = workFolder(), path = await open({ multiple: false, directory: false, filters: [{ name, extensions }], ...(folder && { defaultPath: folder }) });
  return path ? readFrom(path) : null;
}
export const baseName = (path: string) => path.split(/[/\\]/).pop() ?? path;
export const withPath = (bytes: BlobPart, path: string) => Object.assign(new File([bytes], baseName(path)), { path });
export const readFrom = async (path: string) => withPath(await invoke<ArrayBuffer>('read_document', { path }), path);
export async function choosePath(name: string, extension: string): Promise<string | null> {
  const { save } = await import('@tauri-apps/plugin-dialog');
  const ask = (defaultPath: string) => save({ defaultPath, filters: [{ name: extension.toUpperCase(), extensions: [extension] }] }), right = (path: string) => path.toLowerCase().endsWith(`.${extension}`);
  const path = await ask(placeFor(name));
  if (!path || right(path)) return path;
  // Not every system adds the extension. Asked again with it: then the system also says when that file is there already.
  const again = await ask(`${path}.${extension}`);
  if (again && !right(again)) throw new Error(`.${extension}?`);
  return again;
}
export const disk: Disk = {
  read: async path => textOfIfcx(new Uint8Array(await (await readFrom(path)).arrayBuffer())),
  save: (ask: Ask) => invoke('save_document', ask),
};
