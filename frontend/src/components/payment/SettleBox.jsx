import { useId, useState } from "react";
import toast from "react-hot-toast";
import { useSettleOrder } from "../../hooks/useOrderActions";
import { formatPeso } from "../../utils/format";
import { PAYMENT_METHOD_OPTIONS } from "../../utils/orderStatus";

const MAX_CASH = 9999999.99;
const QUICK_AMOUNTS = [100, 200, 500, 1000];
const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

// "500" or "500.50" -> a number. Anything else (empty, letters, 3 decimals, too big) -> null.
function parseCash(text) {
  const t = text.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const n = Number(t);
  return n > 0 && n <= MAX_CASH ? n : null;
}

// Settles an unpaid bill. For cash it records the cash received and shows the change.
export default function SettleBox({ order, onPaid }) {
  const settle = useSettleOrder();
  const cashId = useId();
  const [method, setMethod] = useState(null);
  const [cash, setCash] = useState("");
  const [error, setError] = useState("");

  const total = Number(order.total_amount);
  const isCash = method === "cash";
  const tendered = isCash ? parseCash(cash) : null;
  const change = tendered !== null ? round2(tendered - total) : null;
  const cashOk = tendered !== null && tendered >= total;
  const canConfirm = Boolean(method) && !settle.isPending && (!isCash || cashOk);

  let cashHint = "";
  if (isCash && cash.trim() !== "") {
    if (tendered === null) cashHint = "Enter an amount like 500 or 500.50.";
    else if (tendered < total) cashHint = `Cash received is less than the amount due (${formatPeso(total)}).`;
  }

  function pickMethod(value) {
    setMethod(value);
    setCash("");
    setError("");
  }

  async function confirm() {
    setError("");
    try {
      await settle.mutateAsync({
        orderId: order.transaction_id,
        payment_method: method,
        ...(isCash ? { amount_tendered: tendered } : {}),
      });
      toast.success(isCash ? `Payment received · Change ${formatPeso(change)}` : "Payment received", { duration: 6000 });
      onPaid?.();
    } catch (err) {
      setError(err.message || "Couldn't record the payment. Please try again.");
    }
  }

  return (
    <div className="pay-panel">
      <div className="pay-total">
        <span>Amount due</span>
        <strong>{formatPeso(total)}</strong>
      </div>

      <div className="pay-methods" role="radiogroup" aria-label="Payment method">
        {PAYMENT_METHOD_OPTIONS.map(({ value, label }) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={method === value}
            className="pay-method"
            onClick={() => pickMethod(value)}
            disabled={settle.isPending}
          >
            {label}
          </button>
        ))}
      </div>

      {isCash && (
        <div className="pay-cash">
          <label className="cart-field__label" htmlFor={cashId}>Cash received</label>
          <input
            id={cashId}
            className="cart-input"
            type="text"
            inputMode="decimal"
            autoComplete="off"
            placeholder="0.00"
            value={cash}
            onChange={(e) => setCash(e.target.value.replace(/[^\d.]/g, ""))}
            disabled={settle.isPending}
            aria-invalid={Boolean(cashHint)}
          />
          <div className="pay-cash__quick">
            <button type="button" className="pay-cash__chip" onClick={() => setCash(total.toFixed(2))} disabled={settle.isPending}>
              Exact
            </button>
            {QUICK_AMOUNTS.filter((q) => q >= total).map((q) => (
              <button key={q} type="button" className="pay-cash__chip" onClick={() => setCash(String(q))} disabled={settle.isPending}>
                {formatPeso(q)}
              </button>
            ))}
          </div>
          <div className="pay-total">
            <span>Change</span>
            <strong>{cashOk ? formatPeso(change) : "—"}</strong>
          </div>
          {cashHint && <p className="field-error">{cashHint}</p>}
        </div>
      )}

      {error && <p className="notice notice--error" role="alert">{error}</p>}
      <button type="button" className="btn-solid pay-panel__submit" onClick={confirm} disabled={!canConfirm}>
        {settle.isPending ? "Saving…" : "Confirm payment"}
      </button>
    </div>
  );
}