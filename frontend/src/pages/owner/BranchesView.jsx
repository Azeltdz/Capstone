// src/pages/owner/BranchesView.jsx
import { useState } from "react";
import { format } from "date-fns";
import {
  AlertTriangle, Armchair, Banknote, Flag, MapPin, Pencil, Phone, Plus, Power, RotateCcw, Store, Trash2, Users, Clock,
} from "lucide-react";
import StatCard from "../../components/StatCard";
import Dialog from "../../components/Dialog";
import {
  useBranchesSummary,
  useCreateBranch,
  useUpdateBranch,
  useDeleteBranch,
} from "../../hooks/useBranches";
import { formatPeso } from "../../utils/format";
import ManageTablesModal from "./branches/ManageTablesModal";

const EMPTY_FORM = { branch_name: "", location: "", contact_number: "", opens_at: "", closes_at: "" };

function formatHour(t) {
  if (!t) return "";
  const [h, m] = t.slice(0, 5).split(":").map(Number);
  return format(new Date(2000, 0, 1, h, m), "h:mm a");
}

const toMinutes = (t) => {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
};

// Returns { error } when the times can't be saved, or { note } describing an overnight shift.
function checkHours(opens, closes) {
  if (!opens && !closes) return {};
  if (!opens || !closes) return { error: "Set both an opening and a closing time, or leave both empty." };
  const open = toMinutes(opens);
  const close = toMinutes(closes);
  if (open === close) return { error: "Opening and closing time can't be the same." };
  const span = close > open ? close - open : close - open + 1440;
  if (span > 20 * 60) return { error: "A shift can't be longer than 20 hours." };
  const hours = Math.round((span / 60) * 10) / 10;
  return { note: close < open ? `Overnight shift: closes the next morning (${hours} hours open).` : `${hours} hours open.` };
}

function statusFor(branch) {
  if (!branch.is_active) return { label: "Deactivated", variant: "neutral", card: "br-card--off" };
  if (branch.flagged) return { label: "Flagged", variant: "warn", card: "br-card--flag" };
  return { label: "Active", variant: "ok", card: "" };
}

function FormError({ message }) {
  if (!message) return null;
  return (
    <p className="dash-alert" role="alert">
      <AlertTriangle size={16} aria-hidden="true" />
      <span>{message}</span>
    </p>
  );
}

export default function BranchesView() {
  const { data: branches = [], isLoading, error, refetch } = useBranchesSummary();
  const createBranch = useCreateBranch();
  const updateBranch = useUpdateBranch();
  const deleteBranch = useDeleteBranch();

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [editingStaffCount, setEditingStaffCount] = useState(0);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteError, setDeleteError] = useState("");
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [reactivatingId, setReactivatingId] = useState(null);
  const [tablesBranch, setTablesBranch] = useState(null);

  function openAddModal() {
    setEditingId(null);
    setEditingStaffCount(0);
    setForm(EMPTY_FORM);
    setFormError("");
    setModalOpen(true);
  }

  function openEditModal(branch) {
    setEditingId(branch.branch_id);
    setEditingStaffCount(branch.staff_count);
    setForm({
      branch_name: branch.branch_name,
      location: branch.location || "",
      contact_number: branch.contact_number || "",
      opens_at: (branch.opens_at || "").slice(0, 5),
      closes_at: (branch.closes_at || "").slice(0, 5),
    });
    setFormError("");
    setModalOpen(true);
  }

  function closeModal() {
    if (!saving) setModalOpen(false);
  }

  function handleFormChange(field, value) {
    setForm((f) => ({ ...f, [field]: value }));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setFormError("");
    setSaving(true);
    try {
      if (!form.branch_name.trim()) throw new Error("Branch Name is required.");
      const hoursCheck = checkHours(form.opens_at, form.closes_at);
      if (hoursCheck.error) throw new Error(hoursCheck.error);
      if (editingId == null) {
        await createBranch.mutateAsync(form);
      } else {
        await updateBranch.mutateAsync({ id: editingId, ...form });
      }
      setModalOpen(false);
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSaving(false);
    }
  }

  function openDeleteConfirm(branch) {
    setDeleteError("");
    setDeleteTarget(branch);
  }

  function closeDeleteConfirm() {
    if (!deleteBusy) setDeleteTarget(null);
  }

  async function confirmDeleteAction() {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    setDeleteError("");
    try {
      if (deleteTarget.is_active) {
        // Step 1: deactivate only
        await updateBranch.mutateAsync({ id: deleteTarget.branch_id, is_active: false });
      } else {
        // Step 2: already deactivated -> attempt permanent delete
        await deleteBranch.mutateAsync(deleteTarget.branch_id);
      }
      setDeleteTarget(null);
    } catch (err) {
      setDeleteError(err.message);
    } finally {
      setDeleteBusy(false);
    }
  }

  async function handleReactivate(branch) {
    setReactivatingId(branch.branch_id);
    try {
      await updateBranch.mutateAsync({ id: branch.branch_id, is_active: true });
    } finally {
      setReactivatingId(null);
    }
  }

  const active = branches.filter((b) => b.is_active);
  const totalStaff = active.reduce((n, b) => n + Number(b.staff_count || 0), 0);
  const totalSales = active.reduce((n, b) => n + Number(b.sales_today || 0), 0);
  const flaggedCount = active.filter((b) => b.flagged).length;
  const ready = !isLoading && !(error && branches.length === 0);

  const hoursCheck = checkHours(form.opens_at, form.closes_at);

  return (
    <div className="br-page">
      {/* ----- summary ----- */}
      {ready && (
        <section className="kpi-grid" aria-label="Branch summary">
          <StatCard icon={Store} tone="navy" label="Active Branches" value={active.length} change={`${branches.length - active.length} deactivated`} changeType="muted" />
          <StatCard icon={Users} tone="blue" label="Total Staff" value={totalStaff} change="Across active Branches" changeType="muted" />
          <StatCard icon={Banknote} tone="green" label="Today's Sales" value={formatPeso(totalSales)} change="Active Branches combined" changeType="muted" />
          <StatCard
            icon={Flag}
            tone="orange"
            label="Flagged"
            value={flaggedCount}
            change={flaggedCount ? "Below usual pace today" : "All on usual pace"}
            changeType={flaggedCount ? "warn" : "up"}
            trend={flaggedCount ? "alert" : "ok"}
          />
        </section>
      )}

      {/* ----- header ----- */}
      <div className="br-head">
        <h3 className="br-head__title">
          Branches
          {ready && <span className="panel-chip">{branches.length}</span>}
        </h3>
        <button type="button" className="ui-btn ui-btn--primary" onClick={openAddModal}>
          <Plus size={16} aria-hidden="true" /> Add branch
        </button>
      </div>

      {/* ----- cards ----- */}
      {isLoading ? (
        <div className="br-grid" aria-busy="true" aria-label="Loading branches">
          {Array.from({ length: 2 }, (_, i) => <div key={i} className="skeleton br-skeleton" />)}
        </div>
      ) : error && branches.length === 0 ? (
        <div className="ui-state ui-state--error" role="alert">
          <span className="ui-state__icon" aria-hidden="true"><AlertTriangle size={22} /></span>
          <p className="ui-state__title">Couldn't load branches</p>
          <p className="ui-state__text">{error.message}</p>
          <button type="button" className="ui-btn" onClick={() => refetch?.()}>Try again</button>
        </div>
      ) : branches.length === 0 ? (
        <div className="ui-state">
          <span className="ui-state__icon" aria-hidden="true"><Store size={22} /></span>
          <p className="ui-state__title">No branches yet</p>
          <p className="ui-state__text">Add your first branch to start taking orders.</p>
          <button type="button" className="ui-btn ui-btn--primary" onClick={openAddModal}>
            <Plus size={16} aria-hidden="true" /> Add branch
          </button>
        </div>
      ) : (
        <div className="br-grid">
          {branches.map((b) => {
            const { label, variant, card } = statusFor(b);
            const flaggedActive = b.flagged && b.is_active;
            return (
              <article className={`br-card ${card}`} key={b.branch_id}>
                <header className="br-card__head">
                  <div className="br-card__title">
                    <h4 className="br-card__name">{b.branch_name}</h4>
                    {b.location && (
                      <p className="br-card__line"><MapPin size={14} aria-hidden="true" /> {b.location}</p>
                    )}
                  </div>
                  <span className={`ui-chip ui-chip--${variant}`}>{label}</span>
                </header>

                <dl className="br-stats">
                  <div className="br-stat">
                    <dt><Users size={14} aria-hidden="true" /> Staff</dt>
                    <dd>{b.staff_count}</dd>
                  </div>
                  <div className="br-stat">
                    <dt><Armchair size={14} aria-hidden="true" /> Tables</dt>
                    <dd>{b.table_count || "None"}</dd>
                  </div>
                  <div className={`br-stat${flaggedActive ? " br-stat--warn" : ""}`}>
                    <dt><Banknote size={14} aria-hidden="true" /> Today</dt>
                    <dd>{formatPeso(b.sales_today)}</dd>
                  </div>
                </dl>

                <p className="br-card__line">
                  <Phone size={14} aria-hidden="true" /> {b.contact_number || "No contact number"}
                </p>

                <p className="br-card__line">
                  <Clock size={14} aria-hidden="true" />{" "}
                  {b.opens_at && b.closes_at ? `${formatHour(b.opens_at)} to ${formatHour(b.closes_at)}` : "No opening hours set"}
                </p>

                <div className="br-card__actions">
                  {b.is_active ? (
                    <>
                      <button type="button" className="ui-btn" onClick={() => setTablesBranch(b)}>
                        <Armchair size={16} aria-hidden="true" /> Manage tables
                      </button>
                      <button
                        type="button"
                        className="ui-icon-btn"
                        onClick={() => openEditModal(b)}
                        aria-label={`Edit ${b.branch_name}`}
                        title="Edit"
                      >
                        <Pencil size={18} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="ui-icon-btn ui-icon-btn--danger"
                        onClick={() => openDeleteConfirm(b)}
                        aria-label={`Deactivate ${b.branch_name}`}
                        title="Deactivate"
                      >
                        <Power size={18} aria-hidden="true" />
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="ui-btn ui-btn--primary"
                        onClick={() => handleReactivate(b)}
                        disabled={reactivatingId === b.branch_id}
                      >
                        <RotateCcw size={16} aria-hidden="true" />
                        {reactivatingId === b.branch_id ? "Reactivating…" : "Reactivate"}
                      </button>
                      <button
                        type="button"
                        className="ui-icon-btn ui-icon-btn--danger"
                        onClick={() => openDeleteConfirm(b)}
                        aria-label={`Delete ${b.branch_name} permanently`}
                        title="Delete permanently"
                      >
                        <Trash2 size={18} aria-hidden="true" />
                      </button>
                    </>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* ----- add / edit dialog ----- */}
      {modalOpen && (
        <Dialog
          title={editingId == null ? "Add branch" : "Edit branch"}
          subtitle={editingId == null ? "A new branch starts with no tables." : form.branch_name || undefined}
          size="sm"
          busy={saving}
          onClose={closeModal}
          onSubmit={handleSubmit}
          footer={
            <>
              <button type="button" className="ui-btn" onClick={closeModal} disabled={saving}>Cancel</button>
              <button type="submit" className="ui-btn ui-btn--primary" disabled={saving || !!hoursCheck.error}>
                {saving ? "Saving…" : editingId == null ? "Create branch" : "Save changes"}
              </button>
            </>
          }
        >
          <div className="ui-form">
            <label className="ui-field">
              <span className="ui-field__label">Branch name</span>
              <input
                className="ui-input"
                type="text"
                value={form.branch_name}
                onChange={(e) => handleFormChange("branch_name", e.target.value)}
                placeholder="e.g. Alangilan"
                autoFocus
              />
            </label>

            <label className="ui-field">
              <span className="ui-field__label">Location <span className="ui-field__hint">Optional</span></span>
              <input
                className="ui-input"
                type="text"
                value={form.location}
                onChange={(e) => handleFormChange("location", e.target.value)}
                placeholder="e.g. Bauan, Batangas"
              />
            </label>

            <label className="ui-field">
              <span className="ui-field__label">Contact number <span className="ui-field__hint">Optional</span></span>
              <input
                className="ui-input"
                type="tel"
                inputMode="tel"
                value={form.contact_number}
                onChange={(e) => handleFormChange("contact_number", e.target.value)}
                placeholder="09XX-XXX-XXXX"
              />
            </label>

            <div className="ui-row">
              <label className="ui-field">
                <span className="ui-field__label">Opens at <span className="ui-field__hint">Optional</span></span>
                <input
                  className="ui-input"
                  type="time"
                  value={form.opens_at}
                  aria-invalid={!!hoursCheck.error}
                  onChange={(e) => handleFormChange("opens_at", e.target.value)}
                />
              </label>
              <label className="ui-field">
                <span className="ui-field__label">Closes at <span className="ui-field__hint">Optional</span></span>
                <input
                  className="ui-input"
                  type="time"
                  value={form.closes_at}
                  aria-invalid={!!hoursCheck.error}
                  onChange={(e) => handleFormChange("closes_at", e.target.value)}
                />
              </label>
            </div>

            {hoursCheck.error ? (
              <p className="ui-field__error" role="alert">{hoursCheck.error}</p>
            ) : hoursCheck.note ? (
              <p className="ui-note" role="status">{hoursCheck.note}</p>
            ) : (
              <p className="ui-note">Leave both empty for no limit. Owners are never limited.</p>
            )}
            <p className="ui-note">
              Cashiers can sign in from 30 minutes before opening until 1 hour after closing, so late bills can be finished.
            </p>

            {editingId != null && (
              <p className="ui-note">
                {editingStaffCount} staff assigned. This is set from Staff accounts: assign or remove staff there to change it.
              </p>
            )}

            <FormError message={formError} />
          </div>
        </Dialog>
      )}

      {/* ----- deactivate / delete dialog ----- */}
      {deleteTarget && (
        <Dialog
          title={!deleteTarget.is_active ? "Delete branch permanently?" : "Deactivate branch?"}
          size="sm"
          role="alertdialog"
          busy={deleteBusy}
          onClose={closeDeleteConfirm}
          footer={
            <>
              <button type="button" className="ui-btn" onClick={closeDeleteConfirm} disabled={deleteBusy}>Cancel</button>
              <button type="button" className="ui-btn ui-btn--danger" onClick={confirmDeleteAction} disabled={deleteBusy} autoFocus>
                {!deleteTarget.is_active ? <Trash2 size={16} aria-hidden="true" /> : <Power size={16} aria-hidden="true" />}
                {deleteBusy ? "Working…" : !deleteTarget.is_active ? "Delete permanently" : "Deactivate branch"}
              </button>
            </>
          }
        >
          <div className="ui-form">
            {deleteTarget.is_active ? (
              <p className="ui-message">
                <strong>{deleteTarget.branch_name}</strong> will be marked <strong>Deactivated</strong> and hidden from
                normal operations. Its cashiers are signed out and can't sign in or take orders until it is reactivated.
                Nothing is permanently removed: you can reactivate it later, or delete it for good once it's deactivated.
              </p>
            ) : (
              <p className="ui-message">
                <strong>{deleteTarget.branch_name}</strong> is already deactivated. This will permanently delete it and
                its record, but only if it has no staff, tables, inventory or transaction history.{" "}
                <strong>This can't be undone.</strong>
              </p>
            )}
            <FormError message={deleteError} />
          </div>
        </Dialog>
      )}

      {tablesBranch && <ManageTablesModal branch={tablesBranch} onClose={() => setTablesBranch(null)} />}
    </div>
  );
}