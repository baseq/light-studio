import type { Quat, Transform, Vec3 } from '../schema/types'
import { aimRotation, forwardOf, rotateVector, tiltDegrees, yawOfRotation, yawPitchRotation } from './aim'

/**
 * The soft box settings' Position group (light modifiers design, "Settings (UX)"): Distance to subject and Tilt move the lamp, not the box.
 * A lamp with a box fitted stands at the centre of the box's front face, so its distance to its target is the distance from the face to
 * the subject, as a gaffer measures it. Positions and targets are in the lamp's parent's space, as stored. Pure.
 */

/** The closest Distance to subject puts a lamp to its target (metres). */
export const MIN_SUBJECT_DISTANCE_M = 0.3

const DEG = Math.PI / 180

type Lamp = { transform: Transform; target: Vec3 | null }

/** The distance from the lamp to its target (metres), or null for a free lamp. */
export function distanceToTarget(node: Lamp): number | null {
  if (node.target === null) return null
  const p = node.transform.position
  const t = node.target
  return Math.hypot(t.x - p.x, t.y - p.y, t.z - p.z)
}

/** The unit vector from the target to the lamp; behind its aim when the two meet. */
function fromTarget(p: Vec3, target: Vec3, rotation: Transform['rotation']): Vec3 {
  const d = { x: p.x - target.x, y: p.y - target.y, z: p.z - target.z }
  const len = Math.hypot(d.x, d.y, d.z)
  if (len > 1e-9) return { x: d.x / len, y: d.y / len, z: d.z / len }
  const f = forwardOf(rotation)
  return { x: -f.x, y: -f.y, z: -f.z }
}

/**
 * The lamp's roll about its own axis (radians, about its local +Z): the turn from the unrolled lamp looking the same way (+X level, as
 * `aimRotation` and `yawPitchRotation` give it) to its own rotation. A lamp rolled with the gizmo turns its box with it (ruling R9), so
 * Distance and Tilt keep it.
 */
function rollOf(rotation: Quat): number {
  const f = forwardOf(rotation)
  const level = yawPitchRotation(yawOfRotation(rotation), Math.asin(Math.max(-1, Math.min(1, f.y))))
  const x0 = rotateVector(level, { x: 1, y: 0, z: 0 })
  const z0 = rotateVector(level, { x: 0, y: 0, z: 1 })
  const x = rotateVector(rotation, { x: 1, y: 0, z: 0 })
  const c = { x: x0.y * x.z - x0.z * x.y, y: x0.z * x.x - x0.x * x.z, z: x0.x * x.y - x0.y * x.x }
  return Math.atan2(c.x * z0.x + c.y * z0.y + c.z * z0.z, x0.x * x.x + x0.y * x.y + x0.z * x.z)
}

/** `rotation` rolled by `roll` radians about its own local +Z (rotation ⊗ the turn about +Z). */
function withRoll(rotation: Quat, roll: number): Quat {
  if (Math.abs(roll) < 1e-12) return rotation
  const s = Math.sin(roll / 2)
  const c = Math.cos(roll / 2)
  const { x, y, z, w } = rotation
  return { x: x * c + y * s, y: y * c - x * s, z: z * c + w * s, w: w * c - z * s }
}

/**
 * The lamp's transform moved `metres` from its target along the line from the target to it (no closer than `MIN_SUBJECT_DISTANCE_M`),
 * aimed at the target as before, its roll about its axis kept. A free lamp has no subject: its transform is returned as it is.
 */
export function moveToDistance(node: Lamp, metres: number): Transform {
  const { transform, target } = node
  if (target === null) return transform
  const d = Math.max(MIN_SUBJECT_DISTANCE_M, Number.isFinite(metres) ? metres : MIN_SUBJECT_DISTANCE_M)
  const u = fromTarget(transform.position, target, transform.rotation)
  const position = { x: target.x + u.x * d, y: target.y + u.y * d, z: target.z + u.z * d }
  return { ...transform, position, rotation: withRoll(aimRotation(position, target, yawOfRotation(transform.rotation)), rollOf(transform.rotation)) }
}

/**
 * The lamp's Tilt in degrees, −90…+90: how far below level it points. For an aimed lamp that is its elevation above its subject (it points
 * down at it from there); for a free lamp, its pitch down.
 */
export function tiltOf(node: Lamp): number {
  const { position, rotation } = node.transform
  if (node.target !== null) return tiltDegrees(position, node.target)
  const f = forwardOf(rotation)
  return Math.asin(Math.max(-1, Math.min(1, -f.y))) / DEG
}

/**
 * The lamp's transform at Tilt `deg` (held to −90…+90). Aimed: swung up or down around its target at the same distance, on the same side
 * (its bearing from the target kept), and aimed at it; +90 is straight above. Free: pitched down by `deg` where it stands, its heading kept.
 * Either way its roll about its axis is kept.
 */
export function tiltAboutTarget(node: Lamp, deg: number): Transform {
  const { transform, target } = node
  const e = Math.max(-90, Math.min(90, Number.isFinite(deg) ? deg : 0)) * DEG
  const yaw = yawOfRotation(transform.rotation)
  const roll = rollOf(transform.rotation)
  if (target === null) return { ...transform, rotation: withRoll(yawPitchRotation(yaw, -e), roll) }
  const p = transform.position
  const distance = Math.hypot(p.x - target.x, p.y - target.y, p.z - target.z)
  // The bearing from the target to the lamp on the floor; straight above or below, behind the lamp's heading.
  let hx = p.x - target.x
  let hz = p.z - target.z
  const flat = Math.hypot(hx, hz)
  if (flat > 1e-9) {
    hx /= flat
    hz /= flat
  } else {
    // A heading `yaw` faces (−sin yaw, −cos yaw) on the floor; the lamp stands opposite that from its target.
    hx = Math.sin(yaw)
    hz = Math.cos(yaw)
  }
  const position = { x: target.x + hx * Math.cos(e) * distance, y: target.y + Math.sin(e) * distance, z: target.z + hz * Math.cos(e) * distance }
  return { ...transform, position, rotation: withRoll(aimRotation(position, target, yaw), roll) }
}
