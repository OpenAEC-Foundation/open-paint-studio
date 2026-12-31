# OpenAEC Paint Studio

A small image editor inspired by MS Paint, using the OpenAEC application style. Runs as a browser app or a Tauri 2 desktop application.

[Download installers](https://github.com/OpenAEC-Foundation/open-paint-studio/releases/latest) · [Watch the demo preview (MP4, 55 seconds)](docs/demo/OpenAEC-Paint-Studio-2026.43.1-demo-preview.mp4)

## Screenshots

The editor with an example floor plan, drawing tools, colors and image commands in the Home ribbon.

![OpenAEC Paint Studio editor with an annotated floor plan](docs/screenshots/paint-studio-overview.png)

Inline text editing while retaining editable vector objects.

![Inline text editor with font and size controls](docs/screenshots/paint-studio-text-editing.png)

The Forge dark theme with all objects selected using Ctrl+A.

![Forge dark theme with the whole document selected](docs/screenshots/paint-studio-dark-theme.png)

## Editor

- Smooth brush strokes, eraser, flood fill, eyedropper, lines, rectangles, ellipses and inline text editing.
- Brush size, opacity, filled/outlined shapes and a color palette.
- Crop, resize, rotate left/right and flip horizontally/vertically. The Home ribbon brings drawing tools, text/object properties, image operations, view controls and canvas settings together. Focus mode enlarges the drawing workspace.
- Optional **Keep vector objects**: select, move, resize and restyle drawn shapes/text. Geometry transforms preserve these objects. Export editable SVG.
- Brightness, contrast, saturation, grayscale, invert and sepia. Shapes and text stay editable.
- Open PNG, JPEG, WebP, GIF, BMP, TIFF, HEIC/HEIF, AVIF, PSD, SVG, ICO, TGA, JPEG 2000, JPEG XL and supported camera RAW variants, plus IFCX/IFCXB drawings.
- Native browser decoders handle common images; a bundled ImageMagick WebAssembly worker handles additional formats locally. See [format support and limits](docs/IMAGE-FORMATS.md).
- Export PNG, JPEG, WebP or SVG; save the editable drawing with its image in IFCX or IFCXB.
- Save in an IFCX file of other software or a colleague: what they put in it stays, also when they save while you draw ([docs/IFCX.md](docs/IFCX.md)).
- Several drawings in one window, each in its own tab with its own undo steps, file and draft. New and Open use a new tab; closing one asks first when it has changes that are not in a file.
- Undo/redo (40 recent document states), Ctrl+wheel zoom, middle-button drag to pan, pixel grid and local draft recovery using IndexedDB.
- Ctrl+A selects all objects together for moving, resizing or deleting; text fields retain normal text selection.
- The house style of your company in the desktop app, shared with the other OpenAEC tools: from a folder with a `brand.yaml`, or from a SuperCloud environment with an OpenAEC account. Its colors join the palette, and its logo goes in the drawing as an object or as a watermark. In the Snap, signing in first needs `sudo snap connect open-paint-studio:password-manager-service`; without it, use the folder.
- Dutch and English; the OpenAEC-Blueprint themes light, dark, Blueprint, high contrast dark and high contrast light. Fonts are bundled for offline use.

## Run

Use Node.js 22+ and pnpm 11.25.0. The desktop app additionally needs Rust stable and the [Tauri platform prerequisites](https://v2.tauri.app/start/prerequisites/).

```sh
pnpm install --frozen-lockfile
pnpm dev                 # http://127.0.0.1:3020
pnpm tauri dev           # native desktop window
pnpm build               # dist/ + dist-services/
pnpm test                # renderer, formats, vectors, API service and signing tests
pnpm exec playwright install chromium
pnpm test:ui             # browser integration tests
pnpm tauri build --bundles deb,appimage  # Linux
```

Other native targets: `--bundles nsis` on Windows, `--bundles app,dmg` on macOS. Installers are written to `src-tauri/target/release/bundle/`, with `paint-cli` next to the app.

## Command line, AI assistants and API

The desktop app comes with `paint-cli`: everything a person can do in Paint, with the same commands, from the command line, as an MCP server for an AI assistant, and as an HTTP API for programs on this computer. It runs without Node.

```sh
paint-cli connect                          # an AI assistant that runs this connects itself to Paint
paint-cli commands --search rotate         # find a command and its parameters
paint-cli send canvas.background '{"color": "#fef3c7"}'   # in the drawing that is open in the app
paint-cli run --in plan.ifcx --cmd 'image.rotate={"direction": "right"}' --out turned.ifcx
paint-cli serve                            # HTTP on 127.0.0.1 with a key
```

An assistant works in the open app like a person at the ribbon: each change is one step that Ctrl+Z takes back, the app waits while you are drawing, and refuses while it asks you something. When Paint is closed, Paint starts (the default), its commands go on without a window, or the assistant is told, as you choose.

The app listens for `paint-cli` on `127.0.0.1` only, with a new token at every start in a file that only your user account can read. **By default assistants may use Paint, and open and save files in your Documents folder.** Change that, or switch it off, under **AI → Connect to AI** in the status bar. See [paint-cli](docs/CLI.md), [privacy](PRIVACY.md) and [builds and signing](docs/RELEASING.md).

## API service

The same image tools also run as a service for apps, scripts and AI agents of a SuperCloud environment: REST and MCP over HTTP with a key, in a container image per release (`ghcr.io/openaec-foundation/open-paint-studio-api`). The service only returns a result; it stores nothing. See [cloud API](docs/cloud-api.md).

## SuperCloud workplace

`pnpm build:platform` builds `dist-platform/`: the same editor as a tool for the workplace of the OpenAEC SuperCloud. It opens and saves files in Docs. Ctrl+S saves a new version in the image's own format, and Ctrl+Shift+S saves as another format or as an `.ifcx` project. The SuperCloud assistant can read and edit the image (only in the SuperCloud web workplace; the desktop app only connects to the SuperCloud to fetch a house style). `pnpm test:werkplek` tests the bundle in a fake workplace with the host's sandbox and CSP. See [SuperCloud](docs/SUPERCLOUD.md).

## OpenAEC Linux and managed mode

The AppImage also runs in OpenAEC Linux, the Linux environment that the OpenAEC SuperCloud streams to the browser, and in any other container: extracted (`--appimage-extract`, then `squashfs-root/AppRun [file]`), without FUSE, a graphics card, an X server, a system tray, notifications or a keyring, under a small Wayland compositor. `scripts/check-appimage.sh` starts it that way for every build and before a release, with a screenshot, and measures the memory at rest for the release notes.

| Variable | What it does |
| --- | --- |
| `OPENAEC_BEHEERD=1` | Managed mode: whoever manages the environment decides the version. No update check, update message or download. Paint has no updater yet; one that comes has to ask `updates_allowed()` in `src-tauri/src/environment.rs` first. |
| `OPENAEC_MAP` | An existing folder, for example `/openaec`. The dialogs to open and save start there; a drawing that has a file keeps the folder of that file. |

On Linux, `SIGTERM` (logging out, `docker stop`) gives Paint at most 5 seconds to write the drafts of the open drawings; then it stops, with exit code 0. The next start brings them back when it has the same home folder. Send the signal to Paint itself, not to the WebKit processes it started. Without a graphics card (no `/dev/dri/renderD*`) the AppImage sets `WEBKIT_DISABLE_DMABUF_RENDERER`, `WEBKIT_DISABLE_COMPOSITING_MODE` and `LIBGL_ALWAYS_SOFTWARE`, unless they are set already.

Network: Paint makes no connection until you sign in with your OpenAEC account, in managed mode or not, and sends no telemetry. When you are signed in, in Paint or in another OpenAEC tool on that computer, opening the house style window contacts the OpenAEC cloud and your environment. Only a click on the OpenAEC-Blueprint link in Settings opens a website. The link for AI assistants ([Command line, AI assistants and API](#command-line-ai-assistants-and-api)) listens on `127.0.0.1` inside the container only, so nothing outside it can reach Paint. An MCP server for the SuperCloud, with a port and a key from `OPENAEC_MCP_POORT` and `OPENAEC_MCP_GEHEIM`, is not there yet: the shared OpenAEC code first has to be able to listen on the internal network of the environment ([OpenAEC-Blueprint#61](https://github.com/OpenAEC-Foundation/OpenAEC-Blueprint/issues/61)).

## Privacy

The desktop app never sends your drawings: no telemetry, no update check, and no account needed. Its only network connections, described in [PRIVACY.md](PRIVACY.md):

| When | Where to |
| --- | --- |
| Installing on Windows without WebView2 | Microsoft |
| You click the link in Settings | `github.com` |
| You sign in or out with an OpenAEC account in the House style window | `cloud.open-aec.eu`, signing in through your own browser |
| You are signed in and open that window or fetch the house style | your own SuperCloud environment |

The SuperCloud section of [PRIVACY.md](PRIVACY.md) concerns the separate web build for the SuperCloud workplace.

## Style provenance

Colours, themes and fonts come from [OpenAEC-Foundation/OpenAEC-Blueprint](https://github.com/OpenAEC-Foundation/OpenAEC-Blueprint) (`web/`). The files are copied unchanged into `src/openaec/` at one fixed Blueprint commit, recorded in `src/openaec/blueprint.lock.json`. Do not edit them here: change the style in the Blueprint, set the new commit in `scripts/sync-blueprint.mjs` and run `pnpm sync:blueprint` (needs `gh auth login`, the Blueprint is private). CI runs `pnpm check:blueprint`, which fails if the copy differs from the lock file.

The ribbon components and OpenAEC logo were adapted from the archived [OpenAEC-style-book](https://github.com/OpenAEC-Foundation/OpenAEC-style-book), revision `dfdcd415b26604081b1699560621d3e9ae7ea6bf`; the Paint shell follows its desktop workspace structure. No BIM/reporting modules from the template are included.

OpenAEC brand assets and template-derived components remain **CC BY-SA 4.0**. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). New editor and service code is MIT licensed.

### Linux user installation

Build a DEB with `pnpm tauri build --bundles deb`, then run `node scripts/install-linux.mjs "path/to/OpenAEC Paint Studio_2026.43.0_amd64.deb"`. The installer checks system libraries, installs under `~/.local/share/openaec-paint-studio`, creates a launcher and menu entry, and associates supported image types; IFCX/IFCXB are offered as supported document types for the current user. Previous MIME defaults are saved under `~/.local/state/openaec-paint-studio`. No administrator password is needed. Opening an associated file imports it into the editor; each Linux launch opens its own window.
