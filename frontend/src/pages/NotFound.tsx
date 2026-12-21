import { Link } from 'react-router'
import { EmptyState } from '../components/ui'

export function NotFound() {
  return (
    <div className="pt-16">
      <EmptyState title="Page not found" description="The page you are looking for does not exist." />
      <div className="text-center"><Link to="/" className="text-sm text-accent-ink hover:underline">Back to overview</Link></div>
    </div>
  )
}
