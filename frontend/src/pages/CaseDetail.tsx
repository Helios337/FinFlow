import { cn } from '../lib/cn'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlarmClock,
  ArrowLeft,
  CheckCircle2,
  CircleDot,
  MessageSquare,
  PlayCircle,
  RotateCcw,
  Send,
  ShieldCheck,
  Undo2,
  UserRound,
  XCircle,
  Zap,
} from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Link, useLocation, useParams } from 'react-router'
import { ActionDialog } from '../components/ActionDialog'
import {
  Badge,
  Button,
  Card,
  DataTable,
  ErrorState,
  KeyValue,
  PageHeader,
  Select,
  SeverityBadge,
  Skeleton,
  SourceBadge,
  StatusBadge,
  Textarea,
} from '../components/ui'
import { ApiError, api } from '../lib/api'
import { STATUS_LABEL, date, dateTime, money, relative, reconLabel, titleCase } from '../lib/format'
import { useWorkflow } from '../lib/hooks'
import { useSession } from '../lib/session-context'
import type { ActionName, CaseDetail, CaseEvent, PublicPayment, ReconciledInvoice, User, WorkflowMeta } from '../lib/types'

const ACTION_ICON: Record<ActionName, ReactNode> = {
  start: <PlayCircle className="size-4" />,
  propose: <Send className="size-4" />,
  approve: <ShieldCheck className="size-4" />,
  reject: <Undo2 className="size-4" />,
  dismiss: <XCircle className="size-4" />,
  reopen: <RotateCcw className="size-4" />,
}
const PRIMARY: ActionName[] = ['start', 'propose', 'approve']
const PAST: Record<ActionName, string> = {
  start: 'started review',
  propose: 'proposed a resolution',
  approve: 'approved the resolution',
  reject: 'sent the case back',
  dismiss: 'dismissed the case',
  reopen: 'reopened the case',
}

export function CaseDetailPage() {
  const { id } = useParams()
  const { state } = useLocation()
  const { user, users } = useSession()
  const qc = useQueryClient()
  const key = ['case', id, user?.id]
  const { data: c, error } = useQuery({ queryKey: key, queryFn: () => api.get<CaseDetail>(`/cases/${id}`) })
  const meta = useWorkflow()
  const [pending, setPending] = useState<ActionName | null>(null)
  const [banner, setBanner] = useState<{ tone: 'error' | 'ok'; text: string; userId?: number } | null>(null)

  const onSuccess = (updated: CaseDetail, message: string) => {
    qc.setQueryData(key, updated)
    qc.invalidateQueries({ queryKey: ['cases'] })
    qc.invalidateQueries({ queryKey: ['overview'] })
    qc.invalidateQueries({ queryKey: ['users'] })
    setBanner({ tone: 'ok', text: message, userId: user?.id })
  }
  const refreshOnConflict = (err: unknown) => {
    if (err instanceof ApiError && err.status === 409) qc.invalidateQueries({ queryKey: key })
  }
  const onError = (err: unknown) => {
    setBanner({ tone: 'error', text: err instanceof Error ? err.message : 'Action failed.', userId: user?.id })
    refreshOnConflict(err)
  }

  const transition = useMutation({
    mutationFn: (body: { action: ActionName; note?: string; resolution_code?: string }) =>
      api.post<CaseDetail>(`/cases/${id}/transition`, { ...body, version: c?.version }),
    onSuccess: (d, v) => {
      setPending(null)
      onSuccess(d, `${meta?.actions[v.action].label ?? 'Action'} recorded. Case is now ${STATUS_LABEL[d.status].toLowerCase()}.`)
    },
    // The dialog shows its own error; the banner would be hidden behind it.
    onError: (err) => (pending ? refreshOnConflict(err) : onError(err)),
  })
  const assign = useMutation({
    mutationFn: (assignee_id: number | null) => api.post<CaseDetail>(`/cases/${id}/assign`, { assignee_id, version: c?.version }),
    onSuccess: (d) => onSuccess(d, d.assignee_name ? `Assigned to ${d.assignee_name}.` : 'Case released to the unassigned queue.'),
    onError,
  })
  const comment = useMutation({
    mutationFn: (body: string) => api.post<CaseDetail>(`/cases/${id}/comments`, { body }),
    onSuccess: (d) => onSuccess(d, 'Comment added.'),
    onError,
  })

  if (error) return <ErrorState error={error} />
  if (!c || !meta) return <Skeleton className="h-96" />

  const closed = c.status === 'resolved' || c.status === 'dismissed'
  const isReviewer = user?.role === 'approver' || user?.role === 'admin'
  const slaMet = !!c.resolved_at && new Date(c.resolved_at) <= new Date(c.due_at)

  return (
    <>
      <Link to={`/cases${state?.filters ?? ''}`} className="mb-5 inline-flex items-center gap-1 text-sm text-ink-3 hover:text-ink">
        <ArrowLeft className="size-4" aria-hidden /> Back to cases
      </Link>
      <PageHeader
        title={c.title}
        meta={<span className="tabular">{c.case_number} · {c.category}</span>}
        description={
          <span className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-0.5">
            <SeverityBadge severity={c.severity} />
            <StatusBadge status={c.status} />
            <SourceBadge source={c.source} />
            {c.overdue && (
              <span className="inline-flex items-center gap-1.5 text-[0.8125rem] font-medium text-critical-ink">
                <AlarmClock className="size-3.5" aria-hidden /> Overdue
              </span>
            )}
          </span>
        }
      />

      {banner && banner.userId === user?.id && (
        <div
          role="status"
          className={cn(
            'mb-5 flex items-center justify-between gap-4 rounded-lg border px-4 py-2.5 text-sm',
            banner.tone === 'ok' ? 'border-good/30 bg-good-soft text-good-ink' : 'border-critical/30 bg-critical-soft text-critical-ink',
          )}
        >
          {banner.text}
          <button onClick={() => setBanner(null)} className="shrink-0 text-xs font-medium underline underline-offset-2">Dismiss</button>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_340px]">
        <div className="min-w-0 space-y-6">
          <Card title="Finding">
            <p className="max-w-3xl text-[0.9375rem] leading-relaxed text-ink">{c.description}</p>
            <div className="mt-5 grid grid-cols-1 gap-x-10 gap-y-3 border-t border-line pt-4 sm:grid-cols-[auto_minmax(0,1fr)_auto]">
              <Mini label="Amount at stake" value={money(c.amount, c.currency ?? 'USD')} />
              <Mini label="Counterparty" value={c.entity_name ?? '-'} />
              <Mini label="Source reference" value={<span className="tabular break-all">{c.source_ref}</span>} />
            </div>
          </Card>
          <Evidence c={c} />
          <Card title="Activity" subtitle="Audit trail of every action on this case. Entries cannot be edited.">
            <Timeline events={c.events} users={users} meta={meta} />
            <CommentBox onSubmit={(b) => comment.mutate(b)} loading={comment.isPending} />
          </Card>
        </div>

        <aside className="space-y-6">
          <Card title="Actions">
            {c.allowed_actions.length === 0 ? (
              <p className="text-sm text-ink-3">
                {closed
                  ? isReviewer ? 'No actions available.' : 'This case is closed. An approver can reopen it.'
                  : c.status === 'pending_approval'
                    ? c.proposed_by === user?.id && isReviewer
                      ? 'Another approver must sign off: you proposed this resolution.'
                      : 'Waiting for an approver to sign off.'
                    : c.assignee_id && c.assignee_id !== user?.id
                      ? `Assigned to ${c.assignee_name}. Only they or an approver can work this case.`
                      : 'No actions available to you on this case.'}
              </p>
            ) : (
              <div className="flex flex-col gap-2">
                {c.allowed_actions.map((a) => (
                  <Button
                    key={a}
                    variant={PRIMARY.includes(a) ? 'primary' : a === 'dismiss' ? 'danger' : 'secondary'}
                    className="justify-start"
                    onClick={() => {
                      transition.reset()
                      if (meta.actions[a].needs_note) setPending(a)
                      else transition.mutate({ action: a })
                    }}
                    loading={transition.isPending && transition.variables?.action === a}
                  >
                    {ACTION_ICON[a]} {meta.actions[a].label}
                  </Button>
                ))}
              </div>
            )}
            {c.status === 'pending_approval' && c.resolution_code && (
              <div className="mt-4 border-l-2 border-warning-ink/60 pl-3 text-sm">
                <div className="text-xs font-medium text-ink-3">Proposed by {c.proposed_by_name}</div>
                <div className="mt-1 font-medium text-ink">{meta.resolution_codes[c.resolution_code]}</div>
                <div className="mt-1 text-ink-2">{c.resolution_note}</div>
              </div>
            )}
          </Card>

          <Card title="Assignment">
            <div className="flex items-center gap-2 text-sm">
              <UserRound className="size-4 text-ink-3" aria-hidden />
              <span className={c.assignee_name ? 'text-ink' : 'text-ink-3'}>{c.assignee_name ?? 'Unassigned'}</span>
            </div>
            {!closed && (
              <div className="mt-3">
                {isReviewer ? (
                  <Select
                    label="Assign to"
                    value={String(c.assignee_id ?? '')}
                    onChange={(v) => assign.mutate(v ? Number(v) : null)}
                    options={[{ value: '', label: 'Unassigned' }, ...users.map((u) => ({ value: String(u.id), label: `${u.full_name} (${u.role})` }))]}
                    className="w-full"
                  />
                ) : c.can_assign ? (
                  <Button size="sm" onClick={() => assign.mutate(c.assignee_id ? null : user!.id)} loading={assign.isPending}>
                    {c.assignee_id ? 'Release case' : 'Assign to me'}
                  </Button>
                ) : null}
              </div>
            )}
          </Card>

          <Card title="Details">
            <KeyValue
              items={[
                ['Opened', dateTime(c.created_at)],
                [
                  'Due',
                  closed ? (
                    <span key="due">
                      {dateTime(c.due_at)}{' '}
                      <span className={slaMet ? 'text-good-ink' : 'text-critical-ink'}>
                        ({slaMet ? 'SLA met' : 'SLA missed'})
                      </span>
                    </span>
                  ) : (
                    <span key="due" className={c.overdue ? 'font-medium text-critical-ink' : ''}>
                      {dateTime(c.due_at)} ({relative(c.due_at)})
                    </span>
                  ),
                ],
                ['Last update', relative(c.updated_at)],
                ...(c.resolved_at ? ([['Closed', dateTime(c.resolved_at)]] as [string, ReactNode][]) : []),
                ...(closed && c.resolution_code ? ([['Resolution', meta.resolution_codes[c.resolution_code]]] as [string, ReactNode][]) : []),
              ]}
            />
          </Card>
        </aside>
      </div>

      {pending && (
        <ActionDialog
          action={pending}
          meta={meta}
          loading={transition.isPending}
          error={transition.error?.message}
          onClose={() => setPending(null)}
          onSubmit={(note, code) => transition.mutate({ action: pending, note, resolution_code: code })}
        />
      )}
    </>
  )
}

function Mini({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-[0.8125rem] text-ink-3">{label}</div>
      <div className="tabular mt-0.5 break-words text-[0.9375rem] font-medium text-ink">{value}</div>
    </div>
  )
}

function CommentBox({ onSubmit, loading }: { onSubmit: (body: string) => void; loading: boolean }) {
  const [body, setBody] = useState('')
  return (
    <form
      className="mt-4 border-t border-line pt-4"
      onSubmit={(e) => {
        e.preventDefault()
        if (body.trim()) {
          onSubmit(body)
          setBody('')
        }
      }}
    >
      <Textarea rows={2} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Add a comment for the team..." aria-label="Comment" />
      <div className="mt-2 flex justify-end">
        <Button size="sm" type="submit" disabled={!body.trim()} loading={loading}>
          <MessageSquare className="size-3.5" /> Comment
        </Button>
      </div>
    </form>
  )
}

function Timeline({ events, users, meta }: { events: CaseEvent[]; users: User[]; meta: WorkflowMeta }) {
  const name = (id: unknown) => users.find((u) => u.id === id)?.full_name ?? 'nobody'
  return (
    <ol className="relative space-y-4 before:absolute before:top-2 before:bottom-2 before:left-[11px] before:w-px before:bg-line">
      {events.map((e) => {
        let icon: ReactNode = <CircleDot className="size-3.5" />
        let text: ReactNode
        if (e.event_type === 'created') {
          icon = <Zap className="size-3.5" />
          text = <>Case opened by <b className="font-medium">FinFlow</b></>
        } else if (e.event_type === 'assigned') {
          icon = <UserRound className="size-3.5" />
          const to = e.payload?.assignee_id
          text = <><b className="font-medium">{e.actor_name}</b> {to ? <>assigned the case to <b className="font-medium">{name(to)}</b></> : 'released the case'}</>
        } else if (e.event_type === 'comment') {
          icon = <MessageSquare className="size-3.5" />
          text = <><b className="font-medium">{e.actor_name}</b> commented</>
        } else if (e.actor_id === null) {
          icon = <Zap className="size-3.5" />
          text = <>Closed automatically by <b className="font-medium">FinFlow</b></>
        } else {
          icon = e.to_status === 'resolved' ? <CheckCircle2 className="size-3.5" /> : e.to_status === 'dismissed' ? <XCircle className="size-3.5" /> : <CircleDot className="size-3.5" />
          const code = e.payload?.resolution_code as string | undefined
          text = (
            <>
              <b className="font-medium">{e.actor_name}</b> {PAST[e.action as ActionName] ?? e.action}
              {' '}<span className="text-ink-3">({STATUS_LABEL[e.from_status!]} → {STATUS_LABEL[e.to_status!]})</span>
              {code && <> as <i>{meta.resolution_codes[code]}</i></>}
            </>
          )
        }
        return (
          <li key={e.id} className="relative flex gap-3 pl-0">
            <span className={cn('z-10 grid size-6 shrink-0 place-items-center rounded-full border border-line bg-surface text-ink-3', e.to_status === 'resolved' && 'text-good-ink')}>{icon}</span>
            <div className="min-w-0 flex-1 pt-0.5">
              <div className="text-sm text-ink-2">
                {text}
                <span className="ml-2 text-xs text-ink-3" title={dateTime(e.created_at)}>{relative(e.created_at)}</span>
                {e.actor_role && <span className="ml-1.5 text-xs text-ink-3">· {titleCase(e.actor_role)}</span>}
              </div>
              {e.comment && e.event_type !== 'created' && <div className="mt-1.5 whitespace-pre-wrap rounded-md bg-surface-2 px-3 py-2 text-sm text-ink">{e.comment}</div>}
            </div>
          </li>
        )
      })}
    </ol>
  )
}

/* ---------------------------------------------------------------- evidence */

function Evidence({ c }: { c: CaseDetail }) {
  const ctx = c.context
  if (c.source === 'spend_audit' && ctx.finding) {
    const f = ctx.finding
    return (
      <Card
        title="Evidence: payments in this finding"
        actions={<Link to={`/spend/vendors/${encodeURIComponent(f.vendor_key)}`} className="shrink-0 text-[0.8125rem] font-medium text-accent-ink hover:underline">Vendor profile</Link>}
        bodyClassName="p-0"
      >
        <DataTable<PublicPayment>
          rowKey={(p) => p.payment_id}
          rows={f.payments}
          columns={[
            { key: 'voucher', header: 'Voucher', cell: (p) => <span className="tabular">{p.voucher_number ?? '-'}</span> },
            { key: 'date', header: 'Check date', cell: (p) => date(p.check_date) },
            { key: 'contract', header: 'Contract', cell: (p) => (p.is_direct_voucher ? <Badge>Direct voucher</Badge> : <span className="tabular">{p.contract_number ?? '-'}</span>) },
            { key: 'dept', header: 'Department', wrap: true, cell: (p) => <span className="text-ink-2">{p.department_name ?? '-'}</span> },
            { key: 'amount', header: 'Amount', align: 'right', cell: (p) => money(p.amount, 'USD') },
          ]}
        />
      </Card>
    )
  }
  if (c.source === 'reconciliation' && ctx.invoice) {
    const inv: ReconciledInvoice = ctx.invoice
    return (
      <Card
        title={`Evidence: invoice ${inv.invoice_id}`}
        actions={<Link to={`/reconciliation?vendor=${encodeURIComponent(inv.vendor_key)}`} className="shrink-0 text-[0.8125rem] font-medium text-accent-ink hover:underline">Invoices of this vendor</Link>}
        bodyClassName="p-0"
      >
        <div className="px-5 pb-5">
          <KeyValue
            items={[
              ['Vendor', inv.vendor_name],
              ['Invoice date', date(inv.invoice_date)],
              ['Due date', inv.due_date ? date(inv.due_date) : '-'],
              ['Total', money(inv.total_amount, inv.currency)],
            ]}
          />
        </div>
        {inv.payments.length ? (
          <DataTable
            // By position: a payment that is listed twice has the same id twice.
            rowKey={(p) => p.position}
            rows={inv.payments.map((p, position) => ({ ...p, position }))}
            columns={[
              { key: 'id', header: 'Payment', wrap: false, cell: (p) => <span className="tabular">{p.payment_id}</span> },
              { key: 'date', header: 'Paid on', cell: (p) => (p.payment_date ? date(p.payment_date) : '-') },
              { key: 'ref', header: 'Bank reference', cell: (p) => <span className="tabular">{p.bank_reference ?? '-'}</span> },
              { key: 'payee', header: 'Paid to', wrap: true, cell: (p) => p.bank_counterparty ?? '-' },
              { key: 'amount', header: 'Recorded', align: 'right', cell: (p) => money(p.amount, p.currency) },
              { key: 'bank', header: 'Left the bank', align: 'right', cell: (p) => (p.bank_amount === null ? 'Not found' : money(p.bank_amount, p.bank_currency!)) },
            ]}
          />
        ) : (
          <p className="border-t border-line px-5 py-4 text-sm text-ink-3">No payment names this invoice.</p>
        )}
      </Card>
    )
  }
  if (ctx.invoice) {
    const inv = ctx.invoice
    return (
      <Card
        title={`Evidence: invoice ${inv.invoice_id}`}
        actions={inv.vendor_id && <Link to={`/vendors/${inv.vendor_id}`} className="shrink-0 text-[0.8125rem] font-medium text-accent-ink hover:underline">Vendor profile</Link>}
      >
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          <KeyValue
            items={[
              ['Vendor', inv.vendor_name],
              ['Invoice date', date(inv.invoice_date)],
              ['Due date', date(inv.due_date)],
              ['Total', money(inv.total_amount, inv.currency)],
              ['Total (INR)', money(inv.total_inr, 'INR')],
              ['PO', inv.po_id ?? '-'],
            ]}
          />
          {ctx.reconciliation && (
            <KeyValue
              items={[
                ['Match status', <Badge key="status">{reconLabel(ctx.reconciliation.status)}</Badge>],
                ['Amount diff', money(ctx.reconciliation.amount_diff, inv.currency)],
                ['Currency match', ctx.reconciliation.currency_match ? 'Yes' : 'No'],
                ['Bank reference', ctx.reconciliation.bank_reference ?? '-'],
                ['Notes', ctx.reconciliation.notes],
              ]}
            />
          )}
        </div>
        <h3 className="mt-6 text-[0.8125rem] font-medium text-ink-2">Payments against this invoice</h3>
        {ctx.payments?.length ? (
          <table className="mt-2 w-full text-sm">
            <tbody>
              {ctx.payments.map((p: any) => (
                <tr key={p.payment_id} className="border-b border-line last:border-0">
                  <td className="tabular py-2">{p.payment_id}</td>
                  <td className="py-2 text-ink-2">{date(p.payment_date)}</td>
                  <td className="py-2 text-ink-2">{p.payment_method}</td>
                  <td className="py-2 text-ink-2">{p.approval_status}</td>
                  <td className="tabular py-2 text-right">{money(p.amount, p.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="mt-2 text-sm text-ink-3">No payment recorded.</p>
        )}
      </Card>
    )
  }
  if (ctx.bank_transaction) {
    const b = ctx.bank_transaction
    return (
      <Card title={`Evidence: bank transaction ${b.transaction_id}`}>
        <KeyValue
          items={[
            ['Date', date(b.transaction_date)],
            ['Type', b.transaction_type],
            ['Amount', money(b.amount, b.currency)],
            ['Counterparty', b.counterparty],
            ['Reference', b.reference],
            ['Description', b.description],
            ['Control', ctx.violation?.description],
          ]}
        />
      </Card>
    )
  }
  if (ctx.anomaly) {
    const a = ctx.anomaly
    return (
      <Card title="Evidence: anomaly detail">
        <KeyValue
          items={[
            ['Transaction', a.transaction_id],
            ['Table', a.source_table],
            ['Method', titleCase(a.anomaly_type)],
            ['Score', a.score?.toFixed(2)],
            ['Expected', money(a.expected_value, 'INR')],
            ['Observed', money(a.observed_value, 'INR')],
            ['Reason', a.reason],
            ['Recommended', a.recommended_action],
          ]}
        />
      </Card>
    )
  }
  if (ctx.violation) {
    return (
      <Card title={`Evidence: control ${ctx.violation.rule_id}`}>
        <KeyValue items={[['Entity', `${ctx.violation.entity_type} ${ctx.violation.entity_id}`], ['Description', ctx.violation.description]]} />
      </Card>
    )
  }
  return null
}
