import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { X } from 'lucide-react'
import { SearchInput } from '../components/filters'
import { Badge, Card, DataTable, ErrorState, PageHeader, Pagination, RowLink, Toolbar } from '../components/ui'
import { cn } from '../lib/cn'
import { api } from '../lib/api'
import { date, money, num, reconLabel } from '../lib/format'
import { useDebouncedSearch, useUrlState } from '../lib/hooks'
import type { Page } from '../lib/types'

interface Row {
  invoice_id: string
  payment_id: string | null
  status: string
  confidence: number | null
  amount_diff: number | null
  notes: string | null
  vendor_id: string
  vendor_name: string
  invoice_date: string
  currency: string
  total_amount: number
  total_inr: number
}

const STATUS_HELP: Record<string, string> = {
  MATCHED: 'Invoice, payment and bank debit agree within tolerance',
  MISSING_PAYMENT: 'No payment recorded yet',
  PARTIAL_PAYMENT: 'Paid less than the invoice total',
  AMOUNT_MISMATCH: 'Overpaid beyond tolerance',
  DUPLICATE: 'Cloned or repeated invoice',
  MISSING_BANK_TRANSACTION: 'Payment has no bank debit',
  CURRENCY_MISMATCH: 'Paid in a different currency',
}

export function ReconciliationPage() {
  const [f, setF] = useUrlState({ status: '', q: '', sort: '', page: '1' })
  const [search, setSearch] = useDebouncedSearch(f.q, (q) => setF({ q }))
  const page = Number(f.page) || 1
  const { data: summary } = useQuery({
    queryKey: ['ledger', 'recon-summary'],
    queryFn: () => api.get<{ status: string; count: number; amount_inr: number }[]>('/ledger/reconciliation/summary'),
  })
  const { data, error } = useQuery({
    queryKey: ['ledger', 'recon', f],
    queryFn: () => api.get<Page<Row>>('/ledger/reconciliation', { status: f.status, q: f.q, sort: f.sort, page, page_size: 25 }),
    placeholderData: keepPreviousData,
  })
  const total = summary?.reduce((a, s) => a + s.count, 0) ?? 0
  return (
    <>
      <PageHeader
        title="Three-way reconciliation"
        meta="ERP ledger, synthetic data"
        description="Each vendor invoice is matched to its payment and bank debit, then given one status by strict priority. Every exception opens a case."
      />
      <div className="mb-6 overflow-hidden rounded-lg border border-line bg-surface">
      <div className="-mr-px -mb-px grid grid-cols-2 md:grid-cols-4 xl:grid-cols-7">
        {summary?.map((s) => (
          <button
            key={s.status}
            onClick={() => setF({ status: f.status === s.status ? '' : s.status })}
            aria-pressed={f.status === s.status}
            title={`${s.status}: ${STATUS_HELP[s.status]}`}
            className={cn(
              'border-r border-b border-line px-4 py-3 text-left transition-colors',
              f.status === s.status ? 'bg-surface-2 shadow-[inset_0_-2px_0_var(--color-ink)]' : 'hover:bg-surface-2',
            )}
          >
            <div className="truncate text-[0.8125rem] text-ink-2">{reconLabel(s.status)}</div>
            <div className="mt-1.5 text-xl font-semibold leading-none text-ink">{num(s.count)}</div>
            <div className="tabular mt-1.5 text-xs text-ink-3">{((100 * s.count) / Math.max(1, total)).toFixed(1)}% · {money(s.amount_inr, 'INR', { compact: true })}</div>
          </button>
        ))}
      </div>
      </div>
      <Card bodyClassName="p-0">
        <Toolbar>
          <SearchInput value={search} onChange={setSearch} placeholder="Search invoice, payment or vendor" />
          {f.status && (
            <button
              onClick={() => setF({ status: '' })}
              aria-label={`Clear status filter ${reconLabel(f.status)}`}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line-strong bg-surface-2 px-2.5 text-[0.8125rem] text-ink hover:bg-surface"
            >
              {reconLabel(f.status)} <X className="size-3.5 text-ink-3" aria-hidden />
            </button>
          )}
        </Toolbar>
        {error ? <div className="p-4"><ErrorState error={error} /></div> : (
          <>
            <DataTable<Row>
              rows={data?.items}
              loading={!data}
              rowKey={(r) => r.invoice_id}
              sort={f.sort}
              onSort={(sort) => setF({ sort })}
              rowTarget={(r) => ({ to: `/vendors/${r.vendor_id}` })}
              columns={[
                { key: 'inv', header: 'Invoice', sortKey: 'invoice_id', cell: (r) => <span className="tabular font-medium text-ink">{r.invoice_id}</span> },
                { key: 'vendor', header: 'Vendor', sortKey: 'vendor', cell: (r) => <RowLink to={`/vendors/${r.vendor_id}`}>{r.vendor_name}</RowLink> },
                { key: 'date', header: 'Invoice date', sortKey: 'invoice_date', cell: (r) => date(r.invoice_date) },
                { key: 'status', header: 'Status', cell: (r) => <Badge tone={r.status === 'MATCHED' ? 'good' : r.status === 'MISSING_PAYMENT' ? 'neutral' : 'serious'}>{reconLabel(r.status)}</Badge> },
                { key: 'pay', header: 'Payment', cell: (r) => <span className="tabular text-ink-2">{r.payment_id ?? '-'}</span> },
                { key: 'amt', header: 'Invoice total', align: 'right', sortKey: 'amount', cell: (r) => money(r.total_amount, r.currency) },
                { key: 'diff', header: 'Difference', align: 'right', sortKey: 'amount_diff', cell: (r) => (r.amount_diff ? money(r.amount_diff, r.currency) : '-') },
              ]}
            />
            {data && <Pagination page={page} data={data} onPage={(p) => setF({ page: String(p) })} />}
          </>
        )}
      </Card>
    </>
  )
}
