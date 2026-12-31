# paint-cli: the command line, the MCP server and the API

`paint-cli` is installed next to the app. It does everything a person can do in Paint, through the same commands as the
ribbon, without a window: on the command line, as an MCP server for an AI assistant, and as an HTTP API for other
programs. It runs the module of Paint (`src/module`) in V8, so it needs neither Node nor a browser. It is built from
`src-tauri/src/bin/paint-cli.rs` on the shared OpenAEC crates `openaec-command` and `openaec-session`
(`openaec/GIDS.md`).

> **Until part 4 of #22 is released**, the app itself does not answer `paint-cli` yet. `send`, `mcp` and `serve` without
> `--headless` then only work while the app is closed and with `--when-closed headless` (see below). `run`, `commands`
> and everything with `--headless` work now.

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

- `launch`: start the app and send it there (needs part 4 of #22),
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
as `send`. The Node MCP server of `docs/MCP.md` is something else: it talks to the local Paint API.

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
