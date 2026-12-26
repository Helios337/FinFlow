import { useQuery } from '@tanstack/react-query'
import { AlarmClock, ArrowRight, CircleCheck } from 'lucide-react'
import { Link, useNavigate } from 'react-router'
import { BarList, ChartCard, ColumnChart } from '../components/charts'
import { Card, ErrorState, PageHeader, SeverityBadge, Skeleton, StatTile, StatusBadge, Tiles } from '../components/ui'
import { api } from '../lib/api'
import { count, duration, money, month, num, reconLabel, relative } from '../lib/format'
import { useSession } from '../lib/session-context'
import type { Case, Overview, Page, ReconciliationSummary, User } from '../lib/types'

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

  const { cases, reconciliation, spend } = data
  const openTotal = (cases.by_status.open ?? 0) + (cases.by_status.in_review ?? 0) + (cases.by_status.pending_approval ?? 0)

  return (
    <>
      <PageHeader
        title="Overview"
        description="What FinFlow found, and where each case stands in review."
      />
      {spend.payments > 0 && <Headline spend={spend} />}
      {reconciliation.length > 0 && <InvoiceSummary summary={reconciliation} />}

      <Tiles className="grid-cols-2 md:grid-cols-3 xl:grid-cols-5">
        <StatTile to="/cases" label="Open cases" value={num(openTotal)} hint={`${num(cases.unassigned)} unassigned`} />
        <StatTile to="/cases?view=mine" label="My queue" value={num(cases.mine)} hint="Assigned to you" />
        <StatTile to="/cases?view=approval" label="Awaiting approval" value={num(cases.awaiting_approval)} tone={cases.awaiting_approval ? 'warning' : 'default'} hint="Proposed resolutions" />
        <StatTile to="/cases?view=overdue" label="Overdue" value={num(cases.overdue)} tone={cases.overdue ? 'critical' : 'default'} hint="Past the SLA due date" />
        <StatTile label="Closed in 30 days" value={num(cases.closed_30d)} tone="good" hint={(cases.avg_hours_to_close ?? 0) >= 1 ? `${duration(cases.avg_hours_to_close!)} average to close` : 'Resolved or dismissed'} />
      </Tiles>

      {Object.keys(cases.by_status).length > 0 && <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-3">
        <NextUp className={spend.total_findings > 0 ? 'xl:col-span-2' : 'xl:col-span-3'} slice={nextUp(user, cases)} userId={user?.id} />
        {spend.total_findings > 0 && <Card
          title="Findings by rule"
          subtitle={`${count(spend.total_findings, 'finding')}. Select a rule to see why.`}
        >
          <BarList
            items={spend.findings.map((f) => ({ key: f.rule_id, label: f.rule_name, value: f.exposure, sub: `${count(f.count, 'finding')}, ${num(f.high)} high` }))}
            formatValue={(v) => money(v, 'USD', { compact: true })}
            onSelect={(rule) => navigate(`/spend?tab=findings&rule_id=${rule}`)}
          />
        </Card>}
      </div>}

      {spend.payments > 0 && <ChartCard
        className="mt-6"
        title="Payments by month"
        subtitle={`${count(spend.payments, 'payment')} to ${count(spend.vendors, 'vendor')}, USD. Placeholder amounts excluded.`}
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
      />}
    </>
  )
}

/** What reconciling the invoices found, one link per status that needs a look. */
function InvoiceSummary({ summary }: { summary: ReconciliationSummary }) {
  const total = summary.reduce((a, s) => a + s.count, 0)
  const matched = summary.find((s) => s.status === 'MATCHED')?.count ?? 0
  const others = summary.filter((s) => s.status !== 'MATCHED')
  return (
    <Card
      className="mb-6"
      title="Invoices"
      subtitle={`${num(matched)} of ${count(total, 'invoice')} match their payments and the bank.`}
      actions={
        <Link to="/reconciliation" className="inline-flex shrink-0 items-center gap-1 text-[0.8125rem] font-medium text-accent-ink hover:underline">
          Open the list <ArrowRight className="size-3.5" aria-hidden />
        </Link>
      }
    >
      {others.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {others.map((s) => (
            <li key={s.status}>
              <Link to={`/reconciliation?status=${s.status}`} className="flex items-center gap-2 rounded-md border border-line px-3 py-1.5 text-sm text-ink-2 transition-colors hover:bg-surface-2">
                {reconLabel(s.status)} <span className="tabular font-semibold text-ink">{num(s.count)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

const DUPLICATE_RULES = ['SA1', 'SA2']

/** The answer to "is anything wrong?", next to the rules behind it. */
function Headline({ spend }: { spend: Overview['spend'] }) {
  const checked = `${count(spend.payments, 'payment')} worth ${money(spend.total_spend, 'USD', { compact: true })}`
  if (spend.total_findings === 0)
    return (
      <section className="mb-6 flex items-start gap-3 rounded-lg border border-line bg-surface p-6">
        <CircleCheck className="mt-0.5 size-5 shrink-0 text-good-ink" aria-hidden />
        <div>
          <h2 className="font-semibold text-ink">No problems found</h2>
          <p className="mt-1 text-sm text-ink-2">FinFlow checked {checked}. No payment matched a rule.</p>
        </div>
      </section>
    )
  const duplicates = spend.duplicate_exposure > 0
  const parts = duplicates ? spend.findings.filter((f) => DUPLICATE_RULES.includes(f.rule_id)) : spend.findings
  return (
    <section className="mb-6 grid grid-cols-1 gap-x-10 gap-y-6 rounded-lg bg-brand p-6 text-white sm:p-8 xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] xl:items-center">
      <div>
        <h2 className="text-[0.9375rem] font-medium">{duplicates ? 'Potential duplicate payments' : 'Findings to check'}</h2>
        <div className="title mt-1 text-6xl leading-none sm:text-7xl">
          {duplicates ? money(spend.duplicate_exposure, 'USD', { compact: true }) : num(spend.total_findings)}
        </div>
        <p className="mt-4 max-w-xl text-[0.9375rem] leading-relaxed text-white/90">
          Found in {checked}. These are leads to check, not confirmed {duplicates ? 'overpayments' : 'problems'}.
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
                <span className="block text-[0.8125rem] text-white/90">Review {count(f.count, 'finding')}</span>
              </span>
              {/* Whole dollars, so the parts visibly add up to the total. */}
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
                  <span className="mt-0.5 block truncate text-[0.8125rem] text-ink-2" title={c.description ?? undefined}>{c.description}</span>
                  <span className="mt-0.5 flex items-center gap-1.5 text-xs text-ink-3">
                    <span className="sm:hidden"><SeverityBadge severity={c.severity} /></span>
                    <span className="tabular whitespace-nowrap">{c.case_number}</span>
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
