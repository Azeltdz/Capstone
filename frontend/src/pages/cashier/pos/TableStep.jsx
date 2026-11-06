import { Bike, ShoppingBag } from "lucide-react";
import { useAuth } from "../../../context/AuthContext";
import { useTables } from "../../../hooks/useTables";
import TableTile from "../../../components/tables/TableTile";
import TableLegend from "../../../components/tables/TableLegend";

export default function TableStep({ onSelectTable, onSelectNoTable }) {
  const { user } = useAuth();
  const { data: tables = [], isLoading, error, refetch } = useTables(user?.branch_id);

  return (
    <div className="pos-main">
      <ol className="pos-steps" aria-label="Order steps">
        <li className="pos-steps__item is-current" aria-current="step"><span className="pos-steps__num">1</span>Table</li>
        <li className="pos-steps__item"><span className="pos-steps__num">2</span>Menu</li>
      </ol>

      <h2 className="step-label">Start a New Order</h2>
      <p className="step-sub">Tap a free table for Dine-in, or a seated table with free seats to share it. Choose Take-out or Delivery if there's no table.</p>

      <div className="start-quick" role="group" aria-label="Orders without a table">
        <button type="button" className="start-quick-btn" onClick={() => onSelectNoTable("take-out")}>
          <span className="start-quick-icon" aria-hidden="true"><ShoppingBag size={22} /></span>
          <span><strong>Take-out</strong><small>No table</small></span>
        </button>
        <button type="button" className="start-quick-btn" onClick={() => onSelectNoTable("delivery")}>
          <span className="start-quick-icon" aria-hidden="true"><Bike size={22} /></span>
          <span><strong>Delivery</strong><small>No table</small></span>
        </button>
      </div>

      <div className="start-divider"><span>Or Pick a Table for Dine-in</span></div>

      <TableLegend />

      {isLoading && <p className="loading-text">Loading tables…</p>}
      {error && !tables.length && (
        <p className="error-text">
          Couldn't load tables. {error.message}{" "}
          <button type="button" className="btn-text" onClick={() => refetch()}>Try again</button>
        </p>
      )}
      {!isLoading && !error && tables.length === 0 && (
        <p className="loading-text">No tables are set up for this branch yet. You can still take take-out and delivery orders.</p>
      )}

      <div className="tt-grid">
        {tables.map((t) => (
          <TableTile
            key={t.table_id}
            table={t}
            disabled={t.status === "occupied" && !(t.seats_left > 0)}
            onClick={() => onSelectTable({
              table_id: t.table_id, table_number: t.table_number, guest_capacity: t.guest_capacity,
              joining: t.status === "occupied", seats_left: t.seats_left,
            })}
          />
        ))}
      </div>
    </div>
  );
}