import { cn } from '../lib/cn'
import { BarChart3, Table2 } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Card } from './ui'

export interface Series {
  key: string
  label: string
  color: string // CSS color, e.g. var(--color-series-1)
}

/** Card with a chart / table toggle, so every chart has an accessible table view. */
export function ChartCard({
  title,
  subtitle,
  chart,
  table,
  className,
}: {
  title: string
  subtitle?: string
  chart: ReactNode
  table: { headers: string[]; rows: (string | number)[][] }
  className?: string
}) {
  const [view, setView] = useState<'chart' | 'table'>('chart')
  return (
    <Card
      className={className}
      title={title}
      subtitle={subtitle}
      actions={
        <div className="flex rounded-lg border border-line p-0.5">
          {(['chart', 'table'] as const).map((v) => (
            <button
              key={v}
              onClick={() => setView(v)}
              aria-pressed={view === v}
              aria-label={v === 'chart' ? 'Show chart' : 'Show table'}
              className={cn('rounded-md p-1 text-ink-3', view === v && 'bg-surface-2 text-ink')}
            >
              {v === 'chart' ? <BarChart3 className="size-3.5" /> : <Table2 className="size-3.5" />}
            </button>
          ))}
        </div>
      }
    >
      {view === 'chart' ? (
        chart
      ) : (
        <div className="max-h-72 overflow-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-xs text-ink-3">
                {table.headers.map((h, i) => (
                  <th key={h} className={cn('py-1.5 font-medium', i === 0 ? 'text-left' : 'text-right')}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.map((r, i) => (
                <tr key={i} className="border-b border-line last:border-0">
                  {r.map((c, j) => (
                    <td key={j} className={cn('tabular py-1.5', j === 0 ? 'text-left' : 'text-right')}>
                      {c}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  )
}

function ChartTooltip({
  active,
  payload,
  label,
  series,
  formatValue,
  formatLabel,
}: {
  active?: boolean
  payload?: { dataKey: string; value: number }[]
  label?: string
  series: Series[]
  formatValue: (v: number) => string
  formatLabel?: (l: string) => string
}) {
  if (!active || !payload?.length) return null
  return (
    <div className="rounded-lg border border-line bg-surface px-3 py-2 text-xs shadow-lg">
      <div className="mb-1 font-medium text-ink">{formatLabel ? formatLabel(label ?? '') : label}</div>
      {series.map((s) => {
        const p = payload.find((x) => x.dataKey === s.key)
        if (!p) return null
        return (
          <div key={s.key} className="flex items-center justify-between gap-4 text-ink-2">
            <span className="flex items-center gap-1.5">
              <span className="size-2 rounded-sm" style={{ background: s.color }} aria-hidden />
              {s.label}
            </span>
            <span className="tabular font-medium text-ink">{formatValue(p.value)}</span>
          </div>
        )
      })}
    </div>
  )
}

/** Vertical bars over an ordered category (e.g. months). Stacks when 2+ series. */
export function ColumnChart<T extends Record<string, any>>({
  data,
  xKey,
  series,
  formatValue,
  formatAxis,
  formatLabel,
  height = 240,
}: {
  data: T[]
  xKey: keyof T & string
  series: Series[]
  formatValue: (v: number) => string
  formatAxis: (v: number) => string
  formatLabel?: (l: string) => string
  height?: number
}) {
  const stacked = series.length > 1
  return (
    <div>
      {stacked && (
        <div className="mb-3 flex flex-wrap gap-4 text-xs text-ink-2">
          {series.map((s) => (
            <span key={s.key} className="flex items-center gap-1.5">
              <span className="size-2.5 rounded-sm" style={{ background: s.color }} aria-hidden />
              {s.label}
            </span>
          ))}
        </div>
      )}
      <div style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: 0 }} barCategoryGap="22%">
            <CartesianGrid vertical={false} stroke="var(--color-line)" strokeDasharray="0" />
            <XAxis
              dataKey={xKey as string}
              tickLine={false}
              axisLine={false}
              tick={{ fill: 'var(--color-ink-3)', fontSize: 11 }}
              tickFormatter={formatLabel}
              interval="preserveStartEnd"
              minTickGap={12}
            />
            <YAxis
              tickLine={false}
              axisLine={false}
              width={56}
              tick={{ fill: 'var(--color-ink-3)', fontSize: 11 }}
              tickFormatter={formatAxis}
            />
            <Tooltip
              cursor={{ fill: 'var(--color-surface-2)' }}
              content={(props: any) => (
                <ChartTooltip {...props} series={series} formatValue={formatValue} formatLabel={formatLabel} />
              )}
            />
            {series.map((s, i) => (
              <Bar
                key={s.key}
                dataKey={s.key}
                stackId={stacked ? 'stack' : undefined}
                fill={s.color}
                stroke="var(--color-surface)"
                strokeWidth={stacked ? 1 : 0}
                radius={!stacked || i === series.length - 1 ? [4, 4, 0, 0] : [0, 0, 0, 0]}
                maxBarSize={28}
                isAnimationActive={false}
              />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}

/** Ranked horizontal bars in HTML: label, bar and a direct value label. */
export function BarList({
  items,
  formatValue,
  color = 'var(--color-series-1)',
  onSelect,
}: {
  items: { label: string; value: number; sub?: string; key?: string }[]
  formatValue: (v: number) => string
  color?: string
  onSelect?: (key: string) => void
}) {
  const max = Math.max(1, ...items.map((i) => i.value))
  return (
    <ul className="space-y-2.5">
      {items.map((item) => {
        const content = (
          <>
            <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
              <span className="truncate text-ink" title={item.label}>
                {item.label}
              </span>
              <span className="tabular shrink-0 text-ink-2">{formatValue(item.value)}</span>
            </div>
            <div className="h-1.5 rounded-full bg-surface-2">
              <div
                className="h-1.5 rounded-full"
                style={{ width: `${Math.max(1.5, (item.value / max) * 100)}%`, background: color }}
              />
            </div>
            {item.sub && <div className="mt-0.5 text-xs text-ink-3">{item.sub}</div>}
          </>
        )
        return (
          <li key={item.key ?? item.label}>
            {onSelect && item.key ? (
              <button className="block w-full rounded-md text-left hover:opacity-80" onClick={() => onSelect(item.key!)}>
                {content}
              </button>
            ) : (
              content
            )}
          </li>
        )
      })}
    </ul>
  )
}
