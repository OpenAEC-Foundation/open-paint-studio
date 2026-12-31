// The .ifcx of a drawing. A file belongs to everyone: what other software or a colleague put in it stays, to the digit,
// and only what the user changed is changed. The comparing is done by the library all OpenAEC tools share
// (openaec/crates/openaec-file): the desktop app calls it when it writes, the browser has it as WebAssembly.
import { withIds, type PaintDocument } from '../shared/document.js';
import { drawingIfcx, placesOf, readIfcxText, maxBytes, places, type Places } from '../shared/ifcx.js';
import { fixFills, type RenderedCanvas } from './documentCommands.js';

type Render = (doc: PaintDocument) => Promise<RenderedCanvas>;
/** What Paint made of a file right after opening it: only what differs from this is a change by the user. */
type Was = { doc: PaintDocument; uri?: string; places: Places };
/** The file a drawing came from. It belongs to the file, not to undo. `path` is empty when it is not known. */
export type Opened = { path: string; text: string; name?: string; was?: Was };
/** `base` is what Paint would have written right after opening, `ours` what it writes now. */
export type Ask = { path: string; opened: { path: string; text: string; base: string } | null; ours: string; overwrite: boolean };
export type Refused = { why: string; clash: boolean };
export type Merge = (text: string, base: string, ours: string) => Promise<string>;

/** The drawing in a file. One without a drawing of Paint is an empty canvas, or the image of an older version. */
export async function openProject(text: string, render: Render, name?: string, retainVectors = true) {
  const file = readIfcxText(text);
  let doc = file.drawing;
  if (!doc) {
    const { width, height, uri, id } = file, start = { format: 'openaec-paint', version: 1, id, name: file.name, width, height, retainVectors } as const;
    // The object always gets the same name, so that a file that is opened twice gives the same drawing.
    doc = uri ? { ...start, background: 'transparent', operations: [{ type: 'image', id: imageId(id), data: uri, sourceSize: { width, height } }] } : { ...start, background: '#ffffff', operations: [] };
  }
  if (name) doc = { ...doc, name: name.trim().slice(0, 120) || doc.name };
  doc = withIds(await fixFills(doc, render));
  const opened: Opened = { path: '', text, name: doc.name, was: { doc, uri: file.uri, places: file.places } };
  return { doc, opened, empty: !file.drawing && !file.uri, file };
}
const imageId = (id = '') => `${id.slice(0, 380)}/paint/photo`;
/** The drawing in the app right after opening is the one to compare with. */
export const nowShowing = (opened: Opened, doc: PaintDocument): Opened => ({ ...opened, name: doc.name, was: opened.was && { ...opened.was, doc } });

async function textsOf(drawing: PaintDocument, opened: Opened | null, render: Render) {
  const picture = async (doc: PaintDocument) => (await render(doc)).toDataURL('image/png');
  // After a restart only the text is known.
  const was = opened ? opened.was ?? (await openProject(opened.text, render, opened.name)).opened.was! : null;
  const doc = was && drawing === was.doc ? drawing : withIds(await fixFills(drawing, render)), at = placesOf(doc, was?.places ?? places);
  const write = (doc: PaintDocument, uri = '') => JSON.stringify(drawingIfcx(doc, uri, was?.places));
  if (!was) { const uri = await picture(doc); return { ours: write(doc, uri), base: null, still: null, was: { doc, uri, places: at } }; }
  const base = write(was.doc, was.uri), still = write(doc, was.uri);
  // Nothing changed, so not one byte does.
  if (base === still) return { ours: base, base, still: null, was };
  const uri = await picture(doc);
  // `still`: with the image as it was, for when someone else changed the drawing too and the image has to be made again.
  return { ours: write(doc, uri), base, still: was.uri === undefined ? null : { text: still, was: { doc, uri: was.uri, places: at } }, was: { doc, uri, places: at } };
}

/** The text of a new file, a download or a version in Docs, with everything that was in the opened one. */
export async function projectText(doc: PaintDocument, opened: Opened | null, render: Render, merge: Merge): Promise<{ text: string; opened: Opened }> {
  const { ours, base, was } = await textsOf(doc, opened, render);
  const text = !opened || base === null ? ours : base === ours ? opened.text : await merge(opened.text, base, ours);
  if (text.length > maxBytes) throw new Error('IFCX exceeds 128 MB');
  return { text, opened: { path: '', text, name: was.doc.name, was } };
}

/** The desktop app: writes the file itself. What someone else saved in it since stays; what both changed is refused. */
export interface Disk { read(path: string): Promise<string>; save(ask: Ask): Promise<{ opened: { text: string }; merged: boolean }> }
export async function saveProject(doc: PaintDocument, opened: Opened | null, path: string, render: Render, disk: Disk): Promise<{ opened: Opened; merged: boolean }> {
  const { ours, base, still, was } = await textsOf(doc, opened, render), own = opened?.path === path;
  if (ours.length > maxBytes) throw new Error('IFCX exceeds 128 MB');
  const from = opened && base !== null ? { path: opened.path, text: opened.text, base } : null;
  const save = (text: string) => disk.save({ path, opened: from, ours: text, overwrite: !own });
  let kept = was, result: Awaited<ReturnType<Disk['save']>>;
  try { result = await save(ours); }
  catch (error) {
    // The image of the whole always differs when two people drew. It follows from the drawing, so it is no reason to refuse.
    if (!own || !still || !(error as Refused)?.clash) throw error;
    result = await save(still.text); kept = still.was;
  }
  if (result.merged && ours !== base) await freshImage(path, kept, render, disk).catch(() => { /* the drawing itself is saved */ });
  return { opened: { path, text: result.opened.text, name: kept.doc.name, was: kept }, merged: result.merged };
}
/** The image of a file in which the drawings of two people came together. */
async function freshImage(path: string, mine: Was, render: Render, disk: Disk) {
  const text = await disk.read(path), { opened } = await openProject(text, render), { doc, uri, places } = opened.was!;
  // Someone else changed another part of the file: the image that was just written is the right one.
  const seen = (doc: PaintDocument) => JSON.stringify([doc.width, doc.height, doc.background, doc.operations]);
  if (uri === undefined || (uri === mine.uri && seen(doc) === seen(mine.doc))) return;
  const now = (await render(doc)).toDataURL('image/png');
  if (now !== uri) await disk.save({ path, opened: { path, text, base: JSON.stringify(drawingIfcx(doc, uri, places)) }, ours: JSON.stringify(drawingIfcx(doc, now, places)), overwrite: false });
}
