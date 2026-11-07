import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Banknote, Camera, Hash, ImagePlus, Smartphone, X } from "lucide-react";
import { formatPeso, formatPesoWhole } from "../../utils/format";
import { cashSuggestions } from "../../utils/pricing";
import { sanitizeMoneyTyping, validateCash } from "../../validation/orderSchemas";
import { cleanGcashRef, formatGcashRef, gcashRefError } from "../../validation/gcash";
import { proofError } from "../../validation/proof";

const METHODS = [
  { value: "cash", label: "Cash", Icon: Banknote },
  { value: "gcash", label: "GCash", Icon: Smartphone },
];

// True on phones and tablets (touch). "Take photo" is hidden on laptops, where it can't open the camera.
function useTouchDevice() {
  const query = "(any-pointer: coarse)";
  const [touch, setTouch] = useState(() => typeof window !== "undefined" && !!window.matchMedia?.(query).matches);
  useEffect(() => {
    const mq = window.matchMedia?.(query);
    if (!mq) return undefined;
    const on = (e) => setTouch(e.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return touch;
}

export default function PaymentPanel({
  total, method, onMethodChange, cashInput, onCashChange,
  refInput = "", onRefChange = () => {},
  proofMode = "reference", onProofModeChange = () => {},
  proofFile = null, onProofChange = () => {},
  disabled = false, autoFocus = false,
}) {
  const uid = useId();
  const cashId = `${uid}-cash`;
  const resultId = `${uid}-result`;
  const refId = `${uid}-ref`;
  const refResultId = `${uid}-ref-result`;
  const cameraRef = useRef(null);
  const fileRef = useRef(null);
  const canTakePhoto = useTouchDevice();
  const [proofMsg, setProofMsg] = useState("");
  const preview = useMemo(() => (proofFile ? URL.createObjectURL(proofFile) : null), [proofFile]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  const cash = method === "cash" ? validateCash(cashInput, total) : null;
  const quick = cashSuggestions(total);
  const refError = method === "gcash" && proofMode === "reference" ? gcashRefError(refInput) : "";

  function pickProof(e) {
    const file = e.target.files?.[0];
    e.target.value = ""; // lets the same photo be picked again
    if (!file) return;
    const err = proofError(file);
    setProofMsg(err);
    if (!err) onProofChange(file);
  }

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
            {cash?.empty && <p className="pay-hint">Type what the Customer handed over.</p>}
            {cash?.short !== undefined && <p className="pay-short">Short by <strong>{formatPeso(cash.short)}</strong></p>}
            {cash?.change !== undefined && <p className="pay-change">Change <strong>{formatPeso(cash.change)}</strong></p>}
          </div>
        </>
      )}

      {method === "gcash" && (
        <>
          <p className="notice notice--info">
            <Smartphone size={18} aria-hidden="true" />
            The Customer pays exactly {formatPeso(total)} by GCash
          </p>

          <div className="pay-proofmode" role="radiogroup" aria-label="How to record the GCash payment">
            <button type="button" role="radio" aria-checked={proofMode === "photo"} className="pay-proofmode__btn"
              onClick={() => onProofModeChange("photo")} disabled={disabled}>
              <Camera size={16} aria-hidden="true" /> Photo
            </button>
            <button type="button" role="radio" aria-checked={proofMode === "reference"} className="pay-proofmode__btn"
              onClick={() => onProofModeChange("reference")} disabled={disabled}>
              <Hash size={16} aria-hidden="true" /> Reference
            </button>
          </div>

          {proofMode === "reference" && (
            <div>
              <label className="pay-label" htmlFor={refId}>GCash Reference Number</label>
              <div className={`pay-cash ${refError ? "has-error" : ""}`}>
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
                  aria-invalid={!!refError}
                  aria-describedby={refResultId}
                />
              </div>
              <div id={refResultId} className="pay-result" aria-live="polite">
                {refError && <p className="notice notice--error">{refError}</p>}
              </div>
            </div>
          )}

          {proofMode === "photo" && (
            <div className="pay-proof">
              <input ref={cameraRef} type="file" accept="image/jpeg,image/png,image/webp" capture="environment" hidden onChange={pickProof} />
              <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={pickProof} />

              {proofFile ? (
                <div className="pay-proof__preview">
                  <img src={preview} alt="GCash receipt preview" />
                  <div className="pay-proof__meta">
                    <strong>{proofFile.name}</strong>
                    <small>Ready to upload when you confirm</small>
                  </div>
                  <button type="button" className="pay-proof__remove" aria-label="Remove photo"
                    onClick={() => { onProofChange(null); setProofMsg(""); }} disabled={disabled}>
                    <X size={18} aria-hidden="true" />
                  </button>
                </div>
              ) : (
                <div className="pay-photo-actions">
                  {canTakePhoto && (
                    <button type="button" className="pay-proof__btn pay-proof__btn--primary" onClick={() => cameraRef.current?.click()} disabled={disabled}>
                      <Camera size={18} aria-hidden="true" /> <span>Take GCash receipt photo</span>
                    </button>
                  )}
                  <button type="button" className="pay-proof__btn" onClick={() => fileRef.current?.click()} disabled={disabled}>
                    <ImagePlus size={18} aria-hidden="true" /> <span>Attach GCash receipt photo</span>
                  </button>
                  <p className="pay-hint">Photograph the customer's GCash receipt. The order can't be confirmed until a photo is chosen.</p>
                </div>
              )}
              {proofMsg && <p className="notice notice--error" role="alert">{proofMsg}</p>}
            </div>
          )}
        </>
      )}
    </div>
  );
}