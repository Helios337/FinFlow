import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { SearchInput } from '../components/filters'
import { Card, DataTable, ErrorState, PageHeader, Pagination, RefText, Select, SeverityBadge, Tabs, Toolbar } from '../components/ui'
import { cn } from '../lib/cn'
import { api } from '../lib/api'
import { money, num, titleCase } from '../lib/format'
import { useDebouncedSearch, useUrlState } from '../lib/hooks'
import type { Page, Severity } from '../lib/types'

const CONTROL_DESC: Record<string, string> = {
  C1: 'Same vendor + same amount',
  C2: 'Amount > 5,000,000 INR not approved',
  C3: 'Invoice total exceeds its PO',
  C4: 'Payment exceeds the invoice',
  C5: 'Movements do not explain snapshot',
  C6: 'Paid beyond terms + 30 days',
  C7: 'Bank counterparty is not the vendor',
  C8: 'Same reference + amount + type',
}

export function ControlsPage() {
  const [f, setF] = useUrlState({ tab: 'controls', rule_id: '', severity: '', anomaly_type: '', q: '', page: '1' })
  return (
    <>
      <PageHeader
        title="Controls & anomalies"
        meta="ERP ledger, synthetic data"
        description="Eight automated financial controls (C1-C8) and explainable anomaly detection, evaluated on every pipeline run."
      />
      <div className="mb-6">
        <Tabs value={f.tab} onChange={(tab) => setF({ tab, rule_id: '', severity: '', anomaly_type: '', q: '' })} tabs={[{ value: 'controls', label: 'Controls' }, { value: 'anomalies', label: 'Anomalies' }]} />
      </div>
      {f.tab === 'controls' ? <ControlsTab f={f} setF={setF} /> : <AnomaliesTab f={f} setF={setF} />}
    </>
  )
}

type F = Record<'tab' | 'rule_id' | 'severity' | 'anomaly_type' | 'q' | 'page', string>

function ControlsTab({ f, setF }: { f: F; setF: (p: Partial<F>) => void }) {
  const [search, setSearch] = useDebouncedSearch(f.q, (q) => setF({ q }))
  const page = Number(f.page) || 1
  const { data: summary } = useQuery({
    queryKey: ['ledger', 'controls-summary'],
    queryFn: () => api.get<{ rule_id: string; name: string; count: number; severity: Severity | null }[]>('/ledger/controls/summary'),
  })
  const { data, error } = useQuery({
    queryKey: ['ledger', 'controls', f],
    queryFn: () => api.get<Page<any>>('/ledger/controls', { rule_id: f.rule_id, q: f.q, page, page_size: 25 }),
    placeholderData: keepPreviousData,
  })
  return (
    <>
      <div className="mb-6 overflow-hidden rounded-lg border border-line bg-surface">
      <div className="-mr-px -mb-px grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4">
        {summary?.map((c) => (
          <button
            key={c.rule_id}
            onClick={() => setF({ rule_id: f.rule_id === c.rule_id ? '' : c.rule_id })}
            aria-pressed={f.rule_id === c.rule_id}
            className={cn('flex flex-col border-r border-b border-line p-4 text-left transition-colors', f.rule_id === c.rule_id ? 'bg-surface-2 shadow-[inset_0_-2px_0_var(--color-ink)]' : 'hover:bg-surface-2')}
          >
            <div className="flex w-full items-center justify-between">
              <RefText>{c.rule_id}</RefText>
              {c.severity && c.count > 0 && <SeverityBadge severity={c.severity} />}
            </div>
            <div className="mt-2.5 text-sm font-medium text-ink">{c.name}</div>
            <div className="text-xs text-ink-3">{CONTROL_DESC[c.rule_id]}</div>
            <div className="mt-auto pt-3 text-xl font-semibold leading-none text-ink">{num(c.count)} <span className="text-xs font-normal text-ink-3">{c.count === 1 ? 'violation' : 'violations'}</span></div>
          </button>
        ))}
      </div>
      </div>
      <Card bodyClassName="p-0">
        <Toolbar><SearchInput value={search} onChange={setSearch} placeholder="Search entity or description" /></Toolbar>
        {error ? <div className="p-4"><ErrorState error={error} /></div> : (
          <>
            <DataTable
              rows={data?.items}
              loading={!data}
              rowKey={(r: any) => r.id}
              columns={[
                { key: 'rule', header: 'Control', cell: (r: any) => <RefText>{r.rule_id}</RefText> },
                { key: 'entity', header: 'Entity', cell: (r: any) => <span className="tabular font-medium text-ink">{r.entity_id}</span> },
                { key: 'type', header: 'Type', cell: (r: any) => <span className="text-ink-2">{titleCase(r.entity_type)}</span> },
                { key: 'desc', header: 'Description', wrap: true, cell: (r: any) => <span className="text-ink-2">{r.description}</span> },
                { key: 'sev', header: 'Severity', cell: (r: any) => <SeverityBadge severity={r.severity} /> },
              ]}
            />
            {data && <Pagination page={page} data={data} onPage={(p) => setF({ page: String(p) })} />}
          </>
        )}
      </Card>
    </>
  )
}

function AnomaliesTab({ f, setF }: { f: F; setF: (p: Partial<F>) => void }) {
  const [search, setSearch] = useDebouncedSearch(f.q, (q) => setF({ q }))
  const page = Number(f.page) || 1
  const { data, error } = useQuery({
    queryKey: ['ledger', 'anomalies', f],
    queryFn: () => api.get<Page<any>>('/ledger/anomalies', { severity: f.severity, anomaly_type: f.anomaly_type, q: f.q, page, page_size: 25 }),
    placeholderData: keepPreviousData,
  })
  return (
    <Card bodyClassName="p-0">
      <Toolbar>
        <SearchInput value={search} onChange={setSearch} placeholder="Search transaction or reason" />
        <Select label="Method" value={f.anomaly_type} onChange={(v) => setF({ anomaly_type: v })} options={[
          { value: '', label: 'All methods' },
          { value: 'unusual_amount', label: 'Robust z-score (bank)' },
          { value: 'invoice_amount_outlier', label: 'IQR (invoices)' },
          { value: 'vendor_baseline_exceed', label: 'Vendor baseline' },
        ]} />
        <Select label="Severity" value={f.severity} onChange={(v) => setF({ severity: v })} options={[{ value: '', label: 'All severities' }, { value: 'HIGH', label: 'High' }, { value: 'MEDIUM', label: 'Medium' }]} />
      </Toolbar>
      {error ? <div className="p-4"><ErrorState error={error} /></div> : (
        <>
          <DataTable
            rows={data?.items}
            loading={!data}
            rowKey={(r: any) => r.id}
            columns={[
              { key: 'tx', header: 'Transaction', cell: (r: any) => <span className="tabular font-medium text-ink">{r.transaction_id}</span> },
              { key: 'type', header: 'Method', cell: (r: any) => titleCase(r.anomaly_type) },
              { key: 'reason', header: 'Reason', wrap: true, cell: (r: any) => <span className="line-clamp-1 max-w-md text-ink-2" title={r.reason}>{r.reason}</span> },
              { key: 'sev', header: 'Severity', cell: (r: any) => <SeverityBadge severity={r.severity} /> },
              { key: 'exp', header: 'Expected', align: 'right', cell: (r: any) => money(r.expected_value, 'INR') },
              { key: 'obs', header: 'Observed', align: 'right', cell: (r: any) => money(r.observed_value, 'INR') },
            ]}
          />
          {data && <Pagination page={page} data={data} onPage={(p) => setF({ page: String(p) })} />}
        </>
      )}
    </Card>
  )
}
