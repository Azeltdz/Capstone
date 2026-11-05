import { useState } from "react";
import toast from "react-hot-toast";
import { AlertTriangle, EyeOff, Trash2 } from "lucide-react";
import Dialog from "../../../components/Dialog";
import { useDeleteMenuItem, useUpdateMenuItem } from "../../../hooks/useMenuItems";

export default function DeleteItemModal({ item, onClose }) {
  const remove = useDeleteMenuItem();
  const hide = useUpdateMenuItem();
  const [error, setError] = useState("");
  const [hasHistory, setHasHistory] = useState(false);
  const busy = remove.isPending || hide.isPending;

  async function confirmDelete() {
    setError("");
    try {
      await remove.mutateAsync(item.item_id);
      toast.success(`${item.item_name} deleted`);
      onClose();
    } catch (err) {
      setError(err.message);
      setHasHistory(err.status === 409);
    }
  }

  async function hideInstead() {
    setError("");
    try {
      await hide.mutateAsync({ id: item.item_id, body: JSON.stringify({ is_available: false }) });
      toast.success(`${item.item_name} hidden from the menu`);
      onClose();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <Dialog
      title="Delete menu item?"
      size="sm"
      role="alertdialog"
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="ui-btn" onClick={onClose} disabled={busy}>Cancel</button>
          {hasHistory ? (
            <button type="button" className="ui-btn ui-btn--primary" onClick={hideInstead} disabled={busy}>
              <EyeOff size={16} aria-hidden="true" /> {hide.isPending ? "Hiding…" : "Hide from menu instead"}
            </button>
          ) : (
            <button type="button" className="ui-btn ui-btn--danger" onClick={confirmDelete} disabled={busy} autoFocus>
              <Trash2 size={16} aria-hidden="true" /> {remove.isPending ? "Deleting…" : "Delete"}
            </button>
          )}
        </>
      }
    >
      <div className="ui-form">
        <p className="ui-message">
          <strong>{item.item_name}</strong> and its recipe will be removed. This can't be undone. Items with sales
          history can't be deleted, but they can be hidden.
        </p>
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