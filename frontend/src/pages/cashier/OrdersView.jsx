// src/pages/cashier/OrdersView.jsx
import { useState, useMemo, useCallback, useEffect, useRef } from "react";
import { format } from "date-fns";
import { Bike, ClipboardList, FilterX, Search, ShoppingBag, UtensilsCrossed, Users, X, Plus } from "lucide-react";
import { useOrders, useOrder } from "../../hooks/useOrders";
import StatusBadge from "../../components/StatusBadge";
import { useDebounce } from "../../hooks/useDebounce";
import PrintReceiptButton from "../../components/receipt/PrintReceiptButton";
import { formatOrderNumber, formatPeso, initialsOf, manilaToday, paymentLabel } from "../../utils/format";
import SettlePayment from "../../components/payment/SettlePayment";
import { calcChange } from "../../utils/pricing";
import { formatGcashRef } from "../../validation/gcash";
import Pagination from "../../components/Pagination";
import AddExpenseModal from "../../components/expenses/AddExpenseModal";
import { formatPhone, formatSavedAddress } from "../../validation/delivery";

const TYPE_META = {
  "dine-in": { Icon: UtensilsCrossed, label: "Dine-in" },
  "take-out": { Icon: ShoppingBag, label: "Take-out" },
  delivery: { Icon: Bike, label: "Delivery" },
};

const TYPE_OPTIONS = [
  { value: "all", label: "All types" },
  { value: "dine-in", label: "Dine-in" },
  { value: "take-out", label: "Take-out" },
  { value: "delivery", label: "Delivery" },
];

const PAYMENT_OPTIONS = [
  { value: "all", label: "All payments" },
  { value: "cash", label: "Cash" },
  { value: "gcash", label: "GCash" },
];

const STATUS_OPTIONS = [
  { value: "all", label: "All orders" },
  { value: "unpaid", label: "Unpaid" },
  { value: "paid", label: "Paid" },
];

const typeLabel = (type) => TYPE_META[type]?.label || type;
const guestsLabel = (count) => `${count} ${count === 1 ? "guest" : "guests"}`;
const changeFor = (order) => Math.round((Number(order.amount_tendered) - Number(order.total_amount)) * 100) / 100;

function orderLabelFor(order) {
  const base =
    order.order_type === "dine-in" && order.table_number
      ? `Dine-in · Table ${order.table_number}`
      : typeLabel(order.order_type);
  return order.guest_count ? `${base} · ${guestsLabel(order.guest_count)}` : base;
}

function dayLabel(date) {
  const d = new Date(`${date}T00:00:00`);
  if (Number.isNaN(d.getTime())) return "Selected date";
  return `${date === manilaToday() ? "Today · " : ""}${format(d, "EEEE, MMMM d, yyyy")}`;
}

function OrderTypeChip({ type }) {
  const meta = TYPE_META[type];
  if (!meta) return <span className="order-type">{type}</span>;
  const { Icon, label } = meta;
  return (
    <span className={`order-type order-type--${type}`}>
      <Icon size={14} aria-hidden="true" /> {label}
    </span>
  );
}

function OrderDetailsModal({ orderId, onClose }) {
  const closeBtnRef = useRef(null);
  const { data: order, isLoading, error } = useOrder(orderId);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeBtnRef.current?.focus();
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [onClose]);

  const unpaid = order?.payment_status === "unpaid";

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card table-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="order-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div>
            <h3 className="modal-title" id="order-modal-title">Order details</h3>
            <p className="modal-subtitle"><span>{formatOrderNumber(orderId)}</span></p>
          </div>
          <button ref={closeBtnRef} type="button" className="modal-close" onClick={onClose} aria-label="Close order details">
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        <div className="table-modal__body">
          {isLoading && <p className="loading-text">Loading order…</p>}
          {error && <p className="error-text">Couldn't load order. {error.message}</p>}

          {order && (
            <>
              <div className="table-modal__badges">
                <StatusBadge kind="payment" value={order.payment_status} />
                <StatusBadge kind="order" value={order.order_status} />
                <OrderTypeChip type={order.order_type} />
              </div>

              <div className="order-who">
                <span className="order-who__avatar" aria-hidden="true">
                  {order.customer_name ? initialsOf(order.customer_name) : <Users size={18} />}
                </span>
                <div>
                  <span className="order-who__name">{order.customer_name || "No customer name"}</span>
                  <span className="order-who__label">{orderLabelFor(order)}</span>
                </div>
              </div>

              <dl className="order-facts">
                <div>
                  <dt>Payment</dt>
                  <dd>{unpaid ? "Not paid yet" : paymentLabel(order.payment_method)}</dd>
                </div>
                <div>
                  <dt>Cashier</dt>
                  <dd>{order.cashier_name}</dd>
                </div>
                <div>
                  <dt>Date and time</dt>
                  <dd>{format(new Date(order.transaction_at), "MMM d, yyyy · h:mm a")}</dd>
                </div>
                {order.table_number && (
                  <div>
                    <dt>Table</dt>
                    <dd>Table {order.table_number}</dd>
                  </div>
                )}
              </dl>

              {order.delivery && (
                <section className="order-delivery" aria-label={order.delivery.fulfilment === "delivery" ? "Delivery details" : "Pickup details"}>
                  <h4 className="order-delivery__title">
                    {order.delivery.fulfilment === "delivery"
                      ? <><Bike size={16} aria-hidden="true" /> Delivery</>
                      : <><ShoppingBag size={16} aria-hidden="true" /> Pickup</>}
                  </h4>
                  <dl className="order-facts">
                    <div>
                      <dt>{order.delivery.fulfilment === "delivery" ? "Deliver at" : "Pickup at"}</dt>
                      <dd>{format(new Date(order.delivery.requested_at), "MMM d, yyyy · h:mm a")}</dd>
                    </div>
                    <div>
                      <dt>Phone</dt>
                      <dd><a href={`tel:${order.delivery.phone}`}>{formatPhone(order.delivery.phone)}</a></dd>
                    </div>
                    {order.delivery.email && <div><dt>Email</dt><dd>{order.delivery.email}</dd></div>}
                    {order.delivery.fulfilment === "delivery" && (
                      <div className="order-delivery__wide">
                        <dt>Address</dt>
                        <dd>{formatSavedAddress(order.delivery)}</dd>
                      </div>
                    )}
                  </dl>
                </section>
              )}

              <ul className="table-modal__items">
                {order.items.map((it) => (
                  <li className="table-modal__item" key={it.tx_item_id}>
                    <span>
                      <span className="table-modal__name">
                        <span className="table-modal__qty">{it.quantity}×</span> {it.item_name}
                      </span>
                      {it.pwd_applied && <em className="table-modal__tag">PWD</em>}
                      {it.note && <em className="table-modal__note">Note: {it.note}</em>}
                    </span>
                    <span className="table-modal__amount">{formatPeso(it.subtotal)}</span>
                  </li>
                ))}
              </ul>

              <div className="table-modal__totals">
                {Number(order.delivery_fee) > 0 && (
                  <p className="table-modal__line">
                    <span>Delivery fee</span>
                    <span>{formatPeso(order.delivery_fee)}</span>
                  </p>
                )}
                {Number(order.pwd_discount) > 0 && (
                  <p className="table-modal__line">
                    <span>
                      PWD discount (20%)
                      {order.pwd_name ? ` · ${order.pwd_name}` : ""}
                      {order.pwd_id_number ? ` · ID ${order.pwd_id_number}` : ""}
                    </span>
                    <span>−{formatPeso(order.pwd_discount)}</span>
                  </p>
                )}
                {order.vat_amount != null && (
                  <p className="table-modal__line">
                    <span>VAT 12% included</span>
                    <span>{formatPeso(order.vat_amount)}</span>
                  </p>
                )}

                {!unpaid && (
                  <dl className="table-modal__paysum" aria-label="Payment summary">
                    {order.payment_method === "gcash" && order.payment_reference && (
                      <div><dt>GCash ref.</dt><dd>{formatGcashRef(order.payment_reference)}</dd></div>
                    )}
                    {order.payment_method === "cash" && order.amount_tendered != null && (
                      <>
                        <div><dt>Cash received</dt><dd>{formatPeso(order.amount_tendered)}</dd></div>
                        <div className="is-change">
                          <dt>Change</dt>
                          <dd>{formatPeso(calcChange(Number(order.amount_tendered), order.total_amount))}</dd>
                        </div>
                      </>
                    )}
                  </dl>
                )}

                <p className="table-modal__total">
                  <span>{order.items.reduce((sum, i) => sum + i.quantity, 0)} items · {unpaid ? "Amount due" : "Total"}</span>
                  <span>{formatPeso(order.total_amount)}</span>
                </p>
              </div>

              {unpaid && <SettlePayment order={order} />}
            </>
          )}
        </div>

        <div className="table-modal__foot table-modal__foot--simple">
          <div className="table-modal__foot-start">
            <PrintReceiptButton orderId={orderId} copy />
          </div>
          <button type="button" className="btn-outline" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}

function matchesSearch(order, term) {
  const q = term.trim().toLowerCase();
  if (!q) return true;
  const id = String(order.transaction_id);
  const idLabel = `#txn-${id.padStart(4, "0")}`;
  const haystack = [
    order.customer_name,
    order.table_number ? `table ${order.table_number}` : "",
    typeLabel(order.order_type),
    idLabel,
    id,
  ].join(" ").toLowerCase();
  return haystack.includes(q.replace(/^#/, "")) || haystack.includes(q);
}

export default function OrdersView() {
  const [activeType, setActiveType] = useState("all");
  const [activePayment, setActivePayment] = useState("all");
  const [activeStatus, setActiveStatus] = useState("all");
  const [searchInput, setSearchInput] = useState("");
  const [showExpense, setShowExpense] = useState(false);
  const search = useDebounce(searchInput, 300);
  const [date, setDate] = useState(() => manilaToday());

  const [selectedOrderId, setSelectedOrderId] = useState(null);
  const closeModal = useCallback(() => setSelectedOrderId(null), []);

  const searching = search.trim().length > 0;

  const { data: orders, isLoading, error } = useOrders({
    order_type: activeType === "all" ? undefined : activeType,
    payment_status: activeStatus === "all" ? undefined : activeStatus,
    date: activeStatus === "unpaid" || searching ? undefined : date,
  });

  const filteredOrders = useMemo(() => {
    if (!orders) return [];
    return orders.filter(
      (o) => (activePayment === "all" || o.payment_method === activePayment) && matchesSearch(o, search)
    );
  }, [orders, activePayment, search]);

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  useEffect(() => { setPage(1); }, [activeType, activePayment, activeStatus, date, search, pageSize]);

  const pageCount = Math.max(1, Math.ceil(filteredOrders.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const pageOrders = useMemo(
    () => filteredOrders.slice((safePage - 1) * pageSize, safePage * pageSize),
    [filteredOrders, safePage, pageSize]
  );

  const hasFilters =
    activeType !== "all" ||
    activePayment !== "all" ||
    activeStatus !== "all" ||
    searchInput.trim() !== "" ||
    date !== manilaToday();

  function clearFilters() {
    setActiveType("all");
    setActivePayment("all");
    setActiveStatus("all");
    setSearchInput("");
    setDate(manilaToday());
  }

  const scope = searching
    ? "Searching all dates"
    : activeStatus === "unpaid"
      ? "All unpaid orders, any date"
      : dayLabel(date);
  const ready = !isLoading && !error;

  return (
    <div className="orders-page">
      <div className="orders-head">
        <div>
          <h2 className="orders-head__title">Orders</h2>
          <p className="orders-head__sub">
            {scope}
            {ready && ` · ${filteredOrders.length} ${filteredOrders.length === 1 ? "order" : "orders"}`}
          </p>
        </div>

        <div className="orders-tabs" role="radiogroup" aria-label="Payment status">
          {STATUS_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              role="radio"
              aria-checked={activeStatus === opt.value}
              className="orders-tabs__tab"
              onClick={() => setActiveStatus(opt.value)}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <div className="orders-filters">
        <div className="pos-search" role="search">
          <Search className="pos-search__icon" size={18} aria-hidden="true" />
          <input
            className="pos-search__input"
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search customer, table or order #"
            aria-label="Search orders"
            autoComplete="on"
            enterKeyHint="search"
          />
          {searchInput && (
            <button type="button" className="pos-search__clear" onClick={() => setSearchInput("")} aria-label="Clear search">
              <X size={16} aria-hidden="true" />
            </button>
          )}
        </div>

        <input
          type="date"
          className="orders-date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          aria-label="Filter by date"
          disabled={activeStatus === "unpaid"}
        />

        <select className="orders-select" value={activeType} onChange={(e) => setActiveType(e.target.value)} aria-label="Filter by order type">
          {TYPE_OPTIONS.map((opt) => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
        </select>

        <select className="orders-select" value={activePayment} onChange={(e) => setActivePayment(e.target.value)} aria-label="Filter by payment method">
          {PAYMENT_OPTIONS.map((opt) => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
        </select>

        <button type="button" className="orders-btn orders-btn--primary" onClick={() => setShowExpense(true)}>
          <Plus size={16} aria-hidden="true" /> Add expense
        </button>

        {hasFilters && (
          <button type="button" className="orders-clear" onClick={clearFilters}>
            <FilterX size={16} aria-hidden="true" /> Clear filters
          </button>
        )}
      </div>

      {isLoading && (
        <div className="orders-skeleton" aria-busy="true" aria-label="Loading orders">
          {Array.from({ length: 6 }, (_, i) => <div className="orders-skeleton__row" key={i} />)}
        </div>
      )}

      {error && <p className="error-text">Couldn't load orders. {error.message}</p>}

      {ready && filteredOrders.length === 0 && (
        <div className="orders-empty">
          <ClipboardList size={32} aria-hidden="true" />
          <p className="orders-empty__title">No orders found</p>
          <p>{hasFilters ? "Nothing matches these filters." : "No orders have been placed for this day yet."}</p>
          {hasFilters && (
            <button type="button" className="orders-clear" onClick={clearFilters}>
              <FilterX size={16} aria-hidden="true" /> Clear filters
            </button>
          )}
        </div>
      )}

      {ready && filteredOrders.length > 0 && (
        <>
          <div className="orders-table-wrap">
            <table className="orders-table">
              <thead>
                <tr>
                  <th scope="col">Order</th>
                  <th scope="col">Date and time</th>
                  <th scope="col">Customer</th>
                  <th scope="col">Type</th>
                  <th scope="col">Payment</th>
                  <th scope="col" className="orders-num">Total</th>
                  <th scope="col"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {pageOrders.map((order) => {
                  const unpaid = order.payment_status === "unpaid";
                  const when = new Date(order.transaction_at);
                  return (
                    <tr
                      key={order.transaction_id}
                      className={`orders-row${unpaid ? " orders-row--unpaid" : ""}`}
                      onClick={() => setSelectedOrderId(order.transaction_id)}
                    >
                      <td data-label="Order" className="orders-id">{formatOrderNumber(order.transaction_id)}</td>
                      <td data-label="Date and time">
                        <span className="orders-cell__main">{format(when, "MMM d, yyyy")}</span>
                        <span className="orders-cell__sub">{format(when, "h:mm a")}</span>
                      </td>
                      <td data-label="Customer">
                        <span className="orders-cell__main">{order.customer_name || "No customer name"}</span>
                        <span className="orders-cell__sub">{orderLabelFor(order)}</span>
                      </td>
                      <td data-label="Type"><OrderTypeChip type={order.order_type} /></td>
                      <td data-label="Payment">
                        <StatusBadge kind="payment" value={order.payment_status} />
                        <span className="orders-cell__sub">{order.payment_method ? paymentLabel(order.payment_method) : "Pay later"}</span>
                      </td>
                      <td data-label="Total" className="orders-num">{formatPeso(order.total_amount)}</td>
                      <td className="orders-actions">
                        <button
                          type="button"
                          className={`orders-btn${unpaid ? " orders-btn--primary" : ""}`}
                          onClick={() => setSelectedOrderId(order.transaction_id)}
                          aria-label={`${unpaid ? "Settle" : "View"} order ${order.transaction_id}`}
                        >
                          {unpaid ? "Settle" : "View"}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <Pagination
            page={safePage}
            pageCount={pageCount}
            total={filteredOrders.length}
            pageSize={pageSize}
            onPage={setPage}
            onPageSize={setPageSize}
          />
        </>
      )}

      {selectedOrderId && <OrderDetailsModal orderId={selectedOrderId} onClose={closeModal} />}
      {showExpense && <AddExpenseModal onClose={() => setShowExpense(false)} />}
    </div>
  );
}