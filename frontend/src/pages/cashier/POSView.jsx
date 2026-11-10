import { useEffect, useMemo, useState } from "react";
import { ShoppingBag, X } from "lucide-react";
import toast from "react-hot-toast";
import TableStep from "./pos/TableStep";
import GuestsModal from "./pos/GuestsModal";
import MenuStep from "./pos/MenuStep";
import CartPanel from "./pos/CartPanel";
import OrderPlacedModal from "./pos/OrderPlacedModal";
import DeliveryDetailsModal from "./pos/DeliveryDetailsModal";
import { deliveryPayload } from "../../validation/delivery";
import PaymentModal from "../../components/payment/PaymentModal";
import ConfirmDialog from "../../components/ConfirmDialog";
import { usePlaceOrder } from "../../hooks/useOrders";
import { validateOrderForm } from "../../validation/orderSchemas";
import { addFee, calcOrderTotals, containerFee, deliveryFeeOf } from "../../utils/pricing";
import { formatPeso } from "../../utils/format";
import { printKitchenTicket } from "../../utils/kitchenTicket";
import { uploadPaymentProof } from "../../api/orders";

const NO_PWD = { enabled: false, name: "", id: "" };

export default function POSView() {
  const [step, setStep] = useState("start"); // "start" (table or no table) -> "menu"
  const [mode, setMode] = useState(null); // "dine-in" | "take-out" | "delivery" (read-only once chosen)
  const [table, setTable] = useState(null);
  const [guests, setGuests] = useState(null);
  const [pendingTable, setPendingTable] = useState(null); // table waiting for its guest count
  const [cart, setCart] = useState({});
  const [containers, setContainers] = useState({});
  const [delivery, setDelivery] = useState(null); // delivery / pickup details
  const [showDelivery, setShowDelivery] = useState(false);
  const [customerName, setCustomerName] = useState("");
  const [pwd, setPwd] = useState(NO_PWD);
  const [payTiming, setPayTiming] = useState("now");
  const [submitted, setSubmitted] = useState(false);
  const [showPayment, setShowPayment] = useState(false);
  const [payError, setPayError] = useState("");
  const [confirmDiscard, setConfirmDiscard] = useState(null); // "cancel" | "back" | null
  const [placedOrder, setPlacedOrder] = useState(null);
  const [cartOpen, setCartOpen] = useState(false); // phone/tablet cart sheet

  const { mutate: submitOrder, isPending: isPlacing } = usePlaceOrder();

  const lines = useMemo(() => Object.values(cart), [cart]);
  const form = useMemo(() => validateOrderForm({ lines, customerName, pwd }), [lines, customerName, pwd]);
  const total = useMemo(
    () => addFee(
      calcOrderTotals(lines.map((l) => ({ price: l.price, qty: l.qty, pwd: pwd.enabled && l.pwd }))),
      containerFee(containers) + deliveryFeeOf(delivery)
    ).total,
    [lines, pwd.enabled, containers, delivery]
  );

  const itemCount = useMemo(() => lines.reduce((n, l) => n + l.qty, 0), [lines]);

  useEffect(() => {
    if (!cartOpen) return;
    const mq = window.matchMedia("(min-width: 75rem) and (min-height: 40rem)");
    const closeOnDesktop = (e) => { if (e.matches) setCartOpen(false); };
    const onKey = (e) => {
      if (e.key === "Escape" && !showPayment && !confirmDiscard) setCartOpen(false);
    };
    document.body.style.overflow = "hidden";
    mq.addEventListener("change", closeOnDesktop);
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = "";
      mq.removeEventListener("change", closeOnDesktop);
      window.removeEventListener("keydown", onKey);
    };
  }, [cartOpen, showPayment, confirmDiscard]);

  function resetOrder() {
    setStep("start");
    setMode(null);
    setTable(null);
    setGuests(null);
    setPendingTable(null);
    setCart({});
    setContainers({});
    setDelivery(null);
    setShowDelivery(false);
    setCustomerName("");
    setPwd(NO_PWD);
    setPayTiming("now");
    setSubmitted(false);
    setShowPayment(false);
    setPayError("");
    setConfirmDiscard(null);
    setPlacedOrder(null);
    setCartOpen(false);
  }

  // Step 1 choices
  function pickTable(t) {
    setPendingTable(t);
  }
  function confirmGuests(n) {
    setMode("dine-in");
    setTable(pendingTable);
    setGuests(n);
    setPendingTable(null);
    setStep("menu");
  }
  function pickNoTable(type) {
    if (type === "delivery") {
      setShowDelivery(true); // details come first, then the menu
      return;
    }
    setMode(type);
    setTable(null);
    setGuests(null);
    setStep("menu");
  }

  function confirmDelivery(details) {
    setDelivery(details);
    setCustomerName(details.name);
    setMode("delivery");
    setTable(null);
    setGuests(null);
    setStep("menu");
    setShowDelivery(false);
  }

  // Cart edits
  function handleQtyChange(item, newQty) {
    const id = item.item_id ?? item.id;
    setCart((prev) => {
      const next = { ...prev };
      if (newQty <= 0) {
        delete next[id];
      } else {
        const old = prev[id];
        next[id] = {
          id,
          name: item.item_name ?? item.name,
          price: item.selling_price !== undefined ? Number(item.selling_price) : item.price,
          image_url: item.image_url ?? null,
          category: item.category ?? null,
          qty: Math.min(99, newQty),
          note: old?.note ?? "",
          pwd: old ? old.pwd : pwd.enabled, // new dishes join the PWD discount while it's on
        };
      }
      return next;
    });
  }
  const handleNote = (id, note) => setCart((prev) => ({ ...prev, [id]: { ...prev[id], note } }));
  const handleTogglePwd = (id) => setCart((prev) => ({ ...prev, [id]: { ...prev[id], pwd: !prev[id].pwd } }));
  function handlePwdChange(patch) {
    setPwd((prev) => ({ ...prev, ...patch }));
    if (patch.enabled === true) {
      setCart((prev) => Object.fromEntries(Object.entries(prev).map(([k, l]) => [k, { ...l, pwd: true }])));
    }
  }
  const handleContainer = (code, qty) =>
    setContainers((prev) => {
      const next = { ...prev };
      if (qty <= 0) delete next[code]; else next[code] = Math.min(99, qty);
      return next;
    });

  // Place the order
  function handleSubmit() {
    setSubmitted(true);
    if (!form.ok) return;
    if (payTiming === "later") placeOrder({ payment_status: "unpaid" });
    else {
      setPayError("");
      setShowPayment(true);
    }
  }

  function placeOrder(payment, proofFile = null) {
    const v = form.values;
    const pwdDetails = pwd.enabled ? { name: v.pwdName, id_number: v.pwdId } : null;
    const payload = {
      order_type: mode,
      ...payment,
      items: lines.map((l) => ({
        item_id: l.id,
        quantity: l.qty,
        ...(l.note?.trim() ? { note: l.note.trim() } : {}),
        ...(pwd.enabled && l.pwd ? { pwd: true } : {}),
      })),
      ...(v.customerName ? { customer_name: v.customerName } : {}),
      ...(mode === "delivery" && delivery
        ? {
            ...(delivery.name.trim() ? { customer_name: delivery.name.trim() } : {}),
            delivery: deliveryPayload(delivery),
          }
        : {}),
      ...(Object.keys(containers).length
        ? { containers: Object.entries(containers).map(([code, quantity]) => ({ code, quantity })) }
        : {}),
      ...(mode === "dine-in"
        ? { table_id: table.table_id, guest_count: guests, ...(table.joining ? { join_table: true } : {}) }
        : {}),
      ...(pwdDetails && (pwdDetails.name || pwdDetails.id_number) ? { pwd: pwdDetails } : {}),
    };

    console.log("Selected containers:", containers);
    console.log("Container payload:", payload.containers);

    submitOrder(payload, {
      onSuccess: (data) => {
        setShowPayment(false);
        if (proofFile) {
          uploadPaymentProof(data.order.transaction_id, proofFile).catch(() =>
            toast.error("Order saved, but the receipt photo didn't upload. Add it from the Orders screen."));
        }
        setPlacedOrder(data.order);
        try { printKitchenTicket(data.order); } catch { toast.error("Couldn't open the kitchen ticket. Use the Print kitchen ticket button."); }
      },
      onError: (err) => {
        const unsure = err.status >= 500 || err.status === undefined;
        const message = unsure
          ? "Couldn't confirm the order. Check the Orders page before trying again, in case it was saved."
          : err.message;
        if (showPayment) setPayError(message);
        else toast.error(message);
        // Someone else took the table meanwhile: go back to pick another, keep the cart.
        if (err.status === 409 && mode === "dine-in") {
          setShowPayment(false);
          setTable(null);
          setGuests(null);
          setMode(null);
          setStep("start");
        }
      },
    });
  }

  // Leaving
  const askDiscard = (kind) => (lines.length > 0 ? setConfirmDiscard(kind) : resetOrder());

  return (
    <div className={`pos-layout ${step === "start" ? "pos-layout--single" : ""}`}>
      {step === "start" && <TableStep onSelectTable={pickTable} onSelectNoTable={pickNoTable} />}

      {step === "menu" && (
        <>
          <MenuStep cart={cart} onQtyChange={handleQtyChange} onBack={() => askDiscard("back")} />

          <div className={`pos-cart${cartOpen ? " is-open" : ""}`}>
            <button type="button" className="pos-cart__scrim" aria-label="Close order" tabIndex={-1} onClick={() => setCartOpen(false)} />
            <div className="pos-cart__sheet">
              <div className="pos-cart__head">
                <span className="pos-cart__grip" aria-hidden="true" />
                <button type="button" className="pos-cart__close" onClick={() => setCartOpen(false)} aria-label="Close order">
                  <X size={20} aria-hidden="true" />
                </button>
              </div>
              <CartPanel
                orderLabel="New Order"
                mode={mode}
                table={table}
                guests={guests}
                cart={cart}
                onQtyChange={handleQtyChange}
                onNoteChange={handleNote}
                onTogglePwd={handleTogglePwd}
                containers={containers}
                delivery={delivery}
                onEditDelivery={() => setShowDelivery(true)}
                onContainerChange={handleContainer}
                customerName={customerName}
                onCustomerName={setCustomerName}
                pwd={pwd}
                onPwdChange={handlePwdChange}
                payTiming={payTiming}
                onPayTimingChange={setPayTiming}
                errors={form.errors}
                submitted={submitted}
                onSubmit={handleSubmit}
                onCancel={() => askDiscard("cancel")}
                isPlacing={isPlacing}
              />
            </div>
          </div>

          {itemCount > 0 && (
            <button type="button" className="cart-bar" onClick={() => setCartOpen(true)}>
              <span className="cart-bar__count">
                <ShoppingBag size={20} aria-hidden="true" /> {itemCount} {itemCount === 1 ? "item" : "items"}
              </span>
              <span className="cart-bar__label">View order</span>
              <span className="cart-bar__total">{formatPeso(total)}</span>
            </button>
          )}
        </>
      )}

      {showDelivery && (
        <DeliveryDetailsModal initial={delivery} onSubmit={confirmDelivery} onClose={() => setShowDelivery(false)} />
      )}

      {pendingTable && <GuestsModal table={pendingTable} onSubmit={confirmGuests} onClose={() => setPendingTable(null)} />}

      {showPayment && (
        <PaymentModal
          total={total}
          busy={isPlacing}
          error={payError}
          confirmLabel="Confirm & place order"
          onConfirm={placeOrder}
          onClose={() => setShowPayment(false)}
        />
      )}

      {confirmDiscard && (
        <ConfirmDialog
          title="Discard this order?"
          message="The items in the cart will be removed and you'll go back to Step 1."
          confirmLabel="Discard order"
          onConfirm={resetOrder}
          onCancel={() => setConfirmDiscard(null)}
        />
      )}

      {placedOrder && <OrderPlacedModal order={placedOrder} onClose={resetOrder} />}
    </div>
  );
}