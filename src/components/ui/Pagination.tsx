/** Count and Previous / Next buttons under a long list (same look on rider and staff pages) */
export default function Pagination({
  firstIndex,
  shown,
  total,
  currentPage,
  totalPages,
  onPage,
  noun = 'items',
  className = '',
}: {
  firstIndex: number;
  shown: number;
  total: number;
  currentPage: number;
  totalPages: number;
  onPage: (page: number) => void;
  /** Plural word for the count when the list is empty, e.g. "services" */
  noun?: string;
  className?: string;
}) {
  if (total === 0) return null;
  const btn =
    'h-9 px-4 rounded-full border border-slate-200 bg-white hover:bg-slate-50 text-xs sm:text-sm font-medium text-slate-700 transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';
  return (
    <div className={`flex items-center justify-between gap-3 text-xs sm:text-sm text-slate-500 ${className}`}>
      <span className="tabular-nums">
        {/* One page: just the count ("1 service"), no "Showing 1–1 of 1" */}
        {totalPages > 1 ? `Showing ${firstIndex + 1}–${firstIndex + shown} of ` : ''}
        {total} {total === 1 ? noun.replace(/s$/, '') : noun}
      </span>
      {totalPages > 1 && (
        <div className="flex items-center gap-2">
          <span className="hidden sm:inline tabular-nums">
            Page {currentPage} of {totalPages}
          </span>
          <button type="button" className={btn} onClick={() => onPage(currentPage - 1)} disabled={currentPage <= 1}>
            Previous
          </button>
          <button type="button" className={btn} onClick={() => onPage(currentPage + 1)} disabled={currentPage >= totalPages}>
            Next
          </button>
        </div>
      )}
    </div>
  );
}
