import { useState } from "react";
import toast from "react-hot-toast";
import { AlertTriangle, ArrowRightLeft, Ban, Check, Combine, Eraser, Users, X } from "lucide-react";
import { useOrder } from "../../../hooks/useOrders";
import { useReleaseTable } from "../../../hooks/useTables";
import { useUpdateOrderStatus } from "../../../hooks/useOrderActions";
import { useModal } from "../../../hooks/useModal";
import StatusBadge from "../../../components/StatusBadge";
import ConfirmDialog from "../../../components/ConfirmDialog";
import SettlePayment from "../../../components/payment/SettlePayment";
import PrintReceiptButton from "../../../components/receipt/PrintReceiptButton";
import { VoidDialog, TransferDialog, CombineDialog } from "../../../components/tables/TableActionDialogs";
import { formatOrderNumber, formatPeso, paymentLabel } from "../../../utils/format";
import { calcChange } from "../../../utils/pricing";
import { formatGcashRef } from "../../../validation/gcash";

const letter = (i) => String.fromCharCode(65 + i);

export default function TableOrderModal({ table, onClose }) {
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearError, setClearError] = useState("");
  const [dialog, setDialog] = useState(null);
  const [selected, setSelected] = useState(null);
  useModal(() => {
    if (!confirmClear && !dialog) onClose();
  });

  const parties = table.parties?.length
    ? table.parties
    : table.seated_transaction_id
      ? [{ transaction_id: table.seated_transaction_id, customer_name: table.seated_customer, guest_count: table.seated_guests, payment_status: table.seated_payment_status }]
      : [];
  const shared = parties.length > 1;
  const activeId = parties.some((p) => p.transaction_id === selected)
    ? selected
    : (parties.find((p) => p.payment_status === "unpaid") ?? parties[0])?.transaction_id;
  const activeIndex = Math.max(0, parties.findIndex((p) => p.transaction_id === activeId));
  const active = parties[activeIndex];

  const { data: order, isLoading, error } = useOrder(activeId);
  const complete = useUpdateOrderStatus();
  const release = useReleaseTable();

  const unpaid = order?.payment_status === "unpaid";
  const tendered = order?.amount_tendered != null ? Number(order.amount_tendered) : null;

  async function clearTable() {
    setClearError("");
    try {
      await release.mutateAsync({ tableId: table.table_id, transactionId: order.transaction_id });
      toast.success(shared ? `Party ${letter(activeIndex)} cleared` : `Table ${table.table_number} is now available`);
      setConfirmClear(false);
      setSelected(null);
      if (!shared) onClose();
    } catch (err) {
      setClearError(err.message);
    }
  }

  return (
    <>
      <div className="modal-backdrop" onClick={onClose}>
        <div
          className="modal-card table-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="table-modal-title"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="modal-header">
            <div>
              <h3 className="modal-title" id="table-modal-title">Table {table.table_number}</h3>
              <p className="modal-subtitle">
                {active && <span>{formatOrderNumber(active.transaction_id)}</span>}
                {active?.customer_name && <span>{active.customer_name}</span>}
                {active?.guest_count ? (
                  <span><Users size={14} aria-hidden="true" /> {active.guest_count} guests</span>
                ) : null}
              </p>
            </div>
            <button type="button" className="modal-close" onClick={onClose} aria-label="Close">
              <X size={20} aria-hidden="true" />
            </button>
          </div>

          {shared && (
            <div className="party-tabs" role="tablist" aria-label="Parties at this table">
              {parties.map((p, i) => (
                <button
                  key={p.transaction_id}
                  type="button"
                  role="tab"
                  aria-selected={p.transaction_id === activeId}
                  className="party-tab"
                  onClick={() => setSelected(p.transaction_id)}
                >
                  <strong>Party {letter(i)}</strong>
                  <small>
                    {p.guest_count ? `${p.guest_count} guests · ` : ""}
                    {p.payment_status === "unpaid" ? "Unpaid" : "Paid"}
                  </small>
                </button>
              ))}
            </div>
          )}

          <div className="table-modal__body">
            {table.seats_left > 0 && (
              <p className="notice notice--info">
                {table.seats_left} of {table.guest_capacity} Seats free. <br></br>To seat another group, Start a Dine-in Order and Tap this table.
              </p>
            )}
            {isLoading && <p className="loading-text">Loading order…</p>}
            {error && <p className="error-text">Couldn't load this order. {error.message}</p>}

            {order && (
              <>
                <div className="table-modal__badges">
                  <StatusBadge kind="payment" value={order.payment_status} />
                  <StatusBadge kind="order" value={order.order_status} />
                  <StatusBadge kind="method" value={order.payment_method} />
                </div>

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

                {order.containers?.length > 0 && (
                  <ul className="table-modal__items">
                    {order.containers.map((c) => (
                      <li className="table-modal__item" key={c.size_code}>
                        <span className="table-modal__name"><span className="table-modal__qty">{c.quantity}×</span> Container {c.label}</span>
                        <span className="table-modal__amount">{formatPeso(Number(c.unit_price) * c.quantity)}</span>
                      </li>
                    ))}
                  </ul>
                )}

                <div className="table-modal__totals">
                  {Number(order.pwd_discount) > 0 && (
                    <p className="table-modal__line">
                      <span>
                        PWD discount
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
                  <p className="table-modal__total">
                    <span>{unpaid ? "Amount due" : "Total"}</span>
                    <span>{formatPeso(order.total_amount)}</span>
                  </p>
                </div>

                {!unpaid && (
                  <dl className="placed-figures">
                    {order.payment_reference && (
                      <div><dt>GCash ref.</dt><dd>{formatGcashRef(order.payment_reference)}</dd></div>
                    )}
                    {tendered !== null && <div><dt>Cash received</dt><dd>{formatPeso(tendered)}</dd></div>}
                    {tendered !== null && (
                      <div className="placed-change">
                        <dt>Change</dt>
                        <dd>{formatPeso(calcChange(tendered, order.total_amount))}</dd>
                      </div>
                    )}
                  </dl>
                )}

                {unpaid && <SettlePayment key={order.transaction_id} order={order} />}
                {unpaid && (
                  <p className="notice notice--warn">
                    <AlertTriangle size={18} aria-hidden="true" />
                    Settle the payment first. A party with an unpaid bill can't be cleared.
                  </p>
                )}
              </>
            )}
          </div>

          {order && (
            <div className="table-modal__foot table-modal__foot--actions">
              <div className="table-modal__foot-actions">
                <button
                  type="button"
                  className="btn-outline"
                  onClick={() => setDialog("void")}
                  disabled={!unpaid || order.order_status !== "pending"}
                  title={unpaid ? undefined : "Paid orders can't be voided here"}
                >
                  <Ban size={16} aria-hidden="true" /> Void
                </button>

                <button
                  type="button"
                  className="btn-outline"
                  onClick={() => setDialog("combine")}
                  disabled={!unpaid}
                  title={unpaid ? undefined : "Only unpaid bills can be combined"}
                >
                  <Combine size={16} aria-hidden="true" /> Combine
                </button>

                <button
                  type="button"
                  className="btn-outline"
                  onClick={() => setDialog("transfer")}
                >
                  <ArrowRightLeft size={16} aria-hidden="true" /> Transfer
                </button>
              </div>

              <div className="table-modal__foot-bottom">
                <PrintReceiptButton
                  orderId={order.transaction_id}
                  copy={!unpaid}
                />

                <button
                  type="button"
                  className="btn-solid"
                  onClick={() => {
                    setClearError("");
                    setConfirmClear(true);
                  }}
                  disabled={unpaid}
                  title={unpaid ? "Settle the payment first" : undefined}
                >
                  <Eraser size={16} aria-hidden="true" />
                  {shared ? "Clear party" : "Clear table"}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {confirmClear && (
        <ConfirmDialog
          title={shared ? `Clear Party ${letter(activeIndex)}?` : `Clear Table ${table.table_number}?`}
          message={shared
            ? "Only clear it once this party has left. The other parties stay seated."
            : "Only clear it once the guests have left. It becomes available for the next party right away."}
          confirmLabel={shared ? "Clear party" : "Clear table"}
          busy={release.isPending}
          error={clearError}
          onConfirm={clearTable}
          onCancel={() => setConfirmClear(false)}
        />
      )}
      {dialog === "void" && <VoidDialog order={order} table={table} onClose={() => setDialog(null)} onDone={() => { setDialog(null); setSelected(null); if (!shared) onClose(); }} />}
      {dialog === "transfer" && <TransferDialog order={order} table={table} onClose={() => setDialog(null)} onDone={() => { setDialog(null); setSelected(null); if (!shared) onClose(); }} />}
      {dialog === "combine" && <CombineDialog order={order} table={table} onClose={() => setDialog(null)} onDone={() => { setDialog(null); setSelected(null); if (!shared) onClose(); }} />}
    </>
  );
}