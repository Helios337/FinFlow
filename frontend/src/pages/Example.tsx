import { useQuery } from '@tanstack/react-query'
import { Copy, Download } from 'lucide-react'
import { useRef, useState, type ReactNode } from 'react'
import { useParams } from 'react-router'
import { PlainShell } from '../components/Layout'
import { Button, Card, ErrorState, PageHeader, Skeleton, Textarea } from '../components/ui'
import { num } from '../lib/format'
import { NotFound } from './NotFound'

const SOURCE_URL = 'https://catalog.data.gov/dataset/payments'
const MADE_UP = 'made-up'

/** `noun` names the data and the box it goes into. */
const EXAMPLES: Record<string, { noun: string; kind: string; source?: ReactNode }> = {
  payments: {
    noun: 'payments',
    kind: 'real',
    source: (
      <>
        {' '}from the{' '}
        <a href={SOURCE_URL} target="_blank" rel="noreferrer" className="font-medium text-accent-ink hover:underline">City of Chicago open data</a>
      </>
    ),
  },
  invoices: { noun: 'invoices', kind: MADE_UP },
  'invoice-payments': { noun: 'payments', kind: MADE_UP, source: ' for the example invoices' },
  'bank-transactions': { noun: 'bank transactions', kind: MADE_UP, source: ' for the example payments' },
}

/** Data to copy by hand into the input. It opens in its own tab and changes nothing in the app. */
export function ExamplePage() {
  const { name = 'payments' } = useParams()
  const example = EXAMPLES[name]
  const file = `/example-${name}.csv`
  const box = useRef<HTMLTextAreaElement>(null)
  const [message, setMessage] = useState('')
  const { data, error } = useQuery({
    queryKey: ['example', name],
    enabled: !!example,
    queryFn: async () => {
      const res = await fetch(file)
      if (!res.ok) throw new Error('The example could not be loaded. Reload the page to try again.')
      return res.text()
    },
  })
  const copy = async () => {
    box.current?.select()
    try {
      await navigator.clipboard.writeText(data!)
      setMessage(`Copied. Go back to the FinFlow tab and paste it under ${example.noun[0].toUpperCase()}${example.noun.slice(1)}.`)
    } catch {
      // Browsers allow this only over HTTPS and may refuse it; the text is selected already.
      setMessage('The text is selected. Press Ctrl+C, or Cmd+C on a Mac, to copy it.')
    }
  }
  if (!example) return <PlainShell><NotFound /></PlainShell>
  return (
    <PlainShell>
      <PageHeader
        title={`Example ${example.noun}`}
        description={
          <>
            {data ? num(data.trim().split('\n').length - 1) : 'Some'} {example.kind} {example.noun}{example.source}. Copy them all, then paste them into FinFlow.
          </>
        }
      />
      {error ? (
        <ErrorState error={error} />
      ) : !data ? (
        <Skeleton className="h-96" />
      ) : (
        <Card>
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <Button variant="primary" onClick={copy}><Copy className="size-4" aria-hidden /> Copy all</Button>
            <a
              href={file}
              download
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-line-strong bg-surface px-3.5 text-sm font-medium text-ink transition-colors hover:bg-surface-2"
            >
              <Download className="size-4" aria-hidden /> Download CSV
            </a>
            <span role="status" className="text-sm text-ink-2">{message}</span>
          </div>
          <Textarea ref={box} readOnly rows={22} value={data} wrap="off" aria-label={`Example ${example.noun}`} className="resize-y font-mono text-[0.8125rem] leading-relaxed" />
        </Card>
      )}
    </PlainShell>
  )
}
