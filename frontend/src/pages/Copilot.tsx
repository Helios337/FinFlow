import { useMutation } from '@tanstack/react-query'
import { Bot, CornerDownRight, Send, UserRound } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Badge, Button, Card, PageHeader, Textarea } from '../components/ui'
import { api } from '../lib/api'
import type { AIAnswer } from '../lib/types'
import { columnFormats, columnLabel, formatCell } from '../lib/result-format'

const SUGGESTIONS = [
  'Which vendors have the most duplicate payments in Chicago spend?',
  'Show spend by department in Chicago',
  'How many open cases are there by status?',
  'Top vendors by outstanding payables',
  'What is the reconciliation match rate?',
  'Anomalies by type',
]

function AnswerTable({ answer }: { answer: AIAnswer }) {
  const formats = columnFormats(answer.columns, answer.rows)
  return (
    // Short answers show in full; long ones scroll inside the card.
    <div className={`overflow-auto rounded-md border border-line ${answer.rows.length > 20 ? 'max-h-[32rem]' : ''}`}>
      <table className="w-full text-sm">
        <thead className="sticky top-0 bg-surface shadow-[0_1px_0_var(--color-line)]">
          <tr>
            {answer.columns.map((c) => (
              <th key={c} scope="col" className={`whitespace-nowrap px-3 py-2 text-[0.8125rem] font-medium text-ink-3 ${formats[c].numeric ? 'text-right' : 'text-left'}`}>
                {columnLabel(c)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {answer.rows.map((r, j) => (
            <tr key={j} className="border-t border-line">
              {answer.columns.map((c) => (
                <td key={c} className={`px-3 py-1.5 ${formats[c].numeric ? 'tabular whitespace-nowrap text-right' : ''}`}>
                  {formatCell(r[c], formats[c])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function CopilotPage() {
  const [history, setHistory] = useState<AIAnswer[]>([])
  const [question, setQuestion] = useState('')
  const end = useRef<HTMLDivElement>(null)
  const ask = useMutation({
    mutationFn: (q: string) => api.post<AIAnswer>('/ai/ask', { question: q }),
    onSuccess: (a) => setHistory((h) => [...h, a]),
  })
  useEffect(() => {
    // Block body: scrollIntoView may return a Promise, which React would treat as a cleanup.
    end.current?.scrollIntoView({ behavior: 'smooth' })
  }, [history.length, ask.isPending])
  const submit = (q: string) => {
    if (q.trim().length < 3 || ask.isPending) return
    ask.mutate(q.trim())
    setQuestion('')
  }
  return (
    <>
      <PageHeader
        title="AI copilot"
        description="Ask questions in plain English. Answers come from read-only SQL against the FinFlow database, so the copilot cannot change data and does not invent numbers."
      />
      <Card bodyClassName="p-0">
        <div className="min-h-[420px] space-y-7 p-5 sm:p-6">
          {history.length === 0 && !ask.isPending && (
            <div className="max-w-2xl">
              <h2 className="text-[0.9375rem] font-semibold text-ink">Try one of these questions</h2>
              <p className="mt-1 text-sm text-ink-3">Or type your own below. Each answer shows the query it ran.</p>
              <ul className="mt-4 border-t border-line">
                {SUGGESTIONS.map((s) => (
                  <li key={s} className="border-b border-line">
                    <button onClick={() => submit(s)} className="group flex w-full items-center gap-2.5 px-1 py-2.5 text-left text-sm text-ink-2 transition-colors hover:text-ink">
                      <CornerDownRight className="size-3.5 shrink-0 text-ink-3 group-hover:text-ink" aria-hidden />
                      {s}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {history.map((a, i) => (
            <div key={i} className="space-y-3">
              <div className="flex gap-3">
                <span className="grid size-7 shrink-0 place-items-center rounded-md bg-surface-2 text-ink-3"><UserRound className="size-4" aria-hidden /></span>
                <div className="pt-1 text-sm font-medium text-ink">{a.question}</div>
              </div>
              <div className="flex gap-3">
                <span className="grid size-7 shrink-0 place-items-center rounded-md bg-ink text-canvas"><Bot className="size-4" aria-hidden /></span>
                <div className="min-w-0 flex-1 space-y-3">
                  <div className="flex items-center gap-2">
                    <Badge tone={a.mode === 'llm' ? 'accent' : 'neutral'}>{a.mode === 'llm' ? 'AI-generated SQL' : 'Built-in query'}</Badge>
                    {a.error && <Badge tone="serious">{a.error.startsWith('Guardrail') ? 'Blocked by guardrail' : 'Fallback used'}</Badge>}
                  </div>
                  {a.explanation && <p className="text-sm text-ink">{a.explanation}</p>}
                  {a.error && <p className="text-xs text-ink-3">{a.error}</p>}
                  {a.sql && a.sql !== '<rule-based>' && <pre className="overflow-x-auto rounded-md bg-surface-2 p-3 text-xs leading-relaxed text-ink-2">{a.sql}</pre>}
                  {a.rows.length > 0 && <AnswerTable answer={a} />}
                </div>
              </div>
            </div>
          ))}
          {ask.isPending && <div role="status" className="flex items-center gap-3 text-sm text-ink-3"><Bot className="size-4 animate-pulse" aria-hidden /> Querying the database...</div>}
          {ask.error && <p className="text-sm text-critical-ink">{(ask.error as Error).message}</p>}
          <div ref={end} />
        </div>
        <form className="flex items-end gap-2 border-t border-line p-4" onSubmit={(e) => { e.preventDefault(); submit(question) }}>
          <Textarea
            rows={1}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(question) } }}
            placeholder="Ask about spend, cases, reconciliation..."
            aria-label="Question"
            className="resize-none"
          />
          <Button type="submit" variant="primary" disabled={question.trim().length < 3} loading={ask.isPending}><Send className="size-4" aria-hidden /> Ask</Button>
        </form>
      </Card>
    </>
  )
}
