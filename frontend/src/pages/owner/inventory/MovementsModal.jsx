import { useState } from "react";
import { format } from "date-fns";
import { AlertTriangle, ChevronLeft, ChevronRight, History as HistoryIcon } from "lucide-react";
import Dialog from "../../../components/Dialog";
import { useMovements } from "../../../hooks/useInventory";
import { formatOrderNumber } from "../../../utils/format";

// label + chip colour for each kind of stock change
const TYPES = {
  opening: ["Opening balance", "neutral"],
  sale: ["Sale", "info"],
  restock: ["Delivery", "ok"],
  spoilage: ["Spoilage", "bad"],
  adjustment: ["Stock count", "warn"],
  transfer_out: ["Transfer out", "warn"],
  transfer_in: ["Transfer in", "ok"],
};

export default function MovementsModal({ item, onClose }) {
  const [page, setPage] = useState(1);
  const { data, isLoading, error, refetch } = useMovements(item.inventory_id, page);

  return (
    <Dialog
      title="Stock history"
      subtitle={`${item.ingredient_name}${item.branch_name ? ` · ${item.branch_name}` : ""}`}
      size="lg"
      onClose={onClose}
      footer={
        data && data.rows.length > 0 ? (
          <>
            <span className="dash-modal__foot-start inv-page">Page {page} of {data.page_count}</span>
            <button type="button" className="ui-btn" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
              <ChevronLeft size={16} aria-hidden="true" /> Newer
            </button>
            <button type="button" className="ui-btn" disabled={page >= data.page_count} onClick={() => setPage((p) => p + 1)}>
              Older <ChevronRight size={16} aria-hidden="true" />
            </button>
          </>
        ) : undefined
      }
    >
      {isLoading && (
        <div className="ui-skeleton" aria-busy="true" aria-label="Loading history">
          {Array.from({ length: 5 }, (_, i) => <div key={i} className="skeleton ui-skeleton__row" />)}
        </div>
      )}

      {error && !data && (
        <div className="ui-state ui-state--error" role="alert">
          <span className="ui-state__icon" aria-hidden="true"><AlertTriangle size={22} /></span>
          <p className="ui-state__title">Couldn't load history</p>
          <p className="ui-state__text">{error.message}</p>
          <button type="button" className="ui-btn" onClick={() => refetch()}>Try again</button>
        </div>
      )}

      {data && data.rows.length === 0 && (
        <div className="ui-state">
          <span className="ui-state__icon" aria-hidden="true"><HistoryIcon size={22} /></span>
          <p className="ui-state__title">No stock changes yet</p>
          <p className="ui-state__text">Deliveries, counts, spoilage and sales will show up here.</p>
        </div>
      )}

      {data && data.rows.length > 0 && (
        <ul className="hist-list">
          {data.rows.map((m) => {
            const [label, variant] = TYPES[m.movement_type] ?? [m.movement_type, "neutral"];
            const d = m.quantity_delta;
            const by = m.performed_by_name ?? (m.movement_type === "opening" ? "System" : null);
            const note = m.reference_type === "transaction" ? `Order ${formatOrderNumber(m.reference_id)}` : m.reason;
            return (
              <li className="hist-item" key={m.movement_id}>
                <span className={`ui-chip ui-chip--${variant}`}>{label}</span>
                <span className={`hist-delta${d > 0 ? " is-up" : d < 0 ? " is-down" : ""}`}>
                  {d > 0 ? "+" : d < 0 ? "−" : ""}{Math.abs(d)} {item.unit}
                </span>
                <span className="hist-meta">
                  {format(new Date(m.created_at), "MMM d, h:mm a")}
                  {by ? ` · ${by}` : ""}
                </span>
                <span className="hist-balance">Balance {m.quantity_after} {item.unit}</span>
                {note && <span className="hist-note">{note}</span>}
              </li>
            );
          })}
        </ul>
      )}
    </Dialog>
  );
}