import { useQuery } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import { api } from './api'
import type { WorkflowMeta } from './types'

/** Labels, resolution codes and rules of the workflow. They change only with a release. */
export function useWorkflow() {
  return useQuery({ queryKey: ['workflow'], queryFn: () => api.get<WorkflowMeta>('/workflow'), staleTime: Infinity }).data
}

/** Filter state stored in the URL query string (shareable, survives reload).
 *  Changing any filter other than `page` resets to page 1. */
export function useUrlState<T extends Record<string, string>>(defaults: T) {
  const [params, setParams] = useSearchParams()
  const state = Object.fromEntries(
    Object.entries(defaults).map(([k, v]) => [k, params.get(k) ?? v]),
  ) as T
  const update = useCallback(
    (patch: Partial<T>) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          for (const [k, v] of Object.entries(patch)) {
            if (v === undefined || v === '' || v === defaults[k]) next.delete(k)
            else next.set(k, v as string)
          }
          if (!('page' in patch)) next.delete('page')
          return next
        },
        { replace: true },
      )
    },
    // defaults is a literal at each call site; its identity does not matter
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [setParams],
  )
  return [state, update] as const
}

/** Local search text that syncs to `current` (URL state) after a 300 ms pause,
 *  and follows `current` when a menu link or the back button changes it. */
export function useDebouncedSearch(current: string, commit: (q: string) => void) {
  const [value, setValue] = useState(current)
  // Keep the latest callback without restarting the timer on every render.
  const commitRef = useRef(commit)
  useEffect(() => {
    commitRef.current = commit
  })
  const known = useRef(current)
  useEffect(() => {
    // Skip our own commit coming back: the user may have typed more since then.
    if (current === known.current) return
    known.current = current
    setValue(current)
  }, [current])
  useEffect(() => {
    if (value === current) return
    const t = setTimeout(() => {
      known.current = value
      commitRef.current(value)
    }, 300)
    return () => clearTimeout(t)
  }, [value, current])
  return [value, setValue] as const
}
