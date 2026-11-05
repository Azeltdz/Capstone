import { useMemo, useState } from "react";
import toast from "react-hot-toast";
import { AlertTriangle, ChefHat, Plus, X } from "lucide-react";
import Dialog from "../../../components/Dialog";
import { useRecipe, useSaveRecipe } from "../../../hooks/useFoodCosting";
import { useIngredients } from "../../../hooks/useIngredients";
import { formatPeso } from "../../../utils/format";
import { TARGET_FOOD_COST_PCT, costTone } from "../../../constants/costing";

const MIN_QTY = 0.001;
const round2 = (n) => Math.round(n * 100) / 100;
const round3 = (n) => Math.round(n * 1000) / 1000; // the column stores 3 decimals
const signature = (price, rows) =>
  JSON.stringify([Number(price), rows.map((r) => [r.ingredient_id, round3(Number(r.quantity))])]);

function RecipeEditor({ item, recipe, ingredients, onClose }) {
  const save = useSaveRecipe();
  const byId = useMemo(() => new Map(ingredients.map((i) => [i.ingredient_id, i])), [ingredients]);

  const [initial] = useState(() => {
    const rows = recipe.map((l) => ({ ingredient_id: l.ingredient_id, quantity: String(l.quantity) }));
    return { rows, sig: signature(item.selling_price, rows) };
  });
  const [price, setPrice] = useState(String(item.selling_price));
  const [rows, setRows] = useState(initial.rows);
  const [addId, setAddId] = useState("");
  const [addQty, setAddQty] = useState("");
  const [error, setError] = useState("");

  const lines = rows.map((r) => {
    const ing = byId.get(r.ingredient_id);
    const qty = round3(Number(r.quantity));
    const valid = r.quantity !== "" && qty >= MIN_QTY;
    return { ...r, ing, qty, valid, cost: valid ? qty * (ing?.unit_cost ?? 0) : 0 };
  });

  const cost = round2(lines.reduce((s, l) => s + l.cost, 0));
  const priceNum = Number(price);
  const priceValid = price !== "" && priceNum > 0;
  const hasLines = lines.length > 0;
  const margin = priceValid && hasLines ? round2(priceNum - cost) : null;
  const marginPct = margin === null ? null : (margin / priceNum) * 100;
  const foodPct = margin === null ? null : (cost / priceNum) * 100;

  const dirty = signature(price, rows) !== initial.sig;
  const canSave = dirty && priceValid && lines.every((l) => l.valid) && !save.isPending;

  const usedIds = new Set(rows.map((r) => r.ingredient_id));
  const addable = useMemo(
    () =>
      ingredients
        .filter((i) => !usedIds.has(i.ingredient_id))
        .sort((a, b) => a.ingredient_name.localeCompare(b.ingredient_name)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ingredients, rows]
  );

  function requestClose() {
    if (dirty && !save.isPending && !window.confirm("Discard your unsaved changes?")) return;
    onClose();
  }

  function setQuantity(id, value) {
    setRows((r) => r.map((x) => (x.ingredient_id === id ? { ...x, quantity: value } : x)));
  }

  function addLine() {
    if (!addId) return setError("Choose an ingredient to add.");
    if (!(round3(Number(addQty)) >= MIN_QTY)) return setError(`Quantity must be at least ${MIN_QTY}.`);
    setRows((r) => [...r, { ingredient_id: Number(addId), quantity: String(addQty) }]);
    setAddId("");
    setAddQty("");
    setError("");
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (!canSave) return;
    setError("");
    try {
      await save.mutateAsync({
        itemId: item.item_id,
        lines: lines.map((l) => ({ ingredient_id: l.ingredient_id, quantity_per_unit: l.qty })),
        ...(priceNum !== Number(item.selling_price) ? { selling_price: priceNum } : {}),
      });
      toast.success("Recipe saved");
      onClose();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <Dialog
      title={`Recipe: ${item.item_name}`}
      subtitle={item.category || "Uncategorized"}
      size="lg"
      busy={save.isPending}
      onClose={requestClose}
      onSubmit={handleSubmit}
      footer={
        <>
          <button type="button" className="ui-btn" onClick={requestClose} disabled={save.isPending}>Cancel</button>
          <button type="submit" className="ui-btn ui-btn--primary" disabled={!canSave}>
            {save.isPending ? "Saving…" : "Save recipe"}
          </button>
        </>
      }
    >
      <div className="ui-form">
        <label className="ui-field rcp-price">
          <span className="ui-field__label">Selling price (₱)</span>
          <input
            className="ui-input"
            type="number"
            inputMode="decimal"
            min="0.01"
            step="0.01"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            aria-invalid={!priceValid}
          />
        </label>

        <div className="rcp-stats" role="status" aria-live="polite">
          <div className="rcp-stat">
            <span className="rcp-stat__label">Cost / serving</span>
            <span className="rcp-stat__value">{hasLines ? formatPeso(cost) : "—"}</span>
            <span className="rcp-stat__sub">{lines.length} ingredient{lines.length === 1 ? "" : "s"}</span>
          </div>
          <div className="rcp-stat">
            <span className="rcp-stat__label">Gross margin</span>
            <span className={`rcp-stat__value ${costTone(foodPct)}`}>{margin === null ? "—" : formatPeso(margin)}</span>
            <span className="rcp-stat__sub">{marginPct === null ? "Needs a recipe" : `${marginPct.toFixed(1)}% of price`}</span>
          </div>
          <div className="rcp-stat">
            <span className="rcp-stat__label">Food cost</span>
            <span className={`rcp-stat__value ${costTone(foodPct)}`}>{foodPct === null ? "—" : `${foodPct.toFixed(1)}%`}</span>
            <span className="rcp-stat__sub">Target: under {TARGET_FOOD_COST_PCT}%</span>
          </div>
        </div>

        <h4 className="rcp-heading">Ingredients per serving</h4>

        {hasLines ? (
          <ul className="rcp-lines">
            {lines.map((l) => (
              <li className="rcp-line" key={l.ingredient_id}>
                <span className="rcp-line__name">
                  <span className="rcp-line__title">{l.ing?.ingredient_name ?? "Unknown ingredient"}</span>
                  <span className="rcp-line__sub">{formatPeso(l.ing?.unit_cost ?? 0)}/{l.ing?.unit}</span>
                </span>
                <span className="rcp-line__qty">
                  <input
                    className="ui-input ui-input--qty"
                    type="number"
                    inputMode="decimal"
                    min={MIN_QTY}
                    step="0.001"
                    aria-label={`Quantity of ${l.ing?.ingredient_name}`}
                    aria-invalid={!l.valid}
                    value={l.quantity}
                    onChange={(e) => setQuantity(l.ingredient_id, e.target.value)}
                  />
                  <span className="rcp-line__unit">{l.ing?.unit}</span>
                </span>
                <span className="rcp-line__cost">{l.valid ? formatPeso(l.cost) : "—"}</span>
                <button
                  type="button"
                  className="ui-icon-btn ui-icon-btn--danger"
                  aria-label={`Remove ${l.ing?.ingredient_name}`}
                  onClick={() => setRows((r) => r.filter((x) => x.ingredient_id !== l.ingredient_id))}
                >
                  <X size={18} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <div className="ui-state ui-state--compact">
            <span className="ui-state__icon" aria-hidden="true"><ChefHat size={22} /></span>
            <p className="ui-state__title">No ingredients yet</p>
            <p className="ui-state__text">With no recipe, selling this item deducts no stock and its margin can't be calculated.</p>
          </div>
        )}

        <div className="rcp-add">
          <select
            className="ui-input rcp-add__select"
            value={addId}
            onChange={(e) => setAddId(e.target.value)}
            aria-label="Ingredient to add"
          >
            <option value="">{addable.length ? "Add an ingredient…" : "No more ingredients to add"}</option>
            {addable.map((i) => (
              <option key={i.ingredient_id} value={i.ingredient_id}>{i.ingredient_name} ({i.unit})</option>
            ))}
          </select>
          <span className="rcp-line__qty">
            <input
              className="ui-input ui-input--qty"
              type="number"
              inputMode="decimal"
              min={MIN_QTY}
              step="0.001"
              placeholder="Qty"
              value={addQty}
              aria-label="Quantity to add"
              onChange={(e) => setAddQty(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addLine(); } }}
            />
            <span className="rcp-line__unit">{byId.get(Number(addId))?.unit}</span>
          </span>
          <button type="button" className="ui-btn" onClick={addLine}>
            <Plus size={16} aria-hidden="true" /> Add
          </button>
        </div>
        <p className="ui-field__hint">
          Quantities use each ingredient's own unit. New ingredients are created from Inventory → Add item.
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

export default function RecipeModal({ item, onClose }) {
  const recipe = useRecipe(item.item_id);
  const ingredients = useIngredients();

  if (recipe.data && ingredients.data) {
    return <RecipeEditor item={item} recipe={recipe.data} ingredients={ingredients.data} onClose={onClose} />;
  }

  const error = recipe.error || ingredients.error;
  return (
    <Dialog title={`Recipe: ${item.item_name}`} subtitle={item.category || undefined} size="lg" onClose={onClose}>
      {error ? (
        <div className="ui-state ui-state--error" role="alert">
          <span className="ui-state__icon" aria-hidden="true"><AlertTriangle size={22} /></span>
          <p className="ui-state__title">Couldn't load the recipe</p>
          <p className="ui-state__text">{error.message}</p>
          <button type="button" className="ui-btn" onClick={() => { recipe.refetch(); ingredients.refetch(); }}>
            Try again
          </button>
        </div>
      ) : (
        <div className="ui-skeleton" aria-busy="true" aria-label="Loading recipe">
          {Array.from({ length: 4 }, (_, i) => <div key={i} className="skeleton ui-skeleton__row" />)}
        </div>
      )}
    </Dialog>
  );
}