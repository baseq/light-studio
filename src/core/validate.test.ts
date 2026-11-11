import { describe, it, expect } from 'vitest';
import { parseFiniteNumber, parseScale } from './validate';

describe('parseFiniteNumber', () => {
  it.each([['1.5', 1.5], [' -2 ', -2], ['0', 0], ['.5', 0.5], ['1e2', 100]])('parses %s', (t, n) => {
    expect(parseFiniteNumber(t)).toBe(n);
  });
  it.each(['', '  ', 'abc', '1.2.3', 'NaN', 'Infinity', '-Infinity', '0x10', '1e999'])('rejects %s', (t) => {
    expect(parseFiniteNumber(t)).toBeNull();
  });
});

describe('parseScale', () => {
  it.each(['0', '-1', '0.0009', 'x'])('rejects scale %s', (t) => {
    expect(parseScale(t)).toBeNull();
  });
  it('accepts the minimum scale', () => {
    expect(parseScale('0.001')).toBe(0.001);
  });
});
