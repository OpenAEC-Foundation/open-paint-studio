# Approved application logos

The PNG masters are the approved Snap Store logos. `icons.json` records their source URLs, SHA-256 checksums and all generated application assets. Transparency and the approved artwork are preserved.

Regenerate with Python 3 and Pillow installed:

```sh
python3 scripts/generate-approved-icons.py
```

Where the app icon is used:

- desktop installers, launcher and taskbar: the files under `src-tauri/icons/` (named in `src-tauri/tauri.conf.json` under `bundle.icon`);
- inside the app: `public/app-icon.svg`, in the title bar and in the header of the File menu.

The OpenAEC Foundation symbol (`public/brand/`) is corporate branding and only appears in the inspector footer ("Own your tools · OpenAEC Foundation").

`tests/branding.test.ts` checks the master's SHA-256, that every icon in `icons.json` exists with its recorded size, that `bundle.icon` only names existing files, and that the title bar and File menu use the app icon. `tests/ui/editor.spec.ts` checks the File menu icon in every theme.

Do not redraw these logos or replace them with the foundation symbol. Historical screenshots and unrelated third-party branding are not application icon sources.
