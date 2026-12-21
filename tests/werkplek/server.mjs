// A stand-in for the SuperCloud workplace (OpenAEC-Blueprint docs/supercloud-koppeling.md), after the werkplek-sandbox
// of Open Calc Studio (verification/werkplek-sandbox): two origins, like the real host.
//  - The platform bundle (dist-platform/) on http://127.0.0.1:<app>/werkplek/app/paint/, with the host's CSP and
//    sandbox on every file, no 'self', and the bridge (brug.js) inserted as the first script of index.html.
//  - The page around it (gast.html, a fake SuperCloud with Docs in memory) on http://localhost:<gast>.
// Run: pnpm build:platform && node tests/werkplek/server.mjs   (Ctrl+C stops). Open http://localhost:49332.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const dist = resolve(process.argv[2] ?? join(here, '..', '..', 'dist-platform'));
const APP_PORT = Number(process.env.WERKPLEK_POORT_APP ?? 49331), GAST_PORT = Number(process.env.WERKPLEK_POORT_GAST ?? 49332);
const APP = `http://127.0.0.1:${APP_PORT}`, GAST = `http://localhost:${GAST_PORT}`;
const BUNDLE = '/werkplek/app/paint/', BRIDGE = '/werkplek/app/brug/brug.js';
export const SANDBOX = 'allow-scripts allow-downloads allow-modals';

const bundleUrl = `${APP}${BUNDLE}`;
const csp = [
  `sandbox ${SANDBOX}`,
  "default-src 'none'",
  `script-src ${bundleUrl} ${APP}${BRIDGE} 'wasm-unsafe-eval'`,
  `worker-src ${bundleUrl} blob:`,
  `style-src ${bundleUrl} 'unsafe-inline'`,
  `img-src ${bundleUrl} data: blob:`,
  `font-src ${bundleUrl} data:`,
  `connect-src ${bundleUrl}`,
  `frame-ancestors ${GAST}`,
  "form-action 'none'", "base-uri 'none'", "object-src 'none'",
].join('; ');
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.wasm': 'application/wasm', '.txt': 'text/plain; charset=utf-8' };

function send(res, status, body, headers = {}) { res.writeHead(status, headers); res.end(body); }
/** A file under `root`, or null when the path leaves it. */
async function fileUnder(root, path) {
  const full = resolve(root, `.${decodeURIComponent(path)}`);
  if (full !== root && !full.startsWith(root + sep)) return null;
  try { return await readFile(full); } catch { return null; }
}

const app = http.createServer(async (req, res) => {
  const path = new URL(req.url, APP).pathname;
  const headers = { 'Content-Security-Policy': csp, 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' };
  if (path === BRIDGE) return send(res, 200, await readFile(join(here, 'brug.js')), { ...headers, 'Content-Type': types['.js'] });
  if (!path.startsWith(BUNDLE)) return send(res, 404, 'Not found', headers);
  const rest = path.slice(BUNDLE.length) || 'index.html';
  let body = await fileUnder(dist, `/${rest}`);
  if (!body) return send(res, 404, 'Not found', headers);
  if (rest === 'index.html') body = Buffer.from(body.toString('utf8').replace('<head>', `<head><script src="${APP}${BRIDGE}"></script>`));
  send(res, 200, body, { ...headers, 'Content-Type': types[extname(rest)] ?? 'application/octet-stream' });
});

const gast = http.createServer(async (req, res) => {
  const path = new URL(req.url, GAST).pathname;
  const headers = { 'Referrer-Policy': 'same-origin', 'Cache-Control': 'no-store' };
  if (path === '/config.js') return send(res, 200, `window.WERKPLEK = ${JSON.stringify({ app: bundleUrl, sandbox: SANDBOX })};\n`, { ...headers, 'Content-Type': types['.js'] });
  const name = path === '/' ? 'gast.html' : path === '/gast.js' ? 'gast.js' : null;
  if (!name) return send(res, 404, 'Not found', headers);
  send(res, 200, await readFile(join(here, name)), { ...headers, 'Content-Type': types[extname(name)] });
});

app.listen(APP_PORT, '127.0.0.1', () => gast.listen(GAST_PORT, 'localhost', () => console.log(`Werkplek: ${GAST} (bundle ${bundleUrl} from ${dist})`)));
