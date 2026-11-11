import type { Patch } from 'immer';
import { describe, expect, it } from 'vitest';
import { HISTORY_LIMIT, PatchHistory } from './history';

const p = (v: number): Patch[] => [{ op: 'replace', path: ['x'], value: v }];

describe('PatchHistory', () => {
  it('an empty gesture leaves no entry', () => {
    const h = new PatchHistory();
    h.beginGesture();
    h.endGesture();
    expect(h.canUndo).toBe(false);
  });
  it('undo on empty history returns null', () => {
    expect(new PatchHistory().undo()).toBeNull();
    expect(new PatchHistory().redo()).toBeNull();
  });
  it('undo during an open gesture closes it and returns the merged inverse', () => {
    const h = new PatchHistory();
    h.beginGesture();
    h.record(p(1), p(0));
    h.record(p(2), p(1));
    expect(h.undo()).toEqual([...p(1), ...p(0)]);
    expect(h.canUndo).toBe(false);
    expect(h.canRedo).toBe(true);
    expect(h.redo()).toEqual([...p(1), ...p(2)]);
  });
  it('record clears redo', () => {
    const h = new PatchHistory();
    h.record(p(1), p(0));
    h.undo();
    h.record(p(2), p(0));
    expect(h.canRedo).toBe(false);
  });
  it('drops the oldest entry beyond the limit', () => {
    const h = new PatchHistory();
    for (let i = 0; i < HISTORY_LIMIT + 1; i++) h.record(p(i), p(i - 1));
    let n = 0;
    while (h.undo()) n++;
    expect(n).toBe(HISTORY_LIMIT);
  });
});
