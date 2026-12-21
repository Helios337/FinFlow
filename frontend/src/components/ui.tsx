import {
  AlertOctagon,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  CircleDot,
  Inbox,
  Info,
  Loader2,
  X,
} from 'lucide-react'
import { useEffect, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react'
import type { CaseSource, CaseStatus, Severity } from '../lib/types'
import { cn } from '../lib/cn'
import { SOURCE_LABEL, STATUS_LABEL } from '../lib/format'

/* ------------------------------------------------------------------ layout */

export function PageHeader({
  title,
  description,
  actions,
  eyebrow,
}: {
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
  eyebrow?: ReactNode
}) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {eyebrow && <div className="mb-1 text-xs font-medium text-ink-3">{eyebrow}</div>}
        <h1 className="text-xl font-semibold tracking-tight text-ink">{title}</h1>
        {description && <p className="mt-1 max-w-3xl text-sm text-ink-2">{description}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  )
}

export function Card({
  children,
  className,
  title,
  subtitle,
  actions,
  bodyClassName,
}: {
  children: ReactNode
  className?: string
  title?: ReactNode
  subtitle?: ReactNode
  actions?: ReactNode
  bodyClassName?: string
}) {
  return (
    <section className={cn('rounded-xl border border-line bg-surface shadow-xs', className)}>
      {(title || actions) && (
        <header className="flex items-start justify-between gap-3 border-b border-line px-5 py-3.5">
          <div className="min-w-0">
            {title && <h2 className="text-sm font-semibold text-ink">{title}</h2>}
            {subtitle && <p className="mt-0.5 text-xs text-ink-3">{subtitle}</p>}
          </div>
          {actions}
        </header>
      )}
      <div className={bodyClassName ?? 'p-5'}>{children}</div>
    </section>
  )
}

export function StatTile({
  label,
  value,
  hint,
  tone = 'default',
  icon,
}: {
  label: string
  value: ReactNode
  hint?: ReactNode
  tone?: 'default' | 'critical' | 'good' | 'warning'
  icon?: ReactNode
}) {
  return (
    <div className="rounded-xl border border-line bg-surface p-4 shadow-xs">
      <div className="flex items-center justify-between gap-2 text-xs font-medium text-ink-3">
        <span className="truncate" title={label}>{label}</span>
        {icon && <span className="shrink-0 text-ink-3">{icon}</span>}
      </div>
      <div
        className={cn(
          'tabular mt-2 text-2xl font-semibold tracking-tight',
          tone === 'critical' && 'text-critical-ink',
          tone === 'good' && 'text-good-ink',
          tone === 'warning' && 'text-warning-ink',
          tone === 'default' && 'text-ink',
        )}
      >
        {value}
      </div>
      {hint && <div className="mt-1 truncate text-xs text-ink-3">{hint}</div>}
    </div>
  )
}

/* ------------------------------------------------------------------ badges */

export function Badge({
  children,
  className,
  tone = 'neutral',
}: {
  children: ReactNode
  className?: string
  tone?: 'neutral' | 'accent' | 'critical' | 'serious' | 'good' | 'warning'
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-xs font-medium ring-1 ring-inset',
        tone === 'neutral' && 'bg-surface-2 text-ink-2 ring-line',
        tone === 'accent' && 'bg-accent-soft text-accent-ink ring-accent/20',
        tone === 'critical' && 'bg-critical-soft text-critical-ink ring-critical/20',
        tone === 'serious' && 'bg-serious-soft text-serious-ink ring-serious/25',
        tone === 'good' && 'bg-good-soft text-good-ink ring-good/20',
        tone === 'warning' && 'bg-warning-soft text-warning-ink ring-warning-ink/20',
        className,
      )}
    >
      {children}
    </span>
  )
}

const SEVERITY: Record<Severity, { tone: 'critical' | 'serious' | 'neutral'; icon: ReactNode; label: string }> = {
  HIGH: { tone: 'critical', icon: <AlertOctagon className="size-3" aria-hidden />, label: 'High' },
  MEDIUM: { tone: 'serious', icon: <AlertTriangle className="size-3" aria-hidden />, label: 'Medium' },
  LOW: { tone: 'neutral', icon: <Info className="size-3" aria-hidden />, label: 'Low' },
}

export function SeverityBadge({ severity }: { severity: Severity }) {
  const s = SEVERITY[severity]
  return (
    <Badge tone={s.tone}>
      {s.icon}
      {s.label}
    </Badge>
  )
}

const STATUS_TONE: Record<CaseStatus, 'neutral' | 'accent' | 'warning' | 'good'> = {
  open: 'neutral',
  in_review: 'accent',
  pending_approval: 'warning',
  resolved: 'good',
  dismissed: 'neutral',
}

export function StatusBadge({ status }: { status: CaseStatus }) {
  return (
    <Badge tone={STATUS_TONE[status]} className={status === 'dismissed' ? 'line-through decoration-ink-3/60' : ''}>
      <CircleDot className="size-3" aria-hidden />
      {STATUS_LABEL[status]}
    </Badge>
  )
}

export function SourceBadge({ source }: { source: CaseSource }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-xs text-ink-2">
      <span
        aria-hidden
        className={cn('size-1.5 rounded-full', source === 'spend_audit' ? 'bg-series-1' : 'bg-ink-3')}
      />
      {SOURCE_LABEL[source]}
    </span>
  )
}

/* ------------------------------------------------------------------ controls */

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger'
  size?: 'sm' | 'md'
  loading?: boolean
}

export function Button({ variant = 'secondary', size = 'md', loading, className, children, disabled, ...rest }: ButtonProps) {
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      className={cn(
        'inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50',
        size === 'sm' ? 'h-8 px-2.5 text-xs' : 'h-9 px-3.5 text-sm',
        variant === 'primary' && 'bg-accent text-white shadow-xs hover:bg-accent-ink dark:text-canvas dark:hover:bg-accent-ink',
        variant === 'secondary' && 'border border-line-strong bg-surface text-ink shadow-xs hover:bg-surface-2',
        variant === 'ghost' && 'text-ink-2 hover:bg-surface-2 hover:text-ink',
        variant === 'danger' && 'border border-critical/30 bg-surface text-critical-ink hover:bg-critical-soft',
        className,
      )}
    >
      {loading && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
      {children}
    </button>
  )
}

const fieldClass =
  'h-9 rounded-lg border border-line-strong bg-surface px-3 text-sm text-ink shadow-xs placeholder:text-ink-3 focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20'

export function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cn(fieldClass, props.className)} />
}

export function Select({
  value,
  onChange,
  options,
  label,
  className,
}: {
  value: string
  onChange: (v: string) => void
  options: { value: string; label: string }[]
  label: string
  className?: string
}) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={cn(fieldClass, 'pr-8', className)}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  )
}

export function Textarea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      {...props}
      className={cn(
        'w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm text-ink shadow-xs placeholder:text-ink-3 focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20',
        props.className,
      )}
    />
  )
}

export function Tabs<T extends string>({
  value,
  onChange,
  tabs,
}: {
  value: T
  onChange: (v: T) => void
  tabs: { value: T; label: string; count?: number }[]
}) {
  return (
    // Scrolls sideways on narrow screens instead of wrapping labels or widening the page.
    <div role="tablist" className="no-scrollbar flex gap-1 overflow-x-auto border-b border-line">
      {tabs.map((t) => (
        <button
          key={t.value}
          role="tab"
          aria-selected={value === t.value}
          onClick={() => onChange(t.value)}
          className={cn(
            'flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium transition-colors',
            value === t.value ? 'border-accent text-ink' : 'border-transparent text-ink-3 hover:text-ink',
          )}
        >
          {t.label}
          {t.count !== undefined && (
            <span className="tabular rounded-full bg-surface-2 px-1.5 text-xs text-ink-2">{t.count.toLocaleString('en-US')}</span>
          )}
        </button>
      ))}
    </div>
  )
}

/* ------------------------------------------------------------------ table */

export interface Column<T> {
  key: string
  header: ReactNode
  cell: (row: T) => ReactNode
  align?: 'left' | 'right'
  sortKey?: string
  className?: string
  /** Allow wrapping. Defaults to true for the first column only. */
  wrap?: boolean
}

export function DataTable<T>({
  columns,
  rows,
  rowKey,
  onRowClick,
  loading,
  sort,
  onSort,
  empty,
}: {
  columns: Column<T>[]
  rows: T[] | undefined
  rowKey: (row: T) => string | number
  onRowClick?: (row: T) => void
  loading?: boolean
  sort?: string
  onSort?: (sort: string) => void
  empty?: ReactNode
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-line bg-surface-2/60">
            {columns.map((c) => {
              const active = sort?.replace('-', '') === c.sortKey
              const desc = sort?.startsWith('-')
              return (
                <th
                  key={c.key}
                  scope="col"
                  aria-sort={active ? (desc ? 'descending' : 'ascending') : undefined}
                  className={cn(
                    'whitespace-nowrap px-4 py-2.5 text-xs font-medium text-ink-3',
                    c.align === 'right' ? 'text-right' : 'text-left',
                  )}
                >
                  {c.sortKey && onSort ? (
                    <button
                      className={cn('inline-flex items-center gap-1 hover:text-ink', active && 'text-ink')}
                      onClick={() => onSort(active && desc ? c.sortKey! : `-${c.sortKey}`)}
                    >
                      {c.header}
                      <span aria-hidden className="text-[10px]">{active ? (desc ? '▼' : '▲') : '↕'}</span>
                    </button>
                  ) : (
                    c.header
                  )}
                </th>
              )
            })}
          </tr>
        </thead>
        <tbody>
          {loading && !rows
            ? Array.from({ length: 8 }).map((_, i) => (
                <tr key={i} className="border-b border-line last:border-0">
                  {columns.map((c) => (
                    <td key={c.key} className="px-4 py-3">
                      <Skeleton className="h-4 w-full max-w-40" />
                    </td>
                  ))}
                </tr>
              ))
            : rows?.map((row) => (
                <tr
                  key={rowKey(row)}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                  className={cn(
                    'border-b border-line last:border-0',
                    onRowClick && 'cursor-pointer hover:bg-surface-2/70',
                  )}
                >
                  {columns.map((c, i) => (
                    <td
                      key={c.key}
                      className={cn(
                        'px-4 py-2.5 align-middle',
                        !(c.wrap ?? i === 0) && 'whitespace-nowrap',
                        c.align === 'right' && 'tabular text-right',
                        c.className,
                      )}
                    >
                      {c.cell(row)}
                    </td>
                  ))}
                </tr>
              ))}
        </tbody>
      </table>
      {rows && rows.length === 0 && (empty ?? <EmptyState title="No results" description="Try adjusting the filters." />)}
    </div>
  )
}

export function Pagination({
  page,
  pageSize,
  total,
  onPage,
}: {
  page: number
  pageSize: number
  total: number
  onPage: (p: number) => void
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize))
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1
  const to = Math.min(total, page * pageSize)
  return (
    <div className="flex items-center justify-between border-t border-line px-4 py-2.5 text-xs text-ink-3">
      <span className="tabular">
        {from.toLocaleString()}-{to.toLocaleString()} of {total.toLocaleString()}
      </span>
      <div className="flex items-center gap-1">
        <Button size="sm" variant="ghost" onClick={() => onPage(page - 1)} disabled={page <= 1} aria-label="Previous page">
          <ChevronLeft className="size-4" />
        </Button>
        <span className="tabular px-1">
          Page {page} of {pages.toLocaleString()}
        </span>
        <Button size="sm" variant="ghost" onClick={() => onPage(page + 1)} disabled={page >= pages} aria-label="Next page">
          <ChevronRight className="size-4" />
        </Button>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ states */

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('animate-pulse rounded bg-surface-2', className)} />
}

export function EmptyState({ title, description, icon }: { title: string; description?: string; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
      <div className="mb-3 rounded-full bg-surface-2 p-3 text-ink-3">{icon ?? <Inbox className="size-5" />}</div>
      <div className="text-sm font-medium text-ink">{title}</div>
      {description && <div className="mt-1 max-w-sm text-sm text-ink-3">{description}</div>}
    </div>
  )
}

export function ErrorState({ error }: { error: unknown }) {
  const message = error instanceof Error ? error.message : 'Something went wrong.'
  return (
    <div role="alert" className="rounded-xl border border-critical/30 bg-critical-soft p-4 text-sm text-critical-ink">
      <div className="flex items-center gap-2 font-medium">
        <AlertOctagon className="size-4" /> Could not load data
      </div>
      <div className="mt-1">{message}</div>
    </div>
  )
}

/* ------------------------------------------------------------------ dialog */

export function Dialog({
  open,
  onClose,
  title,
  children,
  footer,
}: {
  open: boolean
  onClose: () => void
  title: string
  children: ReactNode
  footer?: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (open && !el.open) {
      el.showModal()
      // showModal() moves focus to the first control; honor an explicit target.
      el.querySelector<HTMLElement>('[data-autofocus]')?.focus()
    }
    if (!open && el.open) el.close()
  }, [open])
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      className="m-auto w-full max-w-lg rounded-xl border border-line bg-surface p-0 text-ink shadow-xl backdrop:bg-black/40"
    >
      <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
        <h2 className="text-sm font-semibold">{title}</h2>
        <button onClick={onClose} aria-label="Close" className="rounded p-1 text-ink-3 hover:bg-surface-2 hover:text-ink">
          <X className="size-4" />
        </button>
      </div>
      <div className="space-y-4 px-5 py-4">{children}</div>
      {footer && <div className="flex justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>}
    </dialog>
  )
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-xs font-medium text-ink-2">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-ink-3">{hint}</span>}
    </label>
  )
}

export function KeyValue({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[minmax(110px,auto)_1fr] gap-x-4 gap-y-2 text-sm">
      {items.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-ink-3">{k}</dt>
          <dd className="min-w-0 break-words text-ink">{v}</dd>
        </div>
      ))}
    </dl>
  )
}
