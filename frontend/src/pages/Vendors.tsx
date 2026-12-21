import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { SearchInput } from '../components/filters'
import { Badge, Card, DataTable, ErrorState, PageHeader, Pagination } from '../components/ui'
import { api } from '../lib/api'
import { money, num } from '../lib/format'
import { useDebouncedSearch, useUrlState } from '../lib/hooks'
import type { Page } from '../lib/types'

interface VendorRow {
  vendor_id: string
  vendor_name: string
  country: string
  vendor_category: string
  currency: string
  payment_terms_days: number
  invoice_count: number
  spend_inr: number
  outstanding_inr: number
  exception_count: number
}

export function VendorsPage() {
  const navigate = useNavigate()
  const [f, setF] = useUrlState({ q: '', sort: '', page: '1' })
  const [search, setSearch] = useDebouncedSearch(f.q, (q) => setF({ q }))
  const page = Number(f.page) || 1
  const { data, error } = useQuery({
    queryKey: ['ledger', 'vendors', f],
    queryFn: () => api.get<Page<VendorRow>>('/ledger/vendors', { q: f.q, sort: f.sort, page, page_size: 25 }),
    placeholderData: keepPreviousData,
  })
  return (
    <>
      <PageHeader eyebrow="ERP ledger - synthetic" title="Vendors" description="Vendor master with spend, outstanding payables and reconciliation exceptions. Open a vendor for its 360 view." />
      <Card bodyClassName="p-0">
        <div className="px-4 py-3"><SearchInput value={search} onChange={setSearch} placeholder="Search vendor, ID or country" /></div>
        {error ? <div className="p-4"><ErrorState error={error} /></div> : (
          <>
            <DataTable<VendorRow>
              rows={data?.items}
              loading={!data}
              rowKey={(v) => v.vendor_id}
              onRowClick={(v) => navigate(`/vendors/${v.vendor_id}`)}
              sort={f.sort}
              onSort={(sort) => setF({ sort })}
              columns={[
                { key: 'name', header: 'Vendor', sortKey: 'vendor_name', cell: (v) => <div><div className="font-medium text-ink">{v.vendor_name}</div><div className="tabular text-xs text-ink-3">{v.vendor_id}</div></div> },
                { key: 'cat', header: 'Category', cell: (v) => <Badge>{v.vendor_category}</Badge> },
                { key: 'country', header: 'Country', cell: (v) => <span className="text-ink-2">{v.country}</span> },
                { key: 'terms', header: 'Terms', align: 'right', cell: (v) => `${v.payment_terms_days} d` },
                { key: 'inv', header: 'Invoices', align: 'right', cell: (v) => num(v.invoice_count) },
                { key: 'spend', header: 'Spend (INR)', align: 'right', sortKey: 'spend', cell: (v) => money(v.spend_inr, 'INR', { compact: true }) },
                { key: 'out', header: 'Outstanding (INR)', align: 'right', sortKey: 'outstanding', cell: (v) => money(v.outstanding_inr, 'INR', { compact: true }) },
                { key: 'exc', header: 'Exceptions', align: 'right', sortKey: 'exceptions', cell: (v) => (v.exception_count ? <span className="font-medium text-serious-ink">{num(v.exception_count)}</span> : <span className="text-ink-3">0</span>) },
              ]}
            />
            {data && <Pagination page={page} pageSize={data.page_size} total={data.total} onPage={(p) => setF({ page: String(p) })} />}
          </>
        )}
      </Card>
    </>
  )
}
