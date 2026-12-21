// `window.__OPDS_APP__` for the assistant of the SuperCloud (OpenAEC-Blueprint docs/supercloud-koppeling.md; docs/SUPERCLOUD.md). The tools themselves
// (siteAppTools.ts, with zod schemas) are a separate chunk, loaded on the first call. Browser build only, not under Tauri.
import type { PaintHost, SiteAppToolDefinition } from '../siteAppTools';

export interface SiteApp {
  tools(): Promise<string[]>;
  definitions(): Promise<SiteAppToolDefinition[]>;
  run(name: string, args?: Record<string, unknown>): Promise<unknown>;
}
type Target = Window & { __OPDS_APP__?: SiteApp };

/** Put `window.__OPDS_APP__` in place. Returns the cleanup. */
export function installSiteAppTools(host: PaintHost, target: Target = window as Target): () => void {
  if ('__TAURI_INTERNALS__' in target) return () => {};
  let loaded: ReturnType<typeof load> | undefined;
  const load = () => import('../siteAppTools').then(module => module.createSiteAppTools(host));
  const tools = () => (loaded ??= load());
  const app: SiteApp = {
    tools: async () => (await tools()).tools(),
    definitions: async () => (await tools()).definitions(),
    run: async (name, args) => (await tools()).run(name, args),
  };
  target.__OPDS_APP__ = app;
  return () => { if (target.__OPDS_APP__ === app) delete target.__OPDS_APP__; };
}
