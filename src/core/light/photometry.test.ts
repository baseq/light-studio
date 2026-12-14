import { describe, it, expect } from "vitest";
import {
  MAX_SHADOW_CASTERS,
  pointCandela,
  shadowCasterIds,
  softboxNits,
  spotCandela,
} from "./photometry";
import { createLight } from "../schema/factory";
import { SOFTBOX_DEFAULTS } from "./modifiers/softbox";
import type { LightNode, LightType } from "../schema/types";

function light(
  id: string,
  type: LightType,
  patch: Partial<LightNode> = {},
): LightNode {
  return { ...createLight(type, id), id, castShadow: true, ...patch };
}

describe("photometry", () => {
  it("converts spot lumens through the cone solid angle", () => {
    expect(spotCandela(1000, 60, 0)).toBeCloseTo(
      1000 / (2 * Math.PI * (1 - Math.cos(Math.PI / 6))),
      6,
    );
  });
  it("penumbra 0 reproduces the hard-cone value exactly", () => {
    for (const cone of [2, 30, 60, 160])
      expect(spotCandela(1000, cone, 0)).toBe(
        1000 / (2 * Math.PI * (1 - Math.cos((cone * Math.PI) / 360))),
      );
  });
  it("candela rises monotonically with penumbra (the soft edge carries part of the flux)", () => {
    let last = 0;
    for (let p = 0; p <= 1.0001; p += 0.1) {
      const v = spotCandela(1000, 40, p);
      expect(v).toBeGreaterThan(last);
      last = v;
    }
    expect(spotCandela(1000, 40, 1) / spotCandela(1000, 40, 0)).toBeCloseTo(2, 9);
  });
  it("matches a brute-force integral of the renderer's falloff profile", () => {
    const smooth = (a: number, b: number, x: number) => {
      const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
      return t * t * (3 - 2 * t);
    };
    for (const [cone, pen] of [[30, 0.2], [60, 0.5], [160, 1], [2, 1]] as const) {
      const half = (cone * Math.PI) / 360;
      const n = 200000;
      let omega = 0;
      for (let i = 0; i < n; i++) {
        const th = ((i + 0.5) / n) * half;
        const s = smooth(Math.cos(half), Math.cos(half * (1 - pen)), Math.cos(th));
        omega += s * Math.sin(th) * (half / n);
      }
      omega *= 2 * Math.PI;
      expect(Math.abs(1000 / spotCandela(1000, cone, pen) / omega - 1)).toBeLessThan(1e-4);
    }
  });
  it("a narrower cone is more intense", () => {
    expect(spotCandela(1000, 20, 0.2)).toBeGreaterThan(spotCandela(1000, 60, 0.2));
  });
  it("converts point and soft-box output", () => {
    expect(pointCandela(4 * Math.PI)).toBeCloseTo(1, 9);
    expect(softboxNits(Math.PI, 1, 1)).toBeCloseTo(1, 9);
    expect(softboxNits(Math.PI, 0.5, 2)).toBeCloseTo(1, 9);
  });
  it("is finite at the range limits", () => {
    for (const cone of [2, 160]) {
      for (const pen of [0, 0.5, 1]) {
        const v = spotCandela(15000, cone, pen);
        expect(Number.isFinite(v)).toBe(true);
        expect(v).toBeGreaterThan(0);
      }
    }
    for (const [w, h] of [
      [0.05, 0.05],
      [10, 10],
      [0.05, 10],
    ] as const) {
      const v = softboxNits(15000, w, h);
      expect(Number.isFinite(v)).toBe(true);
      expect(v).toBeGreaterThan(0);
    }
  });
  it("gives zero for zero lumens", () => {
    expect(spotCandela(0, 40, 0.2)).toBe(0);
    expect(pointCandela(0)).toBe(0);
    expect(softboxNits(0, 1, 1)).toBe(0);
  });
  it("clamps out-of-range input instead of throwing or returning non-finite values", () => {
    expect(spotCandela(1000, 0, 0.2)).toBe(spotCandela(1000, 2, 0.2));
    expect(spotCandela(1000, 360, 0.2)).toBe(spotCandela(1000, 160, 0.2));
    expect(spotCandela(1000, 40, -1)).toBe(spotCandela(1000, 40, 0));
    expect(spotCandela(1000, 40, 5)).toBe(spotCandela(1000, 40, 1));
    expect(spotCandela(1000, 40, NaN)).toBe(spotCandela(1000, 40, 0));
    expect(softboxNits(1000, 0, 0)).toBe(softboxNits(1000, 0.05, 0.05));
    expect(softboxNits(1000, 100, 100)).toBe(softboxNits(1000, 10, 10));
    expect(spotCandela(-5, 40, 0.2)).toBe(0);
    expect(pointCandela(-5)).toBe(0);
    expect(spotCandela(NaN, NaN, NaN)).toBe(0);
    expect(pointCandela(NaN)).toBe(0);
    expect(softboxNits(Infinity, NaN, NaN)).toBe(0);
  });
  it("limits shadow casters to four, skipping panels, disabled and hidden lights (a monolight casts)", () => {
    const lights = [
      light("a", "sun"),
      light("soft", "panel"),
      light("off", "spot", { enabled: false }),
      light("hidden", "point", { visible: false }),
      light("noshadow", "spot", { castShadow: false }),
      light("b", "spot"),
      light("c", "point"),
      light("d", "mono"),
      light("e", "point"),
    ];
    expect(MAX_SHADOW_CASTERS).toBe(4);
    expect(shadowCasterIds(lights)).toEqual(["a", "b", "c", "d"]);
  });
  it("a soft-boxed lamp that casts takes one of the four (its shadow proxy casts); one that does not, none", () => {
    const box = { ...SOFTBOX_DEFAULTS };
    expect(
      shadowCasterIds([
        light("boxed", "mono", { modifier: box }),
        light("quiet", "mono", { modifier: box, castShadow: false }),
        light("b", "spot"),
        light("c", "spot"),
        light("d", "spot"),
        light("e", "spot"),
      ]),
    ).toEqual(["boxed", "b", "c", "d"]);
  });
  it("returns fewer than four when fewer qualify, and none for an empty list", () => {
    expect(
      shadowCasterIds([
        light("a", "sun"),
        light("s", "panel", { castShadow: true }),
      ]),
    ).toEqual(["a"]);
    expect(shadowCasterIds([])).toEqual([]);
  });
});
