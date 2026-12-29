// The page around Paint in the fake workplace: a SuperCloud with Docs in memory. It answers the bridge in Paint's frame
// (brug.js) with the version rules of openaec-storage, as the werkplek-sandbox of Open Calc Studio mimics them:
//  - a save is a new version only when the expected version is the current one; otherwise a conflict copy
//    "<stem> (conflict Anna <date>)<ext>" next to it, version 1;
//  - Save as gets a free name ("name (2).png") and only the kinds of the tool (else soort_niet_toegestaan);
//  - opening an older version, or a file someone else locked, is read-only.
// The test drives it through `window.werkplek`.
'use strict';
const CFG = window.WERKPLEK;
const files = new Map();
const log = [], problems = [];
let frame = null, nextId = 1, nextFile = 1, refuseNext = null, readOnlyNext = false, saveTakes = 0;
const pending = new Map();
const CONFLICT_STAMP = 'conflict Anna 2026-12-21 1200';

function current(file) { return file.versions[file.versions.length - 1]; }
function failure(message, code) { const error = new Error(message); error.code = code; return error; }
function freeName(name) {
  const taken = new Set([...files.values()].map(file => file.name));
  if (!taken.has(name)) return name;
  const [, stem, ext] = /^(.*?)(\.[^.]+)?$/.exec(name);
  for (let i = 2; ; i++) if (!taken.has(`${stem} (${i})${ext ?? ''}`)) return `${stem} (${i})${ext ?? ''}`;
}
function addFile(name, bytes) {
  const id = `f${String(nextFile++).padStart(9, '0')}`;
  files.set(id, { name, versions: [{ version: 1, bytes, author: 'Anna' }] });
  return id;
}
function checkRefusal() {
  if (!refuseNext) return;
  const code = refuseNext; refuseNext = null;
  throw failure(code === 'quotum_ruimte_vol' ? 'De ruimte is vol.' : 'Geen toegang tot deze plek', code);
}

function handle(d) {
  switch (d.soort) {
    case 'open': {
      const file = files.get(d.bestand);
      if (!file) throw failure('Dit bestand mag deze pagina niet openen.');
      let version = current(file), readOnly = readOnlyNext || !!file.lockedBy;
      readOnlyNext = false;
      if (d.versie !== undefined) {
        version = file.versions.find(v => v.version === d.versie);
        if (!version) throw failure('Deze versie bestaat niet.', 'versie_ongeldig');
        readOnly = true;
      }
      const bytes = version.bytes.slice(0);
      return { waarde: { bestand: d.bestand, naam: file.name, versie: version.version, alleen_lezen: readOnly, bytes }, transfer: [bytes] };
    }
    case 'opslaan': {
      checkRefusal();
      const file = files.get(d.bestand);
      if (!file) throw failure('Dit bestand mag deze pagina niet openen.');
      if (d.verwachte_versie !== current(file).version || file.lockedBy) {
        const name = freeName(file.name.replace(/(\.[^.]+)?$/, ext => ` (${CONFLICT_STAMP})${ext}`));
        const id = addFile(name, d.bytes);
        return { waarde: { bestand: id, naam: name, versie: 1, conflict: true } };
      }
      const version = current(file).version + 1;
      file.versions.push({ version, bytes: d.bytes, author: 'Anna' });
      return { waarde: { bestand: d.bestand, naam: file.name, versie: version, conflict: false } };
    }
    case 'opslaan_als': {
      checkRefusal();
      if (!/\.(png|jpe?g|webp|svg|ifcx)$/i.test(d.naam || '')) throw failure('Deze soort bestand mag hier niet worden opgeslagen.', 'soort_niet_toegestaan');
      const name = freeName(d.naam);
      return { waarde: { bestand: addFile(name, d.bytes), naam: name, versie: 1 } };
    }
    case 'lijst': return { waarde: [...files].map(([id, file]) => ({ id, name: file.name, modified: '2026-12-21 12:00:00' })).sort((a, b) => a.name.localeCompare(b.name)) };
    case 'versies': {
      const file = files.get(d.bestand);
      if (!file) throw failure('Dit bestand mag deze pagina niet openen.');
      return { waarde: file.versions.map(v => ({ version: v.version, modified: '2026-12-21 12:00:00', author: v.author })).reverse() };
    }
    default: throw failure(`Onbekend verzoek: ${d.soort}`, 'onbekende_soort');
  }
}

window.addEventListener('message', async event => {
  if (!frame || event.source !== frame.contentWindow || event.origin !== 'null') return;
  const d = event.data;
  if (!d || d.werkplek !== 1) return;
  if (typeof d.antwoord === 'number') {
    const w = pending.get(d.antwoord);
    if (!w) return;
    pending.delete(d.antwoord);
    d.ok ? w.resolve(d.waarde) : w.reject(new Error(d.fout));
    return;
  }
  if (d.soort === 'csp' || d.soort === 'fout') { problems.push(d); render(); return; }
  if (d.soort === 'hallo') { log.push({ soort: 'hallo' }); render(); return; }
  log.push({ soort: d.soort, bestand: d.bestand, naam: d.naam, versie: d.verwachte_versie ?? d.versie });
  const reply = (message, transfer) => frame.contentWindow.postMessage({ werkplek: 1, antwoord: d.id, ...message }, '*', transfer || []);
  if (d.soort === 'opslaan' && saveTakes) await new Promise(resolve => setTimeout(resolve, saveTakes));
  try {
    const { waarde, transfer } = handle(d);
    reply({ ok: true, waarde }, transfer);
  } catch (error) {
    reply({ ok: false, fout: error.message, code: error.code });
  }
  render();
});

function askApp(soort, fields = {}) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    frame.contentWindow.postMessage({ werkplek: 1, id, soort, ...fields }, '*');
  });
}

function render() {
  document.getElementById('docs').textContent = [...files].map(([id, f]) => `${id} ${f.name} v${current(f).version}`).join('\n');
  document.getElementById('log').textContent = log.slice(-30).map(m => JSON.stringify(m)).join('\n') + (problems.length ? `\n\nPROBLEMEN\n${problems.map(p => JSON.stringify(p)).join('\n')}` : '');
}

async function imageBytes(width, height, color, type) {
  const canvas = new OffscreenCanvas(width, height), ctx = canvas.getContext('2d');
  ctx.fillStyle = color; ctx.fillRect(0, 0, width, height);
  return (await canvas.convertToBlob({ type })).arrayBuffer();
}

window.werkplek = {
  /** Put an image in Docs; returns its id. */
  addText(name, text) { const id = addFile(name, new TextEncoder().encode(text).buffer); render(); return id; },
  async addImage(name, width, height, color, type = 'image/png') { const id = addFile(name, await imageBytes(width, height, color, type)); render(); return id; },
  /** Start Paint in the sandboxed frame, as the SuperCloud does: with the file, language and theme in the hash. */
  start({ bestand, taal = 'nl', thema = 'light' } = {}) {
    frame?.remove();
    frame = document.createElement('iframe');
    frame.setAttribute('sandbox', CFG.sandbox);
    frame.setAttribute('credentialless', '');
    frame.title = 'Open Paint Studio';
    const hash = new URLSearchParams({ ouder: location.origin, app: 'paint', taal, thema, ...(bestand ? { bestand } : {}) });
    frame.src = `${CFG.app}index.html#${hash}`;
    document.getElementById('plek').append(frame);
  },
  files: () => [...files].map(([id, f]) => ({ id, name: f.name, versions: f.versions.map(v => v.version) })),
  async imageSize(id) { const bitmap = await createImageBitmap(new Blob([current(files.get(id)).bytes])); return { width: bitmap.width, height: bitmap.height }; },
  head(id, count = 8) { return [...new Uint8Array(current(files.get(id)).bytes.slice(0, count))]; },
  text(id) { return new TextDecoder().decode(current(files.get(id)).bytes); },
  /** Someone else saves a version, so Paint's next save is stale. */
  someoneSaves(id) { const file = files.get(id); file.versions.push({ version: current(file).version + 1, bytes: current(file).bytes.slice(0), author: 'Piet' }); render(); },
  refuseNext(code) { refuseNext = code; },
  slowSaves(ms) { saveTakes = ms; },
  openNextReadOnly() { readOnlyNext = true; },
  preferences(taal, thema) { frame.contentWindow.postMessage({ werkplek: 1, soort: 'voorkeuren', taal, thema }, '*'); },
  tools: () => askApp('app.tools'),
  definitions: () => askApp('app.definities'),
  run: (naam, argumenten) => askApp('app.run', { naam, argumenten }),
  log, problems,
};
render();
