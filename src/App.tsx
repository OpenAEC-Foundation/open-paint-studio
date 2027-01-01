import { lazy, Suspense, useState, useEffect, useRef, useCallback, type PointerEvent, type ComponentType, type CSSProperties } from 'react';
import { Bot, Paintbrush, Eraser, PaintBucket, Pipette, Minus, Square, Circle, Type, FilePlus2, FolderOpen, Download, Save, Grid2X2, Scan, ZoomIn, ZoomOut, Trash2, ChevronRight, Check, Image as ImageIcon, Clock3, Crop, RotateCw, FlipHorizontal2, Scaling, RotateCcw, FlipVertical2, MousePointer2, SlidersHorizontal, Contrast, Blend, PanelRight, Maximize2, CheckCheck, X, ImagePlus, Stamp } from 'lucide-react';
import TitleBar from './components/TitleBar';
import { releaseVersion } from './version';
import { encodeRasterIfcx, textOfIfcx, readIfcxText, maxBytes as maxIfcxBytes } from '../shared/ifcx';
import { nowShowing, openProject, projectText, saveProject, type Disk, type Opened, type Refused } from './project';
import { loadMerge } from './merge';
import saverUrl from './openaec-kit/openaec-file.wasm?url';
import { schemaVersion } from '../shared/schema';
import Dialog, { formActions } from './components/Dialog';
import SizeField from './components/SizeField';
import Drawer from './components/Drawer';
import RibbonGroup from './components/ribbon/RibbonGroup';
import RibbonTab from './components/ribbon/RibbonTab';
import RibbonMenu from './components/ribbon/RibbonMenu';
import { documentSchema, withIds, newDocument, drawOperation, type PaintDocument, type Operation, type Point } from '../shared/document';
import { renderDocument } from './render';
import { onDraftsCleared, askSavePath, baseName, chooseFiles, choosePath, disk, readFrom, withPath, fileName, restoreDrafts, saveDrafts, releaseDrafts, fingerprint, type OpenTabs, saveFile, isDesktop, readSetting, writeSetting } from './storage';
import { labels, type Label } from './labels';
import { helpTexts } from './helpTexts';
import { follow, handlesOf, isAttached, onTop, operationBounds, moveBack, moveEnd, moveInView, reshape, scaleInView, transformPoint, type Handle, transformedOperation, visibleBounds, withFills, type Matrix, type Bounds } from '../shared/geometry';
import { fixFills, flatten, recolorFill } from './documentCommands';
import { documentSvg } from '../shared/svg';
import type { Adjustments } from '../shared/adjustments';
import { decodeFile, bytesToDataUrl, supportedFormats, imageFileAccept } from './images';
import type { PaintHost } from './siteAppTools';
import { installSiteAppTools } from './supercloud/appTools';
import { HOST_PREFERENCES, waitForHost, hostLanguage, hostTheme, type SiteHost } from './supercloud/host';
import { docsFormats, formatOf, nameFor, openFromDocs, canSaveVersion, saveVersion, saveAs as saveAsInDocs, hostErrorMessage, type DocsFile, type DocsFormat, type OpenedDocsFile, type SaveOutcome } from './supercloud/docs';
import { isPlatformBuild, publicAsset } from './supercloud/platform';
import { OPENAEC_HOUSE_STYLE, OPENAEC_PALETTE, loadHouseStyle, rasteriseLogo, WATERMARK_OPACITY, type HouseStyle } from './huisstijl';
import HuisstijlDialog from './components/HuisstijlDialog';
import { apply, checkParams, notOfKind, type Context, type Params } from './module/commands';
import { execute, NotNow, onCommand, Told, type About, type By } from './openaec-kit/session';
import { aboutLabels, atOnce, ChangedMeanwhile, changesDrawing, startPaintSession, type Bridge } from './paintSession';
import { inApp, readBytes, saveDocument } from './openaec-kit/file';
import { assistantWrite, chosenBefore, continueStep, frontOf, rememberChosen, samePath, startPaintAgent, tellFront, type AgentWindow, type Continue } from './paintAgent';
// Only in the desktop app, and only loaded there.
const AiDialog = lazy(() => import('./components/AiDialog'));
import { match } from './keys';

type Tool = Exclude<Operation['type'], 'image'> | 'picker' | 'crop' | 'select';
const tools: { id: Tool; key: string; icon: ComponentType<{ size?: number }> }[] = [
  { id: 'brush', key: 'B', icon: Paintbrush }, { id: 'eraser', key: 'E', icon: Eraser }, { id: 'fill', key: 'F', icon: PaintBucket }, { id: 'picker', key: 'I', icon: Pipette },
  { id: 'line', key: 'L', icon: Minus }, { id: 'rectangle', key: 'R', icon: Square }, { id: 'ellipse', key: 'O', icon: Circle }, { id: 'text', key: 'T', icon: Type }, { id: 'crop', key: 'C', icon: Crop }, { id: 'select', key: 'V', icon: MousePointer2 },
];
/** One open drawing. The tab in front lives in the state of the app; its entry in the list is brought up to date when another tab comes in front. */
/** `chosen`: the person opened or saved its file, so an assistant may save it there too (Front.chosen). */
type Tab = { id: string; doc: PaintDocument; past: PaintDocument[]; future: PaintDocument[]; savedDoc: PaintDocument | null; docsFile: DocsFile | null; opened: Opened | null; chosen: boolean };
const newTab = (id: string, doc: PaintDocument, more: Partial<Tab> = {}): Tab => ({ id, doc, past: [], future: [], savedDoc: null, docsFile: null, opened: null, chosen: false, ...more });
/** What a tab is called: its file on this computer, or what the file will be called. */
const titleOf = (tab: Tab) => tab.opened?.path ? baseName(tab.opened.path) : `${tab.doc.name}.ifcx`;
// By the time of saving there may be no network: it is asked for as soon as a file is opened.
const saver = loadMerge(async () => { const response = await fetch(saverUrl); if (!response.ok) throw new Error(String(response.status)); return response.arrayBuffer(); });
const refusal = (error: unknown) => typeof error === 'object' && error !== null && 'why' in error ? error as Refused : null;
/** Whether closing the tab would lose work. A file that was made empty is a change too. */
const isUnsaved = (tab: Tab) => tab.doc !== tab.savedDoc && (tab.doc.operations.length > 0 || tab.docsFile !== null || tab.opened !== null);
const maxTabs = 20;
/** AI assistants come in through the desktop app only (paintAgent.ts): not in a browser, not in the SuperCloud workplace. */
const agentHere = inApp && !isPlatformBuild;
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
/** The drawing scaled to width × height, as a data URL: for the assistant of the site and for document.preview. */
async function captureDrawing(document: PaintDocument, width: number, height: number, type: 'image/png' | 'image/jpeg' = 'image/png') {
  const rendered = await renderDocument(document), small = window.document.createElement('canvas');
  small.width = width; small.height = height;
  const ctx = small.getContext('2d')!; ctx.imageSmoothingQuality = 'high';
  if (type === 'image/jpeg') { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, width, height); }
  ctx.drawImage(rendered, 0, 0, width, height);
  return small.toDataURL(type, 0.8);
}
/** Whether a color needs something dark behind it to be read. */
const isPale = (hex: string) => { const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)); return .2126 * r + .7152 * g + .0722 * b > 150; };
type Press = { time: number; x: number; y: number; drawing: boolean };

function Action({ icon: Icon, label, onClick, disabled, active }: { icon: ComponentType<{ size?: number }>; label: string; onClick: () => void; disabled?: boolean; active?: boolean }) {
  return <button className={`action ${active ? 'selected' : ''}`} onClick={onClick} disabled={disabled}><Icon size={21}/><span>{label}</span></button>;
}

// The five OpenAEC-Blueprint themes (data-oa-theme). Themes saved before the Blueprint migration map to their counterpart.
const themes = [['light', 'light'], ['dark', 'dark'], ['blueprint', 'blueprint'], ['high-contrast-dark', 'highContrastDark'], ['high-contrast-light', 'highContrastLight']] as const;
type Theme = typeof themes[number][0];
const asFile = (opened: OpenedDocsFile) => new File([opened.bytes as BlobPart], opened.file.name);
const legacyThemes: Record<string, Theme> = { forge: 'dark', openaec: 'dark', contrast: 'high-contrast-dark' };
function savedTheme(): Theme {
  const saved = readSetting('paint-theme') || 'light';
  return themes.some(([id]) => id === saved) ? saved as Theme : legacyThemes[saved] ?? 'light';
}

export default function App() {
  const [doc, setDoc] = useState<PaintDocument>(() => newDocument());
  const [past, setPast] = useState<PaintDocument[]>([]), [future, setFuture] = useState<PaintDocument[]>([]);
  const [tool, setTool] = useState<Tool>('brush'), [color, setColor] = useState('#1C1917'), [size, setSize] = useState(8), [opacity, setOpacity] = useState(100), [filled, setFilled] = useState(false);
  const [language, setLanguage] = useState<'en' | 'nl'>(() => readSetting('paint-language') === 'en' ? 'en' : 'nl');
  const [theme, setTheme] = useState<Theme>(savedTheme);
  const t = useCallback((key: Label) => labels[language][key], [language]);
  const [tab, setTab] = useState('home'), [fileOpen, setFileOpen] = useState(false), [modal, setModal] = useState('');
  /** The window "Verbinden met AI" stays once it was open, so that closing it gives the focus back as the others do. */
  const [aiOpened, setAiOpened] = useState(false);
  if (modal === 'ai' && !aiOpened) setAiOpened(true);
  const [zoom, setZoom] = useState(75), [grid, setGrid] = useState(false), [position, setPosition] = useState<Point>({ x: 0, y: 0 });
  // Draw at physical screen resolution (zoom x devicePixelRatio) so lines stay crisp instead of being bitmap-scaled by CSS.
  const displayScale = Math.min(Math.max(0.1, zoom / 100 * (window.devicePixelRatio || 1)), Math.sqrt(16_000_000 / (doc.width * doc.height)));
  const pixelWidth = Math.max(1, Math.round(doc.width * displayScale)), pixelHeight = Math.max(1, Math.round(doc.height * displayScale));
  const [draftStatus, setDraftStatus] = useState<Label>('saving'), [loaded, setLoaded] = useState(false), [toast, setToast] = useState('');
  const [text, setText] = useState('OpenAEC'), [newWidth, setNewWidth] = useState(1200), [newHeight, setNewHeight] = useState(800), [newName, setNewName] = useState('Untitled'), [newBackground, setNewBackground] = useState('#ffffff');
  const [busy,setBusy]=useState(false),[focus,setFocus]=useState(false),[inspectorOpen,setInspectorOpen]=useState(true);
  const [selection,setSelection]=useState<number|'all'|null>(null),[transient,setTransient]=useState<PaintDocument|null>(null);
  const [textBox,setTextBox]=useState<{at:Point;index?:number;from?:Operation[]}|null>(null),[textFont,setTextFont]=useState<'sans-serif'|'serif'|'monospace'>('sans-serif'),[textBold,setTextBold]=useState(false);
  const [corrections,setCorrections]=useState<Adjustments>({brightness:0,contrast:0,saturation:100}),[formats,setFormats]=useState<{format:string;description:string}[]>([]);
  const objectDrag=useRef<{indices:number[];at:Point;operations:Operation[];bounds:Bounds;handle:Handle|null;from:Operation[];next:Operation[];last?:{at:Point;straight:boolean}}|null>(null);
  const canvas = useRef<HTMLCanvasElement>(null), preview = useRef<HTMLCanvasElement>(null), workspace = useRef<HTMLDivElement>(null), input = useRef<HTMLInputElement>(null), projectInput = useRef<HTMLInputElement>(null);
  const gesture = useRef<Operation | null>(null), ready = useRef(false);
  // The SuperCloud workplace (src/supercloud): the host, the open file from Docs and the document as last opened or saved there.
  const [docsHost, setDocsHost] = useState<SiteHost | null>(null), [docsFile, setDocsFile] = useState<DocsFile | null>(null), [savedDoc, setSavedDoc] = useState<PaintDocument | null>(null);
  const [opened, setOpened] = useState<Opened | null>(null), [fileChosen, setFileChosen] = useState(false);
  const [docsList, setDocsList] = useState<{ id: string; name: string; modified: string }[] | null>(null), [saveAsName, setSaveAsName] = useState(''), [saveAsFormat, setSaveAsFormat] = useState<DocsFormat>('png');
  const docsDirty = docsHost !== null && savedDoc !== doc;
  const [tabId, setTabId] = useState('current'), [tabs, setTabs] = useState<Tab[]>(() => [newTab('current', doc)]);
  // The IFCX file picked in the open window, with what its details show; `docs` when it comes from Docs.
  const [chosen, setChosen] = useState<{ file: File; width: number; height: number; schemaVersion?: string; empty: boolean; docs?: OpenedDocsFile } | null>(null);
  // The house style of the company (huisstijl.ts): its colours and logo. Without one everything stays OpenAEC.
  const [houseStyle, setHouseStyle] = useState<HouseStyle>(OPENAEC_HOUSE_STYLE), houseStyleTurn = useRef(0), houseStyleNow = useRef(houseStyle);
  houseStyleNow.current = houseStyle;
  /** A choice made in the dialog: a look that was already under way must not undo it. */
  const chooseHouseStyle = useCallback((next: HouseStyle) => { houseStyleTurn.current++; setHouseStyle(next); }, []);
  useEffect(() => {
    // Another OpenAEC tool may choose another house style meanwhile (actief.json): look again when the window comes back.
    const look = () => {
      const turn = ++houseStyleTurn.current;
      // The logo is only read again when the folder or its logo file changed; the rest is compared without it.
      const same = (a: HouseStyle, b: HouseStyle) => a.logo === b.logo && JSON.stringify({ ...a, logo: null }) === JSON.stringify({ ...b, logo: null });
      void loadHouseStyle(houseStyleNow.current).then(next => { if (turn === houseStyleTurn.current) setHouseStyle(now => same(now, next) ? now : next); });
    };
    look(); window.addEventListener('focus', look);
    return () => { houseStyleTurn.current++; window.removeEventListener('focus', look); };
  }, []);

  // Asked in the app itself: the desktop window has no synchronous window.confirm, so its answer came after the replacement.
  const [question, setQuestion] = useState<{ message: string; action: Label; resolve: (yes: boolean) => void } | null>(null);
  const ask = useCallback((message: Label, action: Label) => new Promise<boolean>(resolve => setQuestion(open => { open?.resolve(false); return { message: t(message), action, resolve }; })), [t]);
  const answer = useCallback((yes: boolean) => { question?.resolve(yes); setQuestion(null); }, [question]);
  const [toastAction, setToastAction] = useState<{ label: string; run: () => void } | null>(null);
  const notify = useCallback((message: string, action?: { label: string; run: () => void }) => { setToast(message); setToastAction(action ?? null); }, []);
  /** What an assistant did that the person has to know of: it stays until they close it. */
  const [lasting, setLasting] = useState('');
  const fail = useCallback((error: unknown) => {
    const issue = (error as { issues?: { message: string }[] } | null)?.issues?.[0]; // zod reports a list as its message
    notify(issue?.message ?? (error instanceof Error ? error.message : String(error)));
  }, [notify]);
  // The assistant of the site edits this document (siteAppTools.ts, browser build only). Its calls can follow each
  // other before React renders, so the latest document, history and tabs are kept in a ref.
  /** For the assistant below: saves the tab in front in Docs. */
  const exportToDocs = useRef<NonNullable<PaintHost['exportToDocs']>>(async () => { throw new Error('geen_docs: Paint is hier niet met Docs verbonden'); });
  const live = useRef({ doc, past, future, tool, color, size, opacity, filled, busy, asking: false, loaded, docsFile, docsDirty, savedDoc, opened, chosen: fileChosen, tabId, tabs, textBox, text, textFont, textBold });
  live.current = { doc, past, future, tool, color, size, opacity, filled, busy: busy || question !== null, asking: question !== null, loaded, docsFile, docsDirty, savedDoc, opened, chosen: fileChosen, tabId, tabs, textBox, text, textFont, textBold };
  const startBusy = useCallback(() => { live.current = { ...live.current, busy: true }; setBusy(true); }, []);
  // What is the person's and what an assistant did (paintAgent.ts). An assistant may close only a tab that it opened or made
  // itself and that the person did not change (agentTabs), and take back only its own steps (agentMade: the drawings its steps
  // gave). agentStep is set while an assistant's change goes in; every other change is the person's.
  const agentTabs = useRef(new Set<string>()), agentMade = useRef(new WeakSet<PaintDocument>()), agentStep = useRef(false);
  /** The command of the module that an assistant gives now (bridge.before), until it runs (bridge.run). */
  const agentRun = useRef<string | null>(null);
  const changed = useCallback((id: string, doc: PaintDocument) => { if (agentStep.current) agentMade.current.add(doc); else agentTabs.current.delete(id); }, []);
  /** Does `work` as an assistant's step: what it changes is the assistant's. */
  const asAgent = useCallback(<T,>(work: () => T): T => { const was = agentStep.current; agentStep.current = true; try { return work(); } finally { agentStep.current = was; } }, []);
  const commit = useCallback((next: PaintDocument) => {
    const parsed = documentSchema.parse(withIds(next)), { doc: before, past: history } = live.current, nextPast = [...history.slice(-39), before];
    changed(live.current.tabId, parsed);
    live.current = { ...live.current, doc: parsed, past: nextPast, future: [] };
    setPast(nextPast); setFuture([]); setDoc(parsed);
    return parsed;
  }, [changed]);
  /** Every open drawing, with the one in front as it is now. */
  const allTabs = useCallback(() => live.current.tabs.map(tab => {
    if (tab.id !== live.current.tabId) return tab;
    const { doc, past, future, savedDoc, docsFile, opened, chosen } = live.current;
    return { id: tab.id, doc, past, future, savedDoc, docsFile, opened, chosen };
  }), []);
  const showTab = useCallback((list: Tab[], id: string) => {
    const { doc, past, future, savedDoc, docsFile, opened, chosen } = list.find(tab => tab.id === id)!;
    live.current = { ...live.current, doc, past, future, savedDoc, docsFile, opened, chosen, tabId: id, tabs: list, textBox: null };
    setTabs(list); setTabId(id); setDoc(doc); setPast(past); setFuture(future); setSavedDoc(savedDoc); setDocsFile(docsFile); setOpened(opened); setFileChosen(chosen);
    setSelection(null); setTransient(null); setTextBox(null); gesture.current = null; objectDrag.current = null;
  }, []);
  /** The result of something that took time, for the drawing it was made from; false when that has changed or is closed. */
  const commitTo = useCallback((id: string, base: PaintDocument, next: PaintDocument) => {
    if (live.current.tabId === id) { if (live.current.doc !== base) return false; commit(next); return true; }
    if (live.current.tabs.find(tab => tab.id === id)?.doc !== base) return false;
    const doc = documentSchema.parse(withIds(next)), list = live.current.tabs.map(tab => tab.id === id ? { ...tab, doc, past: [...tab.past.slice(-39), base], future: [] } : tab);
    changed(id, doc);
    live.current = { ...live.current, tabs: list }; setTabs(list);
    return true;
  }, [changed, commit]);
  const finish = useCallback((id: string, base: PaintDocument, next: PaintDocument) => {
    const done = commitTo(id, base, next);
    if (!done && live.current.tabs.some(tab => tab.id === id)) notify(t('changedMeanwhile'));
    return done;
  }, [commitTo, notify, t]);
  /** Changes a tab after something that took time: another tab may be in front by now. */
  const patchTab = useCallback((id: string, patch: Partial<Pick<Tab, 'savedDoc' | 'docsFile' | 'opened' | 'chosen'>>) => {
    if (live.current.tabId !== id) { const list = live.current.tabs.map(tab => tab.id === id ? { ...tab, ...patch } : tab); live.current = { ...live.current, tabs: list }; setTabs(list); return; }
    live.current = { ...live.current, ...patch };
    if (patch.savedDoc !== undefined) setSavedDoc(patch.savedDoc);
    if (patch.docsFile !== undefined) setDocsFile(patch.docsFile);
    if (patch.opened !== undefined) setOpened(patch.opened);
    if (patch.chosen !== undefined) setFileChosen(patch.chosen);
  }, []);
  // A fill takes a moment on a large drawing. Drawing goes on meanwhile: fills wait for each other, and one that finds
  // its drawing changed looks again.
  const fills = useRef<{ jobs: { id: string; cancelled: boolean }[]; last: Promise<void> }>({ jobs: [], last: Promise.resolve() });
  const [filling, setFilling] = useState(0);
  const addFill = useCallback((op: Operation) => {
    const job = { id: live.current.tabId, cancelled: false }, { jobs } = fills.current;
    jobs.push(job); setFilling(jobs.length);
    fills.current.last = fills.current.last.then(async () => {
      let size = Infinity;
      while (!job.cancelled) {
        const front = live.current.tabId === job.id, base = front ? live.current.doc : live.current.tabs.find(tab => tab.id === job.id)?.doc;
        if (!base) return;
        const fixed = await fixFills({ ...base, operations: [...base.operations, op] }, renderDocument);
        if (job.cancelled || fixed.operations.every((item, i) => item === base.operations[i])) return; // nothing to color
        // The drawing changed meanwhile, and now it would run far beyond what was filled: its outline is gone.
        const made = fixed.operations.find(item => item.type === 'fill' && !base.operations.includes(item)), area = made?.type === 'fill' && made.region ? made.region.width * made.region.height : 0;
        if (area > size * 1.5) return;
        size = area || size;
        while (objectDrag.current && live.current.tabId === job.id) await new Promise(resolve => setTimeout(resolve, 30)); // it holds places in the list
        if (!commitTo(job.id, base, fixed)) continue;
        if (live.current.tabId === job.id) {
          // A fill comes in between or goes.
          const moved = (index: number) => follow(base.operations, fixed.operations, index);
          setSelection(selected => typeof selected === 'number' ? moved(selected) >= 0 ? moved(selected) : null : selected);
        }
        return;
      }
    }).catch(fail).finally(() => { jobs.splice(jobs.indexOf(job), 1); setFilling(jobs.length); });
  }, [commitTo, fail]);
  const add = useCallback(async (op: Operation) => {
    const { doc: base, tabId: id } = live.current, next = { ...base, operations: [...base.operations, op] };
    if (op.type === 'fill' && base.retainVectors) { addFill(op); return; }
    try {
      if (base.retainVectors) { commit(next); setSelection(next.operations.length - 1); return; }
      startBusy();
      const image = await renderDocument({ ...next, background: 'transparent' });
      finish(id, base, { ...next, operations: [{ type: 'image', data: image.toDataURL('image/png'), sourceSize: { width: base.width, height: base.height } }] });
    } catch (error) { fail(error); }
    finally { if (!base.retainVectors) setBusy(false); }
  }, [addFill, commit, fail, finish, startBusy]);
  /** The text being typed as the object it becomes, and where: -1 for a new one. Null without text. */
  const typedText = () => {
    const { textBox: open, text: typed, color, size, opacity, textFont: fontFamily, textBold: bold, doc: base } = live.current;
    if (!open || !typed.trim()) return null;
    // The text may have another place since it was opened, or be gone; then this becomes a text of its own.
    const { from, index: was } = open, same = was !== undefined && from?.length === base.operations.length && base.operations[was]?.type === 'text';
    const index = was === undefined || !from ? -1 : same ? was : follow(from, base.operations, was), existing = base.operations[index];
    const op = { ...(existing?.type === 'text' ? existing : { type: 'text' as const, at: open.at }), text: typed, color, size: Math.max(1, size), opacity: opacity / 100, fontFamily, bold };
    return { index, op, base, edits: existing?.type === 'text' };
  };
  /** Puts the text being typed in the drawing it is typed in, at once: before what the person does next. Nothing happens without text. */
  const applyText = useCallback(async () => {
    const typed = typedText();
    if (!typed) return;
    const { index, op, base } = typed;
    live.current = { ...live.current, textBox: null }; setTextBox(null);
    if (index < 0) await add(op);
    else try { commit({ ...base, operations: base.operations.map((item, i) => i === index ? op : item) }); } catch (error) { fail(error); }
  }, [add, commit, fail]);
  /** The text the person placed (Place, Ctrl+Enter) goes in through draw.shapes, or object.update for a text it changes:
   * the same object, selection and step to undo as applyText gives. What those do not take, such as a size above 200, as before. */
  const placing = useRef<{ id: string; object?: string } | null>(null);
  async function placeText() {
    const typed = typedText();
    if (!typed) return;
    const { index, op, edits } = typed, look = { text: op.text, color: op.color, size: op.size, opacity: op.opacity, font: op.fontFamily, bold: op.bold };
    const [id, params]: [string, Params] = index < 0 ? ['draw.shapes', { shapes: [{ kind: 'text', at: op.at, ...look }] }] : ['object.update', { index, ...look }];
    try { if (index >= 0 && !edits) throw new Error('not a text'); checkParams(id, params); } catch { await applyText(); return; }
    const { textBox: open, tabId: tab } = live.current;
    live.current = { ...live.current, textBox: null }; setTextBox(null);
    // As applyText: at once, busy only while a drawing without vectors becomes one image again.
    const vector = live.current.doc.retainVectors;
    if (!vector) startBusy();
    placing.current = { id, object: 'id' in op ? op.id : undefined };
    try {
      await execute(id, params);
      if (index < 0 && vector) setSelection(live.current.doc.operations.length - 1);
    } catch (error) {
      // Typed text is never lost: back in its field, or, when another drawing is in front now, in its own drawing.
      if (!vector) setBusy(false);
      await keepText(tab, open!, op, error);
    } finally { placing.current = null; if (!vector) setBusy(false); }
  }
  async function keepText(tab: string, open: NonNullable<typeof textBox>, op: Extract<Operation, { type: 'text' }>, error: unknown) {
    const there = allTabs().find(item => item.id === tab);
    if (live.current.tabId === tab || !there) {
      if (live.current.tabId !== tab) return notify(t('textGone'));
      live.current = { ...live.current, textBox: open, text: op.text }; setText(op.text); setTextBox(open);
      const why = error instanceof ChangedMeanwhile || error instanceof NotNow ? '' : ` ${error instanceof Error ? error.message : String(error)}`;
      notify(`${t('textBack')}${why}`); return;
    }
    const { doc: base } = there, at = 'id' in op ? base.operations.findIndex(item => item.id === op.id && item.type === 'text') : -1;
    const { id: _, ...fresh } = op, raw = { ...base, operations: at >= 0 ? base.operations.map((item, i) => i === at ? op : item) : [...base.operations, fresh] };
    try { if (finish(tab, base, await flatten(raw, renderDocument))) notify(`${t('textPlacedThere')} ${titleOf(there)}`); } catch (error) { fail(error); }
  }
  /** Before something that works on the whole drawing: what the user already typed and filled belongs to it. */
  const prepare = useCallback(async () => {
    startBusy();
    await applyText(); await fills.current.last; startBusy();
    return { id: live.current.tabId, base: live.current.doc, opened: live.current.opened };
  }, [applyText, startBusy]);
  /** What a tab knows of its file, with the drawing as it is in the app: the same one, not a copy. */
  const knownOf = (more: Partial<Tab>, doc: PaintDocument): Partial<Tab> => ({ ...more, ...(more.savedDoc !== undefined ? { savedDoc: doc } : {}), ...(more.opened ? { opened: nowShowing(more.opened, doc) } : {}) });
  /** The tab in front is new and nobody touched it: what is opened may go there. */
  const untouched = useCallback(() => { const { doc, past, future, docsFile, textBox: typing } = live.current; return !doc.operations.length && !past.length && !future.length && !docsFile && !typing; }, []);
  /** Opens a drawing in a tab of its own, or in the one in front when that is still untouched and `reuse` is set. */
  const openTab = useCallback((next: PaintDocument, more: Partial<Tab> = {}, reuse = false) => {
    const { tabId: id } = live.current;
    if (reuse && untouched()) {
      const opened = commit(next); setSelection(null);
      patchTab(id, { opened: null, ...knownOf(more, opened) });
      return opened;
    }
    if (live.current.tabs.length >= maxTabs) throw new Error(t('tooManyTabs'));
    const opened = documentSchema.parse(withIds(next)), tab = newTab(`tab-${crypto.randomUUID()}`, opened, knownOf(more, opened));
    void applyText(); // the text being typed stays in its own drawing
    showTab([...allTabs(), tab], tab.id);
    return opened;
  }, [allTabs, applyText, commit, patchTab, showTab, t, untouched]);
  /** After undo or redo a place in the list may be another object: then nothing is selected. */
  const keepPlaces = useCallback((before: Operation[], after: Operation[]) => {
    const same = (index: number) => before.length === after.length && before[index]?.type === after[index]?.type;
    setSelection(selected => typeof selected === 'number' && !same(selected) ? null : selected);
  }, []);
  const undo = useCallback(() => {
    const filling = fills.current.jobs.findLast(job => job.id === live.current.tabId && !job.cancelled);
    if (filling) { filling.cancelled = true; return true; } // the last thing done is a fill that is not there yet
    const { doc: current, past: history, future: ahead } = live.current;
    if (!history.length) return false;
    const previous = history[history.length - 1], nextPast = history.slice(0, -1), nextFuture = [current, ...ahead];
    live.current = { ...live.current, doc: previous, past: nextPast, future: nextFuture };
    setPast(nextPast); setFuture(nextFuture); setDoc(previous); keepPlaces(current.operations, previous.operations);
    return true;
  }, [keepPlaces]);
  const redo = useCallback(() => {
    const { doc: current, past: history, future: ahead } = live.current;
    if (!ahead.length) return false;
    const nextPast = [...history, current];
    live.current = { ...live.current, doc: ahead[0], past: nextPast, future: ahead.slice(1) };
    setPast(nextPast); setFuture(ahead.slice(1)); setDoc(ahead[0]); keepPlaces(current.operations, ahead[0].operations);
    return true;
  }, [keepPlaces]);
  useEffect(() => {
    let read: { tab: string; doc: PaintDocument } | undefined;
    const host: PaintHost = {
      document() { read = { tab: live.current.tabId, doc: live.current.doc }; return live.current.doc; },
      commit(next) {
        // The user goes on working while the assistant does.
        if (read?.tab !== live.current.tabId) throw new Error('bezig: er is een ander tabblad geopend, probeer het opnieuw');
        if (read.doc !== live.current.doc) throw new Error('bezig: de tekening is intussen gewijzigd, probeer het opnieuw');
        commit(next); setSelection(null); setTransient(null);
      },
      undo() {
        if (!undo()) return false;
        setSelection(null); setTransient(null);
        return true;
      },
      canUndo: () => live.current.past.length > 0,
      canRedo: () => live.current.future.length > 0,
      settings: () => ({ tool: live.current.tool, color: live.current.color, size: live.current.size, opacity: live.current.opacity / 100, filled: live.current.filled }),
      busy: () => live.current.busy || objectDrag.current !== null || !live.current.loaded || fills.current.jobs.length > 0,
      render: renderDocument,
      capture: captureDrawing,
      file() {
        const { docsFile: open, docsDirty: dirty } = live.current;
        return open && { naam: open.file.name, versie: open.file.version, alleenLezen: open.readOnly, nietOpgeslagen: dirty };
      },
      exportToDocs: request => exportToDocs.current(request),
    };
    return installSiteAppTools(host);
  }, [commit, undo]);
  const draft = useRef({ waiting: new Map<string, PaintDocument>(), stored: new Map<string, PaintDocument>(), files: new Map<string, (Opened & { chosen?: boolean }) | null>(), storedFiles: new Map<string, string>(), closed: new Set<string>(), list: '', storedList: '', failed: false, writing: 0, last: 0, pause: 0 });
  useEffect(() => {
    let active = true;
    // The workplace frame has no IndexedDB: Docs keeps the work there, so there is no draft and no message about it.
    if (isPlatformBuild) setLoaded(true);
    else restoreDrafts().then(async ({ tabs: saved, active: front, damaged, error }) => {
      const list: Tab[] = [], { stored } = draft.current;
      if (saved.some(tab => tab.document?.operations.some(op => op.type === 'fill' && !op.region))) setBusy(true); // an older draft: takes a moment
      for (const { id, document: draftDoc, saved: isSaved, file } of saved) {
        const fixed = withIds(draftDoc ? await fixFills(draftDoc, renderDocument).catch(() => draftDoc) : newDocument());
        if (fixed === draftDoc) stored.set(id, fixed);
        // A draft of before #22 does not say who chose its file: then it was the person.
        const { chosen, ...fromFile } = file ?? {};
        if (file?.path && (chosen ?? true)) rememberChosen(file.path);
        list.push(newTab(id, fixed, { ...(isSaved ? { savedDoc: fixed } : {}), ...(file ? { opened: fromFile as Opened, chosen: chosen ?? !!file.path } : {}) }));
        if (file) { draft.current.storedFiles.set(id, file.text); if (!isDesktop()) saver.ready().catch(() => {}); }
      }
      if (!active) return;
      showTab(list, front); saved.length = 0; // the promise stays, the drawings of tabs that are closed later must not
      if (damaged) notify(labels[readSetting('paint-language') === 'en' ? 'en' : 'nl'].draftDamaged);
      if (error) fail(error);
    }).catch(fail).finally(() => { if (active) { setBusy(false); setLoaded(true); } });
    if (isDesktop()) import('@tauri-apps/api/window').then(({ getCurrentWindow }) => getCurrentWindow().show()).catch(fail);
    return () => { active = false; };
  }, [fail, notify, showTab]);
  const openFileHandler = useRef(openFile);
  openFileHandler.current = openFile;
  useEffect(() => {
    if (!loaded || !isDesktop()) return;
    let active = true, processing = false;
    let unlisten: (() => void) | undefined;
    Promise.all([import('@tauri-apps/api/core'), import('@tauri-apps/api/event')]).then(async ([{invoke}, {listen}]) => {
      const consume = async () => {
        if (!active || processing) return;
        processing = true;
        let count = 0; const refused: string[] = [];
        try {
          while (active) {
            const path = await invoke<string | null>('launch_file');
            if (!path) break;
            const name = baseName(path);
            count++;
            // One file that cannot be read does not stop the others. Reading takes it off the list, also when it fails.
            try { if (!await openFileHandler.current(withPath(await invoke<ArrayBuffer>('read_launch_file'), path))) refused.push(name); }
            catch (error) { refused.push(name); fail(error); }
          }
          if (count > 1 && refused.length) notify(`${labels[document.documentElement.lang === 'en' ? 'en' : 'nl'].notOpened} ${refused.join(', ')}`);
        } catch (error) { fail(error); }
        finally { processing = false; }
      };
      unlisten = await listen('paint-open-files', () => void consume());
      if (!active) { unlisten(); return; }
      await consume();
    }).catch(fail);
    return () => { active = false; unlisten?.(); };
  }, [loaded, fail, notify]);
  const openDocsFileHandler = useRef(openDocsFile);
  openDocsFileHandler.current = openDocsFile;
  // The SuperCloud workplace: wait for the host (only the platform build waits), take its language and theme, and open
  // the file the user started Paint with.
  useEffect(() => {
    if (!loaded) return;
    let active = true, onPreferences: (() => void) | undefined;
    const applyPreferences = (host: SiteHost) => {
      const nextLanguage = hostLanguage(host.taal), nextTheme = hostTheme(host.thema);
      if (nextLanguage) setLanguage(nextLanguage);
      if (nextTheme) setTheme(nextTheme);
    };
    waitForHost(isPlatformBuild ? 3000 : 0).then(async host => {
      if (!host || !active) return;
      setDocsHost(host); applyPreferences(host);
      onPreferences = () => applyPreferences(host);
      window.addEventListener(HOST_PREFERENCES, onPreferences);
      if (host.initialFileId) await openDocsFileHandler.current(host, host.initialFileId);
    }).catch(fail);
    return () => { active = false; if (onPreferences) window.removeEventListener(HOST_PREFERENCES, onPreferences); };
  }, [loaded, fail]);
  useEffect(() => {
    if (isDesktop()) import('@tauri-apps/api/window').then(({getCurrentWindow}) => getCurrentWindow().setTitle(`${doc.name} — OpenAEC Paint Studio`)).catch(fail);
  }, [doc.name, fail]);
  useEffect(() => {
    document.documentElement.dataset.oaTheme = theme; document.documentElement.lang = language;
    writeSetting('paint-theme', theme); writeSetting('paint-language', language);
  }, [theme, language]);
  // Save the drafts at once. Saving a large photo takes a while, so then not with every stroke; what still waits goes
  // when the window closes, and what could not be stored is tried again with the next.
  const flushDraft = useCallback(() => {
    const state = draft.current, { waiting, stored, closed, list, files, storedFiles } = state;
    if (!waiting.size && !closed.size && !files.size && list === state.storedList) return;
    const drawings = [...waiting], from = [...files], gone = [...closed], open = JSON.parse(list) as OpenTabs, began = Date.now();
    waiting.clear(); closed.clear(); files.clear(); state.last = began;
    for (const [id, file] of from) if (file) storedFiles.set(id, file.text); else storedFiles.delete(id);
    for (const id of gone) storedFiles.delete(id);
    state.storedList = list; state.writing++;
    for (const [id, value] of drawings) stored.set(id, value);
    saveDrafts(drawings, open, gone, from).then(() => { state.pause = Math.min(500, 4 * (Date.now() - began)); state.failed = false; }).catch(async () => {
      // Perhaps one is too large: the others need not suffer from it.
      state.failed = false;
      for (const file of from) await saveDrafts([], JSON.parse(state.list) as OpenTabs, [], [file]).catch(() => { state.failed = true; storedFiles.delete(file[0]); });
      for (const one of drawings.length ? drawings.map(item => [item]) : [[]]) await saveDrafts(
        // Not over something newer that was stored in the meantime.
        one.filter(([id, value]) => stored.get(id) === value), JSON.parse(state.list) as OpenTabs, gone.filter(id => !stored.has(id))
      ).catch(() => {
        state.failed = true; state.storedList = ''; for (const id of gone) closed.add(id);
        for (const [id, value] of one) if (stored.get(id) === value) { stored.delete(id); if (!waiting.has(id)) waiting.set(id, value); }
      });
    }).finally(() => { state.writing--; showDraftStatus(); });
  }, []);
  function showDraftStatus() { const { waiting, failed, writing } = draft.current; if (failed) setDraftStatus('draftFailed'); else if (!waiting.size && !writing) setDraftStatus('saved'); }
  useEffect(() => onDraftsCleared(() => { draft.current.stored.clear(); draft.current.storedFiles.clear(); draft.current.storedList = ''; }), []);
  const frontTab = useRef<HTMLDivElement>(null);
  useEffect(() => { frontTab.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [tabId]);
  // Which tabs are open, in which order, and which of them hold nothing that is not in a file.
  const openTabs = loaded && !isPlatformBuild ? JSON.stringify({ ids: tabs.map(tab => tab.id), active: tabId, saved: Object.fromEntries(tabs.map(tab => tab.id === tabId ? { ...tab, doc, savedDoc } : tab).filter(tab => tab.doc === tab.savedDoc).map(tab => [tab.id, fingerprint(tab.doc)])) } satisfies OpenTabs) : '';
  useEffect(() => {
    if (!openTabs) return;
    const state = draft.current, { waiting, stored, closed } = state;
    state.list = openTabs;
    for (const tab of tabs) {
      const value = tab.id === tabId ? doc : tab.doc;
      if (stored.get(tab.id) === value) waiting.delete(tab.id); else waiting.set(tab.id, value);
      const file = tab.id === tabId ? opened : tab.opened, chosen = tab.id === tabId ? fileChosen : tab.chosen;
      // Who chose the file goes along when the file is stored; it changes with it.
      if (state.storedFiles.get(tab.id) === file?.text) state.files.delete(tab.id); else state.files.set(tab.id, file && { ...file, chosen });
    }
    if (!waiting.size && !closed.size && !state.files.size && state.list === state.storedList) { showDraftStatus(); return; }
    if (!state.failed) setDraftStatus('saving');
    const wait = state.last + state.pause - Date.now();
    if (wait <= 0) { flushDraft(); return; }
    const timer = setTimeout(flushDraft, wait);
    return () => clearTimeout(timer);
  }, [doc, opened, fileChosen, tabId, tabs, openTabs, flushDraft]);
  useEffect(() => {
    const leave = () => { flushDraft(); releaseDrafts(); };
    const back = (event: PageTransitionEvent) => { if (event.persisted) window.location.reload(); }; // brought back by the browser: another window may have the drafts now
    window.addEventListener('pagehide', leave); window.addEventListener('pageshow', back); document.addEventListener('visibilitychange', flushDraft);
    return () => { window.removeEventListener('pagehide', leave); window.removeEventListener('pageshow', back); document.removeEventListener('visibilitychange', flushDraft); };
  }, [flushDraft]);
  useEffect(() => {
    let active = true; ready.current = false;
    renderDocument(transient??doc, undefined, displayScale).then(rendered => {
      if (!active || !canvas.current) return;
      canvas.current.width = rendered.width; canvas.current.height = rendered.height;
      canvas.current.getContext('2d')!.drawImage(rendered, 0, 0);
      ready.current = true;
    }).catch(fail);
    return () => { active = false; };
  }, [doc, transient, fail, displayScale]);
  useEffect(() => { if (!toast) return; const timer = setTimeout(() => setToast(''), toastAction ? 12000 : 5000); return () => clearTimeout(timer); }, [toast, toastAction]);
  // The window Formaat wijzigen shows the size the drawing has, also when an assistant changed it meanwhile.
  useEffect(() => { if (modal === 'resize') { setNewWidth(doc.width); setNewHeight(doc.height); } }, [doc.width, doc.height]); // eslint-disable-line react-hooks/exhaustive-deps

  /** The document as a file: the exports and Docs use the same bytes. */
  const encode = useCallback(async (format: DocsFormat | 'ifcxb', doc: PaintDocument, opened: Opened | null, made?: (opened: Opened) => void): Promise<Blob> => {
    if (format === 'ifcx' || format === 'ifcxb') {
      // With everything that was in the opened file.
      const { text, opened: next } = await projectText(doc, opened, renderDocument, saver.merge), file = await encodeRasterIfcx(text, format === 'ifcxb');
      made?.(next);
      return file;
    }
    if (format === 'svg') {
      return new Blob([documentSvg(await fixFills(doc, renderDocument))], { type: 'image/svg+xml' });
    }
    const image = await renderDocument(format === 'jpeg' ? { ...doc, background: doc.background === 'transparent' ? '#ffffff' : doc.background } : doc);
    return new Promise<Blob>((resolve, reject) => image.toBlob(value => value ? resolve(value) : reject(new Error('Export failed')), `image/${format}`, .94));
  }, []);
  const reportDocsSave = useCallback((id: string, outcome: SaveOutcome, saved: PaintDocument, asNewFile: boolean, opened: Opened | null) => {
    if (outcome.kind === 'download') { notify(`${t('docsDownloaded')} ${outcome.name}`); return; }
    patchTab(id, { docsFile: { file: outcome.file, readOnly: false }, savedDoc: saved, opened });
    if (outcome.copy) notify(`${t('docsCopy')} ${outcome.file.name}`);
    else notify(asNewFile ? `${t('docsSavedAs')} ${outcome.file.name}` : t('docsSaved'));
  }, [notify, patchTab, t]);
  const openSaveAs = useCallback(() => {
    setSaveAsName((docsFile?.file.name ?? doc.name).replace(/\.(png|jpe?g|webp|svg|ifcxb?)$/i, ''));
    setSaveAsFormat(formatOf(docsFile?.file.name ?? '') ?? 'ifcx');
    setFileOpen(false); setModal('saveAs');
  }, [docsFile, doc.name]);
  const lastFile = useRef<{ doc?: PaintDocument; format?: string; time: number }>({ time: -Infinity });
  /** Whether this is a double click: the same drawing in the same format was asked for a moment ago. */
  const twice = useCallback((format: string) => {
    const { doc, format: before, time } = lastFile.current, now = performance.now();
    lastFile.current = { doc: live.current.doc, format, time: now };
    return doc === live.current.doc && before === format && now - time < 800 && !live.current.textBox;
  }, []);
  /** Saves in Docs; the tab keeps what is in the file now. An image is not a file to put a drawing back in. */
  const saveInDocs = useCallback(async (id: string, base: PaintDocument, opened: Opened | null, asNewFile: boolean, write: (encode: (format: DocsFormat) => Promise<Blob>) => Promise<SaveOutcome>) => {
    let next = opened;
    const outcome = await write(format => encode(format, base, opened, made => { next = made; }));
    reportDocsSave(id, outcome, base, asNewFile, next);
    return outcome;
  }, [encode, reportDocsSave]);
  const reopen = useRef<(path: string) => void>(() => undefined);
  /** The desktop app writes the file itself: once it has a place, saving goes there without asking. */
  const saveOnDisk = useCallback(async (id: string, base: PaintDocument, opened: Opened | null, elsewhere: boolean) => {
    const choose = (name: string) => { setBusy(false); return choosePath(name, 'ifcx'); }, named = () => `${fileName(base.name)}.ifcx`;
    let path: string | null = opened?.path && !elsewhere ? opened.path : await choose(opened?.path || named());
    for (let asked = false; ;) {
      if (!path) return;
      startBusy();
      try {
        const { opened: next, merged } = await saveProject(base, opened, path, renderDocument, disk), place = path;
        patchTab(id, { savedDoc: base, opened: next, chosen: true });
        rememberChosen(next.path || place);
        if (merged) notify(t('savedMerged'), { label: t('showChanges'), run: () => reopen.current(place) }); else notify(t('projectSaved'));
        return;
      } catch (error) {
        const refused = refusal(error);
        if (refused?.why === 'not_allowed' && !asked) { asked = true; path = await choose(path); continue; } // after a restart the user points at the file once more
        if (!refused?.clash) throw refused ? new Error(refused.why) : error;
        // Which object it is about, as the user knows it.
        const places = base.operations.filter(op => op.id && refused.why.includes(op.id)).map(op => op.type === 'text' ? `${t('text')} “${op.text.slice(0, 30)}”` : t(op.type));
        notify(`${t('clash')} ${[...new Set(places)].join(', ') || refused.why.split(': ').pop()}`, { label: t('saveAs'), run: () => saveAgain.current(true) });
        return;
      }
    }
  }, [startBusy, patchTab, notify, t]);
  const saveAgain = useRef<(elsewhere: boolean) => void>(() => undefined);
  const save = useCallback(async (elsewhere = false) => {
    if (live.current.busy || twice('save')) return; // a second click while the first is saving
    const { docsFile: file } = live.current;
    // In the workplace: a new version of the open file in Docs, in its own format; otherwise Save as.
    if (docsHost && !canSaveVersion(file)) { openSaveAs(); return; }
    try {
      const { id, base, opened } = await prepare();
      if (docsHost) { await saveInDocs(id, base, opened, false, write => saveVersion(docsHost, file!, write)); return; }
      if (isDesktop()) { await saveOnDisk(id, base, opened, elsewhere); return; }
      let next = opened;
      const content = await encode('ifcx', base, opened, made => { next = opened && made; }); setBusy(false);
      if (await saveFile(`${base.name}.ifcx`, content, 'ifcx')) { patchTab(id, { savedDoc: base, opened: next }); notify(t('projectSaved')); }
    } catch (error) { fail(docsHost ? hostErrorMessage(error) : error); }
    finally { setBusy(false); }
  }, [docsHost, encode, openSaveAs, prepare, twice, saveInDocs, saveOnDisk, patchTab, fail, notify, t]);
  // Not a double click. -Infinity, not 0: performance.now() counts from the page load, so 0 is not long ago in the first 800 ms.
  saveAgain.current = elsewhere => { lastFile.current.time = -Infinity; void command(elsewhere ? 'file.saveAs' : 'file.save'); };
  exportToDocs.current = async ({ naam, formaat }) => {
    if (!docsHost) throw new Error('geen_docs: Paint is hier niet met Docs verbonden');
    const { docsFile: file } = live.current, readOnly = file?.readOnly; // canSaveVersion makes `file` null for TypeScript
    if (naam === undefined && !canSaveVersion(file)) throw new Error(`opslaan_als_nodig: ${readOnly === undefined ? 'er is nog geen bestand' : readOnly ? 'het bestand is alleen-lezen' : 'Paint schrijft dit formaat niet'}; geef een naam`);
    try {
      // The tab in front now is the one that is saved, whatever comes in front meanwhile.
      const { id, base, opened } = await prepare();
      const outcome = await saveInDocs(id, base, opened, naam !== undefined, write => naam === undefined ? saveVersion(docsHost, file!, write) : saveAsInDocs(docsHost, naam, formaat ?? 'png', write));
      return outcome.kind === 'download' ? { gedownload: outcome.name } : { naam: outcome.file.name, versie: outcome.file.version, kopie: outcome.copy };
    } catch (error) { throw new Error(`docs_weigert: ${hostErrorMessage(error)}`); }
    finally { setBusy(false); }
  };
  /** The person's export: the drawing and its file at the click, and the place the person chose for it (exportAs). */
  const exporting = useRef<{ doc: PaintDocument; opened: Opened | null; path?: string } | null>(null);
  /**
   * The person's export, of the drawing as it is at the click, with the text being typed and the fills that are coming. In
   * the desktop app the save window comes next, outside the turn of the session, so an assistant never waits for the
   * person's answer; whatever it does meanwhile is not in the file. Then file.export writes that drawing, also when its tab
   * was closed meanwhile, where the person chose, as it is typed there (context, write). In the browser it is a download.
   */
  const exportAs = async (format: DocsFormat | 'ifcxb') => {
    if (live.current.busy || twice(format)) return;
    const extension = format === 'jpeg' ? 'jpg' : format;
    let shot: NonNullable<typeof exporting.current>;
    try { const { base, opened } = await prepare(); shot = { doc: base, opened }; } catch (error) { fail(error); return; } finally { setBusy(false); }
    const name = `${fileName(shot.doc.name)}.${extension}`;
    if (isDesktop()) {
      try { const path = await askSavePath(name, extension); if (!path) return; shot.path = path; } catch (error) { fail(error); return; }
    }
    exporting.current = shot;
    try { await command('file.export', { path: name, format }); } finally { exporting.current = null; }
  };
  const exportPng = () => exportAs('png');
  /** What the session says, in the language of the app. */
  const tell = useCallback((message: string, wrong: boolean, about?: About) => {
    const text = about ? t(aboutLabels[about]) : message;
    if (wrong) fail(new Error(text)); else notify(text);
  }, [fail, notify, t]);
  /**
   * Everything the person does with a button, a menu or a key goes in here, as a command of commands.json (issue #22). A command
   * of the module that changes the drawing shows at once that Paint is busy, as before: a key or a second click right after it
   * is left alone. True when it was done.
   */
  const command = useCallback((id: string, params: Params = {}): Promise<boolean> => {
    const marks = changesDrawing(id) && !atOnce.has(id);
    if (marks) startBusy();
    return execute(id, params).then(() => true, (error: unknown) => {
      // Paint said so already (finish), and for the person it counts as done, as it always did.
      if (error instanceof ChangedMeanwhile) return true;
      if (error instanceof Told) tell(error.message, true, error.about);
      else if (!(error instanceof NotNow)) fail(error);
      return false;
    }).finally(() => { if (marks) setBusy(false); });
  }, [fail, startBusy, tell]);
  /**
   * What a command of the module needs from the window: the renderer, the tool, a small picture (document.preview), the logo
   * of the house style and a file to write. An assistant writes only where the person let it (assistantWrite). For the person
   * a name alone is asked for as ever: the save window of the desktop app, a download in the browser; a whole path, which the
   * save window of the session gave, is written there.
   */
  const context = (person = false, shot?: typeof exporting.current): Context => ({
    render: renderDocument, capture: captureDrawing,
    // The logo of the house style chosen in this app. What goes wrong the person hears in the words of the app.
    async logo(watermark) {
      const logo = houseStyleNow.current.logo;
      if (!logo) return null;
      try { return await (watermark ? rasteriseLogo(logo, 2048, WATERMARK_OPACITY) : rasteriseLogo(logo)); }
      catch { throw new Error(person ? t('huisstijlLogoFailed') : 'image.logo: the logo of the house style could not be read.'); }
    },
    style: { color: live.current.color, size: live.current.size, opacity: live.current.opacity / 100, filled: live.current.filled, font: live.current.textFont, bold: live.current.textBold },
    async write({ path, format, overwrite, doc }) {
      const extension = /\.([^./\\]+)$/.exec(path)?.[1].toLowerCase(), kind = extension && (extension === format || (format === 'jpeg' && extension === 'jpg')) ? extension : format === 'jpeg' ? 'jpg' : format;
      const file = await encode(format, doc, shot ? shot.opened : live.current.opened), target = shot?.path ?? path;
      if (!person) return assistantWrite(path, kind, new Uint8Array(await file.arrayBuffer()), overwrite);
      setBusy(false);
      if (isDesktop() && /[/\\]/.test(target)) await (await import('@tauri-apps/plugin-fs')).writeFile(target, new Uint8Array(await file.arrayBuffer()));
      else if (!await saveFile(baseName(target), file, kind)) throw new NotNow();
      if (format === 'png') notify(t('exportDone'));
      return target;
    },
  });
  /** Waits until an assistant may go on: not while Paint is at work, a fill is coming, the person draws or drags, or the drafts
   * are not back yet. A question to the person cannot wait: then it refuses at once, and so after 30 s. */
  const readyForAssistant = useCallback(async () => {
    for (const until = Date.now() + 30_000; ;) {
      if (live.current.asking) throw new Error('Paint is busy: the person is answering a question. Nothing was done; try again.');
      // A text field of the person stays as it is: putting it in would close it, and the next letters would pick tools.
      const typing = live.current.textBox !== null;
      if (!typing && !live.current.busy && live.current.loaded && !objectDrag.current && !gesture.current && !fills.current.jobs.length) return;
      if (Date.now() > until) throw new Error(typing ? 'Paint is busy: the person is typing a text in the drawing. Nothing was done; try again once they placed it.' : 'Paint is busy: the person is working on the drawing. Nothing was done; try again.');
      await pause(50);
    }
  }, []);
  // The session reads the window through this ref (paintSession.ts), so it always gets the functions of the last render.
  const bridge = useRef<Bridge>(null!);
  bridge.current = {
    doc: () => live.current.doc,
    name: () => live.current.doc.name,
    async run(id, params) {
      const byAssistant = agentRun.current === id; agentRun.current = null;
      // The person's export, as before: with the text being typed and the fills that are coming, and busy while it is made.
      if (id === 'file.export' && !byAssistant) {
        const shot = exporting.current; exporting.current = null;
        try {
          if (shot) startBusy();
          return (await apply(id, params, shot ? shot.doc : (await prepare()).base, context(true, shot))).value ?? null;
        } finally { setBusy(false); }
      }
      if (!changesDrawing(id)) return (await apply(id, params, live.current.doc, context(!byAssistant))).value ?? null;
      // As before: the background and Clear go in at once; the rest after the text being typed and the fills that are coming.
      // The person's placed text: at once, and on the object it was opened on, also when an assistant moved it in the list meanwhile.
      const placed = !byAssistant && placing.current?.id === id, object = placed ? placing.current?.object : undefined;
      if (placed) placing.current = null;
      const direct = atOnce.has(id) || placed;
      try {
        const { id: tab, base } = direct ? { id: live.current.tabId, base: live.current.doc } : await prepare();
        if (object) {
          const at = base.operations.findIndex(item => item.id === object && item.type === 'text');
          if (at < 0) throw new Error('The text that was changed is gone.');
          params = { ...params, index: at };
        }
        const { doc: next, value } = await apply(id, params, base, context(!byAssistant));
        const keepsSelection = placed || id === 'canvas.background' || (id === 'canvas.keepObjects' && params.keep === true);
        if (next && !(byAssistant ? asAgent(() => finish(tab, base, next)) : finish(tab, base, next))) throw new ChangedMeanwhile();
        if (next && !keepsSelection) setSelection(null);
        return value ?? null;
      } finally { if (!direct) setBusy(false); }
    },
    mayDrop: () => ask('closeConfirm', 'closeWithoutSaving'),
    before: async id => { agentRun.current = null; await readyForAssistant(); await fills.current.last; agentRun.current = id; },
    say: tell,
  };
  /** What the commands that need the window do: Paint's own functions (filled in below, with every render). */
  const app = useRef<Record<string, (params: Params, by: By) => unknown>>({});
  useEffect(() => {
    void startPaintSession(() => bridge.current);
    const to = (id: string) => (params: Params, by: By) => app.current[id](params, by);
    const ends = [
      onCommand('file.new', to('file.new')), onCommand('file.open', to('file.open')), onCommand('file.save', to('file.save')), onCommand('file.saveAs', to('file.saveAs')), onCommand('file.close', to('file.close')),
      onCommand('edit.undo', to('edit.undo')), onCommand('edit.redo', to('edit.redo')), onCommand('document.select', to('document.select')), onCommand('document.inspect', to('document.inspect')),
      onCommand('view.zoomIn', to('view.zoomIn')), onCommand('view.zoomOut', to('view.zoomOut')), onCommand('view.zoom', to('view.zoom')), onCommand('view.fit', to('view.fit')), onCommand('view.actualSize', to('view.actualSize')),
      onCommand('view.grid', to('view.grid')), onCommand('view.inspector', to('view.inspector')), onCommand('view.focus', to('view.focus')), onCommand('view.ribbon', to('view.ribbon')),
      onCommand('app.theme', to('app.theme')), onCommand('app.language', to('app.language')),
      onCommand('tool.select', to('tool.select')), onCommand('tool.style', to('tool.style')), onCommand('tool.smaller', to('tool.smaller')), onCommand('tool.larger', to('tool.larger')),
      onCommand('selection.all', to('selection.all')), onCommand('selection.delete', to('selection.delete')), onCommand('selection.applyStyle', to('selection.applyStyle')), onCommand('selection.object', to('selection.object')), onCommand('file.reopen', to('file.reopen')),
    ];
    return () => ends.forEach(end => end());
  }, []);
  const fit = useCallback(() => {
    const box = workspace.current?.getBoundingClientRect();
    if (box) setZoom(Math.max(10, Math.min(400, Math.floor(Math.min((box.width - 48) / doc.width, (box.height - 112) / doc.height) * 100))));
  }, [doc.width, doc.height]);
  useEffect(() => { if (loaded) fit(); }, [loaded, fit,focus,inspectorOpen]);
  useEffect(()=>{const observer=new ResizeObserver(()=>fit());if(workspace.current)observer.observe(workspace.current);return()=>observer.disconnect();},[fit]);
  useEffect(() => {
    const element = workspace.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey || event.deltaY === 0) return;
      event.preventDefault();
      setZoom(value => Math.max(10, Math.min(400, value + (event.deltaY < 0 ? 10 : -10))));
    };
    // A non-passive listener prevents browser page zoom over the drawing area.
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, []);
  useEffect(() => {
    const element = workspace.current?.querySelector<HTMLDivElement>('.canvas-scroll');
    if (!element) return;
    let pan: { pointerId: number; x: number; y: number; left: number; top: number } | null = null;
    const stop = () => {
      const pointerId = pan?.pointerId;
      pan = null;
      element.classList.remove('panning');
      if (pointerId !== undefined && element.hasPointerCapture(pointerId)) element.releasePointerCapture(pointerId);
    };
    const down = (event: globalThis.PointerEvent) => {
      if (event.button !== 1 || gesture.current || objectDrag.current) return;
      event.preventDefault(); event.stopPropagation();
      pan = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, left: element.scrollLeft, top: element.scrollTop };
      element.setPointerCapture(event.pointerId);
      element.classList.add('panning');
    };
    const move = (event: globalThis.PointerEvent) => {
      if (!pan || event.pointerId !== pan.pointerId) return;
      event.preventDefault(); event.stopPropagation();
      if (!(event.buttons & 4)) { stop(); return; }
      element.scrollLeft = pan.left - (event.clientX - pan.x);
      element.scrollTop = pan.top - (event.clientY - pan.y);
    };
    const up = (event: globalThis.PointerEvent) => {
      if (!pan || event.pointerId !== pan.pointerId) return;
      event.preventDefault(); event.stopPropagation(); stop();
    };
    const auxClick = (event: MouseEvent) => { if (event.button === 1) event.preventDefault(); };
    element.addEventListener('pointerdown', down, true);
    element.addEventListener('pointermove', move, true);
    element.addEventListener('pointerup', up, true);
    element.addEventListener('pointercancel', up, true);
    element.addEventListener('lostpointercapture', stop);
    element.addEventListener('auxclick', auxClick);
    return () => {
      stop();
      element.removeEventListener('pointerdown', down, true);
      element.removeEventListener('pointermove', move, true);
      element.removeEventListener('pointerup', up, true);
      element.removeEventListener('pointercancel', up, true);
      element.removeEventListener('lostpointercapture', stop);
      element.removeEventListener('auxclick', auxClick);
    };
  }, []);
  useEffect(()=>{setSelection(index=>typeof index==='number'&&index>=doc.operations.length?null:index);},[doc.operations.length]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.isComposing) {
        e.preventDefault();
        if (question) { answer(false); return; }
        if (modal || fileOpen) { setModal(''); setFileOpen(false); return; } // only that
        gesture.current = null; objectDrag.current = null;
        clearPreview();
        setTextBox(null); setTransient(null);
        setTool('select');
        if ((e.target as HTMLElement).matches('input, textarea, select')) (e.target as HTMLElement).blur();
        return;
      }
      const target = e.target as HTMLElement, typing = target.closest('textarea, select, input:not([type=range], [type=checkbox], [type=color])') !== null, fileKey = (e.ctrlKey || e.metaKey) && ['s', 'o'].includes(e.key.toLowerCase());
      if (fileKey) e.preventDefault(); // never the page of the browser itself
      // Saving works while typing too; the other keys belong to the field. A slider only needs the arrows.
      if (target.closest('dialog[open]') || modal || fileOpen || busy || question || objectDrag.current || (typing && !fileKey)) return;
      if(e.key==='Delete' && selection!==null && tool==='select' && !(e.target as HTMLElement).closest('.document-tabs')){e.preventDefault();void command('selection.delete');return;}
      if(e.key==='F11'){e.preventDefault();void command('view.focus');return;}
      if ((e.ctrlKey || e.metaKey) && ['a', 's', 'o', 'z', 'y'].includes(e.key.toLowerCase())) e.preventDefault();
      // Delete and F11 count only as above (keys.ts).
      const key = match(e);
      if (key && key.command !== 'selection.delete' && key.command !== 'view.focus') void command(key.command, key.params);
    };
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey);
  }, [command, modal, fileOpen, busy, question, answer, selection, tool]);

  const presses = useRef<{ before?: Press; last?: Press }>({});
  useEffect(() => {
    const press = (event: globalThis.PointerEvent) => { presses.current = { before: presses.current.last, last: { time: event.timeStamp, x: event.clientX, y: event.clientY, drawing: event.target === preview.current } }; };
    window.addEventListener('pointerdown', press, true); return () => window.removeEventListener('pointerdown', press, true);
  }, []);
  function location(e: PointerEvent<HTMLCanvasElement>): Point {
    const rect = e.currentTarget.getBoundingClientRect();
    const near = (value: number, size: number) => Math.max(-size, Math.min(2 * size, 8000, Math.round(value))); // a drawing has no room for more
    return { x: near((e.clientX - rect.left) * doc.width / rect.width, doc.width), y: near((e.clientY - rect.top) * doc.height / rect.height, doc.height) };
  }
  function clearPreview() {
    const c = preview.current, ctx = c?.getContext('2d'); if (!c || !ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, c.width, c.height);
  }
  function previewGesture() {
    const ctx = preview.current?.getContext('2d'); if (!ctx) return;
    clearPreview();
    if (!gesture.current) return;
    ctx.setTransform(displayScale, 0, 0, displayScale, 0, 0);
    if (gesture.current.type === 'eraser') drawOperation(ctx, { ...gesture.current, type: 'brush', color: doc.background === 'transparent' ? '#a1a1aa' : doc.background });
    else drawOperation(ctx, gesture.current);
  }
  function pointerDown(e: PointerEvent<HTMLCanvasElement>) {
    // The second half of a double click on a button in a window or menu that has closed: not meant for the drawing.
    const { before } = presses.current;
    if (before && !before.drawing && e.timeStamp - before.time < 500 && Math.hypot(e.clientX - before.x, e.clientY - before.y) < 8) return;
    // Only the color picker reads the screen; the rest need not wait until the last change is on it.
    if ((tool === 'picker' && !ready.current) || busy || !loaded || e.button !== 0 || gesture.current || textBox) return;
    const at = location(e); setPosition(at); e.currentTarget.setPointerCapture(e.pointerId);
    const style = { color, size, opacity: opacity / 100 };
    if(tool==='select') {
      const selectedBounds=selection==='all'?allBounds(doc):typeof selection==='number'?boundsFor(doc.operations[selection]):null;
      const handle=handleAt(at);
      const inGroup=selection==='all'&&selectedBounds&&at.x>=selectedBounds.x&&at.x<=selectedBounds.x+selectedBounds.width&&at.y>=selectedBounds.y&&at.y<=selectedBounds.y+selectedBounds.height;
      if(selection==='all'&&(inGroup||handle)){
        const operations=doc.operations;
        objectDrag.current={indices:operations.map((_,i)=>i),at,operations,bounds:selectedBounds!,handle,from:operations,next:operations};
        return;
      }
      // A fill in an object is picked up with that object; any other fill only where there is nothing else.
      const order=[...doc.operations.keys()].reverse(),isFill=(i:number)=>doc.operations[i].type==='fill';
      const index=handle&&typeof selection==='number'?selection:[...order.filter(i=>!isFill(i)),...order.filter(i=>isFill(i)&&!isAttached(doc.operations,doc.operations[i]))].find(i=>{const b=boundsFor(doc.operations[i]);return b&&at.x>=b.x-5&&at.x<=b.x+b.width+5&&at.y>=b.y-5&&at.y<=b.y+b.height+5;});
      setSelection(index??null);
      if(index!==undefined){const operation=doc.operations[index],bounds=boundsFor(operation)!,indices=withFills(doc.operations,index),operations=indices.map(i=>doc.operations[i]);
        // A fill of the whole canvas can be selected to delete it, but does not slide along with every drag.
        if(operation.type!=='fill'||bounds.width<doc.width||bounds.height<doc.height)objectDrag.current={indices,at,operations,bounds,handle,from:doc.operations,next:operations};
        if('color' in operation)setColor(operation.color);if('size' in operation){setSize(operation.size);setOpacity(Math.round(operation.opacity*100));}if('filled' in operation)setFilled(operation.filled);if(operation.type==='text'){setTextFont(operation.fontFamily||'sans-serif');setTextBold(!!operation.bold);}}
      return;
    }
    if (tool === 'picker') {
      const pixel = canvas.current!.getContext('2d')!.getImageData(Math.max(0, Math.min(canvas.current!.width - 1, Math.round(at.x * canvas.current!.width / doc.width))), Math.max(0, Math.min(canvas.current!.height - 1, Math.round(at.y * canvas.current!.height / doc.height))), 1, 1).data;
      setColor('#' + Array.from(pixel.slice(0, 3)).map(c => c.toString(16).padStart(2, '0')).join('')); setTool('brush'); return;
    }
    if (tool === 'fill') { void add({ type: 'fill', at, color }); return; }
    if (tool === 'text') {
      const index=doc.retainVectors?[...doc.operations.keys()].reverse().find(i=>{const op=doc.operations[i],b=boundsFor(op);return op.type==='text'&&b&&at.x>=b.x&&at.x<=b.x+b.width&&at.y>=b.y&&at.y<=b.y+b.height;}):undefined;
      const existing=index!==undefined?doc.operations[index]:null;
      if(existing?.type==='text'){setText(existing.text);setSize(existing.size);setOpacity(Math.round(existing.opacity*100));setColor(existing.color);setTextFont(existing.fontFamily||'sans-serif');setTextBold(!!existing.bold);setTextBox({at:boundsFor(existing)!,index,from:doc.operations});}
      else {setText('');if(size<24)setSize(32);setTextBox({at});}
      return;
    }
    if (tool === 'brush' || tool === 'eraser') gesture.current = { type: tool, points: [at], ...style };
    else gesture.current = { type: tool === 'crop' ? 'rectangle' : tool, from: at, to: at, filled: tool === 'crop' ? false : filled, ...style, ...(tool === 'crop' ? { color: '#2563eb', size: 1, opacity: 1 } : {}) };
    previewGesture();
  }
  /** The objects of a drag as they are with the pointer where it was last. The same list when nothing changed. */
  function dragged(drag:NonNullable<typeof objectDrag.current>):Operation[]{
    const last=drag.last;if(!last)return drag.operations;
    const {at}=last;
    const b=drag.bounds,boxes=drag.operations.map(boundsFor).filter((box):box is Bounds=>box!==null),margin=grip();
    const across=boxes.map(box=>({start:box.x,size:box.width})),down=boxes.map(box=>({start:box.y,size:box.height}));
    const dx=at.x-drag.at.x,dy=at.y-drag.at.y;
    if(!dx&&!dy)return drag.operations;
    let matrix:Matrix=[1,0,0,1,moveInView(across,doc.width,margin,dx),moveInView(down,doc.height,margin,dy)];
    const main=drag.operations.find(op=>op.type!=='fill'),single=drag.indices.length===1||typeof selection==='number'?main:undefined;
    if(drag.handle==='from'||drag.handle==='to'){
      if(main?.type!=='line')return drag.operations;
      const other=transformPoint(main[drag.handle==='from'?'to':'from'],main.transform);
      const end={x:Math.max(0,Math.min(doc.width,at.x)),y:Math.max(0,Math.min(doc.height,at.y))};
      return [moveEnd(main,drag.handle,last.straight?straight(other,end):end)];
    }
    if(drag.handle){
      const {x,y}=drag.handle,originX=x<0?b.x+b.width:b.x,originY=y<0?b.y+b.height:b.y;
      let [lowX,highX]=scaleInView(across,doc.width,margin,originX),[lowY,highY]=scaleInView(down,doc.height,margin,originY);
      // Not smaller than the line itself is thick: it would creep to the side.
      const inner=single&&operationBounds(single);
      if(inner&&(single.type==='rectangle'||single.type==='ellipse')){lowX=Math.min(1,Math.max(lowX,(b.width-inner.width+1)/b.width));lowY=Math.min(1,Math.max(lowY,(b.height-inner.height+1)/b.height));}
      let sx=x?(b.width+x*dx)/b.width:1,sy=y?(b.height+y*dy)/b.height:1;
      // A photo or a text keeps its proportions at the corners; other things with Shift.
      if(x&&y&&(last.straight||single?.type==='image'||single?.type==='text'))sx=sy=Math.max(lowX,lowY,Math.min(highX,highY,Math.abs(sx-1)>Math.abs(sy-1)?sx:sy));
      else {if(x)sx=Math.max(lowX,Math.min(highX,sx));if(y)sy=Math.max(lowY,Math.min(highY,sy));}
      if(single&&(single.type==='rectangle'||single.type==='ellipse')){
        const made=reshape(single,drag.operations.filter(op=>op!==single),{x:originX+(b.x-originX)*sx,y:originY+(b.y-originY)*sy,width:b.width*sx,height:b.height*sy});
        let fill=0;return drag.operations.map(op=>op===single?made.shape:made.fills[fill++]);
      }
      matrix=[sx,0,0,sy,originX*(1-sx),originY*(1-sy)];
    }
    return drag.operations.map(op=>transformedOperation(op,matrix,doc));
  }
  /** Puts what was dragged in the drawing. A fill that is still coming goes first: it belongs where the object was. */
  async function drop(drag:NonNullable<typeof objectDrag.current>){
    const id=live.current.tabId;
    if(fills.current.jobs.some(job=>job.id===id)){
      startBusy();
      try{await fills.current.last;}finally{setBusy(false);}
      if(live.current.tabId!==id){setTransient(null);return;}
    }
    if(live.current.doc.operations!==drag.from){ // changed during the drag
      const main=drag.indices.find(i=>drag.operations[drag.indices.indexOf(i)].type!=='fill')??drag.indices[0],at=follow(drag.from,live.current.doc.operations,main);
      if(at<0){setTransient(null);return;}
      const all=drag.indices.length>1&&selection==='all',operations=live.current.doc.operations;
      drag.indices=all?operations.map((_,i)=>i):withFills(operations,at);drag.operations=drag.indices.map(i=>operations[i]);drag.next=dragged(drag);
    }
    setTransient(null);
    if(drag.next.every((op,i)=>op===drag.operations[i]))return;
    const {doc:now}=live.current,main=drag.next.find(op=>op.type!=='fill')??drag.next[0],to=boundsFor(main);
    let operations=now.operations.map((op,i)=>{const index=drag.indices.indexOf(i);return index<0?op:drag.next[index];});
    if(!drag.handle&&to&&drag.indices.length<operations.length)operations=onTop(operations,drag.indices,drag.bounds,to,boundsFor);
    commit({...now,operations});
    if(typeof selection==='number')setSelection(operations.indexOf(main));
  }
  function pointerMove(e: PointerEvent<HTMLCanvasElement>) {
    const at = location(e); setPosition(at);
    const drag=objectDrag.current;
    if(!drag){const handle=tool==='select'?handleAt(at):null;e.currentTarget.style.cursor=!handle?'':typeof handle==='string'?'crosshair':!handle.y?'ew-resize':!handle.x?'ns-resize':handle.x===handle.y?'nwse-resize':'nesw-resize';}
    if(drag){
      drag.last={at,straight:e.shiftKey};drag.next=dragged(drag);
      if(drag.next===drag.operations){setTransient(null);return;} // back where it was: nothing to undo
      setTransient({...doc,operations:doc.operations.map((op,i)=>{const index=drag.indices.indexOf(i);return index<0?op:drag.next[index];})});return;
    }
    const op = gesture.current; if (!op) return;
    if (op.type === 'brush' || op.type === 'eraser') { const end = op.points[op.points.length - 1]; if (op.points.length < 20000 && (at.x !== end.x || at.y !== end.y)) op.points.push(at); }
    else if ('to' in op) {
      op.to = at;
      if (e.shiftKey) {
        if (op.type === 'line') op.to = straight(op.from, at);
        else { const d = Math.max(Math.abs(at.x - op.from.x), Math.abs(at.y - op.from.y)); op.to = { x: op.from.x + Math.sign(at.x - op.from.x) * d, y: op.from.y + Math.sign(at.y - op.from.y) * d }; }
      }
    }
    previewGesture();
  }
  function pointerUp(e: PointerEvent<HTMLCanvasElement>) {
    if(objectDrag.current){const drag=objectDrag.current;objectDrag.current=null;void drop(drag).catch(fail);}
    const op = gesture.current; gesture.current = null;
    clearPreview();
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    // A click without dragging: a shape nobody can see, or a crop to a few pixels.
    if (op && 'from' in op && Math.hypot(op.to.x - op.from.x, op.to.y - op.from.y) < 3 * 100 / zoom) return;
    if (op) { try { if (tool === 'crop' && 'from' in op) cropTo(op.from, op.to); else void add(op); } catch (error) { fail(error); } }
  }
  /** The end of a line from `from` towards `to`, in steps of 45°. */
  function straight(from:Point,to:Point):Point{
    const distance=Math.hypot(to.x-from.x,to.y-from.y),angle=Math.round(Math.atan2(to.y-from.y,to.x-from.x)/(Math.PI/4))*Math.PI/4;
    return {x:from.x+Math.cos(angle)*distance,y:from.y+Math.sin(angle)*distance};
  }
  /** The corner, side or line end of the selection at this point. */
  function handleAt(at:Point):Handle|null{
    if(selection===null)return null;
    const op=typeof selection==='number'?doc.operations[selection]:null,box=op?boundsFor(op):allBounds(doc),reach=11*100/zoom;
    if(!box||selection==='all'&&!doc.operations.length)return null;
    // The nearest, and in a small object only outside its middle: there it is picked up.
    const away=(point:Point)=>Math.hypot(at.x-point.x,at.y-point.y),middle=away({x:box.x+box.width/2,y:box.y+box.height/2});
    const [near]=handlesOf(op,box,100/zoom).filter(item=>away(item.at)<Math.min(reach,middle)).sort((a,b)=>away(a.at)-away(b.at));
    return near?.handle??null;
  }
  /** What always stays in sight of an object: enough to pick it up again, at any zoom. */
  const grip=()=>24*100/zoom;
  /** Selects an object from the list; one that is out of sight comes back onto the canvas. */
  /** selection.object: the object of the history list, with the select tool. False when it cannot be selected (an eraser stroke). */
  function selectFromList(index:number,quiet=false){
    if(live.current.busy)return true;
    void applyText();
    const {doc}=live.current,op=doc.operations[index];
    const owner=op.type==='fill'&&op.on?doc.operations.findIndex(item=>item.type!=='fill'&&item.id===op.on):-1,target=owner>=0?owner:index,box=boundsFor(doc.operations[target]);
    if(!box&&quiet)return false;
    setTool('select');setSelection(box?target:null);setTextBox(null);
    if(!box){notify(t('notSelectable'));return false;}
    const back=box&&moveBack(box,doc,grip());
    if(!back)return true;
    const along=new Set(withFills(doc.operations,target));
    commit({...doc,operations:doc.operations.map((item,i)=>along.has(i)?transformedOperation(item,[1,0,0,1,back.x,back.y],doc):item)});notify(t('broughtBack'));
    return true;
  }
  function boundsFor(op:Operation){return visibleBounds(op.type==='image'?{...op,sourceSize:op.sourceSize||{width:doc.width,height:doc.height}}:op);}
  function allBounds(document:PaintDocument):Bounds {
    const bounds=document.operations.map(boundsFor).filter((value):value is Bounds=>value!==null);
    if(!bounds.length)return {x:0,y:0,width:document.width,height:document.height};
    const x=Math.min(...bounds.map(b=>b.x)),y=Math.min(...bounds.map(b=>b.y));
    return {x,y,width:Math.max(...bounds.map(b=>b.x+b.width))-x,height:Math.max(...bounds.map(b=>b.y+b.height))-y};
  }
  /** Deletes the selection, with the fills in it. */
  async function removeSelected(){
    if(selection===null)return;
    const id=live.current.tabId,from=doc.operations;
    if(selection==='all')dropFills(id);
    else if(fills.current.jobs.some(job=>job.id===id))try{startBusy();await fills.current.last;}finally{setBusy(false);}
    const {doc:now}=live.current,index=selection==='all'?0:now.operations===from?selection:follow(from,now.operations,selection);
    if(live.current.tabId!==id||index<0)return;
    const remove=selection==='all'?null:new Set(withFills(now.operations,index));
    commit({...now,operations:remove?now.operations.filter((_,i)=>!remove.has(i)):[]});setSelection(null);
  }
  async function recolorSelected(){
    if(typeof selection!=='number'||live.current.busy)return;
    const from=doc.operations;
    try{
      const {id,base}=await prepare(),index=follow(from,base.operations,selection),op=base.operations[index];
      if(op?.type==='fill'){const changed=await recolorFill(op,color,renderDocument);finish(id,base,{...base,operations:base.operations.map((item,i)=>i===index?changed:item)});}
    }catch(error){fail(error);}finally{setBusy(false);}
  }
  /** Fills that are still coming, for a drawing that is emptied. */
  function dropFills(id:string){for(const job of fills.current.jobs)if(job.id===id)job.cancelled=true;}
  async function clearCanvas(){
    const id=live.current.tabId;
    if(!await ask('clearConfirm','clear')||live.current.tabId!==id)return;
    dropFills(id);void command('canvas.clear');
  }
  /** A command on the whole image, as the buttons always did: not while Paint is busy, and the window it came from closes. */
  function imageCommand(id:string,params:Params,then?:()=>void){
    if(live.current.busy)return;
    void command(id,params).then(done=>{if(done){setModal('');then?.();}});
  }
  /** The rectangle dragged with the crop tool, on the canvas. */
  function cropTo(from:Point,to:Point){
    if(live.current.busy)return;
    const {doc}=live.current,x=Math.max(0,Math.min(doc.width,Math.min(from.x,to.x))),y=Math.max(0,Math.min(doc.height,Math.min(from.y,to.y)));
    const width=Math.min(doc.width,Math.max(from.x,to.x))-x,height=Math.min(doc.height,Math.max(from.y,to.y))-y;
    if(width<1||height<1){fail(new Error('Select a crop region first'));return;}
    imageCommand('image.crop',{x,y,width,height},()=>setTool('brush'));
  }
  /** The logo of the house style as an image object of its own, bottom right or as a watermark; one step to undo. */
  async function insertLogo(watermark=false){
    if(!houseStyle.logo||live.current.busy)return;
    const vector=live.current.doc.retainVectors;
    if(!await command('image.logo',{watermark})||!vector)return;
    setSelection(live.current.doc.operations.length-1);setTool('select'); // shows it selected, ready to move
  }
  async function showFormats(){setModal('formats');if(formats.length)return;setBusy(true);try{setFormats((await supportedFormats()).formats);}catch(error){fail(error);}finally{setBusy(false);}}
  /**
   * Open an image or IFCX project in a tab; returns the new document and what to tell the user, or null when nothing was opened.
   * `chosen`: the person chose the file (not an assistant); `rethrow`: what goes wrong goes back instead of to the screen;
   * `assistant`: an assistant opens it, so the step is its own, and so is a tab it opens.
   */
  async function openFile(file?: File, show?: (next: PaintDocument, opened: Opened | null) => PaintDocument, { chosen = true, rethrow = false, assistant = false } = {}): Promise<{ doc: PaintDocument; message: string } | null> {
    if (!file) return null;
    // After what is still being done: a file the system hands over may come at any moment.
    while (live.current.busy || !live.current.loaded) await new Promise(resolve => setTimeout(resolve, 50));
    const path = (file as { path?: string }).path ?? '', here = () => allTabs().find(tab => path && tab.opened?.path === path), already = here();
    if (already && isUnsaved(already)) { void applyText(); showTab(allTabs(), already.id); notify(`${t('docsAlreadyOpen')} ${file.name}`); return { doc: already.doc, message: '' }; }
    startBusy();
    try {
      const project=/\.ifcxb?$/i.test(file.name);let drawing:PaintDocument|undefined,from:Opened|null=null,told='';
      if (file.size > (project?maxIfcxBytes:64_000_000)) throw new Error(`File exceeds ${project?128:64} MB`);
      if(project){
        // In a browser the part that saves has to be there before the network may be gone.
        if (!isDesktop()) saver.ready().catch(() => {});
        const found = await openProject(await textOfIfcx(new Uint8Array(await file.arrayBuffer())), renderDocument, file.name.replace(/\.ifcxb?$/i, ''), live.current.doc.retainVectors);
        // Saving an .ifcxb gives an .ifcx next to it.
        drawing = found.doc; from = { ...found.opened, path: /\.ifcx$/i.test(path) ? path : '' }; if (found.empty) told = ` · ${t('nothingYet')}`;
      }
      let next: PaintDocument,resized='';
      if(drawing)next=drawing;
      else {
        const decoded=await decodeFile(file);
        next=newDocument(decoded.width,decoded.height,file.name.replace(/\.[^.]+$/,''));
        next.background='transparent';next.retainVectors=live.current.doc.retainVectors;
        next.operations=[{type:'image',data:await bytesToDataUrl(decoded.bytes),sourceSize:{width:decoded.width,height:decoded.height}}];
        next=documentSchema.parse(next);
        if(decoded.original.width!==decoded.width||decoded.original.height!==decoded.height)resized=` · ${t('resized')} ${decoded.original.width} × ${decoded.original.height} → ${decoded.width} × ${decoded.height} px`;
      }
      const tab = here(), add = (next: PaintDocument) => openTab(next, { savedDoc: next, opened: from, chosen }, true);
      // Read again by an assistant, the file the person chose stays theirs.
      const show_ = () => show ? show(next, from) : !tab ? add(next) : (() => { void applyText(); showTab(allTabs(), tab.id); const again = commit(next); patchTab(tab.id, { savedDoc: again, opened: from && nowShowing(from, again), chosen: tab.chosen || chosen }); return again; })();
      const opened = assistant ? asAgent(show_) : show_();
      if (assistant && !tab && !show) agentTabs.current.add(live.current.tabId);
      if (chosen && !assistant && from?.path) rememberChosen(from.path);
      notify(t('opened') + resized + told);
      return { doc: opened, message: resized + told };
    } catch (error) { if (rethrow) throw error; fail(error); return null; }
    finally { setBusy(false); if (input.current) input.current.value = ''; if (projectInput.current) projectInput.current.value = ''; }
  }
  /** A file picked in the open window: an IFCX file first shows its details, an image opens at once. */
  async function pickFile(file?: File, docs?: OpenedDocsFile) {
    if (!file) return;
    if (!/\.ifcxb?$/i.test(file.name)) { await (docs ? showDocsFile(docs) : openFile(file)); return; }
    setBusy(true);
    try {
      if (file.size > maxIfcxBytes) throw new Error('File exceeds 128 MB');
      const image = readIfcxText(await textOfIfcx(new Uint8Array(await file.arrayBuffer())));
      setChosen({ file, width: image.width, height: image.height, schemaVersion: image.schemaVersion, empty: !image.drawing && !image.uri, docs }); setModal('openIfcx');
    } catch (error) { fail(error); }
    finally { setBusy(false); if (input.current) input.current.value = ''; if (projectInput.current) projectInput.current.value = ''; }
  }
  async function openChosen() {
    if (!chosen) return;
    if (chosen.docs) await showDocsFile(chosen.docs);
    else if (await openFile(chosen.file)) setModal('');
  }
  async function pickDocsFile(host: SiteHost, id: string) {
    try { const opened = await openFromDocs(host, id); await pickFile(asFile(opened), opened); }
    catch (error) { fail(hostErrorMessage(error)); }
  }
  async function openDocsFile(host: SiteHost, id: string, version?: string | number) {
    try { await showDocsFile(await openFromDocs(host, id, version)); }
    catch (error) { fail(hostErrorMessage(error)); }
  }
  async function showDocsFile(opened: OpenedDocsFile) {
    // The file is in one tab only: two tabs would save over each other.
    const find = () => allTabs().find(tab => tab.docsFile?.file.id === opened.file.id), already = find(), docsFile = { file: opened.file, readOnly: opened.readOnly };
    if (already && isUnsaved(already)) { void applyText(); showTab(allTabs(), already.id); setModal(''); notify(`${t('docsAlreadyOpen')} ${opened.file.name}`); return; }
    const next = await openFile(asFile(opened), (drawing, from) => {
      const now = find(); // looked up again: a double click opens it twice
      if (!now) return openTab(drawing, { docsFile, savedDoc: drawing, opened: from }, true);
      void applyText(); showTab(allTabs(), now.id);
      const reloaded = commit(drawing); patchTab(now.id, { docsFile, savedDoc: reloaded, opened: from && nowShowing(from, reloaded) });
      return reloaded;
    });
    if (!next) return;
    setModal('');
    notify((opened.readOnly ? t('docsReadOnly') : `${t('docsOpened')}: ${opened.file.name}`) + next.message);
  }
  async function showDocsOpen() {
    if (!docsHost) return;
    setFileOpen(false); setDocsList(null); setModal('docsOpen');
    try { setDocsList(await docsHost.list()); } catch (error) { setModal(''); fail(hostErrorMessage(error)); }
  }
  async function submitSaveAs() {
    if (!docsHost) return;
    try { const { id, base, opened } = await prepare(); await saveInDocs(id, base, opened, true, write => saveAsInDocs(docsHost, saveAsName, saveAsFormat, write)); setModal(''); }
    catch (error) { fail(hostErrorMessage(error)); }
    finally { setBusy(false); }
  }
  reopen.current = path => void command('file.open', { path });
  /** The desktop app has to know where a file is, to save it there again. */
  async function chooseOnDisk(extensions: string[]) {
    setFileOpen(false);
    try { await pickFile(await chooseFiles('Paint Studio', extensions) ?? undefined); } catch (error) { fail(error); }
  }
  /** Only projects: .ifcx and .ifcxb (file.open with kind project). */
  function chooseProject() { if (isDesktop()) void chooseOnDisk(['ifcx', 'ifcxb']); else projectInput.current?.click(); setFileOpen(false); }
  function chooseFile() { if (docsHost) void showDocsOpen(); else if (isDesktop()) void chooseOnDisk(imageFileAccept.split(',').filter(kind => kind.startsWith('.')).map(kind => kind.slice(1).trim())); else { input.current?.click(); setFileOpen(false); } }
  const actionNew = () => {
    const names = new Set(allTabs().map(tab => tab.doc.name)); let name = 'Untitled';
    for (let i = 2; names.has(name); i++) name = `Untitled ${i}`;
    setNewName(name); setNewWidth(doc.width); setNewHeight(doc.height); setModal('new'); setFileOpen(false);
  };
  /** Another tab in front. Not while something is being processed: the screen is about that drawing. */
  function selectTab(id: string) {
    if (id === live.current.tabId) return;
    if (live.current.busy) { notify(t('processing')); return; }
    void applyText(); // the text being typed stays in its own drawing
    showTab(allTabs(), id);
  }
  /** The cross of a tab: file.close for the tab in front. Another tab closes without coming in front, as it always did. */
  function closeTabButton(id: string, event: { detail: number }) {
    if (event.detail > 1) return; // the second half of a double click: the next tab has moved under the pointer
    if (id === live.current.tabId) void command('file.close'); else void closeTab(id, event);
  }
  async function closeTab(id: string, event: { detail: number }, discard = false) {
    if (event.detail > 1) return; // the second half of a double click: the next tab has moved under the pointer
    if (live.current.busy) { notify(t('processing')); return; }
    const typing = id === live.current.tabId && live.current.textBox !== null && live.current.text.trim() !== '';
    if (!discard && (typing || fills.current.jobs.some(job => job.id === id) || isUnsaved(allTabs().find(item => item.id === id)!))) {
      if (id !== live.current.tabId) { void applyText(); showTab(allTabs(), id); } // show what the question is about
      if (!await ask('closeConfirm', 'closeWithoutSaving')) return;
    }
    for (const job of fills.current.jobs) if (job.id === id) job.cancelled = true;
    const list = allTabs(), index = list.findIndex(item => item.id === id), rest = list.filter(item => item.id !== id);
    if (!rest.length) rest.push(newTab(`tab-${crypto.randomUUID()}`, newDocument()));
    const { waiting, stored, closed } = draft.current; waiting.delete(id); stored.delete(id); closed.add(id);
    const gone = list[index];
    if (live.current.tabId === id) showTab(rest, rest[Math.min(index, rest.length - 1)].id);
    else { live.current = { ...live.current, tabs: rest }; setTabs(rest); } // nothing changes for the drawing in front
    // A browser does not tell whether a download arrived, and anyone can close the wrong one.
    if (gone.doc.operations.length) { lastClosed.current = { tab: gone, index }; notify(`${t('tabClosed')} ${gone.docsFile?.file.name ?? titleOf(gone)}`, { label: t('reopen'), run: () => void command('file.reopen') }); }
    // The button that had the focus is gone.
    setTimeout(() => { if (document.activeElement === document.body) frontTab.current?.querySelector<HTMLElement>('.tab-select')?.focus({ preventScroll: true }); });
  }
  /** The tab that was closed last, for file.reopen: only in memory, until it is opened again. */
  const lastClosed = useRef<{ tab: Tab; index: number } | null>(null);
  function reopenTab(tab: Tab, index: number) {
    const list = allTabs();
    if (live.current.busy || list.length >= maxTabs) { notify(t(live.current.busy ? 'processing' : 'tooManyTabs')); return; }
    if (lastClosed.current?.tab === tab) lastClosed.current = null; // once: a second time would give it twice
    void applyText(); draft.current.closed.delete(tab.id);
    showTab([...allTabs().slice(0, index), tab, ...allTabs().slice(index)], tab.id);
  }
  const zoomWithin = (value: number) => Math.max(10, Math.min(400, value));
  // Forms run their action from the button or Enter: the workplace frame blocks form submission (Dialog.tsx).
  const newForm = formActions(() => { if (live.current.busy) { notify(t('processing')); return; } void command('file.new', { name: newName, width: newWidth, height: newHeight, background: newBackground }).then(done => { if (done) setModal(''); }); });
  const resizeForm = formActions(() => imageCommand('image.resize', { width: newWidth, height: newHeight }));
  const saveAsForm = formActions(() => void submitSaveAs());
  /** The object that is selected gets the color, size, opacity, filling and font of the tool. */
  function applyStyle(){
    const selectedOperation=typeof selection==='number'?doc.operations[selection]:undefined;
    if(!selectedOperation)return;
    if(!('color' in selectedOperation))return;if(selectedOperation.type==='fill'){void recolorSelected();return;}const op={...selectedOperation,color,...('size' in selectedOperation?{size,opacity:opacity/100}:{}),...(selectedOperation.type==='text'?{fontFamily:textFont,bold:textBold}:{}),...('filled' in selectedOperation?{filled}: {})};if(JSON.stringify(op)===JSON.stringify(selectedOperation))return;/* as it was: nothing to undo */commit({...doc,operations:doc.operations.map((item,i)=>i===selection?op:item)});
  }
  // For an assistant (by 'assistant') the same commands, with what it needs: a path instead of a window, an error in English
  // instead of a message or a question, and an error when Paint is at work instead of nothing.
  const busyNow = () => new Error('Paint is busy with something else. Nothing was done; try again.');
  const tooManyTabs = () => new Error(`Paint has ${maxTabs} drawings open. Close one first with file.close.`);
  /** openTab says it to the person, in their language. */
  const inEnglish = (error: unknown): never => { throw error instanceof Error && error.message === t('tooManyTabs') ? tooManyTabs() : error; };
  /** The file of every tab: an assistant does not write over one of those with an export. */
  const openPaths = () => allTabs().flatMap(tab => tab.opened?.path || []);
  async function openForAssistant(path: unknown) {
    if (typeof path !== 'string') throw new Error('path is needed: only the person can choose a file on the screen.');
    // Written as the tab that has it already, so that one file stays one tab (C:\Plan.ifcx and c:/plan.ifcx).
    const there = allTabs().find(tab => tab.opened?.path && samePath(tab.opened.path, path))?.opened?.path, file = there ?? path;
    if (live.current.tabs.length >= maxTabs && !untouched() && !there) throw tooManyTabs();
    const shown = await openFile(withPath(await readBytes(file, true) as BlobPart, file), undefined, { chosen: false, rethrow: true, assistant: true }).catch(inEnglish);
    return { path: file, name: shown!.doc.name };
  }
  async function saveForAssistant({ path, overwrite }: Params, elsewhere: boolean) {
    const own = live.current.opened?.path || null, given = typeof path === 'string' ? path : elsewhere ? null : own;
    if (!given) throw new Error(elsewhere ? 'path is needed: the new .ifcx file.' : 'path is needed: the drawing has no file yet. Give a path that ends in .ifcx.');
    if (/\.[^./\\]+$/.test(given) && !/\.ifcx$/i.test(given)) throw new Error(`${baseName(given)} is no .ifcx. Saving writes an .ifcx project; file.export writes the other formats.`);
    const place = /\.ifcx$/i.test(given) ? given : `${given}.ifcx`;
    try {
      const { id, base, opened } = await prepare(), { chosen } = live.current;
      let written = place;
      // The backend lets an assistant save only in the folder the person chose, or in a file the person opened (document_save).
      // Never over a file the person chose: what someone else changed in it comes back as an error, and the person decides.
      const files: Disk = {
        read: async file => textOfIfcx(await readBytes(file, true)),
        async save(ask) {
          const theirs = (chosen && !!own && samePath(ask.path, own)) || chosenBefore(ask.path);
          const done = await saveDocument({ ...ask, separate: [], overwrite: ask.overwrite && overwrite === true && !theirs, by: 'assistant', chosen });
          if (!done) throw new Error('Nothing was saved.');
          written = done.path;
          return done;
        },
      };
      const { opened: next, merged } = await saveProject(base, opened, place, renderDocument, files);
      patchTab(id, { savedDoc: base, opened: { ...next, path: written }, chosen: written === own && chosen });
      // The person's drawing has another file now: they have to know where their work is saved.
      if (!agentTabs.current.has(id) && (!own || !samePath(written, own))) setLasting(`${t('aiSavedElsewhere')} ${written}`);
      return { path: written, ...(merged && { merged }) };
    } finally { setBusy(false); }
  }
  app.current = {
    'file.new': (params, by) => {
      if (by === 'person' && !Object.keys(params).length) { actionNew(); return; } // the window where the person chooses
      if (by === 'assistant' && live.current.tabs.length >= maxTabs) throw tooManyTabs();
      openTab({ ...newDocument(params.width as number | undefined, params.height as number | undefined, params.name as string | undefined), background: (params.background as string | undefined) ?? '#ffffff' });
      if (by === 'assistant') agentTabs.current.add(live.current.tabId);
    },
    'file.open': (params, by) => {
      const wrong = typeof params.path === 'string' ? notOfKind(params.path, params.kind) : null;
      if (wrong) throw new Error(wrong);
      if (by === 'assistant') return openForAssistant(params.path);
      if (typeof params.path !== 'string') { if (params.kind === 'project') chooseProject(); else chooseFile(); return; }
      return readFrom(params.path).then(file => openFile(file));
    },
    'file.save': (params, by) => by === 'assistant' ? saveForAssistant(params, false) : save(false),
    'file.saveAs': (params, by) => { if (by === 'assistant') return saveForAssistant(params, true); if (docsHost) openSaveAs(); else return save(true); },
    'file.close': (params, by) => {
      const id = live.current.tabId;
      if (by === 'assistant') {
        // What is the person's an assistant does not close, also with discard: only the person can lose it.
        const typing = live.current.textBox !== null && live.current.text.trim() !== '', tab = allTabs().find(one => one.id === id)!;
        if (!agentTabs.current.has(id) || tab.chosen || typing) throw new Error('This drawing is the person\'s: they changed it, or chose its file. An assistant cannot close it; ask the person to close it.');
        if (params.discard !== true && (fills.current.jobs.some(job => job.id === id) || isUnsaved(tab))) throw new Error('The drawing has unsaved changes. Save it first, or pass discard: true.');
        if (live.current.busy) throw busyNow();
        return closeTab(id, { detail: 1 }, true).then(() => { agentTabs.current.delete(id); return { closed: tab.opened?.path || titleOf(tab) }; });
      }
      return closeTab(id, { detail: 1 }, params.discard === true);
    },
    // A drawing the person closed is theirs: an assistant does not bring it back.
    'file.reopen': (_, by) => {
      if (by === 'assistant') throw new Error('Only the person can open a closed drawing again.');
      const last = lastClosed.current;
      if (!last) throw new Error(t('nothingClosed'));
      reopenTab(last.tab, last.index);
    },
    // An assistant takes back or does again only its own steps; the person all of them.
    'edit.undo': (_, by) => {
      if (by === 'assistant') {
        if (fills.current.jobs.some(job => job.id === live.current.tabId) || !agentMade.current.has(live.current.doc)) throw new Error(live.current.past.length ? 'The last change is the person\'s, so an assistant cannot take it back.' : 'There is nothing to take back.');
        undo(); return;
      }
      agentTabs.current.delete(live.current.tabId); undo();
    },
    'edit.redo': (_, by) => {
      if (by === 'assistant') {
        const next = live.current.future[0];
        if (!next || !agentMade.current.has(next)) throw new Error(next ? 'The change to do again is the person\'s, so an assistant cannot do it.' : 'There is nothing to do again.');
        redo(); return;
      }
      agentTabs.current.delete(live.current.tabId); redo();
    },
    'document.select': ({ index }, by) => {
      const tab = live.current.tabs[index as number];
      if (!tab) throw new Error(`There is no tab ${index}; there are ${live.current.tabs.length}, from 0 on the left.`);
      if (by === 'assistant' && tab.id !== live.current.tabId && live.current.busy) throw busyNow();
      selectTab(tab.id);
    },
    'document.inspect': async () => {
      const tabs = allTabs(), front = tabs.find(tab => tab.id === live.current.tabId)!;
      return {
        ...(await apply('document.inspect', {}, live.current.doc, context())).value as object,
        documents: tabs.map((tab, index) => ({ index, name: tab.doc.name, path: tab.opened?.path || null, unsaved: isUnsaved(tab), shown: tab === front })),
        // As the session gives them (session.ts): the drawing in front, and the files that are open.
        path: front.opened?.path || null, unsaved: isUnsaved(front), files: openPaths(),
      };
    },
    'view.zoomIn': () => setZoom(value => zoomWithin(value + 25)),
    'view.zoomOut': () => setZoom(value => zoomWithin(value - 25)),
    'view.zoom': ({ percent }) => setZoom(percent as number),
    'view.fit': () => fit(),
    'view.actualSize': () => setZoom(100),
    'view.grid': ({ show }) => setGrid(now => typeof show === 'boolean' ? show : !now),
    'view.inspector': ({ show }) => setInspectorOpen(now => typeof show === 'boolean' ? show : !now),
    'view.focus': ({ on }) => setFocus(now => typeof on === 'boolean' ? on : !now),
    'view.ribbon': ({ tab }) => { setTab(tab as string); setFileOpen(false); },
    'app.theme': ({ theme }) => setTheme(theme as Theme),
    'app.language': ({ language }) => setLanguage(language as 'en' | 'nl'),
    'tool.select': ({ tool }) => { setTool(tool as Tool); if (tool === 'text' && live.current.size < 24) setSize(32); },
    'tool.style': ({ color, size, opacity, filled, font, bold }) => {
      if (color !== undefined) setColor(color as string);
      if (size !== undefined) setSize(size as number);
      if (opacity !== undefined) setOpacity(Math.round(opacity as number * 100));
      if (filled !== undefined) setFilled(filled as boolean);
      if (font !== undefined) setTextFont(font as typeof textFont);
      if (bold !== undefined) setTextBold(bold as boolean);
    },
    'tool.smaller': () => setSize(s => Math.max(1, s - 1)),
    'tool.larger': () => setSize(s => Math.min(200, s + 1)),
    'selection.all': () => {
      window.getSelection()?.removeAllRanges();
      gesture.current = null; objectDrag.current = null; setTransient(null);
      clearPreview();
      setTool('select'); setSelection('all');
    },
    'selection.delete': () => removeSelected(),
    'selection.applyStyle': () => applyStyle(),
    'selection.object': ({ index }, by) => {
      const i = index as number, count = live.current.doc.operations.length;
      if (i >= count) throw new Error(`There is no object ${i}; the drawing has ${count}, from 0 at the bottom (object.list).`);
      if (by === 'person') { selectFromList(i); return; }
      if (!asAgent(() => selectFromList(i, true))) throw new Error(`Object ${i} cannot be selected: an eraser stroke has no place of its own.`);
    },
  };
  // AI assistants in the desktop app (paintAgent.ts). What they do is shown: the AI button lights up, and the command shows a
  // moment longer above it.
  const [agentDoing, setAgentDoing] = useState<string | null>(null), [agentShown, setAgentShown] = useState<string | null>(null), agentAtWork = useRef(false);
  useEffect(() => { if (agentDoing || !agentShown) return; const timer = setTimeout(() => setAgentShown(null), 3000); return () => clearTimeout(timer); }, [agentDoing, agentShown]);
  /** Goes on with the document of an assistant that worked without a window, or opens the file it had (document.continue). */
  async function continueWith(given: Continue, risk: (path: string) => string | null) {
    await readyForAssistant();
    // `chosen` counts only for a file the person chose in this app; any other is read as an assistant's.
    const kept = { ...given, chosen: given.chosen === true && !!given.path && chosenBefore(given.path) };
    const front = live.current.tabId, typing = live.current.textBox !== null && live.current.text.trim() !== '';
    const tabs = allTabs().map(tab => ({ id: tab.id, path: tab.opened?.path || null, openedText: tab.opened?.text ?? null, unsaved: isUnsaved(tab) || (tab.id === front && typing) || fills.current.jobs.some(job => job.id === tab.id) }));
    const work = typeof kept.now === 'string' && kept.now !== '' && kept.now !== kept.saved;
    let step;
    try { step = continueStep(kept, tabs, { id: front, untouched: untouched() }, maxTabs, risk); }
    catch (error) {
      // Work never gets lost without a word: the session without a window keeps it, and the person hears it.
      if (work) setLasting(t('aiWorkKept'));
      throw error;
    }
    if (step.kind === 'nothing') return;
    if (step.kind === 'front') { if (step.id !== front) { void applyText(); showTab(allTabs(), step.id); } return; }
    if (step.kind === 'open') { await openFile(withPath(await readBytes(step.path, !step.chosen) as BlobPart, step.path), undefined, { chosen: step.chosen, rethrow: true, assistant: true }).catch(inEnglish); return; }
    // Unsaved work: a tab that shows it as unsaved, with the file it belongs to; apart, without a file, when it cannot go there.
    const { doc: found } = await openProject(step.now, renderDocument, step.path ? baseName(step.path).replace(/\.ifcx$/i, '') : undefined, live.current.doc.retainVectors);
    const drawing = step.apart ? { ...found, name: `${found.name} (${t('aiAssistant')})` } : found;
    if (step.replace) { const into = step.replace; void applyText(); showTab(allTabs(), into); asAgent(() => commit(drawing)); return; } // the tab keeps its file
    const opened = step.opened ? { path: step.opened.path, text: step.opened.text } : step.path && step.saved ? { path: step.path, text: step.saved } : null;
    // Saved as it is: then the tab says so. Else no savedDoc, so that it shows as unsaved.
    try { asAgent(() => openTab(drawing, { opened, chosen: step.chosen, ...(step.saved === step.now && { savedDoc: drawing }) }, step.reuse !== undefined)); }
    catch (error) { if (step.apart) setLasting(t('aiWorkKept')); inEnglish(error); }
    agentTabs.current.add(live.current.tabId);
    if (step.apart) setLasting(`${t(step.apart === 'path' ? 'aiWorkApartPath' : 'aiWorkApart')} ${drawing.name}`);
  }
  const agentWindow = useRef<AgentWindow>(null!);
  agentWindow.current = {
    loaded: async () => { while (!live.current.loaded) await pause(50); },
    goOn: continueWith,
    doing(command) { agentAtWork.current = command !== null; agentRun.current = null; setAgentDoing(command); if (command) setAgentShown(command); },
    openPaths,
  };
  useEffect(() => {
    if (!agentHere || !loaded) return;
    const started = startPaintAgent(() => agentWindow.current);
    return () => { void started.then(stop => stop()); };
  }, [loaded]);
  // Which drawing is in front: an assistant goes on with it when Paint closes.
  const frontUnsaved = doc !== savedDoc && (doc.operations.length > 0 || docsFile !== null || opened !== null);
  useEffect(() => { if (agentHere && loaded) tellFront(frontOf({ path: opened?.path, chosen: fileChosen, unsaved: frontUnsaved })); }, [loaded, tabId, opened, fileChosen, frontUnsaved]);
  // An assistant that is at work when the window closes gets a few seconds to finish, so its answer goes back.
  useEffect(() => {
    if (!agentHere) return;
    let end: (() => void) | undefined, gone = false;
    // The window closes once this is done (core:window:allow-destroy). Drafts keep the work, as always.
    import('@tauri-apps/api/window').then(({ getCurrentWindow }) => getCurrentWindow().onCloseRequested(async () => {
      for (const until = Date.now() + 5000; agentAtWork.current && Date.now() < until;) await pause(50);
    })).then(stop => { if (gone) stop(); else end = stop; }).catch(() => {});
    return () => { gone = true; end?.(); };
  }, []);
  const status: Label = docsHost ? (docsFile ? (docsFile.readOnly ? 'docsReadOnly' : docsDirty ? 'docsUnsaved' : 'docsUpToDate') : 'docsNoFile') : isPlatformBuild ? 'ready' : draftStatus;
  const shownTabs = tabs.map(tab => tab.id === tabId ? { ...tab, doc, savedDoc, docsFile, opened } : tab);
  const selectedOperation=typeof selection==='number'?(transient??doc).operations[selection]:undefined;
  const selectedBounds=tool==='select'?(selection==='all'?allBounds(transient??doc):selectedOperation?boundsFor(selectedOperation):null):null;
  const selectionHandles=selectedBounds&&doc.operations.length?handlesOf(selection==='all'?null:selectedOperation??null,selectedBounds,100/zoom):[];
  return <div className={`studio ${focus?'focus-mode':''}`} aria-busy={busy}>
    <TitleBar name={doc.name} save={() => void command('file.save')} undo={() => void command('edit.undo')} redo={() => void command('edit.redo')} settings={() => setModal('settings')} canUndo={past.length > 0 || filling > 0} canRedo={future.length > 0} words={{ save: t('docsSave'), undo: t('undo'), redo: t('redo'), settings: t('settings') }}/>
    <input ref={input} type="file" accept={imageFileAccept} hidden onChange={e => void pickFile(e.target.files?.[0])}/>
    <input ref={projectInput} type="file" accept=".ifcx,.ifcxb" hidden onChange={e => void pickFile(e.target.files?.[0])}/>
    <nav className="ribbon-tabs" aria-label="Ribbon">
      <RibbonTab label={t('file')} isFileTab expanded={fileOpen} onClick={() => setFileOpen(!fileOpen)}/>
      {(['home', 'image', 'view'] as const).map(id => <RibbonTab key={id} label={t(id)} isActive={tab === id} onClick={() => void command('view.ribbon', { tab: id })}/>) }
      <span className="ribbon-hint">{t('about')}</span>
    </nav>
    <section className={`paint-ribbon ${tab==='home'?'home-ribbon':''}`} aria-label={t(tab as 'home' | 'image' | 'view')}>
      {tab === 'home' && <>
        <RibbonGroup label={t('project')}>
          <Action icon={FolderOpen} label={t('open')} onClick={() => void command('file.open')}/>
          <RibbonMenu icon={Download} label={language==='nl'?'Exporteren':'Export'}>
            <button onClick={()=>void exportPng()}>PNG</button><button onClick={()=>void exportAs('jpeg')}>JPEG</button><button onClick={()=>void exportAs('webp')}>WebP</button><button onClick={()=>void exportAs('svg')}>SVG</button><hr/><button onClick={()=>void exportAs('ifcx')}>IFCX</button><button onClick={()=>void exportAs('ifcxb')}>IFCXB</button>
            <hr/><button onClick={()=>void command('file.save')}><Save size={15}/>{t('save')}</button><button onClick={() => void command('file.new')}><FilePlus2 size={15}/>{t('new')}</button>
          </RibbonMenu>
        </RibbonGroup>
        <RibbonGroup label={t('tools')}><div className="tool-options"><div className="ribbon-tools">{tools.filter(item=>item.id!=='crop').map(({id,icon:Icon,key})=><button key={id} className={tool===id?'selected':''} onClick={()=>void command('tool.select',{tool:id})} title={`${t(id)} (${key})`} aria-label={t(id)} aria-pressed={tool===id}><Icon size={19}/></button>)}</div>
          <label className="vector-toggle" title={t('vectorHint')}><input type="checkbox" checked={doc.retainVectors} onChange={e=>void command('canvas.keepObjects',{keep:e.target.checked})}/>{t('retainVectors')}</label>
        </div></RibbonGroup>
        <RibbonGroup label={t('properties')}><div className="brush-settings">
          <SizeField label={t('size')} smaller={t('smaller')} larger={t('larger')} value={size} disabled={['fill','picker','crop'].includes(tool)} onChange={value=>void command('tool.style',{size:value})}/>
          <label htmlFor="opacity">{t('opacity')}<input id="opacity" type="range" min="1" max="100" value={opacity} disabled={['fill','picker','crop'].includes(tool)} onChange={e=>void command('tool.style',{opacity:+e.target.value/100})}/><span>{opacity}%</span></label>
          {(tool==='rectangle'||tool==='ellipse')&&<label className="shape-filled"><input type="checkbox" checked={filled} onChange={e=>void command('tool.style',{filled:e.target.checked})}/>{t('filled')}</label>}
          {tool==='text'&&<div className="text-settings"><select aria-label="Font" value={textFont} onChange={e=>void command('tool.style',{font:e.target.value})}><option value="sans-serif">Sans serif</option><option value="serif">Serif</option><option value="monospace">Monospace</option></select><label><input type="checkbox" checked={textBold} onChange={e=>void command('tool.style',{bold:e.target.checked})}/>{language==='nl'?'Vet':'Bold'}</label></div>}
          {tool==='select'&&typeof selection==='number'&&<RibbonMenu icon={MousePointer2} label="Object">          {selectedOperation?.type==='text'&&<div className="text-settings"><select aria-label="Font" value={textFont} onChange={e=>void command('tool.style',{font:e.target.value})}><option value="sans-serif">Sans serif</option><option value="serif">Serif</option><option value="monospace">Monospace</option></select><label><input type="checkbox" checked={textBold} onChange={e=>void command('tool.style',{bold:e.target.checked})}/>{language==='nl'?'Vet':'Bold'}</label></div>}{selectedOperation&&'filled' in selectedOperation&&<label><input type="checkbox" checked={filled} onChange={e=>void command('tool.style',{filled:e.target.checked})}/>{t('filled')}</label>}          {tool==='select'&&selection!==null&&selectedOperation&&<div className="object-actions"><button className="ribbon-small-button" disabled={!('color' in selectedOperation)} onClick={()=>void command('selection.applyStyle')}>{t('objectApply')}</button><button className="ribbon-small-button" onClick={() => void command('selection.delete')}><Trash2 size={13}/>{t('deleteObject')}</button></div>}</RibbonMenu>}
        </div></RibbonGroup>
        <RibbonGroup label={t('colors')}><div className="color-control"><label className="current-color" style={{ background: color }} title={t('color')}><input type="color" aria-label={t('color')} value={color} onChange={e => void command('tool.style', { color: e.target.value })}/></label><div className="palettes"><div className="palette">{OPENAEC_PALETTE.map(c => <button key={c} style={{ background: c }} className={c === color ? 'color-active' : ''} title={c} aria-label={c} onClick={() => void command('tool.style', { color: c })}/>)}</div>
          {houseStyle.colors.length > 0 && <div className="brand-palette" role="group" aria-label={`${t('huisstijlColors')}: ${houseStyle.name}`}>{houseStyle.colors.slice(0, 10).map(c => <button key={c} style={{ background: c }} className={c === color ? 'color-active' : ''} title={c} aria-label={c} onClick={() => void command('tool.style', { color: c })}/>)}</div>}</div></div></RibbonGroup>
        <RibbonGroup label={t('image')}><div className="image-commands">
          <button onClick={()=>{void command('tool.select',{tool:'crop'});notify(t('cropHint'));}}><Crop size={16}/>{t('crop')}</button>
          <button onClick={()=>{setNewWidth(doc.width);setNewHeight(doc.height);setModal('resize');}}><Scaling size={16}/>{t('resize')}</button>
          <RibbonMenu icon={RotateCw} label={language==='nl'?'Draaien / spiegelen':'Rotate / flip'}>
            <button onClick={()=>imageCommand('image.rotate', { direction: 'left' })}><RotateCcw size={16}/>{t('left90')}</button><button onClick={()=>imageCommand('image.rotate', { direction: 'right' })}><RotateCw size={16}/>{t('right90')}</button><hr/>
            <button onClick={()=>imageCommand('image.flip', { direction: 'horizontal' })}><FlipHorizontal2 size={16}/>{t('flip')}</button><button onClick={()=>imageCommand('image.flip', { direction: 'vertical' })}><FlipVertical2 size={16}/>{t('flipVertical')}</button>
          </RibbonMenu>
        </div><div className="image-commands">
          <button onClick={()=>{setCorrections({brightness:0,contrast:0,saturation:100});setModal('adjust');}}><SlidersHorizontal size={16}/>{t('adjustments')}</button>
          <RibbonMenu icon={Contrast} label={language==='nl'?'Filters':'Filters'}><button onClick={()=>imageCommand('image.filter', { kind: 'grayscale' })}>{t('grayscale')}</button><button onClick={()=>imageCommand('image.filter', { kind: 'invert' })}>{t('invert')}</button><button onClick={()=>imageCommand('image.filter', { kind: 'sepia' })}>{t('sepia')}</button></RibbonMenu>
          <RibbonMenu icon={ImageIcon} label={t('canvas')}><label>{t('background')}<select aria-label={t('background')} value={doc.background} onChange={e=>void command('canvas.background',{color:e.target.value})}><option value="#ffffff">{t('white')}</option><option value="transparent">{t('transparent')}</option>{!['#ffffff','transparent'].includes(doc.background)&&<option value={doc.background}>{doc.background}</option>}</select></label><button disabled={!doc.operations.length} onClick={()=>void clearCanvas()}><Trash2 size={15}/>{t('clear')}</button></RibbonMenu>
        </div>{/* Only with a logo, and only in the desktop app: without a house style the ribbon stays as it was. */isDesktop() && !isPlatformBuild && houseStyle.logo && <div className="image-commands">
          <button title={`${t('insertLogo')}: ${houseStyle.name}`} onClick={()=>void insertLogo()}><ImagePlus size={16}/>{t('insertLogo')}</button>
          <button title={`${t('watermarkHint')}: ${houseStyle.name}`} onClick={()=>void insertLogo(true)}><Stamp size={16}/>{t('insertWatermark')}</button>
        </div>}</RibbonGroup>
        <RibbonGroup label={t('view')}><div className="view-commands"><button onClick={() => void command('view.fit')}><Scan size={16}/>{t('fit')}</button>
          <RibbonMenu icon={Grid2X2} label={t('view')}><button onClick={()=>void command('view.grid')} aria-pressed={grid}><Grid2X2 size={16}/>{t('grid')}{grid&&<Check size={14}/>}</button><button onClick={()=>void command('view.actualSize')}>{t('actual')}</button><button onClick={()=>void command('view.zoomOut')}><ZoomOut size={16}/>−</button><button onClick={()=>void command('view.zoomIn')}><ZoomIn size={16}/>+</button><hr/><button onClick={()=>void command('view.inspector')}><PanelRight size={16}/>{t('properties')}</button><button onClick={()=>void command('view.focus')}><Maximize2 size={16}/>{t('fullscreen')}</button><button onClick={()=>setModal('settings')}>{t('settings')}</button></RibbonMenu>
          <button onClick={()=>void command('view.focus')}><Maximize2 size={16}/>{t('fullscreen')}</button>
        </div></RibbonGroup>
      </>}
      {tab === 'image' && <>
        <RibbonGroup label={t('groupSize')}><Action icon={Crop} label={t('crop')} onClick={() => { void command('tool.select', { tool: 'crop' }); notify(t('cropHint')); }} active={tool === 'crop'}/><Action icon={Scaling} label={t('resize')} onClick={() => { setNewWidth(doc.width); setNewHeight(doc.height); setModal('resize'); }}/></RibbonGroup>
        <RibbonGroup label={t('groupPosition')}><div className="rotate-control" role="group" aria-label={t('rotate')}><button onClick={() => imageCommand('image.rotate', { direction: 'left' })} title={t('left90')} aria-label={t('left90')}><RotateCcw/></button><button onClick={() => imageCommand('image.rotate', { direction: 'right' })} title={t('right90')} aria-label={t('right90')}><RotateCw/></button><span>{t('rotate')}</span></div><Action icon={FlipHorizontal2} label={t('flip')} onClick={() => imageCommand('image.flip', { direction: 'horizontal' })}/><Action icon={FlipVertical2} label={t('flipVertical')} onClick={() => imageCommand('image.flip', { direction: 'vertical' })}/></RibbonGroup>
        <RibbonGroup label={t('color')}><Action icon={Contrast} label={t('grayscale')} onClick={()=>imageCommand('image.filter', { kind: 'grayscale' })}/><Action icon={Blend} label={t('invert')} onClick={()=>imageCommand('image.filter', { kind: 'invert' })}/><Action icon={SlidersHorizontal} label={t('adjustments')} onClick={()=>{setCorrections({brightness:0,contrast:0,saturation:100});setModal('adjust');}}/></RibbonGroup>
      </>}
      {tab === 'view' && <><RibbonGroup label={t('zoom')}><Action icon={ZoomOut} label="−" onClick={() => void command('view.zoomOut')}/><Action icon={ZoomIn} label="+" onClick={() => void command('view.zoomIn')}/><Action icon={Scan} label={t('fit')} onClick={() => void command('view.fit')}/><Action icon={ImageIcon} label={t('actual')} onClick={() => void command('view.actualSize')}/></RibbonGroup><RibbonGroup label={t('canvas')}><Action icon={Grid2X2} label={t('grid')} onClick={() => void command('view.grid')} active={grid}/></RibbonGroup></>}
    </section>
    <Drawer label={t('file')} open={fileOpen} close={() => setFileOpen(false)}><header><img src={publicAsset('app-icon.svg')} alt="Open Paint Studio"/><h2>Paint Studio</h2><button onClick={() => setFileOpen(false)} aria-label="Close">×</button></header><div className="file-actions" onClick={event => { if ((event.target as HTMLElement).closest('button')) setFileOpen(false); }}><Action icon={FilePlus2} label={t('new')} onClick={() => void command('file.new')}/><Action icon={FolderOpen} label={docsHost ? t('docsOpen') : t('open')} onClick={() => void command('file.open')}/>{!docsHost && <Action icon={FolderOpen} label={t('openIfcx')} onClick={()=>{void command('file.open',{kind:'project'});}}/>}<Action icon={Save} label={t('save')} onClick={() => { void command('file.save'); setFileOpen(false); }}/>{(docsHost || isDesktop()) && <Action icon={Save} label={t('saveAs')} onClick={() => { setFileOpen(false); void command('file.saveAs'); }}/>}<Action icon={Download} label={t('export')} onClick={() => { void exportPng(); setFileOpen(false); }}/><Action icon={Download} label={t('exportSvg')} onClick={()=>void exportAs('svg')}/><Action icon={Download} label="IFCX" onClick={()=>void exportAs('ifcx')}/><Action icon={Download} label="IFCXB" onClick={()=>void exportAs('ifcxb')}/><Action icon={Download} label="JPEG" onClick={()=>void exportAs('jpeg')}/><Action icon={Download} label="WebP" onClick={()=>void exportAs('webp')}/></div><button className="wide-button" onClick={()=>void showFormats()}>{t('formats')}</button><p>IFCX · IFCXB · PNG · JPEG · TIFF · HEIC · PSD · SVG · …</p><p>{t('schemaVersion')} {schemaVersion}</p><small>{t('about')}</small></Drawer>
    <div className="document-bar"><div className="document-tabs" onWheel={event => { event.currentTarget.scrollLeft += event.deltaY; }} role="group" aria-label={t('openTabs')}>{shownTabs.map((tab, index) => {
      const front = tab.id === tabId, name = docsHost ? tab.docsFile?.file.name ?? tab.doc.name : titleOf(tab);
      return <div key={tab.id} ref={front ? frontTab : undefined} className={`document-tab ${front ? 'active' : ''}`} onMouseDown={event => { if (event.button === 1) event.preventDefault(); /* else the browser starts scrolling and there is no click */ }} onAuxClick={event => { if (event.button === 1) { event.preventDefault(); closeTabButton(tab.id, event); } }}>
        <button className="tab-select" aria-current={front ? 'true' : undefined} title={name} onClick={() => void command('document.select', { index })}><ImageIcon size={14}/><span>{name}</span>{isUnsaved(tab) && <span className="tab-dot" role="img" aria-label={t('docsUnsaved')} title={t('docsUnsaved')}/>}</button>
        <button className="tab-close" title={t('closeTab')} aria-label={`${t('closeTab')}: ${name}`} onClick={event => closeTabButton(tab.id, event)}><X size={13}/></button>
      </div>;
    })}</div><button onClick={() => void command('file.new')} title={t('new')} aria-label={t('new')}>+</button><span className="workspace-label">{docsHost ? t('docs') : t('local')}</span></div>
    <div className="work-area">

      <main ref={workspace} className="canvas-workspace">
        <div className="workspace-topline"><span>{t('canvas')} <ChevronRight size={12}/> {doc.name}</span><div className="canvas-view-controls"><span>{doc.width} × {doc.height} px</span><button onClick={()=>void command('view.focus')} aria-label={t('fullscreen')} title={t('fullscreen')}><Maximize2 size={15}/><span>{t('fullscreen')}</span></button></div></div>
        <div className="canvas-scroll"><div className="canvas-margin"><div className="artboard" style={{ width: doc.width * zoom / 100, height: doc.height * zoom / 100 } as CSSProperties}>
          <canvas ref={canvas} className="drawing" aria-label={t('canvas')} width={pixelWidth} height={pixelHeight}/>
          {grid && <div className="grid-overlay" style={{ backgroundSize: `${20 * zoom / 100}px ${20 * zoom / 100}px` }}/>}
          <canvas ref={preview} className={`drawing input-canvas tool-${tool}`} width={pixelWidth} height={pixelHeight} aria-label="Drawing surface" onMouseDown={event=>{if(tool==='text')event.preventDefault();/* the text field that just opened keeps the focus */}} onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={() => { gesture.current = null; objectDrag.current=null;setTransient(null);previewGesture(); }}/>
          {selectedBounds&&<div className="selection-outline" style={{left:selectedBounds.x*zoom/100,top:selectedBounds.y*zoom/100,width:selectedBounds.width*zoom/100,height:selectedBounds.height*zoom/100}}>{selectionHandles.map(({ handle, at }) => <i key={typeof handle === 'string' ? handle : `${handle.x},${handle.y}`} style={{ left: (at.x - selectedBounds.x) * zoom / 100, top: (at.y - selectedBounds.y) * zoom / 100 }}/>)}</div>}
          {textBox&&<div className="inline-text-editor" style={{left:Math.min(textBox.at.x*zoom/100,Math.max(0,doc.width*zoom/100-250)),top:textBox.at.y*zoom/100}}><textarea autoFocus aria-label={t('textInput')} placeholder={t('textInput')} maxLength={2000} rows={3} value={text} onChange={e=>setText(e.target.value)} onKeyDown={e=>{if((e.ctrlKey||e.metaKey)&&e.key==='Enter'){e.preventDefault();void placeText();}}} style={{fontFamily:textFont,fontWeight:textBold?'bold':'normal',fontSize:Math.max(14,size*zoom/100),color,background:isPale(color)?'#3a3a42':'#ffffff',caretColor:'currentColor'}}/><div><button onClick={() => void placeText()}><CheckCheck size={14}/>{t('textDone')}</button><button onClick={()=>setTextBox(null)}>{t('cancel')}</button></div></div>}
          <span className="canvas-corner"/>
        </div><div className="canvas-caption">{doc.width} × {doc.height} <span>PX</span></div></div></div>
        <div className="workspace-tip">{tool === 'text' ? t('textHint') : tool === 'crop' ? t('cropHint') : t('help')}</div>
      </main>
      {inspectorOpen&&<aside className="inspector"><div className="panel-heading">{t('properties')}<span>01</span></div>
        <section className="inspector-section"><h3>{t('canvas')}</h3><div className="dimension-pair"><div><small>{t('width')}</small><strong>{doc.width} <em>px</em></strong></div><span>×</span><div><small>{t('height')}</small><strong>{doc.height} <em>px</em></strong></div></div></section>
        <div className="panel-heading history-heading"><span><Clock3 size={14}/>{t('history')}</span><b>{doc.operations.length}</b></div><div className="history-list">{!doc.operations.length ? <div className="empty-history"><Paintbrush size={26}/><strong>{t('noHistory')}</strong><p>{t('historyHint')}</p></div> : [...doc.operations].reverse().slice(0, 200).map((op, i) => <button type="button" className={`history-item ${i === 0 ? 'latest' : ''} ${selection === doc.operations.length - 1 - i && tool === 'select' ? 'picked' : ''}`} key={`${doc.operations.length - i}-${op.type}`} title={t('selectObject')} onClick={() => void command('selection.object', { index: doc.operations.length - 1 - i })}><span className="history-number">{String(doc.operations.length - i).padStart(2, '0')}</span><span>{op.type === 'image' ? t('image') : t(op.type)}</span>{i === 0 && <Check size={13}/>}</button>)}</div>
        <footer className="inspector-footer"><img src={publicAsset('brand/openaec-symbol-transparent.svg')} alt=""/><span>Own your tools.<small>OpenAEC Foundation</small></span></footer>
      </aside>}
    </div>
    <footer className="statusbar"><span className="status-dot"/><span title={t(status)}>{t(status)}</span><span className="status-divider"/><span>{Math.max(0, position.x)}, {Math.max(0, position.y)} px</span><span className="status-spacer"/><span>{t(tool)}</span><span className="status-divider"/><button onClick={() => void command('view.fit')} title={t('fit')} aria-label={t('fit')}><Scan size={14}/></button><button onClick={() => void command('view.zoom', { percent: zoomWithin(zoom - 10) })} aria-label="Zoom out">−</button><input type="range" aria-label={t('zoom')} min="10" max="400" value={zoom} onChange={e => void command('view.zoom', { percent: +e.target.value })}/><button onClick={() => void command('view.zoom', { percent: zoomWithin(zoom + 10) })} aria-label="Zoom in">+</button><button className="zoom-number" onClick={() => void command('view.actualSize')}>{zoom}%</button><span className="status-divider"/>{agentHere && <><span className="ai-status"><button className={agentDoing ? 'at-work' : undefined} aria-label={t('aiTitle')} title={t('aiTitle')} onClick={() => setModal('ai')}><Bot size={14}/><span>{t('ai')}</span></button><span className="ai-sign" role="status">{agentShown && t('aiStatus').replace('{command}', agentShown)}</span></span><span className="status-divider"/></>}<button className="huisstijl-status" aria-label={t('huisstijl')} title={`${t('huisstijl')}: ${houseStyle.name}`} onClick={() => setModal('huisstijl')}><span>{t('huisstijl')}: {houseStyle.name}</span></button></footer>
    {(busy||filling>0)&&<div className="processing-indicator" role="status"><span/>{t('processing')}</div>}
    {(toast || lasting) && <div className="toasts">
      {toast && <div role="status" className="toast">{toast}{toastAction && <button className="toast-action" onClick={() => { setToast(''); toastAction.run(); }}>{toastAction.label}</button>}<button onClick={() => setToast('')} aria-label="Dismiss">×</button></div>}
      {lasting && <div role="alert" className="toast lasting">{lasting}<button onClick={() => setLasting('')} aria-label="Dismiss">×</button></div>}
    </div>}
    <Dialog title={t('confirm')} open={question !== null} close={() => answer(false)} describedBy="question-text">{question && <><p id="question-text">{question.message}</p><div className="question-actions"><button data-first className="ribbon-small-button" onClick={() => answer(false)}>{t('cancel')}</button><button className="primary" onClick={() => answer(true)}>{t(question.action)}</button></div></>}</Dialog>
    <Dialog title={t('new')} open={modal === 'new'} close={() => setModal('')}><form {...newForm.form}><label>{t('name')}<input required maxLength={120} value={newName} onChange={e => setNewName(e.target.value)}/></label><div className="form-row"><label>{t('width')}<input required type="number" min="1" max="4096" value={newWidth} onChange={e => setNewWidth(+e.target.value)}/></label><label>{t('height')}<input required type="number" min="1" max="4096" value={newHeight} onChange={e => setNewHeight(+e.target.value)}/></label></div><div className="presets">{[[1200, 800], [1920, 1080], [1024, 1024], [800, 600]].map(([w, h]) => <button type="button" key={w} onClick={() => { setNewWidth(w); setNewHeight(h); }}>{w} × {h}</button>)}</div><label>{t('background')}<select value={newBackground} onChange={e => setNewBackground(e.target.value)}><option value="#ffffff">{t('white')}</option><option value="transparent">{t('transparent')}</option></select></label><button className="primary" {...newForm.submit}>{t('create')}</button></form></Dialog>
    <Dialog title={t('resize')} open={modal === 'resize'} close={() => setModal('')}><form {...resizeForm.form}><div className="form-row"><label>{t('width')}<input required type="number" min="1" max="4096" value={newWidth} onChange={e => setNewWidth(+e.target.value)}/></label><label>{t('height')}<input required type="number" min="1" max="4096" value={newHeight} onChange={e => setNewHeight(+e.target.value)}/></label></div><button className="primary" {...resizeForm.submit}>{t('apply')}</button></form></Dialog>
    <Dialog title={t('adjustments')} open={modal==='adjust'} close={()=>setModal('')}>{(['brightness','contrast','saturation'] as const).map(key=><label key={key}>{t(key==='contrast'?'contrastValue':key)} <span>{corrections[key]}</span><input type="range" min={key==='saturation'?0:-100} max={key==='saturation'?200:100} value={corrections[key]} onChange={e=>setCorrections(value=>({...value,[key]:+e.target.value}))}/></label>)}<button className="primary" onClick={()=>imageCommand('image.filter', { kind: 'adjust', ...corrections })}>{t('apply')}</button></Dialog>
    <Dialog title={t('formats')} open={modal==='formats'} close={()=>setModal('')}><p>PNG · JPEG · GIF · WebP · BMP · TIFF · HEIC / HEIF · AVIF · PSD · SVG · ICO · TGA · JPEG XL · JPEG 2000 · EXR · RAW</p><p>{language==='nl'?'Bij animaties en bestanden met meerdere pagina’s wordt het eerste beeld geopend. Grote afbeeldingen worden passend gemaakt.':'Animations and multipage files open as a single first frame. Large images are scaled to fit.'}</p><div className="format-list">{formats.map(item=><span key={item.format} title={item.description}>{item.format}</span>)}</div></Dialog>
    <Dialog title={t('settings')} open={modal === 'settings'} close={() => setModal('')}><label>{t('theme')}<select aria-label={t('theme')} value={theme} onChange={e => void command('app.theme', { theme: e.target.value })}>{themes.map(([id, label]) => <option key={id} value={id}>{t(label)}</option>)}</select></label><label>{t('language')}<select aria-label={t('language')} value={language} onChange={e => void command('app.language', { language: e.target.value })}><option value="nl">Nederlands</option><option value="en">English</option></select></label><h3>{t('shortcuts')}</h3><dl className="shortcut-list">{helpTexts[language].shortcuts.map(([keys, what]) => <div key={keys}><dt>{keys}</dt><dd>{what}</dd></div>)}</dl><h3>{t('goodToKnow')}</h3><ul className="help-notes">{[...(isPlatformBuild ? [] : [helpTexts[language].drafts]), ...helpTexts[language].notes, ...(isDesktop() && !isPlatformBuild ? [helpTexts[language].houseStyle] : [])].map(note => <li key={note}>{note}</li>)}</ul><div className="about-note"><strong>OpenAEC Paint Studio · {releaseVersion}</strong><p>{t('schemaVersion')} {schemaVersion}</p><p>{t('about')}</p>{isPlatformBuild ? <span>OpenAEC-Blueprint · CC BY-SA 4.0</span> : <a href="https://github.com/OpenAEC-Foundation/OpenAEC-Blueprint" target="_blank" rel="noreferrer">OpenAEC-Blueprint · CC BY-SA 4.0</a>}</div></Dialog>
    <Dialog title={t('docsOpen')} open={modal === 'docsOpen'} close={() => setModal('')}>{docsList === null ? <p>{t('docsLoading')}</p> : docsList.length === 0 ? <p>{t('docsEmpty')}</p> : <div className="docs-list">{docsList.map(item => <button key={item.id} className="wide-button" onClick={() => { if (docsHost) void pickDocsFile(docsHost, item.id); }}><span>{item.name}</span><small>{item.modified}</small></button>)}</div>}</Dialog>
    <Dialog title={t('openIfcx')} open={modal === 'openIfcx'} close={() => setModal(chosen?.docs ? 'docsOpen' : '')}>{chosen && <><dl className="file-details"><dt>{t('file')}</dt><dd>{chosen.file.name}</dd><dt>{t('image')}</dt><dd>{chosen.empty ? t('nothingYet') : `${chosen.width} × ${chosen.height} px`}</dd><dt>{t('schemaVersion')}</dt><dd>{chosen.schemaVersion ?? t('schemaUnknown')}</dd></dl><button className="primary" disabled={busy} onClick={() => void openChosen()}>{t('open')}</button></>}</Dialog>
    <Dialog title={t('saveAs')} open={modal === 'saveAs'} close={() => setModal('')}><form {...saveAsForm.form}><label>{t('name')}<input required maxLength={120} value={saveAsName} onChange={e => setSaveAsName(e.target.value)}/></label><label>{t('fileFormat')}<select aria-label={t('fileFormat')} value={saveAsFormat} onChange={e => setSaveAsFormat(e.target.value as DocsFormat)}>{docsFormats.map(item => <option key={item.format} value={item.format}>{item.label}</option>)}</select></label><div className="save-as-footer"><small>{nameFor(saveAsName, saveAsFormat)}</small><button className="primary" disabled={busy} {...saveAsForm.submit}>{t('docsSave')}</button></div></form></Dialog>
    <HuisstijlDialog open={modal === 'huisstijl'} close={() => setModal('')} style={houseStyle} onChange={chooseHouseStyle} language={language} t={t}/>
    {agentHere && aiOpened && <Suspense fallback={null}><AiDialog open={modal === 'ai'} close={() => setModal('')} t={t} language={language}/></Suspense>}
  </div>;
}
