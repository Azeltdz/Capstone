import { useState } from "react";
import { format } from "date-fns";
import { AlertTriangle, ChevronDown, ChevronUp, CircleCheck, Clock, RefreshCw, ShoppingBasket } from "lucide-react";
import { useShoppingList } from "../../hooks/useKitchen";

const STEP = 10;

export default function ShoppingListView() {
  const { data, isLoading, error, refetch, isFetching, dataUpdatedAt } = useShoppingList();
  const [shown, setShown] = useState(STEP);
  const items = data?.items ?? [];
  const updatedLabel = dataUpdatedAt ? format(new Date(dataUpdatedAt), "h:mm a") : "";

  return (
    <div className="ana">
      <div className="dash-bar">
        <span className="dash-updated">
          {updatedLabel && (<><Clock size={14} aria-hidden="true" /> Updated {updatedLabel}</>)}
        </span>
        <div className="dash-bar__filters">
          <button type="button" className="dash-refresh" onClick={() => refetch()} disabled={isFetching} aria-label="Refresh shopping list">
            <RefreshCw size={16} className={isFetching ? "is-spinning" : ""} aria-hidden="true" />
            <span>{isFetching ? "Refreshing…" : "Refresh"}</span>
          </button>
        </div>
      </div>

      <section className="panel ana-panel" aria-labelledby="shop-title">
        <div className="panel-header-row">
          <h3 className="panel-title panel-title-icon" id="shop-title">
            <span className="panel-icon panel-icon--orange" aria-hidden="true"><ShoppingBasket size={16} /></span>
            Shopping list
            {items.length > 0 && <span className="panel-count">{items.length}</span>}
          </h3>
        </div>
        {data && <p className="panel-sub">Covers the next {data.horizon_days} days of expected use.</p>}

        {isLoading && (
          <div className="ui-skeleton" aria-busy="true" aria-label="Loading shopping list">
            {Array.from({ length: 4 }, (_, i) => <div key={i} className="skeleton ui-skeleton__row" />)}
          </div>
        )}

        {error && !data && (
          <div className="ui-state ui-state--error ui-state--compact" role="alert">
            <span className="ui-state__icon" aria-hidden="true"><AlertTriangle size={22} /></span>
            <p className="ui-state__title">Couldn't load the shopping list</p>
            <p className="ui-state__text">{error.message}</p>
            <button type="button" className="ui-btn" onClick={() => refetch()}>Try again</button>
          </div>
        )}

        {data && items.length === 0 && (
          <div className="ui-state ui-state--compact">
            <span className="ui-state__icon" aria-hidden="true"><CircleCheck size={22} /></span>
            <p className="ui-state__title">Nothing to buy</p>
            <p className="ui-state__text">Current stock covers the expected use of every ingredient.</p>
          </div>
        )}

        {items.length > 0 && (
          <>
            <ul className="ana-list">
              {items.slice(0, shown).map((p) => (
                <li className="ana-item" key={p.ingredient_id}>
                  <div className="ana-item__main">
                    <span className="ana-item__title">
                      {p.ingredient_name}
                      {p.urgent && <span className="ui-chip ui-chip--bad">Urgent</span>}
                    </span>
                    <span className="ana-item__sub">
                      On hand {p.on_hand} {p.unit}
                      {p.days_of_cover != null && ` · lasts about ${p.days_of_cover} days`}
                    </span>
                  </div>
                  <div className="ana-item__side">
                    <strong>{p.order_qty > 0 ? `Buy ${p.order_qty} ${p.unit}` : "Covered by transfer"}</strong>
                    {p.transfer_qty > 0 && (
                      <span className="ana-item__sub">Move {p.transfer_qty} {p.unit} from {p.transfer_from.join(", ")}</span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
            {items.length > STEP && (
              <div className="ana-more">
                {shown < items.length && (
                  <button type="button" className="ui-btn" onClick={() => setShown((n) => Math.min(items.length, n + STEP))}>
                    <ChevronDown size={16} aria-hidden="true" /> Show more ({items.length - shown})
                  </button>
                )}
                {shown > STEP && (
                  <button type="button" className="ui-btn ui-btn--ghost" onClick={() => setShown(STEP)}>
                    <ChevronUp size={16} aria-hidden="true" /> Show less
                  </button>
                )}
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}