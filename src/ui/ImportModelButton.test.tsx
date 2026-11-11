// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useDocumentStore } from '../store/documentStore'
import { ImportModelButton } from './ImportModelButton'

beforeEach(() => useDocumentStore.getState().setReadOnly(false))

it('logs an unexpected failure and shows the generic message', async () => {
  const boom = new Error('boom')
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  render(<ImportModelButton onImport={() => Promise.reject(boom)} />)
  fireEvent.change(screen.getByLabelText('Import model'), { target: { files: [new File(['x'], 'a.glb')] } })
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('That file could not be read as a 3D model.'))
  expect(log).toHaveBeenCalledWith(boom)
  log.mockRestore()
})

it('is disabled without an import callback', () => {
  render(<ImportModelButton onImport={null} />)
  expect(screen.getByLabelText('Import model')).toBeDisabled()
})
