import { describe, expect, it } from 'vitest';
import { SENSOR_PRESETS } from './sensors';

describe('sensor presets', () => {
  it('has the documented sizes in millimetres', () => {
    expect(SENSOR_PRESETS).toEqual({
      'full-frame': { width: 36, height: 24 },
      'super-35': { width: 24.89, height: 18.66 },
      'micro-four-thirds': { width: 17.3, height: 13 },
    });
  });
});
