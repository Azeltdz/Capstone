// src/pages/cashier/pos/MenuStep.jsx
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronLeft, ChevronRight, Minus, Plus, Search, X } from "lucide-react";
import { useMenuCategories, useMenuItems } from "../../../hooks/useMenuItems";
import MenuImage from "../../../components/MenuImage";
import { formatPeso } from "../../../utils/format";

const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/* One scrolling row of tabs with < and > buttons that appear only when there is more to see. */
function CategoryTabs({ categories, activeKey, onSelect, loading, error }) {
  const scrollerRef = useRef(null);
  const [edge, setEdge] = useState({ left: false, right: false });

  const updateEdges = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const left = el.scrollLeft > 4;
    const right = el.scrollLeft < el.scrollWidth - el.clientWidth - 4;
    setEdge((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
  }, []);

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return undefined;
    updateEdges();
    const observer = new ResizeObserver(updateEdges);
    observer.observe(el);
    return () => observer.disconnect();
  }, [categories.length, updateEdges]);

  function scrollByPage(direction) {
    const el = scrollerRef.current;
    if (!el) return;
    el.scrollBy({
      left: direction * el.clientWidth * 0.7,
      behavior: prefersReducedMotion() ? "auto" : "smooth",
    });
  }

  function select(key, node) {
    onSelect(key);
    node.scrollIntoView({
      inline: "center",
      block: "nearest",
      behavior: prefersReducedMotion() ? "auto" : "smooth",
    });
  }

  return (
    <div className="category-bar">
      {edge.left && (
        <button
          type="button"
          className="category-bar__arrow category-bar__arrow--left"
          onClick={() => scrollByPage(-1)}
          aria-label="Scroll categories left"
        >
          <ChevronLeft size={20} aria-hidden="true" />
        </button>
      )}

      <div className="category-grid" ref={scrollerRef} onScroll={updateEdges} role="group" aria-label="Menu categories">
        {error && <p className="error-text">Couldn't load categories. {error.message}</p>}
        {loading && <p className="loading-text">Loading categories…</p>}
        {categories.map((cat) => (
          <button
            type="button"
            key={cat.key}
            className={`category-card ${activeKey === cat.key ? "selected" : ""}`}
            aria-pressed={activeKey === cat.key}
            onClick={(e) => select(cat.key, e.currentTarget)}
          >
            <span className="category-name">{cat.name}</span>
            <span className="category-count">{cat.itemCount}</span>
          </button>
        ))}
      </div>

      {edge.right && (
        <button
          type="button"
          className="category-bar__arrow category-bar__arrow--right"
          onClick={() => scrollByPage(1)}
          aria-label="Scroll categories right"
        >
          <ChevronRight size={20} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

export default function MenuStep({ cart, onQtyChange, onBack }) {
  const [activeCategory, setActiveCategory] = useState(null);
  const [query, setQuery] = useState(""); // the search box is not connected to the item list yet
  const { categories, isLoading: categoriesLoading, error: categoriesError } = useMenuCategories();
  const sortedCategories = categories;

  const effectiveCategory = activeCategory ?? sortedCategories[0]?.key ?? null;
  const { data: allItems = [], isLoading: itemsLoading, error: itemsError } = useMenuItems();

  const term = query.trim().toLowerCase();
  const searching = term.length > 0;

  const visibleItems = useMemo(
    () =>
      searching
        ? allItems.filter((i) => i.item_name.toLowerCase().includes(term))
        : allItems.filter((i) => i.category === effectiveCategory),
    [allItems, searching, term, effectiveCategory]
  );

  return (
    <div className="pos-main">
      {/* Same markup and position as step 1 */}
      <ol className="pos-steps" aria-label="Order steps">
        <li className="pos-steps__item is-done">
          <span className="pos-steps__num"><Check size={14} aria-hidden="true" /></span>Table
        </li>
        <li className="pos-steps__item is-current" aria-current="step">
          <span className="pos-steps__num">2</span>Menu
        </li>
      </ol>

      <div className="pos-bar">
        <button type="button" className="back-link" onClick={onBack}>
          <ChevronLeft size={18} aria-hidden="true" /> Back
        </button>

        <div className="pos-search" role="search">
          <Search className="pos-search__icon" size={18} aria-hidden="true" />
          <input
            className="pos-search__input"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search Menu Items"
            aria-label="Search Menu Items"
            autoComplete="off"
            enterKeyHint="search"
          />
          {query && (
            <button type="button" className="pos-search__clear" onClick={() => setQuery("")} aria-label="Clear search">
              <X size={16} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      <CategoryTabs
        categories={sortedCategories}
        activeKey={searching ? null : effectiveCategory}
        onSelect={(key) => { setActiveCategory(key); setQuery(""); }}
        loading={categoriesLoading}
        error={categoriesError}
      />

      {searching && !itemsLoading && !itemsError && (
        <p className="search-summary" aria-live="polite">
          {visibleItems.length} {visibleItems.length === 1 ? "result" : "results"} for “{query.trim()}” in all categories
        </p>
      )}

      <div className="item-grid">
        {itemsError && <p className="error-text">Couldn't load items. {itemsError.message}</p>}

        {itemsLoading &&
          Array.from({ length: 8 }, (_, i) => (
            <article className="item-card item-card--loading" key={i} aria-hidden="true">
              <div className="item-media" />
              <div className="item-line" />
              <div className="item-line item-line--short" />
            </article>
          ))}

        {!itemsLoading &&
          visibleItems.map((item) => {
            const qty = cart[item.item_id]?.qty || 0;
            return (
              <article className={`item-card ${qty > 0 ? "is-selected" : ""}`} key={item.item_id}>
                <div className="item-media">
                  <MenuImage url={item.image_url} category={item.category} />
                  {qty > 0 && (
                    <span className="item-badge" aria-label={`${qty} in order`}>{qty}</span>
                  )}
                </div>

                <div className="item-body">
                  <h3 className="item-name">{item.item_name}</h3>
                  {searching && <span className="item-category">{item.category}</span>}
                  <span className="item-price">{formatPeso(Number(item.selling_price))}</span>
                </div>

                {qty === 0 ? (
                  <button type="button" className="add-btn" onClick={() => onQtyChange(item, 1)} aria-label={`Add ${item.item_name}`}>
                    <Plus size={18} aria-hidden="true" /> Add
                  </button>
                ) : (
                  <div className="item-stepper">
                    <button type="button" className="stepper-btn" onClick={() => onQtyChange(item, qty - 1)} aria-label={`Remove one ${item.item_name}`}>
                      <Minus size={18} aria-hidden="true" />
                    </button>
                    <span className="stepper-qty" aria-live="polite">{qty}</span>
                    <button type="button" className="stepper-btn stepper-btn--plus" onClick={() => onQtyChange(item, qty + 1)} aria-label={`Add one ${item.item_name}`}>
                      <Plus size={18} aria-hidden="true" />
                    </button>
                  </div>
                )}
              </article>
            );
          })}

        {!itemsLoading && !itemsError && visibleItems.length === 0 && (
          <p className="loading-text">
            {searching ? `No menu items match “${query.trim()}”.` : "No items in this category yet."}
          </p>
        )}
      </div>
    </div>
  );
}