import type { Quat } from "../schema/types";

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
 * (negative below it); azimuth is 0..360 (0 when the light points straight down or up, where it has no meaning).
 */
export function sunAnglesOf(rotation: Quat): { elevationDeg: number; azimuthDeg: number } {
  const { x, y, z, w } = rotation;
  // The direction of travel: the rotated local -Z axis.
  const dx = -2 * (x * z + w * y);
  const dy = -2 * (y * z - w * x);
  const dz = -(1 - 2 * (x * x + y * y));
  const horizontal = Math.hypot(dx, dz);
  const elevationDeg = Math.atan2(-dy, horizontal) / DEG;
  if (horizontal < 1e-9) return { elevationDeg, azimuthDeg: 0 };
  // The source lies opposite to the direction of travel: (-dx, ., -dz); east is +X, north is -Z.
  let azimuthDeg = Math.atan2(-dx, dz) / DEG;
  if (azimuthDeg < 0) azimuthDeg += 360;
  if (azimuthDeg >= 360) azimuthDeg = 0;
  return { elevationDeg, azimuthDeg };
}
