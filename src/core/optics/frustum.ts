import { horizontalFovDeg, verticalFovDeg } from './lens';

const DEG_TO_RAD = Math.PI / 180;

/**
 * Half the width and half the height, in metres, of the sensor gate's field of view at `distanceM` in front of the lens:
 * `distance * tan(fov / 2)` for the horizontal and vertical field of view. Sensor sizes and focal length in mm.
 */
export function gateHalfExtentsAt(sensorWidth: number, sensorHeight: number, focalLength: number, distanceM: number): { halfWidth: number; halfHeight: number } {
  return {
    halfWidth: distanceM * Math.tan((horizontalFovDeg(sensorWidth, focalLength) * DEG_TO_RAD) / 2),
    halfHeight: distanceM * Math.tan((verticalFovDeg(sensorHeight, focalLength) * DEG_TO_RAD) / 2),
  };
}
