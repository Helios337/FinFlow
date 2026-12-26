import { Link } from 'react-router'
import { Card, EmptyState } from './ui'

/** Shown on a results page whose kind of data has not been submitted yet. */
export function NothingAnalyzed({ what, to }: { what: string; to: string }) {
  return (
    <Card>
      <EmptyState title={`No ${what} yet`} description={`Paste your ${what} to see results here.`} />
      <div className="-mt-6 pb-8 text-center">
        <Link to={to} className="text-sm font-medium text-accent-ink hover:underline">Add {what}</Link>
      </div>
    </Card>
  )
}
