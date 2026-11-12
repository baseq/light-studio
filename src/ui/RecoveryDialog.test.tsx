// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { RecoveryDialog, type Recovery } from './RecoveryDialog'

const recovery: Recovery = { sceneId: 'scene-123', reason: 'not-json', message: 'bad', rawText: '{', title: null }

function setup(over: Partial<Recovery> = {}) {
  const onStartNew = vi.fn()
  const onDelete = vi.fn()
  render(<RecoveryDialog recovery={{ ...recovery, ...over }} onStartNew={onStartNew} onDelete={onDelete} />)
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

it('names the scene by its title when the stored summary has one, and by its id otherwise', async () => {
  setup({ title: 'Kitchen' })
  await userEvent.click(screen.getByRole('button', { name: 'Delete this scene' }))
  expect(screen.getByRole('dialog', { name: 'Delete this scene?' })).toHaveTextContent('Kitchen')
})

it('does not offer Delete for a scene saved by a newer version: it is not damaged', () => {
  setup({ reason: 'newer-version' })
  expect(screen.queryByRole('button', { name: 'Delete this scene' })).toBeNull()
  expect(screen.getByRole('button', { name: 'Download the file' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Start a new scene' })).toBeInTheDocument()
})

it('after a failed delete, closes the confirmation and says so in the dialog, and can be tried again', async () => {
  const onStartNew = vi.fn()
  const onDelete = vi.fn()
  const { rerender } = render(<RecoveryDialog recovery={recovery} onStartNew={onStartNew} onDelete={onDelete} />)
  await userEvent.click(screen.getByRole('button', { name: 'Delete this scene' }))
  await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
  expect(onDelete).toHaveBeenCalledOnce()
  expect(screen.queryByRole('dialog', { name: 'Delete this scene?' })).toBeNull() // the confirmation is closed
  rerender(<RecoveryDialog recovery={{ ...recovery, deleteFailed: true }} onStartNew={onStartNew} onDelete={onDelete} />)
  const dialog = screen.getByRole('dialog', { name: 'This scene could not be opened' })
  expect(dialog).toHaveTextContent('That scene could not be deleted. It may be open in another tab.')
  await userEvent.click(screen.getByRole('button', { name: 'Delete this scene' }))
  await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
  expect(onDelete).toHaveBeenCalledTimes(2)
})
