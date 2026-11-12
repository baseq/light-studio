# Model fixtures

`cube.glb` (a 1 m cube), `cube-draco.glb` (the same cube, Draco-compressed), `cube-red.glb` (the same cube with a saturated red material, for Clay tests), `mask-quad.glb` (a 1 m square with a glTF MASK material: opaque red left half, transparent right half, for cut-out tests) and `broken.glb` (the first 64 bytes of
`cube.glb`) are generated, not downloaded; no third-party model is committed.

Regenerate with `npm run fixtures` (runs `scripts/make-fixtures.mjs`, which uses the dev-only, exact-pinned
`@gltf-transform/*` and `draco3dgltf` packages). The script is the source of truth; edit it, not the files.
