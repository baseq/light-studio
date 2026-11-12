import type { Quat, Vec3 } from "../schema/types";

const DEG = Math.PI / 180;

/**
 * The rotation of a sun whose source is `elevationDeg` above the horizon (0 at the horizon, 90 overhead)
 * at compass bearing `azimuthDeg` (clockwise from north seen from above; north is the scene's -Z axis,
 * east its +X axis). The light travels from the source toward the scene along the node's local -Z.
 * The roll about the light's own axis is fixed: yaw about Y, then pitch about X.
 */
export function sunRotation(elevationDeg: number, azimuthDeg: number): Quat {
  const yaw = Math.PI - azimuthDeg * DEG;
  const pitch = -elevationDeg * DEG;
  // q = Ry(yaw) * Rx(pitch)
  const [sy, cy] = [Math.sin(yaw / 2), Math.cos(yaw / 2)];
  const [sp, cp] = [Math.sin(pitch / 2), Math.cos(pitch / 2)];
  return { x: cy * sp, y: sy * cp, z: -sy * sp, w: cy * cp };
}

/**
 * The elevation and azimuth, in degrees, of a sun with this rotation: the inverse of `sunRotation`
 * (the roll about the light's axis is ignored). Elevation is 0..90 for a source above the horizon
 * (negative below it); azimuth is 0..360. Straight down or straight up (the direction within 1e-6 of it) the direction has no
 * azimuth, and reads 0. Used to read the rotation of a sun saved before version 3, which aimed suns by rotation.
 */
export function sunAnglesOf(rotation: Quat): { elevationDeg: number; azimuthDeg: number } {
  const { x, y, z, w } = rotation;
  // The direction of travel: the rotated local -Z axis.
  const dx = -2 * (x * z + w * y);
  const dy = -2 * (y * z - w * x);
  const dz = -(1 - 2 * (x * x + y * y));
  const horizontal = Math.hypot(dx, dz);
  const elevationDeg = Math.atan2(-dy, horizontal) / DEG;
  if (horizontal < 1e-6) return { elevationDeg, azimuthDeg: 0 };
  // The source lies opposite to the direction of travel: (-dx, ., -dz); east is +X, north is -Z.
  return { elevationDeg, azimuthDeg: bearing(-dx, -dz) };
}

/** The compass bearing in degrees, in [0, 360), of the horizontal direction (x, z): clockwise from north (-Z) seen from above, east is +X. */
function bearing(x: number, z: number): number {
  let azimuthDeg = Math.atan2(x, -z) / DEG;
  if (azimuthDeg < 0) azimuthDeg += 360;
  return azimuthDeg >= 360 ? 0 : azimuthDeg;
}

/**
 * Where a sun or moon placed at `position` shines from, seen from the centre of the grid (the world origin), toward which it shines:
 * the elevation of the position above the horizontal plane through the origin, and its compass bearing (clockwise from north seen from
 * above; north is -Z, east +X) in [0, 360). A position on the vertical axis reads azimuth 0; the origin itself reads elevation 90
 * (a sun there shines straight down), azimuth 0.
 */
export function sunAnglesOfPosition(position: Vec3): { elevationDeg: number; azimuthDeg: number } {
  const { x, y, z } = position;
  const horizontal = Math.hypot(x, z);
  if (horizontal === 0 && y === 0) return { elevationDeg: 90, azimuthDeg: 0 };
  const elevationDeg = Math.atan2(y, horizontal) / DEG;
  if (horizontal === 0) return { elevationDeg, azimuthDeg: 0 };
  return { elevationDeg, azimuthDeg: bearing(x, z) };
}

/**
 * The position `distance` from the origin at `elevationDeg` and `azimuthDeg` (as `sunAnglesOfPosition` reads them): a sun placed there
 * shines along the same direction as one rotated by `sunRotation(elevationDeg, azimuthDeg)`. At elevation 90 it is exactly above the origin.
 */
export function sunPositionFor(elevationDeg: number, azimuthDeg: number, distance: number): Vec3 {
  const e = elevationDeg * DEG;
  const a = azimuthDeg * DEG;
  // cos(90 degrees) is not exactly 0 in floating point: straight up or down, the position is on the vertical axis.
  const cosE = Math.abs(Math.cos(e)) < 1e-12 ? 0 : Math.cos(e);
  const horizontal = distance * cosE;
  return { x: horizontal * Math.sin(a) + 0, y: distance * Math.sin(e), z: -horizontal * Math.cos(a) + 0 };
}
