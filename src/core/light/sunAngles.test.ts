import { describe, it, expect } from "vitest";
import { sunAnglesOf, sunRotation } from "./sunAngles";
import type { Quat } from "../schema/types";

/** The direction of travel: the rotation applied to local -Z. */
function travel({ x, y, z, w }: Quat): [number, number, number] {
  return [-2 * (x * z + w * y), -2 * (y * z - w * x), -(1 - 2 * (x * x + y * y))];
}

describe("sunRotation", () => {
  it("is a unit quaternion", () => {
    const q = sunRotation(37, 211);
    expect(Math.hypot(q.x, q.y, q.z, q.w)).toBeCloseTo(1, 12);
  });

  it("elevation 90 sends the light straight down", () => {
    const [x, y, z] = travel(sunRotation(90, 0));
    expect(x).toBeCloseTo(0, 9);
    expect(y).toBeCloseTo(-1, 9);
    expect(z).toBeCloseTo(0, 9);
  });

  it("elevation 0 azimuth 0 (source in the north) travels toward +Z", () => {
    const [x, y, z] = travel(sunRotation(0, 0));
    expect([x, y, z].map((v) => Math.round(v * 1e9) / 1e9 + 0)).toEqual([0, 0, 1]);
  });

  it("elevation 0 azimuth 90 (source in the east) travels toward -X", () => {
    const [x, y, z] = travel(sunRotation(0, 90));
    expect(x).toBeCloseTo(-1, 9);
    expect(y).toBeCloseTo(0, 9);
    expect(z).toBeCloseTo(0, 9);
  });

  it("elevation 45 azimuth 135 (as addLight places it) comes from the south-east, above", () => {
    const [x, y, z] = travel(sunRotation(45, 135));
    const s = Math.SQRT1_2;
    // The source is at (+X, up, +Z); the light travels the opposite way.
    expect(x).toBeCloseTo(-s * s, 9);
    expect(y).toBeCloseTo(-s, 9);
    expect(z).toBeCloseTo(-s * s, 9);
  });
});

describe("sunAnglesOf", () => {
  it("round-trips to 1e-6 away from the zenith", () => {
    for (let el = 0; el <= 89; el += 7) {
      for (let az = 0; az < 360; az += 13) {
        const a = sunAnglesOf(sunRotation(el, az));
        expect(a.elevationDeg).toBeCloseTo(el, 6);
        expect(a.azimuthDeg).toBeCloseTo(az, 6);
      }
    }
  });

  it("reports azimuth 0 at elevation 90", () => {
    const a = sunAnglesOf(sunRotation(90, 200));
    expect(a.elevationDeg).toBeCloseTo(90, 6);
    expect(a.azimuthDeg).toBe(0);
  });

  it("reads the identity (light travelling along -Z, from the south) as elevation 0 azimuth 180", () => {
    const a = sunAnglesOf({ x: 0, y: 0, z: 0, w: 1 });
    expect(a.elevationDeg).toBeCloseTo(0, 9);
    expect(a.azimuthDeg).toBeCloseTo(180, 9);
  });

  it("reads q and -q as the same sun", () => {
    const q = sunRotation(20, 300);
    const a = sunAnglesOf({ x: -q.x, y: -q.y, z: -q.z, w: -q.w });
    expect(a.azimuthDeg).toBeCloseTo(300, 6);
  });
});
