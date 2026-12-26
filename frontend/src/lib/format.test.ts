import { describe, expect, it } from 'vitest'
import { toQuery } from './api'
import { duration, money, num, pct, reconLabel, relative, titleCase } from './format'
import { columnFormats, columnLabel, formatCell } from './result-format'

describe('money', () => {
  it('formats with the currency symbol and two decimals', () => {
    expect(money(1234.5)).toBe('$1,234.50')
    expect(money(1234.5, 'INR')).toBe('₹1,234.50')
    expect(money(10, 'CHF')).toBe('CHF 10.00')
  })
  it('puts the sign before the symbol', () => {
    expect(money(-2500, 'USD')).toBe('-$2,500.00')
  })
  it('compacts large values', () => {
    expect(money(169_900_000, 'USD', { compact: true })).toBe('$169.9M')
  })
  it('shows a dash for missing values', () => {
    expect(money(null)).toBe('-')
    expect(money(Number.NaN)).toBe('-')
  })
})

describe('numbers', () => {
  it('groups integers and formats percentages', () => {
    expect(num(227033)).toBe('227,033')
    expect(num(26435, { compact: true })).toBe('26.4K')
    expect(pct(76.23)).toBe('76.2%')
    expect(num(undefined)).toBe('-')
  })
  it('formats durations at the right scale', () => {
    expect(duration(0.01)).toBe('1 min')
    expect(duration(0.32)).toBe('19 min')
    expect(duration(5)).toBe('5.0 h')
    expect(duration(72)).toBe('3.0 days')
  })
  it('formats relative time in both directions', () => {
    const now = Date.parse('2026-12-22T00:00:00Z')
    expect(relative('2026-12-25T00:00:00Z', now)).toBe('in 3 days')
    expect(relative('2026-12-21T22:00:00Z', now)).toBe('2 hours ago')
    expect(relative('2026-12-22T00:00:20Z', now)).toBe('this minute')
  })
})

describe('labels', () => {
  it('title-cases codes', () => {
    expect(titleCase('PENDING_APPROVAL')).toBe('Pending Approval')
  })
  it('uses business labels for reconciliation codes', () => {
    expect(reconLabel('MISSING_BANK_TRANSACTION')).toBe('No bank debit')
    expect(reconLabel('BANK_UNDERPAID')).toBe('Bank paid less')
    expect(reconLabel('SOMETHING_NEW')).toBe('Something New')
  })
})

describe('toQuery', () => {
  it('skips empty values and repeats arrays', () => {
    expect(toQuery({ q: 'acme', page: 2, empty: '', none: null, status: ['open', 'in_review'] })).toBe(
      '?q=acme&page=2&status=open&status=in_review',
    )
    expect(toQuery({})).toBe('')
  })
  it('encodes special characters', () => {
    expect(toQuery({ q: 'A & B' })).toBe('?q=A+%26+B')
  })
})

describe('query result formatting', () => {
  it('humanizes column names and units', () => {
    expect(columnLabel('vendor_name')).toBe('Vendor name')
    expect(columnLabel('exposure_usd')).toBe('Exposure (USD)')
    expect(columnLabel('match_rate_pct')).toBe('Match rate (%)')
    expect(columnLabel('usd')).toBe('Usd')
  })
  it('gives a numeric column one shared number of decimals', () => {
    const rows = [
      { vendor: 'A', n: 18, exposure: 23773362.92 },
      { vendor: 'B', n: 1, exposure: 4500000 },
      { vendor: 'C', n: null, exposure: null },
    ]
    const f = columnFormats(['vendor', 'n', 'exposure'], rows)
    expect(f.vendor.numeric).toBe(false)
    expect(f.n).toEqual({ numeric: true, decimals: 0 })
    expect(formatCell(4500000, f.exposure)).toBe('4,500,000.00')
    expect(formatCell(18, f.n)).toBe('18')
    expect(formatCell(null, f.n)).toBe('-')
    expect(formatCell('LATE_PAYMENT', f.vendor)).toBe('Paid late')
  })
})
