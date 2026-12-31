import type { CanvasKit, default as CanvasKitInit } from 'canvaskit-wasm';

/**
 * Starts CanvasKit (Skia as WebAssembly) from its own script, given as text, and its .wasm. The script looks around for
 * Node (`require("fs")`, which esbuild cannot bundle for a browser), a window or a worker, and takes TextDecoder with
 * utf-16le, which the program does not have. As a function it sees only what it is given here, and nothing global changes.
 */
export async function loadCanvasKit(script: string, wasm: Uint8Array): Promise<CanvasKit> {
  const engine = Object.create(WebAssembly) as typeof WebAssembly;
  // At once, not in the background: nothing waits for that in the program.
  engine.instantiateStreaming = async (_, imports) => { const module = new WebAssembly.Module(wasm as BufferSource); return { module, instance: new WebAssembly.Instance(module, imports) }; };
  const module = { exports: {} as unknown as typeof CanvasKitInit };
  new Function('module', 'exports', 'WebAssembly', 'fetch', 'process', 'window', 'document', 'TextDecoder', script)(module, module.exports, engine, () => null);
  return module.exports({ locateFile: () => '' });
}
