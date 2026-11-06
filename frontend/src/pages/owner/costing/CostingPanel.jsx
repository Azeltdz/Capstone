import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle, ArrowDown, ArrowUp, ArrowUpDown, ChefHat, Filter, FilterX, Plus, Search, SearchX, Tag,
  UtensilsCrossed, X,
} from "lucide-react";
import Pagination from "../../../components/Pagination";
import { getCategoryMeta } from "../../../constants/categoryMeta";
import { TARGET_FOOD_COST_PCT, costTone } from "../../../constants/costing";
import { formatPeso } from "../../../utils/format";

const SORT_VALUE = {
  price: (i) => i.selling_price,
  cost: (i) => i.cost_per_serving,
  margin: (i) => i.margin_percent,
};

function compare(a, b, key, dir) {
  const byName = a.item_name.localeCompare(b.item_name);
  if (key === "name") return dir === "asc" ? byName : -byName;
  const av = SORT_VALUE[key](a);
  const bv = SORT_VALUE[key](b);
  if (av == null && bv == null) return byName;
  if (av == null) return 1;
  if (bv == null) return -1;
  return (dir === "asc" ? av - bv : bv - av) || byName;
}

const STATUS_FILTERS = {
  all: () => true,
  missing: (i) => i.bom_count === 0,
  high: (i) => i.food_cost_percent != null && i.food_cost_percent > TARGET_FOOD_COST_PCT,
};

function SortHeader({ label, sortKey, activeKey, dir, onSort }) {
  const active = activeKey === sortKey;
  const Icon = active ? (dir === "asc" ? ArrowUp : ArrowDown) : ArrowUpDown;
  return (
    <th scope="col" aria-sort={active ? (dir === "asc" ? "ascending" : "descending") : "none"}>
      <button type="button" className={`ui-sort-btn${active ? " is-active" : ""}`} onClick={() => onSort(sortKey)}>
        {label}
        <Icon size={14} aria-hidden="true" />
      </button>
    </th>
  );
}

export default function CostingPanel({ items, onOpenRecipe }) {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("all");
  const [status, setStatus] = useState("all");
  const [sort, setSort] = useState("margin");
  const [dir, setDir] = useState("asc");
  const [pageSize, setPageSize] = useState(10);

  const categories = useMemo(
    () => [...new Set(items.map((i) => i.category).filter(Boolean))].sort(),
    [items]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items
      .filter(
        (i) =>
          (category === "all" || i.category === category) &&
          (!q || i.item_name.toLowerCase().includes(q)) &&
          STATUS_FILTERS[status](i)
      )
      .sort((a, b) => compare(a, b, sort, dir));
  }, [items, search, category, status, sort, dir]);

  const filterKey = JSON.stringify({ search, category, status, sort, dir, pageSize });
  const [pageState, setPageState] = useState({ key: filterKey, page: 1 });
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const page = Math.min(pageState.key === filterKey ? pageState.page : 1, pageCount);
  const pageRows = filtered.slice((page - 1) * pageSize, page * pageSize);
  const hasFilters = search !== "" || category !== "all" || status !== "all";

  function handleSort(key) {
    if (sort === key) setDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSort(key);
      setDir("asc");
    }
  }

  function clearFilters() {
    setSearch("");
    setCategory("all");
    setStatus("all");
  }

  return (
    <section className="panel cost-panel" aria-label="Menu costing">
      <div className="cost-toolbar">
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

        <div className="cost-filters">
          <label className="dash-select">
            <span className="sr-only">Category</span>
            <Tag className="dash-select__icon" size={16} aria-hidden="true" />
            <select className="dash-select__control" value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="all">All categories</option>
              {categories.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>

          <label className="dash-select">
            <span className="sr-only">Status</span>
            <Filter className="dash-select__icon" size={16} aria-hidden="true" />
            <select className="dash-select__control" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="all">All items</option>
              <option value="missing">Missing recipe</option>
              <option value="high">Above target cost</option>
            </select>
          </label>

          {hasFilters && (
            <button type="button" className="ui-btn ui-btn--ghost" onClick={clearFilters}>
              <FilterX size={16} aria-hidden="true" /> Clear filters
            </button>
          )}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="ui-state">
          <span className="ui-state__icon" aria-hidden="true">
            {items.length === 0 ? <UtensilsCrossed size={22} /> : <SearchX size={22} />}
          </span>
          <p className="ui-state__title">{items.length === 0 ? "No menu items yet" : "No menu items found"}</p>
          <p className="ui-state__text">
            {items.length === 0 ? "Add dishes on the Menu page to start costing them." : "Nothing matches these filters."}
          </p>
          {items.length === 0 ? (
            <Link className="ui-btn ui-btn--primary" to="/owner/menu">Go to Menu</Link>
          ) : (
            <button type="button" className="ui-btn" onClick={clearFilters}>
              <FilterX size={16} aria-hidden="true" /> Clear filters
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="cost-table-wrap">
            <table className="cost-table">
              <thead>
                <tr>
                  <SortHeader label="Menu item" sortKey="name" activeKey={sort} dir={dir} onSort={handleSort} />
                  <th scope="col">Category</th>
                  <SortHeader label="Sell price" sortKey="price" activeKey={sort} dir={dir} onSort={handleSort} />
                  <SortHeader label="Cost / serving" sortKey="cost" activeKey={sort} dir={dir} onSort={handleSort} />
                  <SortHeader label="Gross margin" sortKey="margin" activeKey={sort} dir={dir} onSort={handleSort} />
                  <th scope="col"><span className="sr-only">Recipe</span></th>
                </tr>
              </thead>
              <tbody>
                {pageRows.map((item) => {
                  const costed = item.margin_percent != null;
                  const high = costed && item.food_cost_percent > TARGET_FOOD_COST_PCT;
                  return (
                    <tr key={item.item_id} className={`cost-row${item.is_available ? "" : " cost-row--hidden"}`}>
                      <td className="cost-td--name">
                        <span className="cost-name">{item.item_name}</span>
                        {!item.is_available && <span className="ui-chip ui-chip--neutral cost-hidden">Hidden</span>}
                      </td>
                      <td data-label="Category">
                        <span className="ui-chip ui-chip--accent" style={{ "--accent": getCategoryMeta(item.category).accent }}>
                          {item.category || "—"}
                        </span>
                      </td>
                      <td data-label="Sell price" className="cost-num">{formatPeso(item.selling_price)}</td>
                      <td data-label="Cost / serving" className="cost-num">
                        {item.cost_per_serving != null ? formatPeso(item.cost_per_serving) : "—"}
                      </td>
                      <td data-label="Gross margin">
                        {costed ? (
                          <div className="cost-margin">
                            <span className={`cost-margin__value ${costTone(item.food_cost_percent)}`}>
                              {formatPeso(item.gross_margin)} · {item.margin_percent.toFixed(1)}%
                            </span>
                            <span
                              className={`cost-meter${high ? " cost-meter--high" : ""}`}
                              style={{ "--pct": `${Math.max(0, Math.min(100, item.margin_percent))}%` }}
                              role="img"
                              aria-label={`Margin ${item.margin_percent}%`}
                            />
                          </div>
                        ) : (
                          <span className="ui-chip ui-chip--warn">
                            <AlertTriangle size={14} aria-hidden="true" /> No recipe
                          </span>
                        )}
                      </td>
                      <td className="cost-td--actions">
                        <div className="cost-actions">
                          {item.bom_count ? (
                            <button type="button" className="ui-btn" onClick={() => onOpenRecipe(item)}>
                              <ChefHat size={16} aria-hidden="true" />
                              {item.bom_count} ingredient{item.bom_count === 1 ? "" : "s"}
                            </button>
                          ) : (
                            <button type="button" className="ui-btn ui-btn--primary" onClick={() => onOpenRecipe(item)}>
                              <Plus size={16} aria-hidden="true" /> Add recipe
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
            total={filtered.length}
            pageSize={pageSize}
            onPage={(p) => setPageState({ key: filterKey, page: p })}
            onPageSize={setPageSize}
          />
        </>
      )}
    </section>
  );
}