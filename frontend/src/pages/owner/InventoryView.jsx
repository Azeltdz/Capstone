// src/pages/owner/InventoryView.jsx
import { useMemo, useState, useEffect } from "react";
import { format } from "date-fns";
import {
  AlertTriangle, Boxes, CircleCheck, Clock, Filter, FilterX, History as HistoryIcon, Info, PackageCheck, PackagePlus, 
  PackageSearch, Plus, RefreshCw, Search, Store, Trash2, Truck, Wallet, X, SlidersHorizontal, Scale
} from "lucide-react";
import StatCard from "../../components/StatCard";
import Dialog from "../../components/Dialog";
import Pagination from "../../components/Pagination";
import { useBranches } from "../../hooks/useBranches";
import {
  useInventoryList,
  useLowStock,
  useAddInventoryItem,
  useUpdateInventoryItem,
  useDeleteInventoryItem,
} from "../../hooks/useInventory";
import { useSettings } from "../../hooks/useSettings";
import { useAllocation } from "../../hooks/useAnalytics";
import { UNIT_OPTIONS, convert, isWholeUnit } from "../../constants/units";
import { formatPeso } from "../../utils/format";
import StockModal from "./inventory/StockModal";
import MovementsModal from "./inventory/MovementsModal";
import { useAuth } from "../../context/AuthContext";
import { useKitchenCover } from "../../hooks/useKitchen";


const EMPTY_FORM = { branchId: "", name: "", unit: "", unitCost: "", onHand: "", reorder: "" };
const MAX_VISIBLE_ALERTS = 3;
const STATUS_OPTIONS = [
  { value: "all", label: "All status" },
  { value: "Good", label: "Good" },
  { value: "Low", label: "Low" },
];

function stockPercent(item) {
  const onHand = Number(item.quantity_on_hand);
  const reorder = Number(item.reorder_threshold);
  if (reorder <= 0) return 100;
  const pct = (onHand / (reorder * 2)) * 100;
  return Math.max(6, Math.min(100, pct));
}

const isWhole = (v) => Number.isInteger(Number(v));

// The toggle changes how stock is displayed. Stored values never change, so recipes and the ledger stay correct.
const DISPLAY_AS = {
  larger:  { g: "kg", mL: "L" },
  smaller: { kg: "g", L: "mL" },
};

function displayStock(value, unit, larger) {
  const target = (larger ? DISPLAY_AS.larger : DISPLAY_AS.smaller)[unit];
  if (!target) return { value: Number(value), unit };
  const converted = convert(Number(value), unit, target);
  return { value: Math.round(converted * 1000) / 1000, unit: target };
}

export default function InventoryView() {
  const [searchInput, setSearchInput] = useState("");
  const { user, can } = useAuth();
  const kitchen = user?.role === "kitchen";
  const canManage = can("inventory:manage"); // owner only: add, edit, delete, costs
  const [branch, setBranch] = useState(kitchen ? String(user.branch_id) : "all");
  const [status, setStatus] = useState("all");
  const [stockTarget, setStockTarget] = useState(null);
  const [historyItem, setHistoryItem] = useState(null);

  const [larger, setLarger] = useState(() => {
    try { return localStorage.getItem("inv-larger-units") === "1"; } catch { return false; }
  });
  useEffect(() => {
    try { localStorage.setItem("inv-larger-units", larger ? "1" : "0"); } catch { /* private mode */ }
  }, [larger]);

  const { data: branches = [] } = useBranches();
  const { data: items = [], isLoading, error, refetch, isFetching, dataUpdatedAt } = useInventoryList(branch);
  const { data: lowStock = [] } = useLowStock(branch);

  const addItem = useAddInventoryItem();
  const updateItem = useUpdateInventoryItem();
  const deleteItem = useDeleteInventoryItem();

  const [editing, setEditing] = useState(null); // null | "new" | item object
  const [deleting, setDeleting] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);

  const { data: settings } = useSettings({ enabled: canManage });
  const { data: allocation } = useAllocation({ enabled: !kitchen });
  const { data: kitchenCover = [] } = useKitchenCover({ enabled: kitchen });
  const usageByStock = useMemo(
    () => new Map((kitchen ? kitchenCover : allocation?.usage ?? []).map((u) => [`${u.branch_id}:${u.ingredient_id}`, u])),
    [kitchen, kitchenCover, allocation]
  );

  function coverCell(item) {
    const u = usageByStock.get(`${item.branch_id}:${item.ingredient_id}`);
    if (!u) return <span className="inv-muted">—</span>;
    if (u.days_of_cover == null) return <span className="inv-muted">{u.status === "idle" ? "Not used" : "—"}</span>;
    return <span className={`inv-cover${u.status === "low" ? " is-low" : ""}`}>{u.days_of_cover} days</span>;
  }

  const filteredItems = useMemo(() => {
    const term = searchInput.trim().toLowerCase();
    return items.filter(
      (i) =>
        (status === "all" || i.status === status) &&
        (term === "" || i.ingredient_name.toLowerCase().includes(term))
    );
  }, [items, status, searchInput]);

  const [pageSize, setPageSize] = useState(10);
  const filterKey = JSON.stringify({ branch, status, search: searchInput.trim(), pageSize });
  const [pageState, setPageState] = useState({ key: filterKey, page: 1 });
  const pageCount = Math.max(1, Math.ceil(filteredItems.length / pageSize));
  const page = Math.min(pageState.key === filterKey ? pageState.page : 1, pageCount);
  const pageRows = filteredItems.slice((page - 1) * pageSize, page * pageSize);

  // ---------- summary numbers ----------
  const lowCount = useMemo(() => items.filter((i) => i.status === "Low").length, [items]);
  const hasCost = items.some((i) => i.unit_cost != null);
  const stockValue = useMemo(
    () => items.reduce((sum, i) => sum + Number(i.quantity_on_hand) * Number(i.unit_cost ?? 0), 0),
    [items]
  );

  const hasFilters = (!kitchen && branch !== "all") || status !== "all" || searchInput.trim() !== "";

  function clearFilters() {
    if (!kitchen) {
      setBranch("all");
    }

    setStatus("all");
    setSearchInput("");
  }

  function defaultReorderFor(unit) {
    const u = unit.trim().toLowerCase();
    if (u === "kg") return settings?.low_stock_default_kg ?? "";
    if (u === "pcs" || u === "pc") return settings?.low_stock_default_pcs ?? "";
    return "";
  }

  // ---------- Add / Edit popup ----------
  function openAdd() {
    setForm({
      ...EMPTY_FORM,
      branchId: branch !== "all" ? branch : String(branches[0]?.branch_id ?? ""),
    });
    setFormError("");
    setEditing("new");
  }

  function openEdit(item) {
    setForm({
      branchId: String(item.branch_id),
      name: item.ingredient_name,
      unit: item.unit,
      unitCost: String(item.unit_cost ?? ""),
      onHand: String(item.quantity_on_hand),
      reorder: String(item.reorder_threshold),
    });
    setFormError("");
    setEditing(item);
  }

  function closeEditor() {
    if (!saving) setEditing(null);
  }

  async function handleSave(e) {
    e.preventDefault();
    setSaving(true);
    setFormError("");
    try {
      if (editing === "new") {
        if (!form.branchId) throw new Error("Please choose a branch.");
        if (!form.name.trim()) throw new Error("Ingredient name is required.");
        if (!form.unit.trim()) throw new Error("Unit is required (e.g. kg, L, pcs).");
        if (form.unitCost === "" || Number(form.unitCost) < 0) throw new Error("Cost per unit must be 0 or more.");
        if (form.onHand === "" || Number(form.onHand) < 0) throw new Error("On hand must be 0 or more.");
        if (form.reorder === "" || Number(form.reorder) < 0) throw new Error("Reorder level must be 0 or more.");
        if (isWholeUnit(form.unit) && !(isWhole(form.onHand) && isWhole(form.reorder))) {
          throw new Error("Pieces must be whole numbers (no decimals).");
        }
        await addItem.mutateAsync({
          branchId: Number(form.branchId),
          name: form.name.trim(),
          unit: form.unit.trim(),
          unitCost: Number(form.unitCost),
          onHand: Number(form.onHand),
          reorder: Number(form.reorder),
        });
      } else {
        if (form.reorder === "" || Number(form.reorder) < 0) throw new Error("Reorder level must be 0 or more.");
        if (isWholeUnit(form.unit) && !isWhole(form.reorder)) throw new Error("Pieces must be whole numbers (no decimals).");
        await updateItem.mutateAsync({ id: editing.inventory_id, reorder_threshold: Number(form.reorder) });
      }
      setEditing(null);
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSaving(false);
    }
  }

  // ---------- Delete popup ----------
  function closeDelete() {
    if (!saving) setDeleting(null);
  }

  async function handleConfirmDelete() {
    setSaving(true);
    setFormError("");
    try {
      await deleteItem.mutateAsync(deleting.inventory_id);
      setDeleting(null);
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSaving(false);
    }
  }

  const branchLabel =
    branch === "all" ? "all branches" : branches.find((b) => String(b.branch_id) === branch)?.branch_name || "…";
  const showBranchCol = branch === "all";
  const updatedLabel = dataUpdatedAt ? format(new Date(dataUpdatedAt), "h:mm a") : "";

  const previewLowStock = lowStock.slice(0, MAX_VISIBLE_ALERTS);
  const hiddenLowStock = lowStock.length - previewLowStock.length;
  const lowNames = previewLowStock
    .map((i) => (showBranchCol ? `${i.ingredient_name} (${i.branch_name})` : i.ingredient_name))
    .join(", ");

  const ready = !isLoading && !(error && items.length === 0);

  return (
    <div className="inv">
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

          {!kitchen && (
            <label className="dash-select">
              <span className="sr-only">Branch</span>
              <Store className="dash-select__icon" size={16} aria-hidden="true" />
              <select className="dash-select__control" value={branch} onChange={(e) => setBranch(e.target.value)}>
                <option value="all">All branches</option>
                {branches.map((b) => (
                  <option key={b.branch_id} value={String(b.branch_id)}>{b.branch_name}</option>
                ))}
              </select>
            </label>
          )}

          <label className="dash-select">
            <span className="sr-only">Stock status</span>
            <Filter className="dash-select__icon" size={16} aria-hidden="true" />
            <select className="dash-select__control" value={status} onChange={(e) => setStatus(e.target.value)}>
              {STATUS_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </label>

          {hasFilters && (
            <button type="button" className="ui-btn ui-btn--ghost" onClick={clearFilters}>
              <FilterX size={16} aria-hidden="true" /> Clear filters
            </button>
          )}

          <button type="button" className="dash-refresh" onClick={() => refetch?.()} disabled={isFetching} aria-label="Refresh inventory">
            <RefreshCw size={16} className={isFetching ? "is-spinning" : ""} aria-hidden="true" />
            <span>{isFetching ? "Refreshing…" : "Refresh"}</span>
          </button>
        </div>
      </div>

      {/* ----- low stock alert ----- */}
      {lowStock.length > 0 && (
        <div className="dash-alert dash-alert--warn" role="status">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>
            <strong>Low stock:</strong> {lowNames}
            {hiddenLowStock > 0 && ` and ${hiddenLowStock.toLocaleString()} more`}{" "}
            {lowStock.length === 1 ? "is" : "are"} at or below reorder level.
          </span>
          {status !== "Low" && (
            <button
              type="button"
              className="ui-btn ui-btn--sm"
              onClick={() => {
                setStatus("Low");
                setSearchInput("");
              }}
            >
              Show low stock
            </button>
          )}
        </div>
      )}

      {/* ----- summary ----- */}
      {!isLoading && !error && (
        <section className="kpi-grid" aria-label="Inventory summary">
          <StatCard
            icon={Boxes}
            tone="navy"
            label="Ingredients"
            value={items.length}
            change={`In ${branchLabel}`}
            changeType="muted"
          />
          <StatCard
            icon={AlertTriangle}
            tone="orange"
            label="Low stock"
            value={lowCount}
            change={lowCount ? "Needs restocking" : "Nothing below reorder level"}
            changeType={lowCount ? "warn" : "up"}
            trend={lowCount ? "alert" : "ok"}
          />
          <StatCard
            icon={PackageCheck}
            tone="green"
            label="Healthy"
            value={items.length - lowCount}
            change="Above reorder level"
            changeType="muted"
          />
          {hasCost && (
            <StatCard
              icon={Wallet}
              tone="blue"
              label="Stock value"
              value={formatPeso(stockValue)}
              change="On hand × cost per unit"
              changeType="muted"
            />
          )}
        </section>
      )}

      {/* ----- table panel ----- */}
      <section className="panel inv-panel" aria-labelledby="inv-title">
        <div className="panel-header-row">
          <h3 className="panel-title panel-title-icon" id="inv-title">
            <span className="panel-icon" aria-hidden="true"><Boxes size={16} /></span>
            Ingredients
            {ready && (
              <span className="panel-chip">
                {filteredItems.length.toLocaleString()} {filteredItems.length === 1 ? "item" : "items"}
              </span>
            )}
          </h3>
          <div className="inv-top-actions">
            <div className="pos-search" role="search">
              <Search className="pos-search__icon" size={18} aria-hidden="true" />
              <input
                className="pos-search__input"
                type="search"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search ingredient"
                aria-label="Search ingredients"
                autoComplete="off"
                enterKeyHint="search"
              />
              {searchInput && (
                <button type="button" className="pos-search__clear" onClick={() => setSearchInput("")} aria-label="Clear search">
                  <X size={16} aria-hidden="true" />
                </button>
              )}
            </div>
              <button
                type="button"
                className="ui-btn"
                onClick={() => setLarger((prev) => !prev)}
                aria-label={`Switch to ${larger ? "g / mL" : "kg / L"}`}
              >
                {larger ? "kg / L" : "g / mL"}
              </button>
            <button type="button" className="ui-btn" onClick={() => setStockTarget({ item: null, type: "restock" })}>
              <Truck size={16} aria-hidden="true" /> Log delivery
            </button>
            {canManage && (
              <button type="button" className="ui-btn ui-btn--primary" onClick={openAdd}>
                <Plus size={16} aria-hidden="true" /> Add item
              </button>
            )}
          </div>
        </div>

        {isLoading ? (
          <div className="ui-skeleton" aria-busy="true" aria-label="Loading inventory">
            {Array.from({ length: 6 }, (_, i) => <div key={i} className="skeleton ui-skeleton__row" />)}
          </div>
        ) : error && items.length === 0 ? (
          <div className="ui-state ui-state--error" role="alert">
            <span className="ui-state__icon" aria-hidden="true"><AlertTriangle size={22} /></span>
            <p className="ui-state__title">Couldn't load inventory</p>
            <p className="ui-state__text">{error.message}</p>
            <button type="button" className="ui-btn" onClick={() => refetch?.()}>Try again</button>
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="ui-state">
            <span className="ui-state__icon" aria-hidden="true"><PackageSearch size={22} /></span>
            <p className="ui-state__title">{hasFilters ? "No ingredients found" : "No ingredients yet"}</p>
            <p className="ui-state__text">
              {hasFilters ? "Nothing matches these filters." : "Add your first ingredient to start tracking stock."}
            </p>
            {hasFilters ? (
              <button type="button" className="ui-btn" onClick={clearFilters}>
                <FilterX size={16} aria-hidden="true" /> Clear filters
              </button>
            ) : ( 
              canManage && (
                <button type="button" className="ui-btn ui-btn--primary" onClick={openAdd}>
                  <Plus size={16} aria-hidden="true" /> Add item
                </button>
              )
            )}
          </div>
        ) : (
          <>
            <div className="inv-table-wrap">
              <table className="inv-table">
                <thead>
                  <tr>
                    <th scope="col">Ingredient</th>
                    <th scope="col">On hand</th>
                    <th scope="col">Reorder level</th>
                    <th scope="col">Stock level</th>
                    <th scope="col">Status</th>
                    <th scope="col">Days of cover</th>
                    <th scope="col">Updated</th>
                    <th scope="col"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((item) => {
                    const low = item.status === "Low";
                    const onHand = displayStock(item.quantity_on_hand, item.unit, larger);
                    const reorder = displayStock(item.reorder_threshold, item.unit, larger);
                    return (
                      <tr key={item.inventory_id} className={`inv-row${low ? " inv-row--low" : ""}`}>
                        <td className="inv-td--name">
                          <span className="inv-name">{item.ingredient_name}</span>
                          {showBranchCol && <span className="inv-sub">{item.branch_name}</span>}
                        </td>
                        <td data-label="On hand">
                          <span className={`inv-qty${low ? " is-low" : ""}`}>{onHand.value}</span>{" "}
                          <span className="inv-unit">{onHand.unit}</span>
                        </td>
                        <td data-label="Reorder level">
                          {reorder.value} <span className="inv-unit">{reorder.unit}</span>
                        </td>
                        <td data-label="Stock level">
                          <span
                            className={`inv-meter${low ? " inv-meter--low" : ""}`}
                            style={{ "--pct": `${stockPercent(item)}%` }}
                            aria-hidden="true"
                          />
                        </td>
                        <td className="inv-td--status" data-label="Status">
                          <span className={`ui-chip ${low ? "ui-chip--warn" : "ui-chip--ok"}`}>
                            {low ? <AlertTriangle size={14} aria-hidden="true" /> : <CircleCheck size={14} aria-hidden="true" />}
                            {low ? "Low" : "Good"}
                          </span>
                        </td>
                        <td data-label="Days of cover">{coverCell(item)}</td>
                        <td data-label="Updated" className="inv-muted">
                          {format(new Date(item.last_updated), "MMM d, h:mm a")}
                        </td>
                        <td className="inv-td--actions">
                          <div className="inv-actions">
                            <button type="button" className="ui-btn ui-btn--primary" onClick={() => setStockTarget({ item, type: "restock" })}>
                              <PackagePlus size={16} aria-hidden="true" /> Stock
                            </button>
                            <button
                              type="button"
                              className="ui-icon-btn"
                              onClick={() => setHistoryItem(item)}
                              aria-label={`Stock history for ${item.ingredient_name}`}
                              title="History"
                            >
                              <HistoryIcon size={18} aria-hidden="true" />
                            </button>
                            {canManage && (
                              <button
                                type="button"
                                className="ui-icon-btn"
                                onClick={() => openEdit(item)}
                                aria-label={`Set reorder level for ${item.ingredient_name}`}
                                title="Reorder level"
                              >
                                <SlidersHorizontal size={18} aria-hidden="true" />
                              </button>
                            )}

                            {canManage && (
                              <button
                                type="button"
                                className="ui-icon-btn ui-icon-btn--danger"
                                onClick={() => {
                                  setFormError("");
                                  setDeleting(item);
                                }}
                                aria-label={`Delete ${item.ingredient_name}`}
                                title="Delete"
                              >
                                <Trash2 size={18} aria-hidden="true" />
                              </button>
                            )}
                          </div>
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
              total={filteredItems.length}
              pageSize={pageSize}
              onPage={(p) => setPageState({ key: filterKey, page: p })}
              onPageSize={setPageSize}
            />
          </>
        )}

        <p className="panel-foot inv-foot">
          <Info size={14} aria-hidden="true" /> Stock is deducted automatically through each recipe when an order is placed.
        </p>
      </section>

      {stockTarget && (
        <StockModal
          items={items}
          item={stockTarget.item}
          initialType={stockTarget.type}
          onClose={() => setStockTarget(null)}
        />
      )}
      {historyItem && <MovementsModal item={historyItem} onClose={() => setHistoryItem(null)} />}

      {/* Add / Edit popup */}
      {editing && (
        <Dialog
          title={editing === "new" ? "Add inventory item" : "Set reorder level"}
          subtitle={editing === "new" ? "Add an ingredient to a branch's stock." : `${editing.ingredient_name} · ${editing.branch_name}`}
          size="sm"
          busy={saving}
          onClose={closeEditor}
          onSubmit={handleSave}
          footer={
            <>
              <button type="button" className="ui-btn" onClick={closeEditor} disabled={saving}>Cancel</button>
              <button type="submit" className="ui-btn ui-btn--primary" disabled={saving}>{saving ? "Saving…" : "Save"}</button>
            </>
          }
        >
          <div className="ui-form">
            <label className="ui-field">
              <span className="ui-field__label">Branch</span>
              {editing === "new" ? (
                <select className="ui-input" value={form.branchId} onChange={(e) => setForm({ ...form, branchId: e.target.value })}>
                  {branches.map((b) => (
                    <option key={b.branch_id} value={String(b.branch_id)}>{b.branch_name}</option>
                  ))}
                </select>
              ) : (
                <input className="ui-input" type="text" value={editing.branch_name} disabled />
              )}
            </label>

            <label className="ui-field">
              <span className="ui-field__label">Ingredient name</span>
              <input
                className="ui-input"
                type="text"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                disabled={editing !== "new"}
                autoFocus={editing === "new"}
              />
            </label>

            <label className="ui-field">
              <span className="ui-field__label">Unit</span>
              {editing === "new" ? (
                <select
                  className="ui-input"
                  value={form.unit}
                  onChange={(e) => {
                    const unit = e.target.value;
                    setForm((f) => ({
                      ...f,
                      unit,
                      reorder:
                        f.reorder === "" || f.reorder === defaultReorderFor(f.unit)
                          ? defaultReorderFor(unit)
                          : f.reorder,
                    }));
                  }}
                >
                  <option value="">Choose a unit…</option>
                  {UNIT_OPTIONS.map((u) => <option key={u} value={u}>{u}</option>)}
                </select>
              ) : (
                <input className="ui-input" type="text" value={form.unit} disabled />
              )}
            </label>

            {editing === "new" && (
              <label className="ui-field">
                <span className="ui-field__label">Cost per unit (₱)</span>
                <input
                  className="ui-input"
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="any"
                  value={form.unitCost}
                  onChange={(e) => setForm({ ...form, unitCost: e.target.value })}
                />
              </label>
            )}

            <div className="ui-row">
              <label className="ui-field">
                <span className="ui-field__label">On hand</span>
                <input
                  className="ui-input"
                  type="number"
                  inputMode={isWholeUnit(form.unit) ? "numeric" : "decimal"}
                  step={isWholeUnit(form.unit) ? "1" : "any"}
                  min="0"
                  value={form.onHand}
                  onChange={(e) => setForm({ ...form, onHand: e.target.value })}
                  disabled={editing !== "new"}
                />
              </label>
              <label className="ui-field">
                <span className="ui-field__label">Reorder level</span>
                <input
                  className="ui-input"
                  type="number"
                  inputMode={isWholeUnit(form.unit) ? "numeric" : "decimal"}
                  step={isWholeUnit(form.unit) ? "1" : "any"}
                  min="0"
                  value={form.reorder}
                  onChange={(e) => setForm({ ...form, reorder: e.target.value })}
                />
              </label>
            </div>

            {editing !== "new" && (
              <p className="ui-note">
                Only the reorder level can be changed here. To change quantities, use Stock on the row to record deliveries, counts or spoilage.
              </p>
            )}

            {formError && (
              <p className="dash-alert" role="alert">
                <AlertTriangle size={16} aria-hidden="true" />
                <span>{formError}</span>
              </p>
            )}
          </div>
        </Dialog>
      )}

      {/* Delete confirmation popup */}
      {deleting && (
        <Dialog
          title="Delete inventory item?"
          size="sm"
          role="alertdialog"
          busy={saving}
          onClose={closeDelete}
          footer={
            <>
              <button type="button" className="ui-btn" onClick={closeDelete} disabled={saving}>Cancel</button>
              <button type="button" className="ui-btn ui-btn--danger" onClick={handleConfirmDelete} disabled={saving}>
                <Trash2 size={16} aria-hidden="true" /> {saving ? "Deleting…" : "Delete"}
              </button>
            </>
          }
        >
          <div className="ui-form">
            <p className="ui-message">
              <strong>{deleting.ingredient_name}</strong> ({deleting.branch_name}) will be removed from inventory. This
              can't be undone.
            </p>
            {formError && (
              <p className="dash-alert" role="alert">
                <AlertTriangle size={16} aria-hidden="true" />
                <span>{formError}</span>
              </p>
            )}
          </div>
        </Dialog>
      )}
    </div>
  );
}