import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { AlarmClock } from 'lucide-react'
import { useState } from 'react'
import { useLocation } from 'react-router'
import { CaseBulkBar } from '../components/CaseBulkBar'
import { SearchInput } from '../components/filters'
import {
  Card,
  DataTable,
  ErrorState,
  PageHeader,
  Pagination,
  RowLink,
  Select,
  SeverityBadge,
  SourceBadge,
  StatusBadge,
  Tabs,
  type Column,
} from '../components/ui'
import { api } from '../lib/api'
import { money, relative } from '../lib/format'
import { useDebouncedSearch, useUrlState } from '../lib/hooks'
import { useSession } from '../lib/session-context'
import type { Case, CaseStats, CaseStatus, Page } from '../lib/types'

type View = 'queue' | 'mine' | 'unassigned' | 'approval' | 'overdue' | 'closed' | 'all'

const VIEWS: Record<View, { label: string; status?: CaseStatus[]; assignee?: string; overdue?: boolean }> = {
  queue: { label: 'Open', status: ['open', 'in_review', 'pending_approval'] },
  mine: { label: 'My queue', status: ['open', 'in_review', 'pending_approval'], assignee: 'me' },
  unassigned: { label: 'Unassigned', status: ['open', 'in_review', 'pending_approval'], assignee: 'unassigned' },
  approval: { label: 'Awaiting approval', status: ['pending_approval'] },
  overdue: { label: 'Overdue', overdue: true },
  closed: { label: 'Closed', status: ['resolved', 'dismissed'] },
  all: { label: 'All' },
}

export function CasesPage() {
  const { search: filters } = useLocation()
  const { user } = useSession()
  const [f, setF] = useUrlState({ view: 'queue', source: '', severity: '', q: '', sort: '', page: '1' })
  const [search, setSearch] = useDebouncedSearch(f.q, (q) => setF({ q }))

  const viewKey = f.view in VIEWS ? (f.view as View) : 'queue'
  const view = VIEWS[viewKey]
  const page = Number(f.page) || 1
  const { data, error, isFetching } = useQuery({
    queryKey: ['cases', 'list', f, user?.id],
    queryFn: () =>
      api.get<Page<Case>>('/cases', {
        status: view.status,
        assignee: view.assignee,
        overdue: view.overdue,
        source: f.source,
        severity: f.severity,
        q: f.q,
        sort: f.sort,
        page,
        page_size: 25,
      }),
    placeholderData: keepPreviousData,
  })
  const { data: stats } = useQuery({
    queryKey: ['cases', 'stats', user?.id],
    queryFn: () => api.get<CaseStats>('/cases/stats'),
  })

  const counts: Partial<Record<View, number>> | undefined = stats && {
    queue: (stats.by_status.open ?? 0) + (stats.by_status.in_review ?? 0) + (stats.by_status.pending_approval ?? 0),
    mine: stats.mine,
    unassigned: stats.unassigned,
    approval: stats.awaiting_approval,
    overdue: stats.overdue,
    closed: (stats.by_status.resolved ?? 0) + (stats.by_status.dismissed ?? 0),
  }

  // A selection belongs to the list it was made in: changing the filters, the
  // page or the acting user drops it, so nobody acts on rows they cannot see.
  const scope = JSON.stringify([f, user?.id])
  const [selection, setSelection] = useState({ scope, ids: new Set<string | number>() })
  const selected = selection.scope === scope ? selection.ids : new Set<string | number>()
  const select = (ids: Iterable<string | number>) => setSelection({ scope, ids: new Set(ids) })

  // The case page uses the filters to lead back to this list.
  const target = (c: Case) => ({ to: `/cases/${c.id}`, state: { filters } })

  const columns: Column<Case>[] = [
    {
      key: 'title',
      header: 'Case',
      // Takes the width the other columns leave, and shortens long titles.
      className: 'w-full min-w-60 max-w-0',
      cell: (c) => (
        <div>
          <RowLink {...target(c)} className="block truncate font-medium text-ink" title={c.title}>{c.title}</RowLink>
          <div className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-ink-3">
            <span className="tabular">{c.case_number}</span>
            <span aria-hidden>·</span>
            <SourceBadge source={c.source} />
            <span aria-hidden>·</span>
            {/* Show the counterparty unless the title already names it. */}
            <span className="truncate">
              {c.entity_name && !c.title.includes(c.entity_name) ? c.entity_name : c.category}
            </span>
          </div>
        </div>
      ),
    },
    { key: 'severity', header: 'Severity', sortKey: 'severity', cell: (c) => <SeverityBadge severity={c.severity} /> },
    { key: 'status', header: 'Status', cell: (c) => <StatusBadge status={c.status} /> },
    { key: 'amount', header: 'Amount', align: 'right', sortKey: 'amount', cell: (c) => money(c.amount, c.currency ?? 'USD') },
    { key: 'assignee', header: 'Assignee', cell: (c) => <span className="whitespace-nowrap">{c.assignee_name ?? <span className="text-ink-3">Unassigned</span>}</span> },
    {
      key: 'due',
      header: 'Due',
      sortKey: 'due_at',
      cell: (c) =>
        ['resolved', 'dismissed'].includes(c.status) ? (
          <span className="whitespace-nowrap text-ink-3">Closed {relative(c.resolved_at)}</span>
        ) : (
          <span className={c.overdue ? 'inline-flex items-center gap-1 whitespace-nowrap font-medium text-critical-ink' : 'whitespace-nowrap text-ink-2'}>
            {c.overdue && <AlarmClock className="size-3.5" aria-label="Overdue" />}
            {relative(c.due_at)}
          </span>
        ),
    },
  ]

  return (
    <>
      <PageHeader
        title="Exception cases"
        description="Every finding that needs a human decision. Take a case, investigate the evidence, propose a resolution, and an approver signs it off."
      />
      <Card bodyClassName="p-0">
        <div className="px-4 pt-2">
          <Tabs
            value={viewKey}
            onChange={(v) => setF({ view: v })}
            tabs={(Object.keys(VIEWS) as View[]).map((v) => ({ value: v, label: VIEWS[v].label, count: counts?.[v] }))}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2 px-4 py-3">
          <SearchInput value={search} onChange={setSearch} placeholder="Search title, counterparty or FF-000123" />
          <Select
            label="Source"
            value={f.source}
            onChange={(v) => setF({ source: v })}
            options={[
              { value: '', label: 'All sources' },
              { value: 'spend_audit', label: 'Spend audit (real)' },
              { value: 'reconciliation', label: 'Reconciliation' },
              { value: 'control', label: 'Control' },
              { value: 'anomaly', label: 'Anomaly' },
            ]}
          />
          <Select
            label="Severity"
            value={f.severity}
            onChange={(v) => setF({ severity: v })}
            options={[
              { value: '', label: 'All severities' },
              { value: 'HIGH', label: 'High' },
              { value: 'MEDIUM', label: 'Medium' },
            ]}
          />
          {isFetching && <span className="text-xs text-ink-3">Updating...</span>}
        </div>
        {error ? (
          <div className="p-4"><ErrorState error={error} /></div>
        ) : (
          <>
            <DataTable
              columns={columns}
              rows={data?.items}
              rowKey={(c) => c.id}
              loading={!data}
              rowTarget={target}
              selection={{ keys: selected, onChange: select, label: (c) => `${c.case_number} ${c.title}` }}
              sort={f.sort}
              onSort={(s) => setF({ sort: s })}
            />
            {data && <Pagination page={page} data={data} onPage={(p) => setF({ page: String(p) })} />}
          </>
        )}
      </Card>
      {/* The key drops the last message when someone else takes over. */}
      <CaseBulkBar key={user?.id} cases={data?.items.filter((c) => selected.has(c.id)) ?? []} onFinish={select} />
    </>
  )
}
