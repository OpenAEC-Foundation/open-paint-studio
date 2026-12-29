// The shared library for saving without loss (openaec/crates/openaec-file), as WebAssembly for the browser version.
type Library = { memory: WebAssembly.Memory; openaec_file_alloc(size: number): number; openaec_file_merged(at: number, size: number): number };

/** Gets the library once. Ask for it when a file is opened: by the time of saving there may be no network. */
export function loadMerge(bytes: () => Promise<BufferSource>) {
  let library: Promise<Library> | undefined;
  const ready = () => library ??= bytes().then(async code => (await WebAssembly.instantiate(code)).instance.exports as unknown as Library).catch(error => {
    library = undefined;
    throw new Error(`Nothing was saved: the part of the app that saves could not be loaded. Try again. (${error instanceof Error ? error.message : error})`);
  });
  /** `text` with what changed from `base` to `ours`; everything else keeps its own text. */
  const merge = async (text: string, base: string, ours: string) => {
    const { memory, openaec_file_alloc, openaec_file_merged } = await ready();
    const asked = new TextEncoder().encode(JSON.stringify({ text, base, ours, separate: [] })), at = openaec_file_alloc(asked.length) >>> 0;
    new Uint8Array(memory.buffer).set(asked, at);
    const answer = openaec_file_merged(at, asked.length) >>> 0, size = new DataView(memory.buffer).getUint32(answer, true);
    const said = new TextDecoder('utf-8', { ignoreBOM: true }).decode(new Uint8Array(memory.buffer, answer + 5, size - 1));
    if (new Uint8Array(memory.buffer)[answer + 4]) throw new Error(said);
    return said;
  };
  return { ready, merge };
}
