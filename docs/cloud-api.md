# Paint as an API service: REST and HTTP MCP

This service lets apps, scripts and AI agents of a SuperCloud environment edit images without the editor: resize, crop, draw shapes and text, list layers and convert to PNG or SVG. It runs the same code as the app: the tools are the `paint_*` tools of the SuperCloud assistant (`src/siteAppTools.ts`), with the same input schemas and the same image commands as the ribbon. There is no window and no local workspace.

This is not `paint-cli`, the command line, MCP server and API next to the desktop app, which works in the documents on your own computer: see [paint-cli](CLI.md).

**Human in the loop.** The service writes nowhere and keeps nothing: it takes an image or a drawing, applies one tool and returns the result. It has no users, no storage and no access to Docs. Saving the result in Docs, or anything else that changes data, is done by the SuperCloud, and only after the user has confirmed it. Reading and computing the assistant may do on its own.

## Contract

| Route | Method | Key | Result |
| --- | --- | --- | --- |
| `/v1/health` | `GET` | no | `{ "status": "ok", "name": "open-paint-studio", "version": "2026.53.0" }` (also as `naam` and `versie`) |
| `/v1/openapi.json` | `GET` | no | OpenAPI 3.1, generated from the tool definitions |
| `/v1/tools` | `GET` | yes | `{ "tools": [{ "name", "description", "inputSchema" }] }` |
| `/v1/tools/{naam}` | `POST` | yes | runs one tool; the JSON input is the body |
| `/mcp` | `POST` | yes | the same tools over MCP Streamable HTTP: stateless, JSON responses (`GET` and `DELETE`: 405) |

Every tool takes its own parameters plus **exactly one** of:

- `tekening`: a Paint document, the JSON the app stores (`"format": "openaec-paint"`, see [The drawing](#the-drawing) below);
- `afbeelding`: `{ "format": "png", "data": "<base64>", "name": "foto.png" }` (`name` is optional). At most 32 megapixel (larger: 422 `TE_GROOT`); like opening it in the app, an image over 4096 px a side or 8 megapixel is scaled down to fit.

The answer always has `resultaat`, what the tool says about the image. Beside it:

- a tool that changes the image (`paint_tekenen`, `paint_schalen`, `paint_bijsnijden`) returns `tekening`, the changed Paint document, when the input was a `tekening`, and `afbeelding`, the result as a PNG, when the input was an `afbeelding`; never both;
- a tool that only reads (`paint_lagen`) returns only `resultaat`;
- `paint_omzetten` returns `bestand`, the converted file.

A file in an answer (`afbeelding` and `bestand`) looks like this:

```json
{
  "format": "png",
  "media_type": "image/png",
  "file_name": "foto.png",
  "bytes": 48213,
  "sha256": "<hex digest of the decoded bytes>",
  "data": "<base64>"
}
```

Path-like arguments (absolute paths, `file:` and `..`; free text in `tekst` excepted) are refused with a 422 `PAD_NIET_TOEGESTAAN`. The service never reads files or fetches URLs: the image or drawing comes in the body.

### The drawing

A Paint document as JSON, for example an empty one with a rectangle:

```json
{
  "format": "openaec-paint",
  "version": 1,
  "name": "Sketch",
  "width": 1200,
  "height": 800,
  "background": "#ffffff",
  "retainVectors": true,
  "operations": [{
    "type": "rectangle",
    "from": {"x": 100, "y": 100},
    "to": {"x": 500, "y": 350},
    "color": "#d97706",
    "size": 4,
    "opacity": 1,
    "filled": false
  }]
}
```

Operations are defined and validated in `shared/document.ts`: brush/eraser use `points`; line/rectangle/ellipse use `from`/`to`; text uses `at`/`text`; fill uses `at`/`color` and optionally `region`, the pixels it covers as a PNG with its place, and `on`, the `id` of the object it belongs to; image uses embedded PNG `data` and optional `sourceSize`. All operations accept an optional affine `transform` array `[a,b,c,d,e,f]`, matching Canvas 2D matrices. Text additionally supports `fontFamily` (`sans-serif`, `serif`, `monospace`) and `bold`. Shapes and text support `size` (1–200) and `opacity` (0–1). Colors use six-digit hex.

## Keys

The service has no login of its own. The SuperCloud makes a key per environment and gives the service only its SHA-256. The client sends the key itself as `Authorization: Bearer <key>`. Without a valid key every route except `/v1/health` and `/v1/openapi.json` answers 401. The service refuses to start without at least one valid digest.

Use at least 32 random bytes per key. The digest is taken over the key exactly as it is sent, without a trailing newline:

```sh
SLEUTEL=$(openssl rand -hex 32)
printf %s "$SLEUTEL" | sha256sum | cut -d' ' -f1     # put this in API_KEY_SHA256
```

The same in PowerShell:

```powershell
$bytes = [byte[]]::new(32); [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
$sleutel = -join ($bytes | ForEach-Object { $_.ToString('x2') })
-join ([Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($sleutel)) | ForEach-Object { $_.ToString('x2') })
```

Never share the key itself, and never put it in a URL. Use TLS in front of the service when it leaves the machine or the private network.

## Settings and limits

| Variable | Default | Meaning |
| --- | --- | --- |
| `API_KEY_SHA256` | none | SHA-256 hex digests of the keys, separated by commas, semicolons or whitespace |
| `OPENAEC_API_SLEUTELS` | none | the same; when both are set, the keys from both count |
| `PORT` | `8080` | port |
| `HOST` | `0.0.0.0` | address to listen on |

| Limit | Value |
| --- | --- |
| Image (`afbeelding`) | 32 megapixel; scaled down to at most 4096 px a side and 8 megapixel |
| Request body | 2 MiB (2,097,152 bytes; base64 makes a file a third larger: a PNG of at most about 1.5 MB) |
| Requests at the same time | 2; a third gets a 503 at once, with `Retry-After` |
| Heavy work | an 8 megapixel drawing with fills that still have to flow, or a crop of a large drawing with images, waits for the other request and runs alone; the wait counts in its time |
| Images in the answer | 48 MB as base64; more is a 422 `TE_GROOT` |
| Time per request | 30 seconds, then a 504 |
| Container | about 1 GB memory and 1–2 CPU; read-only root filesystem with `/tmp` in memory (tmpfs) |

## Errors

Every error is JSON:

```json
{ "error_code": "...", "melding": "what went wrong", "remedie": "what to do about it", "request_id": "..." }
```

| Status | `error_code` | When |
| --- | --- | --- |
| 400 | `ONGELDIGE_JSON` | the body is not valid JSON |
| 400 | `LICHAAM_ONLEESBAAR` | the body did not arrive completely |
| 401 | `TOEGANG_GEWEIGERD` | no key, or a wrong key |
| 403 | `HERKOMST_GEWEIGERD` | the request comes from a browser (`Origin` header); the service is meant for server-to-server calls |
| 404 | `ROUTE_ONBEKEND`, `TOOL_ONBEKEND` | unknown route or tool |
| 405 | `METHODE_NIET_TOEGESTAAN` | method not allowed (for example `GET /mcp`); the `Allow` header names the right one |
| 413 | `LICHAAM_TE_GROOT` | body over 2 MiB |
| 415 | `GEEN_JSON` | the body is not `application/json` |
| 422 | `ONGELDIGE_INVOER`, `TEKENING_OF_AFBEELDING`, `ONGELDIGE_TEKENING`, `ONGELDIGE_AFBEELDING`, `ONGELDIGE_ARGUMENTEN`, `PAD_NIET_TOEGESTAAN` | invalid or incomplete input, both or neither of `tekening` and `afbeelding`, or a path-like argument; `melding` names the field |
| 422 | `GEEN_PNG` | `afbeelding.data`, or an image in a layer of the `tekening`, is not a complete PNG |
| 422 | `TE_GROOT`, `BUITEN_AFBEELDING`, `TE_VEEL_LAGEN`, … | the tool refuses the input: the code of the app, in capitals. `TE_GROOT` also when the answer would be too large |
| 422 | `TE_COMPLEX` | the tool needs more memory than allowed |
| 422 | `TE_DIEP` | the input is nested too deeply |
| 422 | `VERWERKING_MISLUKT` | the input passed the checks, but the tool cannot process it |
| 500 | `INTERNE_FOUT` | the service failed; mention the `request_id` |
| 503 | `DIENST_BEZET` | more than 2 requests at once; try again after `Retry-After` seconds (1) |
| 504 | `TIJDSLIMIET` | the tool took longer than 30 seconds and was stopped |

Over MCP a tool error is a result with `isError: true` and the same JSON as text. A request to `/mcp` without `Accept: application/json, text/event-stream` gets the JSON-RPC error of the MCP SDK, not this format.

## Tools

Coordinates and sizes are in px, with the origin at the top left. A layer is one shape, text, fill or image in the drawing. The tools that change the image return a summary of the new drawing as `resultaat`: `naam`, `breedte`, `hoogte`, `achtergrond` (`#RRGGBB` or `transparent`), `vectorenBewaren` and `lagen` (the number of layers). The state of the editor (tool, undo) is left out: the service has none.

### `paint_lagen`: list the layers

| Parameter | Type | |
| --- | --- | --- |
| `van` | integer ≥ 0 | first layer, default 0 |
| `aantal` | integer 1–200 | number of layers, default 50 |

`resultaat` is `{ "totaal": 3, "van": 0, "lagen": [{ "index": 0, "soort": "rechthoek", "kleur": "#ff0000", "dikte": 4, "dekking": 1, "gevuld": false, "grenzen": { "x": 10, "y": 10, "breedte": 100, "hoogte": 50 } }] }`, from bottom to top. Depending on the layer there is also `tekst` or `punten` (number of points). This tool only reads: it returns no `tekening` or `afbeelding`.

```json
{ "van": 0, "aantal": 20, "tekening": { "format": "openaec-paint", "version": 1, "name": "Schets", "width": 1200, "height": 800, "background": "#ffffff", "operations": [] } }
```

### `paint_tekenen`: draw shapes and text

| Parameter | Type | |
| --- | --- | --- |
| `vormen` | 1–50 shapes | each shape becomes a new layer |

A shape has `soort` (`rechthoek`, `ellips`, `lijn`, `tekst` or `penseel`) and:

| Field | For | |
| --- | --- | --- |
| `van`, `naar` | `rechthoek`, `ellips`, `lijn` | start and end point `{ "x", "y" }` |
| `op` | `tekst` | top left corner of the text |
| `tekst` | `tekst` | 1–2000 characters |
| `punten` | `penseel` | 1–5000 points the line goes through |
| `kleur` | all | `#RRGGBB` |
| `dikte` | all | line width or font size, 1–200 |
| `dekking` | all | opacity 0–1 |
| `gevuld` | `rechthoek`, `ellips` | filled or outline |
| `lettertype` | `tekst` | `sans-serif`, `serif` or `monospace` |
| `vet` | `tekst` | bold |

A drawing has at most 2000 layers.

```json
{
  "vormen": [
    { "soort": "rechthoek", "van": { "x": 40, "y": 40 }, "naar": { "x": 360, "y": 200 }, "kleur": "#d4351c", "dikte": 6 },
    { "soort": "tekst", "op": { "x": 48, "y": 220 }, "tekst": "Scheur in de gevel", "kleur": "#d4351c", "dikte": 32, "vet": true }
  ],
  "afbeelding": { "format": "png", "data": "<base64>", "name": "gevel.png" }
}
```

### `paint_schalen`: resize

| Parameter | Type | |
| --- | --- | --- |
| `breedte` | integer 1–4096 | new width |
| `hoogte` | integer 1–4096 | new height |

The whole image, at most 8 megapixel together. `{ "breedte": 800, "hoogte": 600, "afbeelding": { ... } }`

### `paint_bijsnijden`: crop

| Parameter | Type | |
| --- | --- | --- |
| `x`, `y` | number | top left corner of the area |
| `breedte`, `hoogte` | number ≥ 1 | size of the area |

The area must overlap the image. `{ "x": 100, "y": 50, "breedte": 400, "hoogte": 300, "afbeelding": { ... } }`

### `paint_omzetten`: convert

| Parameter | Type | |
| --- | --- | --- |
| `formaat` | `png` or `svg` | the format of the file |

Returns the file as `bestand` (`media_type` `image/png` or `image/svg+xml`). This is how a Paint document becomes an image. `{ "formaat": "svg", "tekening": { ... } }`

## Run it

The image `ghcr.io/openaec-foundation/open-paint-studio-api:<versie>` is published for `linux/amd64` and `linux/arm64` when a release tag is pushed; `<versie>` is the version without `v`, for example `2026.53.0`. Run it like the SuperCloud does:

```sh
docker run --rm --read-only --tmpfs /tmp --memory 1g --cpus 2 \
  -p 127.0.0.1:8080:8080 -e API_KEY_SHA256=<digest> \
  ghcr.io/openaec-foundation/open-paint-studio-api:<versie>
```

From a source checkout: `API_KEY_SHA256=<digest> pnpm cloud`. After `pnpm build:services` it also runs as `node dist-services/services/cloud.js`.

### Examples with curl

```sh
curl http://127.0.0.1:8080/v1/health
curl -H "Authorization: Bearer $SLEUTEL" http://127.0.0.1:8080/v1/tools

# Resize foto.png to 800 × 600 and save the result as foto-800.png
base64 < foto.png | tr -d '\n' \
  | jq -Rs '{breedte: 800, hoogte: 600, afbeelding: {format: "png", data: ., name: "foto.png"}}' \
  | curl -sS -H "Authorization: Bearer $SLEUTEL" -H 'Content-Type: application/json' \
      --data-binary @- http://127.0.0.1:8080/v1/tools/paint_schalen \
  | jq -r '.afbeelding.data' | base64 -d > foto-800.png

# The same tools over MCP
curl -H "Authorization: Bearer $SLEUTEL" -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' http://127.0.0.1:8080/mcp
```

Older macOS versions decode with `base64 -D` instead of `base64 -d`.

The release notes name the image by its digest (`API image: ghcr.io/openaec-foundation/open-paint-studio-api:<versie>@sha256:…`). The image has a build provenance attestation; check it with:

```sh
gh attestation verify oci://ghcr.io/openaec-foundation/open-paint-studio-api@<digest> --repo OpenAEC-Foundation/open-paint-studio
```

## What OpenAEC does after a release

Nothing in this repository. After a release tag the SuperCloud takes the image as it is: it builds nothing and changes nothing.

1. `openaec-supercloud` pulls the image by its version tag and checks its digest; a line in `diensten.sh` runs it as a container per environment, reachable only inside the network of the bench, with its own key.
2. `openaec-bench` registers the tools: an app `open_paint` that checks rights and logs every call, the tools in Beheer → API en MCP, and in the MCP connector of the assistant.
3. The service is switched on per environment with the workflow *Dienst aan/uit*.
