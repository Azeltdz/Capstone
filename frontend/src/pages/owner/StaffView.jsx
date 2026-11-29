// src/pages/owner/StaffView.jsx
import { useMemo, useState } from "react";
import toast from "react-hot-toast";
import { format } from "date-fns";
import {
  AlertTriangle, Clock, Filter, FilterX, Pencil, Power, RefreshCw, Search, SearchX, ShieldCheck, Store,
  UserCheck, UserPlus, Users, X, Check, Copy, KeyRound, LockOpen
} from "lucide-react";
import StatCard from "../../components/StatCard";
import Dialog from "../../components/Dialog";
import Pagination from "../../components/Pagination";
import { useAuth } from "../../context/AuthContext";
import { useBranches } from "../../hooks/useBranches";
import {
  useStaffList,
  useCreateStaff,
  useUpdateStaff,
  useDeactivateStaff,
  useActivateStaff,
  useResetStaffPassword,
  useUnlockStaff,
} from "../../hooks/useStaff";
import { initialsOf } from "../../utils/format";

const EMPTY_ADD_FORM = { full_name: "", user_name: "", password: "", role: "cashier", branch_id: "" };
const ROLES = [
  { value: "cashier", label: "Cashier" },
  { value: "owner", label: "Owner" },
  { value: "kitchen", label: "Kitchen" },
];
const ROLE_FILTERS = [
  { value: "all", label: "All roles" },
  { value: "cashier", label: "Cashiers" },
  { value: "owner", label: "Owners" },
  { value: "kitchen", label: "Kitchen" },
];
const STATUS_FILTERS = [
  { value: "all", label: "All accounts" },
  { value: "active", label: "Active" },
  { value: "inactive", label: "Deactivated" },
];

const ROLE_LABEL = { owner: "Owner", cashier: "Cashier", kitchen: "Kitchen" };
const ROLE_CHIP = { owner: "ui-chip--purple", cashier: "ui-chip--info", kitchen: "ui-chip--ok" };

function RoleField({ value, onChange }) {
  return (
    <div className="ui-field">
      <span className="ui-field__label">Role</span>
      <div className="ui-segment" role="radiogroup" aria-label="Role">
        {ROLES.map((r) => (
          <button
            key={r.value}
            type="button"
            role="radio"
            aria-checked={value === r.value}
            className="ui-segment__option"
            onClick={() => onChange(r.value)}
          >
            {r.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function BranchField({ value, onChange, branches }) {
  return (
    <label className="ui-field">
      <span className="ui-field__label">Branch</span>
      <select className="ui-input" value={value} onChange={(e) => onChange(e.target.value)}>
        {branches.length === 0 && <option value="">No active branches</option>}
        {branches.map((b) => (
          <option key={b.branch_id} value={String(b.branch_id)}>{b.branch_name}</option>
        ))}
      </select>
    </label>
  );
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

export default function StaffView() {
  const { user: currentUser } = useAuth();
  const { data: staff = [], isLoading, error, refetch, isFetching, dataUpdatedAt } = useStaffList();
  const { data: branches = [] } = useBranches();

  const createStaff = useCreateStaff();
  const updateStaff = useUpdateStaff();
  const deactivateStaff = useDeactivateStaff();
  const activateStaff = useActivateStaff();

  const activeBranches = useMemo(() => branches.filter((b) => b.is_active), [branches]);

  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [pageSize, setPageSize] = useState(10);

  const [showAddModal, setShowAddModal] = useState(false);
  const [addForm, setAddForm] = useState(EMPTY_ADD_FORM);
  const [addError, setAddError] = useState("");

  const [editingRow, setEditingRow] = useState(null);
  const [editForm, setEditForm] = useState({ full_name: "", role: "cashier", branch_id: "" });
  const [editError, setEditError] = useState("");

  const [busyId, setBusyId] = useState(null);
  const [confirmRow, setConfirmRow] = useState(null);
  const [confirmError, setConfirmError] = useState("");

  const resetStaff = useResetStaffPassword();
  const [resetRow, setResetRow] = useState(null);
  const [resetResult, setResetResult] = useState(null); // { password, expires_at }
  const [resetError, setResetError] = useState("");
  const [copied, setCopied] = useState(false);

  const unlockStaff = useUnlockStaff();
  const [unlockRow, setUnlockRow] = useState(null);
  const [unlockError, setUnlockError] = useState("");

  function branchName(branchId) {
    return branches.find((b) => b.branch_id === branchId)?.branch_name || "—";
  }

  function openAddModal() {
    setAddForm({ ...EMPTY_ADD_FORM, branch_id: String(activeBranches[0]?.branch_id ?? "") });
    setAddError("");
    setShowAddModal(true);
  }

  async function handleAddSubmit(e) {
    e.preventDefault();
    setAddError("");
    try {
      if (!addForm.full_name.trim()) throw new Error("Full name is required.");
      if (addForm.user_name.trim().length < 3) throw new Error("Username must be at least 3 characters.");
      if (addForm.password.length < 6) throw new Error("Password must be at least 6 characters.");
      if (addForm.role !== "owner" && !addForm.branch_id) throw new Error("Please choose a branch.");

      await createStaff.mutateAsync({
        full_name: addForm.full_name.trim(),
        user_name: addForm.user_name.trim(),
        password: addForm.password,
        role: addForm.role,
        ...(addForm.role !== "owner" ? { branch_id: Number(addForm.branch_id) } : {}),
      });
      setShowAddModal(false);
    } catch (err) {
      setAddError(err.message);
    }
  }

  function openEdit(row) {
    setEditingRow(row);
    setEditForm({
      full_name: row.full_name,
      role: row.role,
      branch_id: activeBranches.some((b) => b.branch_id === row.branch_id)
        ? String(row.branch_id)
        : String(activeBranches[0]?.branch_id ?? ""),
    });
    setEditError("");
  }

  function handleEditRoleChange(newRole) {
    setEditForm((prev) => ({
      ...prev,
      role: newRole,
      branch_id:
        newRole !== "owner" && !prev.branch_id
          ? String(activeBranches[0]?.branch_id ?? "")
          : prev.branch_id,
    }));
  }

  async function handleEditSubmit(e) {
    e.preventDefault();
    setEditError("");
    try {
      if (!editForm.full_name.trim()) throw new Error("Full name is required.");
      if (editForm.role !== "owner" && !editForm.branch_id) throw new Error("Please choose a branch.");

      await updateStaff.mutateAsync({
        id: editingRow.user_id,
        full_name: editForm.full_name.trim(),
        role: editForm.role,
        branch_id: editForm.role !== "owner" ? Number(editForm.branch_id) : null,
      });
      setEditingRow(null);
    } catch (err) {
      setEditError(err.message);
    }
  }

  function askToggle(row) {
    setConfirmError("");
    setConfirmRow(row);
  }

  function closeConfirm() {
    if (busyId === null) setConfirmRow(null);
  }

  async function confirmToggle() {
    const row = confirmRow;
    if (!row) return;
    setBusyId(row.user_id);
    setConfirmError("");
    try {
      if (row.is_active) await deactivateStaff.mutateAsync(row.user_id);
      else await activateStaff.mutateAsync(row.user_id);
      toast.success(`${row.full_name} ${row.is_active ? "deactivated" : "activated"}`);
      setConfirmRow(null);
    } catch (err) {
      setConfirmError(err.message || "Something went wrong. Please try again.");
    } finally {
      setBusyId(null);
    }
  }

  function askReset(row) {
    setResetError("");
    setResetResult(null);
    setCopied(false);
    setResetRow(row);
  }

  function closeReset() {
    if (resetStaff.isPending) return;
    setResetRow(null);
    setResetResult(null);
  }

  async function confirmReset() {
    setResetError("");
    try {
      const data = await resetStaff.mutateAsync(resetRow.user_id);
      setResetResult({ password: data.temporary_password, expires_at: data.expires_at });
    } catch (err) {
      setResetError(err.message || "Couldn't reset the password. Please try again.");
    }
  }

  async function copyPassword() {
    try {
      await navigator.clipboard.writeText(resetResult.password);
      setCopied(true);
      toast.success("Password copied");
    } catch {
      toast.error("Couldn't copy. Select the password and copy it by hand.");
    }
  }

  function askUnlock(row) {
    setUnlockError("");
    setUnlockRow(row);
  }

  function closeUnlock() {
    if (!unlockStaff.isPending) setUnlockRow(null);
  }

  async function confirmUnlock() {
    setUnlockError("");
    try {
      await unlockStaff.mutateAsync(unlockRow.user_id);
      toast.success(`${unlockRow.full_name} can sign in again`);
      setUnlockRow(null);
    } catch (err) {
      setUnlockError(err.message || "Couldn't unlock the account. Please try again.");
    }
  }

  // ---------- filtering + paging ----------
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return staff.filter(
      (s) =>
        (roleFilter === "all" || s.role === roleFilter) &&
        (statusFilter === "all" || (statusFilter === "active") === s.is_active) &&
        (!q || s.full_name.toLowerCase().includes(q) || s.user_name.toLowerCase().includes(q))
    );
  }, [staff, search, roleFilter, statusFilter]);

  const filterKey = JSON.stringify({ search, roleFilter, statusFilter, pageSize });
  const [pageState, setPageState] = useState({ key: filterKey, page: 1 });
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const page = Math.min(pageState.key === filterKey ? pageState.page : 1, pageCount);
  const pageRows = filtered.slice((page - 1) * pageSize, page * pageSize);

  const hasFilters = search !== "" || roleFilter !== "all" || statusFilter !== "all";
  function clearFilters() {
    setSearch("");
    setRoleFilter("all");
    setStatusFilter("all");
  }

  const total = staff.length;
  const activeAccounts = staff.filter((s) => s.is_active).length;
  const cashiers = staff.filter((s) => s.role !== "owner").length;
  const owners = staff.filter((s) => s.role === "owner").length;
  const branchCount = new Set(staff.filter((s) => s.branch_id).map((s) => s.branch_id)).size;
  const updatedLabel = dataUpdatedAt ? format(new Date(dataUpdatedAt), "h:mm a") : "";
  const ready = !isLoading && !(error && staff.length === 0);

  return (
    <div className="staff-page">
      {/* ----- toolbar ----- */}
      <div className="dash-bar">
        <span className="dash-updated">
          {updatedLabel && (
            <>
              <Clock size={14} aria-hidden="true" /> Updated {updatedLabel}
            </>
          )}
        </span>

        <div className="dash-bar__filters">
          <label className="dash-select">
            <span className="sr-only">Role</span>
            <Users className="dash-select__icon" size={16} aria-hidden="true" />
            <select className="dash-select__control" value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)}>
              {ROLE_FILTERS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </label>

          <label className="dash-select">
            <span className="sr-only">Account status</span>
            <Filter className="dash-select__icon" size={16} aria-hidden="true" />
            <select className="dash-select__control" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              {STATUS_FILTERS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </label>

          {hasFilters && (
            <button type="button" className="ui-btn ui-btn--ghost" onClick={clearFilters}>
              <FilterX size={16} aria-hidden="true" /> Clear filters
            </button>
          )}

          <button type="button" className="dash-refresh" onClick={() => refetch?.()} disabled={isFetching} aria-label="Refresh staff">
            <RefreshCw size={16} className={isFetching ? "is-spinning" : ""} aria-hidden="true" />
            <span>{isFetching ? "Refreshing…" : "Refresh"}</span>
          </button>
        </div>
      </div>

      {/* ----- summary ----- */}
      {ready && (
        <section className="kpi-grid" aria-label="Staff summary">
          <StatCard icon={Users} tone="navy" label="Total Staff" value={total} change={`Across ${branchCount} ${branchCount === 1 ? "Branch" : "Branches"}`} changeType="muted" />
          <StatCard icon={UserCheck} tone="green" label="Active accounts" value={activeAccounts} change={`${total - activeAccounts} Deactivated`} changeType="muted" />
          <StatCard icon={Store} tone="blue" label="Cashiers" value={cashiers} change={`${staff.filter((s) => s.role === "kitchen").length} kitchen staff`} changeType="muted" />
          <StatCard icon={ShieldCheck} tone="purple" label="Owners" value={owners} change="Full Access" changeType="muted" />
        </section>
      )}

      {/* ----- table panel ----- */}
      <section className="panel staff-panel" aria-labelledby="staff-title">
        <div className="panel-header-row">
          <h3 className="panel-title panel-title-icon" id="staff-title">
            <span className="panel-icon" aria-hidden="true"><Users size={16} /></span>
            Staff Accounts
            {ready && (
              <span className="panel-chip">
                {filtered.length.toLocaleString()} {filtered.length === 1 ? "account" : "accounts"}
              </span>
            )}
          </h3>

          <div className="staff-head__actions">
            <div className="pos-search" role="search">
              <Search className="pos-search__icon" size={18} aria-hidden="true" />
              <input
                className="pos-search__input"
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search Name or Username"
                aria-label="Search staff"
                autoComplete="off"
                enterKeyHint="search"
              />
              {search && (
                <button type="button" className="pos-search__clear" onClick={() => setSearch("")} aria-label="Clear search">
                  <X size={16} aria-hidden="true" />
                </button>
              )}
            </div>
            <button type="button" className="ui-btn ui-btn--primary" onClick={openAddModal}>
              <UserPlus size={16} aria-hidden="true" /> Add staff
            </button>
          </div>
        </div>

        {isLoading ? (
          <div className="ui-skeleton" aria-busy="true" aria-label="Loading staff">
            {Array.from({ length: 5 }, (_, i) => <div key={i} className="skeleton ui-skeleton__row" />)}
          </div>
        ) : error && staff.length === 0 ? (
          <div className="ui-state ui-state--error" role="alert">
            <span className="ui-state__icon" aria-hidden="true"><AlertTriangle size={22} /></span>
            <p className="ui-state__title">Couldn't load staff</p>
            <p className="ui-state__text">{error.message}</p>
            <button type="button" className="ui-btn" onClick={() => refetch?.()}>Try again</button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="ui-state">
            <span className="ui-state__icon" aria-hidden="true">
              {staff.length === 0 ? <Users size={22} /> : <SearchX size={22} />}
            </span>
            <p className="ui-state__title">{staff.length === 0 ? "No staff accounts yet" : "No staff found"}</p>
            <p className="ui-state__text">
              {staff.length === 0 ? "Create the first account so someone can sign in." : "Nothing matches these filters."}
            </p>
            {staff.length === 0 ? (
              <button type="button" className="ui-btn ui-btn--primary" onClick={openAddModal}>
                <UserPlus size={16} aria-hidden="true" /> Add staff
              </button>
            ) : (
              <button type="button" className="ui-btn" onClick={clearFilters}>
                <FilterX size={16} aria-hidden="true" /> Clear filters
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="staff-table-wrap">
              <table className="staff-table">
                <thead>
                  <tr>
                    <th scope="col">Name</th>
                    <th scope="col">Branch</th>
                    <th scope="col">Role</th>
                    <th scope="col">Status</th>
                    <th scope="col"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((row) => {
                    const isSelf = row.user_id === currentUser.user_id;
                    const isOwner = row.role === "owner";
                    return (
                      <tr key={row.user_id} className={`staff-row${row.is_active ? "" : " staff-row--off"}`}>
                        <td className="staff-td--name">
                          <div className="staff-person">
                            <span className={`staff-avatar${isOwner ? " staff-avatar--owner" : ""}`} aria-hidden="true">
                              {initialsOf(row.full_name)}
                            </span>
                            <span className="staff-person__text">
                              <span className="staff-name">
                                {row.full_name}
                                {isSelf && <span className="ui-chip ui-chip--neutral">You</span>}
                                {row.must_change_password && <span className="ui-chip ui-chip--warn">Reset pending</span>}
                              </span>
                              <span className="staff-sub">@{row.user_name}</span>
                            </span>
                          </div>
                        </td>
                        <td data-label="Branch" className={row.branch_id ? "" : "staff-muted"}>
                          {row.branch_id ? branchName(row.branch_id) : "All branches"}
                        </td>
                        <td data-label="Role">
                          <span className={`ui-chip ${ROLE_CHIP[row.role] ?? "ui-chip--info"}`}>
                            {ROLE_LABEL[row.role] ?? row.role}
                          </span>
                        </td>
                        <td data-label="Status">
                          <span className={`ui-chip ${row.is_active ? "ui-chip--ok" : "ui-chip--neutral"}`}>
                            {row.is_active ? "Active" : "Deactivated"}
                          </span>
                        </td>
                        <td className="staff-td--actions">
                          {isSelf ? (
                            <span className="staff-muted">This is your account</span>
                          ) : (
                            <div className="staff-actions">
                              <button type="button" className="ui-btn" onClick={() => openEdit(row)}>
                                <Pencil size={16} aria-hidden="true" /> Edit
                              </button>
                              <button
                                type="button"
                                className={`ui-btn ${row.is_active ? "ui-btn--soft-danger" : ""}`}
                                onClick={() => askToggle(row)}
                              >
                                <Power size={16} aria-hidden="true" />
                                {row.is_active ? "Deactivate" : "Activate"}
                              </button>
                              <button
                                type="button"
                                className="ui-icon-btn"
                                onClick={() => askReset(row)}
                                aria-label={`Reset password for ${row.full_name}`}
                                title="Reset password"
                              >
                                <KeyRound size={18} aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                className="ui-icon-btn"
                                onClick={() => askUnlock(row)}
                                aria-label={`Unlock sign-in for ${row.full_name}`}
                                title="Unlock sign-in"
                              >
                                <LockOpen size={18} aria-hidden="true" />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <Pagination
              page={page}
              pageCount={pageCount}
              total={filtered.length}
              pageSize={pageSize}
              onPage={(p) => setPageState({ key: filterKey, page: p })}
              onPageSize={setPageSize}
            />
          </>
        )}

        <p className="panel-foot">Deactivated accounts keep their transaction history.</p>
      </section>

      {/* ----- add dialog ----- */}
      {showAddModal && (
        <Dialog
          title="Add staff account"
          subtitle="Create a sign-in for a cashier or owner."
          size="sm"
          busy={createStaff.isPending}
          onClose={() => setShowAddModal(false)}
          onSubmit={handleAddSubmit}
          footer={
            <>
              <button type="button" className="ui-btn" onClick={() => setShowAddModal(false)} disabled={createStaff.isPending}>
                Cancel
              </button>
              <button
                type="submit"
                className="ui-btn ui-btn--primary"
                disabled={createStaff.isPending || (addForm.role !== "owner" && activeBranches.length === 0)}
              >
                {createStaff.isPending ? "Creating…" : "Create account"}
              </button>
            </>
          }
        >
          <div className="ui-form">
            <label className="ui-field">
              <span className="ui-field__label">Full name</span>
              <input className="ui-input" value={addForm.full_name} autoFocus autoComplete="off"
                onChange={(e) => setAddForm({ ...addForm, full_name: e.target.value })} />
            </label>
            <div className="ui-row">
              <label className="ui-field">
                <span className="ui-field__label">Username</span>
                <input className="ui-input" value={addForm.user_name} autoComplete="off" autoCapitalize="off" spellCheck={false}
                  onChange={(e) => setAddForm({ ...addForm, user_name: e.target.value })} />
              </label>
              <label className="ui-field">
                <span className="ui-field__label">Password <span className="ui-field__hint">6+ characters</span></span>
                <input className="ui-input" type="password" value={addForm.password} autoComplete="new-password"
                  onChange={(e) => setAddForm({ ...addForm, password: e.target.value })} />
              </label>
            </div>
            <RoleField value={addForm.role} onChange={(role) => setAddForm({ ...addForm, role })} />
            {addForm.role !== "owner" && (
              <BranchField value={addForm.branch_id} branches={activeBranches} onChange={(branch_id) => setAddForm({ ...addForm, branch_id })} />
            )}
            <FormError message={addError} />
          </div>
        </Dialog>
      )}

      {/* ----- edit dialog ----- */}
      {editingRow && (
        <Dialog
          title="Edit staff account"
          subtitle={`@${editingRow.user_name}`}
          size="sm"
          busy={updateStaff.isPending}
          onClose={() => setEditingRow(null)}
          onSubmit={handleEditSubmit}
          footer={
            <>
              <button type="button" className="ui-btn" onClick={() => setEditingRow(null)} disabled={updateStaff.isPending}>
                Cancel
              </button>
              <button type="submit" className="ui-btn ui-btn--primary" disabled={updateStaff.isPending}>
                {updateStaff.isPending ? "Saving…" : "Save changes"}
              </button>
            </>
          }
        >
          <div className="ui-form">
            <label className="ui-field">
              <span className="ui-field__label">Full name</span>
              <input className="ui-input" value={editForm.full_name} autoFocus autoComplete="off"
                onChange={(e) => setEditForm({ ...editForm, full_name: e.target.value })} />
            </label>
            <RoleField value={editForm.role} onChange={handleEditRoleChange} />
            {editForm.role !== "owner" && (
              <BranchField value={editForm.branch_id} branches={activeBranches} onChange={(branch_id) => setEditForm({ ...editForm, branch_id })} />
            )}
            <FormError message={editError} />
          </div>
        </Dialog>
      )}
      {/* ----- activate / deactivate confirmation ----- */}
      {confirmRow && (
        <Dialog
          title={confirmRow.is_active ? "Deactivate this account?" : "Activate this account?"}
          size="sm"
          role="alertdialog"
          busy={busyId !== null}
          onClose={closeConfirm}
          footer={
            <>
              <button type="button" className="ui-btn" onClick={closeConfirm} disabled={busyId !== null}>
                Cancel
              </button>
              <button
                type="button"
                className={`ui-btn ${confirmRow.is_active ? "ui-btn--danger" : "ui-btn--primary"}`}
                onClick={confirmToggle}
                disabled={busyId !== null}
                autoFocus
              >
                <Power size={16} aria-hidden="true" />
                {busyId !== null
                  ? "Working…"
                  : confirmRow.is_active
                  ? "Deactivate account"
                  : "Activate account"}
              </button>
            </>
          }
        >
          <div className="ui-form">
            {confirmRow.is_active ? (
              <p className="ui-message">
                <strong>{confirmRow.full_name}</strong> (@{confirmRow.user_name}) will be signed out and won't be able to
                sign in. Their transaction history is kept, and you can activate the account again later.
              </p>
            ) : (
              <p className="ui-message">
                <strong>{confirmRow.full_name}</strong> (@{confirmRow.user_name}) will be able to sign in again
                {confirmRow.role !== "owner" && confirmRow.branch_id
                  ? ` and take orders at ${branchName(confirmRow.branch_id)}.`
                  : "."}
              </p>
            )}

            {!confirmRow.is_active &&
              confirmRow.role !== "owner" &&
              branches.find((b) => b.branch_id === confirmRow.branch_id)?.is_active === false && (
                <p className="dash-alert dash-alert--warn" role="status">
                  <AlertTriangle size={16} aria-hidden="true" />
                  <span>Their branch is deactivated, so they still can't sign in until it is reactivated.</span>
                </p>
              )}

            <FormError message={confirmError} />
          </div>
        </Dialog>
      )}
      {/* ----- reset password ----- */}
      {resetRow && (
        <Dialog
          title={resetResult ? "Temporary password ready" : "Reset password?"}
          size="sm"
          role="alertdialog"
          busy={resetStaff.isPending}
          onClose={closeReset}
          footer={
            resetResult ? (
              <button type="button" className="ui-btn ui-btn--primary" onClick={closeReset} autoFocus>Done</button>
            ) : (
              <>
                <button type="button" className="ui-btn" onClick={closeReset} disabled={resetStaff.isPending}>Cancel</button>
                <button type="button" className="ui-btn ui-btn--primary" onClick={confirmReset} disabled={resetStaff.isPending} autoFocus>
                  <KeyRound size={16} aria-hidden="true" />
                  {resetStaff.isPending ? "Working…" : "Reset password"}
                </button>
              </>
            )
          }
        >
          <div className="ui-form">
            {resetResult ? (
              <>
                <p className="ui-message">
                  Give this to <strong>{resetRow.full_name}</strong> in person. It works for 24 hours, and they will choose
                  their own password the next time they sign in.
                </p>
                <div className="staff-temp">
                  <code className="staff-temp__code">{resetResult.password}</code>
                  <button type="button" className="ui-btn" onClick={copyPassword}>
                    {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
                    {copied ? "Copied" : "Copy"}
                  </button>
                </div>
                <p className="dash-alert dash-alert--warn" role="status">
                  <AlertTriangle size={16} aria-hidden="true" />
                  <span>This is the only time it is shown. If it's lost, reset the password again.</span>
                </p>
              </>
            ) : (
              <>
                <p className="ui-message">
                  <strong>{resetRow.full_name}</strong> (@{resetRow.user_name}) will be signed out everywhere and given a
                  temporary password. They must choose a new one the next time they sign in. Nothing else about the
                  account changes.
                </p>
                <FormError message={resetError} />
              </>
            )}
          </div>
        </Dialog>
      )}
      {/* ----- unlock sign-in ----- */}
      {unlockRow && (
        <Dialog
          title="Unlock sign-in?"
          size="sm"
          role="alertdialog"
          busy={unlockStaff.isPending}
          onClose={closeUnlock}
          footer={
            <>
              <button type="button" className="ui-btn" onClick={closeUnlock} disabled={unlockStaff.isPending}>Cancel</button>
              <button type="button" className="ui-btn ui-btn--primary" onClick={confirmUnlock} disabled={unlockStaff.isPending} autoFocus>
                <LockOpen size={16} aria-hidden="true" />
                {unlockStaff.isPending ? "Working…" : "Unlock"}
              </button>
            </>
          }
        >
          <div className="ui-form">
            <p className="ui-message">
              <strong>{unlockRow.full_name}</strong> (@{unlockRow.user_name}) was blocked after too many wrong passwords.
              Unlocking lets them try again right away. Their password is not changed.
            </p>
            <p className="ui-note">
              If they have forgotten the password, use <strong>Reset password</strong> instead.
            </p>
            <FormError message={unlockError} />
          </div>
        </Dialog>
      )}
    </div>
  );
}