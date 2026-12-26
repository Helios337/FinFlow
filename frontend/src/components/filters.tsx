import { Search } from 'lucide-react'
import { Input } from './ui'

export function SearchInput({
  value,
  onChange,
  placeholder,
  className = 'w-full sm:w-80',
}: {
  value: string
  onChange: (v: string) => void
  placeholder: string
  className?: string
}) {
  return (
    <div className="relative max-w-full max-sm:w-full">
      <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-ink-3" aria-hidden />
      <Input
        type="search"
        aria-label={placeholder}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`${className} pl-8`}
      />
    </div>
  )
}
