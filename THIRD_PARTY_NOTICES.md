# Third-party notices

The design tokens, components stylesheet and fonts in `src/openaec/` are copied unchanged from [OpenAEC-Foundation/OpenAEC-Blueprint](https://github.com/OpenAEC-Foundation/OpenAEC-Blueprint) `web/`, at the revision recorded in `src/openaec/blueprint.lock.json`, under Creative Commons Attribution-ShareAlike 4.0 (`src/openaec/LICENSE`). Copyright OpenAEC Foundation and contributors. `pnpm sync:blueprint` refreshes them; `pnpm check:blueprint` verifies them.

The SuperCloud host contract in `src/supercloud/host.ts` follows OpenAEC-Blueprint `docs/supercloud-koppeling.md` and the types of its Tauri + React project template (`style-book/project-templates/Tauri+React`), under Creative Commons Attribution-ShareAlike 4.0. Copyright OpenAEC Foundation and contributors.

OpenAEC brand assets, `src/components/ribbon/Ribbon.css`, `RibbonGroup.tsx` and `RibbonTab.tsx` were copied/adapted from [OpenAEC-Foundation/OpenAEC-style-book](https://github.com/OpenAEC-Foundation/OpenAEC-style-book), revision `dfdcd415b26604081b1699560621d3e9ae7ea6bf`, under Creative Commons Attribution-ShareAlike 4.0. The style book is archived; the ribbon now takes all its colours from the OpenAEC-Blueprint tokens. Copyright OpenAEC Foundation and contributors. Full license: `public/brand/LICENSE`. Generated application icons derive from the OpenAEC symbol and retain that license. Changes adapt the template shell and ribbon to a Paint editor and remove unrelated modules.

Inter, Inter AEC, Space Grotesk, JetBrains Mono, Noto Sans and Noto Sans Symbols are bundled from OpenAEC-Blueprint under the SIL Open Font License 1.1; the licences are in `public/licenses/*-OFL.txt`. Lucide icons are ISC licensed. React is MIT licensed. MCP TypeScript SDK is Apache-2.0 licensed. Zod and napi-rs/canvas are MIT licensed. ImageMagick WASM is Apache-2.0 licensed, with its bundled ImageMagick/delegate notices retained in `public/licenses/ImageMagick-WASM-NOTICE.txt` and `ImageMagick-WASM-LICENSE.txt`. cborg is Apache-2.0 licensed, copyright 2020 Rod Vagg; its notice is bundled in `public/licenses/cborg-LICENSE.txt`. html2canvas 1.4.1 (used by `src/openaec-kit/agent.ts` for a picture of the window) is MIT licensed, copyright 2012 Niklas von Hertzen; its license is in `node_modules/html2canvas/LICENSE`, and its dependencies css-line-break, text-segmentation, utrie and base64-arraybuffer are MIT licensed too. Full dependency licenses are retained in installed npm packages; see the lockfile for exact dependency versions.

New Paint editor, shared document model, API, MCP and build/signing scripts are MIT licensed. The source repository's MIT license does not relicense OpenAEC assets or template-derived files.

## Saving IFCX without loss

`openaec/crates/openaec-file`, `openaec/crates/openaec-command` and `openaec/crates/openaec-session` (desktop app), `src/openaec-kit` (every version), and `src-tauri/openaec_bundle.rs`, `src-tauri/src/openaec_agent.rs`, `openaec_update.rs` and `openaec_update_core.rs` (desktop app) are shared OpenAEC code from [OpenAEC-Blueprint](https://github.com/OpenAEC-Foundation/OpenAEC-Blueprint), under LGPL-3.0-only, copied unchanged by its `scripts/take_over.py`. They contain `ifcx-save` from [OpenAEC-Foundation/ifcx](https://github.com/OpenAEC-Foundation/ifcx). The commit is in `openaec/taken-over.json`. `src-tauri/src/tool.rs` and `src-tauri/src/bin/paint-cli.rs` started from the templates of the same script and are Paint's own to fill in.

## The house style of the company

`openaec/crates/openaec-huisstijl` (desktop app) is shared OpenAEC code from [OpenAEC-Blueprint](https://github.com/OpenAEC-Foundation/OpenAEC-Blueprint), under LGPL-3.0-only, copied unchanged; the commit is in `openaec/taken-over.json`. The fonts in its `openaec/fonts` (Inter, Space Grotesk, JetBrains Mono) are vendored with the crate, under the SIL Open Font License 1.1, as above. They belong to its house style maker, which Paint does not use, so they are not linked into the desktop program. Its Rust dependencies (serde_yaml, ureq with rustls and webpki-roots) keep their own licenses; `src-tauri/Cargo.lock` has the exact versions.

## License texts

The full texts of the GNU Lesser General Public License 3.0 and the GNU General Public License 3.0, which LGPL-3.0 builds on, are in `openaec/LICENSE-LGPL-3.0` and `openaec/LICENSE-GPL-3.0`, unchanged from the Free Software Foundation. The desktop app installs them, with this file, in the `licenses` folder of its resources.
