import { describe, it, expect } from "vitest";
import { sunAnglesOf, sunAnglesOfPosition, sunPositionFor, sunRotation } from "./sunAngles";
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

  it("reads a sun shining straight down as elevation 90, azimuth 0, whatever its roll", () => {
    for (const az of [0, 45, 200]) {
      const a = sunAnglesOf(sunRotation(90, az));
      expect(a.elevationDeg).toBeCloseTo(90, 6);
      expect(a.azimuthDeg).toBe(0);
    }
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

describe("sunAnglesOfPosition and sunPositionFor", () => {
  it("reads the compass bearing of the position: north is -Z, east +X", () => {
    const cases: [[number, number, number], number, number][] = [
      [[0, 0, -2], 0, 0],
      [[3, 0, 0], 0, 90],
      [[0, 0, 4], 0, 180],
      [[-1, 0, 0], 0, 270],
      [[1, 1, 1], (Math.atan2(1, Math.SQRT2) * 180) / Math.PI, 135],
      [[4, 3, 0], (Math.atan2(3, 4) * 180) / Math.PI, 90],
      [[0, -1, -1], -45, 0],
    ];
    for (const [[x, y, z], elevation, azimuth] of cases) {
      const a = sunAnglesOfPosition({ x, y, z });
      expect(a.elevationDeg, `elevation of ${[x, y, z]}`).toBeCloseTo(elevation, 9);
      expect(a.azimuthDeg, `azimuth of ${[x, y, z]}`).toBeCloseTo(azimuth, 9);
    }
  });

  it("reads a position on the vertical axis as azimuth 0, and the origin as elevation 90, azimuth 0", () => {
    expect(sunAnglesOfPosition({ x: 0, y: 5, z: 0 })).toEqual({ elevationDeg: 90, azimuthDeg: 0 });
    expect(sunAnglesOfPosition({ x: 0, y: -5, z: 0 })).toEqual({ elevationDeg: -90, azimuthDeg: 0 });
    expect(sunAnglesOfPosition({ x: 0, y: 0, z: 0 })).toEqual({ elevationDeg: 90, azimuthDeg: 0 });
  });

  it("keeps the azimuth in [0, 360)", () => {
    for (let az = 0; az < 360; az += 11) {
      const a = sunAnglesOfPosition(sunPositionFor(20, az, 3)).azimuthDeg;
      expect(a).toBeGreaterThanOrEqual(0);
      expect(a).toBeLessThan(360);
    }
    expect(sunAnglesOfPosition({ x: -1e-20, y: 1, z: -1 }).azimuthDeg).toBeLessThan(360);
  });

  it("places the sun at the given distance, and round-trips to 1e-6", () => {
    for (let el = -80; el <= 89; el += 7) {
      for (let az = 0; az < 360; az += 13) {
        const p = sunPositionFor(el, az, 7.5);
        expect(Math.hypot(p.x, p.y, p.z)).toBeCloseTo(7.5, 9);
        const a = sunAnglesOfPosition(p);
        expect(a.elevationDeg).toBeCloseTo(el, 6);
        expect(a.azimuthDeg).toBeCloseTo(az, 6);
      }
    }
  });

  it("places a sun at elevation 90 straight above the origin", () => {
    const p = sunPositionFor(90, 200, 4);
    expect([p.x, p.y, p.z]).toEqual([0, 4, 0]);
  });

  it("agrees with sunRotation: a sun placed at sunPositionFor(e, a, d) shines toward the origin along the travel of sunRotation(e, a)", () => {
    for (const [el, az] of [[45, 135], [0, 0], [0, 90], [30, 200], [10, 300], [89, 17], [-20, 250]] as const) {
      const p = sunPositionFor(el, az, 5);
      const toOrigin = [-p.x / 5, -p.y / 5, -p.z / 5];
      const t = travel(sunRotation(el, az));
      for (let i = 0; i < 3; i++) expect(toOrigin[i], `axis ${i} at ${el}, ${az}`).toBeCloseTo(t[i]!, 9);
    }
  });
});
