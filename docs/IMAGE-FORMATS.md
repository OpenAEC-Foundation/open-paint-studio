# Image formats, vectors and limits

## Opening files

The Open dialog accepts any extension so it does not hide less common image formats. Recognizing a file depends on its actual encoding and the bundled decoder, not just its extension.

Common browser formats (PNG, JPEG/JFIF, WebP, GIF, BMP, SVG, AVIF, ICO) try the native browser decoder first. Other formats use a bundled ImageMagick WebAssembly worker. Everything stays on the device; the API is not needed for image import. The first extended-format import loads and compiles the local decoder, which can take a few seconds.

The extended decoder includes TIFF, PSD, HEIC/HEIF, JPEG 2000, JPEG XL, TGA, EXR, PNM variants and camera RAW readers such as DNG, CR2 and NEF. The **File → Supported formats** list reports the installed decoder's reading capabilities. Individual format variants, compression methods, corrupt files or missing delegates can still fail; the app reports that error. This is broad image support, not a guarantee for every file format ever made. PDF/PostScript/document import is not advertised.

Verified with generated fixtures: PNG, JPEG, WebP, BMP, TIFF, GIF, PSD, ICO, TGA, AVIF and JPEG 2000. Browser integration tests also open TIFF and SVG. HEIC was additionally checked against the public [libheif example](https://github.com/strukturag/libheif/blob/master/examples/example.heic). Camera RAW variants are decoder capabilities, not independently tested camera models.

- Animated or multipage files open as a single image (first frame/page); animation and layer structures are not imported.
- Imported SVG and PSD images are rasterized. The vector-retention option applies to objects drawn/edited in Paint Studio.
- Up to 64 MB input, with a 64-megapixel source limit. The working canvas is scaled proportionally to at most 4096 px per side and 8 megapixels total. Very large files may also hit the decoder's memory/time limits.
- The working image uses 8-bit RGBA; HDR/deep-color/channel structures are not retained.
- Embedded project images use PNG and retain alpha. JPEG export composites transparent regions onto white; PNG/WebP retain alpha.

### Without a window

The program without a window (`paint-cli`, issue #22) has no browser to draw with. It carries CanvasKit, which is Skia, the library that Chrome draws with, and starts it when a command needs pixels or the width of a text. Shapes, strokes, erasers and fills are the same pixels as in Chrome. There are two differences:

- **Fonts.** The app draws text with the fonts of the computer. The program always has Liberation Sans, Serif and Mono, whose letters are as wide as those of Arial, Times New Roman and Courier New, so a text can look slightly different from the app. The same drawing gives the same picture on every computer. Characters that Liberation does not have, such as emoji and Chinese, are drawn as an empty box.
- **Formats.** It opens PNG, JPEG, WebP, GIF and BMP, with the limits and the camera orientation above. Other formats need the app. A file that is damaged or cut off is refused; the app sometimes shows the part that is there.

## Vector retention

**Keep vector objects** is on by default. Shapes, brush paths and text remain separate operations while editing and in the local draft. Choose **Select objects (V)** to move an object, pull a corner, a side or the end of a line to change it (rectangles and ellipses keep their line thickness), or apply color/size/style from Properties. Delete removes the selected object. Choose Text and click existing text to edit its content directly on the canvas. Ctrl+Enter applies text.

Rotate, mirror and resize compose affine transforms with the objects, preserving geometry and text. Crop removes what lies outside the new canvas: images are cut, and an object of which nothing is visible any more goes. A shape or text that is partly visible stays whole and editable, with its fill, so its hidden part is still in an SVG or IFCX file. Turning vector retention off flattens the current image; subsequent drawing stays rasterized. Undo restores the previous document state.

Brightness/contrast/saturation and other color filters change the colors of every object and of the background; shapes and text stay editable. Flood fill records the pixels it covers when you make it: it lies below text and outlines, belongs to the smallest object that encloses it, and moves, resizes and goes with that object. Filling the same place again replaces the fill. An object that is dragged lies on top of what it is put down on; what stood in it stays on it. A fill between loose lines is an object of its own. An SVG holds a fill as an image between the vectors. Erasing is represented with SVG masks. Save/Ctrl+S writes the editable drawing in IFCX. Local drafts retain it too: every tab has its own, and reopening the app brings the tabs back. A second window has tabs of its own, and a window that starts takes over the tabs of windows that were closed; session undo/redo snapshots are not serialized.

## Workspace

Image and view shortcuts are on Home. Focus mode (button above the canvas, or F11) hides the ribbon and properties to enlarge the drawing area. The Fit button follows the available workspace; zoom controls remain in the status bar. The properties panel can also be toggled independently from Home.
