
/** Fraction of the picture the action-safe area covers. */
export const ACTION_SAFE = 0.93;
/** Fraction of the picture the title-safe area covers. */
export const TITLE_SAFE = 0.9;

const GUIDE_ASPECT = {
  '16:9': 16 / 9,
  '1.85:1': 1.85,
  '2.39:1': 2.39,
  '4:3': 4 / 3,
} as const;

/**
 * A frame guide: the whole gate, or a delivery aspect ratio. The same names as the schema's FrameGuide (frame.test.ts pins that); written
 * here so this module imports nothing and the browser tests can import it.
 */
export type GuideName = 'gate' | keyof typeof GUIDE_ASPECT;

/**
 * The delivery frame: the largest rectangle of the guide's aspect ratio (width / height) centred inside the sensor gate,
 * as fractions (0..1) of the gate's width and height, with x and y the top-left corner. 'gate' is the whole gate.
 * Sensor width and height in mm.
 */
export function deliveryFrame(
  sensorWidth: number,
  sensorHeight: number,
  guide: GuideName,
): { x: number; y: number; width: number; height: number } {
  if (guide === 'gate') return { x: 0, y: 0, width: 1, height: 1 };
  const aspect = GUIDE_ASPECT[guide];
  const gateAspect = sensorWidth / sensorHeight;
  const width = gateAspect > aspect ? aspect / gateAspect : 1;
  const height = gateAspect > aspect ? 1 : gateAspect / aspect;
  return { x: (1 - width) / 2, y: (1 - height) / 2, width, height };
}
