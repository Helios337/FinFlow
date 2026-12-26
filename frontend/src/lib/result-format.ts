/** Formatting for ad-hoc query results (column names and values are not known in advance). */
import { RECON_LABEL } from './format'

const UNIT_SUFFIX: Record<string, string> = { usd: 'USD', inr: 'INR', pct: '%' }

/** "exposure_usd" -> "Exposure (USD)", "vendor_name" -> "Vendor name". */
export function columnLabel(name: string) {
  const parts = name.split('_').filter(Boolean)
  const unit = parts.length > 1 ? UNIT_SUFFIX[parts[parts.length - 1].toLowerCase()] : undefined
  if (unit) parts.pop()
  const text = parts.join(' ')
  const label = text.charAt(0).toUpperCase() + text.slice(1)
  return unit ? `${label} (${unit})` : label
}

export type ColumnFormat = { numeric: boolean; decimals: number }

/** One format per column, so every row lines up on the same number of decimals. */
export function columnFormats(columns: string[], rows: Record<string, unknown>[]) {
  const formats: Record<string, ColumnFormat> = {}
  for (const c of columns) {
    const values = rows.map((r) => r[c]).filter((v) => v !== null && v !== undefined)
    const numeric = values.length > 0 && values.every((v) => typeof v === 'number')
    const decimals = numeric && values.some((v) => !Number.isInteger(v)) ? 2 : 0
    formats[c] = { numeric, decimals }
  }
  return formats
}

export function formatCell(v: unknown, f: ColumnFormat) {
  if (v === null || v === undefined) return '-'
  if (typeof v === 'number') {
    return v.toLocaleString('en-US', { minimumFractionDigits: f.decimals, maximumFractionDigits: f.decimals })
  }
  return RECON_LABEL[String(v)] ?? String(v)
}
