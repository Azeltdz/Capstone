import { useId } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { useModal } from "../hooks/useModal";

export default function Dialog({ title, subtitle, onClose, busy = false, size = "md", role = "dialog", onSubmit, footer, children }) {
  const titleId = useId();
  const close = () => {
    if (!busy) onClose();
  };
  useModal(close);

  const Panel = onSubmit ? "form" : "div";
  const panelProps = onSubmit ? { onSubmit, noValidate: true } : {};

  return createPortal(
    <div className="dash-modal" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <Panel
        className={`dash-modal__panel dash-modal__panel--${size}`}
        role={role}
        aria-modal="true"
        aria-labelledby={titleId}
        {...panelProps}
      >
        <header className="dash-modal__head">
          <div>
            <h3 className="dash-modal__title" id={titleId}>{title}</h3>
            {subtitle && <p className="dash-modal__sub">{subtitle}</p>}
          </div>
          <button type="button" className="dash-modal__close" onClick={close} disabled={busy} aria-label="Close">
            <X size={20} aria-hidden="true" />
          </button>
        </header>
        <div className="dash-modal__body">{children}</div>
        {footer && <footer className="dash-modal__foot">{footer}</footer>}
      </Panel>
    </div>,
    document.body
  );
}