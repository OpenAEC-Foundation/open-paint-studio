// Open, Save and Save as over the host contract (host.ts). An image from Docs is saved back in its own format as a new
// version; Save as can write another image format or the project as .ifcx next to it. Kept free of React so it can be
// tested with a fake host (tests/supercloud.test.ts).
import { hostErrorMessage, toBytes, type HostFileRef, type SiteHost } from './host';

/** The formats Paint writes to Docs (issue #4): its own image formats and the .ifcx project. */
export type DocsFormat = 'png' | 'jpeg' | 'webp' | 'svg' | 'ifcx';
export const docsFormats: { format: DocsFormat; extension: string; label: string }[] = [
  { format: 'png', extension: '.png', label: 'PNG' },
  { format: 'jpeg', extension: '.jpg', label: 'JPEG' },
  { format: 'webp', extension: '.webp', label: 'WebP' },
  { format: 'svg', extension: '.svg', label: 'SVG' },
  { format: 'ifcx', extension: '.ifcx', label: 'IFCX (project)' },
];

/** The format to save a file from Docs in, from its name; null when Paint cannot write that kind (save as instead). */
export function formatOf(name: string): DocsFormat | null {
  const extension = /\.([^.]+)$/.exec(name)?.[1]?.toLowerCase();
  if (extension === 'jpg' || extension === 'jpeg') return 'jpeg';
  return docsFormats.some(item => item.format === extension) ? extension as DocsFormat : null;
}

/** The name with the extension of the format, replacing an image or project extension it already has. */
export function nameFor(name: string, format: DocsFormat): string {
  const extension = docsFormats.find(item => item.format === format)!.extension;
  const stem = name.trim().replace(/\.(png|jpe?g|webp|svg|ifcxb?)$/i, '') || 'Untitled';
  return `${stem}${extension}`;
}

export interface DocsFile { file: HostFileRef; readOnly: boolean }
export interface OpenedDocsFile extends DocsFile { bytes: Uint8Array }

export async function openFromDocs(host: SiteHost, id: string, version?: string | number): Promise<OpenedDocsFile> {
  const opened = await host.open(id, version);
  return { file: { id: opened.id, name: opened.name, version: opened.version }, readOnly: !!opened.readOnly, bytes: toBytes(opened.bytes) };
}

export type SaveOutcome =
  /** A new version of the open file, or a new file: it is the open file now. A conflict gives a copy under another name. */
  | { kind: 'saved'; file: HostFileRef; copy: boolean }
  /** The host had no place for it and gave it as a download; the open file does not change. */
  | { kind: 'download'; name: string };

/** Save: a new version of the open file. Without a file Paint can write back to, the caller asks for Save as. */
export function canSaveVersion(open: DocsFile | null): open is DocsFile {
  return !!open && !open.readOnly && formatOf(open.file.name) !== null;
}

export async function saveVersion(host: SiteHost, open: DocsFile, encode: (format: DocsFormat) => Promise<Blob>): Promise<SaveOutcome> {
  const format = formatOf(open.file.name);
  if (!format || open.readOnly) throw new Error('opslaan_als_nodig');
  const bytes = new Uint8Array(await (await encode(format)).arrayBuffer());
  const saved = await host.save(bytes, { id: open.file.id, expectedVersion: open.file.version });
  if (!saved.id) return { kind: 'download', name: saved.name };
  return { kind: 'saved', file: saved, copy: saved.id !== open.file.id };
}

export async function saveAs(host: SiteHost, name: string, format: DocsFormat, encode: (format: DocsFormat) => Promise<Blob>): Promise<SaveOutcome> {
  const bytes = new Uint8Array(await (await encode(format)).arrayBuffer());
  const saved = await host.save(bytes, { name: nameFor(name, format) });
  if (!saved.id) return { kind: 'download', name: saved.name };
  return { kind: 'saved', file: saved, copy: false };
}

export { hostErrorMessage };
