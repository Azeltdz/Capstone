// src/pages/owner/transactions/TrendChart.jsx
import { useMemo } from "react";
import { Bar, Line } from "react-chartjs-2";
import {
  Chart as ChartJS, CategoryScale, LinearScale, BarElement, LineElement, PointElement, Tooltip, Legend,
} from "chart.js";
import { format, parseISO } from "date-fns";
import { AlertTriangle, BarChart3 } from "lucide-react";
import { formatPeso, formatPesoWhole } from "../../../utils/format";

ChartJS.register(CategoryScale, LinearScale, BarElement, LineElement, PointElement, Tooltip, Legend);
ChartJS.defaults.font.family = "'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Helvetica, Arial, sans-serif";

const TITLES = { hour: "Hourly", day: "Daily", month: "Monthly" };
const GRID = "#e2e5ea";
const MUTED = "#6b7280";
const FALLBACK_COLOR = "#C9652B";
const SPARSE_POINTS = 14; // show point markers only when there are few points

function bucketLabel(key, granularity) {
  if (granularity === "hour") return format(new Date(2000, 0, 1, Number(key)), "h a");
  if (granularity === "month") return format(parseISO(`${key}-01`), "MMM yyyy");
  return format(parseISO(key), "MMM d");
}

const sum = (values) => values.reduce((a, b) => a + b, 0);

export default function TrendChart({ trend, colors, selectedBranchId, onSelectBranch, isLoading, error, onRetry }) {
  const chart = useMemo(() => {
    if (!trend || trend.buckets.length === 0) return null;

    const isBar = trend.granularity === "hour"; // bars for today, lines for everything longer
    const sparse = trend.buckets.length <= SPARSE_POINTS;

    const datasets = trend.branches.map((b) => {
      const base = colors.get(b.branch_id) ?? FALLBACK_COLOR;
      const dimmed = selectedBranchId && String(b.branch_id) !== selectedBranchId;
      const focused = selectedBranchId && !dimmed;
      const color = dimmed ? `${base}33` : base;

      if (isBar) {
        return {
          label: b.branch_name,
          data: b.values,
          backgroundColor: color,
          borderRadius: 4,
          maxBarThickness: 32,
        };
      }
      return {
        label: b.branch_name,
        data: b.values,
        borderColor: color,
        backgroundColor: color,
        borderWidth: focused ? 3 : 2,
        tension: 0.3,
        fill: false,
        pointRadius: sparse ? 3 : 0,
        pointHoverRadius: 5,
        pointHitRadius: 12,
      };
    });

    const stacked = isBar; // lines are never stacked, so each branch keeps its own baseline

    return {
      isBar,
      data: {
        labels: trend.buckets.map((key) => bucketLabel(key, trend.granularity)),
        datasets,
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        resizeDelay: 200,
        animation: false,
        interaction: { mode: "index", intersect: false },
        // Only a bar or point the cursor is actually over counts as a click.
        onClick: (event, _elements, chartInstance) => {
          const hit = chartInstance.getElementsAtEventForMode(event, "nearest", { intersect: true }, true);
          if (hit.length) onSelectBranch(trend.branches[hit[0].datasetIndex].branch_id);
        },
        onHover: (event, elements) => {
          if (event.native?.target) event.native.target.style.cursor = elements.length ? "pointer" : "default";
        },
        plugins: {
          legend: {
            position: "top",
            labels: { usePointStyle: true, boxWidth: 8, color: "#374151", font: { size: 12 } },
            onClick: (_event, item) => onSelectBranch(trend.branches[item.datasetIndex].branch_id),
          },
          tooltip: {
            backgroundColor: "#ffffff",
            titleColor: "#1a1a1a",
            bodyColor: "#4b5563",
            footerColor: "#1a1a1a",
            borderColor: GRID,
            borderWidth: 1,
            padding: 10,
            cornerRadius: 10,
            callbacks: {
              label: (ctx) => `${ctx.dataset.label}: ${formatPeso(ctx.parsed.y ?? 0)}`,
              footer: (items) =>
                items.length > 1 ? `Total: ${formatPeso(sum(items.map((i) => i.parsed.y ?? 0)))}` : "",
            },
          },
        },
        scales: {
          x: {
            stacked,
            grid: { display: false },
            border: { display: false },
            ticks: { color: MUTED, font: { size: 11 }, maxRotation: 0, autoSkip: true, maxTicksLimit: 12 },
          },
          y: {
            stacked,
            beginAtZero: true,
            grid: { color: GRID, drawTicks: false },
            border: { display: false },
            ticks: { color: MUTED, font: { size: 11 }, maxTicksLimit: 6, callback: (v) => formatPesoWhole(v) },
          },
        },
      },
    };
  }, [trend, colors, selectedBranchId, onSelectBranch]);

  const Chart = chart?.isBar ? Bar : Line;

  return (
    <section className="panel" aria-labelledby="txn-trend-title">
      <div className="panel-header-row">
        <h3 className="panel-title panel-title-icon" id="txn-trend-title">
          <span className="panel-icon" aria-hidden="true"><BarChart3 size={16} /></span>
          Sales per branch
        </h3>
        {trend && <span className="panel-chip">{TITLES[trend.granularity] ?? ""}</span>}
      </div>
      <p className="panel-sub">Tap a {chart?.isBar ? "bar" : "point"} or a legend item to filter the page by that branch.</p>

      {isLoading && <div className="skeleton skeleton-chart" />}

      {error && !trend && (
        <div className="dash-empty" role="alert">
          <AlertTriangle size={28} aria-hidden="true" />
          <p>Couldn't load the chart. {error.message}</p>
          <button type="button" className="ui-btn" onClick={onRetry}>Try again</button>
        </div>
      )}

      {trend && !chart && (
        <div className="dash-empty">
          <BarChart3 size={28} aria-hidden="true" />
          <p>No sales in this period.</p>
        </div>
      )}

      {chart && (
        <div className="chart-box txn-chart">
          <Chart
            data={chart.data}
            options={chart.options}
            role="img"
            aria-label={`${chart.isBar ? "Stacked bar" : "Line"} chart of sales per branch. ${trend.branches
              .map((b) => `${b.branch_name}: ${formatPeso(sum(b.values))}`)
              .join(". ")}`}
          />
        </div>
      )}
    </section>
  );
}