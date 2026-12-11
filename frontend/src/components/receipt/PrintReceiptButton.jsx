import { useRef } from "react";
import { useReceipt } from "../../hooks/useOrders";
import { useReceiptPrinter } from "../../hooks/useReceiptPrinter";
import { formatOrderNumber } from "../../utils/format";
import Receipt from "./Receipt";
import { Printer } from "lucide-react";

export default function PrintReceiptButton({
  orderId, copy = false, className = "btn-outline", style,
  children = (<><Printer size={16} aria-hidden="true" /> Print receipt</>),
}) {
  const contentRef = useRef(null);
  const { data: receipt, isLoading, error, refetch } = useReceipt(orderId);
  const { print, printing } = useReceiptPrinter(contentRef, formatOrderNumber(orderId));

  if (error && !receipt) {
    return (
      <button type="button" className={className} style={style} onClick={() => refetch()}>
        Receipt unavailable. Retry
      </button>
    );
  }

  return (
    <>
      <button type="button" className={className} style={style} onClick={() => print()} disabled={!receipt || printing}>
        {isLoading ? "Preparing receipt…" : printing ? "Printing…" : children}
      </button>
      {/* Kept out of view. Used for the print window and for the direct-print picture. */}
      <div style={{ position: "absolute", left: -9999, top: 0, visibility: "hidden" }}>
        <Receipt ref={contentRef} receipt={receipt} copy={copy} />
      </div>
    </>
  );
}