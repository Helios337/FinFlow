import { useQuery } from '@tanstack/react-query'
import { AlarmClock, CheckCircle2, Hourglass, Inbox, UserRound } from 'lucide-react'
import { Link, useNavigate } from 'react-router'
import { BarList, ChartCard, ColumnChart } from '../components/charts'
import { Card, ErrorState, PageHeader, Skeleton, StatTile } from '../components/ui'
import { api } from '../lib/api'
import { duration, money, month, num, pct, SOURCE_LABEL } from '../lib/format'
import { useSession } from '../lib/session-context'
import type { CaseSource, Overview } from '../lib/types'

export function OverviewPage() {
  const { user } = useSession()
  const navigate = useNavigate()
  const { data, error, isLoading } = useQuery({
    queryKey: ['overview', user?.id],
    queryFn: () => api.get<Overview>('/overview'),
  })

  if (error) return <ErrorState error={error} />
  if (isLoading || !data) return <OverviewSkeleton />

  const { cases, spend, ledger } = data
  const openTotal = (cases.by_status.open ?? 0) + (cases.by_status.in_review ?? 0) + (cases.by_status.pending_approval ?? 0)

  const bySource = Object.entries(
    cases.open_by_source.reduce<Record<string, { count: number; high: number; amount: number; currency: string }>>(
      (acc, r) => {
        const e = (acc[r.source] ??= { count: 0, high: 0, amount: 0, currency: r.currency })
        e.count += r.count
        e.amount += r.amount
        if (r.severity === 'HIGH') e.high += r.count
        return acc
      },
      {},
    ),
  ).sort((a, b) => b[1].count - a[1].count)

  return (
    <>
      <PageHeader
        title={user ? `Welcome back, ${user.full_name.split(' ')[0]}` : 'Overview'}
        description="Open exceptions across real public-sector spend and the ERP ledger, and where they stand in the review workflow."
      />

      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5">
        <Link to="/cases"><StatTile label="Open cases" value={num(openTotal)} icon={<Inbox className="size-4" />} hint={`${num(cases.unassigned)} unassigned`} /></Link>
        <Link to="/cases?view=mine"><StatTile label="My queue" value={num(cases.mine)} icon={<UserRound className="size-4" />} hint="Assigned to you" /></Link>
        <Link to="/cases?view=approval"><StatTile label="Awaiting approval" value={num(cases.awaiting_approval)} icon={<Hourglass className="size-4" />} tone={cases.awaiting_approval ? 'warning' : 'default'} hint="Proposed resolutions" /></Link>
        <Link to="/cases?view=overdue"><StatTile label="Overdue" value={num(cases.overdue)} icon={<AlarmClock className="size-4" />} tone={cases.overdue ? 'critical' : 'default'} hint="Past SLA due date" /></Link>
        <StatTile label="Closed (30 days)" value={num(cases.closed_30d)} icon={<CheckCircle2 className="size-4" />} tone="good" hint={cases.avg_hours_to_close ? `Avg ${duration(cases.avg_hours_to_close)} to close` : 'No closures yet'} />
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-3">
        <ChartCard
          className="xl:col-span-2"
          title="City of Chicago vendor payments"
          subtitle={`Real data, ${num(spend.payments)} payments to ${num(spend.vendors, { compact: true })} vendors - placeholder amounts excluded`}
          chart={
            <ColumnChart
              data={spend.monthly}
              xKey="month"
              series={[{ key: 'amount', label: 'Spend', color: 'var(--color-series-1)' }]}
              formatValue={(v) => money(v, 'USD', { compact: true })}
              formatAxis={(v) => money(v, 'USD', { compact: true })}
              formatLabel={month}
            />
          }
          table={{ headers: ['Month', 'Spend', 'Payments'], rows: spend.monthly.map((m) => [month(m.month), money(m.amount, 'USD'), num(m.payments)]) }}
        />
        <Card title="Open cases by source" subtitle="Ledger amounts in INR at latest FX rate">
          <ul className="divide-y divide-line">
            {bySource.map(([source, v]) => (
              <li key={source}>
                <button onClick={() => navigate(`/cases?source=${source}`)} className="flex w-full items-center justify-between gap-3 py-3 text-left hover:opacity-80">
                  <div>
                    <div className="text-sm font-medium text-ink">{SOURCE_LABEL[source as CaseSource]}</div>
                    <div className="text-xs text-ink-3">{num(v.high)} high severity · {money(v.amount, v.currency, { compact: true })} under review</div>
                  </div>
                  <div className="tabular text-lg font-semibold text-ink">{num(v.count)}</div>
                </button>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card title="Spend-audit findings by rule" subtitle={`${num(spend.total_findings)} findings - ${money(spend.duplicate_exposure, 'USD', { compact: true })} potential duplicate recovery`}>
          <BarList
            items={spend.findings.map((f) => ({ key: f.rule_id, label: `${f.rule_id} - ${f.rule_name}`, value: f.exposure, sub: `${num(f.count)} findings (${num(f.high)} high)` }))}
            formatValue={(v) => money(v, 'USD', { compact: true })}
            onSelect={(rule) => navigate(`/spend?tab=findings&rule_id=${rule}`)}
          />
        </Card>
        <Card title="ERP ledger health" subtitle="Synthetic medical-device ledger, INR">
          <div className="grid grid-cols-2 gap-4">
            <Metric label="Three-way match rate" value={pct(ledger.match_rate_pct)} />
            <Metric label="Outstanding payables" value={money(ledger.total_payables_inr, 'INR', { compact: true })} />
            <Metric label="Outstanding receivables" value={money(ledger.total_receivables_inr, 'INR', { compact: true })} />
            <Metric label="Open invoices" value={num(ledger.outstanding_invoices)} />
            <Metric label="Control violations" value={num(ledger.control_violations)} to="/controls" />
            <Metric label="Anomalies" value={num(ledger.anomalies)} to="/controls?tab=anomalies" />
          </div>
        </Card>
      </div>
    </>
  )
}

function Metric({ label, value, to }: { label: string; value: string; to?: string }) {
  const body = (
    <div className="rounded-lg bg-surface-2/70 px-3 py-2.5">
      <div className="text-xs text-ink-3">{label}</div>
      <div className="tabular mt-0.5 text-lg font-semibold text-ink">{value}</div>
    </div>
  )
  return to ? <Link to={to} className="hover:opacity-80">{body}</Link> : body
}

function OverviewSkeleton() {
  return (
    <div className="space-y-6">
      <Skeleton className="h-8 w-72" />
      <div className="grid grid-cols-5 gap-4">
        {Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-24" />)}
      </div>
      <Skeleton className="h-80" />
    </div>
  )
}
