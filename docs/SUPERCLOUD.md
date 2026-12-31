# Open Paint Studio in the SuperCloud workplace

Paint runs as a tool in the workplace of the OpenAEC SuperCloud (issue #4). It follows the host contract in OpenAEC-Blueprint `docs/supercloud-koppeling.md` (route A): a static bundle in a sandboxed frame. Files come from and go to **Docs** through `window.openaecHost`; the assistant drives Paint through `window.__OPDS_APP__`.

This is a separate web build (`pnpm build:platform`), not part of the desktop installers: those are built with `pnpm build`. The desktop app has no `window.openaecHost` and never installs `window.__OPDS_APP__`, so Docs and the assistant are not active there.

Every file opens in its own tab. A file is open once: choosing it again brings its tab in front and takes the latest version from Docs, unless the tab has unsaved changes. The assistant works on the tab in front; when the user opens another tab or changes the drawing during an edit, that edit is refused (`bezig`).

## Build

```sh
pnpm build:platform      # dist-platform/: relative paths (./assets/...), mcp-tools.json next to index.html
pnpm test:werkplek       # the bundle in a fake workplace (see below)
```

`vite build --mode platform` differs from the normal build in three ways:

- `base: './'`, so the bundle runs from any path. Public files go through `publicAsset()` (`src/supercloud/platform.ts`).
- `mcp-tools.json` is written next to the bundle. It lists the assistant tools, and `"bevestigen": true` marks the tools that change something.
- `__OPENAEC_PLATFORM__` is true. It turns off what cannot work in the frame: the local draft (IndexedDB), the link for AI assistants on the desktop (`paint-cli`, [CLI](CLI.md)), and the link to the website. It also starts zod in `jitless` mode, because the CSP forbids eval.

The tools come from `src/siteAppTools.ts`. Run `pnpm tools:manifest` after you change a tool, so that `src/supercloud/mcp-tools.json` matches; a unit test fails if they differ.

## What Paint does in the workplace

| | |
|---|---|
| **Start** | Waits up to 3 s for `openaecHost` (or the `openaec-host-ready` event). Takes `taal` and `thema`, and follows `openaec-host-preferences`. Opens `initialFileId` if there is one. |
| **Open (Ctrl+O)** | Lists the files the host offers Paint (`host.list()`) and opens the one you pick. Images become the background of a new document; `.ifcx` files first show their details with the IFCX schema version, and then open as a Paint project. |
| **Save (Ctrl+S)** | Saves a new version of the open file **in its own format**: PNG, JPEG, WebP, SVG or IFCX, with `{ id, expectedVersion }`. If someone saved in between, the host keeps a copy next to it: Paint shows its name and continues in the copy. An `.ifcx` keeps everything that other software put in it. |
| **Save as (Ctrl+Shift+S)** | A name plus a format (PNG, JPEG, WebP, SVG or the project as `.ifcx`), saved with `{ name }`. Paint uses this when there is no file yet, when the file is read-only (an older version, or locked) or when Paint cannot write the file's format (GIF, TIFF, …). |
| **Download** | If the host returns an empty `id`, the file was downloaded instead; Paint says so. |
| **Refusals** | A host error (full space, no access, kind not allowed) appears as a message. The change stays unsaved. |
| **Status bar** | Saved in Docs, Unsaved changes, Read-only, or Not saved in Docs yet. |

The frame has an opaque origin, so there is no `localStorage` or IndexedDB. Settings are read and written with try/catch (`readSetting`/`writeSetting` in `src/storage.ts`). Forms in dialogs do not submit, because the sandbox has no `allow-forms`: the button and Enter run the action (`formActions` in `src/components/Dialog.tsx`).

## Assistant

`window.__OPDS_APP__` has `tools()`, `definitions()` and `run(name, args)`. The tool code (zod schemas) is a separate chunk that loads on the first call. There are 13 `paint_` tools:

- **Reading:** `paint_stand`, `paint_lagen` and `paint_vastleggen` (an image of the canvas; PNG or JPEG of at most 30,000 characters).
- **Changing:** all others. The SuperCloud asks the user before it runs them.
- **Saving:** `paint_exporteren` saves the drawing in Docs.
  - Without `naam`, it saves a new version of the open file, in the file's own format (like Ctrl+S).
  - With `naam` (and `formaat`: png, jpeg, webp, svg or ifcx), it saves a new file, which then becomes the open file.
  - It answers with the name and version, `kopie: true` for a conflict copy, or `gedownload` when the host gave a download.
  - It refuses with a short code:
    - `geen_docs` outside the workplace;
    - `opslaan_als_nodig` for a read-only file or a format Paint cannot write;
    - `docs_weigert` when the host says no.

`paint_stand` also names the Docs file, its version and whether it has unsaved changes. Every change is one step in the history, so Ctrl+Z undoes it. All tools run in the browser, so none of them needs the `niet_in_browser` refusal.

## Privacy

In the workplace, files and assistant calls go only through the host: files through `openaecHost` to Docs, the assistant through `__OPDS_APP__`. Paint itself sends no data elsewhere. What the SuperCloud does with files and assistant calls falls under the SuperCloud's own terms. See [PRIVACY.md](../PRIVACY.md).

## The fake workplace (`tests/werkplek/`)

The fake workplace imitates the real host, after the werkplek sandbox of Open Calc Studio:

- **Two origins.** The bundle runs on `http://127.0.0.1:49331/werkplek/app/paint/` with the host's CSP and `sandbox allow-scripts allow-downloads allow-modals`: no `'self'`, no inline scripts, and no network beyond the bundle. The page around it runs on `http://localhost:49332`.
- **`brug.js`** is inserted as the first script. It implements `openaecHost` over `postMessage` and reports CSP violations and uncaught errors to the page.
- **`gast.js`** is a Docs in memory with the version rules of the storage:
  - a stale save becomes a conflict copy;
  - Save as gets a free name;
  - older versions are read-only;
  - quota and kind refusals use error codes.

`werkplek.spec.ts` checks the following, with no CSP violation and no console error:

- start, language and theme;
- the logo;
- Ctrl+S in PNG, JPEG and WebP;
- the conflict copy;
- Save as (`.ifcx` and a taken name);
- Ctrl+O;
- read-only, GIF and refusals;
- the assistant.

To look at it yourself, run:

```sh
pnpm build:platform
node tests/werkplek/server.mjs   # open http://localhost:49332, then in the console:
# const id = await werkplek.addImage('foto.png', 640, 400, '#93c5fd'); werkplek.start({ bestand: id })
```

## Not (yet) done

- **Versions:** opening an older version through Paint's own UI. The host offers `versions()`; Paint uses only the newest version.
- **Settings:** host settings (`settings`) are optional and not used.
- **Formats with a worker:** HEIC, TIFF, RAW and the like use the ImageMagick worker. In an opaque-origin frame a module worker from the bundle origin needs a shim from the host. PNG, JPEG, WebP, SVG and GIF use the browser's own decoders and work without it.
- **Desktop MCP:** the MCP server of the desktop app (`paint-cli mcp`, [CLI](CLI.md)) runs the commands of `src/module`; the browser tools of the workplace are separate code.
- **Real SuperCloud:** acceptance in a real SuperCloud workplace is still to do.
