import { formatOrderNumber, formatPeso, ORDER_TYPE_LABELS } from "./format";
import { formatSavedAddress } from "../validation/delivery";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const timeFmt = new Intl.DateTimeFormat("en-PH", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Manila" });

export function printKitchenTicket(order) {
  const where = order.table_number ? `Table ${order.table_number}` : (ORDER_TYPE_LABELS[order.order_type] ?? order.order_type);
  const items = (order.items ?? []).map((i) =>
    `<li><b>${esc(i.quantity)}×</b> ${esc(i.item_name)}${i.note ? `<div class="n">Note: ${esc(i.note)}</div>` : ""}</li>`).join("");
  const d = order.delivery;
  const deliveryHtml = d ? `<div class="sec"><h2>${d.fulfilment === "delivery" ? "Delivery" : "Pickup"}</h2>
    <div><b>${esc(timeFmt.format(new Date(d.requested_at)))}</b></div>
    ${order.customer_name ? `<div>${esc(order.customer_name)}</div>` : ""}<div>${esc(d.phone)}</div>
    ${d.fulfilment === "delivery" ? `<div>${esc(formatSavedAddress(d))}</div>` : ""}
  </div>` : "";
  const boxes = (order.containers ?? []).map((c) => `<li><b>${esc(c.quantity)}×</b> Container ${esc(c.label)}</li>`).join("");

  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Kitchen ${esc(formatOrderNumber(order.transaction_id))}</title>
  <style>
  @page { margin: 4mm; }
  body { font: 14px/1.35 "Courier New", monospace; width: 72mm; margin: 0; color: #000; }
  h1 { font-size: 20px; margin: 0 0 4px; text-align: center; }
  .sec { border-top: 2px dashed #000; padding: 6px 0; }
  .row { display: flex; justify-content: space-between; }
  ul { list-style: none; margin: 0; padding: 0; } li { margin: 4px 0; font-size: 16px; }
  .n { font-size: 13px; padding-left: 18px; } h2 { font-size: 13px; margin: 6px 0 0; text-transform: uppercase; }
  </style></head><body>
  <h1>KITCHEN</h1>
  <div class="sec">
    <div class="row"><span>${esc(where)}</span><span>${order.guest_count ? `${esc(order.guest_count)} guests` : ""}</span></div>
    <div><b>Order ${esc(formatOrderNumber(order.transaction_id))}</b></div>
  </div>
  <div class="sec">
    <div class="row"><span>Time</span><span>${esc(timeFmt.format(new Date(order.transaction_at ?? Date.now())))}</span></div>
    <div class="row"><span>Total</span><span>${esc(formatPeso(order.total_amount))}</span></div>
  </div>
  <div class="sec"><h2>Items</h2><ul>${items}</ul>${boxes ? `<h2>Containers</h2><ul>${boxes}</ul>` : ""}</div>
  </body></html>`;

  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  Object.assign(frame.style, { position: "fixed", right: "0", bottom: "0", width: "0", height: "0", border: "0" });
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  doc.open(); doc.write(html); doc.close();
  const cleanup = () => setTimeout(() => frame.remove(), 500);
  frame.contentWindow.onafterprint = cleanup;
  setTimeout(() => { frame.contentWindow.focus(); frame.contentWindow.print(); setTimeout(cleanup, 60000); }, 250);
}