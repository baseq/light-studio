# Model fixtures

`cube.glb` (a 1 m cube), `cube-draco.glb` (the same cube, Draco-compressed), `cube-meshopt.glb` (the same cube, Meshopt-compressed and
quantized), `cube-ktx2.glb` (the same cube with texture coordinates, a white material and a 16 x 16 red base-colour texture stored as KTX2,
Basis Universal ETC1S, so the cube is red only when the texture was transcoded), `cube-red.glb` (the same cube with a saturated red material, for Clay tests), `mask-quad.glb` (a 1 m square with a glTF MASK material: opaque red left half, transparent right half, for cut-out tests) and `broken.glb` (the first 64 bytes of
`cube.glb`) are generated, not downloaded; no third-party model is committed.

Regenerate with `npm run fixtures` (runs `scripts/make-fixtures.mjs`, which uses the dev-only, exact-pinned
`@gltf-transform/*`, `draco3dgltf`, `meshoptimizer` (the Meshopt encoder; three ships only the decoder) and `ktx2-encoder` (a build of the
Basis Universal encoder) packages). The output is deterministic: running it again leaves every file unchanged. The script is the source of truth; edit it, not the files.
