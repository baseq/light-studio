import { describe, it, expect } from "vitest";
import { beamType, LIGHT_PRESETS, MONO_DEFAULTS } from "./presets";
import { SOFTBOX_DEFAULTS } from "./modifiers/softbox";
import { createLight } from "../schema/factory";
import { SceneNodeSchema } from "../schema/types";

describe("LIGHT_PRESETS", () => {
  it("every preset produces a valid light", () => {
    expect(LIGHT_PRESETS.length).toBe(7);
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
      "monolight",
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
      "led-panel": "panel",
      monolight: "mono",
      softbox: "mono",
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
    expect(by("fresnel")).toMatchObject({
      intensity: 15000,
      colorKelvin: 3200,
      coneDeg: 30,
      penumbra: 0.2,
    });
    expect(by("sun")).toMatchObject({ intensity: 100000, colorKelvin: 5600 });
    expect(by("moon")).toMatchObject({ intensity: 0.25, colorKelvin: 4100 });
  });
  it("Large soft box is a monolight with the default soft box; Monolight is bare", () => {
    expect(MONO_DEFAULTS).toEqual({
      coneDeg: 55,
      penumbra: 0.4,
      intensity: 20000,
      colorKelvin: 5600,
    });
    const preset = (id: string) => LIGHT_PRESETS.find((p) => p.id === id)!;
    const mono = preset("monolight");
    expect(mono).toMatchObject({ label: "Monolight", lightType: "mono" });
    expect(mono.patch).toEqual({ ...MONO_DEFAULTS, modifier: null });
    const box = preset("softbox");
    expect(box).toMatchObject({ label: "Large soft box", lightType: "mono" });
    expect(box.patch).toEqual({ ...MONO_DEFAULTS, modifier: SOFTBOX_DEFAULTS });
    // A light made from it holds its own copy of the box, not the frozen defaults.
    expect(box.patch.modifier).not.toBe(SOFTBOX_DEFAULTS);
    // A new monolight casts shadows (a converted old soft box keeps castShadow false).
    expect({ ...createLight(box.lightType, box.label), ...box.patch }.castShadow).toBe(true);
  });
});

describe("beamType (the bare lamp's emitter, until Tasks 4, 7 and 8 read emitterOf)", () => {
  it("a monolight shines as a spot; the rest as their own type", () => {
    expect(beamType({ lightType: "mono" })).toBe("spot");
    for (const t of ["spot", "panel", "point", "sun"] as const)
      expect(beamType({ lightType: t })).toBe(t);
  });
});
