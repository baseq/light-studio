# Bundled assets

## HDRI environments (`public/hdri/`)

All three are 1k (1024 x 512) Radiance `.hdr` files from [Poly Haven](https://polyhaven.com), downloaded on 2026-11-12 from
`https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/<asset>_1k.hdr` and checked against the MD5 the Poly Haven API lists. Each asset's page
declares its licence in its structured data as `https://creativecommons.org/publicdomain/zero/1.0/` ("CC0 1.0 Universal - public domain
dedication, no attribution required"), and https://polyhaven.com/license states that all assets on the site are CC0. Files are used unmodified.

| Name in app | Poly Haven asset | Page | Author | Licence | Downloaded |
| --- | --- | --- | --- | --- | --- |
| `interior` | Small Empty Room 1 | https://polyhaven.com/a/small_empty_room_1 | Sergej Majboroda | CC0 1.0 | 2026-11-12 |
| `overcast` | Kloofendal Overcast (Pure Sky) | https://polyhaven.com/a/kloofendal_overcast_puresky | Greg Zaal | CC0 1.0 | 2026-11-12 |
| `sunny` | Kloofendal 48d Partly Cloudy (Pure Sky) | https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky | Greg Zaal (original), Jarod Guest (sky edit) | CC0 1.0 | 2026-11-12 |

`public/hdri/manifest.json` lists them (name, label, file and the illuminance a scene gets when the sky is first chosen). The app measures each image's own
horizontal illuminance when it loads it, so the manifest holds no photometric value. Each file is under 2 MiB, Workbox's default limit for precaching.

## UI font: Geist (bundled into `dist/assets/` by the build)

- **What:** the Geist variable font (weights 100 to 900, upright), the five `wght-normal` WOFF2 subsets: `geist-latin-wght-normal.woff2`,
  `geist-latin-ext-wght-normal.woff2`, `geist-cyrillic-wght-normal.woff2`, `geist-cyrillic-ext-wght-normal.woff2` and
  `geist-vietnamese-wght-normal.woff2`. `src/index.css` imports `@fontsource-variable/geist` (its `index.css`, the upright `wght` faces), and the
  build copies those files into `dist/assets/` with a content hash; the latin file is also preloaded from `index.html`.
- **From:** the npm package `@fontsource-variable/geist` 5.3.0 (`node_modules/@fontsource-variable/geist/files/`). Its `metadata.json` names the
  upstream source as https://github.com/google/fonts and the authors as The Geist Project Authors (https://github.com/vercel/geist-font).
- **Licence:** SIL Open Font License, Version 1.1, as stated in the package's `LICENSE` file ("This Font Software is licensed under the SIL Open
  Font License, Version 1.1", copyright 2024 The Geist Project Authors) and in its `package.json` (`"license": "OFL-1.1"`). Condition 2 of that
  licence allows the font to be bundled with software "provided that each copy contains the above copyright notice and this license", as a
  stand-alone text file or in metadata the user can easily view. The licence text ships as a stand-alone file:
  [public/licenses/geist-font-OFL-1.1.txt](public/licenses/geist-font-OFL-1.1.txt), served at `/licenses/geist-font-OFL-1.1.txt`, a byte-identical copy
  of the package's `LICENSE` file (copied from `node_modules/@fontsource-variable/geist/LICENSE`, version 5.3.0, on 2026-11-12; a unit test,
  `src/engine/assets/licenses.test.ts`, checks that the two stay identical).
- **Date:** installed with the app's dependencies on 2026-11-11 (the package version is pinned exactly in `package.json`).

## Draco mesh decoder (`public/draco/`)

- **What:** Google's Draco 3D decoder, used by three.js's `DRACOLoader` to read Draco-compressed glTF meshes: `draco_decoder.wasm`
  (WebAssembly decoder), `draco_wasm_wrapper.js` (its JavaScript wrapper) and `draco_decoder.js` (the pure-JavaScript fallback). The default
  builds, not the `gltf/` variants.
- **From:** the npm package `three` 0.187.0, `node_modules/three/examples/jsm/libs/draco/`, copied unmodified by `npm run copy-decoders`
  (`scripts/copy-decoders.mjs`, run on every install, so the copy always matches the installed `three`). The committed files are byte-identical
  to that version's (checked with `cmp` on 2026-11-12). Upstream: https://github.com/google/draco.
- **Licence:** Apache License 2.0, as stated in the "License" section of `node_modules/three/examples/jsm/libs/draco/README.md`, which links to
  https://github.com/google/draco/blob/master/LICENSE. The package itself does not include the Apache licence text or a NOTICE file for these
  binaries (`three`'s own `package.json` licence, MIT, covers three.js, not these files), so the text comes from the upstream repository.
- **Licence text:** [public/licenses/draco-decoder-LICENSE.txt](public/licenses/draco-decoder-LICENSE.txt), served at `/licenses/draco-decoder-LICENSE.txt`,
  the repository's `LICENSE` file unmodified, downloaded on 2026-11-12 from https://raw.githubusercontent.com/google/draco/main/LICENSE (branch `main`
  at commit `7a6e14fceaff56119ffc79aadb116c2f06496548`). Its terms are the Apache License 2.0 text (identical, but for one leading blank line, to
  https://www.apache.org/licenses/LICENSE-2.0.txt up to "END OF TERMS AND CONDITIONS"); after the appendix the file also carries the licences of
  two files in the repository's documentation folder (MIT and Unlicense), which are not part of the decoder. The repository has no NOTICE file.
- **Date:** first committed on 2026-11-11 (commit `da1bc01`), from `three` 0.187.0.

## Basis Universal transcoder (`public/basis/`)

- **What:** Binomial's Basis Universal transcoder, used by three.js's `KTX2Loader` to turn KTX2 / Basis textures in glTF files into a
  GPU format: `basis_transcoder.wasm` (WebAssembly transcoder) and `basis_transcoder.js` (its JavaScript wrapper).
- **From:** the npm package `three` 0.187.0, `node_modules/three/examples/jsm/libs/basis/`, copied unmodified by `npm run copy-decoders`, as
  for Draco (byte-identical, checked with `cmp` on 2026-11-12). Upstream: https://github.com/BinomialLLC/basis_universal.
- **Licence:** Apache License 2.0, as stated in the "License" section of `node_modules/three/examples/jsm/libs/basis/README.md`, which links to
  https://github.com/BinomialLLC/basis_universal/blob/master/LICENSE. As for Draco, the package carries no licence text or NOTICE file for these
  binaries, so both come from the upstream repository.
- **Licence text and NOTICE:** [public/licenses/basis-universal-transcoder-LICENSE.txt](public/licenses/basis-universal-transcoder-LICENSE.txt) and
  [public/licenses/basis-universal-transcoder-NOTICE.txt](public/licenses/basis-universal-transcoder-NOTICE.txt), served under `/licenses/`, the
  repository's `LICENSE` and `NOTICE` files unmodified, downloaded on 2026-11-12 from
  https://raw.githubusercontent.com/BinomialLLC/basis_universal/master/LICENSE and
  https://raw.githubusercontent.com/BinomialLLC/basis_universal/master/NOTICE (branch `master` at commit `073eb6a0a34a23d77e75e54f41dcd9653a52da83`).
  The licence is the Apache License 2.0 text (identical, but for one leading blank line, to https://www.apache.org/licenses/LICENSE-2.0.txt up to
  "END OF TERMS AND CONDITIONS"), with Binomial's filled-in appendix. The NOTICE asks redistributions to carry its attribution notices (Apache
  License 2.0, section 4(d)).
- **Zstandard (inside the transcoder):** three's transcoder build contains the Zstandard decoder. Evidence:
  - Loaded in Node (2026-11-12), `basis_transcoder.wasm` reports `transcoderSupportsKTX2Zstd()` as `true`.
  - basis_universal's `webgl/transcoder/CMakeLists.txt` (inspected at commit `073eb6a0a34a23d77e75e54f41dcd9653a52da83`, fetched 2026-11-12 from
    https://raw.githubusercontent.com/BinomialLLC/basis_universal/073eb6a0a34a23d77e75e54f41dcd9653a52da83/webgl/transcoder/CMakeLists.txt) has
    `option(KTX2_ZSTANDARD ... TRUE)` (line 11) and, when it is on, adds `../../zstd/zstddeclib.c` to the build and defines
    `BASISD_SUPPORT_KTX2_ZSTD=1` (lines 40-44).
  - `zstd/zstddeclib.c` at the same commit (fetched 2026-11-12 from
    https://raw.githubusercontent.com/BinomialLLC/basis_universal/073eb6a0a34a23d77e75e54f41dcd9653a52da83/zstd/zstddeclib.c) is Zstandard 1.5.7
    (`ZSTD_VERSION_MAJOR/MINOR/RELEASE` 1, 5, 7). Every one of its 30 copyright headers names Meta Platforms: 29 read "Copyright (c) Meta
    Platforms, Inc. and affiliates." and one, the inlined xxHash, reads "Copyright (c) Yann Collet - Meta Platforms, Inc". Each says the code is
    licensed under the BSD-style licence in Zstandard's `LICENSE` file, or GPLv2, at the user's option; it is used here under BSD.
  - Which basis_universal commit three 0.187.0's transcoder was built from cannot be determined: neither three's
    `examples/jsm/libs/basis/README.md` nor the two files name a commit or version. The commit above is the one inspected.

  Zstandard's BSD-3-Clause licence requires binary redistributions to reproduce its copyright notice and conditions. Two texts ship:
  - [public/licenses/zstd-BSD-3-Clause.txt](public/licenses/zstd-BSD-3-Clause.txt), served at `/licenses/zstd-BSD-3-Clause.txt`: Zstandard's own
    `LICENSE`, unmodified, with the Meta Platforms notice that the decoder's source carries. Downloaded on 2026-11-12 from
    https://raw.githubusercontent.com/facebook/zstd/v1.5.7/LICENSE (tag `v1.5.7`, commit `f8745da6ff1ad1e7bab384bd1f9d742439278e99`), the version
    vendored at the commit inspected.
  - [public/licenses/basis-universal-zstd-BSD-3-Clause.txt](public/licenses/basis-universal-zstd-BSD-3-Clause.txt), served at
    `/licenses/basis-universal-zstd-BSD-3-Clause.txt`: basis_universal's `LICENSES/BSD-3-clause.txt`, unmodified, downloaded on 2026-11-12 from
    https://raw.githubusercontent.com/BinomialLLC/basis_universal/master/LICENSES/BSD-3-clause.txt (branch `master` at commit
    `073eb6a0a34a23d77e75e54f41dcd9653a52da83`). It is the notice basis_universal itself distributes for its `zstd` directory ("Copyright (c)
    2016-present, Facebook, Inc."; its `.reuse/dep5` lists `zstd/*` the same way). It also carries the BSD texts of TinyEXR and OpenEXR, which
    are encoder-only (`encoder/3rdparty/`).
- **Other third-party code in basis_universal:** its README says "The transcoder utilizes no 3rd party libraries or dependencies, other
  than Zstd". The rest of its `LICENSES/` folder and `.reuse/dep5` covers encoder-only code: TinyEXR and OpenEXR (BSD-3-Clause), QOI and
  tiny_dds (MIT, `LICENSES/MIT.txt`), Wuffs and the OpenCL headers (Apache 2.0). By that statement none of it is in the transcoder, so their
  texts are not shipped; this was not checked against the binary beyond the Zstandard probe above.
- **Date:** first committed on 2026-11-11 (commit `da1bc01`), from `three` 0.187.0.

The build would also emit hashed copies of both decoders into `dist/assets/` (three's loaders name their defaults with
`new URL(..., import.meta.url)`); `vite.config.ts` drops them, so only the copies above are shipped and precached.

## Licence texts (`public/licenses/`)

The licence texts above are plain-text files served from the app's origin under `/licenses/`. They are not precached (the service worker's
patterns do not include `.txt`): they are for reading, not needed offline.
