// @vitest-environment jsdom
import { createHoldDetector, HOLD_MS, HOLD_SLOP_PX, type HoldEvent, type HoldPick } from './hold'

type Opts = { kind?: string; button?: number; primary?: boolean }

function pointer(type: string, id: number, x: number, y: number, o: Opts = {}): PointerEvent {
  return new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    pointerId: id,
    pointerType: o.kind ?? 'touch',
    isPrimary: o.primary ?? id === 1,
    clientX: x,
    clientY: y,
    button: type === 'pointermove' ? -1 : (o.button ?? 0),
  })
}

const hit = { nodeId: 'node-1', floorPoint: { x: 1, y: 0, z: 2 } }

function setup(accepts?: (x: number, y: number) => boolean) {
  document.body.innerHTML = ''
  const el = document.createElement('div')
  const elsewhere = document.createElement('button')
  document.body.append(el, elsewhere)
  const pick = vi.fn<HoldPick>(() => hit)
  const onHold = vi.fn<(e: HoldEvent) => void>()
  const release = vi.fn<(id: number) => void>()
  const stop = createHoldDetector(el, pick, onHold, release, accepts ? { accepts } : undefined)
  return { el, elsewhere, pick, onHold, release, stop }
}

let stops: (() => void)[] = []
beforeEach(() => {
  vi.useFakeTimers()
  stops = []
})
afterEach(() => {
  for (const s of stops) s()
  vi.useRealTimers()
})
function detector(accepts?: (x: number, y: number) => boolean) {
  const d = setup(accepts)
  stops.push(d.stop)
  return d
}

it('fires once for a press held 400 ms with moves under 10 px, with the pick result, and releases the pointer', () => {
  const { el, pick, onHold, release } = detector()
  el.dispatchEvent(pointer('pointerdown', 1, 200, 300))
  el.dispatchEvent(pointer('pointermove', 1, 206, 305))
  vi.advanceTimersByTime(HOLD_MS - 1)
  expect(onHold).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  expect(onHold).toHaveBeenCalledTimes(1)
  expect(onHold).toHaveBeenCalledWith({ pointerId: 1, client: { x: 206, y: 305 }, nodeId: 'node-1', floorPoint: { x: 1, y: 0, z: 2 }, button: 'touch' })
  expect(pick).toHaveBeenCalledWith(206, 305)
  expect(release).toHaveBeenCalledWith(1)
  // The pointer was dropped before the ring was asked for, so the orbit and gizmo have let go of it by then.
  expect(release.mock.invocationCallOrder[0]).toBeLessThan(onHold.mock.invocationCallOrder[0]!)
  vi.advanceTimersByTime(HOLD_MS * 3)
  el.dispatchEvent(pointer('pointerup', 1, 206, 305))
  expect(onHold).toHaveBeenCalledTimes(1)
})

it('fires nothing when the pointer moves 11 px before the hold time', () => {
  const { el, onHold, release } = detector()
  el.dispatchEvent(pointer('pointerdown', 1, 200, 300))
  el.dispatchEvent(pointer('pointermove', 1, 200 + HOLD_SLOP_PX + 1, 300))
  // Coming back near the start does not start the hold again: the gesture is an orbit (or a drag) now.
  el.dispatchEvent(pointer('pointermove', 1, 200, 300))
  vi.advanceTimersByTime(HOLD_MS * 2)
  expect(onHold).not.toHaveBeenCalled()
  expect(release).not.toHaveBeenCalled()
})

it('allows a move of exactly 10 px', () => {
  const { el, onHold } = detector()
  el.dispatchEvent(pointer('pointerdown', 1, 200, 300))
  el.dispatchEvent(pointer('pointermove', 1, 206, 308))
  vi.advanceTimersByTime(HOLD_MS)
  expect(onHold).toHaveBeenCalledTimes(1)
})

it('fires nothing when the pointer comes up before the hold time', () => {
  const { el, onHold } = detector()
  el.dispatchEvent(pointer('pointerdown', 1, 200, 300))
  vi.advanceTimersByTime(HOLD_MS - 50)
  el.dispatchEvent(pointer('pointerup', 1, 200, 300))
  vi.advanceTimersByTime(HOLD_MS)
  expect(onHold).not.toHaveBeenCalled()
})

it('fires nothing when the pointer is cancelled before the hold time', () => {
  const { el, onHold } = detector()
  el.dispatchEvent(pointer('pointerdown', 1, 200, 300))
  el.dispatchEvent(pointer('pointercancel', 1, 200, 300))
  vi.advanceTimersByTime(HOLD_MS)
  expect(onHold).not.toHaveBeenCalled()
})

it('fires at once for a context menu (a right-click), as a right-button hold, and prevents the browser menu', () => {
  const { el, onHold, release } = detector()
  el.dispatchEvent(pointer('pointerdown', 7, 50, 60, { kind: 'mouse', button: 2 }))
  const menu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 50, clientY: 60, button: 2 })
  el.dispatchEvent(menu)
  expect(menu.defaultPrevented).toBe(true)
  expect(onHold).toHaveBeenCalledTimes(1)
  expect(onHold).toHaveBeenCalledWith({ pointerId: 7, client: { x: 50, y: 60 }, nodeId: 'node-1', floorPoint: { x: 1, y: 0, z: 2 }, button: 'right' })
  // The right button's press (an orbit pan) is dropped.
  expect(release).toHaveBeenCalledWith(7)
  // A right press is never a hold of its own.
  vi.advanceTimersByTime(HOLD_MS * 2)
  expect(onHold).toHaveBeenCalledTimes(1)
})

it('a right-button drag (an orbit pan) opens no ring when its context menu comes at the release (Windows), and still prevents the browser menu', () => {
  const { el, onHold } = detector()
  el.dispatchEvent(pointer('pointerdown', 7, 50, 60, { kind: 'mouse', button: 2 }))
  window.dispatchEvent(pointer('pointermove', 7, 50 + HOLD_SLOP_PX + 20, 60, { kind: 'mouse' }))
  window.dispatchEvent(pointer('pointerup', 7, 50 + HOLD_SLOP_PX + 20, 60, { kind: 'mouse', button: 2 }))
  const menu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 50 + HOLD_SLOP_PX + 20, clientY: 60, button: 2 })
  el.dispatchEvent(menu)
  expect(menu.defaultPrevented).toBe(true)
  expect(onHold).not.toHaveBeenCalled()
  // A right-click that stays within the allowance, released before its menu, still opens the ring.
  el.dispatchEvent(pointer('pointerdown', 8, 50, 60, { kind: 'mouse', button: 2 }))
  window.dispatchEvent(pointer('pointermove', 8, 52, 61, { kind: 'mouse' }))
  window.dispatchEvent(pointer('pointerup', 8, 52, 61, { kind: 'mouse', button: 2 }))
  el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 52, clientY: 61, button: 2 }))
  expect(onHold).toHaveBeenCalledTimes(1)
})

it('cancels a pending hold when a second finger goes down (a pinch)', () => {
  const { el, onHold } = detector()
  el.dispatchEvent(pointer('pointerdown', 1, 200, 300))
  el.dispatchEvent(pointer('pointerdown', 2, 400, 300, { primary: false }))
  vi.advanceTimersByTime(HOLD_MS * 2)
  // The first finger lifting leaves the second down: it never went down alone, so it is no hold either.
  el.dispatchEvent(pointer('pointerup', 1, 200, 300))
  vi.advanceTimersByTime(HOLD_MS * 2)
  expect(onHold).not.toHaveBeenCalled()
})

it('names a held mouse button a held click', () => {
  const { el, onHold } = detector()
  el.dispatchEvent(pointer('pointerdown', 1, 200, 300, { kind: 'mouse' }))
  vi.advanceTimersByTime(HOLD_MS)
  expect(onHold.mock.calls[0]![0].button).toBe('hold-mouse')
})

it('swallows the click that follows a hold, and only that one', () => {
  const { el, elsewhere, onHold } = detector()
  const clicked = vi.fn()
  el.addEventListener('click', clicked)
  elsewhere.addEventListener('click', clicked)
  el.dispatchEvent(pointer('pointerdown', 1, 200, 300, { kind: 'mouse' }))
  vi.advanceTimersByTime(HOLD_MS)
  expect(onHold).toHaveBeenCalledTimes(1)
  el.dispatchEvent(pointer('pointerup', 1, 200, 300, { kind: 'mouse' }))
  const after = new MouseEvent('click', { bubbles: true, cancelable: true })
  document.body.dispatchEvent(after)
  expect(after.defaultPrevented).toBe(true)
  // A tap that follows (on a ring item, say) is a click like any other.
  elsewhere.dispatchEvent(pointer('pointerdown', 1, 10, 10, { kind: 'mouse' }))
  elsewhere.dispatchEvent(pointer('pointerup', 1, 10, 10, { kind: 'mouse' }))
  elsewhere.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  expect(clicked).toHaveBeenCalledTimes(1)
})

it('a held mouse whose release was lost (let go outside the window): its next press is a new one, and that tap’s click is not swallowed (deferred-minors A3)', () => {
  const { el, elsewhere, onHold } = detector()
  const clicked = vi.fn()
  elsewhere.addEventListener('click', clicked)
  el.dispatchEvent(pointer('pointerdown', 1, 200, 300, { kind: 'mouse' }))
  vi.advanceTimersByTime(HOLD_MS)
  expect(onHold).toHaveBeenCalledTimes(1)
  // No pointerup, no click: the release was lost. The mouse (always pointer 1) then taps a button.
  vi.advanceTimersByTime(5000)
  elsewhere.dispatchEvent(pointer('pointerdown', 1, 10, 10, { kind: 'mouse' }))
  elsewhere.dispatchEvent(pointer('pointerup', 1, 10, 10, { kind: 'mouse' }))
  elsewhere.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  expect(clicked).toHaveBeenCalledTimes(1)
})

it('stops swallowing clicks shortly after the held pointer comes up, when no click came', () => {
  const { el, onHold } = detector()
  const clicked = vi.fn()
  el.addEventListener('click', clicked)
  el.dispatchEvent(pointer('pointerdown', 1, 200, 300))
  vi.advanceTimersByTime(HOLD_MS)
  expect(onHold).toHaveBeenCalledTimes(1)
  el.dispatchEvent(pointer('pointerup', 1, 200, 300))
  vi.advanceTimersByTime(1000)
  el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  expect(clicked).toHaveBeenCalledTimes(1)
})

it('prevents the context menu of a touch long-press without firing a second time', () => {
  const { el, onHold } = detector()
  el.dispatchEvent(pointer('pointerdown', 1, 200, 300))
  vi.advanceTimersByTime(HOLD_MS)
  const menu = new PointerEvent('contextmenu', { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'touch', clientX: 200, clientY: 300 })
  el.dispatchEvent(menu)
  expect(menu.defaultPrevented).toBe(true)
  expect(onHold).toHaveBeenCalledTimes(1)
})

it('ignores presses and context menus outside the area it accepts (the camera view), but still prevents their browser menu', () => {
  const { el, onHold, release } = detector((x) => x < 500)
  el.dispatchEvent(pointer('pointerdown', 1, 600, 300))
  vi.advanceTimersByTime(HOLD_MS * 2)
  const menu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 600, clientY: 300 })
  el.dispatchEvent(menu)
  expect(menu.defaultPrevented).toBe(true)
  expect(onHold).not.toHaveBeenCalled()
  expect(release).not.toHaveBeenCalled()
  // A finger resting there does not cancel a hold in the accepted area either.
  el.dispatchEvent(pointer('pointerdown', 2, 200, 300))
  vi.advanceTimersByTime(HOLD_MS)
  expect(onHold).toHaveBeenCalledTimes(1)
})

it('turns off the long-press callout and text selection on the element while installed, and stops on clean-up', () => {
  document.body.innerHTML = ''
  const el = document.createElement('div')
  document.body.append(el)
  el.style.userSelect = 'text'
  const onHold = vi.fn()
  const stop = createHoldDetector(el, () => hit, onHold, () => {})
  expect(el.style.userSelect).toBe('none')
  stop()
  expect(el.style.userSelect).toBe('text')
  el.dispatchEvent(pointer('pointerdown', 1, 200, 300))
  vi.advanceTimersByTime(HOLD_MS)
  expect(onHold).not.toHaveBeenCalled()
  const menu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
  el.dispatchEvent(menu)
  expect(menu.defaultPrevented).toBe(false)
})

it("lets a second finger's tap through while the holding finger is still down (a tap on a ring item or outside it)", () => {
  const { el, elsewhere, onHold } = detector()
  el.dispatchEvent(pointer('pointerdown', 1, 200, 300))
  vi.advanceTimersByTime(HOLD_MS)
  expect(onHold).toHaveBeenCalledTimes(1)
  const clicked = vi.fn()
  elsewhere.addEventListener('click', clicked)
  elsewhere.dispatchEvent(pointer('pointerdown', 2, 10, 10, { primary: false }))
  elsewhere.dispatchEvent(pointer('pointerup', 2, 10, 10, { primary: false }))
  const click = new MouseEvent('click', { bubbles: true, cancelable: true })
  elsewhere.dispatchEvent(click)
  expect(click.defaultPrevented).toBe(false)
  expect(clicked).toHaveBeenCalledTimes(1)
})

it('a new primary press drops the wait of a pointer whose release was lost: only the new press can become a hold', () => {
  const { el, onHold } = detector()
  el.dispatchEvent(pointer('pointerdown', 1, 200, 300)) // its release is lost
  vi.advanceTimersByTime(HOLD_MS / 2)
  el.dispatchEvent(pointer('pointerdown', 2, 400, 300, { primary: true }))
  vi.advanceTimersByTime(HOLD_MS / 2)
  expect(onHold).not.toHaveBeenCalled()
  vi.advanceTimersByTime(HOLD_MS / 2)
  expect(onHold).toHaveBeenCalledTimes(1)
  expect(onHold.mock.calls[0]![0].pointerId).toBe(2)
})

it('a new primary press after a hold whose release was lost is a tap like any other: its click goes through', () => {
  const { el, onHold } = detector()
  el.dispatchEvent(pointer('pointerdown', 1, 200, 300)) // held, then its release is lost
  vi.advanceTimersByTime(HOLD_MS)
  expect(onHold).toHaveBeenCalledTimes(1)
  el.dispatchEvent(pointer('pointerdown', 2, 250, 300, { primary: true }))
  el.dispatchEvent(pointer('pointerup', 2, 250, 300, { primary: true }))
  const click = new MouseEvent('click', { bubbles: true, cancelable: true })
  el.dispatchEvent(click)
  expect(click.defaultPrevented).toBe(false)
})
