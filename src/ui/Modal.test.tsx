// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { Modal } from './Modal'

function Harness({ cancellable = true }: { cancellable?: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button onClick={() => setOpen(true)}>Open dialog</button>
      <button>Outside</button>
      {open && (
        <Modal title="Test dialog" onCancel={cancellable ? () => setOpen(false) : undefined}>
          <button>First</button>
          <button onClick={() => setOpen(false)}>Last</button>
        </Modal>
      )}
    </>
  )
}

const dialog = () => screen.queryByRole('dialog', { name: 'Test dialog' })

it('moves focus into the dialog and keeps Tab inside it', async () => {
  render(<Harness />)
  await userEvent.click(screen.getByText('Open dialog'))
  expect(screen.getByText('First')).toHaveFocus()
  await userEvent.tab()
  expect(screen.getByText('Last')).toHaveFocus()
  await userEvent.tab()
  expect(screen.getByText('First')).toHaveFocus()
  await userEvent.tab({ shift: true })
  expect(screen.getByText('Last')).toHaveFocus()
})

it('closes on Escape when it has a cancel action, and gives focus back', async () => {
  render(<Harness />)
  await userEvent.click(screen.getByText('Open dialog'))
  expect(dialog()).toBeInTheDocument()
  await userEvent.keyboard('{Escape}')
  expect(dialog()).not.toBeInTheDocument()
  expect(screen.getByText('Open dialog')).toHaveFocus()
})

it('stays open on Escape without a cancel action', async () => {
  render(<Harness cancellable={false} />)
  await userEvent.click(screen.getByText('Open dialog'))
  await userEvent.keyboard('{Escape}')
  expect(dialog()).toBeInTheDocument()
})

it('renders at page level: inside a transformed, backdrop-filtered ancestor it is a child of document.body (review I-1)', () => {
  render(
    <div data-testid="pill" style={{ transform: 'translateX(1px)', backdropFilter: 'blur(4px)' }}>
      <Modal title="Test dialog">
        <button>Inside</button>
      </Modal>
    </div>,
  )
  const panel = screen.getByRole('dialog', { name: 'Test dialog' })
  expect(screen.getByTestId('pill')).not.toContainElement(panel)
  expect(panel.parentElement?.parentElement).toBe(document.body)
})

it('holds a live region of its own: VoiceOver does not read the page behind a modal dialog (old minors E review)', () => {
  render(
    <Modal title="New scene">
      <button>OK</button>
    </Modal>,
  )
  expect(within(screen.getByRole('dialog')).getByTestId('live-announcer')).toHaveAttribute('aria-live', 'polite')
})
