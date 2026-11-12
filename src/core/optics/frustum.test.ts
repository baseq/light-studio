import { describe, it, expect } from "vitest";
import { gateHalfExtentsAt } from "./frustum";

describe("gate extents", () => {
  it("50 mm on 36 x 24 at 3 m: 1.08 m and 0.72 m half extents (the sensor over twice the focal length, times the distance)", () => {
    const e = gateHalfExtentsAt(36, 24, 50, 3);
    expect(e.halfWidth).toBeCloseTo(1.08, 9);
    expect(e.halfHeight).toBeCloseTo(0.72, 9);
  });
  it("is proportional to the distance", () => {
    const a = gateHalfExtentsAt(24.89, 18.66, 35, 2);
    const b = gateHalfExtentsAt(24.89, 18.66, 35, 6);
    expect(b.halfWidth).toBeCloseTo(a.halfWidth * 3, 9);
    expect(b.halfHeight).toBeCloseTo(a.halfHeight * 3, 9);
  });
});
