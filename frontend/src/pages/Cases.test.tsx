import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { SessionProvider } from '../lib/session'
import { useSession } from '../lib/session-context'
import type { BulkResult, Case, User } from '../lib/types'
import { CasesPage } from './Cases'

const USERS: User[] = [
  { id: 1, full_name: 'Priya Raman', email: '', role: 'analyst' },
  { id: 2, full_name: 'Mei Lin', email: '', role: 'analyst' },
  { id: 4, full_name: 'Sofia Alvarez', email: '', role: 'approver' },
]
const caseRow = (id: number, fields: Partial<Case> = {}): Case => ({
  id, case_number: `FF-00000${id}`, finding_key: '', source: 'control', source_ref: '', category: 'C5', title: `Case ${id}`,
  description: null, severity: 'HIGH', amount: 10, currency: 'USD', entity_name: null, status: 'open', assignee_id: null,
  assignee_name: null, resolution_code: null, resolution_note: null, proposed_by: null, proposed_by_name: null,
  created_at: '2026-01-01', updated_at: '2026-01-01', due_at: '2026-01-02', resolved_at: null, version: 7, overdue: false,
  allowed_actions: ['start', 'dismiss'], can_assign: true, ...fields,
})
const WORKFLOW = {
  statuses: [], resolution_codes: { false_positive: 'False positive', recovered: 'Recovered' }, dismiss_codes: ['false_positive'],
  actions: { dismiss: { label: 'Dismiss', needs_note: true, needs_resolution: true, to_status: 'dismissed' } },
}

let rows: Case[]
let total: number
let answer: BulkResult | Error
const calls: { path: string; query: string; user: string | undefined; body: unknown }[] = []
const sent = (path: string) => calls.filter((c) => c.path === path)

beforeEach(() => {
  localStorage.clear()
  window.matchMedia = vi.fn().mockReturnValue({ matches: false })
  // jsdom has no modal dialogs.
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
  calls.length = 0
  rows = [caseRow(1), caseRow(2), caseRow(3, { assignee_id: 2, assignee_name: 'Mei Lin', allowed_actions: [], can_assign: false })]
  total = rows.length
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const [path, query = ''] = url.replace('/api', '').split('?')
    calls.push({ path, query, user: (init.headers as Record<string, string>)['X-User-Id'], body: init.body && JSON.parse(init.body as string) })
    if (init.method === 'POST' && answer instanceof Error) throw answer
    const reply = {
      '/users': USERS, '/workflow': WORKFLOW, '/cases/assign': answer, '/cases/transition': answer,
      '/cases': { items: rows, total, page: Number(new URLSearchParams(query).get('page')), page_size: 25 },
      '/cases/stats': { by_status: { open: 3 }, open_by_source: [], overdue: 0, unassigned: 2, mine: 0, awaiting_approval: 0 },
    }[path]
    return new Response(JSON.stringify(reply))
  })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const OpenedCase = () => <output>{useLocation().pathname}</output>
const SwitchToApprover = () => {
  const { switchUser } = useSession()
  return <button onClick={() => switchUser(4)}>Act as Sofia</button>
}

async function openQueue(user?: number, url = '/cases') {
  if (user) localStorage.setItem('finflow.userId', String(user))
  const router = createMemoryRouter([{ path: '/cases', element: <CasesPage /> }, { path: '/cases/:id', element: <OpenedCase /> }], { initialEntries: [url] })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SessionProvider><SwitchToApprover /><RouterProvider router={router} /></SessionProvider>
    </QueryClientProvider>,
  )
  await screen.findByText('Case 1')
  return router
}
const tick = (name: string | RegExp) => fireEvent.click(screen.getByRole('checkbox', { name }))
const bar = () => within(screen.getByRole('group', { name: 'Selected cases' }))

it('knows the user from the first request of a first visit', async () => {
  await openQueue()
  await waitFor(() => expect(sent('/cases/stats').at(-1)?.user).toBe('1'))
  expect(sent('/cases').at(-1)?.user).toBe('1')
})

it('selects rows without opening them, and opens a row by its link', async () => {
  await openQueue()
  tick(/FF-000001/)
  expect(bar().getByText('1 selected')).toBeTruthy()
  tick('Select all on this page')
  expect(bar().getByText('3 selected')).toBeTruthy()
  fireEvent.click(screen.getByRole('link', { name: 'Case 2' }))
  expect((await screen.findByText('/cases/2')).tagName).toBe('OUTPUT')
})

it('sends only the cases the user may change, each with the version on screen', async () => {
  answer = { done: [1, 2], failed: [] }
  await openQueue()
  tick('Select all on this page')
  fireEvent.click(bar().getByRole('button', { name: 'Assign to me (2)' }))
  expect((await screen.findByRole('status')).textContent).toBe('2 cases assigned to you.')
  expect(sent('/cases/assign').map((c) => [c.user, c.body])).toEqual([
    ['1', { cases: [{ id: 1, version: 7 }, { id: 2, version: 7 }], assignee_id: 1 }],
  ])
  expect(screen.queryByRole('group', { name: 'Selected cases' })).toBeNull()
})

it('asks for a note once, then names the cases left unchanged and keeps them selected', async () => {
  answer = { done: [1], failed: [{ id: 2, case_number: 'FF-000002', reason: 'This case was changed by someone else.' }] }
  await openQueue()
  tick(/FF-000001/)
  tick(/FF-000002/)
  fireEvent.click(bar().getByRole('button', { name: 'Dismiss' }))
  const dialog = within(screen.getByRole('dialog'))
  expect(dialog.getByText('Dismiss 2 cases')).toBeTruthy()
  const submit = dialog.getByRole<HTMLButtonElement>('button', { name: 'Dismiss' })
  expect(submit.disabled).toBe(true)
  fireEvent.change(dialog.getByRole('textbox'), { target: { value: 'Rule misfired' } })
  fireEvent.click(submit)
  const status = await screen.findByRole('status')
  expect(status.textContent).toBe('1 case dismissed.1 case left unchanged:FF-000002: This case was changed by someone else.')
  expect(sent('/cases/transition')[0].body).toMatchObject({ action: 'dismiss', note: 'Rule misfired', resolution_code: 'false_positive' })
  expect(bar().getByText('1 selected')).toBeTruthy()
})

it('lets an approver hand cases to a colleague', async () => {
  answer = { done: [1], failed: [] }
  await openQueue(4)
  tick(/FF-000001/)
  await waitFor(() => fireEvent.change(bar().getByRole('combobox', { name: 'Assign to' }), { target: { value: '2' } }))
  expect((await screen.findByRole('status')).textContent).toBe('1 case assigned to Mei Lin.')
  expect(sent('/cases/assign')[0].body).toMatchObject({ assignee_id: 2 })
})

it('drops the message when someone else takes over', async () => {
  answer = { done: [1], failed: [] }
  await openQueue()
  tick(/FF-000001/)
  fireEvent.click(bar().getByRole('button', { name: 'Assign to me' }))
  await screen.findByText('1 case assigned to you.')
  fireEvent.click(screen.getByText('Act as Sofia'))
  await waitFor(() => expect(screen.queryByText('1 case assigned to you.')).toBeNull())
})

it('reloads the list when the answer got lost, because the work may be done', async () => {
  answer = new TypeError('Failed to fetch')
  await openQueue()
  tick(/FF-000001/)
  const before = sent('/cases').length
  fireEvent.click(bar().getByRole('button', { name: 'Assign to me' }))
  expect((await screen.findByRole('status')).textContent).toMatch(/^No answer from the server/)
  await waitFor(() => expect(sent('/cases').length).toBe(before + 1))
})

it('steps back when the last page has emptied itself', async () => {
  total = 28
  answer = { done: [1, 2], failed: [] }
  const router = await openQueue(1, '/cases?view=unassigned&page=2')
  rows = []
  total = 25
  tick('Select all on this page')
  fireEvent.click(bar().getByRole('button', { name: 'Assign to me (2)' }))
  await waitFor(() => expect(router.state.location.search).toBe('?view=unassigned'))
  // The page 1 request goes out on the render after the URL changes.
  await waitFor(() => expect(new URLSearchParams(sent('/cases').at(-1)!.query).get('page')).toBe('1'))
})
