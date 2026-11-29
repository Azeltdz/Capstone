const pool = require('../config/db');

async function getLatestInsight(scopeKey, date) {
  const { rows } = await pool.query(
    `SELECT * FROM ai_insights WHERE scope_key = $1 AND insight_date = $2
      ORDER BY created_at DESC LIMIT 1`,
    [scopeKey, date]
  );
  return rows[0] ?? null;
}

async function countInsightsOn(date) {
  const { rows } = await pool.query('SELECT COUNT(*) AS n FROM ai_insights WHERE insight_date = $1', [date]);
  return Number(rows[0].n);
}

async function saveInsight({ scopeKey, date, hash, model, response, promptTokens, outputTokens }) {
  const { rows } = await pool.query(
    `INSERT INTO ai_insights (scope_key, insight_date, packet_hash, model, response, prompt_tokens, output_tokens)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
    [scopeKey, date, hash, model, JSON.stringify(response), promptTokens ?? null, outputTokens ?? null]
  );
  return rows[0];
}

// True when generated test sales exist, so the AI can say its advice is based on simulated data.
async function hasSimulatedSales() {
  try {
    const { rows } = await pool.query('SELECT EXISTS (SELECT 1 FROM transactions WHERE is_simulated = true) AS v');
    return rows[0].v === true;
  } catch { return false; }
}

module.exports = { getLatestInsight, countInsightsOn, saveInsight, hasSimulatedSales };