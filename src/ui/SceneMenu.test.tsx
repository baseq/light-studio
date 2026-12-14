// @vitest-environment jsdom
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createEmptyScene } from '../core/schema/factory'
import { useDocumentStore } from '../store/documentStore'
import { useAppearanceStore } from '../store/appearanceStore'
import { SceneMenu } from './SceneMenu'

afterEach(() => {
  localStorage.clear()
  useAppearanceStore.setState({ choice: 'automatic', deviceDark: false, dark: false })
})

beforeEach(() => {
  useDocumentStore.getState().setReadOnly(false)
  useDocumentStore.getState().load(createEmptyScene('Kitchen', 0))
})

const storage = { list: async () => [{ id: 'a', title: 'Kitchen', modified: 1 }] }

function setup() {
  render(
    <>
      <SceneMenu storage={storage} sceneId="a" onNew={() => {}} onOpen={() => {}} onDelete={() => {}} />
      <div data-testid="outside">viewport</div>
    </>,
  )
}

it.each([
  ['the menu', async () => {}],
  ['the scene list', async () => void (await userEvent.click(screen.getByRole('button', { name: 'Open…' })))],
])('%s closes on Escape and on a press outside it', async (_, deeper) => {
  setup()
  const button = screen.getByRole('button', { name: /^Scene menu/ })
  await userEvent.click(button)
  await deeper()
  expect(button).toHaveAttribute('aria-expanded', 'true')
  await userEvent.keyboard('{Escape}')
  expect(button).toHaveAttribute('aria-expanded', 'false')
  await userEvent.click(button)
  await deeper()
  await userEvent.click(screen.getByTestId('menu-backdrop'))
  expect(button).toHaveAttribute('aria-expanded', 'false')
})

it('names the button with the full scene title and shows it as a tooltip', () => {
  setup()
  const button = screen.getByRole('button', { name: 'Scene menu: Kitchen' })
  expect(button).toHaveAttribute('title', 'Kitchen')
})

it('puts focus back on the button when Escape or a tap outside closes the menu', async () => {
  setup()
  const button = screen.getByRole('button', { name: /^Scene menu/ })
  await userEvent.click(screen.getByRole('button', { name: /^Scene menu/ }))
  screen.getByRole('button', { name: 'New scene' }).focus()
  await userEvent.keyboard('{Escape}')
  expect(button).toHaveFocus()
  await userEvent.click(button)
  screen.getByRole('button', { name: 'New scene' }).focus()
  await userEvent.click(screen.getByTestId('menu-backdrop'))
  expect(button).toHaveFocus()
})

it('offers no layout to switch to: the stage screen is the only one (M3)', async () => {
  setup()
  await userEvent.click(screen.getByRole('button', { name: /^Scene menu/ }))
  expect(screen.getByRole('button', { name: 'New scene' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /^Use the/ })).toBeNull()
})

it('offers Appearance: Automatic, Light or Dark, the choice marked; choosing keeps the menu open and edits no scene (dark-appearance design)', async () => {
  localStorage.clear()
  useAppearanceStore.setState({ choice: 'automatic', deviceDark: false, dark: false })
  setup()
  await userEvent.click(screen.getByRole('button', { name: /^Scene menu/ }))
  const group = screen.getByRole('radiogroup', { name: 'Appearance' })
  const radios = within(group).getAllByRole('radio')
  expect(radios.map((r) => r.textContent)).toEqual(['Automatic', 'Light', 'Dark'])
  expect(within(group).getByRole('radio', { name: 'Automatic' })).toHaveAttribute('aria-checked', 'true')
  const doc = useDocumentStore.getState().doc
  await userEvent.click(within(group).getByRole('radio', { name: 'Dark' }))
  expect(useAppearanceStore.getState()).toMatchObject({ choice: 'dark', dark: true })
  expect(within(group).getByRole('radio', { name: 'Dark' })).toHaveAttribute('aria-checked', 'true')
  expect(within(group).getByRole('radio', { name: 'Automatic' })).toHaveAttribute('aria-checked', 'false')
  expect(useDocumentStore.getState().doc).toBe(doc)
})

it('Appearance has one Tab stop; the arrow keys move and choose, wrapping (deferred-minors B1)', async () => {
  localStorage.clear()
  useAppearanceStore.setState({ choice: 'automatic', deviceDark: false, dark: false })
  setup()
  await userEvent.click(screen.getByRole('button', { name: /^Scene menu/ }))
  const group = screen.getByRole('radiogroup', { name: 'Appearance' })
  const radio = (name: string) => within(group).getByRole('radio', { name })
  expect([radio('Automatic').tabIndex, radio('Light').tabIndex, radio('Dark').tabIndex]).toEqual([0, -1, -1])
  radio('Automatic').focus()
  await userEvent.keyboard('{ArrowRight}')
  expect(useAppearanceStore.getState().choice).toBe('light')
  expect(radio('Light')).toHaveFocus()
  expect(radio('Light').tabIndex).toBe(0)
  await userEvent.keyboard('{ArrowLeft}{ArrowLeft}')
  expect(useAppearanceStore.getState().choice).toBe('dark')
  expect(radio('Dark')).toHaveFocus()
})

describe('the New scene dialog (M3 Task 5b)', () => {
  function open(onNew = vi.fn()) {
    render(<SceneMenu storage={storage} sceneId="a" onNew={onNew} onOpen={() => {}} onDelete={() => {}} />)
    return onNew
  }
  async function newScene() {
    await userEvent.click(screen.getByRole('button', { name: /^Scene menu/ }))
    await userEvent.click(screen.getByRole('button', { name: 'New scene' }))
  }
  const field = (name: string) => screen.getByLabelText(name)

  it('opens a dialog with the four sizes, the sound stage chosen, and Width, Depth and Height set from it', async () => {
    const onNew = open()
    await newScene()
    const dialog = screen.getByRole('dialog', { name: 'New scene' })
    expect(dialog).toBeInTheDocument()
    // A labelled group of native radios (review M5): "Size" is shown, and names the group.
    const group = screen.getByRole('radiogroup', { name: 'Size' })
    expect(screen.getByText('Size', { selector: '#' + group.getAttribute('aria-labelledby') })).toBeVisible()
    const radios = screen.getAllByRole('radio')
    expect(radios.map((r) => r.closest('label')?.textContent)).toEqual(['Small room6 × 6 × 3 m', 'Studio12 × 12 × 6 m', 'Sound stage20 × 20 × 8 m', 'Outdoor100 × 100 × 30 m'])
    for (const r of radios) expect(r).toHaveAttribute('type', 'radio')
    expect(screen.getByRole('radio', { name: /^Sound stage/ })).toBeChecked()
    expect(field('Width value')).toHaveValue('20')
    expect(field('Depth value')).toHaveValue('20')
    expect(field('Height value')).toHaveValue('8')
    expect(field('Width')).toHaveAttribute('type', 'range')
    expect(onNew).not.toHaveBeenCalled()
  })

  it('a size changes the fields; the fields can then be edited; Create makes the scene with them, once', async () => {
    const onNew = open()
    await newScene()
    await userEvent.click(screen.getByRole('radio', { name: /^Small room/ }))
    expect(screen.getByRole('radio', { name: /^Small room/ })).toBeChecked()
    expect([field('Width value'), field('Depth value'), field('Height value')].map((f) => (f as HTMLInputElement).value)).toEqual(['6', '6', '3'])
    await userEvent.clear(field('Depth value'))
    await userEvent.type(field('Depth value'), '7.5{Enter}')
    await userEvent.click(screen.getByRole('button', { name: 'Create' }))
    expect(onNew).toHaveBeenCalledTimes(1)
    expect(onNew).toHaveBeenCalledWith({ width: 6, depth: 7.5, height: 3 })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('the arrow keys move between the sizes and set the fields (review M5)', async () => {
    open()
    await newScene()
    screen.getByRole('radio', { name: /^Sound stage/ }).focus()
    await userEvent.keyboard('{ArrowRight}')
    expect(screen.getByRole('radio', { name: /^Outdoor/ })).toBeChecked()
    expect(screen.getByRole('radio', { name: /^Outdoor/ })).toHaveFocus()
    expect(field('Width value')).toHaveValue('100')
    await userEvent.keyboard('{ArrowLeft}{ArrowLeft}')
    expect(screen.getByRole('radio', { name: /^Studio/ })).toBeChecked()
    expect(field('Height value')).toHaveValue('6')
  })

  it('Cancel (or Escape) closes it and leaves the current scene', async () => {
    const onNew = open()
    const before = useDocumentStore.getState().doc
    await newScene()
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    await newScene()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(onNew).not.toHaveBeenCalled()
    expect(useDocumentStore.getState().doc).toBe(before)
    expect(useDocumentStore.getState().canUndo).toBe(false)
  })

  it('a slider in the dialog edits no document (no undo step)', async () => {
    open()
    await newScene()
    fireEvent.input(field('Width'), { target: { value: '30' } })
    fireEvent.change(field('Width'), { target: { value: '30' } })
    expect(field('Width value')).toHaveValue('30')
    expect(useDocumentStore.getState().canUndo).toBe(false)
  })
})

it('the rename field is named exactly "Scene name" (UX review p4)', async () => {
  setup()
  await userEvent.click(screen.getByRole('button', { name: /^Scene menu/ }))
  await userEvent.click(screen.getByRole('button', { name: /^Rename/ }))
  expect(screen.getByRole('textbox', { name: 'Scene name' })).toHaveValue('Kitchen')
})
