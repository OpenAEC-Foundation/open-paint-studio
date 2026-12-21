#!/usr/bin/env node
// Neemt de OpenAEC-stijl over uit OpenAEC-Blueprint (map web/), op één vaste commit
// (issue #12). Pas een kleur of lettertype aan in de Blueprint, niet hier.
//
//   pnpm sync:blueprint     haalt de bestanden op en schrijft src/openaec/ (vraagt `gh auth login`,
//                           de Blueprint is een privé-repo)
//   pnpm check:blueprint    controleert zonder netwerk dat de kopie gelijk is aan blueprint.lock.json
//                           en dat die bij REVISION hoort; draait in de CI
//
// Een nieuwere Blueprint gebruiken: zet REVISION op de nieuwe commit en draai pnpm sync:blueprint.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPOSITORY = 'OpenAEC-Foundation/OpenAEC-Blueprint';
const REVISION = '2eb8a958bbfe864dea81237e8890cf2405620b7d';
const DESTINATION = fileURLToPath(new URL('../src/openaec/', import.meta.url));
const LOCK = join(DESTINATION, 'blueprint.lock.json');

const FONTS = ['Inter-Regular', 'Inter-Medium', 'Inter-SemiBold', 'SpaceGrotesk-Medium', 'SpaceGrotesk-Bold',
  'JetBrainsMono-Regular', 'InterAEC-Regular', 'InterAEC-Medium', 'InterAEC-SemiBold', 'NotoSans-Regular', 'NotoSansSymbols-Regular'];
const SOURCES = [
  ['web/openaec-tokens.css', 'openaec-tokens.css'],
  ['web/openaec-fonts.css', 'openaec-fonts.css'],
  ['web/openaec-components.css', 'openaec-components.css'],
  ['LICENSE', 'LICENSE'],
  ...FONTS.flatMap(font => ['woff2', 'ttf'].map(ext => [`web/fonts/${font}.${ext}`, `fonts/${font}.${ext}`])),
  ...['Inter', 'SpaceGrotesk', 'JetBrainsMono', 'NotoSans', 'NotoSansSymbols'].map(font => [`web/fonts/${font}-OFL.txt`, `fonts/${font}-OFL.txt`]),
];

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

function download(source) {
  const response = JSON.parse(execFileSync(process.env.GH || 'gh',
    ['api', `repos/${REPOSITORY}/contents/${source}?ref=${REVISION}`, '-H', 'Accept: application/vnd.github+json'],
    { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }));
  if (response.encoding !== 'base64') throw new Error(`Blueprint gaf geen inhoud voor ${source}`);
  return Buffer.from(response.content, 'base64');
}

async function listFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = await Promise.all(entries.map(entry => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? listFiles(path) : [path];
  }));
  return files.flat();
}

async function check() {
  const lock = JSON.parse(await readFile(LOCK, 'utf8'));
  const problems = [];
  if (lock.repository !== REPOSITORY || lock.revision !== REVISION) problems.push(`blueprint.lock.json hoort bij ${lock.revision}, het script bij ${REVISION}`);
  const expected = new Map(lock.files.map(file => [file.path, file.sha256]));
  if (lock.files.length !== SOURCES.length || SOURCES.some(([source, path]) => !lock.files.some(file => file.source === source && file.path === path))) {
    problems.push('de bestandenlijst in blueprint.lock.json verschilt van het script');
  }
  for (const [path, hash] of expected) {
    let bytes;
    try { bytes = await readFile(join(DESTINATION, path)); } catch { problems.push(`ontbreekt: ${path}`); continue; }
    if (sha256(bytes) !== hash) problems.push(`gewijzigd: ${path}`);
  }
  for (const file of await listFiles(DESTINATION)) {
    const path = relative(DESTINATION, file).replaceAll('\\', '/');
    if (path !== 'blueprint.lock.json' && !expected.has(path)) problems.push(`onbekend bestand: ${path}`);
  }
  if (problems.length) {
    console.error(`De Blueprint-kopie in src/openaec/ klopt niet:\n- ${problems.join('\n- ')}\nPas de stijl aan in ${REPOSITORY} en draai pnpm sync:blueprint.`);
    process.exit(1);
  }
  console.log(`Blueprint-kopie klopt: ${expected.size} bestanden van ${REPOSITORY}@${REVISION.slice(0, 12)}.`);
}

async function sync() {
  await rm(DESTINATION, { recursive: true, force: true });
  const files = [];
  for (const [source, path] of SOURCES) {
    const bytes = download(source);
    await mkdir(dirname(join(DESTINATION, path)), { recursive: true });
    await writeFile(join(DESTINATION, path), bytes);
    files.push({ source, path, sha256: sha256(bytes) });
  }
  const lock = { repository: REPOSITORY, revision: REVISION, license: 'CC-BY-SA-4.0 (fonts: OFL-1.1)', files };
  await writeFile(LOCK, `${JSON.stringify(lock, null, 2)}\n`);
  console.log(`${files.length} bestanden overgenomen uit ${REPOSITORY}@${REVISION.slice(0, 12)}.`);
}

await (process.argv.includes('--check') ? check() : sync());
