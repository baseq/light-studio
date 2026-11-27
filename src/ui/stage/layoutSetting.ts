/** Which screen the app shows: the classic toolbar and side panels, or the M3 stage screen. */
export type LayoutChoice = 'classic' | 'stages'

/** Where the choice is kept on this device (not in the scene). */
export const LAYOUT_KEY = 'light-studio:layout'

/** The device's `localStorage`, or null where touching it throws (site data blocked, an opaque origin). */
export function deviceStorage(): Storage | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

/**
 * The layout to show, read once at start: `?layout=new` in the address wins, then the choice stored on the device, then the classic
 * layout. Storage that is missing or throws counts as no stored choice.
 */
export function readLayoutChoice(search: string, storage: Storage | null): LayoutChoice {
  if (new URLSearchParams(search).get('layout') === 'new') return 'stages'
  try {
    return storage?.getItem(LAYOUT_KEY) === 'stages' ? 'stages' : 'classic'
  } catch {
    return 'classic'
  }
}

/** Stores the choice on the device; without storage (or when it refuses) nothing is stored. */
export function writeLayoutChoice(c: LayoutChoice, storage: Storage | null): void {
  try {
    storage?.setItem(LAYOUT_KEY, c)
  } catch {
    // Storage refused the write: the choice lasts for nothing more than this switch.
  }
}

type Navigation = {
  location: { href: string; reload(): void }
  history: { state: unknown; replaceState(data: unknown, unused: string, url: string): void }
}

/**
 * The scene menu's layout toggle: stores the choice, takes `layout` out of the address (an address with `?layout=new` would otherwise
 * win over the stored choice and "Use the classic layout" would do nothing) and reloads, since the layout is read once at start.
 */
export function switchLayout(c: LayoutChoice, storage: Storage | null = deviceStorage(), win: Navigation = window): void {
  writeLayoutChoice(c, storage)
  const url = new URL(win.location.href)
  if (url.searchParams.has('layout')) {
    url.searchParams.delete('layout')
    // `?e2e` is a bare flag: keep it bare rather than "e2e=".
    const search = url.searchParams.toString().replace(/=(?=&|$)/g, '')
    win.history.replaceState(win.history.state, '', `${url.pathname}${search ? `?${search}` : ''}${url.hash}`)
  }
  win.location.reload()
}
