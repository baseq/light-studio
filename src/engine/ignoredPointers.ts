/**
 * The pointers the viewport ignores: those that went down on the canvas outside the editor view (in the camera view). An id is ignored
 * from its press to its release or cancel. A mouse reuses one id for every press, and a release can be lost (the window loses focus
 * mid-press), so a press that is not ignored forgets its id, and losing the window's focus forgets every id.
 */
export type IgnoredPointers = {
  /** A press: `outside` when it went down outside the editor view. Returns whether the pointer is ignored from now on. */
  down(id: number, outside: boolean): boolean
  /** Whether a move of this pointer is to be stopped. */
  move(id: number): boolean
  /** A release or cancel: whether it is to be stopped. The pointer is forgotten. */
  end(id: number): boolean
  /** The window lost focus: releases may never arrive, so nothing is ignored any more. */
  blur(): void
}

export function createIgnoredPointers(): IgnoredPointers {
  const ids = new Set<number>()
  return {
    down(id, outside) {
      if (outside) ids.add(id)
      else ids.delete(id)
      return outside
    },
    move: (id) => ids.has(id),
    end: (id) => ids.delete(id),
    blur: () => ids.clear(),
  }
}
