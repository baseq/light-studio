// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import { useRef } from 'react'
import { expect, it } from 'vitest'
import { MenuBackdrop } from './MenuBackdrop'
import { Popup } from './Popup'

/**
 * iPad Safari clips a `position: fixed` element to an ancestor that scrolls (the toolbar scrolls sideways), so a menu rendered inside the
 * toolbar showed only the part over the toolbar's own strip (seen on a real iPad, iOS 18.7). Menus and their backdrops are rendered at
 * the page level instead, outside every scrolling ancestor.
 */
function Menu() {
  const anchor = useRef<HTMLButtonElement>(null)
  return (
    <div data-testid="scroller" style={{ overflowX: 'auto' }}>
      <div className="relative z-20">
        <MenuBackdrop onClose={() => {}} />
        <button ref={anchor}>Add</button>
        <Popup anchor={anchor}>
          <button>Box</button>
        </Popup>
      </div>
    </div>
  )
}

it('renders a menu and its backdrop at the page level, outside the scrolling toolbar', () => {
  render(<Menu />)
  const scroller = screen.getByTestId('scroller')
  const popup = screen.getByRole('button', { name: 'Box' }).parentElement!
  const backdrop = screen.getByTestId('menu-backdrop')
  expect(scroller.contains(popup)).toBe(false)
  expect(scroller.contains(backdrop)).toBe(false)
  expect(popup.parentElement).toBe(document.body)
  expect(backdrop.parentElement).toBe(document.body)
})

it('stacks the menu above its backdrop, and both below a modal dialog (z-50)', () => {
  render(<Menu />)
  const popup = screen.getByRole('button', { name: 'Box' }).parentElement!
  const backdrop = screen.getByTestId('menu-backdrop')
  const z = (el: HTMLElement) => Number(/\bz-(\d+)\b/.exec(el.className)?.[1])
  expect(z(popup)).toBeGreaterThan(z(backdrop))
  expect(z(popup)).toBeLessThan(50)
})
