// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { LIGHT_PRESETS } from '../core/light/presets'
import { addNode } from '../core/scene/edit'
import { createCamera, createEmptyScene, createLight, createProp, createWall } from '../core/schema/factory'
import { useDocumentStore } from '../store/documentStore'
import { EDITOR_DEFAULTS, useEditorStore } from '../store/editorStore'
import { Toolbar } from './Toolbar'

const S = () => useDocumentStore.getState()

beforeEach(() => {
  useEditorStore.setState({ ...EDITOR_DEFAULTS })
  S().setReadOnly(false)
  S().load(createEmptyScene('t', 0))
  S().apply((d) => {
    addNode(d, { ...createProp('box', 'B'), id: 'B' })
    addNode(d, { ...createLight('spot', 'L'), id: 'L' })
  })
})

it('the Add menu lists the six light presets by label and adds one', async () => {
  render(<Toolbar />)
  await userEvent.click(screen.getByRole('button', { name: 'Add' }))
  expect(LIGHT_PRESETS).toHaveLength(6)
  for (const p of LIGHT_PRESETS) expect(screen.getByRole('button', { name: p.label })).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Fresnel spot' }))
  expect(Object.values(S().doc.nodes).some((n) => n.name === 'Fresnel spot 1')).toBe(true)
  expect(useEditorStore.getState().viewMode).toBe('lit')
})

it('the Scale button is disabled while a light is selected, and only then', async () => {
  render(<Toolbar />)
  const scale = screen.getByRole('button', { name: 'Scale' })
  expect(scale).toBeEnabled()
  useEditorStore.getState().select('B')
  expect(await screen.findByRole('button', { name: 'Scale' })).toBeEnabled()
  useEditorStore.getState().select('L')
  expect(await screen.findByRole('button', { name: 'Scale' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Move' })).toBeEnabled()
  useEditorStore.getState().select('B')
  expect(await screen.findByRole('button', { name: 'Scale' })).toBeEnabled()
})

it('the Rotate button is disabled while a sun is selected, and only then: a sun is aimed by where it is', async () => {
  S().apply((d) => addNode(d, { ...createLight('sun', 'Sun'), id: 'S' }))
  render(<Toolbar />)
  useEditorStore.getState().select('L')
  expect(await screen.findByRole('button', { name: 'Rotate' })).toBeEnabled() // a spot is aimed by rotation
  useEditorStore.getState().select('S')
  expect(await screen.findByRole('button', { name: 'Rotate' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Scale' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Move' })).toBeEnabled()
  useEditorStore.getState().select('B')
  expect(await screen.findByRole('button', { name: 'Rotate' })).toBeEnabled()
})

it('the Scale button is disabled while a camera is selected; Move and Rotate stay: a camera is aimed by rotation', async () => {
  S().apply((d) => addNode(d, { ...createCamera('C'), id: 'C' }))
  render(<Toolbar />)
  useEditorStore.getState().select('C')
  expect(await screen.findByRole('button', { name: 'Scale' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Move' })).toBeEnabled()
  expect(screen.getByRole('button', { name: 'Rotate' })).toBeEnabled()
})

it('the Add menu has a Camera item that adds a selected camera, active because it is the first, in one undo step', async () => {
  render(<Toolbar />)
  await userEvent.click(screen.getByRole('button', { name: 'Add' }))
  await userEvent.click(screen.getByRole('button', { name: 'Camera' }))
  const camera = Object.values(S().doc.nodes).find((n) => n.kind === 'camera')
  expect(camera?.name).toBe('Camera 1')
  expect(useEditorStore.getState().selectedId).toBe(camera?.id)
  expect(S().doc.activeCameraId).toBe(camera?.id)
  S().undo()
  expect(Object.values(S().doc.nodes).some((n) => n.kind === 'camera')).toBe(false)
  expect(S().doc.activeCameraId).toBeNull()
})

describe('the Environment popover', () => {
  it('opens from the Environment button and closes on Escape', async () => {
    render(<Toolbar />)
    expect(screen.queryByRole('region', { name: 'Environment panel' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Environment' }))
    expect(screen.getByRole('region', { name: 'Environment panel' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Environment' })).toHaveAttribute('aria-expanded', 'true')
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('region', { name: 'Environment panel' })).toBeNull()
  })

  it('closes on a press outside it, and stays open for a press inside', async () => {
    render(
      <>
        <Toolbar />
        <div data-testid="outside">viewport</div>
      </>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Environment' }))
    await userEvent.click(screen.getByRole('radio', { name: 'None' }))
    expect(screen.getByRole('region', { name: 'Environment panel' })).toBeInTheDocument()
    await userEvent.click(screen.getByTestId('menu-backdrop'))
    expect(screen.queryByRole('region', { name: 'Environment panel' })).toBeNull()
  })
})

it('the Add menu adds a chrome ball and a grey ball', async () => {
  render(<Toolbar />)
  await userEvent.click(screen.getByRole('button', { name: 'Add' }))
  await userEvent.click(screen.getByRole('button', { name: 'Chrome ball' }))
  await userEvent.click(screen.getByRole('button', { name: 'Add' }))
  await userEvent.click(screen.getByRole('button', { name: 'Grey ball' }))
  const surfaces = Object.values(S().doc.nodes).flatMap((n) => (n.kind === 'prop' && n.shape === 'sphere' ? [`${n.name}:${n.surface}`] : []))
  expect(surfaces.sort()).toEqual(['Chrome ball 1:chrome', 'Grey ball 1:grey18'])
})

describe('the Add menu', () => {
  it('closes on Escape and on a press outside it, and stays open for a press inside its heading', async () => {
    render(
      <>
        <Toolbar />
        <div data-testid="outside">viewport</div>
      </>,
    )
    const add = screen.getByRole('button', { name: 'Add' })
    await userEvent.click(add)
    expect(screen.getByRole('button', { name: 'Box' })).toBeInTheDocument()
    await userEvent.click(screen.getByText('Reference')) // a label inside the menu
    expect(screen.getByRole('button', { name: 'Box' })).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('button', { name: 'Box' })).toBeNull()
    expect(add).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(add)
    expect(screen.getByRole('button', { name: 'Box' })).toBeInTheDocument()
    await userEvent.click(screen.getByTestId('menu-backdrop'))
    expect(screen.queryByRole('button', { name: 'Box' })).toBeNull()
  })
})

it.each(['Add', 'Environment'])('the %s menu gives focus back to its button when Escape closes it', async (name) => {
  render(<Toolbar />)
  const button = screen.getByRole('button', { name })
  await userEvent.click(button)
  expect(button).toHaveAttribute('aria-expanded', 'true')
  const inside = screen.getAllByRole('button').find((b) => b !== button && b.closest('[style*="fixed"]'))
  inside?.focus()
  expect(button).not.toHaveFocus()
  await userEvent.keyboard('{Escape}')
  expect(button).toHaveAttribute('aria-expanded', 'false')
  expect(button).toHaveFocus()
})

it('with four cameras the Add menu’s Camera is disabled, with the reason shown', async () => {
  for (let i = 0; i < 4; i++) S().apply((d) => addNode(d, { ...createCamera(`Camera ${i + 1}`), id: `c${i}` }))
  render(<Toolbar />)
  await userEvent.click(screen.getByRole('button', { name: 'Add' }))
  expect(screen.getByRole('button', { name: 'Camera' })).toBeDisabled()
  expect(screen.getByText('At most 4 cameras')).toBeVisible()
})

it('the Rotate and Scale buttons are disabled while a wall is selected: a wall is shaped by its corners; Move stays', async () => {
  S().apply((d) => addNode(d, { ...createWall({ x: 0, z: 0 }, { x: 3, z: 0 }, 'Wall 1')!, id: 'W' }))
  render(<Toolbar />)
  useEditorStore.getState().select('W')
  expect(await screen.findByRole('button', { name: 'Rotate' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Scale' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Move' })).toBeEnabled()
})
