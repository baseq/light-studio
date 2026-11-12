// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { RecoveryDialog, type Recovery } from './RecoveryDialog'

const recovery: Recovery = { sceneId: 'scene-123', reason: 'not-json', message: 'bad', rawText: '{' }

function setup() {
  const onStartNew = vi.fn()
  const onDelete = vi.fn()
  render(<RecoveryDialog recovery={recovery} onStartNew={onStartNew} onDelete={onDelete} />)
  return { onStartNew, onDelete }
}

it('offers Delete this scene beside Start a new scene', () => {
  setup()
  expect(screen.getByRole('button', { name: 'Start a new scene' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Delete this scene' })).toBeInTheDocument()
})

it('asks first, naming the scene id, and deletes only after Delete', async () => {
  const { onDelete } = setup()
  await userEvent.click(screen.getByRole('button', { name: 'Delete this scene' }))
  const dialog = screen.getByRole('dialog', { name: 'Delete this scene?' })
  expect(dialog).toHaveTextContent('scene-123')
  expect(onDelete).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
  expect(onDelete).toHaveBeenCalledOnce()
})

it('Cancel and Escape go back to the recovery choices without deleting', async () => {
  const { onDelete } = setup()
  await userEvent.click(screen.getByRole('button', { name: 'Delete this scene' }))
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(screen.getByRole('dialog', { name: 'This scene could not be opened' })).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Delete this scene' }))
  await userEvent.keyboard('{Escape}')
  expect(screen.getByRole('dialog', { name: 'This scene could not be opened' })).toBeInTheDocument()
  expect(onDelete).not.toHaveBeenCalled()
})
