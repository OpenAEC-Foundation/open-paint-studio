# Builds and signing

## Local build

`pnpm build` checks TypeScript, builds the frontend and emits the standalone service JavaScript. `pnpm tauri build --bundles deb,appimage` produces Linux installers. Windows NSIS and macOS DMG builds run on their respective platforms using `.github/workflows/build.yml`.

CI runs tests before the native build matrix on every push to `main` and on pull requests. It uploads artifacts to the workflow run; it does not publish a release.

## Releases

Versions follow `YYYY.WW.N`: the ISO year and week of the release, then a patch counter that starts at 0 each week. Week numbers have no leading zero (`2026.5.0`), because Cargo rejects them. The Git tag is the version with a `v` prefix, for example `v2026.43.2`.

1. Set the version in `package.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock` and `shared/version.ts`.
2. Commit, then push the tag: `git tag v2026.43.2 && git push origin v2026.43.2`.
3. `.github/workflows/release.yml` checks that the tag matches every version file, runs the tests and creates the draft release **OpenAEC Paint Studio v2026.43.2**. It uploads the Windows NSIS installer (current user), the universal macOS DMG, the Linux DEB and AppImage with their OpenPGP signatures (`.asc`), `SHA256SUMS` with `SHA256SUMS.asc`, and the public release key `OpenAEC-release-key.asc`.
4. Write the release notes in the draft and publish it. The release stays a draft until someone publishes it.
5. Publishing starts `.github/workflows/verify-release.yml`, which checks the published downloads (see [Checking the published downloads](#checking-the-published-downloads)). Record the run in the release issue.

To build a tag again, for example after a failed job, run **Release** by hand with that tag: `gh workflow run release.yml -f tag=v2026.43.2`. It reuses the draft and replaces its assets, so the tag never moves.

The Windows installer embeds the WebView2 bootstrapper and installs the runtime silently when it is missing. `src-tauri/WebView2Loader.dll` is committed and installed next to the executable through `src-tauri/tauri.windows.conf.json`.

The tags `v0.1.0`, `2026.43` and `2026.43.1` predate this scheme.

## Detached release signing

Release authenticity uses Ed25519 signatures over a manifest containing filename, size and SHA-256. The private key is kept outside the repository.

Generate your release key once:

```sh
mkdir -p ~/.config/openaec-paint-studio
chmod 700 ~/.config/openaec-paint-studio
openssl genpkey -algorithm ED25519 -out ~/.config/openaec-paint-studio/release-private.pem
chmod 600 ~/.config/openaec-paint-studio/release-private.pem
openssl pkey -in ~/.config/openaec-paint-studio/release-private.pem -pubout -out release-public.pem
```

Do not replace an existing release key. Back up the private key securely. To sign and verify:

```sh
PAINT_SIGNING_KEY_FILE=~/.config/openaec-paint-studio/release-private.pem pnpm sign path/to/app.deb
pnpm verify path/to/app.deb release-public.pem
```

Distribute the artifact and its `.manifest.json`, `.sig` and `.pub.pem` files. Verification requires an independently trusted public key; downloading a public key from the same untrusted source as the binary does not establish publisher identity. This is artifact signing, not a trusted OS publisher certificate or Tauri automatic updater signature.

CI: add the PEM private key as `PAINT_RELEASE_SIGNING_KEY`, then run **Build and verify → sign=true**. Missing key material fails that signing step instead of producing a purportedly signed release. The release workflow signs the installers whenever this secret exists and uploads them without detached signatures when it does not. No private key is stored in CI artifacts.

## Native code signing

Releases are always signed with the OpenAEC Foundation organisation secrets; the release workflow stops when one of them is not available to this repository.

- Windows: Azure Artifact Signing with `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`, `AZURE_ENDPOINT`, `AZURE_TRUSTED_SIGNING_ACCOUNT_NAME` and `AZURE_CERTIFICATE_PROFILE_NAME`. The workflow downloads signtool and the signing dlib as pinned, hash-checked NuGet packages; Tauri signs the app, `uninstall.exe` and the installer. A silent test installation checks every signature, including the bundled `WebView2Loader.dll`. Each signature must be `Valid` and carry a timestamp: Artifact Signing certificates last only a few days, so without a timestamp a signature stops being valid shortly after the release. The installer, the app and `uninstall.exe` must be signed by the expected publisher, the common name of the signing certificate; `WINDOWS_PUBLISHER` is the repository variable for it and defaults to `Impertio Studio B.V.`, the publisher of the current certificate. Change the variable under **Settings → Secrets and variables → Actions → Variables** when the certificate changes. `WebView2Loader.dll` must be signed by `Microsoft Corporation`. The log shows the signer and the timestamp authority of every file. `tests/release-workflow.test.ts` runs this check against signed and unsigned files on Windows.
- macOS: the Developer ID certificate in `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD` and `APPLE_SIGNING_IDENTITY`; notarization with the App Store Connect API key in `APPLE_API_KEY`, `APPLE_API_KEY_CONTENT`, `APPLE_API_ISSUER` and `APPLE_TEAM_ID`. The workflow checks the signature, Gatekeeper and the stapled ticket of the app in the DMG.
- Linux: the OpenAEC Foundation OpenPGP release key in `OPENAEC_GPG_PRIVATE_KEY` (the signing subkey) and `OPENAEC_GPG_PASSPHRASE`, with its fingerprint in the organisation variable `OPENAEC_GPG_FINGERPRINT`. `scripts/sign-linux.sh` writes a detached, armored signature next to the DEB, the AppImage and `SHA256SUMS`, refuses a key whose fingerprint differs and verifies every signature. These are detached signatures, not signatures embedded in the DEB, and Snap Store assertions are separate. `tests/linux-signing.test.ts` runs the script with a throwaway key on every test run.

Verify a Linux download against the published fingerprint `13F6D414ADEE4ED4CD09AC60601D86C93C504D29`, which is also recorded in issue #2:

```sh
gpg --import OpenAEC-release-key.asc
gpg --fingerprint 13F6D414ADEE4ED4CD09AC60601D86C93C504D29
gpg --verify OpenAEC-Paint-Studio_<version>_amd64.deb.asc OpenAEC-Paint-Studio_<version>_amd64.deb
gpg --verify SHA256SUMS.asc SHA256SUMS && sha256sum --check --ignore-missing SHA256SUMS
```

### Checking the published downloads

`release.yml` checks its own build output before the upload. `.github/workflows/verify-release.yml` downloads the files from the published release, as a user would, and checks those. It starts when a release is published, but only if the release's tag contains this workflow file; check older releases by hand. To run it by hand, for the latest release or for a given tag:

```sh
gh workflow run verify-release.yml
gh workflow run verify-release.yml -f tag=v2026.53.0
```

- Windows: the installer, and after a silent installation the app, `uninstall.exe` and `WebView2Loader.dll`, with the same rules as in the release workflow (valid, timestamp, publisher `WINDOWS_PUBLISHER`). An installer that fails its own check is not run.
- macOS: the app in the DMG with `codesign --verify --deep --strict`, Gatekeeper (`spctl` must name a notarized Developer ID) and `stapler validate`.
- Linux: `SHA256SUMS.asc`, `.deb.asc` and `.AppImage.asc` against the fingerprint above, which is fixed in the workflow because the public key comes from the same release. All four installers must be in `SHA256SUMS` and match it.

The summary page of the run shows one table per platform. The workflow has read-only access and uses no signing secrets. It fails on releases from before v2026.52.0, which have no signed `SHA256SUMS`. `tests/verify-release-workflow.test.ts` guards it and runs the Linux check on a release made with throwaway keys. Change the fingerprint there and here when the organisation replaces the release key.

### Snap

The Snap is published only through the Snap Store, which signs every Snap it distributes; check it with `snap info open-paint-studio` or install it with `snap install open-paint-studio`. `.github/workflows/snap-stable-sync.yml` packages the published DEB of the latest release and publishes it to the stable channel; `.github/workflows/snap-logo-release.yml` builds the Snap of a given release as a workflow artifact and uploads it to the Store when credentials are configured. Neither attaches the Snap to the GitHub release: there it would have no `.asc` and no entry in the signed `SHA256SUMS`. `tests/release-workflow.test.ts` fails when a workflow uploads a Snap to a release. Release v2026.45.1 still has an unsigned `open-paint-studio_2026.45.1_amd64.snap` from before this rule; link to the Snap Store page (https://snapcraft.io/open-paint-studio) instead of that file.

Organisation secrets are shared with selected repositories. An organisation admin adds this repository to each secret under **Organisation settings → Secrets and variables → Actions**.

The build workflow supports these optional existing credentials:

- Windows: `WINDOWS_CERTIFICATE` (base64 PFX), `WINDOWS_CERTIFICATE_PASSWORD`. Imports into the temporary runner certificate store and supplies the resulting thumbprint to Tauri's Authenticode signing configuration, using SHA-256 and a timestamp service.
- macOS: `APPLE_CERTIFICATE` (base64 P12), `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`; notarization additionally requires `APPLE_ID`, `APPLE_PASSWORD` (app-specific password), `APPLE_TEAM_ID`.
- Without these credentials, Windows builds are unsigned and macOS builds use ad-hoc signing. Detached Ed25519 signatures do not remove SmartScreen/Gatekeeper warnings. No automatic updater is advertised or configured.

Platform setup: [Tauri Windows signing](https://v2.tauri.app/distribute/sign/windows/), [macOS signing](https://v2.tauri.app/distribute/sign/macos/), [GitHub builds](https://v2.tauri.app/distribute/pipelines/github/).
