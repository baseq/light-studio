// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { parseFiniteNumber } from '../core/validate'
import { NumberField } from './NumberField'

function setup(value = 1) {
  const onCommit = vi.fn()
  render(<NumberField label="Field" value={value} parse={parseFiniteNumber} onCommit={onCommit} />)
  return { onCommit, input: screen.getByLabelText('Field') as HTMLInputElement }
}

it('commits a valid value on Enter', async () => {
  const { onCommit, input } = setup()
  await userEvent.clear(input)
  await userEvent.type(input, '2.5{Enter}')
  expect(onCommit).toHaveBeenCalledTimes(1)
  expect(onCommit).toHaveBeenCalledWith(2.5)
})

it('commits on blur', async () => {
  const { onCommit, input } = setup()
  await userEvent.clear(input)
  await userEvent.type(input, '4')
  await userEvent.tab()
  expect(onCommit).toHaveBeenCalledWith(4)
})

it.each(['', 'abc', 'NaN', 'Infinity'])('reverts on %s without committing', async (text) => {
  const { onCommit, input } = setup()
  await userEvent.clear(input)
  if (text) await userEvent.type(input, text)
  await userEvent.tab()
  expect(onCommit).not.toHaveBeenCalled()
  expect(input.value).toBe('1')
})

it('does not commit an unchanged value', async () => {
  const { onCommit, input } = setup()
  await userEvent.click(input)
  await userEvent.tab()
  expect(onCommit).not.toHaveBeenCalled()
})

it('does not commit a typed value equal to the current one', async () => {
  const { onCommit, input } = setup()
  await userEvent.clear(input)
  await userEvent.type(input, '1.0{Enter}')
  expect(onCommit).not.toHaveBeenCalled()
})

it('shows up to 3 decimals', () => {
  const { input } = setup(0.123456)
  expect(input.value).toBe('0.123')
})
