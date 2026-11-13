/**
 * The change test's hash of an image tile, as the depth of field's hash pass computes it on the GPU (dofShaders.ts HASH_FRAGMENT mirrors
 * this step for step; this is its reference and what the unit tests exercise).
 *
 * Every stored word of the tile (each pixel's colour channels as float32 bits, then its depth's) goes through two FNV-style chains: the
 * word folded onto itself (w ^ w >> 16, and w ^ w >> 13 for the second chain: a half float widened to float32 has its low 13 bits zero, and
 * a multiply only carries bits upward, so without the fold those bits of the hash would never change), xored in and multiplied by an odd
 * constant. Each step is a bijection of the running hash for a fixed word and of the word for a fixed hash, so a change of any single word
 * always changes both words of the hash. Both end with the lowbias32 finaliser, which spreads every bit over every bit. Cheap per word: it
 * runs over the whole image every frame the camera view renders.
 */

/** lowbias32 (Chris Wellons): an invertible 32-bit mix with good avalanche. */
export function mix32(x: number): number {
  x = (x ^ (x >>> 16)) >>> 0
  x = Math.imul(x, 0x7feb352d) >>> 0
  x = (x ^ (x >>> 15)) >>> 0
  x = Math.imul(x, 0x846ca68b) >>> 0
  return (x ^ (x >>> 16)) >>> 0
}

export const HASH_SEED_1 = 2166136261
export const HASH_SEED_2 = 3735928559

/** One word into both chains (before the finaliser). */
export function hashStep(h1: number, h2: number, word: number): [number, number] {
  return [Math.imul((h1 ^ word ^ (word >>> 16)) >>> 0, 16777619) >>> 0, Math.imul((h2 ^ word ^ (word >>> 13)) >>> 0, 0x85ebca77) >>> 0]
}

/** The hash of a tile's words (five a pixel: r, g, b, a, depth). */
export function hashTile(words: Uint32Array): [number, number] {
  let h1 = HASH_SEED_1
  let h2 = HASH_SEED_2
  for (let i = 0; i < words.length; i++) [h1, h2] = hashStep(h1, h2, words[i]!)
  return [mix32(h1), mix32(h2)]
}

/**
 * The hash as the target stores it. With float targets (wide): both words in 16-bit pieces (64 bits). Without, in half float, which holds
 * integers up to 2048 exactly: 11 bits a channel, h1's 32 bits and 12 of h2's (44 bits).
 */
export function packHash(h1: number, h2: number, wide: boolean): [number, number, number, number] {
  if (wide) return [h1 & 65535, h1 >>> 16, h2 & 65535, h2 >>> 16]
  return [h1 & 2047, (h1 >>> 11) & 2047, (h1 >>> 22) | ((h2 & 1) << 10), (h2 >>> 1) & 2047]
}
