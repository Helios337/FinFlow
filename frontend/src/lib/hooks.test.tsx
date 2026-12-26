import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { MemoryRouter, NavLink, useLocation } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useDebouncedSearch, useUrlState } from './hooks'

function Queue() {
  const [f, setF] = useUrlState({ q: '', page: '1' })
  const [search, setSearch] = useDebouncedSearch(f.q, (q) => setF({ q }))
  return (
    <>
      <NavLink to="/cases">All cases</NavLink>
      <input value={search} onChange={(e) => setSearch(e.target.value)} />
      <output>{useLocation().search}</output>
    </>
  )
}

const box = () => screen.getByRole<HTMLInputElement>('textbox')
const url = () => screen.getByRole('status').textContent
const type = (value: string) => fireEvent.change(box(), { target: { value } })
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

beforeEach(() => {
  vi.useFakeTimers()
  render(<MemoryRouter initialEntries={['/cases?page=3']}><Queue /></MemoryRouter>)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it('puts the search into the URL after a pause and starts at page 1', async () => {
  type('Hill')
  await wait(200)
  expect(url()).toBe('?page=3')
  await wait(200)
  expect(url()).toBe('?q=Hill')
})

it('empties the box when a link clears the search, instead of searching again', async () => {
  type('Hill')
  await wait(400)
  fireEvent.click(screen.getByText('All cases'))
  await wait(1000)
  expect(box().value).toBe('')
  expect(url()).toBe('')
})

it('keeps text typed before the URL shows the previous search', async () => {
  const commit = vi.fn()
  const { result, rerender } = renderHook(({ q }) => useDebouncedSearch(q, commit), { initialProps: { q: '' } })
  act(() => result.current[1]('Hil'))
  await wait(300)
  expect(commit).toHaveBeenCalledWith('Hil')
  act(() => result.current[1]('Hill Inc'))
  rerender({ q: 'Hil' })
  expect(result.current[0]).toBe('Hill Inc')
})
