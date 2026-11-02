const FILTERS = [
  { key: "all", label: "All" },
  { key: "unpaid", label: "Unpaid", swatch: "unpaid" },
  { key: "paid", label: "Paid", swatch: "paid" },
  { key: "free", label: "Available", swatch: "free" },
];

export default function TableLegend({ counts, active, onChange }) {
  if (!onChange) {
    return (
      <ul className="tt-legend" aria-label="Table colours">
        <li><span className="tt-swatch tt-swatch--free" aria-hidden="true" /> Available</li>
        <li><span className="tt-swatch tt-swatch--unpaid" aria-hidden="true" /> Seated, unpaid</li>
        <li><span className="tt-swatch tt-swatch--paid" aria-hidden="true" /> Seated, paid</li>
      </ul>
    );
  }

  return (
    <div className="tt-filters" role="group" aria-label="Filter tables">
      {FILTERS.map((f) => (
        <button
          key={f.key}
          type="button"
          className="tt-filter"
          aria-pressed={active === f.key}
          onClick={() => onChange(f.key)}
        >
          {f.swatch && <span className={`tt-swatch tt-swatch--${f.swatch}`} aria-hidden="true" />}
          {f.label}
          <span className="tt-filter-count">{counts?.[f.key] ?? 0}</span>
        </button>
      ))}
    </div>
  );
}