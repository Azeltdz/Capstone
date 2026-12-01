const {
  getDashboardData, getBranchPaceStats, getFoodCostingData, getBranchComparison: fetchBranchComparison,
} = require('../models/analyticsModel');
const { manilaToday, shiftDate } = require('../utils/dates');
const { getAllBranches, getBranchById } = require('../models/branchModel');
const { evaluatePace, MIN_BASELINE } = require('../utils/anomaly');
const analytics = require('../services/analyticsService');
const { getInsights: loadInsights } = require('../services/aiInsightsService');


// Reads ?branchId= (missing or "all" = every active branch). Sends the error response itself.
async function resolveBranchScope(req, res) {
  const raw = req.query.branchId;
  if (raw === undefined || raw === '' || raw === 'all') return { branchId: null };
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0 || id > 2147483647) {
    res.status(400).json({ message: 'branchId must be a positive whole number' });
    return null;
  }
  if (!(await getBranchById(id))) {
    res.status(404).json({ message: 'Branch not found' });
    return null;
  }
  return { branchId: id };
}

const MAX_RANGE_DAYS = 732;
const DAY_MS = 86400000;

const isRealDate = (s) => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};

// Reads ?from=YYYY-MM-DD&to=YYYY-MM-DD (both missing = today). Sends the error response itself.
function resolveDateRange(req, res) {
  const today = manilaToday();
  const { from, to } = req.query;
  if (from === undefined && to === undefined) return { from: today, to: today };

  const fail = (message) => {
    res.status(400).json({ message });
    return null;
  };
  if (!isRealDate(from) || !isRealDate(to)) return fail('from and to must both be valid dates (YYYY-MM-DD)');
  if (from > to) return fail('from must be on or before to');
  if (to > today) return fail('to cannot be in the future');
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS + 1;
  if (days > MAX_RANGE_DAYS) return fail(`The date range cannot be longer than ${MAX_RANGE_DAYS} days`);
  return { from, to };
}

async function getTrends(req, res, next) {
  try {
    const scope = await resolveBranchScope(req, res);
    if (!scope) return;
    res.json(await analytics.getTrends(scope.branchId));
  } catch (err) { next(err); }
}

async function getProcurement(req, res, next) {
  try {
    const scope = await resolveBranchScope(req, res);
    if (!scope) return;
    res.json(await analytics.getProcurement(scope.branchId));
  } catch (err) { next(err); }
}

const COMPARE_PERIODS = { today: 1, '7d': 7, '30d': 30 };

// GET /api/analytics/branch-comparison?period=today|7d|30d   or   ?from=YYYY-MM-DD&to=YYYY-MM-DD
async function getBranchComparison(req, res, next) {
  try {
    if (req.query.from !== undefined || req.query.to !== undefined) {
      const range = resolveDateRange(req, res);
      if (!range) return;
      res.json({ period: 'custom', ...range, branches: await fetchBranchComparison(range.from, range.to) });
      return;
    }
    const period = Object.hasOwn(COMPARE_PERIODS, req.query.period) ? req.query.period : '7d';
    const to = manilaToday();
    const from = shiftDate(to, -(COMPARE_PERIODS[period] - 1));
    res.json({ period, from, to, branches: await fetchBranchComparison(from, to) });
  } catch (err) { next(err); }
}

async function getAllocation(req, res, next) {
  try {
    res.json(await analytics.getAllocation());
  } catch (err) { next(err); }
}

async function refreshForecasts(req, res, next) {
  try {
    res.json(await analytics.refreshForecasts());
  } catch (err) { next(err); }
}

async function getBranchAnomalies(req, res, next) {
  try {
    const { windowDays, anomalyThreshold } = await analytics.getActiveSettings();
    const [pace, branches] = await Promise.all([getBranchPaceStats(windowDays), getAllBranches()]);
    const nameById = new Map(branches.map((b) => [b.branch_id, b.branch_name]));

    const rows = pace
      .map((p) => {
        const r = evaluatePace(p, anomalyThreshold);
        return {
          branch_id: p.branch_id,
          branch_name: nameById.get(p.branch_id),
          expected: r.baseline,
          actual: p.today_count,
          percent_below: r.percentBelow,
          flagged: r.flagged,
          enough_history: p.baseline_avg >= MIN_BASELINE,
        };
      })
      .sort((a, b) => Number(b.flagged) - Number(a.flagged) || b.percent_below - a.percent_below);

    res.json({ anomaly_threshold: anomalyThreshold, window_days: windowDays, branches: rows });
  } catch (err) { next(err); }
}

async function getFoodCosting(req, res, next) {
  try {
    const items = await getFoodCostingData();

    const live = items.filter((i) => i.is_available);
    const costed = live.filter((i) => i.margin_percent !== null);
    const byMargin = [...costed].sort((a, b) => b.margin_percent - a.margin_percent);
    const brief = (i) => (i ? { item_id: i.item_id, item_name: i.item_name, margin_percent: i.margin_percent } : null);
    const mean = costed.length ? costed.reduce((s, i) => s + i.food_cost_percent, 0) / costed.length : null;

    res.json({
      items,
      stats: {
        total_items: live.length,
        costed_items: costed.length,
        missing_recipe_count: live.filter((i) => i.bom_count === 0).length,
        avg_food_cost_percent: mean === null ? null : Math.round(mean * 10) / 10,
        highest_margin: brief(byMargin[0]),
        lowest_margin: brief(byMargin[byMargin.length - 1]),
      },
    });
  } catch (err) { next(err); }
}

async function getDashboard(req, res, next) {
  try {
    const range = resolveDateRange(req, res);
    if (!range) return;
    const { windowDays, anomalyThreshold } = await analytics.getActiveSettings();
    const raw = await getDashboardData(windowDays, range);
    const paceById = Object.fromEntries(raw.pace.map((p) => [p.branch_id, p]));

    const branches = raw.branches.map((b) => {
      const p = paceById[b.branch_id] ?? { today_count: 0, baseline_avg: 0 };
      const result = evaluatePace(p, anomalyThreshold);
      return {
        ...b,
        flagged: result.flagged,
        percent_below: result.percentBelow,
        baseline_avg: result.baseline,
        today_count: p.today_count,
      };
    });

    const recommendationsAsOf = raw.forecasts.reduce(
      (latest, f) => (!latest || f.computed_at > latest ? f.computed_at : latest), null
    );
    const recommendations = raw.forecasts
      .filter((f) => f.reorder_qty > 0 || f.trend_label === 'decreasing')
      .sort((a, b) => b.reorder_qty - a.reorder_qty);

    res.json({
      generated_at: new Date().toISOString(),
      branches,
      range,
      top_items: raw.topItems,
      active_items: raw.activeItems.map(({ item_id, item_name }) => ({ item_id, item_name })),
      low_stock: raw.lowStock,
      unpaid: raw.unpaid,
      recommendations,
      recommendations_as_of: recommendationsAsOf,
    });
  } catch (err) { next(err); }
}

// GET /api/analytics/insights?branchId=&force=1
async function getInsights(req, res, next) {
  try {
    const scope = await resolveBranchScope(req, res);
    if (!scope) return;
    res.json(await loadInsights(scope.branchId, { force: req.query.force === '1' }));
  } catch (err) {
    // AI trouble is not a server fault: the page keeps showing the rule-based advice.
    if (!err.ai) console.error('Insights failed:', err);
    return res.json({
      status: 'unavailable',
      message: err.ai ? err.message : 'Could not prepare the data for AI right now.',
      recommendations: [],
    });
  }
}

module.exports = {
  getTrends, getProcurement, refreshForecasts, getBranchAnomalies, getFoodCosting, getDashboard, getAllocation, getBranchComparison,
  getInsights,
};