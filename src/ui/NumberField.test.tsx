// @vitest-environment jsdom
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { parseFiniteNumber } from '../core/validate'
import { NumberField } from './NumberField'
import { LiveAnnouncer, resetAnnouncer } from './announcer'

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

describe('a field says when it did not take what was typed (UX review m10)', () => {
  const inRange = (text: string) => {
    const n = parseFiniteNumber(text)
    return n === null || n < 0.1 || n > 50 ? null : n
  }
  const held = (text: string) => {
    const n = parseFiniteNumber(text)
    return n === null ? null : Math.min(10, Math.max(-10, n))
  }
  const line = () => screen.queryByRole('status', { name: 'Field note' })
  async function typeInto(input: HTMLInputElement, text: string) {
    await userEvent.clear(input)
    if (text) await userEvent.type(input, text)
    await userEvent.tab()
  }

  it('a value held at a limit: "Held at 10, the most it takes" (and the least)', async () => {
    const { rerender } = render(<NumberField label="Field" value={1} parse={held} limits={{ min: -10, max: 10 }} onCommit={vi.fn()} />)
    const input = screen.getByLabelText('Field') as HTMLInputElement
    await typeInto(input, '999')
    expect(line()).toHaveTextContent('Held at 10, the most it takes')
    rerender(<NumberField label="Field" value={10} parse={held} limits={{ min: -10, max: 10 }} onCommit={vi.fn()} />)
    await typeInto(input, '-50')
    expect(line()).toHaveTextContent('Held at -10, the least it takes')
  })

  it('the caller’s wording for a held value, with the unit', async () => {
    render(<NumberField label="Field" value={1} parse={held} limits={{ min: -10, max: 10 }} heldNote={(v) => `Kept inside the set: ${v} m`} onCommit={vi.fn()} />)
    await typeInto(screen.getByLabelText('Field') as HTMLInputElement, '999')
    expect(line()).toHaveTextContent('Kept inside the set: 10 m')
  })

  it('a refused value: "Takes 0.1 to 50 · kept 8", with the unit', async () => {
    render(<NumberField label="Field" value={8} unit="lx" parse={inRange} limits={{ min: 0.1, max: 50 }} onCommit={vi.fn()} />)
    await typeInto(screen.getByLabelText('Field') as HTMLInputElement, '0')
    expect(line()).toHaveTextContent('Takes 0.1 to 50 lx · kept 8 lx')
  })

  it('a unit for its notes only (one its row title shows): "Takes 0.1 to 50 m · kept 8 m" (old minor F2)', async () => {
    render(<NumberField label="Field" value={8} noteUnit="m" parse={inRange} limits={{ min: 0.1, max: 50 }} onCommit={vi.fn()} />)
    await typeInto(screen.getByLabelText('Field') as HTMLInputElement, '0')
    expect(line()).toHaveTextContent('Takes 0.1 to 50 m · kept 8 m')
    expect(screen.queryByText('m', { exact: true })).toBeNull()
  })

  it('text that is no number: "Type a number · kept 8"', async () => {
    render(<NumberField label="Field" value={8} parse={inRange} limits={{ min: 0.1, max: 50 }} onCommit={vi.fn()} />)
    await typeInto(screen.getByLabelText('Field') as HTMLInputElement, 'abc')
    expect(line()).toHaveTextContent('Type a number · kept 8')
  })

  it('a refused value without limits: the caller’s wording, else "<n> can’t be used here"', async () => {
    const none = () => null
    const { unmount } = render(<NumberField label="Field" value={0.75} parse={none} refusedNote={(n, kept) => (n !== null && n <= 0 ? `A size must be more than 0 m · kept ${kept} m` : null)} onCommit={vi.fn()} />)
    await typeInto(screen.getByLabelText('Field') as HTMLInputElement, '0')
    expect(line()).toHaveTextContent('A size must be more than 0 m · kept 0.75 m')
    unmount()
    render(<NumberField label="Field" value={0.75} parse={none} onCommit={vi.fn()} />)
    await typeInto(screen.getByLabelText('Field') as HTMLInputElement, '3')
    expect(line()).toHaveTextContent('3 can’t be used here · kept 0.75')
  })

  it('nothing for an empty field, an unchanged one, or a value only rounded to the step', async () => {
    const step = (text: string) => {
      const n = parseFiniteNumber(text)
      return n === null ? null : Math.round(n * 100) / 100
    }
    render(<NumberField label="Field" value={1} parse={step} onCommit={vi.fn()} />)
    const input = screen.getByLabelText('Field') as HTMLInputElement
    await typeInto(input, '')
    expect(line()).toBeNull()
    await typeInto(input, '1')
    expect(line()).toBeNull()
    await typeInto(input, '1.234')
    expect(line()).toBeNull()
  })

  it('the line goes when the field is typed in again, and not by itself: the fields below would jump under a tap (old minor E8)', async () => {
    render(<NumberField label="Field" value={8} parse={inRange} limits={{ min: 0.1, max: 50 }} onCommit={vi.fn()} />)
    const input = screen.getByLabelText('Field') as HTMLInputElement
    await typeInto(input, '0')
    expect(line()).not.toBeNull()
    await userEvent.type(input, '9')
    expect(line()).toBeNull()
    await userEvent.clear(input)
    await userEvent.type(input, '0')
    vi.useFakeTimers()
    act(() => input.blur())
    expect(line()).not.toBeNull()
    act(() => vi.advanceTimersByTime(60000))
    expect(line()).not.toBeNull()
    vi.useRealTimers()
  })
})

describe('the field note stays with what it describes (m10 review fixes)', () => {
  const held = (text: string) => {
    const n = parseFiniteNumber(text)
    return n === null ? null : Math.min(10, Math.max(-10, n))
  }
  const line = () => screen.queryByRole('status', { name: 'Field note' })

  it('Return, then leaving the field (closing the iPad keyboard), keeps the note', async () => {
    const { rerender } = render(<NumberField label="Field" value={1} parse={held} limits={{ min: -10, max: 10 }} onCommit={vi.fn()} />)
    const input = screen.getByLabelText('Field') as HTMLInputElement
    await userEvent.clear(input)
    await userEvent.type(input, '999{Enter}')
    rerender(<NumberField label="Field" value={10} parse={held} limits={{ min: -10, max: 10 }} onCommit={vi.fn()} />)
    await userEvent.tab()
    expect(line()).toHaveTextContent('Held at 10, the most it takes')
  })

  it('a value changed from outside (Undo, a preset) drops the note; the held value arriving keeps it', async () => {
    const { rerender } = render(<NumberField label="Field" value={1} parse={held} limits={{ min: -10, max: 10 }} onCommit={vi.fn()} />)
    const input = screen.getByLabelText('Field') as HTMLInputElement
    await userEvent.clear(input)
    await userEvent.type(input, '999')
    await userEvent.tab()
    rerender(<NumberField label="Field" value={10} parse={held} limits={{ min: -10, max: 10 }} onCommit={vi.fn()} />)
    expect(line()).not.toBeNull()
    rerender(<NumberField label="Field" value={3} parse={held} limits={{ min: -10, max: 10 }} onCommit={vi.fn()} />)
    expect(line()).toBeNull()
  })

  it('is named after its field and describes it', async () => {
    render(<NumberField label="Position X" value={1} parse={held} limits={{ min: -10, max: 10 }} onCommit={vi.fn()} />)
    const input = screen.getByLabelText('Position X') as HTMLInputElement
    await userEvent.clear(input)
    await userEvent.type(input, 'abc')
    await userEvent.tab()
    const note = screen.getByRole('status', { name: 'Position X note' })
    expect(input).toHaveAttribute('aria-describedby', note.id)
  })
})

describe('a field note is read out (old minor E1)', () => {
  afterEach(() => resetAnnouncer())
  const held = (text: string) => {
    const n = parseFiniteNumber(text)
    return n === null ? null : Math.min(10, Math.max(-10, n))
  }
  it('its words go to the page’s live region; the note itself does not announce (it mounts with its text)', async () => {
    render(
      <>
        <LiveAnnouncer />
        <NumberField label="Position X" value={1} parse={held} limits={{ min: -10, max: 10 }} onCommit={vi.fn()} />
      </>,
    )
    const input = screen.getByLabelText('Position X') as HTMLInputElement
    await userEvent.clear(input)
    await userEvent.type(input, 'abc')
    await userEvent.tab()
    const note = screen.getByRole('status', { name: 'Position X note' })
    expect(note).toHaveAttribute('aria-live', 'off')
    await waitFor(() => expect(screen.getByTestId('live-announcer').textContent).toBe(note.textContent))
  })
})
