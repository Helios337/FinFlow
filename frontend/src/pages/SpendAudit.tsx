import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { BarList, ChartCard, ColumnChart } from '../components/charts'
import { SearchInput } from '../components/filters'
import {
  Badge,
  Button,
  Card,
  DataTable,
  Dialog,
  ErrorState,
  PageHeader,
  Pagination,
  RowLink,
  Select,
  SeverityBadge,
  Skeleton,
  RefText,
  StatTile,
  StatusBadge,
  Tabs,
  Tiles,
  Toolbar,
  type Column,
} from '../components/ui'
import { NothingAnalyzed } from '../components/NothingAnalyzed'
import { api } from '../lib/api'
import { count, date, money, month, num, pct } from '../lib/format'
import { useDebouncedSearch, useUrlState } from '../lib/hooks'
import type { Finding, Page, PublicPayment, SpendSummary } from '../lib/types'

export function SpendAuditPage() {
  const [f, setF] = useUrlState({ tab: 'overview', rule_id: '', severity: '', q: '', sort: '', page: '1', dv: '' })
  const { data: summary, error } = useQuery({ queryKey: ['spend', 'summary'], queryFn: () => api.get<SpendSummary>('/spend/summary') })

  if (summary?.payments === 0)
    return (
      <>
        <PageHeader title="Spend audit" description="Your payments, checked by six rules for duplicates and other problems." />
        <NothingAnalyzed what="payments" to="/analyze" />
      </>
    )
  return (
    <>
      <PageHeader
        title="Spend audit"
        description={`${summary ? `${count(summary.payments, 'payment')} from ${date(summary.first_date)} to ${date(summary.last_date)},` : 'Your payments,'} checked by six rules for duplicates and other problems.`}
      />
      <div className="mb-6">
        <Tabs
          value={f.tab}
          onChange={(tab) => setF({ tab, rule_id: '', severity: '', q: '', sort: '', dv: '' })}
          tabs={[
            { value: 'overview', label: 'Overview' },
            { value: 'findings', label: 'Findings', count: summary?.total_findings },
            { value: 'payments', label: 'Payments', count: summary?.payments },
          ]}
        />
      </div>
      {error && <ErrorState error={error} />}
      {f.tab === 'overview' && (summary ? <SpendOverview s={summary} onRule={(r) => setF({ tab: 'findings', rule_id: r })} /> : <Skeleton className="h-96" />)}
      {f.tab === 'findings' && <FindingsTab f={f} setF={setF} summary={summary} />}
      {f.tab === 'payments' && <PaymentsTab f={f} setF={setF} />}
    </>
  )
}

function SpendOverview({ s, onRule }: { s: SpendSummary; onRule: (rule: string) => void }) {
  const navigate = useNavigate()
  const monthly = s.monthly.map((m) => ({ ...m, contract: m.amount - (m.direct_voucher ?? 0), direct_voucher: m.direct_voucher ?? 0 }))
  return (
    <div className="space-y-6">
      <Tiles className="grid-cols-2 md:grid-cols-3 xl:grid-cols-5">
        <StatTile label="Total spend" value={money(s.total_spend, 'USD', { compact: true })} hint={count(s.payments, 'payment')} />
        <StatTile label="Vendors paid" value={num(s.vendors)} hint={count(s.departments, 'department')} />
        <StatTile label="Direct-voucher share" value={s.total_spend > 0 ? pct((100 * s.direct_voucher_spend) / s.total_spend) : '-'} hint="Non-contract purchases" />
        <StatTile label="Audit findings" value={num(s.total_findings)} hint={`${num(s.findings.reduce((a, f) => a + f.high, 0))} high severity`} tone={s.total_findings ? 'warning' : 'default'} />
        <StatTile label="Potential duplicate recovery" value={money(s.duplicate_exposure, 'USD', { compact: true })} hint={`${money(s.total_exposure, 'USD', { compact: true })} total value under review`} tone={s.duplicate_exposure ? 'critical' : 'default'} />
      </Tiles>
      {s.excluded_placeholder > 0 && (
        <div className="flex items-start gap-2 rounded-lg border border-serious/30 bg-serious-soft px-4 py-2.5 text-sm text-serious-ink">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span><b className="font-medium">Data quality:</b> {money(s.excluded_placeholder, 'USD')} in placeholder amounts (rule SA6) is excluded from the spend totals above.</span>
        </div>
      )}
      <ChartCard
        title="Monthly spend by purchase type"
        subtitle="Contract payments vs direct vouchers (non-contract purchases), USD"
        chart={
          <ColumnChart
            data={monthly}
            xKey="month"
            series={[
              { key: 'contract', label: 'Contract', color: 'var(--color-series-1)' },
              { key: 'direct_voucher', label: 'Direct voucher', color: 'var(--color-series-2)' },
            ]}
            formatValue={(v) => money(v, 'USD', { compact: true })}
            formatAxis={(v) => money(v, 'USD', { compact: true })}
            formatLabel={month}
            height={260}
          />
        }
        table={{
          headers: ['Month', 'Contract', 'Direct voucher', 'Payments'],
          rows: monthly.map((m) => [month(m.month), money(m.contract, 'USD'), money(m.direct_voucher, 'USD'), num(m.payments)]),
        }}
      />
      <Card title="Findings by rule" subtitle="Select a rule to review its findings" bodyClassName="p-0">
        <DataTable
          rows={s.findings}
          rowKey={(r) => r.rule_id}
          onRowClick={(r) => onRule(r.rule_id)}
          columns={[
            { key: 'rule', header: 'Rule', cell: (r) => <button onClick={() => onRule(r.rule_id)} className="text-left font-medium text-ink hover:underline"><RefText className="mr-2">{r.rule_id}</RefText>{r.rule_name}</button> },
            { key: 'high', header: 'High', align: 'right', cell: (r) => <span className={r.high ? 'text-critical-ink' : 'text-ink-3'}>{num(r.high)}</span> },
            { key: 'medium', header: 'Medium', align: 'right', cell: (r) => <span className={r.medium ? 'text-serious-ink' : 'text-ink-3'}>{num(r.medium)}</span> },
            { key: 'low', header: 'Low', align: 'right', cell: (r) => <span className="text-ink-3">{num(r.low)}</span> },
            { key: 'count', header: 'Findings', align: 'right', cell: (r) => <span className="font-medium text-ink">{num(r.count)}</span> },
            { key: 'exposure', header: 'Value at issue', align: 'right', cell: (r) => money(r.exposure, 'USD', { compact: true }) },
          ]}
        />
      </Card>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card title="Top departments" subtitle="Contract spend with a named department">
          {s.top_departments.length === 0 && <p className="text-sm text-ink-3">These payments do not name a department.</p>}
          <BarList items={s.top_departments.map((d) => ({ label: d.name, value: d.amount, sub: count(d.payments, 'payment') }))} formatValue={(v) => money(v, 'USD', { compact: true })} />
        </Card>
        <Card title="Top vendors" subtitle="Select a vendor for its profile">
          <BarList
            items={s.top_vendors.map((v) => ({ key: v.vendor_key, label: v.name, value: v.amount, sub: count(v.payments, 'payment') }))}
            formatValue={(v) => money(v, 'USD', { compact: true })}
            onSelect={(k) => navigate(`/spend/vendors/${encodeURIComponent(k)}`)}
          />
        </Card>
      </div>
    </div>
  )
}

type F = Record<'tab' | 'rule_id' | 'severity' | 'q' | 'sort' | 'page' | 'dv', string>

function FindingsTab({ f, setF, summary }: { f: F; setF: (p: Partial<F>) => void; summary?: SpendSummary }) {
  const navigate = useNavigate()
  const [search, setSearch] = useDebouncedSearch(f.q, (q) => setF({ q }))
  const [open, setOpen] = useState<string | null>(null)
  const page = Number(f.page) || 1
  const { data, error } = useQuery({
    queryKey: ['spend', 'findings', f],
    queryFn: () => api.get<Page<Finding>>('/spend/findings', { rule_id: f.rule_id, severity: f.severity, q: f.q, sort: f.sort, page, page_size: 25 }),
    placeholderData: keepPreviousData,
  })
  const columns: Column<Finding>[] = [
    {
      key: 'finding',
      header: 'Finding',
      cell: (r) => (
        <div className="max-w-xl">
          <button onClick={() => setOpen(r.finding_key)} className="text-left font-medium text-ink hover:underline">{r.vendor_name}</button>
          <div className="mt-0.5 line-clamp-2 text-xs text-ink-3" title={r.reason}>{r.reason}</div>
        </div>
      ),
    },
    { key: 'rule', header: 'Rule', cell: (r) => <RefText>{r.rule_id}</RefText> },
    { key: 'severity', header: 'Severity', cell: (r) => <SeverityBadge severity={r.severity} /> },
    { key: 'count', header: 'Payments', align: 'right', sortKey: 'payment_count', cell: (r) => num(r.payment_count) },
    { key: 'date', header: 'First date', sortKey: 'first_date', cell: (r) => date(r.first_date) },
    { key: 'exposure', header: 'Value at issue', align: 'right', sortKey: 'exposure', cell: (r) => money(r.exposure, 'USD') },
    { key: 'case', header: 'Case', cell: (r) => (r.case_status ? <StatusBadge status={r.case_status} /> : <span className="text-xs text-ink-3">Not queued</span>) },
  ]
  return (
    <Card bodyClassName="p-0">
      <Toolbar>
        <SearchInput value={search} onChange={setSearch} placeholder="Search vendor, department, contract" />
        <Select
          label="Rule"
          value={f.rule_id}
          onChange={(v) => setF({ rule_id: v })}
          options={[{ value: '', label: 'All rules' }, ...(summary?.findings ?? []).map((r) => ({ value: r.rule_id, label: `${r.rule_id} ${r.rule_name}` }))]}
        />
        <Select
          label="Severity"
          value={f.severity}
          onChange={(v) => setF({ severity: v })}
          options={[{ value: '', label: 'All severities' }, { value: 'HIGH', label: 'High' }, { value: 'MEDIUM', label: 'Medium' }, { value: 'LOW', label: 'Low' }]}
        />
        <span className="ml-auto text-xs text-ink-3">Low-severity findings are listed here but not queued as cases.</span>
      </Toolbar>
      {error ? (
        <div className="p-4"><ErrorState error={error} /></div>
      ) : (
        <>
          <DataTable columns={columns} rows={data?.items} loading={!data} rowKey={(r) => r.finding_key} onRowClick={(r) => setOpen(r.finding_key)} sort={f.sort} onSort={(sort) => setF({ sort })} />
          {data && <Pagination page={page} data={data} onPage={(p) => setF({ page: String(p) })} />}
        </>
      )}
      {open && <FindingDialog findingKey={open} onClose={() => setOpen(null)} onOpenCase={(id) => navigate(`/cases/${id}`)} />}
    </Card>
  )
}

function FindingDialog({ findingKey, onClose, onOpenCase }: { findingKey: string; onClose: () => void; onOpenCase: (id: number) => void }) {
  const { data } = useQuery({
    queryKey: ['spend', 'finding', findingKey],
    queryFn: () => api.get<Finding & { payments: PublicPayment[] }>(`/spend/findings/${findingKey}`),
  })
  return (
    <Dialog
      open
      onClose={onClose}
      title={data ? `${data.rule_id} ${data.rule_name}` : 'Finding'}
      footer={
        data && (
          <>
            <Link to={`/spend/vendors/${encodeURIComponent(data.vendor_key)}`} className="mr-auto self-center text-sm font-medium text-accent-ink hover:underline">
              Vendor profile
            </Link>
            {data.case_id ? <Button variant="primary" onClick={() => onOpenCase(data.case_id!)}>Open case</Button> : <Button onClick={onClose}>Close</Button>}
          </>
        )
      }
    >
      {!data ? (
        <Skeleton className="h-40" />
      ) : (
        <>
          <div className="flex items-center gap-2">
            <SeverityBadge severity={data.severity} />
            <span className="text-sm font-medium text-ink">{data.vendor_name}</span>
          </div>
          <p className="text-sm text-ink-2">{data.reason}</p>
          <p className="text-sm text-ink-2"><b className="font-medium text-ink">Recommended:</b> {data.recommended_action}</p>
          <div className="max-h-60 overflow-auto rounded-md border border-line">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-surface text-[0.8125rem] text-ink-3 shadow-[0_1px_0_var(--color-line)]">
                <tr><th className="px-3 py-1.5 text-left font-medium">Voucher</th><th className="px-3 py-1.5 text-left font-medium">Date</th><th className="px-3 py-1.5 text-right font-medium">Amount</th></tr>
              </thead>
              <tbody>
                {data.payments.map((p) => (
                  <tr key={p.payment_id} className="border-t border-line">
                    <td className="tabular px-3 py-1.5">{p.voucher_number ?? '-'}</td>
                    <td className="px-3 py-1.5 text-ink-2">{date(p.check_date)}</td>
                    <td className="tabular px-3 py-1.5 text-right">{money(p.amount, 'USD')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Dialog>
  )
}

function PaymentsTab({ f, setF }: { f: F; setF: (p: Partial<F>) => void }) {
  const [search, setSearch] = useDebouncedSearch(f.q, (q) => setF({ q }))
  const page = Number(f.page) || 1
  const { data, error } = useQuery({
    queryKey: ['spend', 'payments', f],
    queryFn: () =>
      api.get<Page<PublicPayment>>('/spend/payments', {
        q: f.q,
        sort: f.sort,
        direct_voucher: f.dv === '' ? undefined : f.dv === 'yes',
        page,
        page_size: 25,
      }),
    placeholderData: keepPreviousData,
  })
  const profile = (p: PublicPayment) => ({ to: `/spend/vendors/${encodeURIComponent(p.vendor_key!)}` })
  const columns: Column<PublicPayment>[] = [
    { key: 'vendor', header: 'Vendor', sortKey: 'vendor', cell: (p) => <RowLink {...profile(p)} className="font-medium text-ink">{p.vendor_name}</RowLink> },
    { key: 'voucher', header: 'Voucher', cell: (p) => <span className="tabular text-ink-2">{p.voucher_number ?? '-'}</span> },
    { key: 'contract', header: 'Contract', cell: (p) => (p.is_direct_voucher ? <Badge>Direct voucher</Badge> : <span className="tabular text-ink-2">{p.contract_number ?? '-'}</span>) },
    { key: 'dept', header: 'Department', cell: (p) => <span className="block max-w-64 truncate text-ink-2">{p.department_name ?? '-'}</span> },
    { key: 'date', header: 'Check date', sortKey: 'check_date', cell: (p) => date(p.check_date) },
    { key: 'amount', header: 'Amount', align: 'right', sortKey: 'amount', cell: (p) => money(p.amount, 'USD') },
  ]
  return (
    <Card bodyClassName="p-0">
      <Toolbar>
        <SearchInput value={search} onChange={setSearch} placeholder="Search vendor, voucher or contract" />
        <Select
          label="Purchase type"
          value={f.dv}
          onChange={(v) => setF({ dv: v })}
          options={[{ value: '', label: 'All purchase types' }, { value: 'no', label: 'Contract' }, { value: 'yes', label: 'Direct voucher' }]}
        />
      </Toolbar>
      {error ? (
        <div className="p-4"><ErrorState error={error} /></div>
      ) : (
        <>
          <DataTable
            columns={columns}
            rows={data?.items}
            loading={!data}
            rowKey={(p) => p.payment_id}
            rowTarget={profile}
            sort={f.sort}
            onSort={(sort) => setF({ sort })}
          />
          {data && <Pagination page={page} data={data} onPage={(p) => setF({ page: String(p) })} />}
        </>
      )}
    </Card>
  )
}
