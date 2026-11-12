import { createIgnoredPointers } from './ignoredPointers'

it('ignores a pointer from a press outside the editor view to its release', () => {
  const p = createIgnoredPointers()
  expect(p.down(1, true)).toBe(true)
  expect(p.move(1)).toBe(true)
  expect(p.move(2)).toBe(false)
  expect(p.end(1)).toBe(true)
  expect(p.move(1)).toBe(false)
  expect(p.end(1)).toBe(false)
})

it('a press inside the editor view with a reused id (the mouse) is not ignored, even when the earlier release was lost', () => {
  const p = createIgnoredPointers()
  p.down(1, true) // pressed in the camera view; its release never arrives
  expect(p.down(1, false)).toBe(false)
  expect(p.move(1)).toBe(false)
  expect(p.end(1)).toBe(false)
})

it('losing the window focus forgets every ignored pointer', () => {
  const p = createIgnoredPointers()
  p.down(1, true)
  p.down(7, true)
  p.blur()
  expect(p.move(1)).toBe(false)
  expect(p.move(7)).toBe(false)
  expect(p.end(7)).toBe(false)
})
