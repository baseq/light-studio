// @vitest-environment jsdom
import { render } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { addNode } from '../core/scene/edit'
import { createEmptyScene, createProp } from '../core/schema/factory'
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
