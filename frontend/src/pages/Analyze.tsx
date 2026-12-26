import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ExternalLink, FileUp } from 'lucide-react'
import { useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { Button, Card, PageHeader, Tabs, Textarea } from '../components/ui'
import { api } from '../lib/api'
import { useUrlState } from '../lib/hooks'

type Column = [name: string, use: string, required?: true]

interface Table {
  /** The field of the request that carries this table. */
  field: string
  label: string
  example: string
  placeholder: string
  columns: Column[]
}

interface Check {
  tab: string
  intro: string
  endpoint: string
  results: string
  replaces: string
  tables: Table[]
}

const CURRENCY: Column = ['currency', 'A code like EUR. USD if you leave it out']

const CHECKS: Record<'payments' | 'invoices', Check> = {
  payments: {
    tab: 'Check payments',
    intro: 'Finds duplicates, split purchases and unusual amounts in a list of payments.',
    endpoint: '/analyze',
    results: '/',
    replaces: 'This deletes the results of your earlier payments and their review history.',
    tables: [
      {
        field: 'data',
        label: 'Payments',
        example: 'payments',
        placeholder: 'vendor_name,amount,check_date\nAcme Supplies,1234.50,01/31/2026',
        columns: [
          ['vendor_name', 'Who was paid', true],
          ['amount', 'In US dollars, like 1234.50. Negative for a reversal', true],
          ['check_date', 'Like 01/31/2026 (month first) or 2026-01-31', true],
          ['voucher_number', 'Tells two payments apart from one payment listed twice'],
          ['contract_number', 'Write DV for a purchase without a contract, to check for split purchases'],
          ['department_name', 'Who paid'],
          ['payment_id', 'Your own reference. It must be different on every row'],
        ],
      },
    ],
  },
  invoices: {
    tab: 'Reconcile invoices',
    intro: 'Matches each invoice to its payments and to the money that left the bank. It needs all three lists.',
    endpoint: '/reconcile',
    results: '/reconciliation',
    replaces: 'This deletes your earlier reconciliation and its review history.',
    tables: [
      {
        field: 'invoices',
        label: 'Invoices',
        example: 'invoices',
        placeholder: 'invoice_id,vendor_name,invoice_date,total_amount\nINV-1,Acme Supplies,01/31/2026,1234.50',
        columns: [
          ['invoice_id', 'It must be different on every row', true],
          ['vendor_name', 'Who sent the invoice', true],
          ['invoice_date', 'Like 01/31/2026 (month first) or 2026-01-31', true],
          ['total_amount', 'What you owe, like 1234.50', true],
          ['due_date', 'When it must be paid, to find late payments'],
          CURRENCY,
        ],
      },
      {
        field: 'payments',
        label: 'Payments',
        example: 'invoice-payments',
        placeholder: 'invoice_id,amount,bank_reference\nINV-1,1234.50,TRX-900',
        columns: [
          ['invoice_id', 'The invoice it pays. Use one row for each instalment', true],
          ['amount', 'Like 1234.50', true],
          ['bank_reference', 'The reference of the bank transaction. A cell may be empty', true],
          ['payment_id', 'Your own reference'],
          ['payment_date', 'When it was paid, to find late payments'],
          CURRENCY,
        ],
      },
      {
        field: 'bank_transactions',
        label: 'Bank transactions',
        example: 'bank-transactions',
        placeholder: 'reference,amount\nTRX-900,-1234.50',
        columns: [
          ['reference', 'The same reference as in the payments. A cell may be empty', true],
          ['amount', 'Negative for money that left the bank, like -1234.50', true],
          ['counterparty', 'Who received the money, to find a wrong payee'],
          CURRENCY,
        ],
      },
    ],
  },
}

/** Where the user puts their data in. Nothing is analyzed until they press the button. */
export function AnalyzePage({ replaces = true }: { replaces?: boolean }) {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const [f, setF] = useUrlState({ check: 'payments' })
  const key = f.check === 'invoices' ? 'invoices' : 'payments'
  const check = CHECKS[key]
  // Kept per check, so that looking at the other tab does not lose what was pasted.
  const [texts, setTexts] = useState<Record<string, string>>({})
  const [fileError, setFileError] = useState('')
  const textOf = (t: Table) => texts[`${key}.${t.field}`] ?? ''
  const analyze = useMutation({
    mutationFn: () =>
      api.post<{ unknown_payments?: number }>(check.endpoint, Object.fromEntries(check.tables.map((t) => [t.field, textOf(t)]))),
    onSuccess: async (result) => {
      // Everything on screen or in the cache described the earlier data.
      qc.removeQueries({ type: 'inactive' })
      await qc.invalidateQueries()
      navigate(check.results, { state: { unknownPayments: result.unknown_payments } })
    },
  })
  const clearErrors = () => {
    setFileError('')
    analyze.reset()
  }
  const error = fileError || analyze.error?.message
  const several = check.tables.length > 1
  // With several tables, each part of the message starts with the label of its table.
  const wrong = (t: Table) => !!error && (!several || error.split('\n\n').some((part) => part.startsWith(`${t.label}\n`)))

  return (
    <>
      <PageHeader title="Check your data" description="Paste your own data. FinFlow finds what looks wrong and tells you why." />
      <div className="mb-6">
        <Tabs
          value={key}
          disabled={analyze.isPending}
          onChange={(v) => {
            clearErrors()
            setF({ check: v })
          }}
          tabs={(['payments', 'invoices'] as const).map((v) => ({ value: v, label: CHECKS[v].tab }))}
        />
      </div>
      <Card>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            analyze.mutate()
          }}
        >
          <p className="mb-5 text-sm text-ink-2">{check.intro}</p>
          <div className="space-y-7">
            {check.tables.map((t) => (
              <TableInput
                key={`${key}.${t.field}`}
                table={t}
                rows={several ? 6 : 12}
                value={textOf(t)}
                invalid={wrong(t)}
                busy={analyze.isPending}
                onChange={(text) => {
                  setTexts((all) => ({ ...all, [`${key}.${t.field}`]: text }))
                  clearErrors()
                }}
                onFileError={() => setFileError(`${several ? `${t.label}\n` : ''}The file for ${t.label.toLowerCase()} could not be read. Try again, or paste its contents.`)}
              />
            ))}
          </div>
          {error && (
            <div id="input-error" role="alert" className="mt-4 whitespace-pre-line rounded-md border border-critical/30 bg-critical-soft px-4 py-3 text-sm text-critical-ink">
              {error}
            </div>
          )}
          <div className="mt-5 flex flex-wrap items-center gap-x-3 gap-y-2">
            <Button type="submit" variant="primary" disabled={!check.tables.every((t) => textOf(t).trim())} loading={analyze.isPending}>
              Analyze
            </Button>
            {replaces && <p className="text-[0.8125rem] text-ink-3">{check.replaces}</p>}
          </div>
        </form>
      </Card>
      <Card className="mt-6" title="Columns" subtitle="In any order. Other columns are ignored.">
        <div className="space-y-6">
          {check.tables.map((t) => (
            <section key={t.field}>
              {several && <h3 className="mb-1 text-sm font-medium text-ink">{t.label}</h3>}
              <dl className="text-sm sm:grid sm:grid-cols-[8.5rem_1fr] sm:gap-x-6">
                {t.columns.map(([name, use, required]) => (
                  <div key={name} className="py-1.5 sm:contents">
                    <dt className="font-mono text-[0.8125rem] text-ink sm:py-1.5">{name}</dt>
                    <dd className="text-ink-2 sm:py-1.5">
                      {use}. <span className="text-ink-3">{required ? 'Required.' : 'Optional.'}</span>
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </Card>
    </>
  )
}

function TableInput({ table: t, rows, value, invalid, busy, onChange, onFileError }: {
  table: Table
  rows: number
  value: string
  invalid: boolean
  busy: boolean
  onChange: (text: string) => void
  onFileError: () => void
}) {
  const file = useRef<HTMLInputElement>(null)
  const name = t.label.toLowerCase()
  const open = async (chosen: File | undefined) => {
    if (!chosen) return
    try {
      onChange(await chosen.text())
    } catch {
      onFileError()
    }
  }
  return (
    <div>
      <label htmlFor={t.field} className="block text-sm font-medium text-ink">
        {t.label}, with column names in the first row
      </label>
      <div className="mt-1 mb-2.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="text-sm text-ink-2">
          No data to hand?{' '}
          <Link to={`/example/${t.example}`} target="_blank" className="inline-flex items-center gap-1 font-medium text-accent-ink hover:underline">
            Open the example {name} <ExternalLink className="size-3.5" aria-hidden />
          </Link>{' '}
          and copy them into the box.
        </p>
        <Button type="button" onClick={() => file.current?.click()} disabled={busy}>
          <FileUp className="size-4" aria-hidden /> Choose a CSV file
        </Button>
      </div>
      <input
        ref={file}
        type="file"
        accept=".csv,.tsv,.txt,text/csv"
        aria-label={`CSV file with ${name}`}
        hidden
        onChange={(e) => {
          open(e.target.files?.[0])
          e.target.value = '' // so that choosing the same file again counts as a change
        }}
      />
      <Textarea
        id={t.field}
        rows={rows}
        value={value}
        readOnly={busy}
        onChange={(e) => onChange(e.target.value)}
        placeholder={t.placeholder}
        spellCheck={false}
        wrap="off"
        aria-invalid={invalid}
        aria-describedby={invalid ? 'input-error' : undefined}
        className="resize-y font-mono text-[0.8125rem] leading-relaxed"
      />
    </div>
  )
}
