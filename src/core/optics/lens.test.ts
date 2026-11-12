import { describe, it, expect } from "vitest";
import { blurCircleMm, circleOfConfusion, focusLimitsM, horizontalFovDeg, hyperfocalM, minFocusM, verticalFovDeg } from "./lens";

const coc = circleOfConfusion(36, 24);

describe("field of view", () => {
  it("50 mm on 36 x 24: 39.598 horizontal, 26.991 vertical", () => {
    expect(horizontalFovDeg(36, 50)).toBeCloseTo(39.598, 3);
    expect(verticalFovDeg(24, 50)).toBeCloseTo(26.991, 3);
  });
  it("Super 35 and Micro Four Thirds at 35 mm", () => {
    expect(horizontalFovDeg(24.89, 35)).toBeCloseTo((2 * Math.atan(24.89 / 70) * 180) / Math.PI, 9);
    expect(horizontalFovDeg(24.89, 35)).toBeCloseTo(39.0, 0);
    expect(horizontalFovDeg(17.3, 35)).toBeCloseTo(27.764, 3);
    expect(verticalFovDeg(13, 35)).toBeCloseTo(21.0, 1);
  });
  it("a 70 mm sensor under a 8 mm lens and a 4 mm sensor under 400 mm are finite and in (0, 180)", () => {
    for (const v of [horizontalFovDeg(70, 8), horizontalFovDeg(4, 400)]) {
      expect(v).toBeGreaterThan(0);
      expect(v).toBeLessThan(180);
    }
  });
});

describe("circle of confusion", () => {
  it("is the sensor diagonal / 1500", () => {
    expect(coc).toBeCloseTo(0.02884, 5);
    expect(circleOfConfusion(3, 4)).toBeCloseTo(5 / 1500, 12);
  });
});

describe("hyperfocal and focus limits", () => {
  it("hyperfocal of 50 mm f/2.8 is 31.004 m", () => {
    expect(hyperfocalM(50, 2.8, coc)).toBeCloseTo(31.004, 3);
  });
  it("focused at 3 m: near 2.7390, far 3.3160", () => {
    const l = focusLimitsM(50, 2.8, coc, 3);
    expect(l.nearM).toBeCloseTo(2.739, 4);
    expect(l.farM).toBeCloseTo(3.316, 4);
  });
  it("at the hyperfocal distance far is Infinity and near is about half of it", () => {
    const h = hyperfocalM(50, 2.8, coc);
    const l = focusLimitsM(50, 2.8, coc, h);
    expect(l.farM).toBe(Infinity);
    // Focused at H, near = s (H - f) / (H + s - 2 f) = H / 2 exactly.
    expect(l.nearM).toBeCloseTo(h / 2, 9);
    expect(focusLimitsM(50, 2.8, coc, h * 2).farM).toBe(Infinity);
  });
  it("clamps the focus to minFocusM", () => {
    expect(focusLimitsM(400, 2.8, coc, 0.1)).toEqual(focusLimitsM(400, 2.8, coc, minFocusM(400)));
  });
  it("is well-ordered and finite at the schema limits", () => {
    for (const f of [8, 400]) for (const n of [0.95, 32]) for (const s of [0.1, 1000]) {
      const l = focusLimitsM(f, n, coc, s);
      expect(Number.isFinite(l.nearM)).toBe(true);
      expect(l.nearM).toBeGreaterThan(0);
      expect(l.nearM).toBeLessThanOrEqual(Math.max(s, minFocusM(f)));
      expect(l.farM).toBeGreaterThanOrEqual(Math.max(s, minFocusM(f)));
    }
  });
});

describe("minimum focus", () => {
  it("is 1.2 f in metres", () => {
    expect(minFocusM(50)).toBeCloseTo(0.06, 12);
    expect(minFocusM(400)).toBeCloseTo(0.48, 12);
  });
});

describe("blur circle", () => {
  it("is 0 at the focus distance", () => {
    expect(blurCircleMm(50, 2.8, 3, 3)).toBe(0);
  });
  it("50 mm f/2.8 focused at 3 m, object at 6 m: 0.15133 mm", () => {
    expect(blurCircleMm(50, 2.8, 3, 6)).toBeCloseTo(0.15133, 5);
  });
  it("an object in front of focus blurs by f^2 (s - d) / (N d (s - f))", () => {
    const d = 2;
    expect(blurCircleMm(50, 2.8, 3, d)).toBeCloseTo((2500 * 1000) / (2.8 * 2000 * 2950), 9);
  });
  it("50 mm f/2.8 focused at 3 m, object at 0.5 m: 1.51332 mm (a metre-to-millimetre slip in the object clamp would change it)", () => {
    // f^2 |d - s| / (N d (s - f)) = 2500 * |500 - 3000| / (2.8 * 500 * 2950) = 6250000 / 4130000 = 1.5133172
    expect(blurCircleMm(50, 2.8, 3, 0.5)).toBeCloseTo(1.5133, 4);
  });
  it("clamps the focus to minFocusM and the object to a small positive distance", () => {
    expect(blurCircleMm(50, 2.8, 0.01, 6)).toBe(blurCircleMm(50, 2.8, minFocusM(50), 6));
    expect(Number.isFinite(blurCircleMm(50, 2.8, 3, 0))).toBe(true);
    expect(Number.isFinite(blurCircleMm(50, 2.8, 3, -1))).toBe(true);
  });
  it("is finite and non-negative at the schema limits", () => {
    for (const f of [8, 400]) for (const n of [0.95, 32]) for (const s of [0.1, 1000]) for (const d of [0, 0.01, 0.1, 1000, 1e6]) {
      const b = blurCircleMm(f, n, s, d);
      expect(Number.isFinite(b)).toBe(true);
      expect(b).toBeGreaterThanOrEqual(0);
    }
  });
});
