import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

// On Windows, plain `bash` can be WSL; use the bash that ships with Git for Windows instead.
function findBash(): string | undefined {
  if (process.platform !== 'win32') return 'bash';
  const execPath = spawnSync('git', ['--exec-path'], { encoding: 'utf8' }).stdout?.trim();
  const bash = execPath && resolve(execPath, '../../../bin/bash.exe');
  return bash && existsSync(bash) ? bash : undefined;
}
const bash = findBash();
const gpg = bash && spawnSync(bash, ['-c', 'gpg --version'], { encoding: 'utf8' }).status === 0;
const script = join(import.meta.dirname, '..', 'scripts', 'sign-linux.sh').replaceAll('\\', '/');

// A throwaway key shaped like the organisation key: a certify-only primary key and a signing subkey,
// of which only the subkey secret is exported, protected by a passphrase.
const fixture = String.raw`
set -u
work=$(mktemp -d); trap 'GNUPGHOME="$work/keys" gpgconf --kill gpg-agent >/dev/null 2>&1; GNUPGHOME="$work/other" gpgconf --kill gpg-agent >/dev/null 2>&1; GNUPGHOME="$work/check" gpgconf --kill gpg-agent >/dev/null 2>&1; rm -rf "$work"' EXIT
make_key() { # $1 home, prints the armored secret subkey and sets fpr
  mkdir -p "$1"; chmod 700 "$1"
  GNUPGHOME="$1" gpg --batch --quiet --pinentry-mode loopback --passphrase secret --quick-gen-key "Paint test <test@example.invalid>" ed25519 cert never
  fpr=$(GNUPGHOME="$1" gpg --batch --with-colons --list-keys | awk -F: '$1 == "fpr" { print $10; exit }')
  GNUPGHOME="$1" gpg --batch --quiet --pinentry-mode loopback --passphrase secret --quick-add-key "$fpr" ed25519 sign never
}
make_key "$work/keys"; key_fpr=$fpr
key=$(GNUPGHOME="$work/keys" gpg --batch --pinentry-mode loopback --passphrase secret --armor --export-secret-subkeys "$key_fpr")
make_key "$work/other"; other_fpr=$fpr
mkdir "$work/files"; printf 'deb' > "$work/files/app.deb"; printf 'appimage' > "$work/files/app.AppImage"
run() { # $1 case name, rest: command
  name=$1; shift; out=$("$@" 2>&1); echo "CASE $name $?"; printf '%s\n' "$out" | sed "s/^/  $name: /"
}
sign() { OPENAEC_GPG_PRIVATE_KEY="$key" OPENAEC_GPG_FINGERPRINT="$key_fpr" OPENAEC_GPG_PASSPHRASE=secret bash "$SCRIPT" "$@"; }
run signs sign --export-public-key "$work/files/public.asc" "$work/files/app.deb" "$work/files/app.AppImage"
# Check with a fresh keyring that holds only the exported public key, as a user would.
mkdir -p "$work/check"; chmod 700 "$work/check"
GNUPGHOME="$work/check" gpg --batch --quiet --import "$work/files/public.asc" 2>/dev/null
check() { GNUPGHOME="$work/check" gpg --batch --status-fd 1 --verify "$1.asc" "$1" 2>/dev/null | awk '$2 == "VALIDSIG" { print $NF }' | grep -qx "$key_fpr"; }
run verify-deb check "$work/files/app.deb"
run verify-appimage check "$work/files/app.AppImage"
printf 'tampered' > "$work/files/app.deb"
run verify-tampered check "$work/files/app.deb"
rm -f "$work/files/"*.asc; printf 'deb' > "$work/files/app.deb"
run wrong-fingerprint env OPENAEC_GPG_PRIVATE_KEY="$key" OPENAEC_GPG_FINGERPRINT="$other_fpr" OPENAEC_GPG_PASSPHRASE=secret bash "$SCRIPT" "$work/files/app.deb"
run wrong-passphrase env OPENAEC_GPG_PRIVATE_KEY="$key" OPENAEC_GPG_FINGERPRINT="$key_fpr" OPENAEC_GPG_PASSPHRASE=wrong bash "$SCRIPT" "$work/files/app.deb"
run no-key env -u OPENAEC_GPG_PRIVATE_KEY OPENAEC_GPG_FINGERPRINT="$key_fpr" bash "$SCRIPT" "$work/files/app.deb"
run bad-fingerprint env OPENAEC_GPG_PRIVATE_KEY="$key" OPENAEC_GPG_FINGERPRINT=1234 bash "$SCRIPT" "$work/files/app.deb"
run missing-file sign "$work/files/missing.deb"
run no-files sign
echo "ASC-LEFT $(ls "$work/files/"*.asc 2>/dev/null | wc -l)"
`;

test('Linux release files are signed with the organisation OpenPGP key and nothing else', { skip: !gpg && 'needs bash and gpg' }, () => {
  const result = spawnSync(bash!, ['-c', fixture], { encoding: 'utf8', env: { ...process.env, SCRIPT: script }, timeout: 120000 });
  const output = result.stdout + result.stderr;
  const code = (name: string) => Number(output.match(new RegExp(`^CASE ${name} (\\d+)$`, 'm'))?.[1] ?? NaN);
  assert.equal(code('signs'), 0, output);
  assert.match(output, /signs: Signed and verified: app\.deb\.asc/);
  assert.match(output, /signs: Public key: public\.asc/);
  assert.equal(code('verify-deb'), 0, output);
  assert.equal(code('verify-appimage'), 0, output);
  assert.notEqual(code('verify-tampered'), 0, 'a changed file must not verify');
  for (const name of ['wrong-fingerprint', 'wrong-passphrase', 'no-key', 'bad-fingerprint', 'missing-file', 'no-files']) assert.ok(code(name) > 0, `${name} must fail\n${output}`);
  assert.match(output, /wrong-fingerprint: OPENAEC_GPG_PRIVATE_KEY does not hold a secret key for/);
  assert.match(output, /no-key: The organisation signing secret OPENAEC_GPG_PRIVATE_KEY is not available/);
  assert.match(output, /bad-fingerprint: OPENAEC_GPG_FINGERPRINT is not a 40-character key fingerprint/);
  assert.match(output, /wrong-passphrase: .*Bad passphrase/);
  assert.match(output, /missing-file: Not found: .*missing\.deb/);
  assert.match(output, /ASC-LEFT 0$/m, 'a failed run must not leave a signature behind');
});
