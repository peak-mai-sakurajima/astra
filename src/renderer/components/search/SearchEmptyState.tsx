interface SearchEmptyStateProps {
  subject: string
  query: string
  fields: string
  onClear: () => void
  className?: string
}

export default function SearchEmptyState({
  subject,
  query,
  fields,
  onClear,
  className = ''
}: SearchEmptyStateProps) {
  return (
    <div className={`search-empty-state ${className}`.trim()} role="status" aria-live="polite">
      <div className="search-empty-icon-wrapper" aria-hidden="true">
        <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="11" cy="11" r="8" />
          <line x1="21" y1="21" x2="16.65" y2="16.65" />
          <line x1="8" y1="11" x2="14" y2="11" />
        </svg>
      </div>
      <h3 className="search-empty-title">
        No {subject} found
      </h3>
      <p className="search-empty-message">
        We could not find any results matching &ldquo;{query.trim()}&rdquo;.
      </p>
      <p className="search-empty-hint">
        Searched {fields}. Check for spelling errors or try fewer keywords.
      </p>
      <button type="button" className="search-empty-clear-btn" onClick={onClear}>
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <line x1="18" y1="6" x2="6" y2="18" />
          <line x1="6" y1="6" x2="18" y2="18" />
        </svg>
        <span>Clear Search</span>
      </button>
    </div>
  )
}
