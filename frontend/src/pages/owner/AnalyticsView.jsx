// src/pages/owner/AnalyticsView.jsx
import { useEffect, useMemo, useState } from "react";
import { Bar } from "react-chartjs-2";
import {
  Chart as ChartJS, CategoryScale, LinearScale, BarController,
  LineController, BarElement, LineElement, PointElement, Tooltip, Legend,
} from "chart.js";
import {
  AlertTriangle, ArrowRight, ArrowRightLeft, BarChart3, Boxes, CalendarDays, ChevronDown, ChevronUp,
  CircleCheck, Clock, Minus, Package, RefreshCw, Store, TrendingDown, TrendingUp, UtensilsCrossed, X,
} from "lucide-react";
import { format, parseISO } from "date-fns";
import toast from "react-hot-toast";
import StatCard from "../../components/StatCard";
import Dialog from "../../components/Dialog";
import Pagination from "../../components/Pagination";
import { useBranches } from "../../hooks/useBranches";
import { useTrends, useProcurement, useBranchAnomalies, useRefreshForecasts, useAllocation } from "../../hooks/useAnalytics";
import { useRecordTransfer, useTransferHistory } from "../../hooks/useTransfers";
import { buildBranchColors } from "../../utils/branchColors";

ChartJS.register(CategoryScale, LinearScale, BarController, LineController, BarElement, LineElement, PointElement, Tooltip, Legend);
ChartJS.defaults.font.family = "'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Helvetica, Arial, sans-serif";

const COLOR_SELECTED = "#E9A23B"; // the day the owner clicked
const COLOR_DEFAULT = "#fc620e";  // used when "All branches" is selected
const COLOR_AVG_LINE = "#d97706";
const GRID = "#e2e5ea";
const MUTED = "#6b7280";

const PREVIEW = 5;          // rows shown before "Show more"
const HISTORY_PREVIEW = 3;
const MORE_STEP = 5;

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

const dayLabel = (iso) => format(parseISO(iso), "EEE d");
const formatPct = (n) => `${n > 0 ? "+" : ""}${Math.round(n)}%`;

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

function PanelTitle({ icon: Icon, tone = "navy", id, children }) {
  const toneClass = tone === "navy" ? "" : ` panel-icon--${tone}`;
  return (
    <h3 className="panel-title panel-title-icon" id={id}>
      <span className={`panel-icon${toneClass}`} aria-hidden="true"><Icon size={16} /></span>
      {children}
    </h3>
  );
}

export default function AnalyticsView() {
  const [branchId, setBranchId] = useState("all");
  const [itemId, setItemId] = useState(null);
  const [selectedDay, setSelectedDay] = useState(null);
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

  const trends = useTrends(scope);
  const procurement = useProcurement(scope);
  const anomalies = useBranchAnomalies();
  const allocation = useAllocation();
  const recordTransfer = useRecordTransfer();
  const history = useTransferHistory();
  const { mutate: refreshForecasts } = useRefreshForecasts();

  // Save today's forecast snapshot (one row per branch/item/day, so revisits don't pile up rows).
  useEffect(() => {
    refreshForecasts();
  }, [refreshForecasts]);

  const items = useMemo(() => trends.data?.items ?? [], [trends.data]);
  const info = trends.data?.scope;
  const selected = items.find((i) => i.item_id === itemId) ?? items[0] ?? null;
  const scopeName =
    scope == null ? "All branches" : activeBranches.find((b) => b.branch_id === scope)?.branch_name ?? "";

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

  const chart = useMemo(() => {
    if (!selected) return null;
    const avg = selected.moving_average;
    return {
      data: {
        labels: selected.series.map((s) => dayLabel(s.date)),
        datasets: [
          {
            type: "bar",
            label: "Daily sales",
            data: selected.series.map((s) => s.quantity),
            backgroundColor: selected.series.map((s, i) =>
              i === selectedDay ? COLOR_SELECTED : s.quantity > avg ? barColor : `${barColor}80`
            ),
            borderColor: "#111827",
            borderWidth: selected.series.map((_, i) => (i === selectedDay ? 2 : 0)),
            borderRadius: 4,
            maxBarThickness: 36,
            order: 2,
          },
          {
            type: "line",
            label: `${selected.series.length}-day moving avg`,
            data: selected.series.map(() => avg),
            borderColor: COLOR_AVG_LINE,
            borderDash: [6, 4],
            borderWidth: 2,
            pointRadius: 0,
            fill: false,
            order: 1,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        resizeDelay: 200,
        plugins: {
          legend: { position: "bottom", labels: { boxWidth: 14, color: "#374151", font: { size: 12 } } },
          tooltip: {
            backgroundColor: "#ffffff",
            titleColor: "#1a1a1a",
            bodyColor: "#4b5563",
            borderColor: GRID,
            borderWidth: 1,
            padding: 10,
            cornerRadius: 10,
            callbacks: {
              label: (ctx) => (ctx.dataset.type === "line" ? `Moving avg: ${avg}` : `${ctx.parsed.y} servings sold`),
            },
          },
        },
        scales: {
          x: { grid: { display: false }, border: { display: false }, ticks: { color: MUTED, font: { size: 11 }, maxRotation: 0, autoSkip: true, maxTicksLimit: 10 } },
          y: { beginAtZero: true, grid: { color: GRID, drawTicks: false }, border: { display: false }, ticks: { color: MUTED, font: { size: 11 }, precision: 0, maxTicksLimit: 6 } },
        },
        onClick: (_evt, elements) => {
          const bar = elements.find((el) => el.datasetIndex === 0);
          if (bar) setSelectedDay((prev) => (prev === bar.index ? null : bar.index));
        },
      },
    };
  }, [selected, selectedDay]);

  const day = selectedDay != null ? selected?.series[selectedDay] : null;
  const dayVsAvg =
    day && selected.moving_average > 0
      ? ((day.quantity - selected.moving_average) / selected.moving_average) * 100
      : 0;

  const flagged = (anomalies.data?.branches ?? []).filter((b) => b.flagged);
  const procurementItems = procurement.data?.items ?? [];
  const urgentCount = procurementItems.filter((p) => p.urgent).length;

  const transfers = (allocation.data?.transfers ?? []).filter(
    (t) => scope == null || t.from_branch_id === scope || t.to_branch_id === scope
  );
  const usageRows = (allocation.data?.usage ?? []).filter((u) => scope == null || u.branch_id === scope);
  const recent = history.data ?? [];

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

      {/* ----- summary ----- */}
      <section className="kpi-grid" aria-label="Analytics summary">
        <StatCard
          icon={Package}
          tone="orange"
          label="Reorder alerts"
          value={procurement.data ? procurementItems.length : "—"}
          change={
            !procurement.data ? "Calculating…"
            : urgentCount ? `${urgentCount} urgent`
            : procurementItems.length ? "None urgent"
            : "Stock covers demand"
          }
          changeType={urgentCount ? "warn" : "up"}
          trend={!procurement.data ? undefined : urgentCount ? "alert" : "ok"}
        />
        <StatCard
          icon={ArrowRightLeft}
          tone="blue"
          label="Transfers suggested"
          value={allocation.data ? transfers.length : "—"}
          change={!allocation.data ? "Checking stock…" : transfers.length ? "Move stock before ordering" : "No spare stock to share"}
          changeType="muted"
        />
        <StatCard
          icon={AlertTriangle}
          tone="purple"
          label="Branch flags"
          value={anomalies.data ? flagged.length : "—"}
          change={
            !anomalies.data ? "Checking branches…"
            : flagged.length ? flagged.map((b) => b.branch_name).join(", ")
            : "All on usual pace"
          }
          changeType={flagged.length ? "warn" : "up"}
          trend={!anomalies.data ? undefined : flagged.length ? "alert" : "ok"}
        />
        <StatCard
          icon={CalendarDays}
          tone="green"
          label="Days of data"
          value={info ? info.days_of_data : "—"}
          change={info ? `Completed days, last ${info.window_days} days` : "Loading…"}
          changeType="muted"
        />
      </section>

      <div className="ana-grid">
        {/* ----- sales trend ----- */}
        <section className={`panel ana-panel${trends.isFetching && !trends.isLoading ? " is-stale" : ""}`} aria-labelledby="ana-trend-title">
          <div className="panel-header-row">
            <PanelTitle icon={BarChart3} id="ana-trend-title">
              Sales trend
              <span className="panel-chip">{scopeName}</span>
            </PanelTitle>

            <label className="dash-select ana-item-select">
              <span className="sr-only">Menu item</span>
              <UtensilsCrossed className="dash-select__icon" size={16} aria-hidden="true" />
              <select
                className="dash-select__control"
                value={selected?.item_id ?? ""}
                onChange={(e) => changeItem(Number(e.target.value))}
                disabled={items.length === 0}
              >
                {items.length === 0 && <option value="">No items</option>}
                {items.map((m) => <option key={m.item_id} value={m.item_id}>{m.item_name}</option>)}
              </select>
            </label>
          </div>

          {info && info.days_of_data > 0 && (
            <p className="panel-sub">
              {format(parseISO(info.period_start), "MMM d")} – {format(parseISO(info.period_end), "MMM d")} · {info.days_of_data} completed day
              {info.days_of_data === 1 ? "" : "s"}. Today's sales are excluded until the day ends.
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

          {selected && chart && (
            <>
              <div className="chart-box ana-chart">
                <Bar
                  data={chart.data}
                  options={chart.options}
                  role="img"
                  aria-label={`Daily servings of ${selected.item_name}. ${selected.series
                    .map((s) => `${dayLabel(s.date)}: ${s.quantity}`)
                    .join(". ")}. Moving average ${selected.moving_average}.`}
                />
              </div>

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
                  <span className="ana-stat__value">#{selected.rank}</span>
                  <span className="ana-stat__sub">of {items.length} items sold</span>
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

        {/* ----- right column ----- */}
        <div className="ana-side">
          {/* procurement */}
          <section className={`panel ana-panel${procurement.isFetching && !procurement.isLoading ? " is-stale" : ""}`} aria-labelledby="ana-proc-title">
            <div className="panel-header-row">
              <PanelTitle icon={Package} tone="orange" id="ana-proc-title">
                Procurement
                {procurement.data && procurementItems.length > 0 && <span className="panel-count">{procurementItems.length}</span>}
              </PanelTitle>
            </div>

            {procurement.data && (
              <p className="panel-sub">
                Covers the next {procurement.data.horizon_days} days ({procurement.data.lead_time_days} days supplier lead time +{" "}
                {procurement.data.safety_stock_days} days safety stock).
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
                  {procurementItems.slice(0, procShown).map((p) => (
                    <li className="ana-item" key={`${p.branch_id}-${p.ingredient_id}`}>
                      <div className="ana-item__main">
                        <span className="ana-item__title">
                          {p.ingredient_name}
                          {p.urgent && <span className="ui-chip ui-chip--bad">Urgent</span>}
                        </span>
                        <span className="ana-item__sub">
                          {scope == null && `${p.branch_name} · `}
                          {p.days_of_cover != null && `Lasts about ${p.days_of_cover} days`}
                          {p.used_by.length > 0 && ` · used by ${p.used_by.join(", ")}`}
                        </span>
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
                  ))}
                </ul>
                <ShowMore total={procurementItems.length} shown={procShown} base={PREVIEW} onChange={setProcShown} />
              </>
            )}
          </section>

          {/* transfers */}
          <section className={`panel ana-panel${allocation.isFetching && !allocation.isLoading ? " is-stale" : ""}`} aria-labelledby="ana-trans-title">
            <div className="panel-header-row">
              <PanelTitle icon={ArrowRightLeft} tone="purple" id="ana-trans-title">
                Stock transfers
                {transfers.length > 0 && <span className="panel-count">{transfers.length}</span>}
              </PanelTitle>
            </div>

            {allocation.data && (
              <p className="panel-sub">
                Move surplus stock before ordering more. A branch always keeps {allocation.data.horizon_days} days of its own demand.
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

          {/* branch flag */}
          <section className={`panel ana-panel${flagged.length ? " ana-panel--alert" : ""}`} aria-labelledby="ana-flag-title">
            <div className="panel-header-row">
              <PanelTitle icon={AlertTriangle} tone={flagged.length ? "orange" : "navy"} id="ana-flag-title">Branch flag</PanelTitle>
            </div>

            {anomalies.isLoading && <div className="skeleton ui-skeleton__row" aria-busy="true" />}

            {anomalies.error && !anomalies.data && (
              <div className="ui-state ui-state--error ui-state--compact" role="alert">
                <span className="ui-state__icon" aria-hidden="true"><AlertTriangle size={22} /></span>
                <p className="ui-state__title">Couldn't check branches</p>
                <p className="ui-state__text">{anomalies.error.message}</p>
                <button type="button" className="ui-btn" onClick={() => anomalies.refetch()}>Try again</button>
              </div>
            )}

            {anomalies.data && flagged.length > 0 && (
              <div className="ana-flag">
                <p className="ana-flag__title">
                  {flagged.length === 1
                    ? `${flagged[0].branch_name} is ${flagged[0].percent_below}% below its usual pace`
                    : `${flagged.length} branches are below their usual pace`}
                </p>
                <p className="ana-flag__text">
                  Compares orders so far today with the average for this time of day over the last {anomalies.data.window_days} days.
                  Possible under-reporting or an operational issue.
                </p>
              </div>
            )}

            {anomalies.data && flagged.length === 0 && (
              <div className="ui-state ui-state--compact">
                <span className="ui-state__icon" aria-hidden="true"><CircleCheck size={22} /></span>
                <p className="ui-state__title">All on usual pace</p>
                <p className="ui-state__text">No branch is behind its normal order pace today.</p>
              </div>
            )}

            <button
              type="button"
              className={`ui-btn ana-flag__btn${flagged.length ? " ui-btn--primary" : ""}`}
              onClick={() => setShowAnomalies(true)}
              disabled={!anomalies.data}
            >
              View details
            </button>
          </section>
        </div>
      </div>

      {/* ----- ingredient usage ----- */}
      <section className="panel ana-panel" aria-labelledby="ana-usage-title">
        <div className="panel-header-row">
          <PanelTitle icon={Boxes} tone="green" id="ana-usage-title">
            Ingredient usage and stock
            <span className="panel-chip">{scopeName}</span>
          </PanelTitle>
        </div>
        <p className="panel-sub">
          Daily usage comes from recent sales and each menu item's recipe. Days of cover = stock on hand ÷ daily usage.
        </p>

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

      {/* ----- branch pace details ----- */}
      {showAnomalies && anomalies.data && (
        <Dialog
          title="Branch pace details"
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