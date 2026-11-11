import { describe, it, expect } from "vitest";
import {
  MAX_SHADOW_CASTERS,
  pointCandela,
  shadowCasterIds,
  softboxNits,
  spotCandela,
} from "./photometry";
import { createLight } from "../schema/factory";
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
    expect(spotCandela(1000, 60)).toBeCloseTo(
      1000 / (2 * Math.PI * (1 - Math.cos(Math.PI / 6))),
      6,
    );
  });
  it("a narrower cone is more intense", () => {
    expect(spotCandela(1000, 20)).toBeGreaterThan(spotCandela(1000, 60));
  });
  it("converts point and soft-box output", () => {
    expect(pointCandela(4 * Math.PI)).toBeCloseTo(1, 9);
    expect(softboxNits(Math.PI, 1, 1)).toBeCloseTo(1, 9);
    expect(softboxNits(Math.PI, 0.5, 2)).toBeCloseTo(1, 9);
  });
  it("is finite at the range limits", () => {
    for (const cone of [2, 160]) {
      const v = spotCandela(15000, cone);
      expect(Number.isFinite(v)).toBe(true);
      expect(v).toBeGreaterThan(0);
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
    expect(spotCandela(0, 40)).toBe(0);
    expect(pointCandela(0)).toBe(0);
    expect(softboxNits(0, 1, 1)).toBe(0);
  });
  it("clamps out-of-range input instead of throwing or returning non-finite values", () => {
    expect(spotCandela(1000, 0)).toBe(spotCandela(1000, 2));
    expect(spotCandela(1000, 360)).toBe(spotCandela(1000, 160));
    expect(softboxNits(1000, 0, 0)).toBe(softboxNits(1000, 0.05, 0.05));
    expect(softboxNits(1000, 100, 100)).toBe(softboxNits(1000, 10, 10));
    expect(spotCandela(-5, 40)).toBe(0);
    expect(pointCandela(-5)).toBe(0);
    expect(spotCandela(NaN, NaN)).toBe(0);
    expect(pointCandela(NaN)).toBe(0);
    expect(softboxNits(Infinity, NaN, NaN)).toBe(0);
  });
  it("limits shadow casters to four, skipping soft boxes, disabled and hidden lights", () => {
    const lights = [
      light("a", "sun"),
      light("soft", "softbox"),
      light("off", "spot", { enabled: false }),
      light("hidden", "point", { visible: false }),
      light("noshadow", "spot", { castShadow: false }),
      light("b", "spot"),
      light("c", "point"),
      light("d", "spot"),
      light("e", "point"),
    ];
    expect(MAX_SHADOW_CASTERS).toBe(4);
    expect(shadowCasterIds(lights)).toEqual(["a", "b", "c", "d"]);
  });
  it("returns fewer than four when fewer qualify, and none for an empty list", () => {
    expect(
      shadowCasterIds([
        light("a", "sun"),
        light("s", "softbox", { castShadow: true }),
      ]),
    ).toEqual(["a"]);
    expect(shadowCasterIds([])).toEqual([]);
  });
});
