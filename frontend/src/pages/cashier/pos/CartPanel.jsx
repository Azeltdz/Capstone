import { useId, useMemo, useState } from "react";
import {
  Armchair, Bike, Clock, Minus, Plus, ShoppingBag, StickyNote, Trash2, 
  UtensilsCrossed, Users, Wallet, Package, ChevronDown, X, Pencil
} from "lucide-react";
import MenuImage from "../../../components/MenuImage";
import { formatPeso } from "../../../utils/format";
import { LIMITS } from "../../../validation/orderSchemas";
import { CONTAINERS } from "../../../constants/containers";
import { addFee, calcOrderTotals, containerFee, deliveryFeeOf } from "../../../utils/pricing";

const TYPE_META = {
  "dine-in": { Icon: UtensilsCrossed, label: "Dine-in" },
  "take-out": { Icon: ShoppingBag, label: "Take-out" },
  delivery: { Icon: Bike, label: "Delivery" },
};

const cleanText = (s) => s.replace(/[\u0000-\u001F\u007F<>]/g, "");
const cleanId = (s) => s.replace(/[^A-Za-z0-9\-/ ]/g, "");

function CartLine({ line, pwdOn, onQtyChange, onNoteChange, onTogglePwd }) {
  const [noteOpen, setNoteOpen] = useState(Boolean(line.note));
  const noteId = useId();

  return (
    <li className="cart-line">
      <div className="cart-line__main">
        <MenuImage variant="thumb" size={36} url={line.image_url} category={line.category} />
        <div className="cart-line__info">
          <span className="cart-line__name">{line.name}</span>
          {line.qty > 1 && <span className="cart-line__unit">{formatPeso(line.price)} each</span>}
        </div>
        <span className="cart-line__price">{formatPeso(line.price * line.qty)}</span>
      </div>

      <div className="cart-line__controls">
        <div className="cart-stepper" role="group" aria-label={`Quantity of ${line.name}`}>
          <button
            type="button"
            className="cart-stepper__btn"
            onClick={() => onQtyChange(line, line.qty - 1)}
            disabled={line.qty <= 1}
            aria-label={`Remove one ${line.name}`}
          >
            <Minus size={18} aria-hidden="true" />
          </button>
          <input
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            className="cart-stepper__qty"
            value={line.qty}
            maxLength={2}
            onFocus={(e) => e.target.select()}
            onChange={(e) => {
              const digits = e.target.value.replace(/\D/g, "");
              onQtyChange(line, Math.min(99, Math.max(1, Number(digits) || 1)));
            }}
            aria-label={`Edit quantity of ${line.name}`}
          />
          <button
            type="button"
            className="cart-stepper__btn"
            onClick={() => onQtyChange(line, line.qty + 1)}
            disabled={line.qty >= 99}
            aria-label={`Add one ${line.name}`}
          >
            <Plus size={18} aria-hidden="true" />
          </button>
        </div>

        {!noteOpen && (
          <button type="button" className="cart-line__tool cart-line__tool--note" onClick={() => setNoteOpen(true)}>
            <StickyNote size={16} aria-hidden="true" /> Note
          </button>
        )}

        {pwdOn && (
          <label className="cart-line__pwd">
            <input type="checkbox" checked={Boolean(line.pwd)} onChange={() => onTogglePwd(line.id)} />
            PWD
          </label>
        )}

        <button
          type="button"
          className="cart-line__tool cart-line__tool--remove"
          onClick={() => onQtyChange(line, 0)}
          aria-label={`Delete ${line.name}`}
        >
          <Trash2 size={18} aria-hidden="true" />
        </button>
      </div>

      {noteOpen && (
        <div className="cart-line__note">
          <label className="sr-only" htmlFor={noteId}>Note for {line.name}</label>
          <input
            id={noteId}
            type="text"
            className="cart-input cart-input--sm"
            placeholder="Leg part, no onions"
            maxLength={LIMITS.note}
            value={line.note ?? ""}
            onChange={(e) => onNoteChange(line.id, cleanText(e.target.value))}
            autoComplete="off"
          />
          {(line.note ?? "").length > 0 && (
            <span className="cart-line__count" aria-hidden="true">{(line.note ?? "").length}/{LIMITS.note}</span>
          )}
            <button
              type="button"
              className="cart-line__note-close"
              onClick={() => { onNoteChange(line.id, ""); setNoteOpen(false); }}
              aria-label={`Remove note for ${line.name}`}
              title="Remove note"
            >
              <X size={14} aria-hidden="true" />
            </button>
        </div>
      )}
    </li>
  );
}

export default function CartPanel({
  mode, table, guests, cart, onQtyChange, onNoteChange, onTogglePwd, containers, onContainerChange, delivery, onEditDelivery,
  customerName, onCustomerName, pwd, onPwdChange, payTiming, onPayTimingChange,
  errors, submitted, onSubmit, onCancel, isPlacing, 
}) {
  const nameId = useId();
  const pwdNameId = useId();
  const pwdIdId = useId();
  const lines = Object.values(cart);
  const itemCount = lines.reduce((s, l) => s + l.qty, 0);
  const [addonsOpen, setAddonsOpen] = useState(false);
  const fee = containerFee(containers);
  const shipFee = deliveryFeeOf(delivery);
  const totals = useMemo(
    () => addFee(calcOrderTotals(lines.map((l) => ({ price: l.price, qty: l.qty, pwd: pwd.enabled && l.pwd }))), fee + shipFee),
    [lines, pwd.enabled, fee]
  );
  const { Icon: TypeIcon, label: typeLabel } = TYPE_META[mode] ?? TYPE_META["take-out"];
  const hasPwdDiscount = totals.pwdDiscount > 0;
  const payNow = payTiming === "now";

  return (
    <aside className="cart" aria-label="Current order">
      <header className="cart__header">
        <h3 className="cart__title">Current order</h3>
        <span className="cart__count" data-empty={itemCount === 0} aria-label={`${itemCount} items`}>{itemCount}</span>
      </header>

      <div className="cart__body">
        {/* Read-only: to change these, use Back on the menu */}
        {mode === "delivery" && (
          <button type="button" className="cart-edit-delivery" onClick={onEditDelivery}>
            <Pencil size={16} aria-hidden="true" /> Edit Delivery
          </button>
        )}
        <ul className="cart-context" aria-label="Order details" hidden={mode === "delivery"}>
          <li className="cart-context__item"><TypeIcon size={16} aria-hidden="true" /> {typeLabel}</li>
          {mode === "dine-in" && table && (
            <>
              <li className="cart-context__item cart-context__item--plain"><Armchair size={16} aria-hidden="true" /> Table {table.table_number}{table.joining ? " · shared" : ""}</li>
              <li className="cart-context__item cart-context__item--plain"><Users size={16} aria-hidden="true" /> {guests} {guests === 1 ? "guest" : "guests"}</li>
            </>
          )}
        </ul>

        <div className="cart-field" hidden={mode === "delivery"}>
          <label className="cart-field__label" htmlFor={nameId}>
            Customer name
            <span className="cart-field__hint">Optional</span>
          </label>
          <input
            id={nameId}
            type="text"
            className="cart-input"
            placeholder="Maria Santos"
            maxLength={LIMITS.customerName}
            value={customerName}
            onChange={(e) => onCustomerName(cleanText(e.target.value))}
            autoComplete="off"
            aria-invalid={!!errors.customerName}
          />
          {errors.customerName && <p className="field-error">{errors.customerName}</p>}
        </div>

        {lines.length === 0 ? (
          <div className="cart-empty">
            <ShoppingBag size={32} aria-hidden="true" />
            <p>No items yet. Tap Add on a Dish in the Menu.</p>
          </div>
        ) : (
          <ul className="cart-lines">
            {lines.map((line) => (
              <CartLine
                key={line.id}
                line={line}
                pwdOn={pwd.enabled}
                onQtyChange={onQtyChange}
                onNoteChange={onNoteChange}
                onTogglePwd={onTogglePwd}
              />
            ))}
          </ul>
        )}
        {submitted && errors.lineCount && <p className="field-error">{errors.lineCount}</p>}

        {lines.length > 0 && (
          <section className={`cart-addons${addonsOpen ? " is-open" : ""}`}>
            <button
              type="button"
              className="cart-addons__toggle"
              aria-expanded={addonsOpen}
              aria-controls="cart-addons-panel"
              onClick={() => setAddonsOpen((o) => !o)}
            >
              <span className="cart-addons__icon" aria-hidden="true"><Package size={18} /></span>
              <span className="cart-addons__title">
                Containers
              </span>
              {fee > 0 && <span className="cart-addons__fee">+{formatPeso(fee)}</span>}
              <ChevronDown size={18} className="cart-addons__chev" aria-hidden="true" />
            </button>

            {addonsOpen && (
              <ul className="cart-addons__list" id="cart-addons-panel">
                {CONTAINERS.map((c) => {
                  const qty = containers[c.code] ?? 0;
                  return (
                    <li key={c.code} className={`cart-addons__row${qty > 0 ? " is-active" : ""}`}>
                      <span className="cart-addons__name">
                        {c.label}
                        <small>{formatPeso(c.price)} each</small>
                      </span>
                      <div className="cart-stepper" role="group" aria-label={`Quantity of ${c.label}`}>
                        <button
                          type="button"
                          className="cart-stepper__btn"
                          disabled={qty <= 0}
                          onClick={() => onContainerChange(c.code, qty - 1)}
                          aria-label={`Remove one ${c.label}`}
                        >
                          <Minus size={18} aria-hidden="true" />
                        </button>
                        <input
                          type="text"
                          inputMode="numeric"
                          pattern="[0-9]*"
                          className="cart-stepper__qty"
                          value={qty}
                          maxLength={2}
                          onFocus={(e) => e.target.select()}
                          onChange={(e) => onContainerChange(c.code, Number(e.target.value.replace(/\D/g, "")) || 0)}
                          aria-label={`Edit quantity of ${c.label}`}
                        />
                        <button
                          type="button"
                          className="cart-stepper__btn"
                          disabled={qty >= 99}
                          onClick={() => onContainerChange(c.code, qty + 1)}
                          aria-label={`Add one ${c.label}`}
                        >
                          <Plus size={18} aria-hidden="true" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        )}

        {lines.length > 0 && (
          <div className={`cart-pwd${pwd.enabled ? " is-on" : ""}`}>
            <label className="cart-pwd__toggle">
              <input type="checkbox" checked={pwd.enabled} onChange={(e) => onPwdChange({ enabled: e.target.checked })} />
              <span>
                Senior / PWD
                <small>20% off · VAT-exempt</small>
              </span>
            </label>
            {pwd.enabled && (
              <div className="cart-pwd__fields">
                <p className="notice notice--info">Untick dishes the PWD isn't eating. Only ticked items get the discount.</p>
                {submitted && errors.pwdItems && <p className="field-error">{errors.pwdItems}</p>}

                <div className="cart-field">
                  <label className="cart-field__label" htmlFor={pwdNameId}>PWD name <span className="cart-field__hint">Optional</span></label>
                  <input id={pwdNameId} type="text" className="cart-input" maxLength={LIMITS.pwdName} value={pwd.name} onChange={(e) => onPwdChange({ name: cleanText(e.target.value) })} autoComplete="off" aria-invalid={!!errors.pwdName} />
                  {errors.pwdName && <p className="field-error">{errors.pwdName}</p>}
                </div>
                <div className="cart-field">
                  <label className="cart-field__label" htmlFor={pwdIdId}>PWD ID number <span className="cart-field__hint">Optional</span></label>
                  <input id={pwdIdId} type="text" className="cart-input" maxLength={LIMITS.pwdId} value={pwd.id} onChange={(e) => onPwdChange({ id: cleanId(e.target.value) })} autoComplete="off" aria-invalid={!!errors.pwdId} />
                  {errors.pwdId && <p className="field-error">{errors.pwdId}</p>}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      <footer className="cart__footer">
        <div className="cart-summary">
          {hasPwdDiscount && (
            <>
              <p className="cart-summary__row"><span>Subtotal (VAT incl.)</span><span>{formatPeso(totals.subtotal)}</span></p>
              <p className="cart-summary__row"><span>VAT exemption</span><span>−{formatPeso(totals.vatExemption)}</span></p>
              <p className="cart-summary__row"><span>PWD discount (20%)</span><span>−{formatPeso(totals.pwdDiscount)}</span></p>
            </>
          )}
          {fee > 0 && <p className="cart-summary__row"><span>Containers</span><span>{formatPeso(fee)}</span></p>}
          {shipFee > 0 && <p className="cart-summary__row"><span>Delivery fee</span><span>{formatPeso(shipFee)}</span></p>}
          {totals.vatAmount > 0 && (
            <p className="cart-summary__row"><span>VAT 12% included</span><span>{formatPeso(totals.vatAmount)}</span></p>
          )}
          <p className="cart-summary__row cart-summary__row--total">
            <span>Total ({itemCount} {itemCount === 1 ? "item" : "items"})</span>
            <span>{formatPeso(totals.total)}</span>
          </p>
        </div>

        <div className="cart-segment" role="radiogroup" aria-label="When will the customer pay?">
          <button type="button" role="radio" aria-checked={payNow} className="cart-segment__option" onClick={() => onPayTimingChange("now")}>
            <Wallet size={18} aria-hidden="true" /> Pay now
          </button>
          <button type="button" role="radio" aria-checked={!payNow} className="cart-segment__option" onClick={() => onPayTimingChange("later")}>
            <Clock size={18} aria-hidden="true" /> Pay later
          </button>
        </div>
        {!payNow && <p className="notice notice--info">The bill stays Unpaid. Settle later from Tables or Orders after the meal.</p>}

        <div className="cart__actions">
          <button type="button" className="cart__submit" onClick={onSubmit} disabled={lines.length === 0 || isPlacing}>
            {isPlacing ? "Placing…" : payNow ? `Charge ${formatPeso(totals.total)}` : "Place Order"}
          </button>
          <button type="button" className="cart__cancel" onClick={onCancel} disabled={lines.length === 0 || isPlacing}>
            Cancel order
          </button>
        </div>
      </footer>
    </aside>
  );
}