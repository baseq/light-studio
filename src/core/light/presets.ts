import type { LightNode, LightType } from "../schema/types";
import { SOFTBOX_DEFAULTS } from "./modifiers/softbox";

export type LightPreset = {
  id: string;
  label: string;
  lightType: LightType;
  patch: Partial<LightNode>;
};

/**
 * A new monolight: a typical 300 W-class COB lamp (about 20 000 lumens at daylight) with its 55° standard reflector. The reflector's cone
 * and edge softness are the lamp's `coneDeg` and `penumbra`, editable as for a spot.
 */
export const MONO_DEFAULTS = Object.freeze({
  coneDeg: 55,
  penumbra: 0.4,
  intensity: 20000,
  colorKelvin: 5600,
});

/** How a light's beam behaves where code branches on it: a monolight shines as a spot. */
export type BeamType = "spot" | "panel" | "point" | "sun";

/**
 * The beam a light shines with. A monolight is a spot of its reflector's cone; until the soft box is rendered (light-modifiers Task 4) it
 * stays one even with a box fitted. Temporary: replaced by `emitterOf` (src/core/light/emitter.ts, Task 3).
 */
export function beamType(light: { lightType: LightType }): BeamType {
  return light.lightType === "mono" ? "spot" : light.lightType;
}

/**
 * Starting points for common light sources. The values are typical, round figures for each kind of
 * fixture, not manufacturer data. `intensity` is lux for the sun and lumens for everything else;
 * `patch` is applied over `createLight(lightType, ...)`.
 */
export const LIGHT_PRESETS: readonly LightPreset[] = [
  {
    id: "practical",
    label: "Practical bulb",
    lightType: "point",
    patch: { intensity: 800, colorKelvin: 2700 },
  },
  {
    id: "led-panel",
    label: "Small LED panel",
    lightType: "panel",
    patch: { intensity: 3000, colorKelvin: 5600, width: 0.3, height: 0.3 },
  },
  {
    id: "monolight",
    label: "Monolight",
    lightType: "mono",
    patch: { ...MONO_DEFAULTS, modifier: null },
  },
  {
    // A monolight with the default soft box (90 x 120 cm) fitted.
    id: "softbox",
    label: "Large soft box",
    lightType: "mono",
    patch: { ...MONO_DEFAULTS, modifier: { ...SOFTBOX_DEFAULTS } },
  },
  {
    id: "fresnel",
    label: "Fresnel spot",
    lightType: "spot",
    patch: { intensity: 15000, colorKelvin: 3200, coneDeg: 30, penumbra: 0.2 },
  },
  {
    id: "sun",
    label: "Sun",
    lightType: "sun",
    patch: { intensity: 100000, colorKelvin: 5600 },
  },
  {
    id: "moon",
    label: "Moon",
    lightType: "sun",
    patch: { intensity: 0.25, colorKelvin: 4100 },
  },
];
