import type { LightNode, LightType } from "../schema/types";

export type LightPreset = {
  id: string;
  label: string;
  lightType: LightType;
  patch: Partial<LightNode>;
};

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
    lightType: "softbox",
    patch: { intensity: 3000, colorKelvin: 5600, width: 0.3, height: 0.3 },
  },
  {
    id: "softbox",
    label: "Large soft box",
    lightType: "softbox",
    patch: { intensity: 15000, colorKelvin: 5600, width: 0.9, height: 1.2 },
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
