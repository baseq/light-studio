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
  stand-alone text file or in metadata the user can easily view. The build does not yet ship the licence text beside the font files, and whether
  the WOFF2 files' own metadata carries it has not been checked: this is open.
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
  binaries (`three`'s own `package.json` licence, MIT, covers three.js, not these files), so the licence could be confirmed only from that README
  statement, not from a licence file in the package.
- **Date:** first committed on 2026-11-11 (commit `da1bc01`), from `three` 0.187.0.

## Basis Universal transcoder (`public/basis/`)

- **What:** Binomial's Basis Universal transcoder, used by three.js's `KTX2Loader` to turn KTX2 / Basis textures in glTF files into a
  GPU format: `basis_transcoder.wasm` (WebAssembly transcoder) and `basis_transcoder.js` (its JavaScript wrapper).
- **From:** the npm package `three` 0.187.0, `node_modules/three/examples/jsm/libs/basis/`, copied unmodified by `npm run copy-decoders`, as
  for Draco (byte-identical, checked with `cmp` on 2026-11-12). Upstream: https://github.com/BinomialLLC/basis_universal.
- **Licence:** Apache License 2.0, as stated in the "License" section of `node_modules/three/examples/jsm/libs/basis/README.md`, which links to
  https://github.com/BinomialLLC/basis_universal/blob/master/LICENSE. As for Draco, the package carries no licence text or NOTICE file for these
  binaries: the licence is confirmed only from that README statement.
- **Date:** first committed on 2026-11-11 (commit `da1bc01`), from `three` 0.187.0.

The build would also emit hashed copies of both decoders into `dist/assets/` (three's loaders name their defaults with
`new URL(..., import.meta.url)`); `vite.config.ts` drops them, so only the copies above are shipped and precached.
