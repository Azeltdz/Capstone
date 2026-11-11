// src/pages/owner/FoodCostingView.jsx
import { useRef, useState } from "react";
import { format } from "date-fns";
import {
  AlertTriangle, ChefHat, Clock, Info, Percent, RefreshCw, ShoppingBasket, TrendingDown, TrendingUp,
  UtensilsCrossed,
} from "lucide-react";
import StatCard from "../../components/StatCard";
import { useFoodCosting } from "../../hooks/useFoodCosting";
import { TARGET_FOOD_COST_PCT } from "../../constants/costing";
import CostingPanel from "./costing/CostingPanel";
import RecipeModal from "./costing/RecipeModal";
import IngredientPrices from "./costing/IngredientPrices";

const TABS = [
  { id: "menu", label: "Menu costing", Icon: UtensilsCrossed, accent: "#fc620e" },
  { id: "ingredients", label: "Ingredient prices", Icon: ShoppingBasket, accent: "#FFA660" },
];

export default function FoodCostingView() {
  const { data, isLoading, error, refetch, isFetching, dataUpdatedAt } = useFoodCosting();
  const [tab, setTab] = useState("menu");
  const [recipeItem, setRecipeItem] = useState(null);
  const tabRefs = useRef([]);

  // Arrow keys, Home and End move between tabs (roving tabindex).
  function onTabKeyDown(e) {
    const i = TABS.findIndex((t) => t.id === tab);
    let next = i;
    if (e.key === "ArrowRight") next = (i + 1) % TABS.length;
    else if (e.key === "ArrowLeft") next = (i - 1 + TABS.length) % TABS.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = TABS.length - 1;
    else return;
    e.preventDefault();
    setTab(TABS[next].id);
    tabRefs.current[next]?.focus();
  }

  if (isLoading) {
    return (
      <div className="cost-page" aria-busy="true" aria-label="Loading food costing">
        <section className="kpi-grid">
          {Array.from({ length: 4 }, (_, i) => <div key={i} className="skeleton skeleton-stat-card" />)}
        </section>
        <div className="ui-skeleton">
          {Array.from({ length: 6 }, (_, i) => <div key={i} className="skeleton ui-skeleton__row" />)}
        </div>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="cost-page">
        <div className="ui-state ui-state--error" role="alert">
          <span className="ui-state__icon" aria-hidden="true"><AlertTriangle size={22} /></span>
          <p className="ui-state__title">Couldn't load food costing</p>
          <p className="ui-state__text">{error.message}</p>
          <button type="button" className="ui-btn" onClick={() => refetch()}>Try again</button>
        </div>
      </div>
    );
  }

  const { items, stats } = data;
  const avg = stats.avg_food_cost_percent;
  const missing = stats.missing_recipe_count;
  const updatedLabel = dataUpdatedAt ? format(new Date(dataUpdatedAt), "h:mm a") : "";

  return (
    <div className="cost-page">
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
          <button type="button" className="dash-refresh" onClick={() => refetch()} disabled={isFetching} aria-label="Refresh food costing">
            <RefreshCw size={16} className={isFetching ? "is-spinning" : ""} aria-hidden="true" />
            <span>{isFetching ? "Refreshing…" : "Refresh"}</span>
          </button>
        </div>
      </div>

      {error && (
        <p className="dash-alert" role="alert">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>Couldn't refresh. Showing the last loaded data.</span>
        </p>
      )}

      {/* ----- summary ----- */}
      <section className="kpi-grid" aria-label="Food costing summary">
        <StatCard
          icon={Percent}
          tone="navy"
          label="Avg food cost"
          value={avg != null ? `${avg}%` : "—"}
          change={`Target: under ${TARGET_FOOD_COST_PCT}%`}
          changeType={avg != null && avg <= TARGET_FOOD_COST_PCT ? "up" : "warn"}
          trend={avg == null ? undefined : avg <= TARGET_FOOD_COST_PCT ? "ok" : "alert"}
        />
        <StatCard
          icon={TrendingUp}
          tone="green"
          label="Highest margin"
          value={stats.highest_margin?.item_name ?? "—"}
          valueClassName="stat-value-sm"
          change={stats.highest_margin ? `${stats.highest_margin.margin_percent}% margin` : "No costed items yet"}
          changeType={stats.highest_margin ? "up" : "muted"}
        />
        <StatCard
          icon={TrendingDown}
          tone="orange"
          label="Lowest margin"
          value={stats.lowest_margin?.item_name ?? "—"}
          valueClassName="stat-value-sm"
          change={
            stats.lowest_margin ? (
              <span className="kpi-lines">
                <span>{stats.lowest_margin.margin_percent}% margin</span>
                <span>Pricing priority</span>
              </span>
            ) : (
              "No costed items yet"
            )
          }
          changeType={stats.lowest_margin ? "warn" : "muted"}
        />
        <StatCard
          icon={ChefHat}
          tone="purple"
          label="Missing recipes"
          value={missing}
          change={
            missing > 0 ? (
              <span className="kpi-lines">
                <span>Stock isn't deducted</span>
                <span>when these sell</span>
              </span>
            ) : (
              "Every item has a recipe"
            )
          }
          changeType={missing > 0 ? "warn" : "up"}
          trend={missing > 0 ? "alert" : "ok"}
        />
      </section>

      {/* ----- tabs ----- */}
      <div className="cost-tabs" role="tablist" aria-label="Food costing sections" onKeyDown={onTabKeyDown}>
        {TABS.map((t, i) => (
          <button
            key={t.id}
            ref={(el) => { tabRefs.current[i] = el; }}
            id={`cost-tab-${t.id}`}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            aria-controls="cost-tabpanel"
            tabIndex={tab === t.id ? 0 : -1}
            className="cost-tab"
            style={{ "--tab-accent": t.accent }}
            onClick={() => setTab(t.id)}
          >
            <span className="cost-tab__icon" aria-hidden="true"><t.Icon size={16} /></span>
            {t.label}
          </button>
        ))}
      </div>

      <div className="cost-tabpanel" id="cost-tabpanel" role="tabpanel" aria-labelledby={`cost-tab-${tab}`}>
        {tab === "menu" ? <CostingPanel items={items} onOpenRecipe={setRecipeItem} /> : <IngredientPrices />}
      </div>

      <p className="cost-foot">
        <Info size={14} aria-hidden="true" />
        <span>
          Cost per serving = Σ (recipe quantity × current ingredient price). Summary numbers count only items currently
          on the menu. Names, categories and photos are managed on the Menu page.
        </span>
      </p>

      {recipeItem && <RecipeModal item={recipeItem} onClose={() => setRecipeItem(null)} />}
    </div>
  );
}