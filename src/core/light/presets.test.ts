import { describe, it, expect } from "vitest";
import { LIGHT_PRESETS } from "./presets";
import { createLight } from "../schema/factory";
import { SceneNodeSchema } from "../schema/types";

describe("LIGHT_PRESETS", () => {
  it("every preset produces a valid light", () => {
    expect(LIGHT_PRESETS.length).toBe(6);
    for (const p of LIGHT_PRESETS) {
      const node = { ...createLight(p.lightType, p.label), ...p.patch };
      const parsed = SceneNodeSchema.safeParse(node);
      expect(parsed.success, p.id).toBe(true);
      if (parsed.success && parsed.data.kind === "light")
        expect(parsed.data.lightType).toBe(p.lightType);
    }
  });
  it("has unique ids and the documented types", () => {
    const ids = LIGHT_PRESETS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual([
      "practical",
      "led-panel",
      "softbox",
      "fresnel",
      "sun",
      "moon",
    ]);
    const types = Object.fromEntries(
      LIGHT_PRESETS.map((p) => [p.id, p.lightType]),
    );
    expect(types).toEqual({
      practical: "point",
      "led-panel": "softbox",
      softbox: "softbox",
      fresnel: "spot",
      sun: "sun",
      moon: "sun",
    });
  });
  it("carries the brief values", () => {
    const by = (id: string) => LIGHT_PRESETS.find((p) => p.id === id)!.patch;
    expect(by("practical")).toMatchObject({
      intensity: 800,
      colorKelvin: 2700,
    });
    expect(by("led-panel")).toMatchObject({
      intensity: 3000,
      colorKelvin: 5600,
      width: 0.3,
      height: 0.3,
    });
    expect(by("softbox")).toMatchObject({
      intensity: 15000,
      colorKelvin: 5600,
      width: 0.9,
      height: 1.2,
    });
    expect(by("fresnel")).toMatchObject({
      intensity: 15000,
      colorKelvin: 3200,
      coneDeg: 30,
      penumbra: 0.2,
    });
    expect(by("sun")).toMatchObject({ intensity: 100000, colorKelvin: 5600 });
    expect(by("moon")).toMatchObject({ intensity: 0.25, colorKelvin: 4100 });
  });
});
