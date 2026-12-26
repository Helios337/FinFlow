import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Circle,
  CircleCheck,
  CircleDot,
  CircleEllipsis,
  CircleSlash,
  Inbox,
  Loader2,
  Minus,
  OctagonAlert,
  TriangleAlert,
  X,
} from 'lucide-react'
import { useEffect, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { Link, useNavigate, type LinkProps } from 'react-router'
import type { CaseSource, CaseStatus, Page, Severity } from '../lib/types'
import { cn } from '../lib/cn'
import { SOURCE_LABEL, STATUS_LABEL } from '../lib/format'

/* ------------------------------------------------------------------ layout */

export function PageHeader({
  title,
  description,
  actions,
  meta,
}: {
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
  /** Scope line under the title: identifiers, data source, period. */
  meta?: ReactNode
}) {
  return (
    <div className="mb-7 flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
      <div className="min-w-0 max-w-3xl">
        <h1 className="title text-[1.625rem] leading-tight text-ink">{title}</h1>
        {meta && <div className="mt-1.5 text-sm text-ink-3">{meta}</div>}
        {description && <div className="mt-2 text-[0.9375rem] leading-relaxed text-ink-2">{description}</div>}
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
  const header = title || actions
  return (
    <section className={cn('min-w-0 rounded-lg border border-line bg-surface', className)}>
      {header && (
        <header className="flex items-start justify-between gap-3 px-5 pt-4 pb-3">
          <div className="min-w-0">
            {title && <h2 className="text-[0.9375rem] font-semibold text-ink">{title}</h2>}
            {subtitle && <p className="mt-0.5 text-[0.8125rem] text-ink-3">{subtitle}</p>}
          </div>
          {actions}
        </header>
      )}
      <div className={bodyClassName ?? (header ? 'px-5 pb-5' : 'p-5')}>{children}</div>
    </section>
  )
}

/**
 * A ruled strip of related figures: one panel, hairlines between cells.
 * Cells wrap freely; the negative margin hides the outer rules of the last
 * row and column so an incomplete row never shows a stray line.
 */
export function Tiles({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className="overflow-hidden rounded-lg border border-line bg-surface">
      <div className={cn('-mr-px -mb-px grid', className)}>{children}</div>
    </div>
  )
}

const TONE_TEXT = {
  default: 'text-ink',
  critical: 'text-critical-ink',
  good: 'text-good-ink',
  warning: 'text-warning-ink',
}

/** One figure in a <Tiles> strip. Pass `to` to make the whole cell a link. */
export function StatTile({
  label,
  value,
  hint,
  tone = 'default',
  to,
}: {
  label: string
  value: ReactNode
  hint?: ReactNode
  tone?: keyof typeof TONE_TEXT
  to?: string
}) {
  const body = (
    <>
      <div className="flex items-center justify-between gap-2 text-[0.8125rem] text-ink-2">
        <span className="truncate" title={label}>{label}</span>
        {to && <ChevronRight className="size-3.5 shrink-0 text-ink-3 opacity-0 transition-opacity group-hover:opacity-100" aria-hidden />}
      </div>
      <div className={cn('mt-1.5 text-[1.625rem] font-semibold leading-none', TONE_TEXT[tone])}>{value}</div>
      {hint && <div className="mt-2 truncate text-xs text-ink-3">{hint}</div>}
    </>
  )
  const cell = 'block min-w-0 border-r border-b border-line px-4 py-3.5'
  return to ? (
    <Link to={to} className={cn(cell, 'group transition-colors hover:bg-surface-2')}>
      {body}
    </Link>
  ) : (
    <div className={cell}>{body}</div>
  )
}

/* ------------------------------------------------------------------ labels */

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
        'inline-flex items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 text-xs font-medium',
        tone === 'neutral' && 'bg-surface-2 text-ink-2',
        tone === 'accent' && 'bg-accent-soft text-accent-ink',
        tone === 'critical' && 'bg-critical-soft text-critical-ink',
        tone === 'serious' && 'bg-serious-soft text-serious-ink',
        tone === 'good' && 'bg-good-soft text-good-ink',
        tone === 'warning' && 'bg-warning-soft text-warning-ink',
        className,
      )}
    >
      {children}
    </span>
  )
}

/** A short identifier such as a rule or control id, set as plain figures. */
export function RefText({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn('tabular whitespace-nowrap font-medium text-ink-2', className)}>{children}</span>
}

/* Severity reads by shape first (octagon, triangle, dash), color second. */
const SEVERITY: Record<Severity, { className: string; icon: ReactNode; label: string }> = {
  HIGH: { className: 'text-critical-ink', icon: <OctagonAlert className="size-3.5" aria-hidden />, label: 'High' },
  MEDIUM: { className: 'text-serious-ink', icon: <TriangleAlert className="size-3.5" aria-hidden />, label: 'Medium' },
  LOW: { className: 'text-ink-3', icon: <Minus className="size-3.5" aria-hidden />, label: 'Low' },
}

export function SeverityBadge({ severity }: { severity: Severity }) {
  const s = SEVERITY[severity]
  return (
    <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap text-[0.8125rem] font-medium', s.className)}>
      {s.icon}
      {s.label}
    </span>
  )
}

const STATUS: Record<CaseStatus, { icon: ReactNode; className: string }> = {
  open: { icon: <Circle className="size-3.5" aria-hidden />, className: 'text-ink-2' },
  in_review: { icon: <CircleDot className="size-3.5" aria-hidden />, className: 'text-accent-ink' },
  pending_approval: { icon: <CircleEllipsis className="size-3.5" aria-hidden />, className: 'text-warning-ink' },
  resolved: { icon: <CircleCheck className="size-3.5" aria-hidden />, className: 'text-good-ink' },
  dismissed: { icon: <CircleSlash className="size-3.5" aria-hidden />, className: 'text-ink-3' },
}

export function StatusBadge({ status }: { status: CaseStatus }) {
  const s = STATUS[status]
  return (
    <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap text-[0.8125rem]', s.className)}>
      {s.icon}
      {STATUS_LABEL[status]}
    </span>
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
        'inline-flex items-center justify-center gap-1.5 rounded-md font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45',
        size === 'sm' ? 'h-8 px-2.5 text-[0.8125rem]' : 'h-9 px-3.5 text-sm',
        variant === 'primary' && 'bg-ink text-canvas hover:bg-ink/85',
        variant === 'secondary' && 'border border-line-strong bg-surface text-ink hover:bg-surface-2',
        variant === 'ghost' && 'text-ink-2 hover:bg-surface-2 hover:text-ink',
        variant === 'danger' && 'border border-critical/35 bg-surface text-critical-ink hover:bg-critical-soft',
        className,
      )}
    >
      {loading && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
      {children}
    </button>
  )
}

const fieldClass =
  'h-9 rounded-md border border-line-strong bg-surface px-3 text-sm text-ink placeholder:text-ink-3 focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20'

export function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cn(fieldClass, props.className)} />
}

export function Select({
  value,
  onChange,
  options,
  label,
  className,
  disabled,
}: {
  value: string
  onChange: (v: string) => void
  options: { value: string; label: string }[]
  label: string
  className?: string
  disabled?: boolean
}) {
  return (
    <select
      aria-label={label}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      className={cn(fieldClass, 'pr-8 disabled:cursor-not-allowed disabled:opacity-50', className)}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  )
}

export function Textarea(props: React.ComponentProps<'textarea'>) {
  return (
    <textarea
      {...props}
      className={cn(
        'w-full rounded-md border border-line-strong bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-3 focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20',
        props.className,
      )}
    />
  )
}

export function Tabs<T extends string>({
  value,
  onChange,
  tabs,
  disabled,
}: {
  value: T
  onChange: (v: T) => void
  disabled?: boolean
  tabs: { value: T; label: string; count?: number }[]
}) {
  return (
    // Scrolls sideways on narrow screens instead of wrapping labels or widening the page.
    <div role="tablist" className="no-scrollbar flex gap-5 overflow-x-auto border-b border-line">
      {tabs.map((t) => (
        <button
          key={t.value}
          role="tab"
          aria-selected={value === t.value}
          disabled={disabled}
          onClick={() => onChange(t.value)}
          className={cn(
            '-mb-px flex shrink-0 items-baseline gap-1.5 whitespace-nowrap border-b-2 py-2.5 text-sm transition-colors disabled:pointer-events-none',
            value === t.value ? 'border-ink font-medium text-ink' : 'border-transparent text-ink-3 hover:text-ink',
          )}
        >
          {t.label}
          {t.count !== undefined && <span className="tabular text-xs font-normal text-ink-3">{t.count.toLocaleString('en-US')}</span>}
        </button>
      ))}
    </div>
  )
}

/** Shared controls for the list below: search, filters, live status. */
export function Toolbar({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('flex flex-wrap items-center gap-2 border-b border-line px-4 py-3', className)}>{children}</div>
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

/** Where a row leads. The row passes it to the mouse, and a RowLink in one of
 *  its cells to the keyboard, screen readers and "open in new tab". */
type RowTarget = Pick<LinkProps, 'to' | 'state'>

export function RowLink({ className, ...props }: LinkProps) {
  return <Link {...props} className={cn('hover:underline', className)} />
}

function RowCheckbox({ label, checked, partly = false, onChange }: { label: string; checked: boolean; partly?: boolean; onChange: (on: boolean) => void }) {
  return (
    // The label fills its cell, so a near miss still ticks the box.
    <label className="absolute inset-0 flex cursor-pointer items-center justify-center">
      <input
        type="checkbox"
        aria-label={label}
        checked={checked}
        ref={(el) => { if (el) el.indeterminate = partly }}
        onChange={(e) => onChange(e.target.checked)}
        className="size-4 cursor-pointer accent-accent"
      />
    </label>
  )
}

export function DataTable<T>({
  columns,
  rows,
  rowKey,
  rowTarget,
  onRowClick,
  selection,
  loading,
  sort,
  onSort,
  empty,
}: {
  columns: Column<T>[]
  rows: T[] | undefined
  rowKey: (row: T) => string | number
  /** For rows that lead to another page. Rows without a target are not clickable. */
  rowTarget?: (row: T) => RowTarget | undefined
  /** For rows that open something in place, such as a dialog. */
  onRowClick?: (row: T) => void
  /** Adds a checkbox to every row. Keys are the ones `rowKey` returns. */
  selection?: { keys: ReadonlySet<string | number>; onChange: (keys: Set<string | number>) => void; label: (row: T) => string }
  loading?: boolean
  sort?: string
  onSort?: (sort: string) => void
  empty?: ReactNode
}) {
  const navigate = useNavigate()
  const opener = (row: T) => {
    const target = rowTarget?.(row)
    if (target) return () => navigate(target.to, { state: target.state })
    return onRowClick && (() => onRowClick(row))
  }
  const selectedRows = selection ? (rows?.filter((r) => selection.keys.has(rowKey(r))).length ?? 0) : 0
  const allSelected = !!rows?.length && selectedRows === rows.length
  const select = (list: T[], on: boolean) => {
    const keys = new Set(selection!.keys)
    list.map(rowKey).forEach((k) => (on ? keys.add(k) : keys.delete(k)))
    selection!.onChange(keys)
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-line">
            {selection && (
              <th scope="col" className="relative w-11 min-w-11">
                <RowCheckbox label="Select all on this page" checked={allSelected} partly={selectedRows > 0 && !allSelected} onChange={(on) => select(rows ?? [], on)} />
              </th>
            )}
            {columns.map((c) => {
              const active = sort?.replace('-', '') === c.sortKey
              const desc = sort?.startsWith('-')
              const SortIcon = active ? (desc ? ArrowDown : ArrowUp) : ArrowUpDown
              return (
                <th
                  key={c.key}
                  scope="col"
                  aria-sort={active ? (desc ? 'descending' : 'ascending') : undefined}
                  className={cn(
                    'whitespace-nowrap px-4 py-2.5 text-[0.8125rem] font-medium text-ink-3',
                    c.align === 'right' ? 'text-right' : 'text-left',
                  )}
                >
                  {c.sortKey && onSort ? (
                    <button
                      className={cn('inline-flex items-center gap-1 hover:text-ink', active && 'text-ink')}
                      onClick={() => onSort(active && desc ? c.sortKey! : `-${c.sortKey}`)}
                    >
                      {c.header}
                      <SortIcon className={cn('size-3', !active && 'opacity-50')} aria-hidden />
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
                  {selection && <td />}
                  {columns.map((c) => (
                    <td key={c.key} className="px-4 py-3.5">
                      <Skeleton className="h-4 w-full max-w-40" />
                    </td>
                  ))}
                </tr>
              ))
            : rows?.map((row) => {
                const open = opener(row)
                const selected = selection?.keys.has(rowKey(row))
                return (
                  <tr
                    key={rowKey(row)}
                    // Links, buttons and checkboxes inside the row do their own job.
                    onClick={open && ((e) => { if (!(e.target as Element).closest('a, button, label')) open() })}
                    className={cn(
                      'border-b border-line last:border-0',
                      open && 'cursor-pointer transition-colors',
                      selected ? 'bg-accent-soft' : open && 'hover:bg-surface-2',
                    )}
                  >
                    {selection && (
                      <td className="relative">
                        <RowCheckbox label={`Select ${selection.label(row)}`} checked={!!selected} onChange={(on) => select([row], on)} />
                      </td>
                    )}
                    {columns.map((c, i) => (
                      <td
                        key={c.key}
                        className={cn(
                          'px-4 py-3 align-middle',
                          !(c.wrap ?? i === 0) && 'whitespace-nowrap',
                          c.align === 'right' && 'tabular text-right',
                          c.className,
                        )}
                      >
                        {c.cell(row)}
                      </td>
                    ))}
                  </tr>
                )
              })}
        </tbody>
      </table>
      {rows && rows.length === 0 && (empty ?? <EmptyState title="No results" description="Try adjusting the filters." />)}
    </div>
  )
}

export function Pagination({ page, data, onPage }: { page: number; data: Page<unknown>; onPage: (p: number) => void }) {
  const { total, page_size: pageSize } = data
  const pages = Math.max(1, Math.ceil(total / pageSize))
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1
  const to = Math.min(total, page * pageSize)
  // Rows can leave a list while its last page is open. `data` is still the
  // previous page while this one loads, and says nothing about it.
  const beyond = data.page === page && page > pages
  useEffect(() => {
    if (beyond) onPage(pages)
  }, [beyond, pages, onPage])
  const bar = useRef<HTMLDivElement>(null)
  const go = (p: number) => {
    onPage(p)
    // The next page starts at its first row, not at the bottom where the button is.
    bar.current?.closest('section')?.scrollIntoView({ block: 'start' })
  }
  return (
    <div ref={bar} className="flex items-center justify-between border-t border-line px-4 py-2.5 text-[0.8125rem] text-ink-3">
      <span className="tabular">
        {from.toLocaleString()}-{to.toLocaleString()} of {total.toLocaleString()}
      </span>
      <div className="flex items-center gap-1">
        <Button size="sm" variant="ghost" onClick={() => go(page - 1)} disabled={page <= 1} aria-label="Previous page">
          <ChevronLeft className="size-4" />
        </Button>
        <span className="tabular px-1">
          Page {page} of {pages.toLocaleString()}
        </span>
        <Button size="sm" variant="ghost" onClick={() => go(page + 1)} disabled={page >= pages} aria-label="Next page">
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
      <div className="mb-3 text-ink-3">{icon ?? <Inbox className="size-5" aria-hidden />}</div>
      <div className="text-sm font-medium text-ink">{title}</div>
      {description && <div className="mt-1 max-w-sm text-sm text-ink-3">{description}</div>}
    </div>
  )
}

export function ErrorState({ error }: { error: unknown }) {
  const message = error instanceof Error ? error.message : 'Something went wrong.'
  return (
    <div role="alert" className="rounded-lg border border-critical/30 bg-critical-soft p-4 text-sm text-critical-ink">
      <div className="flex items-center gap-2 font-medium">
        <OctagonAlert className="size-4" aria-hidden /> Could not load data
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
      className="m-auto w-full max-w-lg rounded-lg border border-line bg-surface p-0 text-ink shadow-2xl backdrop:bg-black/45"
    >
      <div className="flex items-center justify-between gap-3 px-5 pt-4 pb-2">
        <h2 className="title text-base">{title}</h2>
        <button onClick={onClose} aria-label="Close" className="rounded p-1 text-ink-3 hover:bg-surface-2 hover:text-ink">
          <X className="size-4" />
        </button>
      </div>
      <div className="space-y-4 px-5 pt-2 pb-5">{children}</div>
      {footer && <div className="flex justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>}
    </dialog>
  )
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[0.8125rem] font-medium text-ink-2">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-ink-3">{hint}</span>}
    </label>
  )
}

export function KeyValue({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[minmax(110px,auto)_1fr] gap-x-4 text-sm [&>div:last-child>*]:border-b-0">
      {items.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="border-b border-line py-2 text-ink-3">{k}</dt>
          <dd className="min-w-0 break-words border-b border-line py-2 text-ink">{v}</dd>
        </div>
      ))}
    </dl>
  )
}
