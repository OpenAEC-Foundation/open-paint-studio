# Approved application logos

The PNG masters are the approved Snap Store logos. `icons.json` records their source URLs, SHA-256 checksums and all generated application assets, each with its own SHA-256 (of `app-icon.svg` with LF line endings) and, for PNG files, its size. Transparency and the approved artwork are preserved.

Two scripts make the icons. Both check the master's SHA-256 first and record the SHA-256 of what they make in `icons.json`:

```sh
python3 scripts/generate-approved-icons.py   # desktop icons and app-icon.svg; needs Python 3.10+ and Pillow
node scripts/generate-web-icons.mjs          # web icons; needs only pnpm install
```

The web icons are the outputs in `icons.json` with a `generator`. Another version of Pillow or `@napi-rs/canvas` can compress a PNG differently, so look at the result before you commit new checksums.

The approved source is 512×512 px and no larger original exists. The 1024 px entry in `src-tauri/icons/icon.icns` (macOS, 512×512@2x) is therefore scaled up from 512 px and no sharper than the source. If the owner supplies a larger original, replace the master and regenerate.

Where the app icon is used:

- desktop installers, launcher and taskbar: the files under `src-tauri/icons/` (named in `src-tauri/tauri.conf.json` under `bundle.icon`);
- inside the app: `public/app-icon.svg`, in the title bar and in the header of the File menu;
- in the browser: `public/app-icon.svg` as favicon, `public/icon-192.png` and `public/icon-512.png` (the approved file itself) through `public/manifest.webmanifest`, and `public/apple-touch-icon.png`. iOS shows transparent pixels as black, so that one has the logo's own edge colour (`#2A2931`) behind the rounded corners. There is no service worker.

The OpenAEC Foundation symbol (`public/brand/`) is corporate branding and only appears in the inspector footer ("Own your tools · OpenAEC Foundation").

`tests/branding.test.ts` checks the master's SHA-256, that every icon in `icons.json` exists with its recorded SHA-256 and size, that the PNG icons still look like the master, that the web manifest and `index.html` only name existing files, that `bundle.icon` only names existing files, and that the title bar and File menu use the app icon. `tests/ui/editor.spec.ts` checks the File menu icon in every theme.

Do not redraw these logos or replace them with the foundation symbol. Historical screenshots and unrelated third-party branding are not application icon sources.
