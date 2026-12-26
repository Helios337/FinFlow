import { useQuery } from '@tanstack/react-query'
import { AlarmClock, ArrowRight } from 'lucide-react'
import { Link, useNavigate } from 'react-router'
import { BarList, ChartCard, ColumnChart } from '../components/charts'
import { Card, ErrorState, PageHeader, SeverityBadge, Skeleton, SourceBadge, StatTile, StatusBadge, Tiles } from '../components/ui'
import { api } from '../lib/api'
import { duration, money, month, num, pct, relative, SOURCE_LABEL } from '../lib/format'
import { useSession } from '../lib/session-context'
import type { Case, CaseSource, Overview, Page, User } from '../lib/types'

const OPEN = ['open', 'in_review', 'pending_approval'] as const

/**
 * Which slice of the queue the overview opens on. Approvers see what waits
 * for their sign-off, analysts their own queue, and anyone with an empty
 * queue the unassigned cases that most need an owner.
 */
function nextUp(user: User | null, c: Overview['cases']) {
  const reviewer = user?.role === 'approver' || user?.role === 'admin'
  if (reviewer && c.awaiting_approval > 0)
    return { title: 'Waiting for your sign-off', view: 'approval', params: { status: ['pending_approval'] } }
  if (c.mine > 0) return { title: 'Your queue', view: 'mine', params: { status: [...OPEN], assignee: 'me' } }
  return { title: 'Unassigned, most severe first', view: 'unassigned', params: { status: ['open', 'in_review'], assignee: 'unassigned' } }
}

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
  const maxSource = Math.max(1, ...bySource.map(([, v]) => v.count))

  return (
    <>
      <PageHeader
        title="Overview"
        description="Suspicious payments, and where each one stands in review."
      />
      <Headline spend={spend} />

      <Tiles className="grid-cols-2 md:grid-cols-3 xl:grid-cols-5">
        <StatTile to="/cases" label="Open cases" value={num(openTotal)} hint={`${num(cases.unassigned)} unassigned`} />
        <StatTile to="/cases?view=mine" label="My queue" value={num(cases.mine)} hint="Assigned to you" />
        <StatTile to="/cases?view=approval" label="Awaiting approval" value={num(cases.awaiting_approval)} tone={cases.awaiting_approval ? 'warning' : 'default'} hint="Proposed resolutions" />
        <StatTile to="/cases?view=overdue" label="Overdue" value={num(cases.overdue)} tone={cases.overdue ? 'critical' : 'default'} hint="Past the SLA due date" />
        <StatTile label="Closed in 30 days" value={num(cases.closed_30d)} tone="good" hint={(cases.avg_hours_to_close ?? 0) >= 1 ? `${duration(cases.avg_hours_to_close!)} average to close` : 'Resolved or dismissed'} />
      </Tiles>

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-3">
        <NextUp className="xl:col-span-2" slice={nextUp(user, cases)} userId={user?.id} />
        <Card title="Open cases by source" subtitle="Ledger amounts in INR at the latest FX rate">
          <ul className="-mx-2">
            {bySource.map(([source, v]) => (
              <li key={source}>
                <button
                  onClick={() => navigate(`/cases?source=${source}`)}
                  className="block w-full rounded-md px-2 py-2.5 text-left transition-colors hover:bg-surface-2"
                >
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="text-sm font-medium text-ink">{SOURCE_LABEL[source as CaseSource]}</span>
                    <span className="tabular text-sm font-semibold text-ink">{num(v.count)}</span>
                  </div>
                  {/* Dark part: high severity. Light part: everything else. */}
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-sm bg-surface-2">
                    <div className="flex h-full overflow-hidden rounded-sm bg-ink/25" style={{ width: `${Math.max(1.5, (v.count / maxSource) * 100)}%` }}>
                      <div className="h-full bg-ink/75" style={{ width: `${(v.high / v.count) * 100}%` }} />
                    </div>
                  </div>
                  <div className="tabular mt-1.5 text-xs text-ink-3">
                    {num(v.high)} high severity · {money(v.amount, v.currency, { compact: true })} under review
                  </div>
                </button>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-3">
        <ChartCard
          className="xl:col-span-2"
          title="City of Chicago vendor payments"
          subtitle={`${num(spend.payments)} payments to ${num(spend.vendors, { compact: true })} vendors, USD. Placeholder amounts excluded.`}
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
        <Card
          title="Spend-audit findings by rule"
          subtitle={`${num(spend.total_findings)} findings, ${money(spend.duplicate_exposure, 'USD', { compact: true })} potential duplicate recovery`}
        >
          <BarList
            items={spend.findings.map((f) => ({ key: f.rule_id, label: `${f.rule_id} ${f.rule_name}`, value: f.exposure, sub: `${num(f.count)} findings, ${num(f.high)} high` }))}
            formatValue={(v) => money(v, 'USD', { compact: true })}
            onSelect={(rule) => navigate(`/spend?tab=findings&rule_id=${rule}`)}
          />
        </Card>
      </div>

      <section className="mt-6">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-[0.9375rem] font-semibold text-ink">ERP ledger health</h2>
          <span className="text-[0.8125rem] text-ink-3">Synthetic medical-device ledger, INR</span>
        </div>
        <Tiles className="grid-cols-2 md:grid-cols-3 xl:grid-cols-6">
          <StatTile to="/reconciliation" label="Three-way match rate" value={pct(ledger.match_rate_pct)} />
          <StatTile label="Outstanding payables" value={money(ledger.total_payables_inr, 'INR', { compact: true })} />
          <StatTile label="Outstanding receivables" value={money(ledger.total_receivables_inr, 'INR', { compact: true })} />
          <StatTile label="Open invoices" value={num(ledger.outstanding_invoices)} />
          <StatTile to="/controls" label="Control violations" value={num(ledger.control_violations)} />
          <StatTile to="/controls?tab=anomalies" label="Anomalies" value={num(ledger.anomalies)} />
        </Tiles>
      </section>
    </>
  )
}

const DUPLICATE_RULES = ['SA1', 'SA2']

/** The result FinFlow exists to produce, next to the two rules that add up to it. */
function Headline({ spend }: { spend: Overview['spend'] }) {
  const parts = spend.findings.filter((f) => DUPLICATE_RULES.includes(f.rule_id))
  return (
    <section className="mb-6 grid grid-cols-1 gap-x-10 gap-y-6 rounded-lg bg-brand p-6 text-white sm:p-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] lg:items-center">
      <div>
        <h2 className="text-[0.9375rem] font-medium">Potential duplicate payments</h2>
        <div className="title mt-1 text-6xl leading-none sm:text-7xl">{money(spend.duplicate_exposure, 'USD', { compact: true })}</div>
        <p className="mt-4 max-w-xl text-[0.9375rem] leading-relaxed text-white/90">
          Found in {num(spend.payments)} real City of Chicago payments worth {money(spend.total_spend, 'USD', { compact: true })}. These are leads to check, not confirmed overpayments.
        </p>
      </div>
      <ul className="space-y-2">
        {parts.map((f) => (
          <li key={f.rule_id}>
            <Link
              to={`/spend?tab=findings&rule_id=${f.rule_id}`}
              className="flex items-center gap-4 rounded-md bg-white/12 px-4 py-3 transition-colors hover:bg-white/20 focus-visible:outline-white"
            >
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{f.rule_name}</span>
                <span className="block text-[0.8125rem] text-white/90">Review {num(f.count)} findings</span>
              </span>
              {/* Whole dollars, so the two visibly add up to the total. */}
              <span className="text-lg font-semibold">${num(Math.round(f.exposure))}</span>
              <ArrowRight className="size-4 shrink-0" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}

function NextUp({
  slice,
  userId,
  className,
}: {
  slice: ReturnType<typeof nextUp>
  userId?: number
  className?: string
}) {
  const navigate = useNavigate()
  const { data, error } = useQuery({
    queryKey: ['cases', 'list', 'next-up', slice.view, userId],
    queryFn: () => api.get<Page<Case>>('/cases', { ...slice.params, page: 1, page_size: 6 }),
  })
  return (
    <Card
      className={className}
      title={slice.title}
      subtitle={data ? `${num(data.total)} ${data.total === 1 ? 'case' : 'cases'}` : undefined}
      actions={
        <Link to={`/cases?view=${slice.view}`} className="inline-flex shrink-0 items-center gap-1 text-[0.8125rem] font-medium text-accent-ink hover:underline">
          Open the list <ArrowRight className="size-3.5" aria-hidden />
        </Link>
      }
      bodyClassName="pb-2"
    >
      {error ? (
        <div className="px-5 pb-3"><ErrorState error={error} /></div>
      ) : !data ? (
        <div className="space-y-2 px-5 pb-3">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-11" />)}</div>
      ) : data.items.length === 0 ? (
        <p className="px-5 pb-4 text-sm text-ink-3">Nothing here right now.</p>
      ) : (
        <ul className="border-t border-line">
          {data.items.map((c) => (
            <li key={c.id} className="border-b border-line last:border-0">
              <button
                onClick={() => navigate(`/cases/${c.id}`)}
                className="grid w-full grid-cols-[5.5rem_minmax(0,1fr)_auto] items-center gap-x-4 px-5 py-3 text-left transition-colors hover:bg-surface-2 max-sm:grid-cols-[minmax(0,1fr)_auto]"
              >
                <span className="max-sm:hidden"><SeverityBadge severity={c.severity} /></span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-ink" title={c.title}>{c.title}</span>
                  <span className="mt-0.5 flex items-center gap-1.5 text-xs text-ink-3">
                    <span className="sm:hidden"><SeverityBadge severity={c.severity} /></span>
                    <span className="tabular whitespace-nowrap">{c.case_number}</span>
                    <span aria-hidden className="max-sm:hidden">·</span>
                    <span className="max-sm:hidden"><SourceBadge source={c.source} /></span>
                    {slice.view !== 'approval' && (
                      <>
                        <span aria-hidden className="max-sm:hidden">·</span>
                        <span className="max-sm:hidden"><StatusBadge status={c.status} /></span>
                      </>
                    )}
                  </span>
                </span>
                <span className="text-right">
                  <span className="tabular block text-sm font-medium text-ink">{money(c.amount, c.currency ?? 'USD', { compact: true })}</span>
                  <span className={c.overdue ? 'mt-0.5 inline-flex items-center gap-1 text-xs font-medium text-critical-ink' : 'mt-0.5 block text-xs text-ink-3'}>
                    {c.overdue && <AlarmClock className="size-3" aria-label="Overdue" />}
                    Due {relative(c.due_at)}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

function OverviewSkeleton() {
  return (
    <div className="space-y-6">
      <Skeleton className="h-8 w-72" />
      <Skeleton className="h-24" />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <Skeleton className="h-80 xl:col-span-2" />
        <Skeleton className="h-80" />
      </div>
    </div>
  )
}
