import { describe, it, expect } from "vitest";
import { sunAnglesOf, sunAzimuthAtZenith, sunRotation } from "./sunAngles";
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

  it("round-trips at the zenith, where the azimuth is carried by the roll", () => {
    for (const az of [0, 45, 123.4, 200, 300, 359.9]) {
      const a = sunAnglesOf(sunRotation(90, az));
      expect(a.elevationDeg).toBeCloseTo(90, 6);
      expect(a.azimuthDeg).toBeCloseTo(az, 6);
    }
  });

  it("is continuous into the zenith", () => {
    expect(sunAnglesOf(sunRotation(89.999, 200)).azimuthDeg).toBeCloseTo(sunAnglesOf(sunRotation(90, 200)).azimuthDeg, 3);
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

describe("sunAzimuthAtZenith", () => {
  /** Turns `q` by `deg` about the world vertical (counter-clockwise seen from above): q' = Ry(deg) * q. */
  function turnAboutVertical(q: Quat, deg: number): Quat {
    const s = Math.sin((deg * Math.PI) / 360);
    const c = Math.cos((deg * Math.PI) / 360);
    return { x: c * q.x + s * q.z, y: c * q.y + s * q.w, z: c * q.z - s * q.x, w: c * q.w - s * q.y };
  }

  it("returns the azimuth a rotation was made with", () => {
    for (const az of [0, 45, 123.4, 200, 300, 359.9]) expect(sunAzimuthAtZenith(sunRotation(90, az))).toBeCloseTo(az, 6);
  });

  it("reads a rotation made another way: a counter-clockwise turn (seen from above) lowers the bearing, a clockwise one raises it", () => {
    const base = sunRotation(90, 0);
    expect(sunAzimuthAtZenith(turnAboutVertical(base, 37.5))).toBeCloseTo(360 - 37.5, 6);
    expect(sunAzimuthAtZenith(turnAboutVertical(base, -37.5))).toBeCloseTo(37.5, 6);
    expect(sunAnglesOf(turnAboutVertical(base, 37.5)).azimuthDeg).toBeCloseTo(322.5, 6);
  });

  it("reproduces the rotation: sunRotation(90, result) equals the input up to sign", () => {
    const q = turnAboutVertical(sunRotation(90, 80), 12.3);
    const r = sunRotation(90, sunAzimuthAtZenith(q));
    const dot = q.x * r.x + q.y * r.y + q.z * r.z + q.w * r.w;
    expect(Math.abs(dot)).toBeCloseTo(1, 9);
  });

  it("reads q and -q alike and stays in [0, 360)", () => {
    const q = sunRotation(90, 250);
    expect(sunAzimuthAtZenith({ x: -q.x, y: -q.y, z: -q.z, w: -q.w })).toBeCloseTo(250, 6);
    for (let az = 0; az < 360; az += 17) {
      const v = sunAzimuthAtZenith(sunRotation(90, az));
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(360);
    }
  });
});
