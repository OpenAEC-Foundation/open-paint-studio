#!/usr/bin/env bash
# Signs release files with the OpenAEC Foundation OpenPGP release key: FILE.asc next to each FILE.
# Usage: scripts/sign-linux.sh [--export-public-key PATH] FILE...
# Needs OPENAEC_GPG_PRIVATE_KEY (armored secret key), OPENAEC_GPG_FINGERPRINT (primary key, 40 hex characters)
# and OPENAEC_GPG_PASSPHRASE when the key has one. Every signature is verified before the script ends.
set -euo pipefail

public_key=''
if [ "${1:-}" = '--export-public-key' ]; then public_key="${2:?--export-public-key needs a path}"; shift 2; fi
test $# -gt 0 || { echo 'Usage: scripts/sign-linux.sh [--export-public-key PATH] FILE...' >&2; exit 2; }
for name in OPENAEC_GPG_PRIVATE_KEY OPENAEC_GPG_FINGERPRINT; do
  test -n "${!name:-}" || { echo "The organisation signing secret $name is not available to this repository" >&2; exit 1; }
done
fingerprint=$(printf '%s' "$OPENAEC_GPG_FINGERPRINT" | tr -d '[:space:]' | tr '[:lower:]' '[:upper:]')
[[ "$fingerprint" =~ ^[A-F0-9]{40}$ ]] || { echo 'OPENAEC_GPG_FINGERPRINT is not a 40-character key fingerprint' >&2; exit 1; }
for file in "$@"; do test -f "$file" || { echo "Not found: $file" >&2; exit 1; }; done

GNUPGHOME=$(mktemp -d)
export GNUPGHOME
chmod 700 "$GNUPGHOME"
trap 'gpgconf --kill gpg-agent >/dev/null 2>&1 || true; rm -rf "$GNUPGHOME"' EXIT
printf '%s\n' "$OPENAEC_GPG_PRIVATE_KEY" | gpg --batch --quiet --import
# A swapped or wrong secret must not sign a release: the imported key has to be the published one.
gpg --batch --with-colons --list-secret-keys "$fingerprint" 2>/dev/null | awk -F: '$1 == "fpr" { print $10; exit }' | grep -qx "$fingerprint" \
  || { echo "OPENAEC_GPG_PRIVATE_KEY does not hold a secret key for $fingerprint" >&2; exit 1; }

for file in "$@"; do
  printf '%s' "${OPENAEC_GPG_PASSPHRASE:-}" | gpg --batch --yes --quiet --pinentry-mode loopback --passphrase-fd 0 \
    --local-user "$fingerprint" --armor --detach-sign --output "$file.asc" "$file"
  # VALIDSIG ends with the primary key fingerprint, also when a subkey made the signature.
  gpg --batch --status-fd 1 --verify "$file.asc" "$file" 2>/dev/null | awk '$2 == "VALIDSIG" { print $NF }' | grep -qx "$fingerprint" \
    || { echo "The signature of $file does not verify against $fingerprint" >&2; exit 1; }
  echo "Signed and verified: $(basename "$file").asc ($fingerprint)"
done
if [ -n "$public_key" ]; then gpg --batch --armor --export "$fingerprint" > "$public_key"; echo "Public key: $(basename "$public_key")"; fi
