import { createContext, useContext } from 'react'
import type { User } from './types'

export interface Session {
  user: User | null
  users: User[]
  switchUser: (id: number) => void
  theme: 'light' | 'dark'
  toggleTheme: () => void
}

export const SessionContext = createContext<Session | null>(null)

export function useSession() {
  const ctx = useContext(SessionContext)
  if (!ctx) throw new Error('useSession must be used inside SessionProvider')
  return ctx
}
