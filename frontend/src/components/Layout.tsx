import { keepPreviousData, useQuery } from '@tanstack/react-query'
import {
  Bot,
  Building2,
  FileSearch,
  GitCompareArrows,
  Inbox,
  LayoutDashboard,
  Menu,
  Moon,
  Plus,
  Sun,
  X,
} from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { NavLink, Outlet, useLocation, useNavigationType } from 'react-router'
import { api } from '../lib/api'
import { useSession } from '../lib/session-context'
import type { CaseStats, Overview } from '../lib/types'
import { cn } from '../lib/cn'
import { AnalyzePage } from '../pages/Analyze'
import { ErrorState, Skeleton } from './ui'

const NAV = [
  { group: 'Results', items: [
    { to: '/', label: 'Overview', icon: LayoutDashboard, end: true },
    { to: '/cases', label: 'Exception cases', icon: Inbox, badge: 'mine' as const },
    { to: '/spend', label: 'Spend audit', icon: FileSearch },
    { to: '/reconciliation', label: 'Reconciliation', icon: GitCompareArrows },
    { to: '/vendors', label: 'Vendors', icon: Building2 },
    { to: '/copilot', label: 'AI copilot', icon: Bot },
  ] },
  { group: 'Data', items: [{ to: '/analyze', label: 'Analyze new data', icon: Plus }] },
]

const ROLE_LABEL = { analyst: 'Analyst', approver: 'Approver', admin: 'Admin' }

/** Until the user has analyzed something, every address leads to the input. */
export function Layout() {
  const { user } = useSession()
  const { data, error } = useQuery({
    queryKey: ['overview', user?.id],
    queryFn: () => api.get<Overview>('/overview'),
    // Switching the acting user must not take the page away while this reloads.
    placeholderData: keepPreviousData,
  })
  if (data && (data.spend.payments > 0 || data.reconciliation.length > 0)) return <AppShell />
  return (
    <PlainShell>
      {data ? <AnalyzePage replaces={false} /> : error ? <ErrorState error={error} /> : <Skeleton className="h-96" />}
    </PlainShell>
  )
}

/** The frame of the pages that stand before or outside the results. */
export function PlainShell({ children }: { children: ReactNode }) {
  return (
    <div className="h-full overflow-y-auto">
      <header className="mx-auto flex max-w-4xl items-center justify-between px-4 pt-5 sm:px-6">
        <Brand />
        <ThemeToggle />
      </header>
      <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6 lg:py-10">{children}</main>
    </div>
  )
}

function ThemeToggle({ className }: { className?: string }) {
  const { theme, toggleTheme } = useSession()
  return (
    <button onClick={toggleTheme} className={cn('flex items-center gap-2 rounded-md px-1 py-1.5 text-sm text-ink-2 hover:text-ink', className)}>
      {theme === 'dark' ? <Sun className="size-4" aria-hidden /> : <Moon className="size-4" aria-hidden />}
      {theme === 'dark' ? 'Light mode' : 'Dark mode'}
    </button>
  )
}

function AppShell() {
  const { user, users, switchUser } = useSession()
  const { data: stats } = useQuery({
    queryKey: ['cases', 'stats', user?.id],
    queryFn: () => api.get<CaseStats>('/cases/stats'),
    enabled: !!user,
  })

  // Below lg the sidebar is a drawer; close it on every navigation, also to the
  // page that is already open (the key changes even when the path does not).
  const [navOpen, setNavOpen] = useState(false)
  const { key, pathname } = useLocation()
  const [lastKey, setLastKey] = useState(key)
  if (key !== lastKey) {
    setLastKey(key)
    setNavOpen(false)
  }
  // The page scrolls inside <main>, whose position the browser does not manage:
  // a new page starts at the top, and "back" returns to where the user was.
  const main = useRef<HTMLElement>(null)
  const scrolled = useRef(new Map<string, number>())
  const isBack = useNavigationType() === 'POP'
  useLayoutEffect(() => {
    main.current!.scrollTop = isBack ? (scrolled.current.get(pathname) ?? 0) : 0
    // Only another page moves the view; a new filter or sorting does not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname])
  useEffect(() => {
    if (!navOpen) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setNavOpen(false)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [navOpen])

  return (
    <div className="flex h-full flex-col lg:flex-row">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-line bg-canvas px-4 lg:hidden">
        <button
          onClick={() => setNavOpen(true)}
          aria-label="Open navigation"
          aria-expanded={navOpen}
          aria-controls="app-sidebar"
          className="grid size-9 place-items-center rounded-md text-ink-2 hover:bg-surface-2 hover:text-ink"
        >
          <Menu className="size-5" aria-hidden />
        </button>
        <Brand />
      </header>
      {navOpen && (
        <div className="fixed inset-0 z-30 bg-black/40 lg:hidden" onClick={() => setNavOpen(false)} aria-hidden />
      )}
      <aside
        id="app-sidebar"
        className={cn(
          'fixed inset-y-0 left-0 z-40 flex w-64 shrink-0 flex-col border-r border-line bg-canvas transition-[transform,visibility]',
          'lg:visible lg:static lg:translate-x-0',
          // Invisible, not only off-screen: the keyboard must not walk through it.
          navOpen ? 'translate-x-0 shadow-xl' : 'invisible -translate-x-full',
        )}
      >
        <div className="flex h-16 items-center justify-between px-5">
          <Brand />
          <button
            onClick={() => setNavOpen(false)}
            aria-label="Close navigation"
            className="grid size-8 place-items-center rounded-md text-ink-3 hover:bg-surface-2 hover:text-ink lg:hidden"
          >
            <X className="size-4" aria-hidden />
          </button>
        </div>
        <nav className="flex-1 space-y-6 overflow-y-auto px-3 pt-2 pb-4" aria-label="Main">
          {NAV.map((section) => (
            <div key={section.group}>
              <div className="mb-1.5 px-2.5 text-xs text-ink-3">
                {section.group}
              </div>
              <ul className="space-y-0.5">
                {section.items.map((item) => (
                  <li key={item.to}>
                    <NavLink
                      to={item.to}
                      end={'end' in item ? item.end : false}
                      className={({ isActive }) =>
                        cn(
                          'flex items-center gap-2.5 rounded-md px-2.5 py-[0.4375rem] text-[0.9375rem] transition-colors',
                          isActive
                            ? 'bg-surface font-medium text-ink shadow-[0_0_0_1px_var(--color-line)]'
                            : 'text-ink-2 hover:bg-ink/[0.04] hover:text-ink',
                        )
                      }
                    >
                      <item.icon className="size-4 shrink-0 opacity-80" aria-hidden />
                      <span className="flex-1">{item.label}</span>
                      {'badge' in item && stats && stats.mine > 0 && (
                        <span className="tabular min-w-5 rounded bg-ink px-1 text-center text-[0.6875rem] font-semibold leading-[1.125rem] text-canvas" title="Open cases assigned to you">
                          {stats.mine}
                        </span>
                      )}
                    </NavLink>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
        <div className="border-t border-line px-3 pt-3 pb-4">
          <label className="mb-1.5 block px-1 text-xs text-ink-3" htmlFor="acting-as">
            Acting as
          </label>
          <select
            id="acting-as"
            value={user?.id ?? ''}
            onChange={(e) => switchUser(Number(e.target.value))}
            className="h-9 w-full rounded-md border border-line-strong bg-surface px-2 text-sm text-ink"
          >
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.full_name} - {ROLE_LABEL[u.role]}
              </option>
            ))}
          </select>
          <p className="mt-1.5 px-1 text-xs leading-snug text-ink-3">
            Switch person to approve what someone else proposed.
          </p>
          <ThemeToggle className="mt-2 w-full" />
        </div>
      </aside>
      <main
        ref={main}
        onScroll={(e) => scrolled.current.set(pathname, e.currentTarget.scrollTop)}
        className="min-w-0 flex-1 overflow-y-auto"
      >
        <div className="mx-auto max-w-[1360px] px-4 py-6 sm:px-6 lg:px-10 lg:py-9">
          <Outlet />
        </div>
      </main>
    </div>
  )
}

function Brand() {
  return (
    <div className="flex items-center gap-2.5 leading-tight">
      <img src="/favicon.svg" alt="" className="size-8" />
      <div>
        <div className="title text-[1.0625rem] text-ink">FinFlow</div>
        <div className="text-xs text-ink-3">Exception management</div>
      </div>
    </div>
  )
}
