import { useQuery } from '@tanstack/react-query'
import { ArrowLeft } from 'lucide-react'
import { Link, useParams } from 'react-router'
import { BarList, ChartCard, ColumnChart } from '../components/charts'
import { Badge, Card, DataTable, EmptyState, ErrorState, KeyValue, PageHeader, RowLink, SeverityBadge, Skeleton, StatTile, StatusBadge } from '../components/ui'
import { api } from '../lib/api'
import { date, money, month, num, reconLabel, titleCase } from '../lib/format'
import type { CaseStatus, Severity } from '../lib/types'

interface Vendor {
  vendor_id: string
  vendor_name: string
  country: string
  region: string
  vendor_category: string
  payment_terms_days: number
  currency: string
  status: string
  invoice_count: number
  spend_inr: number
  outstanding_inr: number
  exception_count: number
  monthly_spend: { month: string; amount: number }[]
  status_breakdown: { status: string; count: number }[]
  aging: { bucket: string; count: number; amount: number }[]
  recent_invoices: { invoice_id: string; invoice_date: string; due_date: string; currency: string; total_amount: number; recon_status: string | null }[]
  open_cases: { id: number; title: string; severity: Severity; status: CaseStatus }[]
}

const BUCKETS = ['Current', '1-30', '31-60', '61-90', '90+']

export function VendorDetailPage() {
  const { id } = useParams()
  const { data: v, error } = useQuery({ queryKey: ['ledger', 'vendor', id], queryFn: () => api.get<Vendor>(`/ledger/vendors/${id}`) })
  if (error) return <ErrorState error={error} />
  if (!v) return <Skeleton className="h-96" />
  const aging = BUCKETS.map((b) => v.aging.find((a) => a.bucket === b) ?? { bucket: b, count: 0, amount: 0 })
  return (
    <>
      <Link to="/vendors" className="mb-4 inline-flex items-center gap-1 text-sm text-ink-3 hover:text-ink"><ArrowLeft className="size-4" /> Vendors</Link>
      <PageHeader eyebrow={<span className="tabular">{v.vendor_id} · ERP ledger (synthetic)</span>} title={v.vendor_name} description={<span className="flex gap-2 pt-1"><Badge>{v.vendor_category}</Badge><Badge>{v.country}</Badge><Badge>{v.currency}</Badge></span>} />
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatTile label="Total spend" value={money(v.spend_inr, 'INR', { compact: true })} hint={`${num(v.invoice_count)} invoices`} />
        <StatTile label="Outstanding payable" value={money(v.outstanding_inr, 'INR', { compact: true })} />
        <StatTile label="Reconciliation exceptions" value={num(v.exception_count)} tone={v.exception_count ? 'warning' : 'default'} />
        <StatTile label="Open cases" value={num(v.open_cases.length)} tone={v.open_cases.length ? 'critical' : 'default'} />
      </div>
      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-3">
        <ChartCard
          className="xl:col-span-2"
          title="Monthly invoiced spend (INR)"
          chart={<ColumnChart data={v.monthly_spend} xKey="month" series={[{ key: 'amount', label: 'Invoiced', color: 'var(--color-series-1)' }]} formatValue={(x) => money(x, 'INR', { compact: true })} formatAxis={(x) => money(x, 'INR', { compact: true })} formatLabel={month} />}
          table={{ headers: ['Month', 'Invoiced (INR)'], rows: v.monthly_spend.map((m) => [month(m.month), money(m.amount, 'INR')]) }}
        />
        <Card title="Payables aging" subtitle="Outstanding amount by days past due">
          <BarList items={aging.map((a) => ({ label: a.bucket === 'Current' ? 'Not yet due' : `${a.bucket} days`, value: a.amount, sub: `${num(a.count)} invoices` }))} formatValue={(x) => money(x, 'INR', { compact: true })} />
        </Card>
      </div>
      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-3">
        <Card title="Profile">
          <KeyValue items={[['Region', v.region], ['Payment terms', `${v.payment_terms_days} days`], ['Status', titleCase(v.status)], ...v.status_breakdown.map((s) => [reconLabel(s.status), num(s.count)] as [string, string])]} />
        </Card>
        <Card title="Open cases" className="xl:col-span-2" bodyClassName="p-0">
          {v.open_cases.length === 0 ? <EmptyState title="No open cases" description="Nothing needs review for this vendor." /> : (
            <DataTable rows={v.open_cases} rowKey={(c) => c.id} rowTarget={(c) => ({ to: `/cases/${c.id}` })} columns={[
              { key: 't', header: 'Case', cell: (c) => <RowLink to={`/cases/${c.id}`} className="font-medium text-ink">{c.title}</RowLink> },
              { key: 's', header: 'Severity', cell: (c) => <SeverityBadge severity={c.severity} /> },
              { key: 'st', header: 'Status', cell: (c) => <StatusBadge status={c.status} /> },
            ]} />
          )}
        </Card>
      </div>
      <Card className="mt-6" title="Recent invoices" bodyClassName="p-0">
        <DataTable rows={v.recent_invoices} rowKey={(i) => i.invoice_id} columns={[
          { key: 'id', header: 'Invoice', cell: (i) => <span className="tabular font-medium text-ink">{i.invoice_id}</span> },
          { key: 'd', header: 'Invoice date', cell: (i) => date(i.invoice_date) },
          { key: 'due', header: 'Due', cell: (i) => date(i.due_date) },
          { key: 'st', header: 'Reconciliation', cell: (i) => (i.recon_status ? <Badge tone={i.recon_status === 'MATCHED' ? 'good' : i.recon_status === 'MISSING_PAYMENT' ? 'neutral' : 'serious'}>{reconLabel(i.recon_status)}</Badge> : '-') },
          { key: 'amt', header: 'Total', align: 'right', cell: (i) => money(i.total_amount, i.currency) },
        ]} />
      </Card>
    </>
  )
}
