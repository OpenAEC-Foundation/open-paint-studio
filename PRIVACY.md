# Privacy

Last updated: 2026-12-31

OpenAEC Paint Studio is an image editor that works on your files, on your
computer. This page lists everything the app sends over the network, what it
keeps on your computer, and how you can check both yourself.

It covers two separate builds of the same source:

- **The desktop app**: the installers on the
  [releases page](https://github.com/OpenAEC-Foundation/open-paint-studio/releases)
  (Windows NSIS `.exe`, macOS `.dmg`, Linux `.deb` and `.AppImage`) and the
  Snap, which repackages the `.deb`. Everything up to
  [The SuperCloud workplace](#the-supercloud-workplace) is about this app.
- **The SuperCloud web build** (`pnpm build:platform`, `dist-platform/`): the
  editor as a tool inside the workplace of the OpenAEC SuperCloud. It is not
  in any installer and not attached to releases. It has its own section below.

## Who we are

Open Paint Studio is published by the OpenAEC Foundation as open-source software
(MIT licence). The OpenAEC SuperCloud is operated separately by OpenAEC Studio BV;
see [The SuperCloud workplace](#the-supercloud-workplace).

## The desktop app

### No account, no telemetry

The desktop app has no account and no sign-in. It collects no usage
statistics, no crash reports and no identifiers, and sends nothing in the
background. It does not check for updates and makes no calls to an AI
service. There is no analytics or error-reporting library among its
dependencies. The fonts are bundled, so nothing is loaded from a font
service.

The technical guarantee is the content security policy of the app window, in
`src-tauri/tauri.conf.json`. The page may only connect to itself, to the
app's internal channel, and may only load fonts from the app itself:

```text
connect-src 'self' ipc: http://ipc.localhost
font-src 'self'
```

### Network connections

The app only connects to the internet in these cases:

| When | Address | What is sent |
| --- | --- | --- |
| Installing on Windows, only when Microsoft Edge WebView2 is missing | Microsoft's WebView2 download | the installer contains Microsoft's WebView2 bootstrapper (`webviewInstallMode`: `embedBootstrapper`), which downloads and installs the WebView2 runtime. Microsoft's privacy statement applies to it |
| You click the OpenAEC-Blueprint link at the bottom of Settings | `github.com` | an ordinary request for that page, only when you click it; nothing from the app |

The app window itself (WebView2 on Windows, WebKit on macOS and Linux) is a
component of your operating system, maintained by its vendor under the
vendor's own terms; it may contact that vendor on its own, for example for
updates.

Addresses that only appear as identifiers inside saved files, and are never
contacted: the IFCX schema release on `github.com`
(`https://github.com/OpenAEC-Foundation/ifcx-schema/releases/download/v<version>/openaec.ifcx`),
written into the `imports` of every `.ifcx` file Paint saves. The schema is
also written out in full in the file, so it opens offline.

When Paint creates an `.ifcx` file, its header names `OpenAEC Paint Studio`
and the app version as author, with no user name, computer name or timestamp.
An `.ifcx` file from another tool keeps that tool's header.

### Local only, never the internet

- `ipc.localhost` is the internal channel between the window and the app.
- **AI assistants and scripts on your own computer.** While the app is open, it
  listens for `paint-cli` (the command line, MCP server and API next to the
  app, [docs/CLI.md](docs/CLI.md)) on `127.0.0.1` only, on a port the system
  picks. Each start makes a new token in a file in the app's settings folder
  that only your user account can read; a program proves that it knows the
  token, without sending it, before the app takes a command. Nothing listens
  for other computers, and the app does not call an AI service.
- **What assistants may do is your choice**, under **AI → Connect to AI** in
  the status bar (*Verbinden met AI* in Dutch): whether assistants may use
  Paint at all, the folder they may open files from, the folder they may save
  to, and what happens to their commands while Paint is closed. **By default
  assistants may use Paint, and both folders are your Documents folder.**
  Switch off *Let AI assistants use Paint* to stop that; it counts from the
  next command. When the OpenAEC launcher is installed, it decides this for
  all OpenAEC apps, and the app only shows its choice.
- The AI client you connect is not part of Paint: if that client uses an
  online AI service, what it reads or sends through Paint's tools is processed
  by that provider under your own agreement with that provider.
- `paint-cli serve` is an HTTP API for programs on this computer: it also
  listens on `127.0.0.1` only, needs a key, and refuses every request from a
  web page (with an `Origin` header). It only runs when you start it.

### What the app keeps on your computer

| What | Where | Why |
| --- | --- | --- |
| A draft of every open tab: the drawing with its images and, for a drawing from an `.ifcx` file, that file's path, name and text | IndexedDB database `openaec-paint` | to restore your work after a crash or restart |
| Theme and language | `localStorage` keys `paint-theme` and `paint-language` | to start with your settings |
| What assistants may do (`agents.json`); while the app or `paint-cli` runs, its port and token (`agent-connection-*.json`, `agent-control-*.token`), and which file was in front (`agent-document-*.json`, kept for a week) | the settings folder `%APPDATA%\OpenAEC\paint` (Windows), `~/Library/Application Support/OpenAEC/paint` (macOS), `~/.config/openaec/paint` (Linux) | to let `paint-cli` find the open app, and go on in the same file when the app closes |

The first two live in the data folder of the app window, under the app identifier
`org.openaec.paint-studio`:

- **Windows:** `%LOCALAPPDATA%\org.openaec.paint-studio\`
- **Linux:** `~/.local/share/org.openaec.paint-studio/` (or
  `$XDG_DATA_HOME/org.openaec.paint-studio/`)
- **Snap:** typically
  `~/snap/open-paint-studio/current/.local/share/org.openaec.paint-studio/`
- **macOS:** the app data that macOS keeps for the system webview of the app
  with identifier `org.openaec.paint-studio`.

To delete it:

- closing a tab deletes its draft;
- the Windows uninstaller offers a **Delete the application data** checkbox
  (not ticked by default; a silent uninstall, such as `winget uninstall`, keeps
  the data);
- or delete the folder above yourself.

None of this is sent to us or anyone else. We hold no data about you, so
there is nothing to request, correct or delete at our side.

## The SuperCloud workplace

This section is only about the separate SuperCloud web build. The Docs
connection and the assistant work only there. The desktop app contains the
same editor code, but it does not install the assistant entry point, has no
SuperCloud host to talk to, cannot open or save Docs files, and makes no
connection to the SuperCloud.

In the SuperCloud, Paint runs inside the workplace page of your SuperCloud
environment, in a sandboxed frame. Apart from loading its own files from the
bundle, Paint itself contacts no server: it talks only to the page around it,
through the host interface described in [docs/SUPERCLOUD.md](docs/SUPERCLOUD.md).
The local draft (IndexedDB), the link for AI assistants on your own computer
and the link to the OpenAEC-Blueprint repository are switched off in this build.

What Paint passes to the SuperCloud:

- **Files.** When you open or save a file in Docs, Paint receives or hands
  over the bytes of that file.
- **The assistant.** The SuperCloud assistant can use Paint's tools
  (`paint_` tools, listed in `mcp-tools.json` next to the bundle):
  - reading: the state of the drawing (name, size, background, number of
    layers, the active tool, the name and version of the open Docs file), the
    layers (kind, colour, size, position, and text up to 200 characters), and
    a small preview image of the canvas (`paint_vastleggen`: a PNG or JPEG
    data URL of at most 30,000 characters);
  - changing: drawing, editing and deleting layers, crop, resize, rotate,
    flip, filters, a new drawing, undo, and saving to Docs.

Paint marks every tool that changes something with `"bevestigen": true`,
which tells the SuperCloud to ask you before it runs it; the SuperCloud does
the asking, not Paint. Every change to the drawing is one step in the history,
so Ctrl+Z undoes it. Saving to Docs makes a new version or file in Docs, which
Ctrl+Z does not undo. The reading tools run without a separate question: they
are only used when you ask the SuperCloud assistant for something while Paint
is open in your environment. Opening and saving files in Docs happens only
when you choose to.

Everything that happens after that, in the SuperCloud, is done by the operator
of the SuperCloud, OpenAEC Studio BV, as processor for the customer that owns
the environment: the AI models that answer the assistant, storage in Docs,
retention, deletion and subprocessors. Its
[data processing agreement](https://open-aec.com/supercloud/en/data-processing-agreement/)
(version 1.0 of 22 October 2026, marked there as a draft) and its
[security page](https://open-aec.com/supercloud/en/security/) describe this.
In short, as stated on those pages:

- the customer is the controller and OpenAEC Studio BV the processor (data
  processing agreement);
- subprocessor Amazon Web Services EMEA SARL, for hosting, storage and AI
  requests through Amazon Bedrock, in the EU (data processing agreement); all
  customer data is processed and stored in AWS region `eu-central-1`
  (Frankfurt), with backups in a second EU region (security page);
- by default only AI models in the EU are used; models outside the EU must be
  enabled explicitly. Customer data is not used to train models (security
  page);
- the environment includes functions to export and delete data; after the
  agreement ends the customer can export its data for 30 days, after which the
  personal data is deleted, including from backups once their retention period
  ends, unless the law requires keeping it (data processing agreement).

Those pages, not this one, are authoritative for the SuperCloud. Questions
about data in a SuperCloud environment go to the customer that owns it.

## Checking it yourself

- Read the content security policy in `src-tauri/tauri.conf.json`.
- List every internet address in the source:
  `git grep -n "https\?://" -- src src-tauri/src services shared`.
  Besides the addresses above, it also shows licence texts, font credits, the
  SVG namespace and local development ports; the app never contacts them.
- Build the app from this repository; the release workflow builds the
  installers from the same source.
- Watch the network traffic of the app with a firewall or a proxy: without
  clicking the link above, Paint itself makes no connection. The WebView2 or
  WebKit runtime may contact its own vendor (for example for its updates);
  Paint does not control that.

## Contact

Questions about this policy or about your data: email
<openaecfoundation@gmail.com> with the subject "Paint Studio privacy", or open an
issue on this repository. For data in a SuperCloud environment, contact your
employer or OpenAEC Studio BV as described in its data processing agreement.
You can also file a complaint with the Dutch Data Protection Authority
(Autoriteit Persoonsgegevens).
