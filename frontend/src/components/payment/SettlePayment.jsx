import { useState } from "react";
import toast from "react-hot-toast";
import { useSettleOrder } from "../../hooks/useOrderActions";
import { formatPeso } from "../../utils/format";
import { buildPaymentBody, isPaymentReady } from "../../validation/orderSchemas";
import { buildGcashBody, isGcashProofReady } from "../../validation/gcash";
import { calcChange } from "../../utils/pricing";
import PaymentPanel from "./PaymentPanel";
import { uploadPaymentProof } from "../../api/orders";

export default function SettlePayment({ order }) {
  const settle = useSettleOrder();
  const [method, setMethod] = useState("cash");
  const [cashInput, setCashInput] = useState("");
  const [refInput, setRefInput] = useState("");
  const [proofMode, setProofMode] = useState("reference");
  const [error, setError] = useState("");
  const [proofFile, setProofFile] = useState(null);
  const total = Number(order.total_amount);
  const paymentOk = method === "gcash"
    ? isGcashProofReady(proofMode, refInput, proofFile)
    : isPaymentReady(method, cashInput, total, refInput);
  const ready = paymentOk && !settle.isPending;

  async function confirm() {
    if (!ready) return;
    setError("");
    try {
      const body = method === "gcash" ? buildGcashBody(proofMode, refInput) : buildPaymentBody(method, cashInput, total, refInput);
      await settle.mutateAsync({ orderId: order.transaction_id, ...body });
      if (method === "gcash" && proofMode === "photo" && proofFile) {
        try { await uploadPaymentProof(order.transaction_id, proofFile); }
        catch { toast.error("Payment saved, but the receipt photo didn't upload. Open the Order to add it again."); }
      }
      toast.success(
        body.amount_tendered !== undefined
          ? `Payment received · Change ${formatPeso(calcChange(body.amount_tendered, total))}`
          : "Payment received"
      );
    } catch (err) {
      setError(err.message || "Couldn't record the payment. Please try again.");
    }
  }

  return (
    <form className="pay-panel" onSubmit={(e) => { e.preventDefault(); confirm(); }} noValidate>
      <div className="pay-total">
        <span>Amount due</span>
        <strong>{formatPeso(total)}</strong>
      </div>
      <PaymentPanel 
        total={total}
        method={method}
        onMethodChange={setMethod}
        cashInput={cashInput}
        onCashChange={setCashInput}
        refInput={refInput}
        onRefChange={setRefInput}
        disabled={settle.isPending}
        proofMode={proofMode}
        onProofModeChange={setProofMode}
        proofFile={proofFile}
        onProofChange={setProofFile}
      />
      {error && <p className="notice notice--error" role="alert">{error}</p>}
      <button type="submit" className="btn-solid pay-panel__submit" disabled={!ready}>
        {settle.isPending ? "Saving…" : "Confirm payment"}
      </button>
    </form>
  );
}