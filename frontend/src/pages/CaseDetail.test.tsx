import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { expect, it, vi } from 'vitest'
import { SessionProvider } from '../lib/session'
import { CaseDetailPage } from './CaseDetail'

const CONFLICT = 'This case was changed by someone else. Reload it and try again.'
const USERS = [{ id: 1, full_name: 'Priya Raman', email: '', role: 'analyst' }]
const REPLIES: Record<string, unknown> = {
  '/users': USERS,
  '/workflow': {
    statuses: [], resolution_codes: { false_positive: 'False positive' }, dismiss_codes: ['false_positive'],
    actions: { dismiss: { label: 'Dismiss', needs_note: true, needs_resolution: true, to_status: 'dismissed' } },
  },
  '/cases/5': {
    id: 5, case_number: 'FF-000005', source: 'control', category: 'C5', title: 'Case 5', severity: 'HIGH', amount: 10, currency: 'USD',
    status: 'open', assignee_id: null, due_at: '2026-01-02', created_at: '2026-01-01', updated_at: '2026-01-01', version: 7,
    events: [], context: {}, allowed_actions: ['dismiss'], can_assign: true,
  },
}

it('shows a conflict inside the dialog, and leads back to the filtered queue', async () => {
  window.matchMedia = vi.fn().mockReturnValue({ matches: false })
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) =>
    init.method === 'POST'
      ? new Response(JSON.stringify({ detail: CONFLICT }), { status: 409 })
      : new Response(JSON.stringify(REPLIES[url.replace('/api', '')])),
  )
  const router = createMemoryRouter([{ path: '/cases/:id', element: <CaseDetailPage /> }], {
    initialEntries: [{ pathname: '/cases/5', state: { filters: '?view=mine&severity=HIGH' } }],
  })
  const client = new QueryClient()
  client.setQueryData(['users'], USERS)
  render(
    <QueryClientProvider client={client}>
      <SessionProvider><RouterProvider router={router} /></SessionProvider>
    </QueryClientProvider>,
  )

  expect((await screen.findByRole('link', { name: 'Back to cases' })).getAttribute('href')).toBe('/cases?view=mine&severity=HIGH')
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
  const dialog = within(screen.getByRole('dialog'))
  fireEvent.change(dialog.getByRole('textbox'), { target: { value: 'Rule misfired' } })
  fireEvent.click(dialog.getByRole('button', { name: 'Dismiss' }))
  expect((await dialog.findByRole('alert')).textContent).toBe(CONFLICT)
  expect(dialog.getByRole<HTMLTextAreaElement>('textbox').value).toBe('Rule misfired')
})
