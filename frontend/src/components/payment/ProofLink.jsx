import { useState } from "react";
import toast from "react-hot-toast";
import { ImageIcon } from "lucide-react";
import { getPaymentProofUrl } from "../../api/orders";

export default function ProofLink({ order }) {
  const [busy, setBusy] = useState(false);
  if (order.payment_method !== "gcash" || !order.payment_proof_path) return null;
  async function open() {
    setBusy(true);
    try {
      const { url } = await getPaymentProofUrl(order.transaction_id);
      window.open(url, "_blank", "noopener");
    } catch (err) { toast.error(err.message || "Couldn't open the photo"); }
    finally { setBusy(false); }
  }
  return (
    <button type="button" className="orders-btn" onClick={open} disabled={busy}>
      <ImageIcon size={16} aria-hidden="true" /> {busy ? "Opening…" : "View GCash receipt"}
    </button>
  );
}