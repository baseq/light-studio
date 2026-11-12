import { luminanceOf, REC709_LUMINANCE } from './luminance';

it('the Rec. 709 weights sum to 1', () => {
  expect(REC709_LUMINANCE).toEqual([0.2126, 0.7152, 0.0722]);
  expect(REC709_LUMINANCE[0] + REC709_LUMINANCE[1] + REC709_LUMINANCE[2]).toBeCloseTo(1, 12);
});

it('luminanceOf weights the channels and counts a non-finite result as 0', () => {
  expect(luminanceOf(1, 0, 0)).toBe(0.2126);
  expect(luminanceOf(0, 1, 0)).toBe(0.7152);
  expect(luminanceOf(0, 0, 1)).toBe(0.0722);
  expect(luminanceOf(2, 2, 2)).toBeCloseTo(2, 12);
  expect(luminanceOf(NaN, 1, 1)).toBe(0);
  expect(luminanceOf(Infinity, 0, 0)).toBe(0);
});
