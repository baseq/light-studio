/**
 * The nearest depth at which a box (any parallelepiped, given by its 8 corners in view space) is inside a perspective view, found by clipping
 * the box's faces against the view's planes. Used to bound the blur circles a frame can hold without reading its pixels.
 *
 * View space: the camera at the origin looking along -Z; depth is -z. The view holds the points with near <= -z <= far, |x| <= tanX * -z
 * and |y| <= tanY * -z.
 */
export type ViewFrustum = { tanX: number; tanY: number; near: number; far: number }

/** Working memory for `nearestDepthInFrustum`, made once and reused (nothing is allocated per call). */
export type FrustumDepthScratch = { a: Float64Array; b: Float64Array; planes: Float64Array }

/** A face polygon clipped by 6 planes has at most 4 + 6 vertices. */
const MAX_VERTICES = 10

export function createFrustumDepthScratch(): FrustumDepthScratch {
  return { a: new Float64Array(MAX_VERTICES * 3), b: new Float64Array(MAX_VERTICES * 3), planes: new Float64Array(24) }
}

/** The box's faces by corner index (index = x + 2y + 4z bits), each a loop. */
const FACES = [
  [0, 2, 6, 4],
  [1, 5, 7, 3],
  [0, 4, 5, 1],
  [2, 3, 7, 6],
  [0, 1, 3, 2],
  [4, 6, 7, 5],
] as const

/** Writes the view's 6 planes into `out` as (a, b, c, d) each: a point is inside when a x + b y + c z + d >= 0. */
function writePlanes(f: ViewFrustum, out: Float64Array): void {
  out.fill(0)
  out[2] = -1 // near: -z - near >= 0
  out[3] = -f.near
  out[6] = 1 // far: z + far >= 0
  out[7] = f.far
  out[8] = 1 // left: x - tanX z >= 0
  out[10] = -f.tanX
  out[12] = -1 // right: -x - tanX z >= 0
  out[14] = -f.tanX
  out[17] = 1 // bottom: y - tanY z >= 0
  out[18] = -f.tanY
  out[21] = -1 // top: -y - tanY z >= 0
  out[22] = -f.tanY
}

/** Sutherland-Hodgman: clips the polygon of `n` vertices in `src` by one plane into `dst`; returns the new count. */
function clip(src: Float64Array, n: number, dst: Float64Array, planes: Float64Array, k: number): number {
  const pa = planes[k * 4]!, pb = planes[k * 4 + 1]!, pc = planes[k * 4 + 2]!, pd = planes[k * 4 + 3]!
  let m = 0
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    const ax = src[i * 3]!, ay = src[i * 3 + 1]!, az = src[i * 3 + 2]!
    const bx = src[j * 3]!, by = src[j * 3 + 1]!, bz = src[j * 3 + 2]!
    const da = pa * ax + pb * ay + pc * az + pd
    const db = pa * bx + pb * by + pc * bz + pd
    if (da >= 0) {
      dst[m * 3] = ax
      dst[m * 3 + 1] = ay
      dst[m * 3 + 2] = az
      m++
    }
    if ((da >= 0) !== (db >= 0)) {
      const t = da / (da - db)
      dst[m * 3] = ax + (bx - ax) * t
      dst[m * 3 + 1] = ay + (by - ay) * t
      dst[m * 3 + 2] = az + (bz - az) * t
      m++
    }
  }
  return m
}

/** Whether the point is inside the parallelepiped: on the inner side of every face (a flat box contains nothing). */
function insideBox(corners: Float64Array, x: number, y: number, z: number): boolean {
  // The box's centre is inside every face; a point is inside when it is on the centre's side of each face's plane.
  let cx = 0, cy = 0, cz = 0
  for (let i = 0; i < 8; i++) {
    cx += corners[i * 3]! / 8
    cy += corners[i * 3 + 1]! / 8
    cz += corners[i * 3 + 2]! / 8
  }
  for (let fi = 0; fi < FACES.length; fi++) {
    const face = FACES[fi]!
    const i0 = face[0], i1 = face[1], i2 = face[2]
    const ox = corners[i0 * 3]!, oy = corners[i0 * 3 + 1]!, oz = corners[i0 * 3 + 2]!
    const ux = corners[i1 * 3]! - ox, uy = corners[i1 * 3 + 1]! - oy, uz = corners[i1 * 3 + 2]! - oz
    const vx = corners[i2 * 3]! - ox, vy = corners[i2 * 3 + 1]! - oy, vz = corners[i2 * 3 + 2]! - oz
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    const centre = nx * (cx - ox) + ny * (cy - oy) + nz * (cz - oz)
    const point = nx * (x - ox) + ny * (y - oy) + nz * (z - oz)
    if (centre === 0 || point * centre < 0) return false
  }
  return true
}

/**
 * The smallest depth (-z) of the part of the box inside the view, or Infinity when no part is. The box's 8 corners are given in view space
 * (index = x + 2y + 4z bits of the box's own axes). A linear function on a convex body takes its minimum at a vertex: the vertices of
 * box ∩ view are the clipped faces' vertices and the view's corners inside the box (only the near ones can be the nearest).
 */
export function nearestDepthInFrustum(corners: Float64Array, f: ViewFrustum, scratch: FrustumDepthScratch): number {
  // The view's near corners inside the box (the camera inside a large box): the near plane is seen.
  for (let q = 0; q < 4; q++) {
    const sx = q & 1 ? 1 : -1
    const sy = q & 2 ? 1 : -1
    if (insideBox(corners, sx * f.tanX * f.near, sy * f.tanY * f.near, -f.near)) return f.near
  }
  writePlanes(f, scratch.planes)
  let best = Infinity
  for (let fi = 0; fi < FACES.length; fi++) {
    const face = FACES[fi]!
    let src = scratch.a
    let dst = scratch.b
    for (let k = 0; k < 4; k++) {
      const c = face[k]!
      src[k * 3] = corners[c * 3]!
      src[k * 3 + 1] = corners[c * 3 + 1]!
      src[k * 3 + 2] = corners[c * 3 + 2]!
    }
    let n = 4
    for (let p = 0; p < 6 && n > 0; p++) {
      n = clip(src, n, dst, scratch.planes, p)
      const t = src
      src = dst
      dst = t
    }
    for (let i = 0; i < n; i++) best = Math.min(best, -src[i * 3 + 2]!)
  }
  return best
}
