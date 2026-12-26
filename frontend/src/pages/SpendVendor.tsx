import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { ArrowLeft } from 'lucide-react'
import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { BarList, ChartCard, ColumnChart } from '../components/charts'
import { Badge, Card, DataTable, ErrorState, PageHeader, Pagination, RefText, RowLink, SeverityBadge, Skeleton, StatTile, StatusBadge, Tiles } from '../components/ui'
import { api } from '../lib/api'
import { date, money, month, num } from '../lib/format'
import type { Finding, Page, PublicPayment } from '../lib/types'

interface Profile {
  vendor_key: string
  name: string
  name_variants: string[]
  payments: number
  total: number
  average: number
  median: number
  first_date: string
  last_date: string
  contracts: number
  direct_voucher_spend: number | null
  monthly: { month: string; amount: number; payments: number }[]
  departments: { name: string; amount: number; payments: number }[]
  findings: Finding[]
}

export function SpendVendorPage() {
  const { key = '' } = useParams()
  const [page, setPage] = useState(1)
  const { data: v, error } = useQuery({ queryKey: ['spend', 'vendor', key], queryFn: () => api.get<Profile>(`/spend/vendors/${encodeURIComponent(key)}`) })
  const { data: payments } = useQuery({
    queryKey: ['spend', 'vendor-payments', key, page],
    queryFn: () => api.get<Page<PublicPayment>>('/spend/payments', { vendor_key: key, page, page_size: 15 }),
    placeholderData: keepPreviousData,
  })
  if (error) return <ErrorState error={error} />
  if (!v) return <Skeleton className="h-96" />
  return (
    <>
      <Link to="/spend" className="mb-5 inline-flex items-center gap-1 text-sm text-ink-3 hover:text-ink"><ArrowLeft className="size-4" /> Spend audit</Link>
      <PageHeader
        title={v.name}
        meta="City of Chicago vendor, real payments"
        description={v.name_variants.length > 1 ? `Also paid as: ${v.name_variants.filter((n) => n !== v.name).join(', ')}` : `Paid ${date(v.first_date)} - ${date(v.last_date)}`}
      />
      <Tiles className="grid-cols-2 md:grid-cols-3 xl:grid-cols-5">
        <StatTile label="Total paid" value={money(v.total, 'USD', { compact: true })} hint={`${num(v.payments)} payments`} />
        <StatTile label="Median payment" value={money(v.median, 'USD')} hint={`Mean ${money(v.average, 'USD', { compact: true })}`} />
        <StatTile label="Contracts" value={num(v.contracts)} />
        <StatTile label="Direct vouchers" value={money(v.direct_voucher_spend ?? 0, 'USD', { compact: true })} hint="Non-contract spend" />
        <StatTile label="Audit findings" value={num(v.findings.length)} tone={v.findings.some((f) => f.severity === 'HIGH') ? 'critical' : 'default'} />
      </Tiles>
      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-3">
        <ChartCard
          className="xl:col-span-2"
          title="Monthly payments"
          chart={<ColumnChart data={v.monthly} xKey="month" series={[{ key: 'amount', label: 'Paid', color: 'var(--color-series-1)' }]} formatValue={(x) => money(x, 'USD', { compact: true })} formatAxis={(x) => money(x, 'USD', { compact: true })} formatLabel={month} />}
          table={{ headers: ['Month', 'Paid', 'Payments'], rows: v.monthly.map((m) => [month(m.month), money(m.amount, 'USD'), num(m.payments)]) }}
        />
        <Card title="Paying departments">
          <BarList items={v.departments.map((d) => ({ label: d.name, value: d.amount, sub: `${num(d.payments)} payments` }))} formatValue={(x) => money(x, 'USD', { compact: true })} />
        </Card>
      </div>
      {v.findings.length > 0 && (
        <Card className="mt-6" title="Audit findings" bodyClassName="p-0">
          <DataTable<Finding>
            rows={v.findings}
            rowKey={(f) => f.finding_key}
            rowTarget={(f) => (f.case_id ? { to: `/cases/${f.case_id}` } : undefined)}
            columns={[
              { key: 'rule', header: 'Rule', cell: (f) => <RefText>{f.rule_id}</RefText> },
              { key: 'reason', header: 'Reason', wrap: true, cell: (f) => <span className="line-clamp-2 max-w-2xl text-ink-2">{f.reason}</span> },
              { key: 'sev', header: 'Severity', cell: (f) => <SeverityBadge severity={f.severity} /> },
              { key: 'exp', header: 'Value at issue', align: 'right', cell: (f) => money(f.exposure, 'USD') },
              { key: 'case', header: 'Case', cell: (f) => (f.case_status ? <RowLink to={`/cases/${f.case_id}`}><StatusBadge status={f.case_status} /></RowLink> : <span className="text-xs text-ink-3">Not queued</span>) },
            ]}
          />
        </Card>
      )}
      <Card className="mt-6" title="Payment history" bodyClassName="p-0">
        <DataTable<PublicPayment>
          rows={payments?.items}
          loading={!payments}
          rowKey={(p) => p.payment_id}
          columns={[
            { key: 'date', header: 'Check date', cell: (p) => date(p.check_date) },
            { key: 'voucher', header: 'Voucher', cell: (p) => <span className="tabular">{p.voucher_number}</span> },
            { key: 'contract', header: 'Contract', cell: (p) => (p.is_direct_voucher ? <Badge>Direct voucher</Badge> : <span className="tabular">{p.contract_number}</span>) },
            { key: 'dept', header: 'Department', cell: (p) => <span className="text-ink-2">{p.department_name ?? '-'}</span> },
            { key: 'amount', header: 'Amount', align: 'right', cell: (p) => money(p.amount, 'USD') },
          ]}
        />
        {payments && <Pagination page={page} data={payments} onPage={setPage} />}
      </Card>
    </>
  )
}
