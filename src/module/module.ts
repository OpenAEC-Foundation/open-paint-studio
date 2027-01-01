// What the program without a window starts with (src-tauri/openaec_bundle.rs bundles this file). The commands themselves are
// in commands.ts; the app imports that one, so that nothing only this program needs ends up in the web page: here are 8 MB of
// WebAssembly and the fonts. vite.config.ts stops a build that has them.
import script from 'canvaskit-wasm/bin/full/canvaskit.js?raw';
import wasm from 'canvaskit-wasm/bin/full/canvaskit.wasm?url';
import { measureTextWith } from '../../shared/geometry.js';
import { bytesOfDataUrl } from '../../shared/base64.js';
import { loadCanvasKit } from '../headless/canvaskit.js';
import { emptyCanvas } from '../headless/empty.js';
import { bundledFonts } from '../headless/fonts.js';
import { makeRenderer, type Renderer } from '../headless/renderer.js';
import * as commands from './commands.js';
export * from './commands.js';

// CanvasKit starts when something needs a pixel or the width of a text, not before: most commands need neither. When it
// cannot start, such as without memory for its own, the next command tries again: `paint-cli serve` goes on.
let starting: Promise<Renderer> | undefined, ready: Renderer | undefined;
const renderer = () => starting ??= loadCanvasKit(script, bytesOfDataUrl(wasm)).then(kit => ready = makeRenderer(kit, bundledFonts)).catch((error: unknown) => {
  starting = ready = undefined;
  throw error instanceof RangeError || error instanceof WebAssembly.RuntimeError ? new Error('The drawing could not be drawn: there is not enough memory to start the renderer.') : error;
});
async function draw<T>(use: (renderer: Renderer) => Promise<T>): Promise<T> {
  try { return await use(await renderer()); } catch (error) {
    // Out of memory, mostly. What is left of CanvasKit cannot be trusted: the next command starts another.
    if (!(error instanceof WebAssembly.RuntimeError)) throw error;
    starting = ready = undefined;
    throw new Error('The drawing could not be drawn: there is not enough memory for it.');
  }
}
commands.provide({
  render: async doc => emptyCanvas(doc) ?? draw(it => it.render(doc)),
  capture: (doc, width, height, type) => draw(it => it.capture(doc, width, height, type)),
  encode: (doc: Parameters<Renderer['encode']>[0], format: Parameters<Renderer['encode']>[1]) => draw(it => it.encode(doc, format)),
  decode: (bytes: Uint8Array) => draw(it => it.decode(bytes)),
} as Partial<commands.Context>);

// The box around a text is as wide as the text is drawn, and only the fonts know that. Asking is not something that can wait,
// so the first time it stops the command, which has changed nothing yet; with the fonts there it is done again.
let asked = false;
measureTextWith(op => {
  if (ready) return ready.textWidth(op);
  asked = true;
  throw new Error('The width of a text needs the fonts, and they are not there yet.');
});
async function withWidths<T>(run: () => Promise<T>): Promise<T> {
  asked = false;
  // What paint-cli said for this write or open (canvas.forFile, canvas.opening) is used up by the first try: it counts again.
  const again = commands.told();
  try { return await run(); } catch (error) { if (!asked) throw error; }
  await renderer();
  again();
  return run();
}
export const open = (text: string, kind: string) => withWidths(() => commands.open(text, kind));
export const write = (kind: string) => withWidths(() => commands.write(kind));
export const run = (id: string, params: commands.Params) => withWidths(() => commands.run(id, params));
