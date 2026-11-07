import { useRef, useState } from "react";
import { useReactToPrint } from "react-to-print";
import { differenceInCalendarDays, format, parseISO } from "date-fns";
import {
  AlertTriangle, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Download, FileText, Printer, Receipt,
} from "lucide-react";
import Dialog from "../../../components/Dialog";
import { useTransactionReport } from "../../../hooks/useTransactions";
import { formatPeso, manilaToday, paymentLabel } from "../../../utils/format";
import SummaryReceipt from "./SummaryReceipt";

const REPORT_PAGE_STYLE = "@page { size: A4; margin: 14mm; } body { margin: 0; }";
const RECEIPT_PAGE_STYLE = "@page { size: 80mm auto; margin: 3mm; } body { margin: 0; }";
const ITEM_PREVIEW = 10;
const EXPENSE_PREVIEW = 5;
const ITEM_LIMITS = { none: 0, top10: 10, all: Infinity };
const PAY_ORDER = ["cash", "gcash"];
const ORDER_TYPES = [
  ["dine-in", "Dine-in"],
  ["take-out", "Take-out"],
  ["delivery", "Delivery"],
];
const EXPENSE_LABEL = {
  packaging: "Packaging", supplies: "Supplies", utilities: "Utilities", maintenance: "Maintenance", other: "Other",
};

const expenseLabel = (c) => EXPENSE_LABEL[c] ?? (c ? c[0].toUpperCase() + c.slice(1) : "Other");
const negative = (n) => (n > 0 ? `−${formatPeso(n)}` : formatPeso(0));
const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

// ---------- CSV (built in the browser, with the same formula-injection guard as the server export) ----------
function csvCell(value) {
  if (value === null || value === undefined) return '""';
  let s = String(value);
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

function buildCsv(d, ctx) {
  const rows = [
    ["Filipee's Bistro", ctx.title],
    ["Period", ctx.dateText],
    ["Branch", ctx.branchLabel],
    ["Generated", format(new Date(d.generated_at), "yyyy-MM-dd HH:mm")],
    [],
    ["Section", "Item", "Count", "Amount (PHP)"],
    ["Sales", "Gross sales", "", d.sales.gross],
    ["Sales", "Item discounts", "", -d.sales.item_discounts],
    ["Sales", "Net sales", "", d.sales.net],
    ["Sales", "Total sales", "", d.sales.net],
    ["Sales", "Completed transactions", d.sales.count, ""],
    ["Sales", "Average transaction value", "", d.sales.avg_order_value],
    ...ctx.types.map((t) => ["Order type", t.label, t.count, t.amount]),
    ...ctx.payments.map((p) => ["Payment", paymentLabel(p.method), p.count, p.amount]),
    ["Payment", "Total", d.sales.count, d.sales.net],
    ["Adjustments", "Senior / PWD discount", d.adjustments.pwd_orders, -d.adjustments.pwd_discount],
    ["Adjustments", "VAT exemption", "", -d.adjustments.vat_exemption],
    ["Adjustments", "Voided orders", d.adjustments.voided?.count ?? 0, d.adjustments.voided?.amount ?? 0],
    ["Adjustments", "Open (unpaid) bills", d.sales.unpaid_count, d.sales.unpaid_amount],
    ["Profit", "Sales", "", d.profit.sales],
    ["Profit", "Estimated cost of goods sold", "", -d.profit.cogs],
    ["Profit", "Gross profit", "", d.profit.gross_profit],
    ["Profit", "Expenses", "", -d.profit.expenses],
    ["Profit", "Net profit", "", d.profit.net_profit],
    ...d.expenses.rows.map((e) => ["Expense", `${e.description} (${expenseLabel(e.category)}, ${e.expense_date})`, "", e.amount]),
    ["Expense", "Total", d.expenses.count, d.expenses.total],
    ...d.items.map((i) => ["Items", i.item_name, i.quantity, i.amount]),
    ["Items", "Total items sold", ctx.totalQty, ctx.totalValue],
  ];
  return "\uFEFF" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

function downloadCsv(text, filename) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// ---------- building blocks ----------
function Section({ title, className = "", children }) {
  return (
    <section className={`rpt-section ${className}`.trim()}>
      <h4 className="rpt-section__title">{title}</h4>
      {children}
    </section>
  );
}

// Every row uses the same three columns: label | count | amount.
// Without a count the label spans the first two columns.
function Row({ label, sub, count, value, variant }) {
  const cls = `rpt-row${count !== undefined ? " rpt-row--counted" : ""}${variant ? ` rpt-row--${variant}` : ""}`;
  return (
    <div className={cls}>
      <span className="rpt-row__label">
        {label}
        {sub && <span className="rpt-row__sub">{sub}</span>}
      </span>
      {count !== undefined && <span className="rpt-row__count">{count}</span>}
      <span className="rpt-row__value">{value}</span>
    </div>
  );
}

function ChoiceCard({ icon: Icon, title, text, hint, onClick, selected }) {
  const radio = selected !== undefined;
  return (
    <button
      type="button"
      className="rpt-choice"
      onClick={onClick}
      {...(radio ? { role: "radio", "aria-checked": selected } : {})}
    >
      <span className="rpt-choice__icon" aria-hidden="true"><Icon size={20} /></span>
      <span className="rpt-choice__text">
        <span className="rpt-choice__title">{title}</span>
        <span className="rpt-choice__sub">{text}</span>
        {hint && <span className="rpt-choice__hint">{hint}</span>}
      </span>
      {!radio && <ChevronRight size={18} aria-hidden="true" />}
    </button>
  );
}

// ---------- the dialog ----------
export default function SummaryModal({ filterParams, todayParams, filterLabel, branchLabel, onClose }) {
  const [scope, setScope] = useState(null); // null = choosing, "filters" | "today"
  const [view, setView] = useState("report"); // "report" | "print"
  const [showAllItems, setShowAllItems] = useState(false);
  const [showAllExpenses, setShowAllExpenses] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [printStyle, setPrintStyle] = useState("report"); // "report" | "receipt"
  const [itemLists, setItemLists] = useState({ report: "all", receipt: "top10" });
  const fullRef = useRef(null);
  const receiptRef = useRef(null);

  const params = scope === "today" ? todayParams : scope === "filters" ? filterParams : null;
  const report = useTransactionReport(params, { enabled: !!params });
  const d = report.data;

  const title = scope === "today" ? "End-of-Day Summary" : "Sales Summary";
  const todayText = format(parseISO(manilaToday()), "EEEE, MMM d, yyyy");
  const stamp = d ? `${d.from}${d.from === d.to ? "" : `_to_${d.to}`}` : "";
  const itemMode = itemLists[printStyle];

  const printFull = useReactToPrint({
    contentRef: fullRef,
    documentTitle: `summary-${stamp}`,
    pageStyle: REPORT_PAGE_STYLE,
    // apply the chosen item list and show every expense on paper, then restore the short lists
    onBeforePrint: () => new Promise((resolve) => { setPrinting(true); setTimeout(resolve, 60); }),
    onAfterPrint: () => setPrinting(false),
  });
  const printReceipt = useReactToPrint({
    contentRef: receiptRef,
    documentTitle: `summary-receipt-${stamp}`,
    pageStyle: RECEIPT_PAGE_STYLE,
  });

  // payments: always list cash and GCash, then anything else the server returned
  const payments = d
    ? [
        ...PAY_ORDER.map((m) => d.payments.find((p) => p.method === m) ?? { method: m, count: 0, amount: 0 }),
        ...d.payments.filter((p) => !PAY_ORDER.includes(p.method)),
      ]
    : [];

  // order types: always list all three, in a fixed order
  const types = d
    ? ORDER_TYPES.map(([type, label]) => ({ type, label, ...(d.order_types.find((o) => o.type === type) ?? { count: 0, amount: 0 }) }))
    : [];

  const totalQty = d ? d.items.reduce((s, i) => s + i.quantity, 0) : 0;
  const totalValue = d ? round2(d.items.reduce((s, i) => s + i.amount, 0)) : 0;

  let dateText = "";
  let dayCount = 1;
  if (d) {
    dayCount = differenceInCalendarDays(parseISO(d.to), parseISO(d.from)) + 1;
    dateText =
      d.from === d.to
        ? format(parseISO(d.from), "EEEE, MMMM d, yyyy")
        : `${format(parseISO(d.from), "MMM d, yyyy")} – ${format(parseISO(d.to), "MMM d, yyyy")}`;
  }

  function exportCsv() {
    downloadCsv(buildCsv(d, { title, dateText, branchLabel, payments, types, totalQty, totalValue }), `summary-${stamp}.csv`);
  }

  function runPrint() {
    if (printStyle === "receipt") printReceipt();
    else printFull();
  }

  function backToChoice() {
    setScope(null);
    setView("report");
    setShowAllItems(false);
    setShowAllExpenses(false);
  }

  function pickScope(next) {
    setScope(next);
    setView("report");
  }

  // ---------- step 1: choose the period ----------
  if (!scope) {
    return (
      <Dialog title="Sales Summary" subtitle="Choose what to summarise." size="md" onClose={onClose}>
        <div className="rpt-choices">
          <ChoiceCard
            icon={CalendarDays}
            title="Current filters"
            text={`${filterLabel} · ${branchLabel}`}
            hint={filterParams.period === "today" ? "Same as today right now" : undefined}
            onClick={() => pickScope("filters")}
          />
          <ChoiceCard
            icon={Receipt}
            title="Today only"
            text={`${todayText} · ${branchLabel}`}
            hint="End-of-day report"
            onClick={() => pickScope("today")}
          />
        </div>
      </Dialog>
    );
  }

  // ---------- step 2 and 3: the report and the print options ----------
  const profit = d?.profit;
  const itemLimit = printing ? ITEM_LIMITS[itemLists.report] : showAllItems ? Infinity : ITEM_PREVIEW;
  const shownItems = d ? d.items.slice(0, itemLimit) : [];
  const shownExpenses = d ? (showAllExpenses || printing ? d.expenses.rows : d.expenses.rows.slice(0, EXPENSE_PREVIEW)) : [];

  const footer =
    view === "print" ? (
      <>
        <button type="button" className="ui-btn ui-btn--ghost dash-modal__foot-start" onClick={() => setView("report")}>
          <ChevronLeft size={16} aria-hidden="true" /> Back
        </button>
        <button type="button" className="ui-btn ui-btn--primary" onClick={runPrint} disabled={!d}>
          <Printer size={16} aria-hidden="true" /> Print {printStyle === "receipt" ? "receipt" : "report"}
        </button>
      </>
    ) : (
      <>
        <button type="button" className="ui-btn ui-btn--ghost dash-modal__foot-start" onClick={backToChoice}>
          <ChevronLeft size={16} aria-hidden="true" /> Change period
        </button>
        <button type="button" className="ui-btn" onClick={exportCsv} disabled={!d}>
          <Download size={16} aria-hidden="true" /> CSV
        </button>
        <button type="button" className="ui-btn ui-btn--primary" onClick={() => setView("print")} disabled={!d}>
          <Printer size={16} aria-hidden="true" /> Print
        </button>
      </>
    );

  return (
    <Dialog
      title={view === "print" ? "Print summary" : title}
      subtitle={d ? `${dateText}${dayCount > 1 ? ` · ${dayCount} days` : ""}` : "Preparing the report…"}
      size="md"
      onClose={onClose}
      footer={footer}
    >
      {report.isLoading && (
        <div className="ui-skeleton" aria-busy="true" aria-label="Loading summary">
          {Array.from({ length: 6 }, (_, i) => <div key={i} className="skeleton ui-skeleton__row" />)}
        </div>
      )}

      {report.error && !d && (
        <div className="ui-state ui-state--error ui-state--compact" role="alert">
          <span className="ui-state__icon" aria-hidden="true"><AlertTriangle size={22} /></span>
          <p className="ui-state__title">Couldn't load the summary</p>
          <p className="ui-state__text">{report.error.message}</p>
          <button type="button" className="ui-btn" onClick={() => report.refetch()}>Try again</button>
        </div>
      )}

      {d && (
        <>
          {/* ----- print options ----- */}
          {view === "print" && (
            <div className="rpt-print">
              <div className="rpt-choices" role="radiogroup" aria-label="Print style">
                <ChoiceCard
                  icon={FileText}
                  title="Full report"
                  text="A4 or Letter paper. Every section, laid out as shown on screen."
                  selected={printStyle === "report"}
                  onClick={() => setPrintStyle("report")}
                />
                <ChoiceCard
                  icon={Receipt}
                  title="Receipt"
                  text="80 mm roll paper. A compact version for the thermal printer."
                  selected={printStyle === "receipt"}
                  onClick={() => setPrintStyle("receipt")}
                />
              </div>

              <div className="ui-field">
                <span className="ui-field__label">Item list</span>
                <div className="ui-segment" role="radiogroup" aria-label="Items to include">
                  {[
                    ["none", "None"],
                    ["top10", "Top 10"],
                    ["all", `All ${d.items.length}`],
                  ].map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={itemMode === value}
                      className="ui-segment__option"
                      onClick={() => setItemLists((s) => ({ ...s, [printStyle]: value }))}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <span className="ui-field__hint">
                  Total items sold and their total value are always printed, even without the list. {d.items.length} different{" "}
                  {d.items.length === 1 ? "item was" : "items were"} sold in this period.
                </span>
              </div>
            </div>
          )}

          {/* ----- the full report (stays mounted so it can be printed from the print step) ----- */}
          <div hidden={view !== "report"}>
            <article className="rpt" ref={fullRef}>
              <header className="rpt-head">
                <div className="rpt-head__top">
                  <span className="rpt-brand">Filipee's Bistro</span>
                  <span className="ui-chip ui-chip--info">{scope === "today" ? "End of day" : filterLabel}</span>
                </div>
                <p className="rpt-print-only rpt-print-title">
                  {title} · {dateText}
                </p>
                <p className="rpt-meta">
                  <span>{branchLabel}</span>
                  <span>Generated {format(new Date(d.generated_at), "h:mm a")}</span>
                </p>
              </header>

              {/* ----- 1. Sales ----- */}
              <Section title="Sales">
                <div className="rpt-group">
                  <Row label="Gross Sales" value={formatPeso(d.sales.gross)} />
                  <Row label="Total Discounts and Exemptions" value={negative(d.sales.item_discounts)} />
                  <Row label="Net sales" value={formatPeso(d.sales.net)} variant="total" />
                </div>
                <div className="rpt-group">
                  <Row label="Total Sales" value={formatPeso(d.sales.net)} variant="strong" />
                  <Row label="Completed Transactions" value={d.sales.count.toLocaleString()} />
                  <Row label="Average Transaction value" value={formatPeso(d.sales.avg_order_value)} />
                </div>
                <div className="rpt-group">
                  <Row label="Order Type" count="Orders" value="Amount" variant="head" />
                  {types.map((t) => (
                    <Row key={t.type} label={t.label} count={t.count.toLocaleString()} value={formatPeso(t.amount)} />
                  ))}
                </div>
              </Section>

              {/* ----- 2. Payment summary ----- */}
              <Section title="Payment Summary">
                <div className="rpt-group">
                  <Row label="Payment Method" count="Customers" value="Amount" variant="head" />
                  {payments.map((p) => (
                    <Row key={p.method} label={paymentLabel(p.method)} count={p.count.toLocaleString()} value={formatPeso(p.amount)} />
                  ))}
                  <Row label="Total" count={d.sales.count.toLocaleString()} value={formatPeso(d.sales.net)} variant="total" />
                </div>
              </Section>

              {/* ----- 3. Discounts and adjustments ----- */}
              <Section title="Discounts and adjustments">
                <div className="rpt-group">
                  <Row label="Adjustment" count="Orders" value="Amount" variant="head" />
                  <Row label="Senior / PWD discount" count={d.adjustments.pwd_orders.toLocaleString()} value={negative(d.adjustments.pwd_discount)} />
                  <Row label="VAT exemption (Senior / PWD)" value={negative(d.adjustments.vat_exemption)} />
                  <Row
                    label="Voided Orders"
                    sub="Cancelled (Not counted as Sales)"
                    count={(d.adjustments.voided?.count ?? 0).toLocaleString()}
                    value={formatPeso(d.adjustments.voided?.amount ?? 0)}
                  />
                  <Row
                    label="Open (Unpaid) bills"
                    sub="Not counted as Sales"
                    count={d.sales.unpaid_count.toLocaleString()}
                    value={formatPeso(d.sales.unpaid_amount)}
                  />
                </div>
              </Section>

              {/* ----- 4. Profit ----- */}
              <Section title="Profit">
                <div className="rpt-group">
                  <Row label="Sales" value={formatPeso(profit.sales)} />
                  <Row label="Estimated Cost of goods Sold" value={negative(profit.cogs)} />
                  <Row label="Gross Profit" value={formatPeso(profit.gross_profit)} variant="total" />
                </div>
                <div className="rpt-group">
                  <Row label="Expenses" value={negative(profit.expenses)} />
                  <Row
                    label="Net Profit"
                    sub={profit.sales > 0 ? `${((profit.net_profit / profit.sales) * 100).toFixed(1)}% of sales` : undefined}
                    value={formatPeso(profit.net_profit)}
                    variant={profit.net_profit < 0 ? "loss" : "hero"}
                  />
                </div>
                <div className="rpt-group">
                  <p className="rpt-note">
                    Cost of goods is estimated from current recipe and ingredient prices.
                    {profit.items_without_recipe > 0 &&
                      ` ${profit.items_without_recipe} sold ${profit.items_without_recipe === 1 ? "item has" : "items have"} no recipe and count as ₱0.`}
                  </p>
                  {profit.vat_included > 0 && <p className="rpt-note">Sales include {formatPeso(profit.vat_included)} of 12% VAT.</p>}
                </div>
              </Section>

              {/* ----- 5. Expenses ----- */}
              <Section title="Expenses">
                {d.expenses.rows.length === 0 ? (
                  <p className="rpt-empty">No expenses recorded in this period.</p>
                ) : (
                  <div className="rpt-group">
                    {shownExpenses.map((e, i) => (
                      <Row
                        key={`${e.expense_date}-${i}`}
                        label={e.description}
                        sub={`${expenseLabel(e.category)} · ${format(parseISO(e.expense_date), "MMM d")}${branchLabel === "All branches" ? ` · ${e.branch_name}` : ""}`}
                        value={formatPeso(e.amount)}
                      />
                    ))}
                    {d.expenses.rows.length > EXPENSE_PREVIEW && !printing && (
                      <button type="button" className="ui-btn ui-btn--ghost rpt-more no-print" onClick={() => setShowAllExpenses((v) => !v)}>
                        <ChevronDown size={16} aria-hidden="true" />
                        {showAllExpenses ? "Show fewer" : `Show all ${d.expenses.rows.length}`}
                      </button>
                    )}
                    <Row
                      label="Total"
                      sub={`${d.expenses.count} ${d.expenses.count === 1 ? "expense" : "expenses"}`}
                      value={formatPeso(d.expenses.total)}
                      variant="total"
                    />
                  </div>
                )}
              </Section>

              {/* ----- 6. Items sold ----- */}
              <Section title="Items sold" className="rpt-section--items">
                {d.items.length === 0 ? (
                  <p className="rpt-empty">No items sold in this period.</p>
                ) : (
                  <div className="rpt-group">
                    {shownItems.length > 0 && <Row label="Item" count="Qty" value="Amount" variant="head" />}
                    {shownItems.map((i) => (
                      <Row key={i.item_id} label={i.item_name} count={i.quantity.toLocaleString()} value={formatPeso(i.amount)} />
                    ))}
                    {d.items.length > ITEM_PREVIEW && !printing && (
                      <button type="button" className="ui-btn ui-btn--ghost rpt-more no-print" onClick={() => setShowAllItems((v) => !v)}>
                        <ChevronDown size={16} aria-hidden="true" />
                        {showAllItems ? "Show fewer" : `Show all ${d.items.length} items`}
                      </button>
                    )}
                    <Row
                      label="Total items sold"
                      sub={`${d.items.length} different ${d.items.length === 1 ? "item" : "items"}`}
                      count={totalQty.toLocaleString()}
                      value={formatPeso(totalValue)}
                      variant="total"
                    />
                  </div>
                )}
              </Section>
            </article>
          </div>

          {/* ----- the receipt version (never visible, only printed) ----- */}
          <div hidden aria-hidden="true">
            <SummaryReceipt
              ref={receiptRef}
              d={d}
              title={title}
              dateText={dateText}
              branchLabel={branchLabel}
              payments={payments}
              types={types}
              itemMode={itemLists.receipt}
              totalQty={totalQty}
              totalValue={totalValue}
            />
          </div>
        </>
      )}
    </Dialog>
  );
}