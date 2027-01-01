import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const workflows = join(root, '.github', 'workflows');
const release = readFileSync(join(workflows, 'release.yml'), 'utf8');

// The PowerShell function that the release workflow uses to check every Windows signature.
function assertSignatureFunction(): string {
  const lines = release.split(/\r?\n/);
  const start = lines.findIndex((line) => /^\s*function Assert-Signature\b/.test(line));
  assert.ok(start >= 0, 'release.yml has no Assert-Signature function');
  const indent = lines[start].match(/^\s*/)![0];
  const end = lines.findIndex((line, i) => i > start && line === `${indent}}`);
  assert.ok(end > start, 'Assert-Signature has no closing brace');
  return lines.slice(start, end + 1).map((line) => line.slice(indent.length)).join('\n');
}

test('no workflow attaches a Snap to a GitHub release', () => {
  // A Snap on the release would have no .asc and no entry in the signed SHA256SUMS; the Snap Store signs Snaps itself.
  for (const name of readdirSync(workflows).filter((file) => /\.ya?ml$/.test(file))) {
    const text = readFileSync(join(workflows, name), 'utf8');
    for (const line of text.split(/\r?\n/).filter((l) => /gh release upload/.test(l))) {
      assert.doesNotMatch(line, /snap/i, `${name} uploads a Snap to a release: ${line.trim()}`);
    }
    assert.doesNotMatch(text, /\.snap\b.*--clobber|--clobber.*\.snap\b/i, `${name} uploads a Snap to a release`);
  }
});

test('the Windows check requires a timestamp and the expected publisher', () => {
  assert.match(release, /WINDOWS_PUBLISHER: \$\{\{ vars\.WINDOWS_PUBLISHER \|\| 'Impertio Studio B\.V\.' \}\}/);
  const fn = assertSignatureFunction();
  assert.match(fn, /\$sig\.Status -ne 'Valid'/);
  assert.match(fn, /TimeStamperCertificate/);
  assert.match(fn, /-cne \$Publisher/);
  for (const file of ['\\$setup\\.FullName \\$publisher', "'openaec-paint-studio\\.exe' = \\$publisher", "'paint-cli\\.exe' = \\$publisher", "'uninstall\\.exe' = \\$publisher", "'WebView2Loader\\.dll' = 'Microsoft Corporation'"]) {
    assert.match(release, new RegExp(file), `release.yml does not check ${file}`);
  }
});

test('every release checks paint-cli as it is shipped', () => {
  // Windows: installed and run. macOS: merged for both processors (Tauri CLI 2.12 does not), signed with the hardened
  // runtime and allowed to compile JavaScript for V8, and run from the dmg. Linux: run from the .deb and through the AppImage.
  assert.match(release, /\$inspect = & \(Join-Path \$dir 'paint-cli\.exe'\) run --cmd document\.inspect/);
  assert.match(release, /pnpm tauri build "\$\{args\[@\]\}" --no-bundle\r?\n\s*lipo -create -output src-tauri\/target\/universal-apple-darwin\/release\/paint-cli [^\r\n]+\r?\n\s*pnpm tauri bundle "\$\{args\[@\]\}"/);
  for (const check of [/cli="\$app\/Contents\/MacOS\/paint-cli"/, /codesign --verify --strict --verbose=2 "\$cli"/, /flags=\.\*runtime/, /lipo -info "\$cli" \| grep x86_64 \| grep arm64/, /--entitlements - --xml "\$cli" \| grep com\.apple\.security\.cs\.allow-jit/, /"\$cli" run --cmd document\.inspect/, /APPIMAGE_EXTRACT_AND_RUN=1 "\$appimage" --cli run/]) {
    assert.match(release, check);
  }
  const entitlements = readFileSync(join(root, 'src-tauri', 'Entitlements.plist'), 'utf8');
  assert.match(entitlements, /<key>com\.apple\.security\.cs\.allow-jit<\/key>\s*<true\/>/);
  const config = JSON.parse(readFileSync(join(root, 'src-tauri', 'tauri.conf.json'), 'utf8'));
  assert.equal(config.bundle.macOS.entitlements, 'Entitlements.plist');
});

const powershell = process.platform === 'win32' && ['pwsh', 'powershell'].find((exe) => spawnSync(exe, ['-NoProfile', '-Command', 'exit 0']).status === 0);

test('the Windows check accepts a signed, timestamped file and rejects the rest', { skip: !powershell && 'needs Windows PowerShell' }, () => {
  // With SIG_NO_TIMESTAMP set, the signature is reported without its timestamp, as for a file signed without /tr.
  const dropTimestamp = String.raw`if ($env:SIG_NO_TIMESTAMP) {
  function Get-AuthenticodeSignature([string] $LiteralPath) {
    $s = Microsoft.PowerShell.Security\Get-AuthenticodeSignature -LiteralPath $LiteralPath
    [pscustomobject]@{ Status = $s.Status; SignerCertificate = $s.SignerCertificate; TimeStamperCertificate = $null }
  }
}`;
  const script = `$ErrorActionPreference = 'Stop'\n${dropTimestamp}\n${assertSignatureFunction()}\nAssert-Signature $env:SIG_PATH $env:SIG_PUBLISHER`;
  const check = (path: string, publisher: string, noTimestamp = false) => {
    const env = { ...process.env, SIG_PATH: path, SIG_PUBLISHER: publisher, SIG_NO_TIMESTAMP: noTimestamp ? '1' : '' };
    const result = spawnSync(powershell as string, ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', env, timeout: 60000 });
    return { status: result.status, output: result.stdout + result.stderr };
  };
  // The committed WebView2 loader is signed by Microsoft with a timestamp.
  const loader = join(root, 'src-tauri', 'WebView2Loader.dll');
  const signed = check(loader, 'Microsoft Corporation');
  assert.equal(signed.status, 0, signed.output);
  assert.match(signed.output, /WebView2Loader\.dll: Valid, signed by 'Microsoft Corporation'/);
  const otherPublisher = check(loader, 'Impertio Studio B.V.');
  assert.notEqual(otherPublisher.status, 0);
  assert.match(otherPublisher.output, /signed by 'Microsoft Corporation', not by 'Impertio Studio B\.V\.'/);
  // The publisher must match exactly, not just case-insensitively.
  assert.notEqual(check(loader, 'microsoft corporation').status, 0);
  const noTimestamp = check(loader, 'Microsoft Corporation', true);
  assert.notEqual(noTimestamp.status, 0);
  assert.match(noTimestamp.output, /WebView2Loader\.dll has no timestamp/);
  const dir = mkdtempSync(join(tmpdir(), 'paint-authenticode-'));
  try {
    const unsigned = join(dir, 'unsigned.exe');
    writeFileSync(unsigned, readFileSync(loader).subarray(0, 4096));
    const result = check(unsigned, 'Impertio Studio B.V.');
    assert.notEqual(result.status, 0);
    assert.match(result.output, /unsigned\.exe is not signed/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
