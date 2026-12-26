import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { SearchInput } from '../components/filters'
import { Card, DataTable, ErrorState, PageHeader, Pagination, RowLink, Toolbar } from '../components/ui'
import { api } from '../lib/api'
import { money, num } from '../lib/format'
import { useDebouncedSearch, useUrlState } from '../lib/hooks'
import type { Page } from '../lib/types'

interface VendorRow {
  vendor_key: string
  vendor_name: string
  payments: number
  paid: number | null
  invoices: number
  unpaid: { currency: string; amount: number }[]
  problems: number
}

const invoicesOf = (v: VendorRow) => `/reconciliation?vendor=${encodeURIComponent(v.vendor_key)}`
const paymentsOf = (v: VendorRow) => `/spend/vendors/${encodeURIComponent(v.vendor_key)}`

export function VendorsPage() {
  const [f, setF] = useUrlState({ q: '', sort: '', page: '1' })
  const [search, setSearch] = useDebouncedSearch(f.q, (q) => setF({ q }))
  const page = Number(f.page) || 1
  const { data, error } = useQuery({
    queryKey: ['vendors', f],
    queryFn: () => api.get<Page<VendorRow>>('/ledger/vendors', { q: f.q, sort: f.sort, page, page_size: 25 }),
    placeholderData: keepPreviousData,
  })
  return (
    <>
      <PageHeader
        title="Vendors"
        description="Everyone in the invoices and payments you analyzed. Names that differ only in capitals, punctuation or an ending like Inc count as one vendor."
      />
      <Card bodyClassName="p-0">
        <Toolbar><SearchInput value={search} onChange={setSearch} placeholder="Search vendor" /></Toolbar>
        {error ? <div className="p-4"><ErrorState error={error} /></div> : (
          <>
            <DataTable<VendorRow>
              rows={data?.items}
              loading={!data}
              rowKey={(v) => v.vendor_key}
              sort={f.sort}
              onSort={(sort) => setF({ sort })}
              columns={[
                { key: 'name', header: 'Vendor', sortKey: 'vendor', cell: (v) => <span className="font-medium text-ink">{v.vendor_name}</span> },
                { key: 'problems', header: 'Problems', align: 'right', sortKey: 'problems', cell: (v) => (v.problems ? <span className="font-medium text-serious-ink">{num(v.problems)}</span> : <span className="text-ink-3">0</span>) },
                { key: 'invoices', header: 'Invoices', align: 'right', sortKey: 'invoices', cell: (v) => <CountLink value={v.invoices} to={invoicesOf(v)} label={`Invoices of ${v.vendor_name}`} /> },
                {
                  key: 'unpaid',
                  header: 'Still to pay',
                  align: 'right',
                  // One line per currency: amounts in different currencies cannot be added up.
                  cell: (v) => (v.unpaid.length ? v.unpaid.map((u) => <div key={u.currency}>{money(u.amount, u.currency)}</div>) : <span className="text-ink-3">-</span>),
                },
                { key: 'payments', header: 'Payments checked', align: 'right', sortKey: 'payments', cell: (v) => <CountLink value={v.payments} to={paymentsOf(v)} label={`Payments to ${v.vendor_name}`} /> },
                { key: 'paid', header: 'Paid', align: 'right', sortKey: 'paid', cell: (v) => (v.paid === null ? <span className="text-ink-3">-</span> : money(v.paid, 'USD')) },
              ]}
            />
            {data && <Pagination page={page} data={data} onPage={(p) => setF({ page: String(p) })} />}
          </>
        )}
      </Card>
    </>
  )
}

function CountLink({ value, to, label }: { value: number; to: string; label: string }) {
  if (!value) return <span className="text-ink-3">-</span>
  return <RowLink to={to} aria-label={`${label}: ${num(value)}`} className="font-medium text-accent-ink hover:underline">{num(value)}</RowLink>
}
