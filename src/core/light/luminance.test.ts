import { averageCoveredLuminance, luminanceOf, REC709_LUMINANCE } from './luminance';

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

describe('averageCoveredLuminance', () => {
  const px = (r: number, g: number, b: number, a: number) => [r, g, b, a]

  it('averages only covered pixels (alpha 1): empty space is left out, not counted as black', () => {
    const frame = Float32Array.from([...px(2, 2, 2, 1), ...px(0, 0, 0, 0), ...px(4, 4, 4, 1), ...px(0, 0, 0, 0)])
    expect(averageCoveredLuminance(frame)).toBeCloseTo(3, 12)
  })

  it('counts a covered black pixel as black', () => {
    expect(averageCoveredLuminance(Float32Array.from([...px(0, 0, 0, 1), ...px(2, 2, 2, 1)]))).toBeCloseTo(1, 12)
  })

  it('is null when nothing is covered', () => {
    expect(averageCoveredLuminance(new Float32Array(16))).toBeNull()
    expect(averageCoveredLuminance(new Float32Array(0))).toBeNull()
  })

  it('weights by Rec. 709 and counts non-finite pixels as 0', () => {
    expect(averageCoveredLuminance(Float32Array.from([...px(1, 0, 0, 1), ...px(NaN, 1, 1, 1)]))).toBeCloseTo(0.2126 / 2, 12)
  })
})
