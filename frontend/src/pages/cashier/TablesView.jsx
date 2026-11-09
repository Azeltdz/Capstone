import { useMemo, useState } from "react";
import { Armchair, FilterX, RefreshCw } from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { useTables } from "../../hooks/useTables";
import TableTile, { getTableTone } from "../../components/tables/TableTile";
import TableLegend from "../../components/tables/TableLegend";
import TableOrderModal from "./tables/TableOrderModal";

const updatedFmt = new Intl.DateTimeFormat("en-PH", {
  hour: "numeric",
  minute: "2-digit",
  timeZone: "Asia/Manila",
});

export default function TablesView() {
  const { user } = useAuth();
  const { data: tables = [], isLoading, error, refetch, isFetching, dataUpdatedAt } = useTables(user?.branch_id);
  const [openId, setOpenId] = useState(null);
  const [filter, setFilter] = useState("all");

  const counts = useMemo(() => {
    const c = { all: tables.length, unpaid: 0, paid: 0, free: 0 };
    tables.forEach((t) => {
      const tone = getTableTone(t);
      if (c[tone] !== undefined) c[tone] += 1;
    });
    return c;
  }, [tables]);

  const visible = filter === "all" ? tables : tables.filter((t) => getTableTone(t) === filter);
  const open = tables.find((t) => t.table_id === openId && t.status === "occupied");

  return (
    <div className="pos-main">
      <div className="page-head">
        <div className="page-head__text">
          <h2 className="step-label">Tables</h2>
          <p className="step-sub">
            {tables.length > 0
              ? "Tap a seated table to settle the bill, mark it completed or clear it."
              : "See which tables are in use, settle bills and free tables when guests leave."}
          </p>
        </div>

        <button
          type="button"
          className="refresh-btn"
          onClick={() => refetch()}
          disabled={isFetching}
          aria-label={
            dataUpdatedAt
              ? `Refresh tables. Last updated ${updatedFmt.format(new Date(dataUpdatedAt))}`
              : "Refresh tables"
          }
        >
          <RefreshCw size={16} className={isFetching ? "is-spinning" : ""} aria-hidden="true" />
          <span className="refresh-btn__text">
            {dataUpdatedAt ? (
              <>
                <span className="refresh-btn__prefix">Updated </span>
                {updatedFmt.format(new Date(dataUpdatedAt))}
              </>
            ) : (
              "Refresh"
            )}
          </span>
        </button>
      </div>

      {tables.length > 0 && <TableLegend counts={counts} active={filter} onChange={setFilter} />}

      {isLoading && <p className="loading-text">Loading tables…</p>}
      {error && !tables.length && (
        <p className="error-text">
          Couldn't load tables. {error.message}{" "}
          <button type="button" className="btn-text" onClick={() => refetch()}>Try again</button>
        </p>
      )}
      {!isLoading && !error && tables.length === 0 && (
        <p className="loading-text">No tables are set up for this branch yet. Ask the owner to add them in Branch Management.</p>
      )}
      {tables.length > 0 && visible.length === 0 && (
        <div className="orders-empty">
          <Armchair size={32} aria-hidden="true" />
          <p className="orders-empty__title">No {filter} tables</p>
          <p>There are no {filter} tables right now.</p>
          <button type="button" className="orders-clear" onClick={() => setFilter("all")}>
            <FilterX size={16} aria-hidden="true" /> Show all tables
          </button>
        </div>
      )}

      <div className="tt-grid">
        {visible.map((t) => (
          <TableTile
            key={t.table_id}
            table={t}
            disabled={t.status !== "occupied"}
            onClick={() => setOpenId(t.table_id)}
          />
        ))}
      </div>

      {open && <TableOrderModal table={open} onClose={() => setOpenId(null)} />}
    </div>
  );
}