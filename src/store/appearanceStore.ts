import { create } from 'zustand'

/** The interface's appearance as chosen (dark-appearance design, rule 1): following the device, or held light or dark. */
export type AppearanceChoice = 'automatic' | 'light' | 'dark'

/** Where the choice is kept on the device (not in the scene). */
export const APPEARANCE_KEY = 'lightStudio.appearance'
const CHOICES: readonly AppearanceChoice[] = ['automatic', 'light', 'dark']
const DEVICE_DARK = '(prefers-color-scheme: dark)'

type AppearanceState = {
  choice: AppearanceChoice
  /** What the device asks for (its dark mode). */
  deviceDark: boolean
  /** Whether the interface is dark now: the choice, or for Automatic the device's. */
  dark: boolean
  /** Sets the choice and keeps it on the device. Not undoable. */
  choose(choice: AppearanceChoice): void
}

const resolve = (choice: AppearanceChoice, deviceDark: boolean) => (choice === 'automatic' ? deviceDark : choice === 'dark')

function readChoice(): AppearanceChoice {
  try {
    const v = localStorage.getItem(APPEARANCE_KEY)
    return CHOICES.includes(v as AppearanceChoice) ? (v as AppearanceChoice) : 'automatic'
  } catch {
    return 'automatic'
  }
}

export const useAppearanceStore = create<AppearanceState>((set, get) => ({
  choice: 'automatic',
  deviceDark: false,
  dark: false,
  choose(choice) {
    try {
      localStorage.setItem(APPEARANCE_KEY, choice)
    } catch {
      // Storage blocked: the choice holds for this session.
    }
    set({ choice, dark: resolve(choice, get().deviceDark) })
  },
}))

/** Puts the appearance on the root element: the `dark` class the theme's colours key on, and `color-scheme` for form controls. */
function applyToRoot(dark: boolean): void {
  const root = document.documentElement
  root.classList.toggle('dark', dark)
  root.style.colorScheme = dark ? 'dark' : 'light'
}

/**
 * Starts the appearance: reads the stored choice and the device's setting, follows the device's changes, and keeps the root element in step.
 * Returns the disconnect.
 */
export function connectAppearance(): () => void {
  const query = typeof window.matchMedia === 'function' ? window.matchMedia(DEVICE_DARK) : null
  const choice = readChoice()
  const deviceDark = query?.matches ?? false
  useAppearanceStore.setState({ choice, deviceDark, dark: resolve(choice, deviceDark) })
  applyToRoot(useAppearanceStore.getState().dark)
  const onDevice = (e: { matches: boolean }) => useAppearanceStore.setState((s) => ({ deviceDark: e.matches, dark: resolve(s.choice, e.matches) }))
  query?.addEventListener?.('change', onDevice)
  const unsubscribe = useAppearanceStore.subscribe((s, prev) => {
    if (s.dark !== prev.dark) applyToRoot(s.dark)
  })
  return () => {
    query?.removeEventListener?.('change', onDevice)
    unsubscribe()
  }
}
