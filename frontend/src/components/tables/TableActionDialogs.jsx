import { useState } from "react";
import toast from "react-hot-toast";
import { X } from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { useTables } from "../../hooks/useTables";
import { useModal } from "../../hooks/useModal";
import { useCombineOrders, useTransferOrder, useVoidOrder } from "../../hooks/useTableActions";
import { formatOrderNumber } from "../../utils/format";

function Shell({ title, subtitle, onClose, children, actions, error }) {
  useModal(onClose);
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h3 className="modal-title">{title}</h3>
            {subtitle && <p className="modal-subtitle">{subtitle}</p>}
          </div>
          <button type="button" className="modal-close" onClick={onClose} aria-label="Close"><X size={20} aria-hidden="true" /></button>
        </div>
        <div className="table-modal__body">{children}{error && <p className="error-text" role="alert">{error}</p>}</div>
        <div className="table-modal__foot">{actions}</div>
      </div>
    </div>
  );
}

export function VoidDialog({ order, table, onClose, onDone }) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const mut = useVoidOrder();
  const valid = reason.trim().length >= 3;
  async function submit() {
    setError("");
    try {
      await mut.mutateAsync({ orderId: order.transaction_id, reason: reason.trim() });
      toast.success(`${formatOrderNumber(order.transaction_id)} voided`);
      onDone();
    } catch (err) { setError(err.message || "Couldn't void the order"); }
  }
  return (
    <Shell title={`Void order for Table ${table.table_number}?`} subtitle={formatOrderNumber(order.transaction_id)} onClose={onClose} error={error}
      actions={<>
        <button type="button" className="btn-outline" onClick={onClose}>Keep order</button>
        <button type="button" className="btn-solid" onClick={submit} disabled={!valid || mut.isPending}>{mut.isPending ? "Voiding…" : "Void order"}</button>
      </>}>
      <p className="notice notice--warn">Use this only for an order placed by mistake. The stock goes back and the table is freed. This can't be undone.</p>
      <label className="cart-field__label" htmlFor="void-reason">Reason (required)</label>
      <input id="void-reason" className="cart-input" maxLength={200} value={reason}
        onChange={(e) => setReason(e.target.value.replace(/[\u0000-\u001F\u007F<>]/g, ""))}
        placeholder="e.g. Wrong table, duplicate order" autoComplete="off" />
    </Shell>
  );
}

export function TransferDialog({ order, table, onClose, onDone }) {
  const { user } = useAuth();
  const { data: tables = [] } = useTables(user?.branch_id);
  const [target, setTarget] = useState(null);
  const [error, setError] = useState("");
  const mut = useTransferOrder();
  const free = tables.filter((t) => t.status === "available");
  async function submit() {
    setError("");
    try {
      await mut.mutateAsync({ orderId: order.transaction_id, to_table_id: target.table_id });
      toast.success(`Moved to Table ${target.table_number}`);
      onDone();
    } catch (err) { setError(err.message || "Couldn't transfer the order"); }
  }
  return (
    <Shell title={`Transfer Table ${table.table_number}`} subtitle="Move the whole order to an empty table" onClose={onClose} error={error}
      actions={<>
        <button type="button" className="btn-outline" onClick={onClose}>Cancel</button>
        <button type="button" className="btn-solid" onClick={submit} disabled={!target || mut.isPending}>
          {mut.isPending ? "Moving…" : target ? `Move to Table ${target.table_number}` : "Choose a table"}
        </button>
      </>}>
      {free.length === 0 ? <p className="loading-text">No empty tables right now.</p> : (
        <div className="tt-grid" role="radiogroup" aria-label="Empty tables">
          {free.map((t) => (
            <button key={t.table_id} type="button" role="radio" aria-checked={target?.table_id === t.table_id}
              className={`btn-outline${target?.table_id === t.table_id ? " is-selected" : ""}`} onClick={() => setTarget(t)}>
              Table {t.table_number}
            </button>
          ))}
        </div>
      )}
    </Shell>
  );
}

export function CombineDialog({ order, table, onClose, onDone }) {
  const { user } = useAuth();
  const { data: tables = [] } = useTables(user?.branch_id);
  const [picked, setPicked] = useState([]);
  const [error, setError] = useState("");
  const mut = useCombineOrders();
  const candidates = tables.flatMap((t) =>
    (t.parties ?? [])
      .map((p, i) => ({ ...p, table_number: t.table_number, letter: String.fromCharCode(65 + i), shared: t.parties.length > 1 }))
      .filter((p) => p.payment_status === "unpaid" && p.transaction_id !== order.transaction_id)
  );
  const toggle = (id) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  async function submit() {
    setError("");
    try {
      await mut.mutateAsync({ main_id: order.transaction_id, other_ids: picked });
      toast.success("Orders combined into one bill");
      onDone();
    } catch (err) { setError(err.message || "Couldn't combine the orders"); }
  }
  return (
    <Shell title={`Combine into Table ${table.table_number}`} subtitle="Add other unpaid tables to this bill" onClose={onClose} error={error}
      actions={<>
        <button type="button" className="btn-outline" onClick={onClose}>Cancel</button>
        <button type="button" className="btn-solid" onClick={submit} disabled={picked.length === 0 || mut.isPending}>
          {mut.isPending ? "Combining…" : `Combine ${picked.length + 1} tables`}
        </button>
      </>}>
      {candidates.length === 0 ? <p className="loading-text">No other tables with an unpaid bill.</p> : (
        <>
          <p className="notice notice--info">The other tables' items move onto Table {table.table_number}'s bill, and those tables become empty.</p>
          <ul className="table-modal__items">
            {candidates.map((p) => (
              <li key={p.transaction_id} className="table-modal__item">
                <label>
                  <input type="checkbox" checked={picked.includes(p.transaction_id)} onChange={() => toggle(p.transaction_id)} />{" "}
                  Table {p.table_number}{p.shared ? ` · Party ${p.letter}` : ""}
                  {p.customer_name ? ` · ${p.customer_name}` : ""}{p.guest_count ? ` · ${p.guest_count} guests` : ""}
                </label>
              </li>
            ))}
          </ul>
        </>
      )}
    </Shell>
  );
}