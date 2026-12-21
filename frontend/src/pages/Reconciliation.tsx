import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { SearchInput } from '../components/filters'
import { Badge, Card, DataTable, ErrorState, PageHeader, Pagination } from '../components/ui'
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
  const navigate = useNavigate()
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
        eyebrow="ERP ledger - synthetic"
        title="Three-way reconciliation"
        description="Each vendor invoice is matched to its payment and the bank debit, and given exactly one status by strict priority. Exceptions open cases automatically."
      />
      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
        {summary?.map((s) => (
          <button
            key={s.status}
            onClick={() => setF({ status: f.status === s.status ? '' : s.status })}
            aria-pressed={f.status === s.status}
            title={`${s.status}: ${STATUS_HELP[s.status]}`}
            className={cn(
              'rounded-xl border bg-surface p-3 text-left shadow-xs transition-colors hover:border-line-strong',
              f.status === s.status ? 'border-accent ring-2 ring-accent/20' : 'border-line',
            )}
          >
            <div className="truncate text-xs font-medium text-ink-3">{reconLabel(s.status)}</div>
            <div className="tabular mt-1 text-xl font-semibold text-ink">{num(s.count)}</div>
            <div className="tabular text-xs text-ink-3">{((100 * s.count) / Math.max(1, total)).toFixed(1)}% · {money(s.amount_inr, 'INR', { compact: true })}</div>
          </button>
        ))}
      </div>
      <Card bodyClassName="p-0">
        <div className="flex items-center gap-2 px-4 py-3">
          <SearchInput value={search} onChange={setSearch} placeholder="Search invoice, payment or vendor" />
          {f.status && <Badge tone="accent">{reconLabel(f.status)} <button aria-label="Clear status filter" onClick={() => setF({ status: '' })}>×</button></Badge>}
        </div>
        {error ? <div className="p-4"><ErrorState error={error} /></div> : (
          <>
            <DataTable<Row>
              rows={data?.items}
              loading={!data}
              rowKey={(r) => r.invoice_id}
              sort={f.sort}
              onSort={(sort) => setF({ sort })}
              onRowClick={(r) => navigate(`/vendors/${r.vendor_id}`)}
              columns={[
                { key: 'inv', header: 'Invoice', sortKey: 'invoice_id', cell: (r) => <span className="tabular font-medium text-ink">{r.invoice_id}</span> },
                { key: 'vendor', header: 'Vendor', sortKey: 'vendor', cell: (r) => r.vendor_name },
                { key: 'date', header: 'Invoice date', sortKey: 'invoice_date', cell: (r) => date(r.invoice_date) },
                { key: 'status', header: 'Status', cell: (r) => <Badge tone={r.status === 'MATCHED' ? 'good' : r.status === 'MISSING_PAYMENT' ? 'neutral' : 'serious'}>{reconLabel(r.status)}</Badge> },
                { key: 'pay', header: 'Payment', cell: (r) => <span className="tabular text-ink-2">{r.payment_id ?? '-'}</span> },
                { key: 'amt', header: 'Invoice total', align: 'right', sortKey: 'amount', cell: (r) => money(r.total_amount, r.currency) },
                { key: 'diff', header: 'Difference', align: 'right', sortKey: 'amount_diff', cell: (r) => (r.amount_diff ? money(r.amount_diff, r.currency) : '-') },
              ]}
            />
            {data && <Pagination page={page} pageSize={data.page_size} total={data.total} onPage={(p) => setF({ page: String(p) })} />}
          </>
        )}
      </Card>
    </>
  )
}
