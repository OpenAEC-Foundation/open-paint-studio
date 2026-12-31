// The house style of the company (issue #23). The desktop app reads it with the Tauri commands of the crate
// openaec-huisstijl: a folder with brand.yaml, the same choice for every OpenAEC tool on this computer. Without one,
// and in the browser or the SuperCloud workplace, everything stays in the OpenAEC style.
import { operationSchema, type Operation } from '../shared/document';
import { newId } from './openaec-kit/ids';
import { isPlatformBuild } from './supercloud/platform';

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
/** What the app uses: the colours to offer, the logo to insert, and where it came from. */
export interface HouseStyle { origin: 'openaec' | 'cloud' | 'map'; name: string; colors: string[]; logo: string | null; warnings: string[]; dir?: string }

/** The colours of the app itself, the same as in App.tsx. */
export const OPENAEC_PALETTE: string[] = ['#36363e', '#ffffff', '#a1a1aa', '#d97706', '#f59e0b', '#ea580c', '#dc2626', '#e11d48', '#9333ea', '#4f46e5', '#2563eb', '#0891b2', '#0d9488', '#16a34a', '#65a30d', '#854d0e', '#78716c', '#e7e5e4', '#fcd34d', '#fed7aa', '#fecaca', '#fbcfe8', '#e9d5ff', '#c7d2fe', '#bfdbfe', '#a5f3fc', '#99f6e4', '#bbf7d0', '#d9f99d', '#d6d3d1'];
/** No house style: no colours of its own and no logo, so everything stays as it is. */
export const OPENAEC_HOUSE_STYLE: HouseStyle = { origin: 'openaec', name: 'OpenAEC', colors: [], logo: null, warnings: [] };

const first = ['primary', 'secondary', 'accent', 'text', 'background'];
const maxColors = 15;
const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';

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
  const dir = text(installed.dir);
  return {
    origin: summary.origin === 'cloud' ? 'cloud' : 'map',
    name: text(summary.tradeName) || text(summary.brand) || dir.split(/[/\\]/).filter(Boolean).pop() || 'OpenAEC',
    colors: [...seen].slice(0, maxColors),
    logo: typeof logo === 'string' && logo.startsWith('data:image/') ? logo : null,
    warnings: (Array.isArray(summary.warnings) ? summary.warnings : []).filter((w): w is string => typeof w === 'string' && !!w.trim()),
    ...dir ? { dir } : {},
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

/** A logo (PNG, SVG or JPEG) as a PNG of at most `max` pixels each way, as an image object needs. Only in the browser. */
export async function rasteriseLogo(dataUrl: string, max = 1024): Promise<{ data: string; width: number; height: number }> {
  const image = new Image();
  image.decoding = 'async';
  await new Promise<void>((resolve, reject) => { image.onload = () => resolve(); image.onerror = () => reject(new Error('logo')); image.src = dataUrl; });
  // An SVG without a size of its own gets the largest size.
  const w = image.naturalWidth || image.width || max, h = image.naturalHeight || image.height || max;
  const scale = Math.min(1, max / w, max / h);
  const width = Math.max(1, Math.round(w * scale)), height = Math.max(1, Math.round(h * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas');
  ctx.drawImage(image, 0, 0, width, height);
  return { data: canvas.toDataURL('image/png'), width, height };
}

/** Only the desktop app has the house style of this computer; not the browser and not the SuperCloud workplace. */
const hasHouseStyle = () => !isPlatformBuild && typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(command, args);
}
const withLogo = async (installed: Installed | null) => houseStyleOf(installed, installed ? await call<string | null>('huisstijl_logo').catch(() => null) : null);

/** The house style chosen on this computer; the OpenAEC style when there is none or it cannot be read. */
export async function loadHouseStyle(): Promise<HouseStyle> {
  if (!hasHouseStyle()) return OPENAEC_HOUSE_STYLE;
  try { return await withLogo(await call<Installed | null>('huisstijl_status')); } catch { return OPENAEC_HOUSE_STYLE; }
}
/** Lets the user choose a folder with brand.yaml; null when they did not. Throws the error of the Rust side. */
export async function chooseHouseStyleFolder(): Promise<HouseStyle | null> {
  if (!hasHouseStyle()) return null;
  const { open } = await import('@tauri-apps/plugin-dialog');
  const path = await open({ directory: true, multiple: false });
  if (typeof path !== 'string' || !path) return null;
  return withLogo(await call<Installed>('huisstijl_open_folder', { path }));
}
/** Back to the OpenAEC style, for every OpenAEC tool on this computer; the folder itself stays. */
export async function clearHouseStyle(): Promise<HouseStyle> {
  if (hasHouseStyle()) await call('huisstijl_clear');
  return OPENAEC_HOUSE_STYLE;
}
/** The label for an error of the Rust side: a folder without a readable brand.yaml, or anything else. */
export function huisstijlErrorLabel(e: unknown): 'huisstijlErrorFolder' | 'huisstijlErrorGeneric' {
  const message = typeof e === 'string' ? e : e instanceof Error ? e.message : '';
  return /brand\.yaml/i.test(message) ? 'huisstijlErrorFolder' : 'huisstijlErrorGeneric';
}
