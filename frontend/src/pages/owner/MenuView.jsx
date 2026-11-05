// src/pages/owner/MenuView.jsx
import { useMemo, useState } from "react";
import toast from "react-hot-toast";
import { format } from "date-fns";
import {
  AlertTriangle, BookOpen, ChefHat, Clock, Eye, EyeOff, Filter, FilterX, Pencil, Plus, RefreshCw,
  Search, SearchX, Tag, Trash2, UtensilsCrossed, X,
} from "lucide-react";
import StatCard from "../../components/StatCard";
import Pagination from "../../components/Pagination";
import { useMenuItems, useUpdateMenuItem } from "../../hooks/useMenuItems";
import { useFoodCosting } from "../../hooks/useFoodCosting";
import { getCategoryMeta } from "../../constants/categoryMeta";
import { formatPeso } from "../../utils/format";
import { imageSrc } from "../../utils/image";
import ItemFormModal from "./menu/ItemFormModal";
import DeleteItemModal from "./menu/DeleteItemModal";
import RecipeModal from "./costing/RecipeModal";

function MenuThumb({ url }) {
  const src = imageSrc(url);
  const [failed, setFailed] = useState(null);
  const showPhoto = src && failed !== src;
  return (
    <span className="mi-thumb" aria-hidden="true">
      {showPhoto ? (
        <img src={src} alt="" width={40} height={40} loading="lazy" onError={() => setFailed(src)} />
      ) : (
        <UtensilsCrossed size={18} />
      )}
    </span>
  );
}

export default function MenuView() {
  const { data: items = [], isLoading, error, refetch, isFetching, dataUpdatedAt } = useMenuItems();
  const costing = useFoodCosting();
  const toggle = useUpdateMenuItem();

  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("all");
  const [view, setView] = useState("all"); // all | on | hidden | recipe | norecipe
  const [pageSize, setPageSize] = useState(10);

  const [formItem, setFormItem] = useState(undefined); // undefined = closed, null = new, object = editing
  const [deleting, setDeleting] = useState(null);
  const [recipeItem, setRecipeItem] = useState(null);

  const recipeCount = useMemo(
    () => new Map((costing.data?.items ?? []).map((i) => [i.item_id, i.bom_count])),
    [costing.data]
  );
  const categories = useMemo(
    () => [...new Set(items.map((i) => i.category).filter(Boolean))].sort(),
    [items]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const matchesView = (i) => {
      switch (view) {
        case "on": return i.is_available;
        case "hidden": return !i.is_available;
        case "recipe": return (recipeCount.get(i.item_id) ?? 0) > 0;
        case "norecipe": return recipeCount.get(i.item_id) === 0;
        default: return true;
      }
    };
    return items
      .filter(
        (i) =>
          (category === "all" || i.category === category) &&
          matchesView(i) &&
          (!q || i.item_name.toLowerCase().includes(q))
      )
      .sort(
        (a, b) =>
          (a.category || "").localeCompare(b.category || "") || a.item_name.localeCompare(b.item_name)
      );
  }, [items, search, category, view, recipeCount]);

  const filterKey = JSON.stringify({ search, category, view, pageSize });
  const [pageState, setPageState] = useState({ key: filterKey, page: 1 });
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const page = Math.min(pageState.key === filterKey ? pageState.page : 1, pageCount);
  const pageRows = filtered.slice((page - 1) * pageSize, page * pageSize);

  const hasFilters = search !== "" || category !== "all" || view !== "all";
  function clearFilters() {
    setSearch("");
    setCategory("all");
    setView("all");
  }

  const onCount = items.filter((i) => i.is_available).length;
  const noRecipeCount = costing.data ? items.filter((i) => recipeCount.get(i.item_id) === 0).length : null;
  const updatedLabel = dataUpdatedAt ? format(new Date(dataUpdatedAt), "h:mm a") : "";
  const ready = !isLoading && !(error && items.length === 0);

  function toggleAvailability(item) {
    toggle.mutate(
      { id: item.item_id, body: JSON.stringify({ is_available: !item.is_available }) },
      {
        onSuccess: () =>
          toast.success(`${item.item_name} ${item.is_available ? "hidden from" : "added to"} the menu`),
        onError: (err) => toast.error(err.message),
      }
    );
  }

  return (
    <div className="menu-page">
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
            <span className="sr-only">Category</span>
            <Tag className="dash-select__icon" size={16} aria-hidden="true" />
            <select className="dash-select__control" value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="all">All categories</option>
              {categories.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>

          <label className="dash-select">
            <span className="sr-only">Show</span>
            <Filter className="dash-select__icon" size={16} aria-hidden="true" />
            <select className="dash-select__control" value={view} onChange={(e) => setView(e.target.value)}>
              <option value="all">All items</option>
              <optgroup label="Availability">
                <option value="on">On the menu</option>
                <option value="hidden">Hidden</option>
              </optgroup>
              <optgroup label="Recipe">
                <option value="recipe" disabled={!costing.data}>Has recipe</option>
                <option value="norecipe" disabled={!costing.data}>No recipe</option>
              </optgroup>
            </select>
          </label>

          {hasFilters && (
            <button type="button" className="ui-btn ui-btn--ghost" onClick={clearFilters}>
              <FilterX size={16} aria-hidden="true" /> Clear filters
            </button>
          )}

          <button type="button" className="dash-refresh" onClick={() => refetch()} disabled={isFetching} aria-label="Refresh menu">
            <RefreshCw size={16} className={isFetching ? "is-spinning" : ""} aria-hidden="true" />
            <span>{isFetching ? "Refreshing…" : "Refresh"}</span>
          </button>
        </div>
      </div>

      {/* ----- summary ----- */}
      {ready && (
        <section className="kpi-grid" aria-label="Menu summary">
          <StatCard icon={BookOpen} tone="navy" label="Menu items" value={items.length} change="In the catalogue" changeType="muted" />
          <StatCard icon={Eye} tone="green" label="On the menu" value={onCount} change="Cashiers can order these" changeType="muted" />
          <StatCard icon={EyeOff} tone="blue" label="Hidden" value={items.length - onCount} change="Not shown to cashiers" changeType="muted" />
          <StatCard
            icon={ChefHat}
            tone="orange"
            label="No recipe"
            value={noRecipeCount ?? "—"}
            change={
              noRecipeCount === null ? "Checking recipes…"
              : noRecipeCount ? "Stock isn't deducted when these sell"
              : "Every item has a recipe"
            }
            changeType={noRecipeCount ? "warn" : "up"}
            trend={noRecipeCount === null ? undefined : noRecipeCount ? "alert" : "ok"}
          />
        </section>
      )}

      {/* ----- table panel ----- */}
      <section className="panel mi-panel" aria-labelledby="menu-title">
        <div className="panel-header-row">
          <h3 className="panel-title panel-title-icon" id="menu-title">
            <span className="panel-icon" aria-hidden="true"><BookOpen size={16} /></span>
            Menu items
            {ready && (
              <span className="panel-chip">
                {filtered.length.toLocaleString()} {filtered.length === 1 ? "item" : "items"}
              </span>
            )}
          </h3>

          <div className="mi-head__actions">
            <div className="pos-search" role="search">
              <Search className="pos-search__icon" size={18} aria-hidden="true" />
              <input
                className="pos-search__input"
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search menu item"
                aria-label="Search menu items"
                autoComplete="off"
                enterKeyHint="search"
              />
              {search && (
                <button type="button" className="pos-search__clear" onClick={() => setSearch("")} aria-label="Clear search">
                  <X size={16} aria-hidden="true" />
                </button>
              )}
            </div>

            <button type="button" className="ui-btn ui-btn--primary mi-head__add" onClick={() => setFormItem(null)}>
              <Plus size={16} aria-hidden="true" /> Add item
            </button>
          </div>
        </div>

        {isLoading ? (
          <div className="ui-skeleton" aria-busy="true" aria-label="Loading menu">
            {Array.from({ length: 6 }, (_, i) => <div key={i} className="skeleton ui-skeleton__row" />)}
          </div>
        ) : error && items.length === 0 ? (
          <div className="ui-state ui-state--error" role="alert">
            <span className="ui-state__icon" aria-hidden="true"><AlertTriangle size={22} /></span>
            <p className="ui-state__title">Couldn't load the menu</p>
            <p className="ui-state__text">{error.message}</p>
            <button type="button" className="ui-btn" onClick={() => refetch()}>Try again</button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="ui-state">
            <span className="ui-state__icon" aria-hidden="true">
              {items.length === 0 ? <UtensilsCrossed size={22} /> : <SearchX size={22} />}
            </span>
            <p className="ui-state__title">{items.length === 0 ? "No menu items yet" : "No menu items found"}</p>
            <p className="ui-state__text">
              {items.length === 0 ? "Add your first dish so cashiers can start taking orders." : "Nothing matches these filters."}
            </p>
            {items.length === 0 ? (
              <button type="button" className="ui-btn ui-btn--primary" onClick={() => setFormItem(null)}>
                <Plus size={16} aria-hidden="true" /> Add item
              </button>
            ) : (
              <button type="button" className="ui-btn" onClick={clearFilters}>
                <FilterX size={16} aria-hidden="true" /> Clear filters
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="mi-table-wrap">
              <table className="mi-table">
                <thead>
                  <tr>
                    <th scope="col">Item</th>
                    <th scope="col">Category</th>
                    <th scope="col">Price</th>
                    <th scope="col">On menu</th>
                    <th scope="col">Recipe</th>
                    <th scope="col"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((item) => {
                    const pending = toggle.isPending && toggle.variables?.id === item.item_id;
                    const n = recipeCount.get(item.item_id);
                    return (
                      <tr key={item.item_id} className={`mi-row${item.is_available ? "" : " mi-row--hidden"}`}>
                        <td className="mi-td--name">
                          <div className="mi-item">
                            <MenuThumb url={item.image_url} />
                            <span className="mi-name">{item.item_name}</span>
                          </div>
                        </td>
                        <td data-label="Category">
                          <span className="ui-chip ui-chip--accent" style={{ "--accent": getCategoryMeta(item.category).accent }}>
                            {item.category || "—"}
                          </span>
                        </td>
                        <td className="mi-td--price">
                          <span className="mi-price">{formatPeso(item.selling_price)}</span>
                        </td>
                        <td data-label="On menu">
                          <input
                            type="checkbox"
                            role="switch"
                            className="ui-switch"
                            checked={item.is_available}
                            disabled={pending}
                            aria-label={`${item.item_name} is on the menu`}
                            onChange={() => toggleAvailability(item)}
                          />
                        </td>
                        <td data-label="Recipe">
                          {!costing.data ? (
                            <span className="mi-muted">—</span>
                          ) : n > 0 ? (
                            <span className="ui-chip ui-chip--ok">
                              <ChefHat size={14} aria-hidden="true" /> {n} ingredient{n === 1 ? "" : "s"}
                            </span>
                          ) : (
                            <span className="ui-chip ui-chip--warn" title="Stock isn't deducted when this sells">
                              <AlertTriangle size={14} aria-hidden="true" /> No recipe
                            </span>
                          )}
                        </td>
                        <td className="mi-td--actions">
                          <div className="mi-actions">
                            <button type="button" className="ui-btn" onClick={() => setRecipeItem(item)}>
                              <ChefHat size={16} aria-hidden="true" /> Recipe
                            </button>
                            <button
                              type="button"
                              className="ui-icon-btn"
                              onClick={() => setFormItem(item)}
                              aria-label={`Edit ${item.item_name}`}
                              title="Edit"
                            >
                              <Pencil size={18} aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              className="ui-icon-btn ui-icon-btn--danger"
                              onClick={() => setDeleting(item)}
                              aria-label={`Delete ${item.item_name}`}
                              title="Delete"
                            >
                              <Trash2 size={18} aria-hidden="true" />
                            </button>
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
              total={filtered.length}
              pageSize={pageSize}
              onPage={(p) => setPageState({ key: filterKey, page: p })}
              onPageSize={setPageSize}
            />
          </>
        )}
      </section>

      {formItem !== undefined && (
        <ItemFormModal item={formItem} categories={categories} onClose={() => setFormItem(undefined)} />
      )}
      {deleting && <DeleteItemModal item={deleting} onClose={() => setDeleting(null)} />}
      {recipeItem && <RecipeModal item={recipeItem} onClose={() => setRecipeItem(null)} />}
    </div>
  );
}