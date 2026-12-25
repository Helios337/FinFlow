import { useMutation, useQueryClient } from '@tanstack/react-query'
import { PlayCircle, UserRound, X, XCircle } from 'lucide-react'
import { useState } from 'react'
import { api } from '../lib/api'
import { cn } from '../lib/cn'
import { num } from '../lib/format'
import { useWorkflow } from '../lib/hooks'
import { useSession } from '../lib/session-context'
import type { BulkResult, Case } from '../lib/types'
import { ActionDialog } from './ActionDialog'
import { Button, Select } from './ui'

interface Command {
  path: 'assign' | 'transition'
  /** The selected cases the user is allowed to do this to. */
  cases: Case[]
  body: Record<string, unknown>
  /** What happened, to follow "3 cases": "assigned to you". */
  done: string
}

const count = (n: number) => `${num(n)} ${n === 1 ? 'case' : 'cases'}`

/** Acts on every selected case at once. Approvals are left out on purpose:
 *  signing one off means looking at that case. */
export function CaseBulkBar({ cases, onFinish }: { cases: Case[]; onFinish: (unchangedIds: number[]) => void }) {
  const { user, users } = useSession()
  const qc = useQueryClient()
  const meta = useWorkflow()
  const [dismissing, setDismissing] = useState(false)

  const run = useMutation({
    mutationFn: (c: Command) =>
      api.post<BulkResult>(`/cases/${c.path}`, { cases: c.cases.map(({ id, version }) => ({ id, version })), ...c.body }),
    onSuccess: (result) => {
      setDismissing(false)
      onFinish(result.failed.map((f) => f.id))
    },
    // Also after an error: the server may have done the work before the answer got lost.
    onSettled: () => {
      for (const key of ['cases', 'case', 'overview', 'users']) qc.invalidateQueries({ queryKey: [key] })
    },
  })

  const takeable = cases.filter((c) => c.can_assign && c.assignee_id === null)
  const mine = cases.filter((c) => c.can_assign && c.assignee_id === user?.id)
  const assignable = cases.filter((c) => c.can_assign)
  const startable = cases.filter((c) => c.allowed_actions.includes('start'))
  const dismissable = cases.filter((c) => c.allowed_actions.includes('dismiss'))
  const isReviewer = user?.role === 'approver' || user?.role === 'admin'
  // Name the number only when it differs from the selection.
  const some = (list: Case[]) => (list.length > 0 && list.length < cases.length ? ` (${num(list.length)})` : '')
  const assign = (list: Case[], assignee_id: number | null, done: string) =>
    run.mutate({ path: 'assign', cases: list, body: { assignee_id }, done })

  const outcome = run.data && run.variables && (
    <>
      {run.data.done.length > 0 && <p>{count(run.data.done.length)} {run.variables.done}.</p>}
      {run.data.failed.length > 0 && (
        <>
          <p>{count(run.data.failed.length)} left unchanged:</p>
          <ul className="max-h-32 list-inside list-disc overflow-y-auto">
            {run.data.failed.map((f) => <li key={f.id}><span className="tabular">{f.case_number}</span>: {f.reason}</li>)}
          </ul>
        </>
      )}
    </>
  )
  const problem = run.error?.message
  const good = !problem && run.data?.failed.length === 0

  if (!cases.length && !outcome && !problem) return null
  return (
    <div className="sticky bottom-4 z-20 mt-4 rounded-xl border border-line-strong bg-surface shadow-lg">
      {(outcome || (problem && !dismissing)) && (
        <div
          role="status"
          className={cn(
            'flex items-start justify-between gap-3 px-4 py-2.5 text-sm',
            cases.length ? 'rounded-t-xl border-b border-line' : 'rounded-xl',
            good ? 'bg-good-soft text-good-ink' : problem ? 'bg-critical-soft text-critical-ink' : 'bg-serious-soft text-serious-ink',
          )}
        >
          <div className="min-w-0">{problem ?? outcome}</div>
          <button onClick={() => run.reset()} aria-label="Hide message" className="rounded p-0.5 hover:bg-surface/60"><X className="size-4" /></button>
        </div>
      )}
      {cases.length > 0 && (
        <div role="group" aria-label="Selected cases" className="flex flex-wrap items-center gap-2 px-4 py-3">
          <Button size="sm" variant="ghost" className="-ml-2" disabled={run.isPending} onClick={() => onFinish([])} aria-label="Clear selection" title="Clear selection">
            <X className="size-4" />
          </Button>
          <span className="tabular mr-2 text-sm font-medium text-ink">{num(cases.length)} selected</span>
          {isReviewer ? (
            <Select
              label="Assign to"
              value="choose"
              disabled={!assignable.length || run.isPending}
              onChange={(v) => {
                const id = v ? Number(v) : null
                const name = id === user.id ? 'you' : users.find((u) => u.id === id)?.full_name
                assign(assignable, id, name ? `assigned to ${name}` : 'released to the unassigned queue')
              }}
              options={[
                { value: 'choose', label: `Assign to...${some(assignable)}` },
                ...users.map((u) => ({ value: String(u.id), label: `${u.full_name} (${u.role})` })),
                { value: '', label: 'Nobody (release)' },
              ]}
            />
          ) : (
            <>
              {(takeable.length > 0 || !mine.length) && (
                <Button disabled={!takeable.length || run.isPending} onClick={() => assign(takeable, user!.id, 'assigned to you')}>
                  <UserRound className="size-4" /> Assign to me{some(takeable)}
                </Button>
              )}
              {mine.length > 0 && (
                <Button disabled={run.isPending} onClick={() => assign(mine, null, 'released to the unassigned queue')}>Release{some(mine)}</Button>
              )}
            </>
          )}
          <Button
            disabled={!startable.length || run.isPending}
            onClick={() => run.mutate({ path: 'transition', cases: startable, body: { action: 'start' }, done: 'now in review' })}
          >
            <PlayCircle className="size-4" /> Start review{some(startable)}
          </Button>
          <Button variant="danger" disabled={!dismissable.length || !meta || run.isPending} onClick={() => { run.reset(); setDismissing(true) }}>
            <XCircle className="size-4" /> Dismiss{some(dismissable)}
          </Button>
        </div>
      )}
      {dismissing && meta && (
        <ActionDialog
          action="dismiss"
          meta={meta}
          title={`Dismiss ${count(dismissable.length)}`}
          loading={run.isPending}
          error={problem}
          onClose={() => setDismissing(false)}
          onSubmit={(note, resolution_code) =>
            run.mutate({ path: 'transition', cases: dismissable, body: { action: 'dismiss', note, resolution_code }, done: 'dismissed' })
          }
        />
      )}
    </div>
  )
}
