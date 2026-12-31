import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Link, RouterProvider, createMemoryRouter } from 'react-router'
import { CopilotPage } from './Copilot'

afterEach(() => {
  screen.queryByRole('button', { name: 'Clear conversation' })?.click()
  cleanup()
  vi.unstubAllGlobals()
})

it('sends earlier AI answers with a follow-up question, but no built-in ones', async () => {
  const sent: { question: string; history: unknown }[] = []
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (url === '/api/ai/questions') return new Response(JSON.stringify({ limit: 15, left: null }))
    const body = JSON.parse(init.body as string)
    sent.push(body)
    const mode = body.question === 'First' ? 'rule_based' : 'llm'
    return new Response(JSON.stringify({ question: body.question, sql: null, columns: [], rows: [], explanation: `Answer to ${body.question}`, error: null, mode }))
  })
  render(<QueryClientProvider client={new QueryClient()}><CopilotPage /></QueryClientProvider>)
  for (const question of ['First', 'Second', 'Third']) {
    fireEvent.change(screen.getByRole('textbox'), { target: { value: question } })
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }))
    // The question stays on screen while the answer is on its way.
    await screen.findByText(question)
    await screen.findByText(`Answer to ${question}`)
  }
  expect(sent.map((s) => s.history)).toEqual([[], [], [{ question: 'Second', answer: 'Answer to Second' }]])
})

it('counts down the questions and closes the box after the last one', async () => {
  let left = 1
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal('fetch', async (url: string) => {
    if (url === '/api/ai/questions') return new Response(JSON.stringify({ limit: 15, left }))
    left = 0
    return new Response(JSON.stringify({ question: 'Last one', sql: null, columns: [], rows: [], explanation: 'The answer', error: null, mode: 'llm' }))
  })
  render(<QueryClientProvider client={new QueryClient()}><CopilotPage /></QueryClientProvider>)
  await screen.findByText('1 of 15 questions left')
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Last one' } })
  fireEvent.click(screen.getByRole('button', { name: 'Ask' }))
  await screen.findByText(/You have used all 15 of your questions/)
  // The last answer stays readable.
  expect(screen.getByText('The answer')).toBeTruthy()
  expect(screen.queryByRole('textbox')).toBeNull()
})
it('keeps the conversation when navigating away before an answer arrives', async () => {
  let resolveAnswer!: (response: Response) => void
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal('fetch', async (url: string) => {
    if (url === '/api/ai/questions') return new Response(JSON.stringify({ limit: 15, left: 14 }))
    return new Promise<Response>((resolve) => {
      resolveAnswer = resolve
    })
  })

  const router = createMemoryRouter(
    [
      {
        path: '/copilot',
        element: (
          <>
            <Link to="/other">Go elsewhere</Link>
            <CopilotPage />
          </>
        ),
      },
      {
        path: '/other',
        element: (
          <>
            <p>Other page</p>
            <Link to="/copilot">Back to copilot</Link>
          </>
        ),
      },
    ],
    { initialEntries: ['/copilot'] },
  )

  render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Top vendors' } })
  fireEvent.click(screen.getByRole('button', { name: 'Ask' }))
  fireEvent.click(screen.getByRole('link', { name: 'Go elsewhere' }))
  await screen.findByText('Other page')
  resolveAnswer(new Response(JSON.stringify({
    question: 'Top vendors',
    sql: null,
    columns: [],
    rows: [],
    explanation: 'Acme Corp is #1',
    error: null,
    mode: 'llm',
  })))
  fireEvent.click(screen.getByRole('link', { name: 'Back to copilot' }))
  await screen.findByText('Acme Corp is #1')
})

it('clears the conversation on demand', async () => {
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal('fetch', async (url: string) => {
    if (url === '/api/ai/questions') return new Response(JSON.stringify({ limit: 15, left: 14 }))
    return new Response(JSON.stringify({
      question: 'Top vendors',
      sql: null,
      columns: [],
      rows: [],
      explanation: 'Acme Corp is #1',
      error: null,
      mode: 'llm',
    }))
  })

  render(<QueryClientProvider client={new QueryClient()}><CopilotPage /></QueryClientProvider>)
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Top vendors' } })
  fireEvent.click(screen.getByRole('button', { name: 'Ask' }))
  await screen.findByText('Acme Corp is #1')
  fireEvent.click(screen.getByRole('button', { name: 'Clear conversation' }))
  await waitFor(() => expect(screen.queryByText('Acme Corp is #1')).toBeNull())
})
