export function DataTableSkeleton({ rows = 5, cols = 4 }) {
  return (
    <div className="space-y-2" aria-hidden="true">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex gap-4 rounded-lg border border-border bg-card p-4">
          {Array.from({ length: cols }).map((_, j) => (
            <div key={j} className="h-4 flex-1 animate-pulse rounded-sm bg-muted" />
          ))}
        </div>
      ))}
    </div>
  )
}
