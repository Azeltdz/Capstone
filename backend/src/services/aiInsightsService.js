const crypto = require('crypto');
const config = require('../config/config');
const analytics = require('./analyticsService');
const { callGemini, aiError } = require('./aiAdvisor');
const { SYSTEM_PROMPT, validateInsight, stripSimulated } = require('../utils/aiPrompt');
const { getBranchPaceStats } = require('../models/analyticsModel');
const { getAllBranches } = require('../models/branchModel');
const { getLatestInsight, countInsightsOn, saveInsight, hasSimulatedSales } = require('../models/aiInsightModel');
const { evaluatePace } = require('../utils/anomaly');
const { manilaToday } = require('../utils/dates');

const COOLDOWN_MS = 2 * 60 * 1000;
const inflight = new Map();

// The facts packet: every figure comes from the existing rule engine.
async function buildPacket(branchId) {
  const [settings, trends, proc, alloc, branches, simulated] = await Promise.all([
    analytics.getActiveSettings(), analytics.getTrends(branchId), analytics.getProcurement(branchId),
    analytics.getAllocation(), getAllBranches(), hasSimulatedSales(),
  ]);
  const pace = await getBranchPaceStats(settings.windowDays);
  const nameById = new Map(branches.map((b) => [b.branch_id, b.branch_name]));
  const refs = new Map(); // ref -> { label, facts }, used later to check the AI's answer
  const row = (ref, label, facts) => { refs.set(ref, { label, facts }); return { ref, label, ...facts }; };

  const purchasing = proc.items.slice(0, 10).map((p) =>
    row(`proc:${p.branch_id}:${p.ingredient_id}`, `${p.ingredient_name} (${p.branch_name})`, {
      on_hand: `${p.on_hand} ${p.unit}`, daily_demand: `${p.daily_demand} ${p.unit}`,
      days_of_cover: p.days_of_cover, urgent: p.urgent,
      order_qty: `${p.order_qty} ${p.unit}`, transfer_qty: `${p.transfer_qty} ${p.unit}`,
      transfer_from: p.transfer_from.join(', ') || 'none',
    }));

  const transfers = alloc.transfers
    .filter((t) => branchId == null || t.from_branch_id === branchId || t.to_branch_id === branchId)
    .slice(0, 10)
    .map((t) => row(`xfer:${t.ingredient_id}:${t.from_branch_id}:${t.to_branch_id}`,
      `${t.ingredient_name}: ${t.from_branch_name} → ${t.to_branch_name}`, {
        quantity: `${t.quantity} ${t.unit}`, sender_days_of_cover: t.from_days_of_cover, receiver_days_of_cover: t.to_days_of_cover,
      }));

  const salesPace = pace
    .filter((p) => branchId == null || p.branch_id === branchId)
    .map((p) => {
      const r = evaluatePace(p, settings.anomalyThreshold);
      return row(`pace:${p.branch_id}`, nameById.get(p.branch_id) ?? `Branch ${p.branch_id}`, {
        expected_orders_by_now: r.baseline, actual_orders_today: p.today_count, percent_below_usual: r.percentBelow, flagged: r.flagged,
      });
    });

  const ranked = trends.items.filter((i) => i.trend !== 'insufficient_data');
  const itemTrends = [...new Map([...ranked.slice(0, 4), ...ranked.slice(-3)].map((i) => [i.item_id, i])).values()]
    .map((i) => row(`trend:${i.item_id}`, i.item_name, {
      avg_servings_per_day: i.moving_average, trend: i.trend, percent_change: i.percent_change, demand_rank: i.rank,
    }));

  const packet = {
    today: manilaToday(),
    scope: branchId ? nameById.get(branchId) ?? 'One branch' : 'All branches',
    rules_in_use: {
      moving_average_days: settings.windowDays, supplier_lead_time_days: settings.leadTimeDays,
      safety_stock_days: settings.safetyStockDays, trend_threshold_percent: settings.trendThreshold,
      pace_flag_percent: settings.anomalyThreshold,
    },
    data_quality: { days_of_data: trends.scope.days_of_data, is_simulated: simulated },
    purchasing, transfers, sales_pace: salesPace, item_trends: itemTrends,
  };
  return { packet, refs, simulated, days: trends.scope.days_of_data };
}

const present = (r) => ({
  status: 'ok', source: 'ai', model: r.model, generated_at: r.created_at,
  ...r.response, summary: stripSimulated(r.response.summary),
});

async function generate(branchId, scopeKey, today) {
  if (!config.aiEnabled || !config.geminiApiKey) throw aiError('AI insights are turned off.'); // skip the database work when AI is off
  if ((await countInsightsOn(today)) >= config.aiDailyCap) throw aiError('The daily AI limit was reached. Try again tomorrow.');
  const { packet, refs, simulated, days } = await buildPacket(branchId);
  const hash = crypto.createHash('sha256').update(JSON.stringify(packet)).digest('hex').slice(0, 16);
  const { text, usage, model } = await callGemini({ system: SYSTEM_PROMPT, user: JSON.stringify(packet) });
  const result = validateInsight(text, refs);
  const saved = await saveInsight({
    scopeKey, date: today, hash, model,
    response: { ...result, is_simulated: simulated, days_of_data: days },
    promptTokens: usage.promptTokenCount, outputTokens: usage.candidatesTokenCount,
  });
  return present(saved);
}

// Page visits reuse today's saved answer. A new call happens only when none exists, or on "Regenerate".
async function getInsights(branchId, { force = false } = {}) {
  const scopeKey = branchId ? String(branchId) : 'all';
  const today = manilaToday();
  const existing = await getLatestInsight(scopeKey, today);
  if (existing && !force) return present(existing);
  if (existing && Date.now() - new Date(existing.created_at).getTime() < COOLDOWN_MS) {
    return { ...present(existing), note: 'Insights were just generated. Wait a couple of minutes before regenerating.' };
  }
  const key = `${scopeKey}:${today}`;
  if (!inflight.has(key)) inflight.set(key, generate(branchId, scopeKey, today).finally(() => inflight.delete(key)));
  return inflight.get(key);
}

module.exports = { getInsights, buildPacket };