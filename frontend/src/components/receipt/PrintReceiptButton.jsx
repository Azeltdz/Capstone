import { useRef } from "react";
import { useReactToPrint } from "react-to-print";
import { useReceipt } from "../../hooks/useOrders";
import { formatOrderNumber } from "../../utils/format";
import Receipt from "./Receipt";
import { Printer } from "lucide-react";

const PAGE_STYLE = "@page { size: 58mm auto; margin: 0 5mm; } body { margin: 0; }";

export default function PrintReceiptButton({
  orderId, copy = false, className = "btn-outline", style,
  children = (<><Printer size={16} aria-hidden="true" /> Print receipt</>),
}) {
  const contentRef = useRef(null);
  const { data: receipt, isLoading, error, refetch } = useReceipt(orderId);
  const print = useReactToPrint({
    contentRef,
    documentTitle: formatOrderNumber(orderId),
    pageStyle: () => {
      const px = contentRef.current?.scrollHeight ?? 0;
      const mm = Math.ceil((px * 25.4) / 96) + 4; // +4mm so the footer clears the cutter
      return `@page { size: 58mm ${mm}mm; margin: 0 5mm; } body { margin: 0; }`;
    },
  });

  if (error && !receipt) {
    return (
      <button type="button" className={className} style={style} onClick={() => refetch()}>
        Receipt unavailable. Retry
      </button>
    );
  }

  return (
    <>
      <button type="button" className={className} style={style} onClick={() => print()} disabled={!receipt}>
        {isLoading ? "Preparing receipt…" : children}
      </button>
      {/* Kept out of view. react-to-print copies just this node into the print window. */}
      <div style={{ position: "absolute", left: -9999, top: 0, visibility: "hidden" }}>
        <Receipt ref={contentRef} receipt={receipt} copy={copy} />
      </div>
    </>
  );
}