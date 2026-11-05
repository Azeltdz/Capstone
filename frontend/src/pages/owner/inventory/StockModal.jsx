import { useState } from "react";
import toast from "react-hot-toast";
import { AlertTriangle, ClipboardCheck, PackagePlus, Trash2 } from "lucide-react";
import Dialog from "../../../components/Dialog";
import { useRecordMovement } from "../../../hooks/useInventory";
import { compatibleUnits, convert } from "../../../constants/units";

const MODES = {
  restock: { label: "Delivery", Icon: PackagePlus, hint: "Delivery received. Adds to the current stock.", qty: "Quantity received", reason: "Supplier or invoice", required: false },
  adjustment: { label: "Stock count", Icon: ClipboardCheck, hint: "Sets the stock to what you counted.", qty: "Counted total", reason: "Reason", required: true },
  spoilage: { label: "Spoilage", Icon: Trash2, hint: "Spoilage or waste. Removes from the current stock.", qty: "Quantity removed", reason: "What happened", required: true },
};
const round3 = (n) => Math.round(n * 1000) / 1000;

export default function StockModal({ items, item, initialType = "restock", onClose }) {
  const record = useRecordMovement();
  const [inventoryId, setInventoryId] = useState(item ? String(item.inventory_id) : "");
  const [type, setType] = useState(initialType);
  const [quantity, setQuantity] = useState("");
  const [unit, setUnit] = useState(item?.unit ?? "");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");

  const selected = items.find((i) => String(i.inventory_id) === inventoryId) ?? null;
  const mode = MODES[type];
  const onHand = selected ? Number(selected.quantity_on_hand) : 0;

  const qty = Number(quantity);
  const converted = selected && quantity !== "" && Number.isFinite(qty) ? convert(qty, unit || selected.unit, selected.unit) : null;
  const after =
    converted === null ? null : round3(type === "restock" ? onHand + converted : type === "spoilage" ? onHand - converted : converted);

  const qtyOk = converted !== null && (type === "adjustment" ? converted >= 0 : converted > 0);
  const reasonOk = !mode.required || reason.trim().length >= 3;
  const canSave = !!selected && qtyOk && reasonOk && after >= 0 && !record.isPending;

  function pickItem(value) {
    setInventoryId(value);
    setUnit(items.find((i) => String(i.inventory_id) === value)?.unit ?? "");
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (!canSave) return;
    setError("");
    try {
      await record.mutateAsync({ inventoryId: selected.inventory_id, type, quantity: qty, unit, reason: reason.trim() });
      toast.success(`${selected.ingredient_name} updated`);
      onClose();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <Dialog
      title="Update stock"
      subtitle={selected ? `${selected.ingredient_name}${selected.branch_name ? ` · ${selected.branch_name}` : ""}` : "Record a delivery, a count or spoilage."}
      size="sm"
      busy={record.isPending}
      onClose={onClose}
      onSubmit={handleSubmit}
      footer={
        <>
          <button type="button" className="ui-btn" onClick={onClose} disabled={record.isPending}>Cancel</button>
          <button type="submit" className="ui-btn ui-btn--primary" disabled={!canSave}>
            {record.isPending ? "Saving…" : "Save"}
          </button>
        </>
      }
    >
      <div className="ui-form">
        {!item && (
          <label className="ui-field">
            <span className="ui-field__label">Ingredient</span>
            <select className="ui-input" value={inventoryId} onChange={(e) => pickItem(e.target.value)} autoFocus>
              <option value="">Choose an ingredient…</option>
              {items.map((i) => (
                <option key={i.inventory_id} value={i.inventory_id}>
                  {i.ingredient_name}{i.branch_name ? ` (${i.branch_name})` : ""}
                </option>
              ))}
            </select>
          </label>
        )}

        <div className="ui-field">
          <div className="ui-segment" role="radiogroup" aria-label="What happened">
            {Object.entries(MODES).map(([key, m]) => (
              <button
                key={key}
                type="button"
                role="radio"
                aria-checked={type === key}
                className="ui-segment__option"
                onClick={() => setType(key)}
              >
                <m.Icon size={16} aria-hidden="true" /> {m.label}
              </button>
            ))}
          </div>
          <span className="ui-field__hint">{mode.hint}</span>
        </div>

        {selected && (
          <>
            <div className="ui-row ui-row--unit">
              <label className="ui-field">
                <span className="ui-field__label">{mode.qty}</span>
                <input
                  className="ui-input"
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="any"
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  autoFocus={!!item}
                />
              </label>
              <label className="ui-field">
                <span className="ui-field__label">Unit</span>
                <select className="ui-input" value={unit} onChange={(e) => setUnit(e.target.value)}>
                  {compatibleUnits(selected.unit).map((u) => <option key={u} value={u}>{u}</option>)}
                </select>
              </label>
            </div>

            <p className="ui-note" role="status">
              On hand: {onHand} {selected.unit}
              {after !== null && <> → <strong>{after} {selected.unit}</strong></>}
              {after !== null && after < 0 && <span className="ui-note__bad"> (not enough stock)</span>}
              {converted !== null && unit !== selected.unit && <> · {quantity} {unit} = {converted} {selected.unit}</>}
            </p>

            <label className="ui-field">
              <span className="ui-field__label">
                {mode.reason}
                <span className="ui-field__hint">{mode.required ? "Required" : "Optional"}</span>
              </span>
              <input
                className="ui-input"
                type="text"
                maxLength={200}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
          </>
        )}

        {error && (
          <p className="dash-alert" role="alert">
            <AlertTriangle size={16} aria-hidden="true" />
            <span>{error}</span>
          </p>
        )}
      </div>
    </Dialog>
  );
}