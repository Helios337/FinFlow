import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { X } from 'lucide-react'
import { useLocation } from 'react-router'
import { SearchInput } from '../components/filters'
import { NothingAnalyzed } from '../components/NothingAnalyzed'
import { Badge, Card, DataTable, ErrorState, PageHeader, Pagination, RowLink, Skeleton, Toolbar } from '../components/ui'
import { api } from '../lib/api'
import { cn } from '../lib/cn'
import { count, date, money, num, pct, reconLabel, reconTone } from '../lib/format'
import { useDebouncedSearch, useUrlState } from '../lib/hooks'
import type { Page, ReconciledInvoice, ReconciliationSummary } from '../lib/types'

const STATUS_HELP: Record<string, string> = {
  MATCHED: 'Invoice, payments and bank agree within 0.5%',
  MISSING_PAYMENT: 'No payment names this invoice',
  PARTIAL_PAYMENT: 'Paid less than the invoice total',
  AMOUNT_MISMATCH: 'More money went out than was due',
  DUPLICATE: 'Same vendor and amount as an invoice at most 5 days earlier',
  MISSING_BANK_TRANSACTION: 'No bank debit has the reference of the payment',
  CURRENCY_MISMATCH: 'Paid in a different currency',
  BANK_UNDERPAID: 'The bank paid out less than was recorded',
  WRONG_PAYEE: 'The bank paid someone with a different name',
  LATE_PAYMENT: 'Paid more than 30 days after the due date',
}

export function ReconciliationPage() {
  const [f, setF] = useUrlState({ status: '', vendor: '', q: '', sort: '', page: '1' })
  const [search, setSearch] = useDebouncedSearch(f.q, (q) => setF({ q }))
  const unknownPayments: number = useLocation().state?.unknownPayments ?? 0
  const page = Number(f.page) || 1
  const { data: summary, error: summaryError } = useQuery({
    queryKey: ['reconciliation', 'summary'],
    queryFn: () => api.get<ReconciliationSummary>('/ledger/reconciliation/summary'),
  })
  const { data, error } = useQuery({
    queryKey: ['reconciliation', 'list', f],
    queryFn: () => api.get<Page<ReconciledInvoice>>('/ledger/reconciliation', { status: f.status, vendor_key: f.vendor, q: f.q, sort: f.sort, page, page_size: 25 }),
    placeholderData: keepPreviousData,
  })
  const total = summary?.reduce((a, s) => a + s.count, 0) ?? 0
  const header = (
    <PageHeader
      title="Reconciliation"
      description={`${total ? count(total, 'invoice') : 'Your invoices'}, each matched to its payments and to the money that left the bank.`}
    />
  )
  if (summaryError) return <>{header}<ErrorState error={summaryError} /></>
  if (!summary) return <>{header}<Skeleton className="h-96" /></>
  if (!total) return <>{header}<NothingAnalyzed what="invoices" to="/analyze?check=invoices" /></>
  return (
    <>
      {header}
      {unknownPayments > 0 && (
        <div role="status" className="mb-6 rounded-lg border border-serious/30 bg-serious-soft px-4 py-2.5 text-sm text-serious-ink">
          {count(unknownPayments, 'payment')} not checked: the invoice_id is not in your invoices.
        </div>
      )}
      <div className="mb-6 overflow-hidden rounded-lg border border-line bg-surface">
        <div className="-mr-px -mb-px grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5">
          {summary.map((s) => (
            <button
              key={s.status}
              onClick={() => setF({ status: f.status === s.status ? '' : s.status })}
              aria-pressed={f.status === s.status}
              title={STATUS_HELP[s.status]}
              className={cn(
                'border-r border-b border-line px-4 py-3 text-left transition-colors',
                f.status === s.status ? 'bg-surface-2 shadow-[inset_0_-2px_0_var(--color-ink)]' : 'hover:bg-surface-2',
              )}
            >
              <div className="truncate text-[0.8125rem] text-ink-2">{reconLabel(s.status)}</div>
              <div className="mt-1.5 text-xl font-semibold leading-none text-ink">{num(s.count)}</div>
              <div className="tabular mt-1.5 text-xs text-ink-3">{pct((100 * s.count) / total)}</div>
            </button>
          ))}
        </div>
      </div>
      <Card bodyClassName="p-0">
        <Toolbar>
          <SearchInput value={search} onChange={setSearch} placeholder="Search invoice, payment or vendor" />
          {f.status && <ActiveFilter label={reconLabel(f.status)} onClear={() => setF({ status: '' })} />}
          {f.vendor && <ActiveFilter label={data?.items.find((r) => r.vendor_key === f.vendor)?.vendor_name ?? f.vendor} onClear={() => setF({ vendor: '' })} />}
        </Toolbar>
        {error ? <div className="p-4"><ErrorState error={error} /></div> : (
          <>
            <DataTable<ReconciledInvoice>
              rows={data?.items}
              loading={!data}
              rowKey={(r) => r.invoice_id}
              sort={f.sort}
              onSort={(sort) => setF({ sort })}
              rowTarget={(r) => (r.case_id ? { to: `/cases/${r.case_id}` } : undefined)}
              columns={[
                {
                  key: 'inv',
                  header: 'Invoice',
                  sortKey: 'invoice_id',
                  className: 'min-w-72',
                  cell: (r) => (
                    <div>
                      <div className="font-medium text-ink">
                        {r.case_id ? <RowLink to={`/cases/${r.case_id}`}>{r.invoice_id}</RowLink> : r.invoice_id}
                        <span className="font-normal text-ink-2"> · {r.vendor_name}</span>
                      </div>
                      {r.notes && <div className="mt-0.5 text-xs text-ink-3">{r.notes}</div>}
                    </div>
                  ),
                },
                { key: 'status', header: 'Status', cell: (r) => <Badge tone={reconTone(r.status)}>{reconLabel(r.status)}</Badge> },
                { key: 'date', header: 'Invoice date', sortKey: 'invoice_date', cell: (r) => date(r.invoice_date) },
                { key: 'amt', header: 'Invoice total', align: 'right', sortKey: 'amount', cell: (r) => money(r.total_amount, r.currency) },
                // Amounts in two currencies have no meaningful difference.
                { key: 'diff', header: 'Difference', align: 'right', sortKey: 'amount_diff', cell: (r) => (r.amount_diff && r.status !== 'CURRENCY_MISMATCH' ? money(r.amount_diff, r.currency) : '-') },
              ]}
            />
            {data && <Pagination page={page} data={data} onPage={(p) => setF({ page: String(p) })} />}
          </>
        )}
      </Card>
    </>
  )
}

function ActiveFilter({ label, onClear }: { label: string; onClear: () => void }) {
  return (
    <button
      onClick={onClear}
      aria-label={`Clear filter ${label}`}
      className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line-strong bg-surface-2 px-2.5 text-[0.8125rem] text-ink hover:bg-surface"
    >
      {label} <X className="size-3.5 text-ink-3" aria-hidden />
    </button>
  )
}
