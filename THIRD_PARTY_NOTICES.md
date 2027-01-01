# Third-party notices

The design tokens, components stylesheet and fonts in `src/openaec/` are copied unchanged from [OpenAEC-Foundation/OpenAEC-Blueprint](https://github.com/OpenAEC-Foundation/OpenAEC-Blueprint) `web/`, at the revision recorded in `src/openaec/blueprint.lock.json`, under Creative Commons Attribution-ShareAlike 4.0 (`src/openaec/LICENSE`). Copyright OpenAEC Foundation and contributors. `pnpm sync:blueprint` refreshes them; `pnpm check:blueprint` verifies them.

The SuperCloud host contract in `src/supercloud/host.ts` follows OpenAEC-Blueprint `docs/supercloud-koppeling.md` and the types of its Tauri + React project template (`style-book/project-templates/Tauri+React`), under Creative Commons Attribution-ShareAlike 4.0. Copyright OpenAEC Foundation and contributors.

OpenAEC brand assets, `src/components/ribbon/Ribbon.css`, `RibbonGroup.tsx` and `RibbonTab.tsx` were copied/adapted from [OpenAEC-Foundation/OpenAEC-style-book](https://github.com/OpenAEC-Foundation/OpenAEC-style-book), revision `dfdcd415b26604081b1699560621d3e9ae7ea6bf`, under Creative Commons Attribution-ShareAlike 4.0. The style book is archived; the ribbon now takes all its colours from the OpenAEC-Blueprint tokens. Copyright OpenAEC Foundation and contributors. Full license: `public/brand/LICENSE`. Generated application icons derive from the OpenAEC symbol and retain that license. Changes adapt the template shell and ribbon to a Paint editor and remove unrelated modules.

Inter, Inter AEC, Space Grotesk, JetBrains Mono, Noto Sans and Noto Sans Symbols are bundled from OpenAEC-Blueprint under the SIL Open Font License 1.1; the licences are in `public/licenses/*-OFL.txt`. Lucide icons are ISC licensed. React is MIT licensed. MCP TypeScript SDK is Apache-2.0 licensed. Zod and napi-rs/canvas are MIT licensed. ImageMagick WASM is Apache-2.0 licensed, with its bundled ImageMagick/delegate notices retained in `public/licenses/ImageMagick-WASM-NOTICE.txt` and `ImageMagick-WASM-LICENSE.txt`. cborg is Apache-2.0 licensed, copyright 2020 Rod Vagg; its notice is bundled in `public/licenses/cborg-LICENSE.txt`. html2canvas 1.4.1 (used by `src/openaec-kit/agent.ts` for a picture of the window) is MIT licensed, copyright 2012 Niklas von Hertzen; its license is in `node_modules/html2canvas/LICENSE`, and its dependencies css-line-break, text-segmentation, utrie and base64-arraybuffer are MIT licensed too. fflate 0.8.4 (which packs and unpacks `.ifcxb` in `paint-cli`, and in the app where the browser has no CompressionStream) is MIT licensed, copyright Arjun Barrett; its license is in `public/licenses/fflate-LICENSE.txt` and in full below, under "The engine of paint-cli". esbuild only bundles the module of `paint-cli` while building and is not shipped. Full dependency licenses are retained in installed npm packages; see the lockfile for exact dependency versions.

New Paint editor, shared document model, API, MCP and build/signing scripts are MIT licensed. The source repository's MIT license does not relicense OpenAEC assets or template-derived files.

## Shared OpenAEC code from OpenAEC-Blueprint

Paint takes shared OpenAEC code from [OpenAEC-Foundation/OpenAEC-Blueprint](https://github.com/OpenAEC-Foundation/OpenAEC-Blueprint) with the Blueprint's `scripts/take_over.py`, at commit `3b0e1762e8eec90c4531da525edcacac1765e301` (recorded in `openaec/taken-over.json`), and does not change those files here. Copyright OpenAEC Foundation and contributors. The Blueprint's README says that its UI library falls under LGPL-3.0-only and the rest of the repository under CC BY-SA 4.0; the `Cargo.toml` of each crate below says LGPL-3.0-only. The README and the crates' `Cargo.toml` differ ([OpenAEC-Blueprint#161](https://github.com/OpenAEC-Foundation/OpenAEC-Blueprint/issues/161)); until that is settled, this notice follows the source of each file:

- **LGPL-3.0-only, as the `Cargo.toml` of the crate says:** `openaec/crates/openaec-command`, `openaec/crates/openaec-file` and `openaec/crates/openaec-session` (desktop app), and `openaec/crates/openaec-huisstijl` and `openaec/crates/openaec-account` (see the next section). `openaec/check/shared.ifcx` is a test file of the crate `openaec-ifcx`, also LGPL-3.0-only. `src/openaec-kit/openaec-file.wasm` is the crate `openaec-file` compiled to WebAssembly (`src/openaec-kit/file.ts`), so it falls under the licence of that crate. `openaec-file` uses `ifcx-save` from [OpenAEC-Foundation/ifcx](https://github.com/OpenAEC-Foundation/ifcx).
- **LGPL-3.0-only, as the README says of the UI library:** `src-tauri/src/openaec_update_core.rs`, copied from `crates/openaec-ui/src/design/update_core.rs`.
- **CC BY-SA 4.0, as the README says of the rest of the repository:** the rest of `src/openaec-kit/` (from the Blueprint's kit, `kit/shared/openaec-kit` and `kit/shared/react`), `openaec/check/check_buttons.py`, `check_tool.py` and `check_ifcx_lossless.py`, `openaec/GIDS.md` (from `docs/voor-agents.md`), `src-tauri/openaec_bundle.rs`, and `src-tauri/src/openaec_agent.rs` and `openaec_update.rs`. Attribution: OpenAEC Foundation, [OpenAEC-Blueprint](https://github.com/OpenAEC-Foundation/OpenAEC-Blueprint); licence: [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/), full text in `src/openaec/LICENSE`.
- `src-tauri/src/tool.rs` and `src-tauri/src/bin/paint-cli.rs` were started from the Blueprint's templates `kit/start/rust/tool.rs` and `kit/start/rust/cli.rs` (CC BY-SA 4.0), and are Paint's own to fill in.

## The house style of the company

`openaec/crates/openaec-huisstijl` (desktop app) is shared OpenAEC code from [OpenAEC-Blueprint](https://github.com/OpenAEC-Foundation/OpenAEC-Blueprint), under LGPL-3.0-only, copied unchanged; the commit is in `openaec/taken-over.json`. The fonts in its `openaec/fonts` (Inter, Space Grotesk, JetBrains Mono) are vendored with the crate, under the SIL Open Font License 1.1, as above. They belong to its house style maker, which Paint does not use, so they are not linked into the desktop program. Its Rust dependencies (serde_yaml, ureq with rustls and webpki-roots) keep their own licenses; `src-tauri/Cargo.lock` has the exact versions.

`openaec/crates/openaec-account` (desktop app) signs in with the OpenAEC account, to fetch that house style from a SuperCloud environment. It is from the same repository and commit, also under LGPL-3.0-only and copied unchanged. Its Rust dependencies keep their own licenses: keyring (MIT or Apache-2.0; the credential store of the operating system, on Linux through dbus-secret-service and dbus, both MIT or Apache-2.0, and the system library libdbus-1), ureq, urlencoding, sha2, rand and base64. Paint opens the sign-in page with `open` (MIT).

## The engine of paint-cli

`paint-cli`, the command line, MCP server and API next to the desktop app, runs `src/module` in V8, through the Rust crate `v8` 158.1.0 ([denoland/rusty_v8](https://github.com/denoland/rusty_v8)) with its prebuilt library, and the ICU data of the crate `deno_core_icudata` 0.78.0. The app itself does not contain them. `src-tauri/Cargo.lock` has the exact versions.

- **V8**, BSD-3-Clause, from the file `LICENSE.v8` of V8 in rusty_v8 158.1.0:

    Copyright 2006-2011, the V8 project authors. All rights reserved.
    Redistribution and use in source and binary forms, with or without
    modification, are permitted provided that the following conditions are
    met:

        * Redistributions of source code must retain the above copyright
          notice, this list of conditions and the following disclaimer.
        * Redistributions in binary form must reproduce the above
          copyright notice, this list of conditions and the following
          disclaimer in the documentation and/or other materials provided
          with the distribution.
        * Neither the name of Google Inc. nor the names of its
          contributors may be used to endorse or promote products derived
          from this software without specific prior written permission.

    THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
    "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
    LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
    A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
    OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
    SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
    LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
    DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
    THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
    (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
    OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

- **rusty_v8** (the crate `v8`) and **deno_core_icudata**, MIT:

    MIT License

    Copyright (c) 2018-2019 the Deno authors

    Permission is hereby granted, free of charge, to any person obtaining a copy
    of this software and associated documentation files (the "Software"), to deal
    in the Software without restriction, including without limitation the rights
    to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
    copies of the Software, and to permit persons to whom the Software is
    furnished to do so, subject to the following conditions:

    The above copyright notice and this permission notice shall be included in all
    copies or substantial portions of the Software.

    THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
    IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
    FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
    AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
    LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
    OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
    SOFTWARE.

- **ICU** and its data (`icudtl.dat` in `deno_core_icudata`), Unicode License v3 (`Unicode-3.0`), from ICU 78.1:

    UNICODE LICENSE V3

    COPYRIGHT AND PERMISSION NOTICE

    Copyright © 2016-2025 Unicode, Inc.

    NOTICE TO USER: Carefully read the following legal agreement. BY
    DOWNLOADING, INSTALLING, COPYING OR OTHERWISE USING DATA FILES, AND/OR
    SOFTWARE, YOU UNEQUIVOCALLY ACCEPT, AND AGREE TO BE BOUND BY, ALL OF THE
    TERMS AND CONDITIONS OF THIS AGREEMENT. IF YOU DO NOT AGREE, DO NOT
    DOWNLOAD, INSTALL, COPY, DISTRIBUTE OR USE THE DATA FILES OR SOFTWARE.

    Permission is hereby granted, free of charge, to any person obtaining a
    copy of data files and any associated documentation (the "Data Files") or
    software and any associated documentation (the "Software") to deal in the
    Data Files or Software without restriction, including without limitation
    the rights to use, copy, modify, merge, publish, distribute, and/or sell
    copies of the Data Files or Software, and to permit persons to whom the
    Data Files or Software are furnished to do so, provided that either (a)
    this copyright and permission notice appear with all copies of the Data
    Files or Software, or (b) this copyright and permission notice appear in
    associated Documentation.

    THE DATA FILES AND SOFTWARE ARE PROVIDED "AS IS", WITHOUT WARRANTY OF ANY
    KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
    MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT OF
    THIRD PARTY RIGHTS.

    IN NO EVENT SHALL THE COPYRIGHT HOLDER OR HOLDERS INCLUDED IN THIS NOTICE
    BE LIABLE FOR ANY CLAIM, OR ANY SPECIAL INDIRECT OR CONSEQUENTIAL DAMAGES,
    OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS,
    WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION,
    ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THE DATA
    FILES OR SOFTWARE.

    Except as contained in this notice, the name of a copyright holder shall
    not be used in advertising or otherwise to promote the sale, use or other
    dealings in these Data Files or Software without prior written
    authorization of the copyright holder.

- Compiled into the prebuilt V8 library, each under its own license: Abseil (Apache-2.0), Highway (Apache-2.0 or BSD-3-Clause), libc++, libc++abi, libunwind and LLVM libc (Apache-2.0 with LLVM exception), fast_float (Apache-2.0, MIT or BSL-1.0), simdutf (Apache-2.0 or MIT), Dragonbox (Apache-2.0 with LLVM exception or BSL-1.0), FP16 (MIT) and PartitionAlloc of Chromium (BSD-3-Clause, the V8 authors' terms above).

The program without a window (`paint-cli`) also contains CanvasKit (`canvaskit-wasm` 0.42.0, Skia compiled to WebAssembly), copyright (c) 2011 Google Inc., under the BSD 3-Clause License: `public/licenses/CanvasKit-LICENSE.txt`. It contains the fonts Liberation Sans, Liberation Serif and Liberation Mono 2.1.5 (regular and bold), digitized data copyright (c) 2010 Google Corporation with Reserved Font Arimo, Tinos and Cousine, copyright (c) 2012 Red Hat, Inc. with Reserved Font Name Liberation, under the SIL Open Font License 1.1: `public/licenses/Liberation-OFL.txt`. The font files are unchanged and packed with gzip. The web app contains neither CanvasKit nor the Liberation fonts. The desktop app installs both license files next to this one.

That `canvaskit.wasm` (`bin/full`, built by Skia's `modules/canvaskit/compile.sh release` at Skia commit `66108990f8f6edbfe9650d7023b5cf1154d71910`, the one of 0.42.0) has these libraries compiled in, each under its own license. Their license texts, unchanged and from the revisions in Skia's `DEPS` at that commit, are in `public/licenses/CanvasKit-THIRD-PARTY.txt`, which the desktop app installs next to this one.

- **FreeType** 2.14.2, under the FreeType License (FTL), with its gzip module under the zlib license and `fthash.c` under an MIT-style notice (copyright 2000 Computing Research Labs, New Mexico State University; 2001-2015 Francesco Zappa Nardelli). As the FTL asks: Portions of this software are copyright © 2026 The FreeType Project (https://freetype.org). All rights reserved.
- **HarfBuzz** 13.1.0, under the "Old MIT" license; copyright Google, Inc., Behdad Esfahbod, Red Hat, Inc. and the others in its `COPYING`.
- **ICU** 78.2 with its data, under the Unicode License v3 (its text is above, under V8) and, for the word-break dictionaries in its data, the notices in ICU's `LICENSE`.
- **libjpeg-turbo** 3.1.0, under the IJG License and the Modified (3-clause) BSD License; copyright 2009-2024 D. R. Commander, 2015 Viktor Szathmáry. This software is based in part on the work of the Independent JPEG Group.
- **libpng** 1.6.56, under the PNG Reference Library License version 2 and the libpng license; copyright 1995-2026 The PNG Reference Library Authors, 2018-2026 Cosmin Truta, 2000-2002, 2004, 2006-2018 Glenn Randers-Pehrson, 1996-1997 Andreas Dilger, 1995-1996 Guy Eric Schalnat, Group 42, Inc.
- **libwebp** 1.4.0, under the BSD 3-Clause License, with its patent grant; copyright 2010 Google Inc.
- **Wuffs** 0.3, which reads GIF, under the Apache License 2.0.
- **zlib** 1.3.0.1 of Chromium, under the zlib license; copyright 1995-2022 Jean-loup Gailly and Mark Adler.
- **Brotli**, which reads WOFF2 fonts in FreeType, MIT; copyright 2009, 2010, 2013-2016 the Brotli Authors.
- The font **Noto Mono** (Regular), copyright 2007 Google Inc., under the SIL Open Font License 1.1 (the same license as in `public/licenses/Liberation-OFL.txt`).
- From **Emscripten** 4.0.7, which compiled it: its runtime (MIT, or the University of Illinois/NCSA Open Source License) and musl libc (MIT; copyright 2005-2020 Rich Felker, et al.), with their texts in the same file; and libc++, libc++abi and compiler-rt (Apache-2.0 with LLVM exception).

- **fflate** 0.8.4, MIT, from its `LICENSE`:

    MIT License

    Copyright (c) 2026 Arjun Barrett

    Permission is hereby granted, free of charge, to any person obtaining a copy
    of this software and associated documentation files (the "Software"), to deal
    in the Software without restriction, including without limitation the rights
    to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
    copies of the Software, and to permit persons to whom the Software is
    furnished to do so, subject to the following conditions:

    The above copyright notice and this permission notice shall be included in all
    copies or substantial portions of the Software.

    THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
    IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
    FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
    AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
    LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
    OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
    SOFTWARE.

## License texts

The full texts of the GNU Lesser General Public License 3.0 and the GNU General Public License 3.0, which LGPL-3.0 builds on, are in `openaec/LICENSE-LGPL-3.0` and `openaec/LICENSE-GPL-3.0`, unchanged from the Free Software Foundation. The desktop app installs them, with this file, in the `licenses` folder of its resources.
