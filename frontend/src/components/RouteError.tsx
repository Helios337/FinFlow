import { AlertOctagon } from 'lucide-react'
import { isRouteErrorResponse, Link, useRouteError } from 'react-router'
import { Button } from './ui'

/** Shown in place of a page that threw, keeping the sidebar usable. */
export function RouteError() {
  const error = useRouteError()
  // A failed dynamic import usually means a new build was deployed: a reload fixes it.
  const staleBuild = error instanceof TypeError && /dynamically imported module|Importing a module script/i.test(error.message)
  const message = isRouteErrorResponse(error)
    ? `${error.status} ${error.statusText}`
    : error instanceof Error
      ? error.message
      : 'Unknown error'
  if (import.meta.env.DEV) console.error(error)
  return (
    <div role="alert" className="mx-auto mt-16 max-w-md text-center">
      <AlertOctagon className="mx-auto size-8 text-critical-ink" aria-hidden />
      <h1 className="mt-3 text-lg font-semibold text-ink">
        {staleBuild ? 'FinFlow was updated' : 'This page hit an error'}
      </h1>
      <p className="mt-1 text-sm text-ink-2">
        {staleBuild ? 'Reload to get the latest version.' : 'The rest of the app still works. Details:'}
      </p>
      {!staleBuild && <p className="mt-2 break-words font-mono text-xs text-ink-3">{message}</p>}
      <div className="mt-5 flex justify-center gap-2">
        <Button onClick={() => window.location.reload()}>Reload</Button>
        <Link to="/" className="inline-flex items-center rounded-lg px-3 text-sm font-medium text-accent-ink hover:underline">
          Go to overview
        </Link>
      </div>
    </div>
  )
}
