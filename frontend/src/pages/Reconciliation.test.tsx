import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import { ReconciliationPage } from './Reconciliation'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const invoice = (vendor: string) => ({
  invoice_id: `I-${vendor}`, vendor_name: `${vendor}, Inc.`, vendor_key: vendor, invoice_date: '2026-01-02', due_date: null,
  currency: 'USD', total_amount: 5, status: 'MATCHED', amount_diff: null, notes: '', payments: [], case_id: null,
})

it('never names the vendor of the earlier rows in the filter', async () => {
  let finish = () => {}
  const slow = new Promise<void>((resolve) => (finish = resolve))
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.includes('/summary')) return new Response(JSON.stringify([{ status: 'MATCHED', count: 2 }]))
    const vendor = url.includes('vendor_key=ZED') ? 'ZED' : 'ACME'
    if (vendor === 'ZED') await slow
    return new Response(JSON.stringify({ items: [invoice(vendor)], total: 1, page: 1, page_size: 25 }))
  })
  const router = createMemoryRouter([{ path: '*', element: <ReconciliationPage /> }], { initialEntries: ['/?vendor=ACME'] })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  const filter = (name: string) => screen.queryByRole('button', { name: new RegExp(name) })
  await waitFor(() => expect(filter('ACME, Inc.')).toBeTruthy())
  await act(() => router.navigate('/?vendor=ZED'))
  expect(filter('ACME, Inc.')).toBeNull()
  expect(filter('ZED')).toBeTruthy()
  finish()
  await waitFor(() => expect(filter('ZED, Inc.')).toBeTruthy())
})
