// src/pages/owner/AnalyticsView.jsx
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Line } from "react-chartjs-2";
import {
  Chart as ChartJS, CategoryScale, LinearScale, LineController, LineElement, PointElement, Filler, Tooltip, Legend,
} from "chart.js";
import {
  Activity, AlertTriangle, ArrowRight, ArrowRightLeft, BarChart3, Boxes, CalendarDays, ChevronDown, ChevronUp,
  CircleCheck, ClipboardCheck, Clock, Info, Minus, Package, RefreshCw, SlidersHorizontal, Store, TrendingDown,
  TrendingUp, UtensilsCrossed, X,
} from "lucide-react";
import { format, parseISO } from "date-fns";
import toast from "react-hot-toast";
import Dialog from "../../components/Dialog";
import Pagination from "../../components/Pagination";
import SearchSelect from "../../components/SearchSelect";
import { useBranches } from "../../hooks/useBranches";
import AiInsightsPanel from "./AiInsightsPanel";
import { useTrends, useProcurement, useBranchAnomalies, useRefreshForecasts, useAllocation } from "../../hooks/useAnalytics";
import { useRecordTransfer, useTransferHistory } from "../../hooks/useTransfers";
import { buildBranchColors } from "../../utils/branchColors";

ChartJS.register(CategoryScale, LinearScale, LineController, LineElement, PointElement, Filler, Tooltip, Legend);
ChartJS.defaults.font.family = "'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Helvetica, Arial, sans-serif";

const COLOR_SELECTED = "#E9A23B"; // the day the owner clicked
const COLOR_DEFAULT = "#C9652B";  // used when "All branches" is selected
const COLOR_AVG_LINE = "#4b5563";
const GRID = "#e2e5ea";
const MUTED = "#6b7280";
const SETTINGS_PATH = "/owner/settings"; // check this against constants/routes.js

const PREVIEW = 5;          // rows shown before "Show more"
const HISTORY_PREVIEW = 3;
const MORE_STEP = 5;
const SPARSE_POINTS = 14;   // show point markers only when there are few days

const TREND_META = {
  increasing: { label: "Increasing", variant: "ok", Icon: TrendingUp },
  decreasing: { label: "Decreasing", variant: "warn", Icon: TrendingDown },
  stable: { label: "Stable", variant: "info", Icon: Minus },
  insufficient_data: { label: "Not enough data", variant: "neutral", Icon: Minus },
};

const STOCK_CHIP = {
  low: { label: "Low", variant: "warn" },
  ok: { label: "OK", variant: "ok" },
  surplus: { label: "Surplus", variant: "info" },
  idle: { label: "Not used", variant: "neutral" },
};

const ALERT_ICON = { bad: AlertTriangle, warn: AlertTriangle, info: Info };

const dayLabel = (iso) => format(parseISO(iso), "EEE d");
const formatPct = (n) => `${n > 0 ? "+" : ""}${Math.round(n)}%`;
const round2 = (n) => Math.round(n * 100) / 100;
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// Scrolls to a section and moves keyboard focus there.
function jumpTo(id) {
  const el = document.getElementById(id);
  if (!el) return;
  const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  el.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" });
  el.focus({ preventScroll: true });
}

// Two branches' daily sales of one item on a shared date axis.
// A day before a branch's first sale is null (a gap), not 0, so the line doesn't claim "no sales".
function buildCompare(itemId, sources) {
  const prepared = sources.map(({ branch, trend }) => {
    const list = itemId === ALL ? trend.items : trend.items.filter((i) => i.item_id === itemId);
    const byDate = new Map();
    for (const item of list) {
      for (const s of item.series ?? []) byDate.set(s.date, (byDate.get(s.date) ?? 0) + s.quantity);
    }
    return { branch, start: trend.scope.period_start, byDate };
  });
  const dates = [...new Set(prepared.flatMap((p) => [...p.byDate.keys()]))].sort();
  if (dates.length === 0) return null;
  return {
    dates,
    lines: prepared.map((p) => ({
      branch: p.branch,
      values: dates.map((d) => (p.byDate.has(d) ? p.byDate.get(d) : p.start && d >= p.start ? 0 : null)),
    })),
  };
}

function TrendChip({ trend }) {
  const { label, variant, Icon } = TREND_META[trend] ?? TREND_META.insufficient_data;
  return (
    <span className={`ui-chip ui-chip--${variant}`}>
      <Icon size={14} aria-hidden="true" /> {label}
    </span>
  );
}

// "Show more / Show less" for long lists.
function ShowMore({ total, shown, base, onChange }) {
  if (total <= base) return null;
  return (
    <div className="ana-more">
      {shown < total && (
        <button type="button" className="ui-btn" onClick={() => onChange(Math.min(total, shown + MORE_STEP))}>
          <ChevronDown size={16} aria-hidden="true" /> Show more ({total - shown})
        </button>
      )}
      {shown > base && (
        <button type="button" className="ui-btn ui-btn--ghost" onClick={() => onChange(base)}>
          <ChevronUp size={16} aria-hidden="true" /> Show less
        </button>
      )}
    </div>
  );
}

function PanelTitle({ icon: Icon, tone = "default", id, children }) {
  const toneClass = tone === "default" ? "" : ` panel-icon--${tone}`;
  return (
    <h3 className="panel-title panel-title-icon" id={id}>
      <span className={`panel-icon${toneClass}`} aria-hidden="true"><Icon size={16} /></span>
      {children}
    </h3>
  );
}

const ALL = "all";

// Adds every item together so one chart can show the whole menu.
function buildAllItems(items, info) {
  if (items.length === 0 || !items[0].series) return null;
  const days = items[0].series.map((s) => s.date);
  const series = days.map((date, i) => ({
    date,
    quantity: items.reduce((sum, it) => sum + (it.series[i]?.quantity ?? 0), 0),
  }));

  const byBranch = new Map();
  for (const it of items) {
    for (const b of it.branch_series ?? []) {
      const arr = byBranch.get(b.branch_id) ?? new Array(days.length).fill(0);
      b.values.forEach((v, i) => { arr[i] += v; });
      byBranch.set(b.branch_id, arr);
    }
  }

  const total = series.reduce((s, d) => s + d.quantity, 0);
  const avgOf = (list) => list.reduce((s, d) => s + d.quantity, 0) / list.length;

  let trend = "insufficient_data";
  let percent_change = null;
  if (series.length >= 4) {
    const recentN = Math.max(1, Math.round((series.length * 3) / 7));
    const earlier = series.slice(0, -recentN);
    const earlierAvg = earlier.length ? avgOf(earlier) : 0;
    if (earlierAvg > 0) {
      percent_change = ((avgOf(series.slice(-recentN)) - earlierAvg) / earlierAvg) * 100;
      const limit = info?.trend_threshold ?? 10;
      trend = percent_change > limit ? "increasing" : percent_change < -limit ? "decreasing" : "stable";
    }
  }

  return {
    item_id: ALL,
    item_name: "All items",
    series,
    branch_series: [...byBranch].map(([branch_id, values]) => ({ branch_id, values })),
    moving_average: series.length ? Math.round((total / series.length) * 10) / 10 : 0,
    trend,
    percent_change,
    rank: null,
  };
}

export default function AnalyticsView() {
  const [branchId, setBranchId] = useState("all");
  const [itemId, setItemId] = useState(ALL);
  const [selectedDay, setSelectedDay] = useState(null);
  const [compare, setCompare] = useState(false);
  const [showAnomalies, setShowAnomalies] = useState(false);
  const [confirmKey, setConfirmKey] = useState(null); // the transfer waiting for "Yes, move it"
  const [procShown, setProcShown] = useState(PREVIEW);
  const [transShown, setTransShown] = useState(PREVIEW);
  const [histShown, setHistShown] = useState(HISTORY_PREVIEW);
  const [trendSize, setTrendSize] = useState(10);
  const [usageSize, setUsageSize] = useState(10);

  const scope = branchId === "all" ? null : Number(branchId);

  const { data: branches = [] } = useBranches();
  const activeBranches = useMemo(() => branches.filter((b) => b.is_active), [branches]);
  const branchColors = useMemo(() => buildBranchColors(branches), [branches]);
  const barColor = (scope != null && branchColors.get(scope)) || COLOR_DEFAULT;

  // Compare mode: the first two active branches, side by side (only when "All branches" is chosen).
  const [branchA, branchB] = activeBranches;
  const canCompare = scope == null && activeBranches.length >= 2;
  const compareOn = compare && canCompare;

  const trends = useTrends(scope);
  const trendA = useTrends(branchA?.branch_id, { enabled: compareOn });
  const trendB = useTrends(branchB?.branch_id, { enabled: compareOn });
  const procurement = useProcurement(scope);
  const anomalies = useBranchAnomalies();
  const allocation = useAllocation();
  const recordTransfer = useRecordTransfer();
  const history = useTransferHistory();
  const { mutate: refreshForecasts } = useRefreshForecasts();

  // Save the forecast snapshot only after the page's own data has loaded, so it never competes with it.
  const coreReady = Boolean(procurement.data && allocation.data);
  useEffect(() => {
    if (coreReady) refreshForecasts();
  }, [coreReady, refreshForecasts]);

  const items = useMemo(() => trends.data?.items ?? [], [trends.data]);
  const info = trends.data?.scope;
  const allItems = useMemo(() => buildAllItems(items, info), [items, info]);
  const selected =
  itemId === ALL
    ? allItems ?? items[0] ?? null
    : items.find((i) => i.item_id === itemId) ?? allItems ?? items[0] ?? null;
  const scopeName =
    scope == null ? "All branches" : activeBranches.find((b) => b.branch_id === scope)?.branch_name ?? "";

  const itemOptions = useMemo(() => {
    if (items.length === 0) return [];
    return [
      { value: ALL, label: "All items", hint: allItems ? `${allItems.moving_average}/day` : "" },
      ...items.map((m) => ({ value: m.item_id, label: m.item_name, hint: `${m.moving_average}/day` })),
    ];
  }, [items, allItems]);

  async function handleRecord(t) {
    try {
      await recordTransfer.mutateAsync({
        ingredient_id: t.ingredient_id,
        from_branch_id: t.from_branch_id,
        to_branch_id: t.to_branch_id,
        quantity: t.quantity,
      });
      toast.success(`Moved ${t.quantity} ${t.unit} of ${t.ingredient_name} to ${t.to_branch_name}`);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setConfirmKey(null);
    }
  }

  function changeBranch(value) {
    setBranchId(value);
    setSelectedDay(null);
    setProcShown(PREVIEW);
    setTransShown(PREVIEW);
    setConfirmKey(null);
  }

  function changeItem(id) {
    setItemId(id);
    setSelectedDay(null);
  }

  // ---------- sales trend line chart ----------
  const chart = useMemo(() => {
    if (!selected) return null;

    let labels;
    let datasets;

    if (compareOn) {
      if (!trendA.data || !trendB.data) return null; // still loading
      const cmp = buildCompare(selected.item_id, [
        { branch: branchA, trend: trendA.data },
        { branch: branchB, trend: trendB.data },
      ]);
      if (!cmp) return null;
      const sparse = cmp.dates.length <= SPARSE_POINTS;
      labels = cmp.dates.map(dayLabel);
      datasets = cmp.lines.map((l) => {
        const color = branchColors.get(l.branch.branch_id) ?? COLOR_DEFAULT;
        return {
          label: l.branch.branch_name,
          data: l.values,
          borderColor: color,
          backgroundColor: color,
          borderWidth: 2,
          tension: 0.3,
          spanGaps: false,
          pointRadius: sparse ? 3 : 0,
          pointHoverRadius: 5,
        };
      });
    } else {
      const series = selected.series;
      const sparse = series.length <= SPARSE_POINTS;
      const avg = selected.moving_average;
      const isPicked = (i) => i === selectedDay;
      labels = series.map((s) => dayLabel(s.date));
      datasets = [
        {
          label: "Daily sales",
          data: series.map((s) => s.quantity),
          borderColor: barColor,
          backgroundColor: `${barColor}1F`,
          fill: true,
          borderWidth: 2,
          tension: 0.3,
          pointRadius: series.map((_, i) => (isPicked(i) ? 6 : sparse ? 3 : 0)),
          pointHoverRadius: 6,
          pointBackgroundColor: series.map((_, i) => (isPicked(i) ? COLOR_SELECTED : barColor)),
          pointBorderColor: series.map((_, i) => (isPicked(i) ? "#111827" : barColor)),
          pointBorderWidth: series.map((_, i) => (isPicked(i) ? 2 : 1)),
          order: 2,
        },
        {
          label: `${series.length}-day moving avg`,
          data: series.map(() => avg),
          borderColor: COLOR_AVG_LINE,
          borderDash: [6, 4],
          borderWidth: 2,
          pointRadius: 0,
          pointHoverRadius: 0,
          fill: false,
          order: 1,
        },
      ];
    }

    return {
      data: { labels, datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        resizeDelay: 200,
        interaction: { mode: "index", intersect: false },
        plugins: {
          legend: {
            position: "bottom",
            labels: { usePointStyle: true, boxWidth: 8, color: "#374151", font: { size: 12 } },
          },
          tooltip: {
            backgroundColor: "#ffffff",
            titleColor: "#1a1a1a",
            bodyColor: "#4b5563",
            borderColor: GRID,
            borderWidth: 1,
            padding: 10,
            cornerRadius: 10,
            callbacks: {
              label: (ctx) => {
                if (compareOn) return `${ctx.dataset.label}: ${ctx.parsed.y ?? "no data"} servings`;
                return ctx.datasetIndex === 1 ? `Moving avg: ${selected.moving_average}` : `${ctx.parsed.y} servings sold`;
              },
            },
          },
        },
        scales: {
          x: { grid: { display: false }, border: { display: false }, ticks: { color: MUTED, font: { size: 11 }, maxRotation: 0, autoSkip: true, maxTicksLimit: 10 } },
          y: { beginAtZero: true, grid: { color: GRID, drawTicks: false }, border: { display: false }, ticks: { color: MUTED, font: { size: 11 }, precision: 0, maxTicksLimit: 6 } },
        },
        // Clicking anywhere along a day selects it (no need to hit the tiny point).
        onClick: (event, _elements, chartInstance) => {
          if (compareOn) return;
          const hit = chartInstance.getElementsAtEventForMode(event, "index", { intersect: false }, true);
          const point = hit.find((el) => el.datasetIndex === 0);
          if (point) setSelectedDay((prev) => (prev === point.index ? null : point.index));
        },
      },
    };
  }, [selected, selectedDay, compareOn, trendA.data, trendB.data, branchA, branchB, branchColors, barColor]);

  const day = !compareOn && selectedDay != null ? selected?.series[selectedDay] ?? null : null;
  const dayVsAvg =
    day && selected.moving_average > 0
      ? ((day.quantity - selected.moving_average) / selected.moving_average) * 100
      : 0;

  // ---------- decision support data ----------
  const flagged = (anomalies.data?.branches ?? []).filter((b) => b.flagged);
  const procurementItems = procurement.data?.items ?? [];
  const urgentItems = procurementItems.filter((p) => p.urgent);
  const toOrder = procurementItems.filter((p) => p.order_qty > 0);
  const coveredByTransfer = procurementItems.length - toOrder.length;
  const horizon = procurement.data?.horizon_days ?? 0;

  const allUsage = allocation.data?.usage ?? [];
  const usageByKey = useMemo(
    () => new Map(allUsage.map((u) => [`${u.branch_id}:${u.ingredient_id}`, u])),
    [allUsage]
  );
  const transfers = (allocation.data?.transfers ?? []).filter(
    (t) => scope == null || t.from_branch_id === scope || t.to_branch_id === scope
  );
  const usageRows = allUsage.filter((u) => scope == null || u.branch_id === scope);
  const recent = history.data ?? [];

  // "Sent 8 kg: 30 → 22 kg", worked out from the stock the page already has
  function stockChange(branchIdValue, ingredientId, delta, unit) {
    const u = usageByKey.get(`${branchIdValue}:${ingredientId}`);
    return u ? `${u.on_hand} → ${round2(u.on_hand + delta)} ${unit}` : null;
  }

  // ---------- "Needs your attention": most serious first ----------
  const checking = procurement.isLoading || allocation.isLoading || anomalies.isLoading;
  const failed = [procurement, allocation, anomalies].some((q) => q.error && !q.data);
  const ready = !checking && !failed;

  const attention = [];
  if (urgentItems.length) {
    const names = urgentItems.slice(0, 3)
      .map((p) => (scope == null ? `${p.ingredient_name} (${p.branch_name})` : p.ingredient_name))
      .join(", ");
    attention.push({
      key: "urgent", level: "bad", target: "ana-proc", cta: "Review orders",
      title: `${plural(urgentItems.length, "ingredient")} will run out before the next delivery`,
      detail: `${names}${urgentItems.length > 3 ? ` and ${urgentItems.length - 3} more` : ""}. Supplier lead time is ${procurement.data.lead_time_days} days.`,
    });
  }
  const otherLow = procurementItems.length - urgentItems.length;
  if (otherLow > 0) {
    attention.push({
      key: "low", level: "warn", target: "ana-proc", cta: "Review",
      title: `${plural(otherLow, "more ingredient")} running low`,
      detail: `${plural(toOrder.length, "item")} to order from suppliers, ${coveredByTransfer} covered by transfers.`,
    });
  }
  if (flagged.length) {
    attention.push({
      key: "pace", level: "warn", target: "ana-pace", cta: "See details",
      title: flagged.length === 1
        ? `${flagged[0].branch_name} is ${flagged[0].percent_below}% below its usual pace`
        : `${flagged.length} branches are below their usual pace`,
      detail: "Orders so far today are behind the usual count for this time of day.",
    });
  }
  if (transfers.length) {
    attention.push({
      key: "transfers", level: "info", target: "ana-alloc", cta: "Review transfers",
      title: `${plural(transfers.length, "transfer")} can cover a shortage`,
      detail: transfers.slice(0, 2).map((t) => `${t.ingredient_name}: ${t.from_branch_name} → ${t.to_branch_name}`).join(" · "),
    });
  }
  const attnLevel = attention.some((a) => a.level === "bad") ? "bad"
    : attention.some((a) => a.level === "warn") ? "warn"
    : attention.length ? "info" : "ok";

  // ---------- pagination (trend summary + usage table) ----------
  const trendKey = JSON.stringify({ scope, trendSize });
  const [trendPageState, setTrendPageState] = useState({ key: trendKey, page: 1 });
  const trendPageCount = Math.max(1, Math.ceil(items.length / trendSize));
  const trendPage = Math.min(trendPageState.key === trendKey ? trendPageState.page : 1, trendPageCount);
  const trendRows = items.slice((trendPage - 1) * trendSize, trendPage * trendSize);

  const usageKey = JSON.stringify({ scope, usageSize });
  const [usagePageState, setUsagePageState] = useState({ key: usageKey, page: 1 });
  const usagePageCount = Math.max(1, Math.ceil(usageRows.length / usageSize));
  const usagePage = Math.min(usagePageState.key === usageKey ? usagePageState.page : 1, usagePageCount);
  const usagePageRows = usageRows.slice((usagePage - 1) * usageSize, usagePage * usageSize);

  // ---------- toolbar ----------
  const refreshAll = () =>
    Promise.all([trends.refetch(), procurement.refetch(), anomalies.refetch(), allocation.refetch(), history.refetch()]);
  const isRefreshing = trends.isFetching || procurement.isFetching || anomalies.isFetching || allocation.isFetching;
  const updatedAt = Math.max(trends.dataUpdatedAt, procurement.dataUpdatedAt, allocation.dataUpdatedAt);
  const updatedLabel = updatedAt ? format(new Date(updatedAt), "h:mm a") : "";

  const jumpItems = [
    { id: "ana-proc", label: "Replenishment", count: procurement.data ? procurementItems.length : null, tone: urgentItems.length ? "bad" : "warn" },
    { id: "ana-alloc", label: "Allocation", count: allocation.data ? transfers.length : null, tone: "info" },
    { id: "ana-pace", label: "Sales pace", count: anomalies.data ? flagged.length : null, tone: "warn" },
    { id: "ana-trend", label: "Sales trend", count: null },
    { id: "ana-usage", label: "Ingredient usage", count: null },
  ];

  return (
    <div className="ana">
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
            <span className="sr-only">Branch</span>
            <Store className="dash-select__icon" size={16} aria-hidden="true" />
            <select className="dash-select__control" value={branchId} onChange={(e) => changeBranch(e.target.value)}>
              <option value="all">All branches</option>
              {activeBranches.map((b) => (
                <option key={b.branch_id} value={String(b.branch_id)}>{b.branch_name}</option>
              ))}
            </select>
          </label>

          <button type="button" className="dash-refresh" onClick={refreshAll} disabled={isRefreshing} aria-label="Refresh analytics">
            <RefreshCw size={16} className={isRefreshing ? "is-spinning" : ""} aria-hidden="true" />
            <span>{isRefreshing ? "Refreshing…" : "Refresh"}</span>
          </button>
        </div>
      </div>

      {/* =====================  NEEDS YOUR ATTENTION  ===================== */}
      <section className={`panel ana-attn ana-attn--${attnLevel}`} aria-labelledby="ana-attn-title" aria-live="polite">
        <div className="ana-attn__head">
          <span className={`panel-icon${attnLevel === "ok" ? " panel-icon--green" : attnLevel === "info" ? "" : " panel-icon--orange"}`} aria-hidden="true">
            {attnLevel === "ok" ? <CircleCheck size={16} /> : <ClipboardCheck size={16} />}
          </span>
          <div>
            <h2 className="ana-attn__title" id="ana-attn-title">
              {checking ? "Checking your branches…" : failed ? "Some checks couldn't load" : attention.length ? "Needs your attention" : "All clear"}
            </h2>
            <p className="ana-attn__sub">
              {checking ? "Reading stock, sales and branch pace."
                : failed ? "Use Refresh to try again."
                : attention.length ? `${scopeName} · ${plural(attention.length, "thing")} to review, most urgent first`
                : `${scopeName} · stock covers demand and every branch is on its usual pace.`}
            </p>
          </div>
        </div>

        {checking && (
          <div className="ui-skeleton" aria-busy="true" aria-label="Checking">
            {Array.from({ length: 2 }, (_, i) => <div key={i} className="skeleton ui-skeleton__row" />)}
          </div>
        )}

        {failed && (
          <p className="dash-alert" role="alert">
            <AlertTriangle size={16} aria-hidden="true" />
            <span>
              {[procurement, allocation, anomalies].find((q) => q.error && !q.data)?.error?.message ?? "Something went wrong."}
            </span>
            <button type="button" className="ui-btn" onClick={refreshAll}>Try again</button>
          </p>
        )}

        {ready && attention.length > 0 && (
          <ul className="ana-alerts">
            {attention.map((a) => {
              const Icon = ALERT_ICON[a.level];
              return (
                <li key={a.key} className={`ana-alert ana-alert--${a.level}`}>
                  <Icon size={18} aria-hidden="true" />
                  <div className="ana-alert__body">
                    <span className="ana-alert__title">{a.title}</span>
                    <span className="ana-alert__detail">{a.detail}</span>
                  </div>
                  <button type="button" className="ui-btn ui-btn--sm" onClick={() => jumpTo(a.target)}>
                    {a.cta} <ArrowRight size={14} aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        {ready && attention.length === 0 && (
          <p className="ana-clear">
            <CircleCheck size={18} aria-hidden="true" /> Nothing needs action right now.
          </p>
        )}
      </section>

      {/* ----- jump bar ----- */}
      <nav className="ana-jump" aria-label="Jump to a section">
        {jumpItems.map((j) => (
          <button key={j.id} type="button" className="ana-jump__btn" onClick={() => jumpTo(j.id)}>
            {j.label}
            {j.count != null && (
              <span className={`ana-jump__count${j.count > 0 ? ` ana-jump__count--${j.tone}` : ""}`}>{j.count}</span>
            )}
          </button>
        ))}
      </nav>

      {/* =====================  DECISION SUPPORT  ===================== */}
      <section className="ana-group" aria-labelledby="ana-dss-title">
        <header className="ana-group__head">
          <h2 className="ana-group__title" id="ana-dss-title">Decision support</h2>
          <p className="ana-group__text">
            What to do next: advice on replenishment, procurement and moving stock between branches. The figures come from fixed
            rules applied to your sales history and stock; AI then turns them into prioritised advice.
          </p>
        </header>

        <AiInsightsPanel
          key={scope ?? "all"}
          scope={scope}
          scopeName={scopeName}
          enabled={
            Boolean(procurement.data && allocation.data && anomalies.data) &&
            !procurement.isFetching && !allocation.isFetching && !anomalies.isFetching
          }
        />
        <details className="ana-how">
          <summary>How these numbers are calculated</summary>
          <div className="ana-how__body">
            <p>
              <code>Demand</code> = average daily servings × recipe quantity. <code>Days of cover</code> = on hand ÷ daily demand.{" "}
              <code>Needed</code> = daily demand × (lead time + safety days). <code>Order</code> = needed − on hand − transfers.
              An ingredient is urgent when its days of cover are shorter than the supplier lead time.
            </p>
            <ul className="ana-rules" aria-label="Rules currently in use">
              {info && <li><span className="ui-chip ui-chip--neutral">{info.window_days}-day average</span></li>}
              {info && <li><span className="ui-chip ui-chip--neutral">Trend ±{info.trend_threshold}%</span></li>}
              {procurement.data && <li><span className="ui-chip ui-chip--neutral">Lead time {procurement.data.lead_time_days} days</span></li>}
              {procurement.data && <li><span className="ui-chip ui-chip--neutral">Safety stock {procurement.data.safety_stock_days} days</span></li>}
              {anomalies.data && <li><span className="ui-chip ui-chip--neutral">Pace flag at {anomalies.data.anomaly_threshold}% below usual</span></li>}
              <li>
                <Link className="ana-rules__link" to={SETTINGS_PATH}>
                  <SlidersHorizontal size={14} aria-hidden="true" /> Change rules
                </Link>
              </li>
            </ul>
          </div>
        </details>

        <div className="ana-dss">
          {/* replenishment and procurement */}
          <section
            id="ana-proc" tabIndex={-1}
            className={`panel ana-panel${procurement.isFetching && !procurement.isLoading ? " is-stale" : ""}`}
            aria-labelledby="ana-proc-title"
          >
            <div className="panel-header-row">
              <PanelTitle icon={Package} tone="orange" id="ana-proc-title">
                Replenishment and procurement
                {procurementItems.length > 0 && <span className="panel-count">{procurementItems.length}</span>}
              </PanelTitle>
            </div>

            {procurement.data && (
              <p className="panel-sub">
                Stock should cover the next {horizon} days. Transfers are counted before supplier orders.
              </p>
            )}

            {procurement.isLoading && (
              <div className="ui-skeleton" aria-busy="true">
                {Array.from({ length: 3 }, (_, i) => <div key={i} className="skeleton ui-skeleton__row" />)}
              </div>
            )}

            {procurement.error && !procurement.data && (
              <div className="ui-state ui-state--error ui-state--compact" role="alert">
                <span className="ui-state__icon" aria-hidden="true"><AlertTriangle size={22} /></span>
                <p className="ui-state__title">Couldn't load recommendations</p>
                <p className="ui-state__text">{procurement.error.message}</p>
                <button type="button" className="ui-btn" onClick={() => procurement.refetch()}>Try again</button>
              </div>
            )}

            {procurement.data && procurementItems.length === 0 && (
              <div className="ui-state ui-state--compact">
                <span className="ui-state__icon" aria-hidden="true"><CircleCheck size={22} /></span>
                <p className="ui-state__title">No reorders needed</p>
                <p className="ui-state__text">Current stock covers projected demand for every ingredient.</p>
              </div>
            )}

            {procurementItems.length > 0 && (
              <>
                <ul className="ana-list">
                  {procurementItems.slice(0, procShown).map((p) => {
                    const pct = p.days_of_cover == null ? 0 : Math.max(4, Math.min(100, Math.round((p.days_of_cover / horizon) * 100)));
                    return (
                      <li className={`ana-item${p.urgent ? " ana-item--urgent" : ""}`} key={`${p.branch_id}-${p.ingredient_id}`}>
                        <div className="ana-item__main">
                          <span className="ana-item__title">
                            {p.ingredient_name}
                            {p.urgent && <span className="ui-chip ui-chip--bad">Urgent</span>}
                          </span>
                          <span className="ana-item__sub">
                            {scope == null && `${p.branch_name} · `}
                            Needs {round2(p.reorder_qty + p.on_hand)} {p.unit} for {horizon} days, has {p.on_hand}
                            {p.used_by.length > 0 && ` · used by ${p.used_by.join(", ")}`}
                          </span>
                          {p.days_of_cover != null && (
                            <>
                              <span className={`ana-cover${p.urgent ? " ana-cover--bad" : " ana-cover--warn"}`} style={{ "--pct": `${pct}%` }} aria-hidden="true" />
                              <span className="ana-item__sub">About {p.days_of_cover} days of stock left</span>
                            </>
                          )}
                        </div>
                        <div className="ana-item__side">
                          <strong>{p.order_qty > 0 ? `Order ${p.order_qty} ${p.unit}` : "Covered by transfer"}</strong>
                          {p.transfer_qty > 0 && (
                            <span className="ana-item__sub">
                              Move {p.transfer_qty} {p.unit} from {p.transfer_from.join(", ")}
                            </span>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
                <ShowMore total={procurementItems.length} shown={procShown} base={PREVIEW} onChange={setProcShown} />
              </>
            )}
          </section>

          {/* allocation between branches */}
          <section
            id="ana-alloc" tabIndex={-1}
            className={`panel ana-panel${allocation.isFetching && !allocation.isLoading ? " is-stale" : ""}`}
            aria-labelledby="ana-trans-title"
          >
            <div className="panel-header-row">
              <PanelTitle icon={ArrowRightLeft} tone="secondary" id="ana-trans-title">
                Stock allocation between branches
                {transfers.length > 0 && <span className="panel-count">{transfers.length}</span>}
              </PanelTitle>
            </div>

            {allocation.data && (
              <p className="panel-sub">
                Move spare stock before ordering more. A branch always keeps {allocation.data.horizon_days} days of its own demand.
              </p>
            )}

            {allocation.isLoading && (
              <div className="ui-skeleton" aria-busy="true">
                {Array.from({ length: 2 }, (_, i) => <div key={i} className="skeleton ui-skeleton__row" />)}
              </div>
            )}

            {allocation.error && !allocation.data && (
              <div className="ui-state ui-state--error ui-state--compact" role="alert">
                <span className="ui-state__icon" aria-hidden="true"><AlertTriangle size={22} /></span>
                <p className="ui-state__title">Couldn't load transfers</p>
                <p className="ui-state__text">{allocation.error.message}</p>
                <button type="button" className="ui-btn" onClick={() => allocation.refetch()}>Try again</button>
              </div>
            )}

            {allocation.data && transfers.length === 0 && (
              <div className="ui-state ui-state--compact">
                <span className="ui-state__icon" aria-hidden="true"><ArrowRightLeft size={22} /></span>
                <p className="ui-state__title">No transfers suggested</p>
                <p className="ui-state__text">No branch has spare stock for another branch's shortage.</p>
              </div>
            )}

            {transfers.length > 0 && (
              <>
                <ul className="ana-list">
                  {transfers.slice(0, transShown).map((t) => {
                    const key = `${t.ingredient_id}-${t.from_branch_id}-${t.to_branch_id}`;
                    const fromLine = stockChange(t.from_branch_id, t.ingredient_id, -t.quantity, t.unit);
                    const toLine = stockChange(t.to_branch_id, t.ingredient_id, t.quantity, t.unit);
                    return (
                      <li className="ana-item" key={key}>
                        <div className="ana-item__main">
                          <span className="ana-item__title">{t.ingredient_name}</span>
                          <span className="ana-item__sub">{t.reason}</span>
                        </div>
                        <div className="ana-item__side">
                          <strong>Send {t.quantity} {t.unit}</strong>
                          <span className="ana-route">
                            {t.from_branch_name} <ArrowRight size={12} aria-hidden="true" /> {t.to_branch_name}
                          </span>
                          {confirmKey === key && (fromLine || toLine) && (
                            <span className="ana-ba">
                              {fromLine && <span>{t.from_branch_name}: {fromLine}</span>}
                              {toLine && <span>{t.to_branch_name}: {toLine}</span>}
                            </span>
                          )}
                          {confirmKey === key ? (
                            <span className="ana-confirm">
                              <button type="button" className="ui-btn ui-btn--sm ui-btn--primary" disabled={recordTransfer.isPending} onClick={() => handleRecord(t)}>
                                {recordTransfer.isPending ? "Saving…" : "Yes, move it"}
                              </button>
                              <button type="button" className="ui-btn ui-btn--sm" disabled={recordTransfer.isPending} onClick={() => setConfirmKey(null)}>
                                Cancel
                              </button>
                            </span>
                          ) : (
                            <button type="button" className="ui-btn ui-btn--sm" onClick={() => setConfirmKey(key)}>
                              Record transfer
                            </button>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
                <ShowMore total={transfers.length} shown={transShown} base={PREVIEW} onChange={setTransShown} />
              </>
            )}

            {recent.length > 0 && (
              <>
                <h4 className="ana-heading ana-heading--spaced">Recent transfers</h4>
                <ul className="ana-list">
                  {recent.slice(0, histShown).map((h) => (
                    <li className="ana-item" key={h.transfer_id}>
                      <div className="ana-item__main">
                        <span className="ana-item__title">{h.ingredient_name}</span>
                        <span className="ana-item__sub">
                          {h.from_branch_name} → {h.to_branch_name} · {format(new Date(h.created_at), "MMM d, h:mm a")}
                        </span>
                      </div>
                      <div className="ana-item__side"><strong>{h.quantity} {h.unit}</strong></div>
                    </li>
                  ))}
                </ul>
                <ShowMore total={Math.min(recent.length, 10)} shown={Math.min(histShown, 10)} base={HISTORY_PREVIEW} onChange={setHistShown} />
              </>
            )}
          </section>
        </div>

        {/* sales pace check: a slim strip, since it is usually "all on pace" */}
        <section
          id="ana-pace" tabIndex={-1}
          className={`panel ana-pace${flagged.length ? " ana-pace--flag" : ""}`}
          aria-labelledby="ana-flag-title"
        >
          <span className="ana-pace__icon" aria-hidden="true">
            {flagged.length ? <AlertTriangle size={16} /> : <Activity size={16} />}
          </span>
          <div className="ana-pace__text">
            <span className="ana-pace__title" id="ana-flag-title">
              {anomalies.isLoading ? "Checking sales pace…"
                : anomalies.error && !anomalies.data ? "Couldn't check sales pace"
                : flagged.length === 0 ? "Sales pace: all branches on usual pace"
                : flagged.length === 1 ? `Sales pace: ${flagged[0].branch_name} is ${flagged[0].percent_below}% below usual`
                : `Sales pace: ${flagged.length} branches below usual`}
            </span>
            <span className="ana-pace__sub">
              {anomalies.data
                ? `Orders so far today vs the average for this time of day over the last ${anomalies.data.window_days} days.`
                : anomalies.error ? anomalies.error.message : "Please wait."}
            </span>
          </div>
          {anomalies.error && !anomalies.data ? (
            <button type="button" className="ui-btn ui-btn--sm" onClick={() => anomalies.refetch()}>Try again</button>
          ) : (
            <button
              type="button"
              className={`ui-btn ui-btn--sm${flagged.length ? " ui-btn--primary" : ""}`}
              onClick={() => setShowAnomalies(true)}
              disabled={!anomalies.data}
            >
              View details
            </button>
          )}
        </section>
      </section>

      {/* =====================  PERFORMANCE AND TRENDS  ===================== */}
      <section className="ana-group" aria-labelledby="ana-perf-title">
        <header className="ana-group__head">
          <h2 className="ana-group__title" id="ana-perf-title">Performance and trends</h2>
          <p className="ana-group__text">What happened: daily demand per menu item, and how each ingredient is being used and stocked.</p>
        </header>

        {/* sales trend */}
        <section
          id="ana-trend" tabIndex={-1}
          className={`panel ana-panel${trends.isFetching && !trends.isLoading ? " is-stale" : ""}`}
          aria-labelledby="ana-trend-title"
        >
          <div className="panel-header-row">
            <PanelTitle icon={BarChart3} id="ana-trend-title">
              Sales trend
              <span className="panel-chip">{compareOn ? "Branch comparison" : scopeName}</span>
            </PanelTitle>

            <div className="ana-tools">
              <SearchSelect
                label="Menu item"
                icon={UtensilsCrossed}
                options={itemOptions}
                value={selected?.item_id ?? null}
                onChange={changeItem}
                placeholder={items.length === 0 ? "No items" : "Search menu item…"}
                emptyText="No menu item matches"
                disabled={items.length === 0}
              />
              {canCompare && (
                <button
                  type="button"
                  className="dash-custom-btn"
                  aria-pressed={compareOn}
                  onClick={() => { setCompare((v) => !v); setSelectedDay(null); }}
                >
                  <Store size={16} aria-hidden="true" /> Compare branches
                </button>
              )}
            </div>
          </div>

          {info && info.days_of_data > 0 && (
            <p className="panel-sub">
              {format(parseISO(info.period_start), "MMM d")} – {format(parseISO(info.period_end), "MMM d")} · {info.days_of_data} completed day
              {info.days_of_data === 1 ? "" : "s"}. Today's sales are excluded until the day ends.
              {!compareOn && " Click a day on the chart to compare it with the average."}
            </p>
          )}

          {trends.isLoading && <div className="skeleton skeleton-chart" aria-busy="true" aria-label="Loading analytics" />}

          {trends.error && !trends.data && (
            <div className="ui-state ui-state--error" role="alert">
              <span className="ui-state__icon" aria-hidden="true"><AlertTriangle size={22} /></span>
              <p className="ui-state__title">Couldn't load analytics</p>
              <p className="ui-state__text">{trends.error.message}</p>
              <button type="button" className="ui-btn" onClick={() => trends.refetch()}>Try again</button>
            </div>
          )}

          {info && info.days_of_data === 0 && (
            <div className="ui-state">
              <span className="ui-state__icon" aria-hidden="true"><CalendarDays size={22} /></span>
              <p className="ui-state__title">No completed days yet</p>
              <p className="ui-state__text">Analytics use full days only, so today's sales appear tomorrow.</p>
            </div>
          )}

          {info && info.days_of_data > 0 && items.length === 0 && (
            <div className="ui-state">
              <span className="ui-state__icon" aria-hidden="true"><BarChart3 size={22} /></span>
              <p className="ui-state__title">No sales in this period</p>
              <p className="ui-state__text">Nothing was sold at {scopeName} in the analysed days.</p>
            </div>
          )}

          {selected && (
            <>
              {chart ? (
                <div className="chart-box ana-chart">
                  <Line
                    data={chart.data}
                    options={chart.options}
                    role="img"
                    aria-label={`Line chart of daily servings of ${selected.item_name}${compareOn ? " for two branches" : ""}. Moving average ${selected.moving_average} servings per day.`}
                  />
                </div>
              ) : (
                <div className="skeleton skeleton-chart" aria-busy="true" aria-label="Loading comparison" />
              )}

              {day && (
                <div className="ana-day" role="status">
                  <span>
                    <strong>{dayLabel(day.date)}:</strong> {day.quantity} servings sold ·{" "}
                    {dayVsAvg > 0
                      ? `${Math.round(dayVsAvg)}% above the average`
                      : dayVsAvg < 0
                      ? `${Math.abs(Math.round(dayVsAvg))}% below the average`
                      : "right at the average"}
                  </span>
                  <button type="button" className="ui-icon-btn" onClick={() => setSelectedDay(null)} aria-label="Clear selected day">
                    <X size={16} aria-hidden="true" />
                  </button>
                </div>
              )}

              <div className="ana-stats">
                <div className="ana-stat">
                  <span className="ana-stat__label">{selected.series.length}-day moving avg</span>
                  <span className="ana-stat__value">{selected.moving_average}</span>
                  <span className="ana-stat__sub">servings per day</span>
                </div>
                <div className="ana-stat">
                  <span className="ana-stat__label">Trend direction</span>
                  <span className="ana-stat__value"><TrendChip trend={selected.trend} /></span>
                  <span className="ana-stat__sub">
                    {selected.percent_change == null
                      ? `Needs 4+ days (have ${selected.series.length})`
                      : `${formatPct(selected.percent_change)} vs earlier`}
                  </span>
                </div>
                <div className="ana-stat">
                  <span className="ana-stat__label">Demand rank</span>
                  <span className="ana-stat__value">{selected.rank != null ? `#${selected.rank}` : "—"}</span>
                  <span className="ana-stat__sub">
                    {selected.rank != null ? `of ${items.length} items sold` : `${items.length} items combined`}
                  </span>
                </div>
              </div>

              <h4 className="ana-heading">All items</h4>
              <div className="ana-table-wrap">
                <table className="ana-table">
                  <thead>
                    <tr>
                      <th scope="col">Item</th>
                      <th scope="col">Avg / day</th>
                      <th scope="col">Trend</th>
                      <th scope="col">Recommendation</th>
                    </tr>
                  </thead>
                  <tbody>
                    {trendRows.map((row) => (
                      <tr key={row.item_id} className={`ana-row${row.item_id === selected.item_id ? " ana-row--selected" : ""}`}>
                        <td className="ana-td--name">
                          <button type="button" className="ana-link" onClick={() => changeItem(row.item_id)} aria-current={row.item_id === selected.item_id}>
                            {row.item_name}
                          </button>
                        </td>
                        <td data-label="Avg / day" className="ana-num">{row.moving_average}</td>
                        <td data-label="Trend"><TrendChip trend={row.trend} /></td>
                        <td data-label="Recommendation" className="ana-rec">{row.recommendation}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <Pagination
                page={trendPage}
                pageCount={trendPageCount}
                total={items.length}
                pageSize={trendSize}
                onPage={(p) => setTrendPageState({ key: trendKey, page: p })}
                onPageSize={setTrendSize}
              />
            </>
          )}
        </section>

        {/* ingredient usage */}
        <section id="ana-usage" tabIndex={-1} className="panel ana-panel" aria-labelledby="ana-usage-title">
          <div className="panel-header-row">
            <PanelTitle icon={Boxes} tone="green" id="ana-usage-title">
              Ingredient usage and stock
              <span className="panel-chip">{scopeName}</span>
            </PanelTitle>
          </div>
          <p className="panel-sub">
            Daily usage comes from recent sales and each menu item's recipe. Days of cover = stock on hand ÷ daily usage.
          </p>

          {allocation.data && (
            <ul className="ana-legend" aria-label="Status meaning">
              <li><span className="ui-chip ui-chip--warn">Low</span> under {allocation.data.horizon_days} days of demand</li>
              <li><span className="ui-chip ui-chip--ok">OK</span> enough stock</li>
              <li><span className="ui-chip ui-chip--info">Surplus</span> over {allocation.data.horizon_days * 2} days of demand</li>
              <li><span className="ui-chip ui-chip--neutral">Not used</span> stock but no recent demand</li>
            </ul>
          )}

          {allocation.isLoading && (
            <div className="ui-skeleton" aria-busy="true">
              {Array.from({ length: 5 }, (_, i) => <div key={i} className="skeleton ui-skeleton__row" />)}
            </div>
          )}

          {allocation.data && usageRows.length === 0 && (
            <div className="ui-state">
              <span className="ui-state__icon" aria-hidden="true"><Boxes size={22} /></span>
              <p className="ui-state__title">No inventory records yet</p>
              <p className="ui-state__text">Add ingredients on the Inventory page to see their usage here.</p>
            </div>
          )}

          {usageRows.length > 0 && (
            <>
              <div className="ana-table-wrap">
                <table className="ana-table">
                  <thead>
                    <tr>
                      <th scope="col">Ingredient</th>
                      <th scope="col">On hand</th>
                      <th scope="col">Used / day</th>
                      <th scope="col">Days of cover</th>
                      <th scope="col">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {usagePageRows.map((u) => {
                      const chip = STOCK_CHIP[u.status] ?? STOCK_CHIP.ok;
                      return (
                        <tr key={`${u.branch_id}-${u.ingredient_id}`} className="ana-row">
                          <td className="ana-td--name">
                            <span className="ana-name">{u.ingredient_name}</span>
                            {scope == null && <span className="ana-sub">{u.branch_name}</span>}
                          </td>
                          <td data-label="On hand" className="ana-num">{u.on_hand} {u.unit}</td>
                          <td data-label="Used / day" className="ana-num">{u.daily_usage} {u.unit}</td>
                          <td data-label="Days of cover" className="ana-num">{u.days_of_cover ?? "—"}</td>
                          <td data-label="Status"><span className={`ui-chip ui-chip--${chip.variant}`}>{chip.label}</span></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <Pagination
                page={usagePage}
                pageCount={usagePageCount}
                total={usageRows.length}
                pageSize={usageSize}
                onPage={(p) => setUsagePageState({ key: usageKey, page: p })}
                onPageSize={setUsageSize}
              />
            </>
          )}
        </section>
      </section>

      {/* ----- sales pace details ----- */}
      {showAnomalies && anomalies.data && (
        <Dialog
          title="Sales pace details"
          subtitle={`Orders so far today vs the last ${anomalies.data.window_days} days`}
          size="md"
          onClose={() => setShowAnomalies(false)}
          footer={<button type="button" className="ui-btn" onClick={() => setShowAnomalies(false)}>Close</button>}
        >
          <div className="ui-form">
            <p className="ui-note">
              A branch is flagged when its orders so far today are at least {anomalies.data.anomaly_threshold}% below the
              average for this time of day. Branches with very low volume are not judged.
            </p>
            <ul className="ana-flags">
              {anomalies.data.branches.map((a) => (
                <li className="ana-flags__item" key={a.branch_id}>
                  <span className="ana-flags__name">
                    {a.branch_name}
                    {a.flagged ? (
                      <span className="ui-chip ui-chip--warn"><AlertTriangle size={14} aria-hidden="true" /> Flagged</span>
                    ) : !a.enough_history ? (
                      <span className="ui-chip ui-chip--neutral">Not enough data</span>
                    ) : (
                      <span className="ui-chip ui-chip--ok"><CircleCheck size={14} aria-hidden="true" /> OK</span>
                    )}
                  </span>
                  <span className="ana-flags__stat">
                    <span className="ana-flags__label">Expected by now</span>
                    <strong>{a.expected}</strong>
                  </span>
                  <span className="ana-flags__stat">
                    <span className="ana-flags__label">Actual today</span>
                    <strong>{a.actual}</strong>
                  </span>
                  <span className="ana-flags__stat">
                    <span className="ana-flags__label">Below usual</span>
                    <strong>{a.percent_below}%</strong>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </Dialog>
      )}
    </div>
  );
}