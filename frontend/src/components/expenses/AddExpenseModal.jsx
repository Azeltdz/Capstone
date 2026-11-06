import { useId, useState } from "react";
import toast from "react-hot-toast";
import { AlertTriangle } from "lucide-react";
import Dialog from "../Dialog";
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

// Cashier: <AddExpenseModal onClose={…} />. The server uses the cashier's own branch.
// Owner:   <AddExpenseModal branches={[…active branches]} defaultBranchId={…} onClose={…} />.
export default function AddExpenseModal({ onClose, branches, defaultBranchId }) {
  const ids = { branch: useId(), desc: useId(), cat: useId(), amt: useId(), date: useId(), notes: useId() };
  const needsBranch = Array.isArray(branches);
  const noBranches = needsBranch && branches.length === 0;

  const [branchId, setBranchId] = useState(() => String(defaultBranchId ?? branches?.[0]?.branch_id ?? ""));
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
    branch: needsBranch && !branchId ? "Choose a branch" : "",
    description: description.trim().length < 2 ? "Enter what the expense was for" : "",
    amount: !(amountNum > 0) ? "Enter an amount above 0" : "",
    date: !date || date > todayManila() ? "Pick today or an earlier date" : "",
  };
  const ok = !errors.branch && !errors.description && !errors.amount && !errors.date;
  const show = (key) => submitted && errors[key];

  async function submit(e) {
    e.preventDefault();
    setSubmitted(true);
    setError("");
    if (!ok) return;
    try {
      await add.mutateAsync({
        ...(needsBranch ? { branch_id: Number(branchId) } : {}),
        description: description.trim(),
        category,
        amount: Math.round(amountNum * 100) / 100,
        expense_date: date,
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      });
      toast.success(`Expense of ${formatPeso(amountNum)} added`);
      onClose();
    } catch (err) {
      setError(err.message || "Couldn't save the expense");
    }
  }

  return (
    <Dialog
      title="Add expense"
      subtitle="Record a cost that isn't a menu ingredient."
      size="sm"
      busy={add.isPending}
      onClose={onClose}
      onSubmit={submit}
      footer={
        <>
          <button type="button" className="ui-btn" onClick={onClose} disabled={add.isPending}>Cancel</button>
          <button type="submit" className="ui-btn ui-btn--primary" disabled={add.isPending || noBranches}>
            {add.isPending ? "Saving…" : "Add expense"}
          </button>
        </>
      }
    >
      <div className="ui-form">
        {needsBranch && (
          <div className="ui-field">
            <label className="ui-field__label" htmlFor={ids.branch}>Branch</label>
            <select
              id={ids.branch}
              className="ui-input"
              value={branchId}
              onChange={(e) => setBranchId(e.target.value)}
              aria-invalid={!!show("branch")}
              disabled={noBranches}
            >
              {noBranches && <option value="">No active branches</option>}
              {branches.map((b) => (
                <option key={b.branch_id} value={String(b.branch_id)}>{b.branch_name}</option>
              ))}
            </select>
            {show("branch") && <p className="ui-field__error" role="alert">{errors.branch}</p>}
          </div>
        )}

        <div className="ui-field">
          <label className="ui-field__label" htmlFor={ids.desc}>What was it for?</label>
          <input
            id={ids.desc}
            className="ui-input"
            maxLength={120}
            autoFocus
            autoComplete="off"
            placeholder="Disposable teacups, packing boxes"
            value={description}
            onChange={(e) => setDescription(cleanText(e.target.value))}
            aria-invalid={!!show("description")}
          />
          {show("description") && <p className="ui-field__error" role="alert">{errors.description}</p>}
        </div>

        <div className="ui-row">
          <div className="ui-field">
            <label className="ui-field__label" htmlFor={ids.cat}>Category</label>
            <select id={ids.cat} className="ui-input" value={category} onChange={(e) => setCategory(e.target.value)}>
              {CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </select>
          </div>

          <div className="ui-field">
            <label className="ui-field__label" htmlFor={ids.amt}>Amount</label>
            <div className={`ui-affix${show("amount") ? " has-error" : ""}`}>
              <span className="ui-affix__prefix" aria-hidden="true">₱</span>
              <input
                id={ids.amt}
                className="ui-affix__input"
                inputMode="decimal"
                autoComplete="off"
                placeholder="0.00"
                value={amount}
                onChange={(e) => setAmount(cleanMoney(e.target.value))}
                aria-invalid={!!show("amount")}
              />
            </div>
            {show("amount") && <p className="ui-field__error" role="alert">{errors.amount}</p>}
          </div>
        </div>

        <div className="ui-field">
          <label className="ui-field__label" htmlFor={ids.date}>Date</label>
          <input
            id={ids.date}
            type="date"
            className="ui-input"
            value={date}
            max={todayManila()}
            onChange={(e) => setDate(e.target.value)}
            aria-invalid={!!show("date")}
          />
          {show("date") && <p className="ui-field__error" role="alert">{errors.date}</p>}
        </div>

        <div className="ui-field">
          <label className="ui-field__label" htmlFor={ids.notes}>
            Notes <span className="ui-field__hint">Optional</span>
          </label>
          <input
            id={ids.notes}
            className="ui-input"
            maxLength={250}
            autoComplete="off"
            value={notes}
            onChange={(e) => setNotes(cleanText(e.target.value))}
          />
        </div>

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