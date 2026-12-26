import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useLayoutEffect, useState, type ReactNode } from 'react'
import { api, getUserId, setUserId } from './api'
import { SessionContext } from './session-context'
import type { User } from './types'

const THEME_KEY = 'finflow.theme'

function initialTheme(): 'light' | 'dark' {
  const stored = localStorage.getItem(THEME_KEY)
  if (stored === 'light' || stored === 'dark') return stored
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient()
  const { data: users = [] } = useQuery({ queryKey: ['users'], queryFn: () => api.get<User[]>('/users') })
  const [selectedId, setSelectedId] = useState<number | null>(getUserId())
  const [theme, setTheme] = useState(initialTheme)

  // Fall back to the first user when nothing (or a stale id) is stored.
  const user = users.find((u) => u.id === selectedId) ?? users[0] ?? null

  // Layout effects run before the pages' queries start. Stored any later, the
  // first requests of a first visit would go out without a user, and a case
  // would offer that visitor no actions.
  useLayoutEffect(() => {
    if (user && getUserId() !== user.id) setUserId(user.id)
  }, [user])

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    localStorage.setItem(THEME_KEY, theme)
  }, [theme])

  const switchUser = useCallback(
    (id: number) => {
      setUserId(id)
      setSelectedId(id)
      // Permissions and "my queue" depend on the acting user.
      qc.invalidateQueries()
    },
    [qc],
  )

  return (
    <SessionContext.Provider
      value={{ user, users, switchUser, theme, toggleTheme: () => setTheme((t) => (t === 'dark' ? 'light' : 'dark')) }}
    >
      {children}
    </SessionContext.Provider>
  )
}
