import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Bot, CornerDownRight, Send, UserRound } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Badge, Button, Card, PageHeader, Textarea } from '../components/ui'
import { api } from '../lib/api'
import type { AIAnswer, AIQuestionsLeft, AITurn } from '../lib/types'
import { columnFormats, columnLabel, formatCell } from '../lib/result-format'

const SUGGESTIONS = [
  'Which vendors have the most duplicate payments?',
  'Top vendors by spend',
  'Show spend by department',
  'How many invoices are there by status?',
  'How many open cases are there by status?',
  'How many controls failed?',
]

/** The last answers of the model, so it understands a follow-up like "and last year?". */
const recentTurns = (history: AIAnswer[]): AITurn[] =>
  history
    .filter((a) => a.mode === 'llm' && a.explanation)
    .slice(-6)
    .map((a) => ({ question: a.question, answer: a.explanation!.slice(0, 4000) }))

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
                <td key={c} className={`px-3 py-1.5 ${formats[c].numeric ? 'tabular text-right' : ''} ${formatCell(r[c], formats[c]).length <= 24 ? 'whitespace-nowrap' : ''}`}>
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

function Question({ text }: { text: string }) {
  return (
    <div className="flex gap-3">
      <span className="grid size-7 shrink-0 place-items-center rounded-md bg-surface-2 text-ink-3"><UserRound className="size-4" aria-hidden /></span>
      <div className="min-w-0 break-words pt-1 text-sm font-medium text-ink">{text}</div>
    </div>
  )
}

const conversationQueryKey = ['copilot-conversation'] as const

export function CopilotPage() {
  const queryClient = useQueryClient()
  const conversation = useQuery({
    queryKey: conversationQueryKey,
    queryFn: async () => [] as AIAnswer[],
    initialData: [],
    staleTime: Infinity,
  })
  const history = conversation.data
  const [question, setQuestion] = useState('')
  const end = useRef<HTMLDivElement>(null)
  const questions = useQuery({ queryKey: ['ai-questions'], queryFn: () => api.get<AIQuestionsLeft>('/ai/questions') })
  const left = questions.data?.left ?? null
  const usedUp = left === 0
  const updateHistory = (next: AIAnswer[] | ((prev: AIAnswer[]) => AIAnswer[])) => {
    queryClient.setQueryData<AIAnswer[]>(conversationQueryKey, (current) => {
      const prev = current ?? []
      const resolved = typeof next === 'function' ? next(prev) : next
      return resolved
    })
  }

  const ask = useMutation({
    mutationFn: (q: string) => api.post<AIAnswer>('/ai/ask', { question: q, history: recentTurns(history) }),
    onSuccess: (a) => updateHistory((h) => [...h, a]),
    onSettled: () => questions.refetch(),
  })
  useEffect(() => {
    // Block body: scrollIntoView may return a Promise, which React would treat as a cleanup.
    end.current?.scrollIntoView({ behavior: 'smooth' })
  }, [history.length, ask.isPending])
  const submit = (q: string) => {
    if (q.trim().length < 3 || ask.isPending || usedUp) return
    ask.mutate(q.trim())
    setQuestion('')
  }

  return (
    <>
      <PageHeader
        title="AI copilot"
        description="Ask about the payments, invoices and cases you analyzed. It reads your data but cannot change it."
        actions={
          history.length > 0 && (
            <Button type="button" variant="secondary" size="sm" onClick={() => updateHistory([])} disabled={ask.isPending}>
              Clear conversation
            </Button>
          )
        }
      />
      <Card bodyClassName="p-0">
        <div className="min-h-[420px] space-y-7 p-5 sm:p-6">
          {history.length === 0 && !ask.isPending && !usedUp && (
            <div className="max-w-2xl">
              <h2 className="text-[0.9375rem] font-semibold text-ink">Try one of these questions</h2>
              <p className="mt-1 text-sm text-ink-3">Or type your own below, in your own words.</p>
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
              <Question text={a.question} />
              <div className="flex gap-3">
                <span className="grid size-7 shrink-0 place-items-center rounded-md bg-ink text-canvas"><Bot className="size-4" aria-hidden /></span>
                <div className="min-w-0 flex-1 space-y-3">
                  <Badge tone={a.mode === 'llm' ? 'accent' : 'neutral'}>{a.mode === 'llm' ? 'AI answer' : 'Built-in answer'}</Badge>
                  {a.error && <p className="text-xs text-ink-3">{a.error}</p>}
                  {a.explanation && <p className="max-w-3xl whitespace-pre-line text-sm leading-relaxed text-ink">{a.explanation}</p>}
                  {a.rows.length > 0 && <AnswerTable answer={a} />}
                  {a.mode === 'llm' && a.sql && (
                    <details className="text-xs text-ink-3">
                      <summary className="w-fit cursor-pointer hover:text-ink">How this was looked up</summary>
                      <pre className="mt-2 overflow-x-auto rounded-md bg-surface-2 p-3 leading-relaxed text-ink-2">{a.sql}</pre>
                    </details>
                  )}
                </div>
              </div>
            </div>
          ))}
          {(ask.isPending || ask.error) && <Question text={ask.variables ?? ''} />}
          {ask.isPending && <div role="status" className="flex items-center gap-3 text-sm text-ink-3"><Bot className="size-4 animate-pulse" aria-hidden /> Reading your data...</div>}
          {ask.error && !usedUp && <p className="text-sm text-critical-ink">{(ask.error as Error).message}</p>}
          {usedUp && !ask.isPending && (
            <p role="status" className="text-sm text-ink-2">You have used all {questions.data?.limit} of your questions. Your results stay available on the other pages.</p>
          )}
          <div ref={end} />
        </div>
        {!usedUp && <form className="flex items-end gap-2 border-t border-line p-4" onSubmit={(e) => {
          e.preventDefault()
          submit(question)
        }}>
          <Textarea
            rows={1}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                submit(question)
              }
            }}
            placeholder="Ask about your data..."
            aria-label="Question"
            className="resize-none"
          />
          <Button type="submit" variant="primary" disabled={question.trim().length < 3} loading={ask.isPending}><Send className="size-4" aria-hidden /> Ask</Button>
        </form>}
        <div className="flex flex-col gap-x-6 gap-y-1 border-t border-line px-4 py-3 text-xs text-ink-3 sm:flex-row sm:justify-between">
          <p>AI can make mistakes, so check important figures. Your question and the data needed to answer it are sent to the AI provider.</p>
          {left !== null && !usedUp && <p className="shrink-0 font-medium text-ink-2">{left} of {questions.data?.limit} questions left</p>}
        </div>
      </Card>
    </>
  )
}
