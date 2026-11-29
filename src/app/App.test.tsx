// @vitest-environment jsdom
import { render, screen, waitFor } from '@testing-library/react'

// jsdom cannot create a WebGL context.
vi.mock('../engine/Viewport', () => ({ Viewport: () => <div data-testid="viewport" /> }))

beforeEach(() => vi.resetModules())
afterEach(() => {
  vi.doUnmock('../storage')
  vi.doUnmock('../storage/sceneLock')
})

it('renders the stage screen (the only screen since M3: no title bar, the stage switch and the Add button) and the viewport', async () => {
  const { App } = await import('./App')
  render(<App />)
  expect(screen.getByRole('radiogroup', { name: 'Stage' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Add' })).toBeInTheDocument()
  expect(screen.queryByRole('toolbar')).toBeNull()
  expect(screen.getByTestId('viewport')).toBeInTheDocument()
})

it('says "Opening your scene…" where the save status goes while the session boots, and not after', async () => {
  let open!: () => void
  const gate = new Promise<void>((r) => (open = r))
  vi.doMock('../storage', async (original) => {
    const real = await original<typeof import('../storage')>()
    return { ...real, openStorage: async () => (await gate, Promise.reject(new real.StorageError('unavailable', 'none'))) }
  })
  const { App } = await import('./App')
  render(<App />)
  expect(screen.getByText('Opening your scene…')).toBeInTheDocument()
  open()
  await waitFor(() => expect(screen.queryByText('Opening your scene…')).toBeNull())
})

it('offers Reload on the read-only banner', async () => {
  vi.doMock('../storage', async (original) => {
    const real = await original<typeof import('../storage')>()
    const files = new Map<string, { id: string; title: string; modified: number; text: string }>()
    const scenes = {
      list: async () => [...files.values()],
      listIds: async () => [...files.keys()],
      read: async (id: string) => {
        const f = files.get(id)
        if (!f) throw new real.StorageError('not-found', id)
        return f.text
      },
      write: async (summary: { id: string; title: string; modified: number }, text: string) => void files.set(summary.id, { ...summary, text }),
      remove: async (id: string) => void files.delete(id),
    }
    return { ...real, openStorage: async () => ({ scenes, assets: real.createMemoryAssets() }) }
  })
  vi.doMock('../storage/sceneLock', () => ({ acquireSceneLock: async () => ({ held: false, release() {} }) }))
  const { App } = await import('./App')
  render(<App />)
  expect(await screen.findByText('This scene is open in another tab. This tab is read-only.')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument()
})

it('keeps the start-up loader while the scene opens and hides it once the session has booted', async () => {
  let open!: () => void
  const gate = new Promise<void>((r) => (open = r))
  vi.doMock('../storage', async (original) => {
    const real = await original<typeof import('../storage')>()
    return { ...real, openStorage: async () => (await gate, Promise.reject(new real.StorageError('unavailable', 'none'))) }
  })
  const loader = document.createElement('div')
  loader.id = 'boot-loader'
  document.body.append(loader)
  try {
    const { App } = await import('./App')
    render(<App />)
    expect(loader.classList.contains('boot-loader-hidden')).toBe(false)
    open()
    await waitFor(() => expect(loader.classList.contains('boot-loader-hidden')).toBe(true))
  } finally {
    loader.remove()
  }
})
