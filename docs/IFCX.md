# Drawings in IFCX

Save with Ctrl+S, or export **IFCX** or **IFCXB** from the ribbon's Export menu. The file holds two things: the complete visible canvas as a PNG with its background/alpha, for every reader, and the drawing itself, so shapes, strokes and text are still editable after opening. Paint Studio 2026.52.0 and older open the PNG.

The JSON document uses the IFCX alpha envelope (`header.ifcxVersion: ifcx_alpha`, `imports`, `schemas`, `data`). One node at `/paint/image` carries the inline, object-valued `openaec::paint::rasterImage` attribute:

```json
{
  "version": 1,
  "name": "Image name",
  "width": 1200,
  "height": 800,
  "mimeType": "image/png",
  "uri": "data:image/png;base64,..."
}
```

The drawing has its own nodes. `/paint/drawing` carries `openaec::paint::drawing` (version, name, size, background and whether vector objects are kept). Each object on the canvas is a child of it, a node of its own with `openaec::paint::object`: the fields of an operation in `shared/document.ts`. Its path is a UUID that the object gets when it is made and keeps. A fill names the object it belongs to in `on`.

`order` in an object says what lies on top: higher is above lower, and with the same number the path decides. Only an object that is new or was moved up or down gets another number, between those of its neighbours. The order of `children` says nothing: the library that merges files does not keep it.

The same drawing always gives the same text: `timestamp` stays empty. A file with a missing or unreadable object, an image that is cut off, an object this version does not know, or a drawing of a newer version, does not open: opening a part of it would lose the rest on the next save.

## A file belongs to everyone

- **A file of other software opens.** Without a drawing of Paint in it, it is an empty canvas. Saving puts the drawing next to what is there, in the same file.
- **Nothing disappears.** Nodes, attributes, fields and numbers that Paint does not know keep their own text, to the last digit. Saving without a change changes no byte; after a change, only that changes.
- **What someone else saved in the meantime stays.** The desktop app reads the file again right before it writes. When both changed something else, both are in the file; Paint says so and can show it. When both changed the same object, Paint saves nothing and names it; **Save as** then keeps your version next to it. The image of the whole is made again from what both drew.
- **In a browser** a save is a download: a new file with everything of the opened one. In Docs of the SuperCloud, two versions that cross give a copy (docs/SUPERCLOUD.md).
- **Drafts** remember the file, so this also holds after a restart. The desktop app then asks once more where the file is.

`src/project.ts` compares three texts: the file as it was opened, what Paint would have written right then, and what it writes now. The merging itself is `openaec/crates/openaec-file`, the library that all OpenAEC tools share: the desktop app calls it in `src-tauri/src/document.rs`, and the browser has the same code as `src/openaec-kit/openaec-file.wasm`. Both come from OpenAEC-Blueprint, as `openaec/taken-over.json` says; do not change them here. Only the parts Paint uses are here.

`tests/project.test.ts` and `tests/ui/files.spec.ts` check this with `openaec/check/check_ifcx_lossless.py`, the check of every OpenAEC tool. `openaec/check/shared.ifcx` holds data that no tool knows, on every level, and `openaec/everything.ifcx` everything that Paint can make. The tests need Python and Rust, and skip these parts on a computer without them.

## Other things in the file

Everything on the canvas is in the file, also what lies under another object or was erased. Share a PNG or JPEG when that must not be visible.

Every file records the version of the [shared OpenAEC IFCX schema](https://github.com/OpenAEC-Foundation/ifcx-schema) it was written with, in two places:

```json
{
  "header": { "openaecSchema": "2026.52.0" },
  "imports": [{ "uri": "https://github.com/OpenAEC-Foundation/ifcx-schema/releases/download/v2026.52.0/openaec.ifcx" }]
}
```

Paint uses last week's schema release, with a fixed version number in `shared/schema.ts`. Settings and the File screen show it. The open window shows the version of the chosen IFCX file before it opens; a file from before the shared schema says that no version is recorded, and opens as usual. Paint never downloads the import.

The file also carries the full definition of `openaec::paint::rasterImage` in `schemas`. It is the same as `parts/open-paint-studio.ifcx` in ifcx-schema: change both together. Release 2026.52.0 was made before that part was added, so there the inline definition is the only one. The same goes for `openaec::paint::drawing` and `openaec::paint::object`.

Width and height are pixels. All image bytes are embedded; there are no external file references. Consumers must understand this OpenAEC raster attribute to display the image. It is an image resource, with no model placement or physical scale assigned.

IFCXB encodes the same JSON values as ordinary CBOR, prefixed with self-described-CBOR tag 55799 and compressed with gzip. A number that CBOR cannot hold exactly is refused; save that file as IFCX. This follows the generic IFCX CBOR/gzip transport used by [Open BIM Studio's reference writer](https://github.com/OpenAEC-Foundation/open-bim-studio/blob/main/spikes/dynlex-bim-slice/overlay/examples/bim-slice/bim_ifcx_binary.dl). It uses no string-reference or decimal tags. IFCXB encodings vary between applications; this transport is separate from IFCCAD's experimental typed-CBOR/Zstd format.

Use **File → Open IFCX** to reopen these IFCX/IFCXB files in Paint Studio; check the details and choose **Open**. Files opened from the desktop (a double-click) open at once. The reader accepts at most one raster and one drawing, checks PNG dimensions against metadata, and bounds compressed and decompressed input to 128 MB. A photo is in the file twice, in the PNG and as an object. Canvas/image limits also apply.
