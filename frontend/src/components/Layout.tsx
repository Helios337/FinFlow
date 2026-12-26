import { useQuery } from '@tanstack/react-query'
import {
  Bot,
  Building2,
  FileWarning,
  GitCompareArrows,
  Inbox,
  LayoutDashboard,
  Landmark,
  Menu,
  Moon,
  ShieldAlert,
  Sun,
  X,
} from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigationType } from 'react-router'
import { api } from '../lib/api'
import { useSession } from '../lib/session-context'
import type { CaseStats } from '../lib/types'
import { cn } from '../lib/cn'

const NAV = [
  { group: 'Workspace', items: [
    { to: '/', label: 'Overview', icon: LayoutDashboard, end: true },
    { to: '/cases', label: 'Exception cases', icon: Inbox, badge: 'mine' as const },
  ] },
  { group: 'Real data - City of Chicago', items: [
    { to: '/spend', label: 'Spend audit', icon: Landmark },
  ] },
  { group: 'ERP ledger - synthetic', items: [
    { to: '/reconciliation', label: 'Reconciliation', icon: GitCompareArrows },
    { to: '/controls', label: 'Controls & anomalies', icon: ShieldAlert },
    { to: '/vendors', label: 'Vendors', icon: Building2 },
  ] },
  { group: 'Assist', items: [{ to: '/copilot', label: 'AI copilot', icon: Bot }] },
]

const ROLE_LABEL = { analyst: 'Analyst', approver: 'Approver', admin: 'Admin' }

export function Layout() {
  const { user, users, switchUser, theme, toggleTheme } = useSession()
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
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-line bg-surface px-4 lg:hidden">
        <button
          onClick={() => setNavOpen(true)}
          aria-label="Open navigation"
          aria-expanded={navOpen}
          aria-controls="app-sidebar"
          className="grid size-9 place-items-center rounded-lg text-ink-2 hover:bg-surface-2 hover:text-ink"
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
          'fixed inset-y-0 left-0 z-40 flex w-64 shrink-0 flex-col border-r border-line bg-surface transition-[transform,visibility]',
          'lg:visible lg:static lg:translate-x-0',
          // Invisible, not only off-screen: the keyboard must not walk through it.
          navOpen ? 'translate-x-0 shadow-xl' : 'invisible -translate-x-full',
        )}
      >
        <div className="flex h-14 items-center justify-between border-b border-line px-5">
          <Brand />
          <button
            onClick={() => setNavOpen(false)}
            aria-label="Close navigation"
            className="grid size-8 place-items-center rounded-lg text-ink-3 hover:bg-surface-2 hover:text-ink lg:hidden"
          >
            <X className="size-4" aria-hidden />
          </button>
        </div>
        <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4" aria-label="Main">
          {NAV.map((section) => (
            <div key={section.group}>
              <div className="mb-1 px-2 text-[11px] font-medium uppercase tracking-wide text-ink-3">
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
                          'flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm transition-colors',
                          isActive ? 'bg-accent-soft font-medium text-accent-ink' : 'text-ink-2 hover:bg-surface-2 hover:text-ink',
                        )
                      }
                    >
                      <item.icon className="size-4" aria-hidden />
                      <span className="flex-1">{item.label}</span>
                      {'badge' in item && stats && stats.mine > 0 && (
                        <span className="tabular rounded-full bg-accent px-1.5 text-[11px] font-medium text-white dark:text-canvas" title="Open cases assigned to you">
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
        <div className="border-t border-line p-3">
          <label className="mb-1 block px-1 text-[11px] font-medium uppercase tracking-wide text-ink-3" htmlFor="acting-as">
            Acting as
          </label>
          <select
            id="acting-as"
            value={user?.id ?? ''}
            onChange={(e) => switchUser(Number(e.target.value))}
            className="h-9 w-full rounded-lg border border-line-strong bg-surface px-2 text-sm text-ink"
          >
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.full_name} - {ROLE_LABEL[u.role]}
              </option>
            ))}
          </select>
          <p className="mt-1.5 px-1 text-[11px] leading-snug text-ink-3">
            Demo identity for role checks. Not authentication.
          </p>
          <button
            onClick={toggleTheme}
            className="mt-2 flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-ink-2 hover:bg-surface-2 hover:text-ink"
          >
            {theme === 'dark' ? <Sun className="size-4" /> : <Moon className="size-4" />}
            {theme === 'dark' ? 'Light mode' : 'Dark mode'}
          </button>
        </div>
      </aside>
      <main
        ref={main}
        onScroll={(e) => scrolled.current.set(pathname, e.currentTarget.scrollTop)}
        className="min-w-0 flex-1 overflow-y-auto"
      >
        <div className="mx-auto max-w-[1400px] px-4 py-6 sm:px-6 lg:px-8 lg:py-7">
          <Outlet />
        </div>
      </main>
    </div>
  )
}

function Brand() {
  return (
    <div className="flex items-center gap-2.5">
      <div className="grid size-7 place-items-center rounded-lg bg-accent text-white dark:text-canvas">
        <FileWarning className="size-4" aria-hidden />
      </div>
      <div>
        <div className="text-sm font-semibold leading-tight">FinFlow</div>
        <div className="text-[11px] leading-tight text-ink-3">Exception management</div>
      </div>
    </div>
  )
}
