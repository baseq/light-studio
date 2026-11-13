// @vitest-environment jsdom
import { consumeTouchMoves } from './touchMoves'

const touchMove = () => new TouchEvent('touchmove', { bubbles: true, cancelable: true })

it('cancels every touch move inside the element, so the browser makes no fling of a fast drag there', () => {
  const root = document.createElement('div')
  const canvas = document.createElement('canvas')
  root.append(canvas)
  document.body.append(root)
  const stop = consumeTouchMoves(root)
  const e = touchMove()
  canvas.dispatchEvent(e)
  expect(e.defaultPrevented).toBe(true)
  stop()
  const after = touchMove()
  canvas.dispatchEvent(after)
  expect(after.defaultPrevented).toBe(false)
  root.remove()
})

it('leaves touch moves outside the element alone', () => {
  const root = document.createElement('div')
  const outside = document.createElement('button')
  document.body.append(root, outside)
  const stop = consumeTouchMoves(root)
  const e = touchMove()
  outside.dispatchEvent(e)
  expect(e.defaultPrevented).toBe(false)
  stop()
  root.remove()
  outside.remove()
})
