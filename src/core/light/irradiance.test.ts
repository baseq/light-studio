import { describe, it, expect } from "vitest";
import { upIrradianceOfEquirect } from "./irradiance";

describe("upIrradianceOfEquirect", () => {
  const w = 256;
  const h = 128;
  it("a uniform sky of luminance L gives irradiance pi * L", () => {
    const rgb = new Float32Array(w * h * 3).fill(2);
    expect(upIrradianceOfEquirect(rgb, w, h, 3)).toBeCloseTo(Math.PI * 2, 2);
  });
  it("light only below the horizon gives zero", () => {
    const rgb = new Float32Array(w * h * 3);
    rgb.fill(5, (w * h * 3) / 2);
    expect(upIrradianceOfEquirect(rgb, w, h, 3)).toBe(0);
  });
  it("light only above the horizon gives pi * L", () => {
    const rgb = new Float32Array(w * h * 3);
    rgb.fill(1, 0, (w * h * 3) / 2);
    expect(upIrradianceOfEquirect(rgb, w, h, 3)).toBeCloseTo(Math.PI, 2);
  });
  it("reads four-channel data", () => {
    const rgb = new Float32Array(w * h * 4).fill(2);
    expect(upIrradianceOfEquirect(rgb, w, h, 4)).toBeCloseTo(Math.PI * 2, 2);
  });
  it("ignores alpha and weights channels by luminance", () => {
    const px = new Float32Array(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      px[i * 4] = 1;
      px[i * 4 + 3] = 100;
    }
    expect(upIrradianceOfEquirect(px, w, h, 4)).toBeCloseTo(
      Math.PI * 0.2126,
      2,
    );
  });
  it("is finite and zero for degenerate input", () => {
    expect(upIrradianceOfEquirect(new Float32Array(0), 0, 0, 3)).toBe(0);
    expect(upIrradianceOfEquirect(new Float32Array(3), 2, 2, 3)).toBe(0);
    expect(upIrradianceOfEquirect(new Float32Array(12), NaN, 2, 3)).toBe(0);
  });
  it("treats non-finite pixels as black", () => {
    const rgb = new Float32Array(w * h * 3).fill(2);
    rgb[0] = NaN;
    rgb[3] = Infinity;
    expect(Number.isFinite(upIrradianceOfEquirect(rgb, w, h, 3))).toBe(true);
  });
  it("works with a single row and odd heights", () => {
    expect(
      Number.isFinite(
        upIrradianceOfEquirect(new Float32Array(12).fill(1), 4, 1, 3),
      ),
    ).toBe(true);
    const odd = new Float32Array(8 * 5 * 3).fill(1);
    expect(upIrradianceOfEquirect(odd, 8, 5, 3)).toBeGreaterThan(0);
  });
});
