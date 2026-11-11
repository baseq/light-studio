# Model fixtures

`cube.glb` (a 1 m cube), `cube-draco.glb` (the same cube, Draco-compressed) and `broken.glb` (the first 64 bytes of
`cube.glb`) are generated, not downloaded; no third-party model is committed.

Regenerate with `npm run fixtures` (runs `scripts/make-fixtures.mjs`, which uses the dev-only, exact-pinned
`@gltf-transform/*` and `draco3dgltf` packages). The script is the source of truth; edit it, not the files.
