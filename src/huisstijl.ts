// The house style of the company (issue #23). The desktop app reads it with the Tauri commands of the crate
// openaec-huisstijl: a folder with brand.yaml, or a trade name of a SuperCloud environment fetched with the OpenAEC account
// (account.ts), the same choice for every OpenAEC tool on this computer. Without one, and in the browser or the SuperCloud
// workplace, everything stays in the OpenAEC style, and nothing is asked of a server.
import { operationSchema, type Operation } from '../shared/document';
import { newId } from './openaec-kit/ids';
import { isPlatformBuild } from './supercloud/platform';
import type { Label } from './labels';

export interface HuisstijlColor { key: string; hex: string; description?: string | null }
export interface HuisstijlSummary {
  /** `cloud` (an environment of the SuperCloud) or `map` (a folder with brand.yaml). */
  origin: 'cloud' | 'map';
  host: string;
  tradeName: string;
  brand: string;
  tagline?: string | null;
  view: string;
  colors: HuisstijlColor[];
  fonts: Record<string, string>;
  /** The main logo on disk; the app asks for its contents with huisstijl_logo. */
  logo?: string | null;
  stationery: string[];
  drawingFrames: number;
  warnings: string[];
  updated?: string | null;
  skipped: string[];
}
export interface Installed { dir: string; summary: HuisstijlSummary }
/** A trade name in Beheer of an environment. */
export interface TradeName { naam: string; standaard?: boolean; actief?: boolean; bedrijf?: string | null }
/** What the app uses: the colours to offer, the logo to insert, and where it came from. */
export interface HouseStyle {
  origin: 'openaec' | 'cloud' | 'map'; name: string; colors: string[]; logo: string | null; warnings: string[];
  /** The folder, as a person writes it (without the \\?\ prefix of Windows). */
  dir?: string;
  /** The trade name and the SuperCloud environment it came from, for the dialog. */
  tradeName?: string; host?: string;
  /** The logo file on disk: when it stays the same, the logo is not read again. */
  logoFile?: string;
  /** When the house style was changed in Beheer: fetched again, its logo may be another one under the same name. */
  updated?: string;
}

/** The colours of the app itself, the same as in App.tsx. */
export const OPENAEC_PALETTE: string[] = ['#36363e', '#ffffff', '#a1a1aa', '#d97706', '#f59e0b', '#ea580c', '#dc2626', '#e11d48', '#9333ea', '#4f46e5', '#2563eb', '#0891b2', '#0d9488', '#16a34a', '#65a30d', '#854d0e', '#78716c', '#e7e5e4', '#fcd34d', '#fed7aa', '#fecaca', '#fbcfe8', '#e9d5ff', '#c7d2fe', '#bfdbfe', '#a5f3fc', '#99f6e4', '#bbf7d0', '#d9f99d', '#d6d3d1'];
/** No house style: no colours of its own and no logo, so everything stays as it is. */
export const OPENAEC_HOUSE_STYLE: HouseStyle = { origin: 'openaec', name: 'OpenAEC', colors: [], logo: null, warnings: [] };

const first = ['primary', 'secondary', 'accent', 'text', 'background'];
const maxColors = 15;
const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';
/** A path of Windows as a person writes it: `\\?\UNC\server\share` is `\\server\share`, `\\?\C:\x` is `C:\x`. */
export function displayPath(path: string): string {
  if (/^\\\\\?\\UNC\\/i.test(path)) return `\\\\${path.slice(8)}`;
  if (/^\\\\\?\\[a-z]:/i.test(path)) return path.slice(4);
  return path;
}

/** The house style for the app from what the Rust side returns. Anything missing or wrong is left out, never thrown. */
export function houseStyleOf(installed: Installed | null, logo: string | null): HouseStyle {
  const summary = installed?.summary as Partial<HuisstijlSummary> | undefined;
  if (!installed || !summary || typeof summary !== 'object') return OPENAEC_HOUSE_STYLE;
  const colors = (Array.isArray(summary.colors) ? summary.colors : []).filter((c): c is HuisstijlColor => !!c && typeof c === 'object');
  const rank = (c: HuisstijlColor) => { const at = first.indexOf(text(c.key).toLowerCase()); return at < 0 ? first.length : at; };
  const seen = new Set<string>();
  // A stable sort: the other colours keep the order of brand.yaml.
  for (const color of colors.map((c, n) => ({ c, n })).sort((a, b) => rank(a.c) - rank(b.c) || a.n - b.n)) {
    const hex = text(color.c.hex).toLowerCase();
    if (/^#[0-9a-f]{6}$/.test(hex)) seen.add(hex);
  }
  const dir = displayPath(text(installed.dir)), tradeName = text(summary.tradeName), host = text(summary.host), logoFile = text(summary.logo), updated = text(summary.updated);
  const texts = (list: unknown) => (Array.isArray(list) ? list : []).filter((w): w is string => typeof w === 'string' && !!w.trim());
  return {
    origin: summary.origin === 'cloud' ? 'cloud' : 'map',
    name: tradeName || text(summary.brand) || dir.split(/[/\\]/).filter(Boolean).pop() || 'OpenAEC',
    colors: [...seen].slice(0, maxColors),
    logo: typeof logo === 'string' && logo.startsWith('data:image/') ? logo : null,
    // A file that could not be fetched is worth knowing too: the rest of the house style still works.
    warnings: [...new Set([...texts(summary.warnings), ...texts(summary.skipped)])],
    ...dir ? { dir } : {}, ...tradeName ? { tradeName } : {}, ...host ? { host } : {}, ...logoFile ? { logoFile } : {}, ...updated ? { updated } : {},
  };
}

/** The logo as an image object in the drawing: its own shape, about a fifth of the width, bottom right inside the canvas. */
export function logoOperation(png: { data: string; width: number; height: number }, doc: { width: number; height: number }, o: { fraction?: number; margin?: number } = {}): Operation {
  const { fraction = 0.18, margin = 0.03 } = o;
  const width = Math.max(1, doc.width), height = Math.max(1, doc.height);
  let pw = Math.max(1, png.width), ph = Math.max(1, png.height);
  // An image object is at most 4096 pixels; a larger logo keeps its shape at that size.
  const fit = Math.min(1, 4096 / pw, 4096 / ph);
  pw = Math.max(1, Math.round(pw * fit)); ph = Math.max(1, Math.round(ph * fit));
  let gap = margin * Math.min(width, height);
  if (width - 2 * gap <= 0 || height - 2 * gap <= 0) gap = 0;
  const scale = Math.min(fraction * width / pw, (width - 2 * gap) / pw, (height - 2 * gap) / ph);
  const x = width - gap - pw * scale, y = height - gap - ph * scale;
  return operationSchema.parse({ type: 'image', id: newId(), data: png.data, sourceSize: { width: pw, height: ph }, transform: [scale, 0, 0, scale, x, y] });
}

/** How much of the logo is left in a watermark: the drawing below it stays readable. */
export const WATERMARK_OPACITY = 0.18;
/**
 * The logo as a watermark: one image object like any other, large and in the middle. An image object has no opacity of its
 * own, so the PNG comes in already see-through (rasteriseLogo).
 */
export function watermarkOperation(png: { data: string; width: number; height: number }, doc: { width: number; height: number }, fraction = 0.6): Operation {
  const width = Math.max(1, doc.width), height = Math.max(1, doc.height);
  const fit = Math.min(1, 4096 / png.width, 4096 / png.height), pw = Math.max(1, Math.round(png.width * fit)), ph = Math.max(1, Math.round(png.height * fit));
  const scale = Math.min(fraction * width / pw, fraction * height / ph);
  return operationSchema.parse({ type: 'image', id: newId(), data: png.data, sourceSize: { width: pw, height: ph }, transform: [scale, 0, 0, scale, (width - pw * scale) / 2, (height - ph * scale) / 2] });
}

const units: Record<string, number> = { '': 1, px: 1, pt: 4 / 3, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4 };
const svgLength = (value: string | undefined) => {
  const m = value && /^\s*([0-9]*\.?[0-9]+(?:e[-+]?[0-9]+)?)\s*(px|pt|pc|in|cm|mm)?\s*$/i.exec(value);
  const length = m ? Number(m[1]) * units[(m[2] ?? '').toLowerCase()] : 0;
  return length > 0 && Number.isFinite(length) ? length : 0;
};
/**
 * The shape of an SVG logo (a data URL): from its width and height, or from its viewBox when it has no size of its
 * own (a percentage or nothing). Null when it is no SVG or says nothing about its shape.
 */
export function svgShape(dataUrl: string): { width: number; height: number } | null {
  const m = /^data:image\/svg\+xml(;[^,]*)?,(.*)$/is.exec(dataUrl);
  if (!m) return null;
  let source: string;
  try { source = /;base64/i.test(m[1] ?? '') ? atob(m[2]) : decodeURIComponent(m[2]); } catch { return null; }
  const tag = /<svg\b([^>]*)>/i.exec(source)?.[1] ?? '';
  const attribute = (name: string) => new RegExp(`(?:^|\\s)${name}\\s*=\\s*(["'])(.*?)\\1`, 'is').exec(tag)?.[2];
  const width = svgLength(attribute('width')), height = svgLength(attribute('height'));
  const box = (attribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number), ratio = box.length === 4 && box[2] > 0 && box[3] > 0 ? box[2] / box[3] : 0;
  if (width && height) return { width, height };
  if (ratio) return width ? { width, height: width / ratio } : height ? { width: height * ratio, height } : { width: ratio, height: 1 };
  return null;
}

/** A logo (PNG, SVG or JPEG) as a PNG of at most `max` pixels each way, as an image object needs; see-through with an `opacity`. Only in the browser. */
export async function rasteriseLogo(dataUrl: string, max = 1024, opacity = 1): Promise<{ data: string; width: number; height: number }> {
  const image = new Image();
  image.decoding = 'async';
  await new Promise<void>((resolve, reject) => { image.onload = () => resolve(); image.onerror = () => reject(new Error('logo')); image.src = dataUrl; });
  // An SVG is drawn sharp at the largest size, in its own shape: an SVG with only a viewBox has no natural size (or the
  // 300 × 150 of the browser), so its shape comes from the viewBox. Without anything at all it is square.
  const svg = dataUrl.startsWith('data:image/svg+xml');
  const shape = svg ? svgShape(dataUrl) ?? (image.naturalWidth && image.naturalHeight ? { width: image.naturalWidth, height: image.naturalHeight } : { width: 1, height: 1 }) : null;
  const w = shape?.width || image.naturalWidth || image.width || max, h = shape?.height || image.naturalHeight || image.height || max;
  const scale = svg ? max / Math.max(w, h) : Math.min(1, max / w, max / h);
  const width = Math.max(1, Math.round(w * scale)), height = Math.max(1, Math.round(h * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas');
  ctx.globalAlpha = opacity;
  ctx.drawImage(image, 0, 0, width, height);
  return { data: canvas.toDataURL('image/png'), width, height };
}

/** Only the desktop app has the house style of this computer; not the browser and not the SuperCloud workplace. */
export const onDesktop = () => !isPlatformBuild && typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
export async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(command, args);
}
const withLogo = async (installed: Installed | null) => houseStyleOf(installed, installed ? await call<string | null>('huisstijl_logo').catch(() => null) : null);

/**
 * The house style chosen on this computer; the OpenAEC style when there is none or it cannot be read. With the house
 * style the app has now, its logo is used again while the folder and the logo file stay the same: looking again each
 * time the window comes back then costs one small call.
 */
export async function loadHouseStyle(now?: HouseStyle): Promise<HouseStyle> {
  if (!onDesktop()) return OPENAEC_HOUSE_STYLE;
  try {
    const installed = await call<Installed | null>('huisstijl_status');
    if (installed && now && now.origin !== 'openaec') {
      const next = houseStyleOf(installed, now.logo);
      if (next.dir === now.dir && next.logoFile === now.logoFile && next.updated === now.updated && (next.logo || !next.logoFile)) return next;
    }
    return await withLogo(installed);
  } catch { return OPENAEC_HOUSE_STYLE; }
}
/** Lets the user choose a folder with brand.yaml; null when they did not. Throws the error of the Rust side. */
export async function chooseHouseStyleFolder(): Promise<HouseStyle | null> {
  if (!onDesktop()) return null;
  const { open } = await import('@tauri-apps/plugin-dialog');
  const path = await open({ directory: true, multiple: false });
  if (typeof path !== 'string' || !path) return null;
  return withLogo(await call<Installed>('huisstijl_open_folder', { path }));
}
/** The trade names of an environment of the signed-in user. Throws the error of the Rust side. */
export async function loadTradeNames(host: string): Promise<TradeName[]> {
  if (!onDesktop()) return [];
  const names = await call<unknown>('huisstijl_trade_names', { host });
  return (Array.isArray(names) ? names : []).filter((n): n is TradeName => !!n && !!text((n as TradeName).naam));
}
/** The trade name to show first: the one that is chosen now, else the default of the environment, else the first one. */
export function firstTradeName(names: TradeName[], now?: string): string {
  return (names.find(n => n.naam === now) ?? names.find(n => n.standaard) ?? names[0])?.naam ?? '';
}
/** Fetches the house style of a trade name (the default one without a name) for every OpenAEC tool on this computer. */
export async function fetchHouseStyle(host: string, tradeName: string): Promise<HouseStyle> {
  return onDesktop() ? withLogo(await call<Installed>('huisstijl_fetch', { host, tradeName: tradeName || null })) : OPENAEC_HOUSE_STYLE;
}
/** Back to the OpenAEC style, for every OpenAEC tool on this computer; the folder itself stays. */
export async function clearHouseStyle(): Promise<HouseStyle> {
  if (onDesktop()) await call('huisstijl_clear');
  return OPENAEC_HOUSE_STYLE;
}
const fetchErrors: Record<string, Label> = {
  signed_out: 'huisstijlErrorSignedOut', unauthorized: 'huisstijlErrorUnauthorized', forbidden: 'huisstijlErrorForbidden', not_your_environment: 'huisstijlErrorForbidden', not_found: 'huisstijlErrorNotFound', offline: 'huisstijlErrorOffline', credential_store: 'accountErrorStore', failed: 'huisstijlErrorFetch',
};
/** The label for an error of the Rust side: why fetching failed, a folder without a readable brand.yaml, or anything else. */
export function huisstijlErrorLabel(e: unknown): Label {
  if (typeof e === 'string' && Object.hasOwn(fetchErrors, e)) return fetchErrors[e];
  const message = typeof e === 'string' ? e : e instanceof Error ? e.message : '';
  return /brand\.yaml/i.test(message) ? 'huisstijlErrorFolder' : 'huisstijlErrorGeneric';
}
