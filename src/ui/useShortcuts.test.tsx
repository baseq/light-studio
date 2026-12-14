// @vitest-environment jsdom
import { render } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { addNode } from '../core/scene/edit'
import { createCamera, createEmptyScene, createLight, createProp, createWall } from '../core/schema/factory'
import { useDocumentStore } from '../store/documentStore'
import { EDITOR_DEFAULTS, useEditorStore } from '../store/editorStore'
import { Modal } from './Modal'
import { useShortcuts } from './useShortcuts'

const S = () => useDocumentStore.getState()

function Harness({ modal }: { modal: boolean }) {
  useShortcuts()
  return modal ? (
    <Modal title="Busy">
      <button>OK</button>
    </Modal>
  ) : null
}

beforeEach(() => {
  useEditorStore.setState({ ...EDITOR_DEFAULTS })
  S().setReadOnly(false)
  S().load(createEmptyScene('t', 0))
  S().apply((d) => addNode(d, { ...createProp('box', 'Box 1'), id: 'p' }))
  useEditorStore.getState().select('p')
})

it('Delete and Ctrl+Z act on the scene with no dialog open', async () => {
  render(<Harness modal={false} />)
  await userEvent.keyboard('{Delete}')
  expect(S().doc.nodes.p).toBeUndefined()
  await userEvent.keyboard('{Control>}z{/Control}')
  expect(S().doc.nodes.p).toBeDefined()
})

it('ignores Delete, Ctrl+Z and mode keys while a modal dialog is open', async () => {
  render(<Harness modal />)
  await userEvent.keyboard('{Delete}')
  expect(S().doc.nodes.p).toBeDefined()
  await userEvent.keyboard('{Control>}z{/Control}')
  expect(S().doc.nodes.p).toBeDefined()
  expect(S().canUndo).toBe(true)
  await userEvent.keyboard('e')
  expect(useEditorStore.getState().gizmoMode).toBe('translate')
  expect(useEditorStore.getState().selectedId).toBe('p')
})

function fire(target: HTMLElement, key: string, ctrl = false) {
  target.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: ctrl, bubbles: true, cancelable: true }))
}

it.each(['range', 'checkbox', 'radio', 'color'])('a focused %s input does not block Delete and Ctrl+Z', (type) => {
  render(<Harness modal={false} />)
  const input = document.createElement('input')
  input.type = type
  document.body.append(input)
  fire(input, 'Delete')
  expect(S().doc.nodes.p).toBeUndefined()
  fire(input, 'z', true)
  expect(S().doc.nodes.p).toBeDefined()
  input.remove()
})

it.each(['text', 'number', 'search', 'email', 'url', 'tel', 'password', ''])('a focused text-entry input (type "%s") keeps its keys', (type) => {
  render(<Harness modal={false} />)
  const input = document.createElement('input')
  if (type) input.type = type
  document.body.append(input)
  fire(input, 'Delete')
  fire(input, 'z', true)
  expect(S().doc.nodes.p).toBeDefined()
  expect(S().canUndo).toBe(true)
  input.remove()
})

it('a textarea, a select and contenteditable keep their keys', () => {
  render(<Harness modal={false} />)
  const editable = document.createElement('div')
  editable.setAttribute('contenteditable', 'true')
  for (const el of [document.createElement('textarea'), document.createElement('select'), editable]) {
    document.body.append(el)
    fire(el, 'Delete')
    expect(S().doc.nodes.p).toBeDefined()
    el.remove()
  }
})

describe('mode keys follow the tools a node offers', () => {
  beforeEach(() => {
    S().apply((d) => {
      addNode(d, { ...createLight('sun', 'Sun 1'), id: 'sun' })
      addNode(d, { ...createLight('spot', 'Spot 1'), id: 'spot' })
    })
  })
  const mode = () => useEditorStore.getState().gizmoMode

  it('ignores E (Rotate) while a sun is selected, and R (Scale) while any light is', async () => {
    render(<Harness modal={false} />)
    useEditorStore.getState().select('sun')
    await userEvent.keyboard('e')
    expect(mode()).toBe('translate')
    await userEvent.keyboard('r')
    expect(mode()).toBe('translate')
    useEditorStore.getState().select('spot')
    await userEvent.keyboard('r')
    expect(mode()).toBe('translate')
    await userEvent.keyboard('e')
    expect(mode()).toBe('rotate') // a spot is aimed by rotation
  })

  it('ignores R (Scale) while a camera is selected, and keeps E: a camera is aimed by rotation', async () => {
    S().apply((d) => addNode(d, { ...createCamera('Camera 1'), id: 'cam' }))
    render(<Harness modal={false} />)
    useEditorStore.getState().select('cam')
    await userEvent.keyboard('r')
    expect(mode()).toBe('translate')
    await userEvent.keyboard('e')
    expect(mode()).toBe('rotate')
  })

  it('keeps every mode key for a prop, and W always', async () => {
    render(<Harness modal={false} />)
    useEditorStore.getState().select('p')
    await userEvent.keyboard('r')
    expect(mode()).toBe('scale')
    await userEvent.keyboard('e')
    expect(mode()).toBe('rotate')
    useEditorStore.getState().select('sun')
    await userEvent.keyboard('w')
    expect(mode()).toBe('translate')
  })
})

it('1, 2 and 3 choose the stages', async () => {
  render(<Harness modal={false} />)
  await userEvent.keyboard('2')
  expect(useEditorStore.getState().stage).toBe('light')
  await userEvent.keyboard('3')
  expect(useEditorStore.getState().stage).toBe('camera')
  await userEvent.keyboard('1')
  expect(useEditorStore.getState().stage).toBe('set')
})

it('Ctrl+D on a camera does nothing when the scene holds four cameras', async () => {
  for (let i = 0; i < 4; i++) S().apply((d) => addNode(d, { ...createCamera(`Camera ${i + 1}`), id: `c${i}` }))
  useEditorStore.getState().select('c0')
  render(<Harness modal={false} />)
  await userEvent.keyboard('{Control>}d{/Control}')
  expect(Object.values(S().doc.nodes).filter((n) => n.kind === 'camera')).toHaveLength(4)
})

describe('walls (M3 Task 5)', () => {
  it('ignores E (Rotate) and R (Scale) while a wall is selected', async () => {
    S().apply((d) => addNode(d, { ...createWall({ x: 0, z: 0 }, { x: 3, z: 0 }, 'Wall 1')!, id: 'w' }))
    render(<Harness modal={false} />)
    useEditorStore.getState().select('w')
    await userEvent.keyboard('e')
    expect(useEditorStore.getState().gizmoMode).toBe('translate')
    await userEvent.keyboard('r')
    expect(useEditorStore.getState().gizmoMode).toBe('translate')
  })

  it('Escape leaves wall mode', async () => {
    render(<Harness modal={false} />)
    useEditorStore.getState().setWallMode(true)
    await userEvent.keyboard('{Escape}')
    expect(useEditorStore.getState().wallMode).toBe(false)
  })
})

it('1, 2 and 3 do not change the stage while a menu (Options, a ring) is open: its items belong to the stage it opened on (old minor D6)', async () => {
  const { unmount } = render(
    <>
      <Harness modal={false} />
      <div role="menu" aria-label="Options" />
    </>,
  )
  await userEvent.keyboard('2')
  expect(useEditorStore.getState().stage).toBe(EDITOR_DEFAULTS.stage)
  unmount()
  render(<Harness modal={false} />)
  await userEvent.keyboard('3')
  expect(useEditorStore.getState().stage).toBe('camera')
})
