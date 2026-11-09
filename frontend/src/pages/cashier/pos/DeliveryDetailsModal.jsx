import { useId, useMemo, useState } from "react";
import { Bike, ShoppingBag, X } from "lucide-react";
import { useModal } from "../../../hooks/useModal";
import { usePhAddress } from "../../../hooks/usePhAddress";
import {
  cleanMoney, cleanPhone, cleanText, formatPhone, inMinutes, manilaParts, validateDelivery, firstErrorKey, FIELD_LABELS, REQUIRED,
} from "../../../validation/delivery";

const PRESETS = [
  { label: "In 30 min", minutes: 30 },
  { label: "In 1 hour", minutes: 60 },
  { label: "In 2 hours", minutes: 120 },
];

const left = (max, value, unit) => ({ left: Math.max(0, max - value.length), unit, warn: unit === "digit" ? -1 : 10 });

function Field({ id, label, hint, count, error, children }) {
  // An empty required field shows "* Required" beside its label instead of a sentence under it
  const isRequired = error === REQUIRED;
  return (
    <div className="cart-field dd-field">
      <label className="cart-field__label dd-label" htmlFor={id}>
        {label}
        {hint && <span className="cart-field__hint">{hint}</span>}
        {isRequired && (
          <span className="dd-req">
            <span aria-hidden="true">*</span>
            <span className="sr-only"> required</span>
          </span>
        )}
      </label>
      <div className="dd-control">
        {children}
        {count && (
          <span className="dd-count" data-low={count.left <= count.warn} aria-hidden="true">{count.left} left</span>
        )}
      </div>
      {error && !isRequired && <p className="field-error" id={`${id}-err`} role="alert">{error}</p>}
    </div>
  );
}

function SelectBox({ id, value, options, placeholder, disabled, error, onChange, onBlur }) {
  return (
    <select
      id={id}
      className="cart-input dd-select"
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      onBlur={onBlur}
      aria-invalid={!!error}
      aria-describedby={error ? `${id}-err` : undefined}
    >
      <option value="">{placeholder}</option>
      {options.map((name, i) => <option key={`${name}-${i}`} value={name}>{name}</option>)}
    </select>
  );
}

export default function DeliveryDetailsModal({ initial, onSubmit, onClose }) {
  useModal(onClose);
  const uid = useId();
  const id = (k) => `${uid}-${k}`;
  const { data: ph, failed: phFailed } = usePhAddress();
  const [v, setV] = useState(
    () => initial ?? {
      name: "", phone: "", email: "", fulfilment: "delivery",
      province: "", city: "", barangay: "", street: "", zip: "", fee: "", ...inMinutes(45),
    }
  );
  const [touched, setTouched] = useState({});
  const [submitted, setSubmitted] = useState(false);
  const errors = useMemo(() => validateDelivery(v), [v]);
  const isDelivery = v.fulfilment === "delivery";
  const set = (patch) => setV((p) => ({ ...p, ...patch }));
  const err = (k) => {
    const msg = errors[k];
    // City and Barangay are greyed out until the field above is chosen, so don't flag them yet
    const locked = (k === "city" && !v.province) || (k === "barangay" && !v.city);
    if (!msg || locked) return "";
    if (msg === REQUIRED) return submitted ? msg : ""; // empty required fields: only after Continue is pressed
    return submitted || touched[k] ? msg : ""; // wrong format: after the field is left
  };
  const blur = (k) => () => setTouched((t) => ({ ...t, [k]: true }));
  const today = manilaParts(new Date()).date;
  const maxDate = manilaParts(new Date(Date.now() + 30 * 86400000)).date;

  // Province -> City / Municipality -> Barangay
  const provinces = ph ? Object.keys(ph) : [];
  const cities = ph && v.province ? Object.keys(ph[v.province] ?? {}) : [];
  const barangays = ph && v.province && v.city ? ph[v.province]?.[v.city] ?? [] : [];

  const missing = Object.keys(errors);
  const valid = missing.length === 0;

  function focusField(key) {
    const el = document.getElementById(id(key === "when" ? "date" : key));
    if (!el) return;
    if (el.disabled) return focusField(key === "barangay" ? "city" : "province");
    el.focus({ preventScroll: true });
    el.scrollIntoView({
      block: "center",
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    });
  }

  function submit(e) {
    e.preventDefault();
    setSubmitted(true);
    if (valid) {
      onSubmit(v);
      return;
    }
    focusField(firstErrorKey(errors)); // take the cashier to the first field to fix
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form
        className="modal-card delivery-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={id("title")}
        onClick={(e) => e.stopPropagation()}
        onSubmit={submit}
        noValidate
      >
        <div className="modal-header">
          <div>
            <h3 className="modal-title" id={id("title")}>{isDelivery ? "Delivery details" : "Pickup details"}</h3>
            <p className="modal-subtitle">Fill in the Delivery details to Continue to the Menu.</p>
          </div>
          <button type="button" className="modal-close" onClick={onClose} aria-label="Close">
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        <div className="delivery-modal__body">
          <p className="sr-only" role="status" aria-live="polite">
            {submitted && !valid ? `${missing.length} ${missing.length === 1 ? "field needs" : "fields need"} attention: ${missing.map((k) => FIELD_LABELS[k]).join(", ")}.` : ""}
          </p>
          <section className="dd-section" aria-labelledby={id("h-customer")}>
            <h4 className="dd-section__title" id={id("h-customer")}>Customer</h4>
            <div className="dd-grid">
              <Field id={id("name")} label="Name" hint="Optional" count={left(100, v.name, "character")} error={err("name")}>
                <input id={id("name")} className="cart-input" type="text" autoComplete="name" autoFocus
                  maxLength={100} placeholder="Maria Santos" value={v.name}
                  onChange={(e) => set({ name: cleanText(e.target.value) })} onBlur={blur("name")}
                  aria-invalid={!!err("name")} aria-describedby={err("name") ? `${id("name")}-err` : undefined} />
              </Field>
              <Field id={id("phone")} label="Contact Number" required error={err("phone")}>
                <input id={id("phone")} className="cart-input" type="tel" inputMode="tel" autoComplete="tel"
                  placeholder="0917 123 4567" value={formatPhone(v.phone)}
                  onChange={(e) => set({ phone: cleanPhone(e.target.value) })} onBlur={blur("phone")}
                  aria-invalid={!!err("phone")} aria-describedby={err("phone") ? `${id("phone")}-err` : undefined} />
              </Field>
            </div>
            <Field id={id("email")} label="Email" hint="Optional" count={left(120, v.email, "character")} error={err("email")}>
              <input id={id("email")} className="cart-input" type="email" inputMode="email" autoComplete="email"
                maxLength={120} placeholder="name@example.com" value={v.email}
                onChange={(e) => set({ email: cleanText(e.target.value).replace(/\s/g, "") })} onBlur={blur("email")}
                aria-invalid={!!err("email")} aria-describedby={err("email") ? `${id("email")}-err` : undefined} />
            </Field>
          </section>

          <section className="dd-section" aria-labelledby={id("h-type")}>
            <h4 className="dd-section__title" id={id("h-type")}>How will they get it?</h4>
            <div className="dd-seg" role="radiogroup" aria-label="Delivery or pickup">
              <button type="button" role="radio" aria-checked={isDelivery} className="dd-seg__btn" onClick={() => set({ fulfilment: "delivery" })}>
                <Bike size={18} aria-hidden="true" /> Delivery
              </button>
              <button type="button" role="radio" aria-checked={!isDelivery} className="dd-seg__btn" onClick={() => set({ fulfilment: "pickup" })}>
                <ShoppingBag size={18} aria-hidden="true" /> Pickup
              </button>
            </div>
          </section>

          {isDelivery && (
            <section className="dd-section" aria-labelledby={id("h-address")}>
              <h4 className="dd-section__title" id={id("h-address")}>Address</h4>
              {phFailed && <p className="notice notice--error">Couldn't load the address list. Check the connection and reopen this form.</p>}
              <div className="dd-grid">
                <Field id={id("province")} label="Province" required error={err("province")}>
                  <SelectBox id={id("province")} value={v.province} options={provinces}
                    placeholder={ph ? "Select province" : "Loading…"} disabled={!ph} error={err("province")}
                    onChange={(province) => set({ province, city: "", barangay: "" })} onBlur={blur("province")} />
                </Field>
                <Field id={id("city")} label="City / Municipality" required error={err("city")}>
                  <SelectBox id={id("city")} value={v.city} options={cities}
                    placeholder={v.province ? "Select City or Municipality" : "Choose a province first"}
                    disabled={!v.province} error={err("city")}
                    onChange={(city) => set({ city, barangay: "" })} onBlur={blur("city")} />
                </Field>
              </div>
              <Field id={id("barangay")} label="Barangay" required error={err("barangay")}>
                <SelectBox id={id("barangay")} value={v.barangay} options={barangays}
                  placeholder={v.city ? "Select barangay" : "Choose a city or municipality first"}
                  disabled={!v.city} error={err("barangay")}
                  onChange={(barangay) => set({ barangay })} onBlur={blur("barangay")} />
              </Field>
              <Field id={id("street")} label="Street / House / Building" required count={left(120, v.street, "character")} error={err("street")}>
                <input id={id("street")} className="cart-input" type="text" autoComplete="address-line1" maxLength={120}
                  placeholder="House or unit no., street, building" value={v.street}
                  onChange={(e) => set({ street: cleanText(e.target.value) })} onBlur={blur("street")}
                  aria-invalid={!!err("street")} aria-describedby={err("street") ? `${id("street")}-err` : undefined} />
              </Field>
              <div className="dd-grid">
                <Field id={id("zip")} label="Zip code" required error={err("zip")}>
                  <input id={id("zip")} className="cart-input" type="text" inputMode="numeric" autoComplete="postal-code"
                    maxLength={4} placeholder="4217" value={v.zip}
                    onChange={(e) => set({ zip: e.target.value.replace(/\D/g, "").slice(0, 4) })} onBlur={blur("zip")}
                    aria-invalid={!!err("zip")} aria-describedby={err("zip") ? `${id("zip")}-err` : undefined} />
                </Field>
                <Field id={id("fee")} label="Delivery Fee" required error={err("fee")}>
                  <div className="dd-money">
                    <span aria-hidden="true">₱</span>
                    <input id={id("fee")} type="text" inputMode="decimal" autoComplete="off" placeholder="0.00"
                      value={v.fee} onChange={(e) => set({ fee: cleanMoney(e.target.value) })} onBlur={blur("fee")}
                      aria-invalid={!!err("fee")} aria-describedby={err("fee") ? `${id("fee")}-err` : undefined} />
                  </div>
                </Field>
              </div>
            </section>
          )}

          <section className="dd-section" aria-labelledby={id("h-time")}>
            <h4 className="dd-section__title" id={id("h-time")}>{isDelivery ? "Delivery time" : "Pickup time"}</h4>
            <div className="dd-chips" role="group" aria-label="Quick times">
              {PRESETS.map((p) => (
                <button key={p.minutes} type="button" className="dd-chip" onClick={() => set(inMinutes(p.minutes))}>{p.label}</button>
              ))}
            </div>
            <div className="dd-grid">
              <Field id={id("date")} label="Date" required error={err("when")}>
                <input id={id("date")} className="cart-input" type="date" min={today} max={maxDate} value={v.date}
                  onChange={(e) => set({ date: e.target.value })} onBlur={blur("when")} aria-invalid={!!err("when")} />
              </Field>
              <Field id={id("time")} label="Time" required>
                <input id={id("time")} className="cart-input" type="time" step="300" value={v.time}
                  onChange={(e) => set({ time: e.target.value })} onBlur={blur("when")} aria-invalid={!!err("when")} />
              </Field>
            </div>
          </section>
        </div>

        <div className="confirm-actions delivery-modal__foot">
          <button type="button" className="btn-outline" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-solid">
            {initial ? "Save details" : "Continue to Menu"}
          </button>
        </div>
      </form>
    </div>
  );
}