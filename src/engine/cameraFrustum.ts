import { gateHalfExtentsAt } from '../core/optics/frustum';

/** The longest a camera's frustum is drawn, in metres: a focus distance beyond it is drawn out to here, without the focus rectangle. */
export const MAX_FRUSTUM_M = 30;

type Point = [number, number, number];

/**
 * Line-segment end points, in the camera's local space (it looks along -Z), of its frustum: four edges from the origin through the corners
 * of the sensor gate's field of view to the focus distance, and the rectangle of the focus plane there. A focus distance beyond
 * {@link MAX_FRUSTUM_M} draws the edges out to that length and leaves the rectangle out. Sensor sizes and focal length in mm.
 */
export function frustumPoints(sensorWidth: number, sensorHeight: number, focalLength: number, focusM: number): Point[] {
  const depth = Math.min(focusM, MAX_FRUSTUM_M);
  const { halfWidth: w, halfHeight: h } = gateHalfExtentsAt(sensorWidth, sensorHeight, focalLength, depth);
  const corners: Point[] = [[-w, -h, -depth], [w, -h, -depth], [w, h, -depth], [-w, h, -depth]];
  const points: Point[] = corners.flatMap((c): Point[] => [[0, 0, 0], c]);
  if (focusM <= MAX_FRUSTUM_M) corners.forEach((c, i) => points.push(c, corners[(i + 1) % 4] as Point));
  return points;
}
