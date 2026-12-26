const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 })
const integer = new Intl.NumberFormat('en-US')

const SYMBOLS: Record<string, string> = { USD: '$', INR: '₹', EUR: '€', AED: 'AED ', SGD: 'S$' }

export function money(value: number | null | undefined, currency = 'USD', opts?: { compact?: boolean }) {
  if (value === null || value === undefined || Number.isNaN(value)) return '-'
  const symbol = SYMBOLS[currency] ?? `${currency} `
  const sign = value < 0 ? '-' : ''
  const abs = Math.abs(value)
  if (opts?.compact) return `${sign}${symbol}${compact.format(abs)}`
  return `${sign}${symbol}${abs.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

export function num(value: number | null | undefined, opts?: { compact?: boolean }) {
  if (value === null || value === undefined) return '-'
  return opts?.compact ? compact.format(value) : integer.format(value)
}

/** "1 finding", "2 findings" */
export function count(value: number, noun: string) {
  return `${num(value)} ${noun}${value === 1 ? '' : 's'}`
}

export function pct(value: number | null | undefined, digits = 1) {
  if (value === null || value === undefined) return '-'
  return `${value.toFixed(digits)}%`
}

export function date(value: string | null | undefined) {
  if (!value) return '-'
  const d = new Date(value.length === 10 ? `${value}T00:00:00` : value)
  return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })
}

export function dateTime(value: string | null | undefined) {
  if (!value) return '-'
  return new Date(value).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

export function relative(value: string | null | undefined, now = Date.now()) {
  if (!value) return '-'
  const diff = new Date(value).getTime() - now
  const abs = Math.abs(diff)
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ['day', 86_400_000],
    ['hour', 3_600_000],
    ['minute', 60_000],
  ]
  const rtf = new Intl.RelativeTimeFormat('en-US', { numeric: 'auto' })
  for (const [unit, ms] of units) {
    if (abs >= ms || unit === 'minute') return rtf.format(Math.round(diff / ms), unit)
  }
  return '-'
}

export function month(value: string) {
  const [y, m] = value.split('-').map(Number)
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'short', year: '2-digit' })
}

export const STATUS_LABEL: Record<string, string> = {
  open: 'Open',
  in_review: 'In review',
  pending_approval: 'Pending approval',
  resolved: 'Resolved',
  dismissed: 'Dismissed',
}

export const SOURCE_LABEL: Record<string, string> = {
  spend_audit: 'Spend audit',
  reconciliation: 'Reconciliation',
  control: 'Control',
  anomaly: 'Anomaly',
}

export function titleCase(s: string) {
  return s
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
}

export function duration(hours: number | null | undefined) {
  if (hours === null || hours === undefined) return '-'
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} min`
  if (hours < 48) return `${hours.toFixed(1)} h`
  return `${(hours / 24).toFixed(1)} days`
}

/** Short business labels for reconciliation status codes. */
export const RECON_LABEL: Record<string, string> = {
  MATCHED: 'Matched',
  MISSING_PAYMENT: 'Unpaid',
  PARTIAL_PAYMENT: 'Partial payment',
  AMOUNT_MISMATCH: 'Overpaid',
  DUPLICATE: 'Duplicate',
  MISSING_BANK_TRANSACTION: 'No bank debit',
  CURRENCY_MISMATCH: 'Wrong currency',
  BANK_UNDERPAID: 'Bank paid less',
  WRONG_PAYEE: 'Wrong payee',
  LATE_PAYMENT: 'Paid late',
}

export function reconTone(status: string) {
  return status === 'MATCHED' ? 'good' : status === 'MISSING_PAYMENT' ? 'neutral' : 'serious'
}

export function reconLabel(status: string) {
  return RECON_LABEL[status] ?? titleCase(status)
}
