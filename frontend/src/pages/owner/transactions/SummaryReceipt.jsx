import { format } from "date-fns";
import { formatPeso, paymentLabel } from "../../../utils/format";

const LIMITS = { none: 0, top10: 10, all: Infinity };
const EXPENSE_LABEL = {
  packaging: "Packaging", supplies: "Supplies", utilities: "Utilities", maintenance: "Maintenance", other: "Other",
};
const expenseLabel = (c) => EXPENSE_LABEL[c] ?? (c ? c[0].toUpperCase() + c.slice(1) : "Other");
const negative = (n) => (n > 0 ? `-${formatPeso(n)}` : formatPeso(0));

const wrap = {
  width: "75mm", padding: "2mm", fontFamily: "'Courier New', monospace",
  fontSize: 11.5, lineHeight: 1.4, color: "#000", background: "#fff",
};
const rule = { border: 0, borderTop: "1px dashed #000", margin: "7px 0" };
const cols = { display: "grid", gridTemplateColumns: "1fr 9mm 26mm", columnGap: 4, alignItems: "baseline" };

function Heading({ children }) {
  return <div style={{ fontWeight: "bold", letterSpacing: 0.5, margin: "1px 0 4px" }}>{children}</div>;
}

// label | count | amount, the same three columns as the on-screen report
function Line({ label, count, value, bold, head }) {
  return (
    <div style={{ ...cols, fontWeight: bold || head ? "bold" : "normal", fontSize: head ? 10 : undefined }}>
      <span style={{ gridColumn: count === undefined ? "1 / 3" : "1", overflowWrap: "anywhere" }}>{label}</span>
      {count !== undefined && <span style={{ textAlign: "right" }}>{count}</span>}
      <span style={{ textAlign: "right", whiteSpace: "nowrap" }}>{value}</span>
    </div>
  );
}

export default function SummaryReceipt({ d, title, dateText, branchLabel, payments, types, itemMode, totalQty, totalValue, ref }) {
  if (!d) return <div ref={ref} />;

  const { sales, adjustments, profit, expenses } = d;
  const limit = LIMITS[itemMode] ?? 0;
  const shownItems = d.items.slice(0, limit);
  const hiddenItems = d.items.length - shownItems.length;

  return (
    <div ref={ref} style={wrap}>
      <div style={{ textAlign: "center" }}>
        <strong style={{ fontSize: 15 }}>FILIPEE'S BISTRO</strong>
        <div>{branchLabel}</div>
        <div style={{ marginTop: 4, fontWeight: "bold" }}>{title.toUpperCase()}</div>
        <div>{dateText}</div>
        <div>Printed {format(new Date(d.generated_at), "h:mm a")}</div>
      </div>

      <hr style={rule} />
      <Heading>SALES</Heading>
      <Line label="Gross Sales" value={formatPeso(sales.gross)} />
      <Line label="Total Discounts" value={negative(sales.item_discounts)} />
      <Line label="Net Sales" value={formatPeso(sales.net)} bold />
      <div style={{ height: 5 }} />
      <Line label="Total Sales" value={formatPeso(sales.net)} bold />
      <Line label="Completed Transactions" value={sales.count.toLocaleString()} />
      <Line label="Average Transaction" value={formatPeso(sales.avg_order_value)} />
      <div style={{ height: 5 }} />
      <Line head label="Order Type" count="Qty" value="Amount" />
      {types.map((t) => (
        <Line key={t.type} label={t.label} count={t.count.toLocaleString()} value={formatPeso(t.amount)} />
      ))}

      <hr style={rule} />
      <Heading>PAYMENT</Heading>
      <Line head label="Method" count="Qty" value="Amount" />
      {payments.map((p) => (
        <Line key={p.method} label={paymentLabel(p.method)} count={p.count.toLocaleString()} value={formatPeso(p.amount)} />
      ))}
      <Line bold label="Total" count={sales.count.toLocaleString()} value={formatPeso(sales.net)} />

      <hr style={rule} />
      <Heading>DISCOUNTS &amp; ADJUSTMENTS</Heading>
      <Line label="Senior / PWD Discount" count={adjustments.pwd_orders.toLocaleString()} value={negative(adjustments.pwd_discount)} />
      <Line label="VAT exemption" value={negative(adjustments.vat_exemption)} />
      <Line label="Voided Orders" count={(adjustments.voided?.count ?? 0).toLocaleString()} value={formatPeso(adjustments.voided?.amount ?? 0)} />
      <Line label="Open (Unpaid) bills" count={sales.unpaid_count.toLocaleString()} value={formatPeso(sales.unpaid_amount)} />

      <hr style={rule} />
      <Heading>PROFIT</Heading>
      <Line label="Sales" value={formatPeso(profit.sales)} />
      <Line label="Est. cost of goods sold" value={negative(profit.cogs)} />
      <Line bold label="Gross profit" value={formatPeso(profit.gross_profit)} />
      <div style={{ height: 5 }} />
      <Line label="Expenses" value={negative(profit.expenses)} />
      <Line bold label="Net profit" value={formatPeso(profit.net_profit)} />
      <div style={{ fontSize: 10, marginTop: 4 }}>Cost is estimated from current recipe prices.</div>

      <hr style={rule} />
      <Heading>EXPENSES</Heading>
      {expenses.by_category.length === 0 ? (
        <div>None recorded</div>
      ) : (
        expenses.by_category.map((c) => (
          <Line key={c.category} label={expenseLabel(c.category)} count={c.count.toLocaleString()} value={formatPeso(c.amount)} />
        ))
      )}
      <Line bold label="Total" count={expenses.count.toLocaleString()} value={formatPeso(expenses.total)} />

      <hr style={rule} />
      <Heading>ITEMS SOLD</Heading>
      {shownItems.length > 0 && <Line head label="Item" count="Qty" value="Amount" />}
      {shownItems.map((i) => (
        <Line key={i.item_id} label={i.item_name} count={i.quantity.toLocaleString()} value={formatPeso(i.amount)} />
      ))}
      {limit > 0 && hiddenItems > 0 && <div style={{ fontStyle: "italic", fontSize: 10 }}>+ {hiddenItems} more not listed</div>}
      {limit === 0 && d.items.length > 0 && <div style={{ fontStyle: "italic", fontSize: 10 }}>Item list not included</div>}
      {d.items.length === 0 ? (
        <div>No items sold</div>
      ) : (
        <>
          {shownItems.length > 0 && <div style={{ height: 4 }} />}
          <Line bold label="Total items sold" count={totalQty.toLocaleString()} value={formatPeso(totalValue)} />
          <div style={{ fontSize: 10 }}>{d.items.length} different {d.items.length === 1 ? "item" : "items"}</div>
        </>
      )}

      <hr style={rule} />
      <div style={{ textAlign: "center", fontSize: 10 }}>*** END OF REPORT ***</div>
    </div>
  );
}