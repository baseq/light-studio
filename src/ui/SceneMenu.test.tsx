// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createEmptyScene } from '../core/schema/factory'
import { useDocumentStore } from '../store/documentStore'
import { SceneMenu } from './SceneMenu'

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
