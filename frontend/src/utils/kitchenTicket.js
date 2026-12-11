import toast from "react-hot-toast";
import { formatOrderNumber, formatPeso, ORDER_TYPE_LABELS } from "./format";
import { loadPrintSettings } from "./printSettings";
import { errorText, printNodeDirect } from "./directPrinter";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const timeFmt = new Intl.DateTimeFormat("en-PH", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Manila" });

// Scoped to .kt so the same markup works in the print window and in the direct-print picture.
const CSS = `
.kt { font: 12px/1.3 "Courier New", monospace; width: 48mm; box-sizing: border-box; padding: 1mm; color: #000; background: #fff; }
.kt h1 { font-size: 16px; margin: 0 0 4px; text-align: center; }
.kt .sec { border-top: 2px dashed #000; padding: 6px 0; }
.kt .row { display: flex; justify-content: space-between; }
.kt ul { list-style: none; margin: 0; padding: 0; }
.kt li { margin: 4px 0; font-size: 13px; }
.kt .n { font-size: 11px; padding-left: 18px; }
.kt h2 { font-size: 11px; margin: 6px 0 0; text-transform: uppercase; }
`;

function buildTicket(order) {
  const where = order.table_number ? `Table ${order.table_number}` : (ORDER_TYPE_LABELS[order.order_type] ?? order.order_type);
  const items = (order.items ?? []).map((i) =>
    `<li><b>${esc(i.quantity)}×</b> ${esc(i.item_name)}${i.note ? `<div class="n">Note: ${esc(i.note)}</div>` : ""}</li>`).join("");
  const boxes = (order.containers ?? []).map((c) => `<li><b>${esc(c.quantity)}×</b> Container ${esc(c.label)}</li>`).join("");

  return `<div class="kt"><style>${CSS}</style>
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
  </div>`;
}

function printWithDialog(markup, title) {
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title>
  <style>@page { size: 58mm auto; margin: 0 5mm; } body { margin: 0; }</style></head><body>${markup}</body></html>`;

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

async function printDirect(markup) {
  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  Object.assign(host.style, { position: "fixed", left: "-9999px", top: "0" });
  host.innerHTML = markup;
  document.body.appendChild(host);
  try {
    await printNodeDirect(host.querySelector(".kt"));
  } finally {
    host.remove();
  }
}

export async function printKitchenTicket(order) {
  const markup = buildTicket(order);
  if (loadPrintSettings().method !== "dialog") {
    try {
      await printDirect(markup);
      return;
    } catch (err) {
      toast.error(`${errorText(err)} Opening the print window instead.`);
    }
  }
  printWithDialog(markup, `Kitchen ${formatOrderNumber(order.transaction_id)}`);
}