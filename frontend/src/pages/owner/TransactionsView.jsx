// src/pages/owner/TransactionsView.jsx
import { useCallback, useMemo, useState } from "react";
import toast from "react-hot-toast";
import { addDays, format, parseISO } from "date-fns";
import {
  AlertTriangle, ArrowUpDown, Banknote, CalendarDays, Clock, CreditCard, Download, FilterX, Percent,
  Receipt, ReceiptText, RefreshCw, Search, Store, TrendingUp, UtensilsCrossed, Wallet, X, CalendarRange, Plus, FileText
} from "lucide-react";
import StatCard from "../../components/StatCard";
import { useBranches } from "../../hooks/useBranches";
import { useDebounce } from "../../hooks/useDebounce";
import {
  useTransactions, useTransactionSummary, useTransactionTrend, useExportTransactions,
} from "../../hooks/useTransactions";
import { buildBranchColors } from "../../utils/branchColors";
import { formatPeso, manilaToday, paymentLabel } from "../../utils/format";
import TrendChart from "./transactions/TrendChart";
import TransactionsTable from "./transactions/TransactionsTable";
import TransactionModal from "./transactions/TransactionModal";
import ExportConfirmModal from "./transactions/ExportConfirmModal";
import SummaryModal from "./transactions/SummaryModal";
import AddExpenseModal from "../../components/expenses/AddExpenseModal";

const PERIOD_OPTIONS = [
  { value: "today", label: "Today" },
  { value: "7d", label: "Last 7 days" },
  { value: "30d", label: "Last 30 days" },
  { value: "365d", label: "Last 12 months" },
];

const TYPE_OPTIONS = [
  { value: "all", label: "All types" },
  { value: "dine-in", label: "Dine-in" },
  { value: "take-out", label: "Take-out" },
  { value: "delivery", label: "Delivery" },
];

// Shown only in the card layout, where the sortable column headers are hidden.
const SORT_OPTIONS = [
  { value: "time:desc", label: "Newest first" },
  { value: "time:asc", label: "Oldest first" },
  { value: "total:desc", label: "Highest total" },
  { value: "total:asc", label: "Lowest total" },
];

const PAYMENT_ORDER = ["cash", "gcash"];
const PRESET_DAYS = { today: 1, "7d": 7, "30d": 30, "365d": 365 };

const MAX_RANGE_DAYS = 366;

const isoShift = (iso, delta) => format(addDays(parseISO(iso), delta), "yyyy-MM-dd");
const shortDate = (s) => format(parseISO(s), "MMM d");

function normalizeRange(from, to, today) {
  const end = to > today ? today : to;
  let start = from > end ? end : from;
  const earliest = isoShift(end, -(MAX_RANGE_DAYS - 1));
  if (start < earliest) start = earliest;
  return { from: start, to: end };
}

function PaymentLines({ payments }) {
  const amounts = new Map(payments.map((p) => [p.method, p.amount]));
  const methods = [
    ...PAYMENT_ORDER,
    ...payments.map((p) => p.method).filter((m) => !PAYMENT_ORDER.includes(m)),
  ];

  return (
    <span className="txn-pay">
      {methods.map((method) => (
        <span className="txn-pay__row" key={method}>
          <span className="txn-pay__name">{paymentLabel(method)}</span>
          <span>{formatPeso(amounts.get(method) ?? 0)}</span>
        </span>
      ))}
    </span>
  );
}

export default function TransactionsView() {
  const [branchId, setBranchId] = useState("all");
  const [period, setPeriod] = useState("today");
  const [orderType, setOrderType] = useState("all");
  const [searchInput, setSearchInput] = useState("");
  const [sort, setSort] = useState("time");
  const [dir, setDir] = useState("desc");
  const [pageSize, setPageSize] = useState(10);
  const [selectedOrderId, setSelectedOrderId] = useState(null);
  const [showExport, setShowExport] = useState(false);
  const [showExpense, setShowExpense] = useState(false);
  const [showSummary, setShowSummary] = useState(false);
  const today = manilaToday();
  const [customOpen, setCustomOpen] = useState(false);
  const [customFrom, setCustomFrom] = useState(today);
  const [customTo, setCustomTo] = useState(today);

  const search = useDebounce(searchInput.trim(), 300);

  const { data: branches = [] } = useBranches();
  const activeBranches = useMemo(() => branches.filter((b) => b.is_active), [branches]);
  const colors = useMemo(() => buildBranchColors(branches), [branches]);

  const customActive = customOpen;
  const scope = {
    period: customActive ? "custom" : period,
    ...(customActive ? { from: customFrom, to: customTo } : {}),
    orderType: orderType === "all" ? undefined : orderType,
  };
  const filters = { ...scope, branchId: branchId === "all" ? undefined : branchId, search: search || undefined };
  const listParams = { ...filters, sort, dir, pageSize };

  const filterKey = JSON.stringify(listParams);
  const [pageState, setPageState] = useState({ key: filterKey, page: 1 });
  const requestedPage = pageState.key === filterKey ? pageState.page : 1;

  const list = useTransactions({ ...listParams, page: requestedPage });
  const summary = useTransactionSummary(filters);
  const trend = useTransactionTrend(scope);
  const exportCsv = useExportTransactions();

  const page = list.data?.page ?? requestedPage; // the server clamps pages past the end
  const goToPage = (p) => setPageState({ key: filterKey, page: p });

  const toggleBranch = useCallback(
    (id) => setBranchId((prev) => (prev === String(id) ? "all" : String(id))),
    []
  );

  function handleSort(key) {
    if (sort === key) setDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSort(key);
      setDir("desc"); // newest / largest first
    }
  }

  function handleSortChange(value) {
    const [key, direction] = value.split(":");
    setSort(key);
    setDir(direction);
  }

  const hasActiveFilters = branchId !== "all" || orderType !== "all" || period !== "today" || searchInput !== "" || customOpen;
  function clearFilters() {
    setBranchId("all");
    setOrderType("all");
    setPeriod("today");
    setSearchInput("");
    setCustomOpen(false);
    setCustomFrom(today);
    setCustomTo(today);
    setSort("time");
    setDir("desc");
  }

  function handleExport() {
    exportCsv.mutate(
      {
        params: { ...filters, sort, dir },
        filename: `transactions-${customActive ? `${customFrom}_to_${customTo}` : period}-${format(new Date(), "yyyyMMdd-HHmm")}.csv`,
      },
      {
        onSuccess: () => {
          setShowExport(false);
          toast.success("Export downloaded");
        },
        onError: (err) => toast.error(err.message),
      }
    );
  }

  const refreshAll = () => Promise.all([list.refetch(), summary.refetch(), trend.refetch()]);
  const isRefreshing = list.isFetching || summary.isFetching || trend.isFetching;
  const updatedAt = Math.max(list.dataUpdatedAt, summary.dataUpdatedAt, trend.dataUpdatedAt);
  const updatedLabel = updatedAt ? format(new Date(updatedAt), "h:mm a") : "";

  const presetLabel = PERIOD_OPTIONS.find((p) => p.value === period)?.label;
  const periodLabel = customActive
    ? customFrom === customTo ? shortDate(customFrom) : `${shortDate(customFrom)} – ${shortDate(customTo)}`
    : presetLabel;
  const branchLabel =
    branchId === "all" ? "All branches" : branches.find((b) => String(b.branch_id) === branchId)?.branch_name ?? "";
  const s = summary.data;
  const reportBase = { branchId: filters.branchId };
  const reportFilterParams = {
    period: scope.period,
    ...(scope.from ? { from: scope.from, to: scope.to } : {}),
    ...reportBase,
  };
  const reportTodayParams = { period: "today", ...reportBase };
  const total = list.data?.total ?? 0;

  return (
    <div className="txn">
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
            <select className="dash-select__control" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
              <option value="all">All branches</option>
              {branches.map((b) => (
                <option key={b.branch_id} value={String(b.branch_id)}>
                  {b.branch_name}{b.is_active ? "" : " (inactive)"}
                </option>
              ))}
            </select>
          </label>

          <label className="dash-select">
            <span className="sr-only">Period</span>
            <CalendarDays className="dash-select__icon" size={16} aria-hidden="true" />
            <select
              className="dash-select__control"
              value={customOpen ? "custom" : period}
              onChange={(e) => {
                setPeriod(e.target.value);
                setCustomOpen(false);
              }}
            >
              {customOpen && <option value="custom" disabled>Custom range</option>}
              {PERIOD_OPTIONS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
            </select>
          </label>

          <label className="dash-select">
            <span className="sr-only">Order type</span>
            <UtensilsCrossed className="dash-select__icon" size={16} aria-hidden="true" />
            <select className="dash-select__control" value={orderType} onChange={(e) => setOrderType(e.target.value)}>
              {TYPE_OPTIONS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
          </label>

          <button
            type="button"
            className="dash-custom-btn"
            aria-pressed={customOpen}
            onClick={() => {
              if (!customOpen) {
                // start from whatever range is showing now
                setCustomFrom(isoShift(today, -((PRESET_DAYS[period] ?? 1) - 1)));
                setCustomTo(today);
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

          {hasActiveFilters && (
            <button type="button" className="ui-btn ui-btn--ghost" onClick={clearFilters}>
              <FilterX size={16} aria-hidden="true" /> Clear filters
            </button>
          )}

          <button type="button" className="dash-refresh" onClick={refreshAll} disabled={isRefreshing} aria-label="Refresh transactions">
            <RefreshCw size={16} className={isRefreshing ? "is-spinning" : ""} aria-hidden="true" />
            <span>{isRefreshing ? "Refreshing…" : "Refresh"}</span>
          </button>
        </div>
      </div>
      {/* ----- KPI cards ----- */}
      {summary.isLoading ? (
        <section className="stat-section" aria-label="Transaction summary" aria-busy="true">
          <div className="stat-grid-6">
            {Array.from({ length: 6 }, (_, i) => (
              <div key={i} className="skeleton skeleton-stat-card" />
            ))}
          </div>
        </section>
      ) : summary.error && !s ? (
        <p className="dash-alert" role="alert">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>Couldn't load totals. {summary.error.message}</span>
          <button type="button" className="ui-btn" onClick={() => summary.refetch()}>Try again</button>
        </p>
      ) : (
        <section className="stat-section" aria-label="Transaction summary">
          <div className="stat-grid-6">
            <StatCard
              icon={Banknote}
              tone="navy"
              label="Total sales"
              value={formatPeso(s.total_sales)}
              change={<span className="kpi-lines"><span>{periodLabel}</span><span>{branchLabel}</span></span>}
              changeType="muted"
            />
            <StatCard icon={Receipt} tone="blue" label="Transactions" value={s.count} />
            <StatCard icon={TrendingUp} tone="green" label="Avg order value" value={formatPeso(s.avg_order_value)} />
            <StatCard
              icon={CreditCard}
              tone="purple"
              label="Payments"
              value={<PaymentLines payments={s.by_payment} />}
              valueClassName="stat-value-sm"
            />
            <StatCard
              icon={Percent}
              tone="orange"
              label="VAT (12%)"
              value={formatPeso(s.vat_amount ?? 0)}
              change={
                <span className="kpi-lines">
                  <span>VATable {formatPeso(s.vatable_sales ?? 0)}</span>
                  <span> Senior/PWD discounts {formatPeso(s.pwd_discount ?? 0)}</span>
                </span>
              }
              changeType="muted"
            />
            <StatCard
              icon={Wallet}
              tone="orange"
              label="Unpaid bills"
              value={formatPeso(s.unpaid_amount ?? 0)}
              change={
                s.unpaid_count
                  ? <span className="kpi-lines"><span>{s.unpaid_count} open</span><span>(Not counted as sales)</span></span>
                  : "No open bills"
              }
              changeType={s.unpaid_count ? "warn" : "up"}
              trend={s.unpaid_count ? "alert" : "ok"}
            />
          </div>
        </section>
      )}

      <TrendChart
        trend={trend.data}
        colors={colors}
        selectedBranchId={branchId === "all" ? null : branchId}
        onSelectBranch={toggleBranch}
        isLoading={trend.isLoading}
        error={trend.error}
        onRetry={() => trend.refetch()}
      />

      {/* ----- table ----- */}
      <section className="panel txn-panel" aria-labelledby="txn-table-title">
        <div className="panel-header-row">
          <h3 className="panel-title panel-title-icon" id="txn-table-title">
            <span className="panel-icon" aria-hidden="true"><ReceiptText size={16} /></span>
            Transactions
            {list.data && (
              <span className="panel-chip">{total.toLocaleString()} {total === 1 ? "result" : "results"}</span>
            )}
          </h3>

          <div className="txn-head__actions">
            <div className="pos-search" role="search">
              <Search className="pos-search__icon" size={18} aria-hidden="true" />
              <input
                className="pos-search__input"
                type="search"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search order #, cashier or customer"
                aria-label="Search transactions"
                autoComplete="off"
                enterKeyHint="search"
              />
              {searchInput && (
                <button type="button" className="pos-search__clear" onClick={() => setSearchInput("")} aria-label="Clear search">
                  <X size={16} aria-hidden="true" />
                </button>
              )}
            </div>

            <label className="dash-select txn-sort">
              <span className="sr-only">Sort by</span>
              <ArrowUpDown className="dash-select__icon" size={16} aria-hidden="true" />
              <select className="dash-select__control" value={`${sort}:${dir}`} onChange={(e) => handleSortChange(e.target.value)}>
                {SORT_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </label>

            <button type="button" className="ui-btn" onClick={() => setShowSummary(true)}>
              <FileText size={16} aria-hidden="true" /> Summary
            </button>

            <button type="button" className="ui-btn" onClick={() => setShowExport(true)} disabled={!total}>
              <Download size={16} aria-hidden="true" /> Export CSV
            </button>

            <button type="button" className="ui-btn ui-btn--primary" onClick={() => setShowExpense(true)}>
              <Plus size={16} aria-hidden="true" /> Add expense
            </button>
          </div>
        </div>

        <TransactionsTable
          rows={list.data?.rows ?? []}
          total={total}
          page={page}
          pageCount={list.data?.page_count ?? 1}
          pageSize={pageSize}
          isLoading={list.isLoading}
          isFetching={list.isFetching}
          error={list.error}
          onRetry={() => list.refetch()}
          sort={sort}
          dir={dir}
          onSort={handleSort}
          onPage={goToPage}
          onPageSize={setPageSize}
          onView={setSelectedOrderId}
          colors={colors}
          hasActiveFilters={hasActiveFilters}
          onClear={clearFilters}
        />
      </section>

      {selectedOrderId && <TransactionModal orderId={selectedOrderId} onClose={() => setSelectedOrderId(null)} />}

      {showExport && (
        <ExportConfirmModal
          count={total}
          busy={exportCsv.isPending}
          onCancel={() => setShowExport(false)}
          onConfirm={handleExport}
        />
      )}
      
      {showExpense && (
        <AddExpenseModal
          branches={activeBranches}
          defaultBranchId={activeBranches.some((b) => String(b.branch_id) === branchId) ? branchId : undefined}
          onClose={() => setShowExpense(false)}
        />
      )}

      {showSummary && (
        <SummaryModal
          filterParams={reportFilterParams}
          todayParams={reportTodayParams}
          filterLabel={periodLabel}
          branchLabel={branchLabel}
          onClose={() => setShowSummary(false)}
        />
      )}
    </div>
  );
}