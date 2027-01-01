# paint-cli: the command line, the MCP server and the API

`paint-cli` is installed next to the app. It does everything a person can do in Paint, through the same commands as the
ribbon, without a window: on the command line, as an MCP server for an AI assistant, and as an HTTP API for other
programs. It runs the module of Paint (`src/module`) in V8, so it needs neither Node nor a browser. It is built from
`src-tauri/src/bin/paint-cli.rs` on the shared OpenAEC crates `openaec-command` and `openaec-session`
(`openaec/GIDS.md`).

## Where it is

| Installed with | Program |
|---|---|
| Windows installer (for the current user) | `%LOCALAPPDATA%\OpenAEC Paint Studio\paint-cli.exe` |
| macOS dmg | `/Applications/OpenAEC Paint Studio.app/Contents/MacOS/paint-cli` |
| Linux `.deb` | `/usr/bin/paint-cli` |
| Linux AppImage | the AppImage itself with `--cli` first: `./OpenAEC_Paint_Studio_*.AppImage --cli commands` (`--mcp` for the MCP server) |
| Snap | `open-paint-studio.paint-cli` |

The app also hands over to it: `openaec-paint-studio --cli …` is `paint-cli …`, and `openaec-paint-studio --mcp` is
`paint-cli mcp`. Building it yourself: `pnpm tauri build`, or `cargo build --manifest-path src-tauri/Cargo.toml --bin paint-cli`
(needs Node and `pnpm install`, because `build.rs` bundles the module with esbuild).

## Commands

```sh
paint-cli commands                       # the name of every command
paint-cli commands --search "rotate"     # the ones that match, best first, with their parameters
paint-cli commands --json                # everything, for programs
paint-cli --help
paint-cli --version
```

The list is the same as in the app (`src/module/commands.json`, `tool.rs`). Each command takes a JSON object of
parameters, as `--search` and `--json` show.

## run: a file of its own

`run` opens a file (or starts a new drawing), runs the commands in order, apart from what is open in the app, and saves
only what `file.save` or `--out` says. Each result is one line of JSON; at the first command that fails it stops.

```sh
paint-cli run --in plan.ifcx --cmd 'image.rotate={"direction": "right"}' --cmd file.save
paint-cli run --cmd 'file.new={"name": "Sketch", "width": 640, "height": 480, "background": "#ffffff"}' \
  --cmd 'draw.shapes={"shapes": [{"kind": "rectangle", "from": {"x": 4, "y": 4}, "to": {"x": 30, "y": 20}, "color": "#dc2626", "filled": true}]}' \
  --out sketch.ifcx
paint-cli run --in plan.ifcx --out copy.ifcx --overwrite
paint-cli run --in plan.ifcx --script steps.txt
```

A script has one command per line, as `ID` or `ID={JSON}`; empty lines and lines with `#` do not count. Without
`--overwrite`, `--out` does not replace a file that is there. `.ifcx` and `.ifcxb` are read and written; what Paint does
not know in a file stays.

## send: the document that is open

```sh
paint-cli send document.inspect
paint-cli send canvas.background '{"color": "#fef3c7"}'
```

`send` runs one command in the document that is open, in the app when it is open, and otherwise in one server without a
window that keeps the document until `paint-cli headless --stop` (which saves first). What happens when neither is there
is what the person chose in the app, or `--when-closed`:

- `launch`: start the app and send it there (the default),
- `headless`: the server without a window,
- `error`: stop with an error.

## mcp: for an AI assistant

```sh
paint-cli connect                 # the assistant that runs this connects itself
paint-cli connect claude          # or name one: claude, codex, gemini, cursor, claude-desktop
paint-cli mcp                     # the MCP server on stdin and stdout
paint-cli mcp --headless --in plan.ifcx --read-root ~/drawings --write-root ~/drawings
```

The server has two tools, `paint_command_search` and `paint_command_run`, for every command. A client without a command
line gets:

```json
{ "mcpServers": { "openaec-paint": { "command": "/usr/bin/paint-cli", "args": ["mcp"] } } }
```

With `--headless` it works in a document of its own, with only the folders that are given; otherwise in the open document,
as `send`.

## serve: the API

```sh
paint-cli serve --port 8765
paint-cli serve --headless --in plan.ifcx --write-root ./out
```

HTTP on this computer only. The first line it prints has the url and a new key; send it as `Authorization: Bearer KEY`.
With the SHA-256 of a key of your own in `API_KEY_SHA256`, that key counts. `GET /v1/openapi.json` describes it,
`GET /v1/tools` lists every command, `POST /v1/tools/<id>` runs one with its parameters as the body, and `POST /mcp` is the
MCP server over HTTP. Requests from a browser (with an `Origin`) are refused.

Memory: the renderer (CanvasKit, WebAssembly) starts at the first command that needs pixels or the width of a text, and
its memory grows to the largest drawing or image it handled and does not shrink until `serve` stops. Besides the drawings
of the session, the module keeps the last few opened images and `.ifcxb` files, to write them again unchanged, and the
last few pictures it rendered: at most 100 million characters of each (some 100 MB), the newest always.

## The link with the open app

While the app is open, it listens for `paint-cli` on `127.0.0.1` only, on a port the system picks. It writes the port in
`agent-connection-<port>.json` in its settings folder, and a new token for every start in `agent-control-<port>.token`,
a file that only this user can read (`0600` on Linux and macOS; on Windows the folder is the user's own). `paint-cli`
proves that it knows the token, and the app that it knows it too, without sending it; a program that took over the port
learns nothing. The settings folder is `%APPDATA%\OpenAEC\paint` on Windows, `~/Library/Application Support/OpenAEC/paint`
on macOS and `~/.config/openaec/paint` on Linux (`$XDG_CONFIG_HOME/openaec/paint`).

What assistants may do is the person's choice, kept in `agents.json` in that folder and read again for every command. An
assistant has no command to change it. In the app it is under **AI → Connect to AI** in the status bar (*Verbinden met
AI* in Dutch):

- **Let AI assistants use Paint.** On by default. Off, every command of an assistant is refused, in the app and without a
  window; the person's own documents still move along when the app opens or closes.
- **Read from** and **Save to**: the folders an assistant may open files from and save files to. Empty is the folder
  Documents, so **by default assistants may open and save files in your Documents folder**. A file the person opened
  in the app may be saved by an assistant too.
- **When Paint is closed**: start Paint (the default), go on without a window, or tell the assistant.

When the OpenAEC launcher is installed, it decides this for every OpenAEC app, and the app only shows its choice.

In the open app an assistant's command is one step that Ctrl+Z takes back, as if the person clicked it. The app waits
while the person is drawing, and refuses while it asks the person something. When the app closes, an assistant goes on with
the document that was in front, as *When Paint is closed* says; what it did without a window comes back in the app when
it opens again.

## Moving from `pnpm mcp` and `pnpm api`

Until #22 Paint had a local API and MCP server in Node (`pnpm api`, `pnpm mcp`, port 47831). They are gone, and so are
the token in `.paint-data/token` and the tab **Automation** with *Connect API*.

- **An MCP client** that started `node …/dist-services/services/mcp.js` or `pnpm mcp`: change its setting to
  `paint-cli mcp` (see [mcp](#mcp-for-an-ai-assistant)), or let the assistant run `paint-cli connect`. It then works in
  the drawing that is open in the app, with Paint's own commands instead of the `paint_*` tools; no API has to run.
- **A script** that called `http://127.0.0.1:47831`: use `paint-cli run` for a file, `paint-cli send` for the open
  drawing, or `paint-cli serve` for HTTP (other routes: `POST /v1/tools/<command>`).
- **`.paint-data/documents`** in your clone has the drawings that were sent to the old API: one `<id>.json` per drawing,
  `{"id", "revision", "updatedAt", "document"}`, where `document` is a Paint drawing (`"format": "openaec-paint"`).
  Paint does not open these files itself. To keep one, turn its `document` into an SVG (shapes and text stay vectors) or a
  PNG with the API service of [cloud API](cloud-api.md), from a source checkout:

  ```sh
  API_KEY_SHA256=$(printf %s "$KEY" | sha256sum | cut -d' ' -f1) HOST=127.0.0.1 PORT=8080 pnpm cloud &
  jq '{formaat: "svg", tekening: .document}' .paint-data/documents/<id>.json \
    | curl -sS -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' --data-binary @- \
        http://127.0.0.1:8080/v1/tools/paint_omzetten \
    | jq -r '.bestand.data' | base64 -d > drawing.svg
  ```

  Then open the SVG or PNG in Paint and save it as `.ifcx`. When you have what you want to keep, delete `.paint-data`
  as a whole; nothing reads it any more. `.gitignore` keeps it out of Git until then, also the old token.

## Exit status

| Status | Meaning |
|---|---|
| 0 | done |
| 1 | a command failed (its error is on stderr) |
| 2 | a wrong call: an unknown command or option, see `paint-cli --help` |

## Checking it

```sh
cargo test --manifest-path src-tauri/Cargo.toml
python openaec/check/check_tool.py src-tauri/target/debug/paint-cli --file openaec/everything.ifcx \
  --change 'draw.shapes={"shapes": [...]}'
```

CI runs `check_tool.py` on every system with the changes in `openaec/changes.txt` (`.github/workflows/build.yml`), and a
release runs the installed `paint-cli` on Windows, macOS (both processors) and Linux (`.github/workflows/release.yml`).
