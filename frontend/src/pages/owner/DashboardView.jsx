// src/pages/owner/DashboardView.jsx
import { useCallback, useId, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { createPortal } from "react-dom";
import { Bar } from "react-chartjs-2";
import { Chart as ChartJS, CategoryScale, LinearScale, BarElement, Tooltip, Title } from "chart.js";
import {
  AlertTriangle, ArrowUpDown, Banknote, BarChart3, Beef, Cake, CalendarDays, CalendarRange, ChevronRight,
  CircleCheck, Clock, Coffee, Cookie, Crown, CupSoda, Drumstick, EggFried, Fish, Flag, HeartCrack, Info,
  Lightbulb, Package, Pizza, Receipt, RefreshCw, Salad, Sandwich, Soup, Store, TrendingDown, TrendingUp,
  Trophy, UtensilsCrossed, Wallet, Wheat, X,
} from "lucide-react";
import { addDays, differenceInCalendarDays, format, parseISO, subMonths } from "date-fns";
import StatCard from "../../components/StatCard";
import { useModal } from "../../hooks/useModal";
import { useDashboard, useBranchComparison } from "../../hooks/useAnalytics";
import { useBranches } from "../../hooks/useBranches";
import { useMenuItems } from "../../hooks/useMenuItems";
import { buildBranchColors } from "../../utils/branchColors";
import { imageSrc } from "../../utils/image";
import { formatPeso, formatPesoWhole, manilaToday } from "../../utils/format";

ChartJS.register(CategoryScale, LinearScale, BarElement, Tooltip, Title);
ChartJS.defaults.font.family = "'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Helvetica, Arial, sans-serif";

const COLORS = {
  primary: "#fc620e",
  secondary: "#E9A23B",
  purple: "#7c5cbf",
  orange: "#b3600a",
  border: "#e2e5ea",
  textSecondary: "#6b7280",
};

const withAlpha = (hex, alpha) => `${hex}${alpha}`;

const MAX_LIST = 10;       // rows in the View more dialogs
const PREVIEW_COUNT = 5;   // rows shown on the dashboard itself
const MAX_NOTICES = 6;

const PERIOD_OPTIONS = [
  { value: "today", label: "Today", days: 1 },
  { value: "7d", label: "Last 7 days", days: 7 },
  { value: "30d", label: "Last 30 days", days: 30 },
  { value: "3m", label: "Last 3 months", months: 3 },
  { value: "6m", label: "Last 6 months", months: 6 },
  { value: "12m", label: "Last 12 months", months: 12 },
  { value: "24m", label: "Last 24 months", months: 24 },
];

const MAX_RANGE_DAYS = 732; // keep in sync with the API

const isoShift = (iso, delta) => format(addDays(parseISO(iso), delta), "yyyy-MM-dd");
const dayCount = ({ from, to }) => differenceInCalendarDays(parseISO(to), parseISO(from)) + 1;

// Month presets are calendar months: "Last 3 months" on Nov 10 starts Aug 11.
function presetRange(period, today) {
  const p = PERIOD_OPTIONS.find((x) => x.value === period) ?? PERIOD_OPTIONS[0];
  const from = p.months
    ? format(addDays(subMonths(parseISO(today), p.months), 1), "yyyy-MM-dd")
    : isoShift(today, -(p.days - 1));
  return { from, to: today };
}
// Keeps a typed custom range valid: from <= to <= today, and no longer than the API allows.
function normalizeRange(from, to, today) {
  const end = to > today ? today : to;
  let start = from > end ? end : from;
  const earliest = isoShift(end, -(MAX_RANGE_DAYS - 1));
  if (start < earliest) start = earliest;
  return { from: start, to: end };
}

const tooltipStyle = {
  backgroundColor: "#ffffff",
  titleColor: "#1a1a1a",
  bodyColor: COLORS.textSecondary,
  borderColor: COLORS.border,
  borderWidth: 1,
  padding: 10,
  cornerRadius: 10,
  titleFont: { weight: "700", size: 13 },
  bodyFont: { size: 12.5 },
  displayColors: false,
};

const baseScaleOptions = {
  grid: { color: COLORS.border, drawTicks: false },
  ticks: { color: COLORS.textSecondary, font: { size: 11 }, maxTicksLimit: 6 },
  border: { display: false },
};

const responsiveBase = {
  responsive: true,
  maintainAspectRatio: false,
  resizeDelay: 200,
  animation: false,
};

const COMPARE_ROWS = [
  { key: "sales", label: "Sales", lead: (b) => b.sales, format: (b) => formatPeso(b.sales) },
  { key: "orders", label: "Paid orders", lead: (b) => b.orders, format: (b) => b.orders },
  { key: "avg", label: "Average order", lead: (b) => b.avg_order_value, format: (b) => formatPeso(b.avg_order_value) },
  { key: "mix", label: "Dine-in / Take-out / Delivery", format: (b) => `${b.dine_in} / ${b.take_out} / ${b.delivery}` },
  { key: "top", label: "Best seller", format: (b) => (b.top_item ? `${b.top_item.name} (${b.top_item.quantity})` : "—") },
  { key: "vat", label: "VAT collected", format: (b) => formatPeso(b.vat_amount) },
  { key: "pwd", label: "PWD discounts", format: (b) => formatPeso(b.pwd_discount) },
  { key: "unpaid", label: "Unpaid bills", format: (b) => (b.unpaid_bills ? `${b.unpaid_bills} · ${formatPeso(b.unpaid_amount)}` : "None") },
  { key: "low", label: "Low-stock ingredients", format: (b) => b.low_stock_count },
];

/* ---------- dish thumbnail substitute (the dashboard data has no photos) ---------- */
const DISH_ICONS = [
  [/chicken|wing|teriyaki|drumstick/i, Drumstick],
  [/egg/i, EggFried],
  [/soup|lomi|sinigang|chami|pansit|noodle|canton|mami/i, Soup],
  [/beef|pork|sisig|sizzling|steak|lechon|bbq|ham|bacon/i, Beef],
  [/rice|silog|nasi|bowl|garlic/i, Wheat],
  [/fish|shrimp|squid|bangus|tuna/i, Fish],
  [/salad|veg/i, Salad],
  [/burger|sandwich/i, Sandwich],
  [/pizza/i, Pizza],
  [/coffee|tea|latte|mocha/i, Coffee],
  [/juice|soda|coke|drink|shake|lemonade|iced/i, CupSoda],
  [/cake|dessert|halo|ice cream|leche|flan/i, Cake],
  [/cookie|biscuit/i, Cookie],
];

const dishIcon = (name) => DISH_ICONS.find(([re]) => re.test(name))?.[1] ?? UtensilsCrossed;

function dishTone(name) {
  let h = 0;
  for (const ch of name) h = (h + ch.charCodeAt(0)) % 6;
  return h;
}

function DishThumb({ name, url, large = false }) {
  const src = imageSrc(url);
  const [failed, setFailed] = useState(null);
  const showPhoto = src && failed !== src;
  const Icon = dishIcon(name);
  return (
    <span
      className={`dish-thumb ${showPhoto ? "dish-thumb--photo" : `dish-thumb--${dishTone(name)}`}${large ? " dish-thumb--lg" : ""}`}
      aria-hidden="true"
    >
      {showPhoto ? (
        <img src={src} alt="" loading="lazy" decoding="async" onError={() => setFailed(src)} />
      ) : (
        <Icon size={large ? 24 : 20} />
      )}
    </span>
  );
}

/* ---------- small helpers ---------- */
function compareLabel(days, endsToday) {
  if (days === 1) return endsToday ? "this time yesterday" : "the day before";
  if (days > 92) return "the previous period";
  return `the previous ${days} days`;
}

function changeVsPrevious(current, previous, label) {
  if (previous === 0) return { change: `No data for ${label}`, changeType: "muted", trend: "flat" };
  const pct = Math.round(((current - previous) / previous) * 100);
  if (pct === 0) return { change: `Same as ${label}`, changeType: "muted", trend: "flat" };
  return pct > 0
    ? { change: `${pct}% vs ${label}`, changeType: "up", trend: "up" }
    : { change: `${Math.abs(pct)}% vs ${label}`, changeType: "warn", trend: "down" };
}

function summarizeNames(names, max = 2) {
  const unique = [...new Set(names)];
  const shown = unique.slice(0, max).join(", ");
  return unique.length > max ? `${shown} +${unique.length - max} more` : shown;
}

const shortDate = (s) => format(new Date(`${s}T00:00:00`), "MMM d");
const formatRange = (from, to) => (from === to ? shortDate(from) : `${shortDate(from)} – ${shortDate(to)}`);

/* ---------- reusable pieces ---------- */
function DishList({ items, tone = "green", max, empty = "No sales in this period yet." }) {
  if (items.length === 0) return <p className="dish-list__empty">{empty}</p>;
  const top = max ?? Math.max(0, ...items.map((i) => i.amount));
  return (
    <ol className="dish-list">
      {items.map((i) => {
        const pct = top > 0 && i.amount > 0 ? Math.max(4, Math.min(100, Math.round((i.amount / top) * 100))) : 0;
        return (
          <li className="dish-list__item" key={i.id}>
            <DishThumb name={i.name} url={i.image} />
            <div className="dish-list__body">
              <span className="dish-list__name" title={i.name}>{i.name}</span>
              <span className={`dish-list__bar dish-list__bar--${tone}`} style={{ "--pct": `${pct}%` }} aria-hidden="true" />
            </div>
            <span className="dish-list__value">{i.label}</span>
          </li>
        );
      })}
    </ol>
  );
}

function Spotlight({ tone, icon: Icon, label, item }) {
  return (
    <article className={`spotlight spotlight--${tone}`}>
      <h4 className="spotlight__label"><Icon size={16} aria-hidden="true" /> {label}</h4>
      {item ? (
        <div className="spotlight__body">
          <DishThumb name={item.name} url={item.image} large />
          <div className="spotlight__text">
            <span className="spotlight__name" title={item.name}>{item.name}</span>
            <span className="spotlight__value">{item.label}</span>
          </div>
        </div>
      ) : (
        <p className="spotlight__empty">No sales in this period yet.</p>
      )}
    </article>
  );
}

function DashModal({ title, subtitle, onClose, children }) {
  const titleId = useId();
  useModal(onClose);
  // Rendered in <body> so it is never trapped inside the dashboard's layout container.
  return createPortal(
    <div className="dash-modal" onClick={onClose}>
      <div className="dash-modal__panel" role="dialog" aria-modal="true" aria-labelledby={titleId} onClick={(e) => e.stopPropagation()}>
        <header className="dash-modal__head">
          <div>
            <h3 className="dash-modal__title" id={titleId}>{title}</h3>
            {subtitle && <p className="dash-modal__sub">{subtitle}</p>}
          </div>
          <button type="button" className="dash-modal__close" onClick={onClose} aria-label="Close">
            <X size={20} aria-hidden="true" />
          </button>
        </header>
        <div className="dash-modal__body">{children}</div>
      </div>
    </div>,
    document.body
  );
}

function DashboardSkeleton() {
  return (
    <div className="dash" aria-busy="true" aria-label="Loading dashboard">
      <div className="skeleton skeleton-title skeleton-title--short" />
      <section className="stat-section">
        <div className="stat-grid-5">
          {Array.from({ length: 5 }, (_, i) => (
            <div key={i} className="stat-card skeleton skeleton-stat-card" />
          ))}
        </div>
      </section>
      <div className="dash-grid">
        {Array.from({ length: 2 }, (_, i) => (
          <div key={i} className="panel">
            <div className="skeleton skeleton-title skeleton-title--short" />
            <div className="skeleton skeleton-chart" />
          </div>
        ))}
      </div>
    </div>
  );
}

/* ---------- page ---------- */
export default function DashboardView() {
  const today = manilaToday();
  const [selectedId, setSelectedId] = useState(null);
  const [period, setPeriod] = useState("today");
  const [customOpen, setCustomOpen] = useState(false);
  const [customFrom, setCustomFrom] = useState(today);
  const [customTo, setCustomTo] = useState(today);
  const [modal, setModal] = useState(null); // null | "top" | "rank"

  const range = useMemo(
    () => (customOpen ? { from: customFrom, to: customTo } : presetRange(period, today)),
    [customOpen, customFrom, customTo, period, today]
  );
  const days = dayCount(range);
  // A plain "today" request shares its cache entry with the sidebar badge, so it is only fetched once.
  const queryRange = range.from === today && range.to === today ? undefined : range;

  const { data, error, isLoading, isFetching, isPlaceholderData, refetch, dataUpdatedAt } = useDashboard(queryRange);
  const comparison = useBranchComparison(range);
  const { data: menuItems = [] } = useMenuItems();
  const imageById = useMemo(() => new Map(menuItems.map((m) => [m.item_id, m.image_url])), [menuItems]);

  const { data: allBranches = [] } = useBranches();
  const branchColors = useMemo(() => buildBranchColors(allBranches), [allBranches]);

  const branches = useMemo(() => data?.branches ?? [], [data]);

  // If the selected branch disappears (e.g. deactivated), quietly fall back to "all".
  const activeId = branches.some((b) => b.branch_id === selectedId) ? selectedId : null;
  const selectedBranch = branches.find((b) => b.branch_id === activeId) ?? null;

  const toggleBranch = useCallback(
    (id) => setSelectedId((prev) => (prev === id ? null : id)),
    []
  );

  const visible = useMemo(
    () => (activeId ? branches.filter((b) => b.branch_id === activeId) : branches),
    [branches, activeId]
  );
  const visibleIds = useMemo(() => new Set(visible.map((b) => b.branch_id)), [visible]);

  // Stat cards follow the same filter as the panels.
  const totals = useMemo(
    () =>
      visible.reduce(
        (t, b) => ({
          sales: t.sales + b.sales_today,
          salesPrev: t.salesPrev + b.sales_yesterday,
          tx: t.tx + b.transactions_today,
          txPrev: t.txPrev + b.transactions_yesterday,
        }),
        { sales: 0, salesPrev: 0, tx: 0, txPrev: 0 }
      ),
    [visible]
  );

  const lowStock = useMemo(
    () => (data?.low_stock ?? []).filter((r) => visibleIds.has(r.branch_id)),
    [data, visibleIds]
  );

  const topList = useMemo(() => {
    const byItem = new Map();
    for (const row of data?.top_items ?? []) {
      if (!visibleIds.has(row.branch_id)) continue;
      const entry = byItem.get(row.item_id) ?? { id: row.item_id, name: row.item_name, sold: 0 };
      entry.sold += row.total_sold;
      byItem.set(row.item_id, entry);
    }
    return [...byItem.values()]
      .sort((a, b) => b.sold - a.sold)
      .slice(0, MAX_LIST)
      .map((i) => ({ id: i.id, name: i.name, image: imageById.get(i.id), amount: i.sold, label: `${i.sold} sold` }));
  }, [data, visibleIds, imageById]);

  // Unpaid (pay-later) bills still to collect. They are not counted as sales.
  const unpaid = useMemo(
    () =>
      (data?.unpaid ?? [])
        .filter((u) => visibleIds.has(u.branch_id))
        .reduce((t, u) => ({ bills: t.bills + u.bills, amount: t.amount + u.amount }), { bills: 0, amount: 0 }),
    [data, visibleIds]
  );

  // Best and least sellers over the selected range (items with no sales count as zero).
  const { bestList, leastList } = useMemo(() => {
    const sold = new Map();
    for (const row of data?.top_items ?? []) {
      if (!visibleIds.has(row.branch_id)) continue;
      const entry = sold.get(row.item_id) ?? { id: row.item_id, name: row.item_name, qty: 0 };
      entry.qty += row.total_sold;
      sold.set(row.item_id, entry);
    }
    for (const item of data?.active_items ?? []) {
      if (!sold.has(item.item_id)) sold.set(item.item_id, { id: item.item_id, name: item.item_name, qty: 0 });
    }
    const toRow = (i) => ({
      id: i.id,
      name: i.name,
      image: imageById.get(i.id),
      amount: i.qty,
      label: i.qty === 0 ? "No sales" : `${i.qty} sold`,
    });
    const ranked = [...sold.values()].sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name));
    return {
      bestList: ranked.filter((i) => i.qty > 0).slice(0, MAX_LIST).map(toRow),
      leastList: [...ranked].reverse().slice(0, MAX_LIST).map(toRow),
    };
  }, [data, visibleIds, imageById]);
  const bestMax = bestList[0]?.amount ?? 0;

  // Branch pace anomalies first, then reorder advice, then "demand falling" notes.
  const notices = useMemo(() => {
    if (!data) return [];
    const list = [];
    for (const b of visible) {
      if (b.flagged) {
        list.push({
          key: `pace-${b.branch_id}`,
          kind: "pace",
          warn: true,
          text: `${b.branch_name} is ${b.percent_below}% below its usual pace for this time of day (${b.today_count} orders vs about ${b.baseline_avg}).`,
        });
      }
    }
    for (const r of data.recommendations) {
      if (!visibleIds.has(r.branch_id)) continue;
      list.push({
        key: `rec-${r.branch_id}-${r.item_id}`,
        kind: r.reorder_qty > 0 ? "reorder" : "trend",
        warn: r.reorder_qty > 0,
        text: activeId ? r.recommendation : `${r.branch_name}: ${r.recommendation}`,
      });
    }
    return list;
  }, [data, visible, visibleIds, activeId]);

  const salesChart = useMemo(() => {
    if (!branches.length) return null;
    return {
      data: {
        labels: branches.map((b) => b.branch_name),
        datasets: [
          {
            label: "Sales",
            data: branches.map((b) => b.sales_today),
            backgroundColor: branches.map((b) => {
              const base = branchColors.get(b.branch_id) ?? COLORS.navy;
              if (!activeId) return base;
              return b.branch_id === activeId ? base : withAlpha(base, "33");
            }),
            borderRadius: 8,
            maxBarThickness: 56,
          },
        ],
      },
      options: {
        ...responsiveBase,
        onHover: (event, elements) => {
          event.native.target.style.cursor = elements.length ? "pointer" : "default";
        },
        onClick: (event, elements) => {
          if (!elements.length) return;
          toggleBranch(branches[elements[0].index].branch_id);
        },
        plugins: {
          legend: { display: false },
          tooltip: { ...tooltipStyle, callbacks: { label: (ctx) => formatPeso(ctx.parsed.y) } },
        },
        scales: {
          x: { ...baseScaleOptions, grid: { display: false } },
          y: {
            ...baseScaleOptions,
            beginAtZero: true,
            ticks: { ...baseScaleOptions.ticks, callback: (v) => formatPesoWhole(v) },
          },
        },
      },
    };
  }, [branches, activeId, toggleBranch, branchColors]);

  if (isLoading) return <DashboardSkeleton />;

  if (!data) {
    return (
      <div className="dash">
        <div className="dash-alert dash-alert--block" role="alert">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>Couldn't load the dashboard. {error?.message}</span>
          <button type="button" className="dash-refresh" onClick={() => refetch()}>Try again</button>
        </div>
      </div>
    );
  }

  const updatedLabel = format(new Date(dataUpdatedAt), "h:mm a");
  const scopeLabel = customOpen
    ? formatRange(range.from, range.to)
    : PERIOD_OPTIONS.find((p) => p.value === period)?.label ?? "Today";
  const prevLabel = compareLabel(days, range.to === today);
  const branchSuffix = selectedBranch ? ` · ${selectedBranch.branch_name}` : "";

  const pacePlaces = notices.filter((n) => n.kind === "pace").length;
  const reorders = notices.filter((n) => n.kind === "reorder").length;
  const flagCount = pacePlaces + reorders;
  const lowStockNames = summarizeNames(lowStock.map((r) => r.ingredient_name));

  const cmp = comparison.data?.branches ?? [];
  const cmpBusy = comparison.isFetching && !comparison.isLoading;
  let cmpGap = null;
  if (cmp.length === 2) {
    const [first, second] = [...cmp].sort((a, b) => b.sales - a.sales);
    if (first.sales === second.sales) cmpGap = "Both branches have the same sales.";
    else {
      const pct = second.sales > 0 ? ` (${Math.round(((first.sales - second.sales) / second.sales) * 100)}% more than ${second.branch_name})` : "";
      cmpGap = `${first.branch_name} leads by ${formatPeso(first.sales - second.sales)}${pct}.`;
    }
  }

  return (
    <div className={`dash${isPlaceholderData ? " is-updating" : ""}`}>
      {/* ----- toolbar ----- */}
      <div className="dash-bar">
        <span className="dash-updated">
          <Clock size={14} aria-hidden="true" /> Updated {updatedLabel}
        </span>

        <div className="dash-bar__filters">
          <label className="dash-select">
            <span className="sr-only">Branch</span>
            <Store className="dash-select__icon" size={16} aria-hidden="true" />
            <select
              className="dash-select__control"
              value={activeId ?? ""}
              onChange={(e) => {
                const v = e.target.value;
                setSelectedId(v === "" ? null : (branches.find((b) => String(b.branch_id) === v)?.branch_id ?? null));
              }}
            >
              <option value="">All branches</option>
              {branches.map((b) => (
                <option key={b.branch_id} value={b.branch_id}>{b.branch_name}</option>
              ))}
            </select>
          </label>

          <label className="dash-select">
            <span className="sr-only">Date range</span>
            <CalendarDays className="dash-select__icon" size={16} aria-hidden="true" />
            <select className="dash-select__control" value={period}
              onChange={(e) => { setPeriod(e.target.value); setCustomOpen(false); }}>
              {PERIOD_OPTIONS.map((p) => (
                <option key={p.value} value={p.value}>{p.label}</option>
              ))}
            </select>
          </label>

          <button
            type="button"
            className="dash-custom-btn"
            aria-pressed={customOpen}
            onClick={() => {
              if (!customOpen) {
                // start from whatever range is showing now
                setCustomFrom(range.from);
                setCustomTo(range.to);
              }
              setCustomOpen((o) => !o);
            }}
          >
            <CalendarRange size={16} aria-hidden="true" /> Custom
          </button>

          {customOpen && (
            <div className="dash-range" role="group" aria-label="Custom date range">
              <label className="dash-range__field">
                <input
                  type="date"
                  value={customFrom}
                  min={isoShift(customTo, -(MAX_RANGE_DAYS - 1))}
                  max={customTo}
                  onChange={(e) => {
                    if (!e.target.value) return;
                    const r = normalizeRange(e.target.value, customTo, today);
                    setCustomFrom(r.from);
                    setCustomTo(r.to);
                  }}
                />
              </label>
              <label className="dash-range__field">
                <span>To</span>
                <input
                  type="date"
                  value={customTo}
                  min={customFrom}
                  max={today}
                  onChange={(e) => {
                    if (!e.target.value) return;
                    const r = normalizeRange(customFrom, e.target.value, today);
                    setCustomFrom(r.from);
                    setCustomTo(r.to);
                  }}
                />
              </label>
            </div>
          )}

          <button type="button" className="dash-refresh" onClick={() => refetch()} disabled={isFetching} aria-label="Refresh dashboard">
            <RefreshCw size={16} className={isFetching ? "is-spinning" : ""} aria-hidden="true" />
            <span>{isFetching ? "Refreshing…" : "Refresh"}</span>
          </button>
        </div>
      </div>

      {error && (
        <p className="dash-alert" role="alert">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>Couldn't refresh. Showing data from {updatedLabel}.</span>
        </p>
      )}

      {/* ----- KPI cards ----- */}
      <section className="stat-section" aria-label="Dashboard summary">
        <div className="stat-grid-5">
          <StatCard
            icon={Banknote}
            tone="orange"
            label={days === 1 && range.to === today ? "Today's sales" : "Sales"}
            value={formatPeso(totals.sales)}
            {...changeVsPrevious(totals.sales, totals.salesPrev, prevLabel)}
          />
          <StatCard
            icon={Receipt}
            tone="blue"
            label="Transactions"
            value={totals.tx}
            {...changeVsPrevious(totals.tx, totals.txPrev, prevLabel)}
          />
          <StatCard
            icon={Package}
            tone="orange"
            label="Low stock alerts"
            value={lowStock.length}
            change={lowStock.length ? lowStockNames : "All ingredients stocked"}
            changeType={lowStock.length ? "warn" : "up"}
            trend={lowStock.length ? "alert" : "ok"}
          />
          <StatCard
            icon={Flag}
            tone="secondary"
            label="Analytics flags"
            value={flagCount}
            change={flagCount ? `${pacePlaces} branch pace, ${reorders} reorder` : "No flags"}
            changeType={flagCount ? "warn" : "up"}
            trend={flagCount ? "alert" : "ok"}
          />
          <StatCard
            icon={Wallet}
            tone="green"
            label="Unpaid bills"
            value={formatPeso(unpaid.amount)}
            change={unpaid.bills ? `${unpaid.bills} open · not counted as sales` : "No open bills"}
            changeType={unpaid.bills ? "warn" : "up"}
            trend={unpaid.bills ? "alert" : "ok"}
          />
        </div>
      </section>

      <div className="dash-grid">
        {/* ----- sales by branch ----- */}
        <section className="panel" aria-labelledby="dash-sales-title">
          <div className="panel-header-row">
            <h3 className="panel-title panel-title-icon" id="dash-sales-title">
              <span className="panel-icon" aria-hidden="true"><BarChart3 size={16} /></span>
              Sales by branch
            </h3>
            <span className="panel-chip">{scopeLabel}</span>
          </div>
          <p className="panel-sub">Tap a bar to filter the dashboard by branch</p>
          {salesChart ? (
            <div className="chart-box">
              <Bar
                data={salesChart.data}
                options={salesChart.options}
                role="img"
                aria-label={`Bar chart of sales by branch. ${branches
                  .map((b) => `${b.branch_name}: ${formatPeso(b.sales_today)}`)
                  .join(". ")}`}
              />
            </div>
          ) : (
            <div className="dash-empty">
              <Store size={28} aria-hidden="true" />
              <p>No active branches yet.</p>
            </div>
          )}
        </section>

        {/* ----- top menu items ----- */}
        <section className="panel" aria-labelledby="dash-top-title">
          <div className="panel-header-row">
            <h3 className="panel-title panel-title-icon" id="dash-top-title">
              <span className="panel-icon panel-icon--green" aria-hidden="true"><Trophy size={16} /></span>
              Top menu items
            </h3>
            {topList.length > 0 && (
              <button type="button" className="dash-more" onClick={() => setModal("top")}>
                View more <ChevronRight size={16} aria-hidden="true" />
              </button>
            )}
          </div>
          <p className="panel-sub">{scopeLabel}{branchSuffix}</p>
          {topList.length > 0 ? (
            <DishList items={topList.slice(0, PREVIEW_COUNT)} max={topList[0].amount} tone="green" />
          ) : (
            <div className="dash-empty">
              <Trophy size={28} aria-hidden="true" />
              <p>No items sold yet{selectedBranch ? ` at ${selectedBranch.branch_name}` : ""}.</p>
            </div>
          )}
        </section>

        {/* ----- recommendations ----- */}
        <section className="panel" aria-labelledby="dash-recs-title">
          <div className="panel-header-row">
            <h3 className="panel-title panel-title-icon" id="dash-recs-title">
              <span className="panel-icon panel-icon--secondary" aria-hidden="true"><Lightbulb size={16} /></span>
              Recommendations
            </h3>
            {notices.length > 0 && <span className="panel-count">{notices.length}</span>}
          </div>
          {notices.length > 0 ? (
            <ul className="notice-list">
              {notices.slice(0, MAX_NOTICES).map((n) => {
                const NoticeIcon = n.warn ? AlertTriangle : TrendingDown;
                return (
                  <li key={n.key} className={`notice-list__item${n.warn ? " notice-list__item--warn" : ""}`}>
                    <NoticeIcon size={16} aria-hidden="true" />
                    <span>{n.text}</span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="dash-empty">
              <CircleCheck size={28} aria-hidden="true" />
              <p>Nothing needs attention right now.</p>
            </div>
          )}
          {notices.length > MAX_NOTICES && (
            <Link className="dash-more dash-more--block" to="/owner/analytics" onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}>
              +{notices.length - MAX_NOTICES} more in Analytics <ChevronRight size={16} aria-hidden="true" />
            </Link>
          )}
          <p className="panel-foot">
            {data.recommendations_as_of
              ? `Forecasts computed ${format(new Date(data.recommendations_as_of), "MMM d, h:mm a")}`
              : "No recent forecast yet. Open Analytics to generate one."}
          </p>
        </section>

        {/* ----- best and least sellers ----- */}
        <section className="panel" aria-labelledby="dash-rank-title">
          <div className="panel-header-row">
            <h3 className="panel-title panel-title-icon" id="dash-rank-title">
              <span className="panel-icon panel-icon--orange" aria-hidden="true"><ArrowUpDown size={16} /></span>
              Best and least sellers
            </h3>
            {(bestList.length > 0 || leastList.length > 0) && (
              <button type="button" className="dash-more" onClick={() => setModal("rank")}>
                View more <ChevronRight size={16} aria-hidden="true" />
              </button>
            )}
          </div>
          <p className="panel-sub">Servings sold · {scopeLabel}{branchSuffix}</p>
          <div className="spotlight-grid">
            <Spotlight tone="best" icon={Crown} label="Top seller" item={bestList[0]} />
            <Spotlight tone="least" icon={HeartCrack} label="Least seller" item={leastList[0]} />
          </div>
        </section>

        {/* ----- branch status ----- */}
        <section className="panel panel--wide" aria-labelledby="dash-branches-title">
          <div className="panel-header-row">
            <h3 className="panel-title panel-title-icon" id="dash-branches-title">
              <span className="panel-icon" aria-hidden="true"><Store size={16} /></span>
              Branch status
            </h3>
          </div>
          <div className="branch-tiles">
            {branches.map((b) => {
              const isActive = activeId === b.branch_id;
              const dimmed = activeId && !isActive;
              return (
                <button
                  key={b.branch_id}
                  type="button"
                  className={`branch-tile${b.flagged ? " branch-tile--flag" : ""}${isActive ? " is-active" : ""}${dimmed ? " is-dimmed" : ""}`}
                  aria-pressed={isActive}
                  onClick={() => toggleBranch(b.branch_id)}
                >
                  <span className="branch-tile__top">
                    <span className="branch-tile__name">{b.branch_name}</span>
                    <span className={`badge badge-${b.flagged ? "warn" : "good"}`}>{b.flagged ? "Flagged" : "On pace"}</span>
                  </span>
                  <span className="branch-tile__sales">{formatPeso(b.sales_today)}</span>
                  <span className="branch-tile__meta">
                    {b.transactions_today} {b.transactions_today === 1 ? "order" : "orders"} · {scopeLabel}
                    {b.flagged ? ` · ${b.percent_below}% below usual pace today` : ""}
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        {/* ----- branch comparison (follows the date dropdown) ----- */}
        <section className="panel panel--wide" aria-labelledby="dash-compare-title">
          <div className="panel-header-row">
            <h3 className="panel-title panel-title-icon" id="dash-compare-title">
              <span className="panel-icon panel-icon--green" aria-hidden="true"><TrendingUp size={16} /></span>
              Branch comparison
            </h3>
            {comparison.data && <span className="panel-chip">{formatRange(comparison.data.from, comparison.data.to)}</span>}
          </div>

          {comparison.isLoading && <p className="panel-sub">Loading comparison…</p>}
          {comparison.error && !comparison.data && (
            <p className="dash-alert" role="alert">
              <AlertTriangle size={16} aria-hidden="true" />
              <span>Couldn't load the comparison. {comparison.error.message}</span>
            </p>
          )}
          {cmpGap && (
            <p className="compare-gap">
              <TrendingUp size={16} aria-hidden="true" /> {cmpGap}
            </p>
          )}

          {cmp.length > 0 && (
            <div className={`compare-wrap${cmpBusy ? " is-stale" : ""}`} role="region" aria-label="Branch comparison table" tabIndex={0}>
              <table className="compare-table">
                <thead>
                  <tr>
                    <th scope="col">Measure</th>
                    {cmp.map((b) => <th scope="col" key={b.branch_id}>{b.branch_name}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {COMPARE_ROWS.map((row) => {
                    const values = row.lead ? cmp.map(row.lead) : [];
                    const best = Math.max(...values);
                    const tied = values.length > 0 && values.every((v) => v === values[0]);
                    return (
                      <tr key={row.key}>
                        <th scope="row">{row.label}</th>
                        {cmp.map((b) => {
                          const isLeader = row.lead && !tied && best > 0 && row.lead(b) === best;
                          return (
                            <td key={b.branch_id} className={isLeader ? "is-leader" : undefined}>
                              {row.format(b)}
                              {isLeader && (
                                <>
                                  <TrendingUp size={14} aria-hidden="true" />
                                  <span className="sr-only"> (higher)</span>
                                </>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <p className="panel-foot">Paid orders only. The higher figure is highlighted.</p>
        </section>
      </div>

      {/* ----- View more dialogs ----- */}
      {modal === "top" && (
        <DashModal title="Top menu items" subtitle={`${scopeLabel}${branchSuffix} · top ${topList.length}`} onClose={() => setModal(null)}>
          <DishList items={topList} max={topList[0]?.amount} tone="green" />
        </DashModal>
      )}

      {modal === "rank" && (
        <DashModal
          title="Best and least sellers"
          subtitle={`Servings sold · ${scopeLabel}${branchSuffix}`}
          onClose={() => setModal(null)}
        >
          <div className="dash-modal__cols">
            <section>
              <h4 className="dash-modal__heading dash-modal__heading--best">
                <Crown size={16} aria-hidden="true" /> Top {bestList.length} best sellers
              </h4>
              <DishList items={bestList} max={bestMax} tone="green" />
            </section>
            <section>
              <h4 className="dash-modal__heading dash-modal__heading--least">
                <HeartCrack size={16} aria-hidden="true" /> {leastList.length} least sellers
              </h4>
              <DishList items={leastList} max={bestMax} tone="orange" />
            </section>
          </div>
        </DashModal>
      )}
    </div>
  );
}