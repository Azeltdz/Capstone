// src/components/SearchSelect.jsx
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Search } from "lucide-react";

/**
 * options: [{ value, label, hint? }]
 * Closed: shows the selected label. Open: type to filter, ↑ ↓ to move, Enter to pick, Esc to close.
 */
export default function SearchSelect({
  label, options, value, onChange, icon: Icon = Search,
  placeholder = "Search…", emptyText = "No matches", disabled = false,
}) {
  const uid = useId();
  const listId = `${uid}-list`;
  const listRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);

  const selected = options.find((o) => o.value === value) ?? null;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? options.filter((o) => o.label.toLowerCase().includes(q)) : options;
  }, [options, query]);

  const activeIndex = Math.min(active, Math.max(0, filtered.length - 1));

  function openList() {
    setQuery("");
    setActive(Math.max(0, options.findIndex((o) => o.value === value)));
    setOpen(true);
  }

  function close() {
    setOpen(false);
    setQuery("");
  }

  function choose(option) {
    onChange(option.value);
    close();
  }

  function handleKeyDown(e) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!open) openList();
      else setActive((i) => Math.min(i + 1, filtered.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (open) setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter" && open && filtered[activeIndex]) {
      e.preventDefault();
      choose(filtered[activeIndex]);
    } else if (e.key === "Escape" && open) {
      e.preventDefault();
      close();
    }
  }

  // keep the highlighted option in view while using the arrow keys
  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector(`[data-index="${activeIndex}"]`)?.scrollIntoView({ block: "nearest" });
  }, [open, activeIndex]);

  return (
    <div className="ss">
      <Icon className="ss__icon" size={16} aria-hidden="true" />
      <input
        className="ss__input"
        type="text"
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && filtered[activeIndex] ? `${uid}-opt-${activeIndex}` : undefined}
        autoComplete="off"
        disabled={disabled}
        value={open ? query : selected?.label ?? ""}
        placeholder={open ? selected?.label ?? placeholder : placeholder}
        onFocus={openList}
        onClick={() => { if (!open) openList(); }}
        onBlur={close}
        onChange={(e) => { setQuery(e.target.value); setActive(0); }}
        onKeyDown={handleKeyDown}
      />
      <ChevronDown className="ss__chevron" size={16} aria-hidden="true" />
      <span className="sr-only" role="status">{open ? `${filtered.length} results` : ""}</span>

      {open && (
        // mouse-down is cancelled so the input keeps focus until the click lands
        <ul id={listId} ref={listRef} role="listbox" aria-label={label} className="ss__list" onMouseDown={(e) => e.preventDefault()}>
          {filtered.length === 0 && <li className="ss__empty" role="presentation">{emptyText}</li>}
          {filtered.map((o, i) => (
            <li
              key={o.value}
              id={`${uid}-opt-${i}`}
              data-index={i}
              role="option"
              aria-selected={o.value === value}
              className={`ss__option${i === activeIndex ? " is-active" : ""}${o.value === value ? " is-selected" : ""}`}
              onMouseEnter={() => setActive(i)}
              onClick={() => choose(o)}
            >
              <span className="ss__label" title={o.label}>{o.label}</span>
              {o.hint && <span className="ss__hint">{o.hint}</span>}
              {o.value === value && <Check size={14} aria-hidden="true" />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}