import { format } from "date-fns";
import {
  AlertTriangle, ArrowDown, ArrowUp, ArrowUpDown, Banknote, Bike, Clock, FilterX, ReceiptText,
  ShoppingBag, Smartphone, UtensilsCrossed, Wallet,
} from "lucide-react";
import Pagination from "../../../components/Pagination";
import { formatOrderNumber, formatPeso, ORDER_TYPE_LABELS, paymentLabel } from "../../../utils/format";

const PAGE_SIZES = [10, 25, 50, 100]; // the backend rejects anything above 100
const SKELETON_ROWS = 6;
const TYPE_ICON = { "dine-in": UtensilsCrossed, "take-out": ShoppingBag, delivery: Bike };
const PAY_ICON = { cash: Banknote, gcash: Smartphone };

function SortHeader({ label, sortKey, activeKey, dir, onSort, className }) {
  const active = activeKey === sortKey;
  const Icon = active ? (dir === "asc" ? ArrowUp : ArrowDown) : ArrowUpDown;
  return (
    <th scope="col" className={className} aria-sort={active ? (dir === "asc" ? "ascending" : "descending") : "none"}>
      <button type="button" className={`txn-sort-btn${active ? " is-active" : ""}`} onClick={() => onSort(sortKey)}>
        {label}
        <Icon size={14} aria-hidden="true" />
      </button>
    </th>
  );
}

function BranchChip({ id, name, colors }) {
  return (
    <span className="txn-branch" style={{ "--branch": colors.get(id) ?? "#6b7280" }}>
      {name}
    </span>
  );
}

function TypeChip({ type }) {
  const Icon = TYPE_ICON[type];
  return (
    <span className={`ui-chip ui-chip--${type}`}>
      {Icon && <Icon size={14} aria-hidden="true" />}
      {ORDER_TYPE_LABELS[type] ?? type}
    </span>
  );
}

function PayChip({ row }) {
  if (row.payment_status === "unpaid") {
    return (
      <span className="ui-chip ui-chip--unpaid">
        <Clock size={14} aria-hidden="true" /> Unpaid
      </span>
    );
  }
  const Icon = PAY_ICON[row.payment_method] ?? Wallet;
  return (
    <span className={`ui-chip ui-chip--${row.payment_method ?? "other"}`}>
      <Icon size={14} aria-hidden="true" />
      {paymentLabel(row.payment_method)}
    </span>
  );
}

export default function TransactionsTable({
  rows, total, page, pageCount, pageSize, isLoading, isFetching, error, onRetry,
  sort, dir, onSort, onPage, onPageSize, onView, colors, hasActiveFilters, onClear,
}) {
  if (isLoading) {
    return (
      <div className="ui-skeleton" aria-busy="true" aria-label="Loading transactions">
        {Array.from({ length: SKELETON_ROWS }, (_, i) => (
          <div key={i} className="skeleton ui-skeleton__row" />
        ))}
      </div>
    );
  }

  if (error && rows.length === 0) {
    return (
      <div className="ui-state ui-state--error" role="alert">
        <span className="ui-state__icon" aria-hidden="true"><AlertTriangle size={22} /></span>
        <p className="ui-state__title">Couldn't load transactions</p>
        <p className="ui-state__text">{error.message}</p>
        <button type="button" className="ui-btn" onClick={onRetry}>Try again</button>
      </div>
    );
  }

  if (rows.length === 0) {
    return (
      <div className="ui-state">
        <span className="ui-state__icon" aria-hidden="true"><ReceiptText size={22} /></span>
        <p className="ui-state__title">No transactions found</p>
        <p className="ui-state__text">
          {hasActiveFilters ? "Nothing matches these filters. Try a wider period or clear them." : "No orders have been placed in this period yet."}
        </p>
        {hasActiveFilters && (
          <button type="button" className="ui-btn" onClick={onClear}>
            <FilterX size={16} aria-hidden="true" /> Clear filters
          </button>
        )}
      </div>
    );
  }

  return (
    <>
      <div className={`txn-table-wrap${isFetching ? " is-stale" : ""}`} aria-busy={isFetching}>
        <table className="txn-table">
          <thead>
            <tr>
              <th scope="col">Order</th>
              <SortHeader label="Date and time" sortKey="time" activeKey={sort} dir={dir} onSort={onSort} />
              <th scope="col">Branch</th>
              <th scope="col">Customer</th>
              <th scope="col">Type</th>
              <th scope="col">Payment</th>
              <SortHeader label="Total" sortKey="total" activeKey={sort} dir={dir} onSort={onSort} className="txn-th--end" />
              <th scope="col" className="txn-th--end"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const when = new Date(row.transaction_at);
              const unpaid = row.payment_status === "unpaid";
              return (
                <tr
                  key={row.transaction_id}
                  className={`txn-row${unpaid ? " txn-row--unpaid" : ""}`}
                  onClick={() => onView(row.transaction_id)}
                >
                  <td className="txn-td txn-td--order">
                    <div className="txn-td__value"><span className="txn-order">{formatOrderNumber(row.transaction_id)}</span></div>
                  </td>
                  <td className="txn-td" data-label="Date and time">
                    <div className="txn-td__value">
                      <span className="txn-cell__main">{format(when, "MMM d, yyyy")}</span>
                      <span className="txn-cell__sub">{format(when, "h:mm a")}</span>
                    </div>
                  </td>
                  <td className="txn-td" data-label="Branch">
                    <div className="txn-td__value"><BranchChip id={row.branch_id} name={row.branch_name} colors={colors} /></div>
                  </td>
                  <td className="txn-td" data-label="Customer">
                    <div className="txn-td__value">
                      <span className="txn-cell__main">{row.customer_name || "No customer name"}</span>
                      {row.cashier_name && <span className="txn-cell__sub">Cashier · {row.cashier_name}</span>}
                    </div>
                  </td>
                  <td className="txn-td" data-label="Type">
                    <div className="txn-td__value txn-types">
                      <TypeChip type={row.order_type} />
                      {row.table_number && <span className="txn-hint">Table {row.table_number}</span>}
                      {Number(row.pwd_discount) > 0 && <span className="ui-chip ui-chip--pwd">PWD</span>}
                    </div>
                  </td>
                  <td className="txn-td" data-label="Payment">
                    <div className="txn-td__value"><PayChip row={row} /></div>
                  </td>
                  <td className="txn-td txn-td--total">
                    <div className="txn-td__value">{formatPeso(row.total_amount)}</div>
                  </td>
                  <td className="txn-td txn-td--action">
                    <div className="txn-td__value">
                      <button
                        type="button"
                        className="ui-btn"
                        aria-label={`View transaction ${row.transaction_id}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onView(row.transaction_id);
                        }}
                      >
                        View
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <Pagination
        page={page}
        pageCount={pageCount}
        total={total}
        pageSize={pageSize}
        pageSizes={PAGE_SIZES}
        onPage={onPage}
        onPageSize={onPageSize}
      />
    </>
  );
}