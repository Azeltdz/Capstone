import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { format } from "date-fns";
import toast from "react-hot-toast";
import { AlertTriangle, Pencil, Search, SearchX, ShoppingBasket, X } from "lucide-react";
import Dialog from "../../../components/Dialog";
import Pagination from "../../../components/Pagination";
import { useIngredients, useUpdateIngredient } from "../../../hooks/useIngredients";
import { formatPeso } from "../../../utils/format";

function PriceEditor({ ingredient, onClose }) {
  const update = useUpdateIngredient();
  const [cost, setCost] = useState(String(ingredient.unit_cost));
  const [supplier, setSupplier] = useState(ingredient.supplier_name ?? "");
  const [error, setError] = useState("");

  const costNum = Number(cost);
  const valid = cost !== "" && Number.isFinite(costNum) && costNum >= 0;
  const changed = costNum !== ingredient.unit_cost || supplier.trim() !== (ingredient.supplier_name ?? "");
  const canSave = valid && changed && !update.isPending;

  async function handleSubmit(e) {
    e.preventDefault();
    if (!canSave) return;
    setError("");
    try {
      await update.mutateAsync({ id: ingredient.ingredient_id, unit_cost: costNum, supplier_name: supplier.trim() });
      toast.success(`${ingredient.ingredient_name} updated`);
      onClose();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <Dialog
      title={ingredient.ingredient_name}
      subtitle={`Priced per ${ingredient.unit}`}
      size="sm"
      busy={update.isPending}
      onClose={onClose}
      onSubmit={handleSubmit}
      footer={
        <>
          <button type="button" className="ui-btn" onClick={onClose} disabled={update.isPending}>Cancel</button>
          <button type="submit" className="ui-btn ui-btn--primary" disabled={!canSave}>
            {update.isPending ? "Saving…" : "Save"}
          </button>
        </>
      }
    >
      <div className="ui-form">
        <label className="ui-field">
          <span className="ui-field__label">Cost per {ingredient.unit} (₱)</span>
          <input
            className="ui-input"
            type="number"
            inputMode="decimal"
            min="0"
            step="0.01"
            autoFocus
            value={cost}
            onChange={(e) => setCost(e.target.value)}
            aria-invalid={!valid}
          />
        </label>

        <label className="ui-field">
          <span className="ui-field__label">Supplier <span className="ui-field__hint">Optional</span></span>
          <input
            className="ui-input"
            type="text"
            maxLength={100}
            value={supplier}
            onChange={(e) => setSupplier(e.target.value)}
          />
        </label>

        <p className="ui-note">Every recipe that uses this ingredient recalculates as soon as you save.</p>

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

export default function IngredientPrices() {
  const { data: ingredients = [], isLoading, error, refetch } = useIngredients();
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState(null);
  const [pageSize, setPageSize] = useState(10);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return ingredients
      .filter((i) => !q || i.ingredient_name.toLowerCase().includes(q))
      .sort((a, b) => a.ingredient_name.localeCompare(b.ingredient_name));
  }, [ingredients, search]);

  const filterKey = JSON.stringify({ search, pageSize });
  const [pageState, setPageState] = useState({ key: filterKey, page: 1 });
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const page = Math.min(pageState.key === filterKey ? pageState.page : 1, pageCount);
  const pageRows = rows.slice((page - 1) * pageSize, page * pageSize);

  return (
    <section className="panel cost-panel" aria-label="Ingredient prices">
      <div className="cost-toolbar">
        <div className="pos-search" role="search">
          <Search className="pos-search__icon" size={18} aria-hidden="true" />
          <input
            className="pos-search__input"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search ingredient"
            aria-label="Search ingredients"
            autoComplete="off"
            enterKeyHint="search"
          />
          {search && (
            <button type="button" className="pos-search__clear" onClick={() => setSearch("")} aria-label="Clear search">
              <X size={16} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {isLoading ? (
        <div className="ui-skeleton" aria-busy="true" aria-label="Loading ingredients">
          {Array.from({ length: 6 }, (_, i) => <div key={i} className="skeleton ui-skeleton__row" />)}
        </div>
      ) : error && ingredients.length === 0 ? (
        <div className="ui-state ui-state--error" role="alert">
          <span className="ui-state__icon" aria-hidden="true"><AlertTriangle size={22} /></span>
          <p className="ui-state__title">Couldn't load ingredients</p>
          <p className="ui-state__text">{error.message}</p>
          <button type="button" className="ui-btn" onClick={() => refetch()}>Try again</button>
        </div>
      ) : rows.length === 0 ? (
        <div className="ui-state">
          <span className="ui-state__icon" aria-hidden="true">
            {ingredients.length ? <SearchX size={22} /> : <ShoppingBasket size={22} />}
          </span>
          <p className="ui-state__title">{ingredients.length ? "No ingredients found" : "No ingredients yet"}</p>
          <p className="ui-state__text">
            {ingredients.length ? "Nothing matches your search." : "Create ingredients from Inventory → Add item."}
          </p>
          {ingredients.length ? (
            <button type="button" className="ui-btn" onClick={() => setSearch("")}>Clear search</button>
          ) : (
            <Link className="ui-btn ui-btn--primary" to="/owner/inventory">Go to Inventory</Link>
          )}
        </div>
      ) : (
        <>
          <div className="cost-table-wrap">
            <table className="cost-table">
              <thead>
                <tr>
                  <th scope="col">Ingredient</th>
                  <th scope="col">Unit</th>
                  <th scope="col">Cost per unit</th>
                  <th scope="col">Supplier</th>
                  <th scope="col">Last updated</th>
                  <th scope="col"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {pageRows.map((i) => (
                  <tr key={i.ingredient_id} className="cost-row">
                    <td className="cost-td--name"><span className="cost-name">{i.ingredient_name}</span></td>
                    <td data-label="Unit">{i.unit}</td>
                    <td data-label="Cost per unit" className="cost-num">{formatPeso(i.unit_cost)}</td>
                    <td data-label="Supplier" className="cost-muted">{i.supplier_name || "—"}</td>
                    <td data-label="Last updated" className="cost-muted">
                      {i.updated_at ? format(new Date(i.updated_at), "MMM d, yyyy") : "—"}
                    </td>
                    <td className="cost-td--actions">
                      <div className="cost-actions">
                        <button type="button" className="ui-btn" onClick={() => setEditing(i)}>
                          <Pencil size={16} aria-hidden="true" /> Edit price
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <Pagination
            page={page}
            pageCount={pageCount}
            total={rows.length}
            pageSize={pageSize}
            onPage={(p) => setPageState({ key: filterKey, page: p })}
            onPageSize={setPageSize}
          />
        </>
      )}

      {editing && <PriceEditor ingredient={editing} onClose={() => setEditing(null)} />}
    </section>
  );
}