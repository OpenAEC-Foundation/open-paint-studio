// The SuperCloud host contract (OpenAEC-Blueprint docs/supercloud-koppeling.md, route A). In the workplace of an
// OpenAEC SuperCloud environment the page around Paint sets `window.openaecHost` before Paint starts, or later with the
// event `openaec-host-ready`. Open, Save and Save as then go to Docs instead of the file system or a download.
// Without a host (desktop, the plain web version) Paint works as always.

export interface HostFileRef { id: string; name: string; version: string | number }
export interface HostFile extends HostFileRef { readOnly: boolean; bytes: ArrayBuffer | Uint8Array }
export interface SiteHost {
  /** The user's language in the SuperCloud: nl, en, de, fr, es or tr. */
  taal?: string;
  /** light or dark. */
  thema?: string;
  /** The file the user opened Paint with, from Docs. */
  initialFileId?: string;
  open(id: string, version?: string | number): Promise<HostFile>;
  /** With `id`: a new version of that file. With `name`: a new file next to the open one. An empty `id` in the answer means the host gave it as a download. */
  save(bytes: Uint8Array, options: { id?: string; name?: string; expectedVersion?: string | number }): Promise<HostFileRef>;
  /** The files of this tool in the same folder. */
  list(): Promise<{ id: string; name: string; modified: string }[]>;
  versions(id: string): Promise<{ version: string | number; modified: string; author?: string }[]>;
}

declare global { interface Window { openaecHost?: SiteHost } }

export const HOST_READY = 'openaec-host-ready';
export const HOST_PREFERENCES = 'openaec-host-preferences';

export function currentHost(target: Window = window): SiteHost | null {
  return target.openaecHost ?? null;
}

/** The host, waiting at most `timeoutMs` for `openaec-host-ready`; null when Paint does not run in the SuperCloud. */
export function waitForHost(timeoutMs: number, target: Window = window): Promise<SiteHost | null> {
  const host = currentHost(target);
  if (host || timeoutMs <= 0) return Promise.resolve(host);
  return new Promise(resolve => {
    const done = () => { target.removeEventListener(HOST_READY, done); clearTimeout(timer); resolve(currentHost(target)); };
    const timer = setTimeout(done, timeoutMs);
    target.addEventListener(HOST_READY, done);
  });
}

export function toBytes(data: ArrayBuffer | Uint8Array): Uint8Array {
  return data instanceof Uint8Array ? data : new Uint8Array(data);
}

/** A readable message from a host error: the host rejects with an Error or a `{message}` object. */
export function hostErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') return error.message;
  return String(error);
}

/** Paint has Dutch and English; the other SuperCloud languages get English. */
export function hostLanguage(taal: string | undefined): 'nl' | 'en' | undefined {
  if (!taal) return undefined;
  return taal.toLowerCase().startsWith('nl') ? 'nl' : 'en';
}

export function hostTheme(thema: string | undefined): 'light' | 'dark' | undefined {
  if (thema === 'dark') return 'dark';
  if (thema === 'light') return 'light';
  return undefined;
}
