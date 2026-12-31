import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

// Guards .github/workflows/verify-release.yml, which checks the published downloads (issue #2).
const workflows = join(import.meta.dirname, '..', '.github', 'workflows');
const read = (name: string) => readFileSync(join(workflows, name), 'utf8').replaceAll('\r\n', '\n');
const workflow = read('verify-release.yml'), lines = workflow.split('\n');
const indentOf = (line: string) => line.match(/^ */)![0].length;

/** The lines below `start` that are indented deeper, without that indent. */
function block(all: string[], start: number): string {
  const indent = indentOf(all[start]);
  let end = start + 1;
  while (end < all.length && (!all[end].trim() || indentOf(all[end]) > indent)) end++;
  const body = all.slice(start + 1, end), strip = Math.min(...body.filter(line => line.trim()).map(indentOf));
  return body.map(line => line.slice(strip)).join('\n').trimEnd();
}
function script(step: string): string {
  const start = lines.findIndex(line => line.trim() === `- name: ${step}`);
  assert.ok(start >= 0, `step "${step}" exists`);
  const run = lines.findIndex((line, i) => i > start && line.trim() === 'run: |');
  assert.ok(run > start && !lines.slice(start + 1, run).some(line => line.trim().startsWith('- ')), `step "${step}" has a script`);
  return block(lines, run);
}
function assertSignature(text: string): string {
  const all = text.split('\n'), start = all.findIndex(line => /^\s*function Assert-Signature\b/.test(line));
  assert.ok(start >= 0, 'Assert-Signature found');
  return block(all, start);
}

test('the check runs on publication and by hand, and can only read', () => {
  assert.match(workflow, /^on:\n  release:\n    types: \[published\]\n  workflow_dispatch:\n    inputs:\n      tag:/m);
  assert.match(workflow, /^permissions:\n  contents: read\n(?! )/m);
  assert.equal(workflow.match(/^ *permissions:/gm)!.length, 1, 'no job widens the permissions');
  assert.doesNotMatch(workflow, /: write\b|secrets\.|gh release (upload|create|edit|delete)/);
});

test('only the steps that call gh get the token', () => {
  // The Windows job runs the downloaded installer, which must not inherit it.
  assert.doesNotMatch(workflow.slice(0, workflow.indexOf('\njobs:')), /github\.token/);
  const steps = workflow.split(/^      - (?=name: )/m).slice(1);
  assert.equal(steps.length, 7);
  for (const step of steps) assert.equal(/GH_TOKEN: \$\{\{ github\.token \}\}/.test(step), /\bgh release /.test(step), step.split('\n')[0]);
  assert.equal(workflow.match(/github\.token/g)!.length, 4);
});

test('no expression is pasted into a script, and the tag must look like a release tag', () => {
  // ${{ }} inside run: is replaced before the shell reads it, so a crafted tag would run as code.
  lines.forEach((line, i) => {
    if (/^\s*(- )?run: \|$/.test(line)) assert.doesNotMatch(block(lines, i), /\$\{\{/, `script at line ${i + 1}`);
    else if (/^\s*(- )?run: /.test(line)) assert.doesNotMatch(line, /\$\{\{/, `line ${i + 1}`);
  });
  const find = script('Find the release');
  assert.match(workflow, /REQUESTED_TAG: \$\{\{ github\.event\.release\.tag_name \|\| inputs\.tag \}\}/);
  const pattern = find.match(/\[\[ "\$tag" =~ (\S+) \]\]/)?.[1];
  assert.ok(pattern, 'the tag is checked');
  assert.ok(find.indexOf(pattern) < find.indexOf('GITHUB_OUTPUT'), 'checked before other jobs get it');
  for (const tag of ['v2026.53.0', 'v2026.5.12']) assert.match(tag, new RegExp(pattern));
  for (const tag of ['', 'main', 'v2026.53.0;id', '$(id)', '--help', 'v2026.53.0 x']) assert.doesNotMatch(tag, new RegExp(pattern));
});

test('Windows: the download and the installed files need our publisher and a timestamp', () => {
  const check = script('Check the Windows signatures');
  assert.equal(assertSignature(check), assertSignature(read('release.yml')), 'Assert-Signature is the same as in release.yml');
  const publisher = /WINDOWS_PUBLISHER: \$\{\{ vars\.WINDOWS_PUBLISHER \|\| '[^']+' \}\}/;
  assert.equal(workflow.match(publisher)?.[0], read('release.yml').match(publisher)?.[0]);
  for (const part of ['Test-File $setup[0].FullName $publisher', "-ArgumentList '/S'", "'openaec-paint-studio.exe') $publisher", "'uninstall.exe') $publisher", "'WebView2Loader.dll') 'Microsoft Corporation'"]) assert.ok(check.includes(part), part);
  assert.ok(check.indexOf("throw 'The installer is not signed as expected'") < check.indexOf('Start-Process'), 'an installer that fails its check is not run');
});

test('macOS: signature, Gatekeeper and the stapled ticket of the app in the disk image', () => {
  const check = script('Check the macOS signature and notarization');
  for (const part of ['hdiutil attach', 'codesign --verify --deep --strict', 'spctl --assess --type execute', 'source=Notarized Developer ID', 'xcrun stapler validate "$app"', 'exit "$failed"']) assert.ok(check.includes(part), part);
});

// On Windows, plain `bash` can be WSL; use the bash that ships with Git for Windows instead.
function findBash(): string | undefined {
  if (process.platform !== 'win32') return 'bash';
  const execPath = spawnSync('git', ['--exec-path'], { encoding: 'utf8' }).stdout?.trim();
  const bash = execPath && resolve(execPath, '../../../bin/bash.exe');
  return bash && existsSync(bash) ? bash : undefined;
}
const bash = findBash();
const gpg = bash && spawnSync(bash, ['-c', 'gpg --version'], { encoding: 'utf8' }).status === 0;
const powershell = ['pwsh', 'powershell'].find(exe => spawnSync(exe, ['-NoProfile', '-Command', 'exit 0']).status === 0);

test('the Windows script parses without errors', { skip: !powershell && 'needs PowerShell' }, () => {
  const parse = '$errors = $null; [void][System.Management.Automation.Language.Parser]::ParseInput($env:CHECK, [ref]$null, [ref]$errors); $errors | ForEach-Object { "line $($_.Extent.StartLineNumber): $($_.Message)" }; "errors: $($errors.Count)"';
  const count = (text: string) => spawnSync(powershell!, ['-NoProfile', '-NonInteractive', '-Command', parse], { encoding: 'utf8', env: { ...process.env, CHECK: text }, timeout: 60000 }).stdout.trim();
  const check = script('Check the Windows signatures');
  assert.equal(count(check), 'errors: 0');
  assert.doesNotMatch(count(`${check}\nif (`), /errors: 0$/, 'a broken script is noticed');
});

test('the macOS and Linux scripts parse without errors', { skip: !bash && 'needs bash' }, () => {
  for (const step of ['Find the release', 'Check the OpenPGP signatures and checksums', 'Check the macOS signature and notarization']) {
    const result = spawnSync(bash!, ['-n'], { encoding: 'utf8', input: script(step), timeout: 60000 });
    assert.equal(result.status, 0, `${step}: ${result.stderr}`);
  }
});

// A release with throwaway keys, checked by the workflow's own script: once intact and then with one thing wrong each time.
const fixture = String.raw`
set -eu
work=$(mktemp -d); trap 'for k in ours other; do GNUPGHOME="$work/$k" gpgconf --kill all >/dev/null 2>&1 || true; done; rm -rf "$work"' EXIT
make_key() { mkdir "$work/$1"; chmod 700 "$work/$1"; GNUPGHOME="$work/$1" gpg --batch --quiet --passphrase '' --quick-gen-key "$1 <$1@example.invalid>" ed25519 cert,sign never 2>/dev/null; }
make_key ours; make_key other
RELEASE_KEY_FINGERPRINT=$(GNUPGHOME="$work/ours" gpg --batch --with-colons --list-keys 2>/dev/null | awk -F: '$1 == "fpr" { print $10; exit }')
export RELEASE_KEY_FINGERPRINT GITHUB_STEP_SUMMARY="$work/summary"
sign() { GNUPGHOME="$work/$1" gpg --batch --yes --quiet --armor --detach-sign --output "$2.asc" "$2"; }
sums() { sha256sum *.deb *.AppImage *.exe *.dmg > SHA256SUMS; sign ours SHA256SUMS; }
release() {
  rm -rf "$work/run"; mkdir -p "$work/run/release"; cd "$work/run/release"
  for name in P_1_amd64.deb P_1_amd64.AppImage P_1_x64-setup.exe P_1_universal.dmg; do echo "$name" > "$name"; done
  sums; sign ours P_1_amd64.deb; sign ours P_1_amd64.AppImage
  GNUPGHOME="$work/ours" gpg --batch --armor --export > OpenAEC-release-key.asc
}
run() { : > "$work/summary"; code=0; (cd "$work/run" && bash --noprofile --norc -eo pipefail -c "$CHECK") > "$work/log" 2>&1 || code=$?; echo "CASE $1 $code"; sed "s/^/$1> /" "$work/summary"; sed "s/^/$1: /" "$work/log"; }
release; run intact
release; echo changed > P_1_amd64.deb; run changed-deb
release; echo changed > P_1_x64-setup.exe; run changed-installer
release; echo changed > P_1_universal.dmg; sha256sum *.deb *.AppImage *.exe *.dmg > SHA256SUMS; run changed-sums
release; rm P_1_amd64.AppImage.asc; run no-signature
release; sign other P_1_amd64.deb; GNUPGHOME="$work/other" gpg --batch --armor --export >> OpenAEC-release-key.asc; run other-key
release; rm P_1_universal.dmg; sha256sum *.deb *.AppImage *.exe > SHA256SUMS; sign ours SHA256SUMS; run no-dmg
release; sha256sum *.deb *.AppImage *.exe > SHA256SUMS; sign ours SHA256SUMS; run unlisted-dmg
release; rm OpenAEC-release-key.asc; run no-key
`;

test('Linux: signatures by the pinned key and checksums, on an intact release and on broken ones', { skip: !gpg && 'needs bash and gpg' }, () => {
  assert.match(workflow, /RELEASE_KEY_FINGERPRINT: 13F6D414ADEE4ED4CD09AC60601D86C93C504D29\n/);
  const check = script('Check the OpenPGP signatures and checksums');
  const result = spawnSync(bash!, ['-c', fixture], { encoding: 'utf8', env: { ...process.env, CHECK: check }, timeout: 120000 });
  const output = result.stdout + result.stderr;
  const code = (name: string) => Number(output.match(new RegExp(`^CASE ${name} (\\d+)$`, 'm'))?.[1] ?? NaN);
  const failures = (name: string) => [...output.matchAll(new RegExp(`^${name}> \\| (.*) \\| \\*\\*FAILED\\*\\* \\|$`, 'gm'))].map(match => match[1]);
  const deb = '`P_1_amd64.deb` is signed', appImage = '`P_1_amd64.AppImage` is signed', sums = '`SHA256SUMS` is signed', match = 'All files match `SHA256SUMS`', each = 'One installer per platform, all listed in `SHA256SUMS`';
  assert.equal(code('intact'), 0, output);
  assert.equal(output.match(/^intact> \| .* \| OK \|$/gm)?.length, 6, output);
  const broken: [string, string[]][] = [
    ['changed-deb', [match, deb]], ['changed-installer', [match]], ['changed-sums', [sums]], ['no-signature', [appImage]], ['other-key', [deb]],
    ['no-dmg', [each]], ['unlisted-dmg', [each]], ['no-key', ['The release key is the pinned key', sums, deb, appImage]],
  ];
  for (const [name, expected] of broken) {
    assert.equal(code(name), 1, `${name} must fail\n${output}`);
    assert.deepEqual(failures(name).sort(), [...expected].sort(), `${name}\n${output}`);
  }
});
