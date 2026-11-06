import { useId, useState } from "react";
import toast from "react-hot-toast";
import { X } from "lucide-react";
import { useModal } from "../../hooks/useModal";
import { useAddExpense } from "../../hooks/useExpenses";
import { formatPeso } from "../../utils/format";

const CATEGORIES = [
  { value: "packaging", label: "Packaging (boxes, bags)" },
  { value: "supplies", label: "Supplies (teacups, utensils)" },
  { value: "utilities", label: "Utilities" },
  { value: "maintenance", label: "Maintenance / repairs" },
  { value: "other", label: "Other" },
];

const cleanText = (s) => s.replace(/[\u0000-\u001F\u007F<>]/g, "");
// digits and one dot, at most 2 decimals, at most 7 whole digits
function cleanMoney(s) {
  const cleaned = s.replace(/[^\d.]/g, "");
  const [whole, ...rest] = cleaned.split(".");
  const dec = rest.join("").slice(0, 2);
  return (rest.length ? `${whole.slice(0, 7)}.${dec}` : whole.slice(0, 7));
}
const todayManila = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });

export default function AddExpenseModal({ onClose }) {
  useModal(onClose);
  const ids = { desc: useId(), cat: useId(), amt: useId(), date: useId(), notes: useId() };
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("packaging");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(todayManila());
  const [notes, setNotes] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState("");
  const add = useAddExpense();

  const amountNum = Number(amount);
  const errors = {
    description: description.trim().length < 2 ? "Enter what the expense was for" : "",
    amount: !(amountNum > 0) ? "Enter an amount above 0" : "",
    date: !date || date > todayManila() ? "Pick today or an earlier date" : "",
  };
  const ok = !errors.description && !errors.amount && !errors.date;

  async function submit(e) {
    e.preventDefault();
    setSubmitted(true);
    setError("");
    if (!ok) return;
    try {
      await add.mutateAsync({
        description: description.trim(), category, amount: Math.round(amountNum * 100) / 100,
        expense_date: date, ...(notes.trim() ? { notes: notes.trim() } : {}),
      });
      toast.success(`Expense of ${formatPeso(amountNum)} added`);
      onClose();
    } catch (err) {
      setError(err.message || "Couldn't save the expense");
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form className="modal-card" role="dialog" aria-modal="true" aria-labelledby="expense-title"
        onClick={(e) => e.stopPropagation()} onSubmit={submit} noValidate>
        <div className="modal-header">
          <div>
            <h3 className="modal-title" id="expense-title">Add expense</h3>
            <p className="modal-subtitle">Record a cost that isn't a menu ingredient.</p>
          </div>
          <button type="button" className="modal-close" onClick={onClose} aria-label="Close"><X size={20} aria-hidden="true" /></button>
        </div>

        <div className="table-modal__body">
          <div className="cart-field">
            <label className="cart-field__label" htmlFor={ids.desc}>What was it for?</label>
            <input id={ids.desc} className="cart-input" maxLength={120} autoFocus autoComplete="off"
              placeholder="Disposable teacups, packing boxes"
              value={description} onChange={(e) => setDescription(cleanText(e.target.value))}
              aria-invalid={submitted && !!errors.description} />
            {submitted && errors.description && <p className="field-error">{errors.description}</p>}
          </div>

          <div className="cart-field">
            <label className="cart-field__label" htmlFor={ids.cat}>Category</label>
            <select id={ids.cat} className="cart-input" value={category} onChange={(e) => setCategory(e.target.value)}>
              {CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </select>
          </div>

          <div className="cart-field">
            <label className="cart-field__label" htmlFor={ids.amt}>Amount (₱)</label>
            <input id={ids.amt} className="cart-input" inputMode="decimal" autoComplete="off" placeholder="₱ 3538"
              value={amount} onChange={(e) => setAmount(cleanMoney(e.target.value))}
              aria-invalid={submitted && !!errors.amount} />
            {submitted && errors.amount && <p className="field-error">{errors.amount}</p>}
          </div>

          <div className="cart-field">
            <label className="cart-field__label" htmlFor={ids.date}>Date</label>
            <input id={ids.date} type="date" className="cart-input" value={date} max={todayManila()}
              onChange={(e) => setDate(e.target.value)} aria-invalid={submitted && !!errors.date} />
            {submitted && errors.date && <p className="field-error">{errors.date}</p>}
          </div>

          <div className="cart-field">
            <label className="cart-field__label" htmlFor={ids.notes}>Notes <span className="cart-field__hint">Optional</span></label>
            <input id={ids.notes} className="cart-input" maxLength={250} autoComplete="off"
              value={notes} onChange={(e) => setNotes(cleanText(e.target.value))} />
          </div>

          {error && <p className="error-text" role="alert">{error}</p>}
        </div>

        <div className="table-modal__foot">
          <button type="button" className="ui-btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="ui-btn ui-btn--primary" disabled={add.isPending}>
            {add.isPending ? "Saving…" : "Add expense"}
          </button>
        </div>
      </form>
    </div>
  );
}