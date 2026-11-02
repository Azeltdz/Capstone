import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";

export default function Pagination({ page, pageCount, total, pageSize, pageSizes = [10, 25, 50], onPage, onPageSize }) {
  if (total === 0) return null;
  const start = (page - 1) * pageSize + 1;
  const end = Math.min(page * pageSize, total);
  const atStart = page <= 1;
  const atEnd = page >= pageCount;

  return (
    <nav className="pager" aria-label="Pagination">
      <div className="pager__info">
        <p className="pager__range">
          Showing {start}–{end} of {total.toLocaleString()}
        </p>
        <label className="pager__size">
          <select
            className="pager__select"
            value={pageSize}
            onChange={(e) => onPageSize(Number(e.target.value))}
          >
            {pageSizes.map((n) => (
              <option key={n} value={n}>{n} / page</option>
            ))}
          </select>
        </label>
      </div>

      <div className="pager__controls">
        <button type="button" className="pager__btn" disabled={atStart} onClick={() => onPage(1)} aria-label="First page">
          <ChevronsLeft size={18} aria-hidden="true" />
          <span className="pager__label">First</span>
        </button>
        <button type="button" className="pager__btn" disabled={atStart} onClick={() => onPage(page - 1)} aria-label="Previous page">
          <ChevronLeft size={18} aria-hidden="true" />
          <span className="pager__label">Prev</span>
        </button>

        <span className="pager__status" aria-live="polite">Page {page} of {pageCount}</span>

        <button type="button" className="pager__btn" disabled={atEnd} onClick={() => onPage(page + 1)} aria-label="Next page">
          <span className="pager__label">Next</span>
          <ChevronRight size={18} aria-hidden="true" />
        </button>
        <button type="button" className="pager__btn" disabled={atEnd} onClick={() => onPage(pageCount)} aria-label="Last page">
          <span className="pager__label">Last</span>
          <ChevronsRight size={18} aria-hidden="true" />
        </button>
      </div>
    </nav>
  );
}