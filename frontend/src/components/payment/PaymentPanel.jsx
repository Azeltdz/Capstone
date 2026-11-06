import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Banknote, Camera, Smartphone, X } from "lucide-react";
import { formatPeso, formatPesoWhole } from "../../utils/format";
import { cashSuggestions } from "../../utils/pricing";
import { sanitizeMoneyTyping, validateCash } from "../../validation/orderSchemas";
import { cleanGcashRef, formatGcashRef, gcashRefError } from "../../validation/gcash";
import { proofError } from "../../validation/proof";

const METHODS = [
  { value: "cash", label: "Cash", Icon: Banknote },
  { value: "gcash", label: "GCash", Icon: Smartphone },
];

export default function PaymentPanel({
  total, method, onMethodChange, cashInput, onCashChange, refInput = "", 
  onRefChange = () => {}, disabled = false, autoFocus = false, proofFile = null, onProofChange = () => {},
}) {
  const uid = useId();
  const fileRef = useRef(null);
  const [proofMsg, setProofMsg] = useState("");
  const preview = useMemo(() => (proofFile ? URL.createObjectURL(proofFile) : null), [proofFile]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  function pickProof(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const err = proofError(file);
    setProofMsg(err);
    if (!err) onProofChange(file);
  }
  const cashId = `${uid}-cash`;
  const resultId = `${uid}-result`;
  const refId = `${uid}-ref`;
  const refResultId = `${uid}-ref-result`;
  const cash = method === "cash" ? validateCash(cashInput, total) : null;
  const quick = cashSuggestions(total);
  const refError = method === "gcash" ? gcashRefError(refInput) : "";

  return (
    <div className="pay-form">
      <div className="pay-methods" role="radiogroup" aria-label="Payment method">
        {METHODS.map(({ value, label, Icon }) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={method === value}
            className="pay-method"
            onClick={() => onMethodChange(value)}
            disabled={disabled}
          >
            <Icon size={18} aria-hidden="true" /> {label}
          </button>
        ))}
      </div>

      {method === "cash" && (
        <>
          <label className="pay-label" htmlFor={cashId}>Cash received</label>
          <div className={`pay-cash ${cash?.error ? "has-error" : ""}`}>
            <span aria-hidden="true">₱</span>
            <input
              id={cashId}
              type="text"
              inputMode="decimal"
              autoComplete="off"
              placeholder="0.00"
              value={cashInput}
              onChange={(e) => onCashChange(sanitizeMoneyTyping(e.target.value))}
              disabled={disabled}
              autoFocus={autoFocus}
              aria-invalid={!!cash?.error}
              aria-describedby={resultId}
            />
          </div>

          <div className="pay-quick" role="group" aria-label="Quick amounts">
            <button type="button" className="pay-chip" onClick={() => onCashChange(String(total))} disabled={disabled}>Exact</button>
            {quick.map((v) => (
              <button key={v} type="button" className="pay-chip" onClick={() => onCashChange(String(v))} disabled={disabled}>
                {formatPesoWhole(v)}
              </button>
            ))}
          </div>

          <div id={resultId} className="pay-result" aria-live="polite">
            {cash?.error && <p className="notice notice--error">{cash.error}</p>}
            {cash?.empty && <p className="pay-hint">Type what the customer handed over.</p>}
            {cash?.short !== undefined && <p className="pay-short">Short by <strong>{formatPeso(cash.short)}</strong></p>}
            {cash?.change !== undefined && <p className="pay-change">Change <strong>{formatPeso(cash.change)}</strong></p>}
          </div>
        </>
      )}

      {method === "gcash" && (
        <>
          <label className="pay-label" htmlFor={refId}>GCash Reference Number</label>
          <div className={`pay-cash ${refInput && refError ? "has-error" : ""}`}>
            <span aria-hidden="true">#</span>
            <input
              id={refId}
              type="text"
              inputMode="numeric"
              autoComplete="off"
              placeholder="1234 567 890123"
              value={formatGcashRef(refInput)}
              onChange={(e) => onRefChange(cleanGcashRef(e.target.value))}
              disabled={disabled}
              autoFocus={autoFocus}
              aria-invalid={Boolean(refInput && refError)}
              aria-describedby={refResultId}
            />
          </div>

          <div id={refResultId} className="pay-result" aria-live="polite">
            {!refInput && <p className="pay-hint">Type the 13-digit Ref. No. from the customer's GCash receipt.</p>}
            {refInput && refError && <p className="pay-short">{refError}</p>}
            <p className="notice notice--info">
              <Smartphone size={18} aria-hidden="true" />
              The customer pays exactly {formatPeso(total)} by GCash. Confirm once the transfer shows on your phone.
            </p>
          </div>

          <div className="pay-proof">
            <span className="pay-label">Proof of payment <span className="pay-optional">Optional</span></span>
            <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" capture="environment"
              hidden onChange={pickProof} disabled={disabled} />
            {proofFile ? (
              <div className="pay-proof__preview">
                <img src={preview} alt="GCash receipt preview" />
                <div className="pay-proof__meta">
                  <strong>{proofFile.name}</strong>
                  <button type="button" className="pay-proof__link" onClick={() => fileRef.current?.click()} disabled={disabled}>Change photo</button>
                </div>
                <button type="button" className="pay-proof__remove" aria-label="Remove photo" onClick={() => { onProofChange(null); setProofMsg(""); }} disabled={disabled}>
                  <X size={18} aria-hidden="true" />
                </button>
              </div>
            ) : (
              <button type="button" className="pay-proof__btn" onClick={() => fileRef.current?.click()} disabled={disabled}>
                <Camera size={18} aria-hidden="true" />
                <span>Attach GCash receipt photo</span>
              </button>
            )}
            {proofMsg && <p className="notice notice--error" role="alert">{proofMsg}</p>}
          </div>
        </>
      )}
    </div>
  );
}