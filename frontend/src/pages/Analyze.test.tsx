import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Layout } from '../components/Layout'
import { SessionProvider } from '../lib/session'

const USERS = [{ id: 1, full_name: 'Priya Raman', email: '', role: 'analyst' }]
let payments: number
let refusal: string | null
let reply: Promise<void>
let sent: unknown[]

beforeEach(() => {
  localStorage.clear()
  window.matchMedia = vi.fn().mockReturnValue({ matches: false })
  payments = 0
  refusal = null
  reply = Promise.resolve()
  sent = []
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (init.method === 'POST') {
      sent.push(JSON.parse(init.body as string))
      await reply
      if (refusal) return new Response(JSON.stringify({ detail: refusal }), { status: 422 })
      payments = 2
    }
    const body = url === '/api/users' ? USERS : url === '/api/overview' ? { spend: { payments }, reconciliation: [] } : { mine: 0 }
    return new Response(JSON.stringify(body))
  })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

async function open(path: string) {
  const router = createMemoryRouter(
    [{ element: <Layout />, children: [{ path: '/', element: 'The results' }, { path: '/cases', element: 'The cases' }] }],
    { initialEntries: [path] },
  )
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SessionProvider><RouterProvider router={router} /></SessionProvider>
    </QueryClientProvider>,
  )
  return router
}
const box = () => screen.findByRole<HTMLTextAreaElement>('textbox')
const button = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Analyze' })

it('starts empty on every page, with a link to the example and nothing sent', async () => {
  await open('/cases')
  expect((await box()).value).toBe('')
  expect(button().disabled).toBe(true)
  const example = screen.getByRole('link', { name: 'Open the example payments' })
  expect([example.getAttribute('href'), example.getAttribute('target')]).toEqual(['/example/payments', '_blank'])
  expect(screen.queryByText('The cases')).toBeNull()
  expect(sent).toEqual([])
})

it('sends what was pasted and opens the results', async () => {
  const router = await open('/cases')
  fireEvent.change(await box(), { target: { value: 'a,b\n1,2' } })
  fireEvent.click(button())
  expect(await screen.findByText('The results')).toBeTruthy()
  expect(router.state.location.pathname).toBe('/')
  expect(sent).toEqual([{ data: 'a,b\n1,2' }])
})

it('says what is wrong, keeps the text, and clears the message on the next edit', async () => {
  refusal = 'Row 2: amount "x" is not a number.\nRow 3: vendor_name is empty.'
  await open('/')
  fireEvent.change(await box(), { target: { value: 'bad' } })
  fireEvent.click(button())
  expect((await screen.findByRole('alert')).textContent).toBe(refusal)
  expect((await box()).value).toBe('bad')
  fireEvent.change(await box(), { target: { value: 'better' } })
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
})

it('puts a chosen file in the box without analyzing it', async () => {
  await open('/')
  await box()
  fireEvent.change(screen.getByLabelText('CSV file with payments'), { target: { files: [new File(['x,y'], 'p.csv')] } })
  await waitFor(async () => expect((await box()).value).toBe('x,y'))
  expect(sent).toEqual([])
})

it('asks for all three lists before it reconciles, and keeps them when the tab changes', async () => {
  await open('/')
  fireEvent.click(await screen.findByRole('tab', { name: 'Reconcile invoices' }))
  const boxes = () => screen.getAllByRole<HTMLTextAreaElement>('textbox')
  expect(boxes().map((b) => b.value)).toEqual(['', '', ''])
  expect(screen.getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual([
    '/example/invoices', '/example/invoice-payments', '/example/bank-transactions',
  ])
  fireEvent.change(boxes()[0], { target: { value: 'i' } })
  fireEvent.change(boxes()[1], { target: { value: 'p' } })
  expect(button().disabled).toBe(true)
  fireEvent.change(boxes()[2], { target: { value: 'b' } })
  fireEvent.click(screen.getByRole('tab', { name: 'Check payments' }))
  expect((await box()).value).toBe('')
  fireEvent.click(screen.getByRole('tab', { name: 'Reconcile invoices' }))
  fireEvent.click(button())
  await waitFor(() => expect(sent).toEqual([{ invoices: 'i', payments: 'p', bank_transactions: 'b' }]))
})

it('keeps the text and the tab as they are while it analyzes', async () => {
  let finish = () => {}
  reply = new Promise((resolve) => (finish = resolve))
  await open('/')
  fireEvent.change(await box(), { target: { value: 'a' } })
  fireEvent.click(button())
  await waitFor(() => expect(button().disabled).toBe(true))
  expect((await box()).readOnly).toBe(true)
  expect(screen.getByRole<HTMLButtonElement>('tab', { name: 'Reconcile invoices' }).disabled).toBe(true)
  finish()
  expect(await screen.findByText('The results')).toBeTruthy()
  expect(sent).toEqual([{ data: 'a' }])
})

it('marks only the lists that have a mistake', async () => {
  refusal = 'Payments\nRow 2: amount is empty.\n\nBank transactions\nPaste some bank transactions first.'
  await open('/')
  fireEvent.click(await screen.findByRole('tab', { name: 'Reconcile invoices' }))
  const boxes = () => screen.getAllByRole<HTMLTextAreaElement>('textbox')
  boxes().forEach((b) => fireEvent.change(b, { target: { value: 'x' } }))
  fireEvent.click(button())
  await screen.findByRole('alert')
  expect(boxes().map((b) => b.getAttribute('aria-invalid'))).toEqual(['false', 'true', 'true'])
  expect(boxes().map((b) => b.getAttribute('aria-describedby'))).toEqual([null, 'input-error', 'input-error'])
})
