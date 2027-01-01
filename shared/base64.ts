// Base64 without a window. The atob and btoa of the program (prelude.js) go character by character, which takes seconds
// for a photo, and Buffer is not there. V8 has it built in; the tables below are for an engine that does not.
type Native = { fromBase64?: (text: string) => Uint8Array; prototype: { toBase64?: () => string } };
const native = Uint8Array as unknown as Native;
const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const values = new Uint8Array(256).fill(255); for (let i = 0; i < 64; i++) values[letters.charCodeAt(i)] = i;

/** The bytes of base64, also when it is cut into lines: ASCII white space is skipped, as atob and fromBase64 do. */
export function fromBase64(text: string): Uint8Array {
  if (native.fromBase64) return native.fromBase64(text);
  if (/[\t\n\f\r ]/.test(text)) text = text.replace(/[\t\n\f\r ]+/g, '');
  const length = text.length - (text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0), out = new Uint8Array(Math.floor(length * 3 / 4));
  let n = 0, wrong = 0;
  for (let i = 0, at = 0; i < length; i++) {
    const code = text.charCodeAt(i), value = code < 256 ? values[code] : 255;
    wrong |= value; n = n << 6 | value & 63;
    if (i % 4) out[at++] = n >> 6 - i % 4 * 2;
  }
  if (wrong > 63 || length % 4 === 1) throw new SyntaxError('This is not base64.');
  return out;
}
export function toBase64(bytes: Uint8Array): string {
  if (native.prototype.toBase64) return (bytes as unknown as { toBase64(): string }).toBase64();
  const parts: string[] = [], step = 24573; // a multiple of 3
  for (let from = 0; from < bytes.length; from += step) {
    let part = '';
    for (let i = from, end = Math.min(bytes.length, from + step); i < end; i += 3) {
      const n = bytes[i] << 16 | (bytes[i + 1] ?? 0) << 8 | (bytes[i + 2] ?? 0);
      part += letters[n >> 18] + letters[n >> 12 & 63] + (i + 1 < bytes.length ? letters[n >> 6 & 63] : '=') + (i + 2 < bytes.length ? letters[n & 63] : '=');
    }
    parts.push(part);
  }
  return parts.join('');
}
/** The bytes of a `data:` address in base64. */
export const bytesOfDataUrl = (url: string) => fromBase64(url.slice(url.indexOf(',') + 1));
