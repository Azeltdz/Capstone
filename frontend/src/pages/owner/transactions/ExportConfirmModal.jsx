import { createPortal } from "react-dom";
import { Download, X } from "lucide-react";
import { useModal } from "../../../hooks/useModal";

export default function ExportConfirmModal({ count, busy, onCancel, onConfirm }) {
  useModal(() => {
    if (!busy) onCancel();
  });

  return createPortal(
    <div className="dash-modal" onClick={() => !busy && onCancel()}>
      <div
        className="dash-modal__panel dash-modal__panel--sm"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="export-title"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="dash-modal__head">
          <h3 className="dash-modal__title" id="export-title">Export transactions?</h3>
          <button type="button" className="dash-modal__close" onClick={onCancel} disabled={busy} aria-label="Close">
            <X size={20} aria-hidden="true" />
          </button>
        </header>

        <div className="dash-modal__body">
          <div className="txn-confirm">
            <span className="txn-confirm__icon" aria-hidden="true"><Download size={20} /></span>
            <p className="txn-confirm__text">
              This downloads a CSV of all {count.toLocaleString()} transaction{count === 1 ? "" : "s"} matching your
              current filters and search, not just the page you're viewing.
            </p>
          </div>
        </div>

        <footer className="dash-modal__foot">
          <button type="button" className="ui-btn" onClick={onCancel} disabled={busy}>Cancel</button>
          <button type="button" className="ui-btn ui-btn--primary" onClick={onConfirm} disabled={busy} autoFocus>
            <Download size={16} aria-hidden="true" /> {busy ? "Preparing…" : "Export CSV"}
          </button>
        </footer>
      </div>
    </div>,
    document.body
  );
}