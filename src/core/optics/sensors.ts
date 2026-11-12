import type { SensorPreset } from '../schema/types';

/** Sensor sizes in millimetres (width by height) for each named preset. Choosing one sets the camera's sensor width and height. */
export const SENSOR_PRESETS: Readonly<Record<Exclude<SensorPreset, 'custom'>, Readonly<{ width: number; height: number }>>> = Object.freeze({
  'full-frame': Object.freeze({ width: 36, height: 24 }),
  'super-35': Object.freeze({ width: 24.89, height: 18.66 }),
  'micro-four-thirds': Object.freeze({ width: 17.3, height: 13 }),
});
