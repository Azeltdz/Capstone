import { createPortal } from "react-dom";
import { format } from "date-fns";
import { Bike, ShoppingBag, X } from "lucide-react";
import { useOrder } from "../../../hooks/useOrders";
import { useModal } from "../../../hooks/useModal";
import PrintReceiptButton from "../../../components/receipt/PrintReceiptButton";
import StatusBadge from "../../../components/StatusBadge";
import { formatOrderNumber, formatPeso, ORDER_TYPE_LABELS, paymentLabel } from "../../../utils/format";
import { formatPhone, formatSavedAddress } from "../../../validation/delivery";

export default function TransactionModal({ orderId, onClose }) {
  useModal(onClose);
  const { data: order, isLoading, error } = useOrder(orderId);
  const unpaid = order?.payment_status === "unpaid";

  // Rendered in <body> so the page's size container can't trap it.
  return createPortal(
    <div className="dash-modal" onClick={onClose}>
      <div
        className="dash-modal__panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="txn-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="dash-modal__head">
          <div>
            <h3 className="dash-modal__title" id="txn-modal-title">Transaction {formatOrderNumber(orderId)}</h3>
            {order && <p className="dash-modal__sub">{format(new Date(order.transaction_at), "MMMM d, yyyy · h:mm a")}</p>}
          </div>
          <button type="button" className="dash-modal__close" onClick={onClose} aria-label="Close">
            <X size={20} aria-hidden="true" />
          </button>
        </header>

        <div className="dash-modal__body txn-modal">
          {isLoading && <p className="txn-modal__note">Loading transaction…</p>}
          {error && <p className="dash-alert" role="alert"><span>Couldn't load this transaction. {error.message}</span></p>}

          {order && (
            <>
              <div className="txn-modal__badges">
                <StatusBadge kind="payment" value={order.payment_status} />
                <StatusBadge kind="order" value={order.order_status} />
              </div>

              <dl className="txn-facts">
                <div><dt>Branch</dt><dd>{order.branch_name}</dd></div>
                <div><dt>Cashier</dt><dd>{order.cashier_name}</dd></div>
                <div><dt>Type</dt><dd>{ORDER_TYPE_LABELS[order.order_type] ?? order.order_type}</dd></div>
                <div><dt>Payment</dt><dd>{unpaid ? "Not paid yet" : paymentLabel(order.payment_method)}</dd></div>
                {order.table_number && <div><dt>Table</dt><dd>Table {order.table_number}</dd></div>}
                {order.customer_name && <div><dt>Customer</dt><dd>{order.customer_name}</dd></div>}
                {order.guest_count && <div><dt>Guests</dt><dd>{order.guest_count}</dd></div>}
                {order.pwd_name && <div><dt>PWD</dt><dd>{order.pwd_name} · ID {order.pwd_id_number}</dd></div>}
              </dl>

              {order.delivery && (
                <section
                  className="txn-delivery"
                  aria-label={order.delivery.fulfilment === "delivery" ? "Delivery details" : "Pickup details"}
                >
                  <h4 className="txn-delivery__title">
                    {order.delivery.fulfilment === "delivery"
                      ? <><Bike size={16} aria-hidden="true" /> Delivery</>
                      : <><ShoppingBag size={16} aria-hidden="true" /> Pickup</>}
                  </h4>
                  <dl className="txn-facts">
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
                      <div className="txn-delivery__wide">
                        <dt>Address</dt>
                        <dd>{formatSavedAddress(order.delivery)}</dd>
                      </div>
                    )}
                  </dl>
                </section>
              )}

              {order.items.length > 0 ? (
                <ul className="txn-items">
                  {order.items.map((it) => (
                    <li className="txn-items__row" key={it.tx_item_id}>
                      <span>
                        <span className="txn-items__name">
                          <span className="txn-items__qty">{it.quantity}×</span> {it.item_name}
                        </span>
                        {it.pwd_applied && <em className="txn-items__tag">PWD</em>}
                        {it.note && <em className="txn-items__note">Note: {it.note}</em>}
                      </span>
                      <span className="txn-items__amount">{formatPeso(it.subtotal)}</span>
                    </li>
                  ))}
                  {Number(order.delivery_fee) > 0 && (
                    <li className="txn-items__row">
                      <span className="txn-items__name">Delivery fee</span>
                      <span className="txn-items__amount">{formatPeso(order.delivery_fee)}</span>
                    </li>
                  )}
                </ul>
              ) : (
                <p className="txn-modal__note">No item details available.</p>
              )}

              <div className="txn-totals">
                {order.vat_amount != null && (
                  <>
                    <p className="txn-totals__row"><span>Subtotal (VAT incl.)</span><span>{formatPeso(order.subtotal_amount)}</span></p>
                    <p className="txn-totals__row"><span>VATable sales</span><span>{formatPeso(order.vatable_sales)}</span></p>
                    <p className="txn-totals__row"><span>VAT 12%</span><span>{formatPeso(order.vat_amount)}</span></p>
                    <p className="txn-totals__row"><span>VAT-exempt sales</span><span>{formatPeso(order.vat_exempt_sales ?? 0)}</span></p>
                    {Number(order.pwd_discount) > 0 && (
                      <p className="txn-totals__row"><span>PWD discount (20%)</span><span>−{formatPeso(order.pwd_discount)}</span></p>
                    )}
                  </>
                )}
                <p className="txn-totals__row txn-totals__row--total">
                  <span>{unpaid ? "Amount due" : "Total"}</span>
                  <span>{formatPeso(order.total_amount)}</span>
                </p>
              </div>
            </>
          )}
        </div>

        <footer className="dash-modal__foot">
          <div className="dash-modal__foot-start">
            <PrintReceiptButton orderId={orderId} copy className="ui-btn" />
          </div>
          <button type="button" className="ui-btn ui-btn--primary" onClick={onClose} autoFocus>Close</button>
        </footer>
      </div>
    </div>,
    document.body
  );
}