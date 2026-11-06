import { useState } from "react";
import toast from "react-hot-toast";
import { AlertTriangle, Armchair, Minus, Plus } from "lucide-react";
import Dialog from "../../../components/Dialog";
import { useTables, useSaveTableLayout } from "../../../hooks/useTables";

const MAX_TABLES = 50;
const MAX_SEATS = 50;
const DEFAULT_SEATS = 4;
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const toInt = (v) => Math.trunc(Number(v)) || 0;

function LayoutEditor({ branch, tables, onClose }) {
  const save = useSaveTableLayout();

  const [initial] = useState(() => ({
    count: tables.reduce((max, t) => Math.max(max, t.table_number), 0),
    seats: Object.fromEntries(tables.map((t) => [t.table_number, t.guest_capacity])),
  }));

  const occupied = new Set(tables.filter((t) => t.status === "occupied").map((t) => t.table_number));
  const minCount = Math.max(0, ...occupied);

  const [count, setCount] = useState(initial.count);
  const [seats, setSeats] = useState(initial.seats);
  const [bulk, setBulk] = useState(DEFAULT_SEATS);
  const [error, setError] = useState("");

  const seatsFor = (n) => seats[n] ?? DEFAULT_SEATS;
  const numbers = Array.from({ length: count }, (_, i) => i + 1);
  const dirty =
    count !== initial.count || numbers.some((n) => seatsFor(n) !== (initial.seats[n] ?? DEFAULT_SEATS));

  const changeCount = (value) => setCount(clamp(toInt(value), minCount, MAX_TABLES));
  const setSeat = (n, value) => setSeats((s) => ({ ...s, [n]: clamp(toInt(value) || 1, 1, MAX_SEATS) }));
  const applyToAll = () => setSeats(Object.fromEntries(numbers.map((n) => [n, clamp(bulk, 1, MAX_SEATS)])));

  function requestClose() {
    if (dirty && !save.isPending && !window.confirm("Discard your unsaved changes?")) return;
    onClose();
  }

  async function handleSave() {
    setError("");
    try {
      await save.mutateAsync({
        branchId: branch.branch_id,
        count,
        capacities: numbers.map((n) => ({ table_number: n, guest_capacity: seatsFor(n) })),
      });
      toast.success(`Tables updated for ${branch.branch_name}`);
      onClose();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <Dialog
      title={`Tables: ${branch.branch_name}`}
      subtitle="Number of tables and seats per table"
      size="lg"
      busy={save.isPending}
      onClose={requestClose}
      footer={
        <>
          <button type="button" className="ui-btn" onClick={requestClose} disabled={save.isPending}>Cancel</button>
          <button type="button" className="ui-btn ui-btn--primary" onClick={handleSave} disabled={!dirty || save.isPending}>
            {save.isPending ? "Saving…" : "Save tables"}
          </button>
        </>
      }
    >
      <div className="ui-form">
        <div className="br-tools">
          <div className="ui-field">
            <span className="ui-field__label">Number of tables</span>
            <div className="ui-stepper" role="group" aria-label="Number of tables">
              <button type="button" className="ui-stepper__btn" aria-label="Remove one table" onClick={() => changeCount(count - 1)} disabled={count <= minCount}>
                <Minus size={16} aria-hidden="true" />
              </button>
              <input
                className="ui-stepper__input"
                type="number"
                inputMode="numeric"
                min={minCount}
                max={MAX_TABLES}
                value={count}
                aria-label="Number of tables"
                onChange={(e) => changeCount(e.target.value)}
              />
              <button type="button" className="ui-stepper__btn" aria-label="Add one table" onClick={() => changeCount(count + 1)} disabled={count >= MAX_TABLES}>
                <Plus size={16} aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="ui-field">
            <span className="ui-field__label">Set every table to</span>
            <div className="br-tools__row">
              <div className="ui-stepper">
                <input
                  className="ui-stepper__input"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={MAX_SEATS}
                  value={bulk}
                  aria-label="Seats for every table"
                  onChange={(e) => setBulk(clamp(toInt(e.target.value) || 1, 1, MAX_SEATS))}
                />
                <span className="ui-stepper__unit">seats</span>
              </div>
              <button type="button" className="ui-btn" onClick={applyToAll} disabled={count === 0}>Apply</button>
            </div>
          </div>
        </div>

        {minCount > 0 && (
          <p className="ui-note">Table {minCount} has guests, so you can't go below {minCount} tables until it's cleared.</p>
        )}
        {count < initial.count && (
          <p className="ui-note" role="status">
            {count + 1 === initial.count ? `Table ${initial.count}` : `Tables ${count + 1}–${initial.count}`} will be removed
            from the floor. Their order history is kept.
          </p>
        )}

        {count === 0 ? (
          <div className="ui-state ui-state--compact">
            <span className="ui-state__icon" aria-hidden="true"><Armchair size={22} /></span>
            <p className="ui-state__title">No tables</p>
            <p className="ui-state__text">Dine-in orders won't be possible at this branch.</p>
          </div>
        ) : (
          <ul className="br-tables">
            {numbers.map((n) => (
              <li className="br-tbl" key={n}>
                <div className="br-tbl__top">
                  <span className="br-tbl__name">Table {n}</span>
                  {occupied.has(n) ? (
                    <span className="ui-chip ui-chip--warn">Occupied</span>
                  ) : n > initial.count ? (
                    <span className="ui-chip ui-chip--info">New</span>
                  ) : (
                    <span className="ui-chip ui-chip--ok">Available</span>
                  )}
                </div>
                <label className="br-tbl__seats">
                  <Armchair size={16} aria-hidden="true" />
                  <input
                    className="ui-input"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={MAX_SEATS}
                    aria-label={`Seats at table ${n}`}
                    value={seatsFor(n)}
                    onChange={(e) => setSeat(n, e.target.value)}
                  />
                </label>
              </li>
            ))}
          </ul>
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

export default function ManageTablesModal({ branch, onClose }) {
  const { data: tables, error, refetch } = useTables(branch.branch_id);

  if (tables) return <LayoutEditor branch={branch} tables={tables} onClose={onClose} />;

  return (
    <Dialog title={`Tables: ${branch.branch_name}`} size="lg" onClose={onClose}>
      {error ? (
        <div className="ui-state ui-state--error" role="alert">
          <span className="ui-state__icon" aria-hidden="true"><AlertTriangle size={22} /></span>
          <p className="ui-state__title">Couldn't load tables</p>
          <p className="ui-state__text">{error.message}</p>
          <button type="button" className="ui-btn" onClick={() => refetch()}>Try again</button>
        </div>
      ) : (
        <div className="ui-skeleton" aria-busy="true" aria-label="Loading tables">
          {Array.from({ length: 4 }, (_, i) => <div key={i} className="skeleton ui-skeleton__row" />)}
        </div>
      )}
    </Dialog>
  );
}