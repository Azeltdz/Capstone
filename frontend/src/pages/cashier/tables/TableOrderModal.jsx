import { useState } from "react";
import toast from "react-hot-toast";
import { AlertTriangle, Check, Eraser, Users, X } from "lucide-react";
import { useOrder } from "../../../hooks/useOrders";
import { useReleaseTable } from "../../../hooks/useTables";
import { useUpdateOrderStatus } from "../../../hooks/useOrderActions";
import { useModal } from "../../../hooks/useModal";
import StatusBadge from "../../../components/StatusBadge";
import ConfirmDialog from "../../../components/ConfirmDialog";
import SettlePayment from "../../../components/payment/SettlePayment";
import PrintReceiptButton from "../../../components/receipt/PrintReceiptButton";
import { formatOrderNumber, formatPeso, paymentLabel } from "../../../utils/format";
import { calcChange } from "../../../utils/pricing";
import { formatGcashRef } from "../../../validation/gcash";
import { Ban, ArrowRightLeft, Combine } from "lucide-react";
import { VoidDialog, TransferDialog, CombineDialog } from "../../../components/tables/TableActionDialogs";

export default function TableOrderModal({ table, onClose }) {
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearError, setClearError] = useState("");
  const [dialog, setDialog] = useState(null);
  useModal(() => {
    if (!confirmClear && !dialog) onClose();
  });


  const { data: order, isLoading, error } = useOrder(table.seated_transaction_id);
  const complete = useUpdateOrderStatus();
  const release = useReleaseTable();

  const unpaid = order?.payment_status === "unpaid";
  const tendered = order?.amount_tendered != null ? Number(order.amount_tendered) : null;

  async function markCompleted() {
    try {
      await complete.mutateAsync({ orderId: order.transaction_id, order_status: "completed" });
      toast.success("Order marked completed");
    } catch (err) {
      toast.error(err.message || "Couldn't update the order");
    }
  }

  async function clearTable() {
    setClearError("");
    try {
      await release.mutateAsync(table.table_id);
      toast.success(`Table ${table.table_number} is now available`);
      setConfirmClear(false);
      onClose();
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
                <span>{formatOrderNumber(table.seated_transaction_id)}</span>
                {table.seated_customer && <span>{table.seated_customer}</span>}
                {table.seated_guests ? (
                  <span><Users size={14} aria-hidden="true" /> {table.seated_guests} guests</span>
                ) : null}
              </p>
            </div>
            <button type="button" className="modal-close" onClick={onClose} aria-label="Close">
              <X size={20} aria-hidden="true" />
            </button>
          </div>

          <div className="table-modal__body">
            {isLoading && <p className="loading-text">Loading order…</p>}
            {error && <p className="error-text">Couldn't load this order. {error.message}</p>}

            {order && (
              <>
                <div className="table-modal__badges">
                  <StatusBadge kind="payment" value={order.payment_status} />
                  <StatusBadge kind="order" value={order.order_status} />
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
                    <div><dt>Paid by</dt><dd>{paymentLabel(order.payment_method)}</dd></div>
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

                {unpaid && <SettlePayment order={order} />}
                {unpaid && (
                  <p className="notice notice--warn">
                    <AlertTriangle size={18} aria-hidden="true" />
                    Settle the payment first. A table with an unpaid bill can't be cleared.
                  </p>
                )}
              </>
            )}
          </div>

          {order && (
            <div className="table-modal__foot">
              <div className="table-modal__foot-start">
                <PrintReceiptButton orderId={order.transaction_id} copy={!unpaid} />
                <button type="button" className="btn-outline" onClick={() => setDialog("void")} disabled={!unpaid || order.order_status !== "pending"}
                  title={unpaid ? undefined : "Paid orders can't be voided here"}><Ban size={16} aria-hidden="true" /> Void</button>
                <button type="button" className="btn-outline" onClick={() => setDialog("combine")} disabled={!unpaid}
                  title={unpaid ? undefined : "Only unpaid bills can be combined"}><Combine size={16} aria-hidden="true" /> Combine</button>
                <button type="button" className="btn-outline" onClick={() => setDialog("transfer")}><ArrowRightLeft size={16} aria-hidden="true" /> Transfer</button>
              </div>
              {order.order_status === "pending" && (
                <button type="button" className="btn-outline" onClick={markCompleted} disabled={complete.isPending}>
                  <Check size={16} aria-hidden="true" />
                  {complete.isPending ? "Saving…" : "Mark completed"}
                </button>
              )}
              <button
                type="button"
                className="btn-solid"
                onClick={() => { setClearError(""); setConfirmClear(true); }}
                disabled={unpaid}
                title={unpaid ? "Settle the payment first" : undefined}
              >
                <Eraser size={16} aria-hidden="true" />
                Clear table
              </button>
            </div>
          )}
        </div>
      </div>

      {confirmClear && (
        <ConfirmDialog
          title={`Clear Table ${table.table_number}?`}
          message="Only clear it once the guests have left. It becomes available for the next party right away."
          confirmLabel="Clear table"
          busy={release.isPending}
          error={clearError}
          onConfirm={clearTable}
          onCancel={() => setConfirmClear(false)}
        />
      )}
      {dialog === "void" && <VoidDialog order={order} table={table} onClose={() => setDialog(null)} onDone={() => { setDialog(null); onClose(); }} />}
      {dialog === "transfer" && <TransferDialog order={order} table={table} onClose={() => setDialog(null)} onDone={() => { setDialog(null); onClose(); }} />}
      {dialog === "combine" && <CombineDialog order={order} table={table} onClose={() => setDialog(null)} onDone={() => { setDialog(null); onClose(); }} />}
    </>
  );
}