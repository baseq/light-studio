import { describe, expect, it } from 'vitest'
import type { Transform, Vec3 } from '../schema/types'
import { aimRotation, forwardOf, yawPitchRotation } from './aim'
import { distanceToTarget, MIN_SUBJECT_DISTANCE_M, moveToDistance, tiltAboutTarget, tiltOf } from './lampPosition'

const DEG = Math.PI / 180
const ONE = { x: 1, y: 1, z: 1 }

function lamp(position: Vec3, target: Vec3 | null): { transform: Transform; target: Vec3 | null } {
  const rotation = target ? aimRotation(position, target) : yawPitchRotation(0.3, 0)
  return { transform: { position, rotation, scale: ONE }, target }
}

/** The lamp's forward points at `target`. */
function expectAimed(t: Transform, target: Vec3) {
  const f = forwardOf(t.rotation)
  const to = { x: target.x - t.position.x, y: target.y - t.position.y, z: target.z - t.position.z }
  const len = Math.hypot(to.x, to.y, to.z)
  expect(f.x).toBeCloseTo(to.x / len, 6)
  expect(f.y).toBeCloseTo(to.y / len, 6)
  expect(f.z).toBeCloseTo(to.z / len, 6)
}

const SUBJECT = { x: 1, y: 1.5, z: -1 }

describe('lampPosition (the soft box settings’ Position group)', () => {
  it('distanceToTarget: from the lamp (its face) to its target; null when free', () => {
    expect(distanceToTarget(lamp({ x: 1, y: 1.5, z: 2 }, SUBJECT))).toBeCloseTo(3, 9)
    expect(distanceToTarget(lamp({ x: 1, y: 1.5, z: 2 }, null))).toBeNull()
  })

  it('moveToDistance keeps the aim and clamps at 0.3 m', () => {
    const l = lamp({ x: 3, y: 2.5, z: 1 }, SUBJECT)
    const was = forwardOf(l.transform.rotation)
    const t = moveToDistance(l, 1.5)
    expect(distanceToTarget({ ...l, transform: t })).toBeCloseTo(1.5, 9)
    expectAimed(t, SUBJECT)
    // Along the same line: the aim did not turn.
    const f = forwardOf(t.rotation)
    expect(f.x).toBeCloseTo(was.x, 9)
    expect(f.y).toBeCloseTo(was.y, 9)
    expect(f.z).toBeCloseTo(was.z, 9)
    expect(t.scale).toEqual(ONE)
    expect(distanceToTarget({ ...l, transform: moveToDistance(l, 0.05) })).toBeCloseTo(MIN_SUBJECT_DISTANCE_M, 9)
    expect(MIN_SUBJECT_DISTANCE_M).toBe(0.3)
    // A free lamp has no subject: it stays where it is.
    const free = lamp({ x: 3, y: 2.5, z: 1 }, null)
    expect(moveToDistance(free, 1)).toEqual(free.transform)
  })

  it('tiltAboutTarget keeps the distance and the aim; ±90 clamps', () => {
    const l = lamp({ x: 1, y: 1.5, z: 3 }, SUBJECT) // level with the subject, 4 m in front (+Z)
    expect(tiltOf(l)).toBeCloseTo(0, 9)
    const up = tiltAboutTarget(l, 30)
    expect(distanceToTarget({ ...l, transform: up })).toBeCloseTo(4, 9)
    expectAimed(up, SUBJECT)
    expect(up.position.y).toBeCloseTo(1.5 + 4 * Math.sin(30 * DEG), 9)
    expect(up.position.x).toBeCloseTo(1, 9) // the same side of the subject
    expect(up.position.z).toBeCloseTo(-1 + 4 * Math.cos(30 * DEG), 9)
    expect(tiltOf({ ...l, transform: up })).toBeCloseTo(30, 9)
    const down = tiltAboutTarget(l, -20)
    expect(down.position.y).toBeCloseTo(1.5 - 4 * Math.sin(20 * DEG), 9)
    expectAimed(down, SUBJECT)
    // Past straight overhead it stops there, still at its distance.
    const over = tiltAboutTarget(l, 120)
    expect(over.position).toEqual(tiltAboutTarget(l, 90).position)
    expect(over.position.y).toBeCloseTo(5.5, 9)
    expect(Math.hypot(over.position.x - 1, over.position.z + 1)).toBeCloseTo(0, 9)
    expect(tiltAboutTarget(l, -200).position.y).toBeCloseTo(-2.5, 9)
  })

  it('tiltAboutTarget pitches a free lamp where it stands, its heading kept', () => {
    const free = lamp({ x: 2, y: 2, z: 2 }, null)
    const t = tiltAboutTarget(free, 25)
    expect(t.position).toEqual(free.transform.position)
    const f = forwardOf(t.rotation)
    expect(f.y).toBeCloseTo(-Math.sin(25 * DEG), 9) // tilted down
    const was = forwardOf(free.transform.rotation)
    expect(Math.atan2(f.x, f.z)).toBeCloseTo(Math.atan2(was.x, was.z), 9)
    expect(tiltOf({ ...free, transform: t })).toBeCloseTo(25, 9)
    expect(tiltOf({ ...free, transform: tiltAboutTarget(free, 95) })).toBeCloseTo(90, 4)
  })
})
