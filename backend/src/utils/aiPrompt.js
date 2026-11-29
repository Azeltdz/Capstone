const { aiError } = require('../services/aiAdvisor');

const SYSTEM_PROMPT = `You are an operations analyst for Filipee's Bistro, a two-branch restaurant in Batangas, Philippines. The owner reads your advice on a dashboard.
You receive one JSON "packet" of figures that the system already computed. Rules:
1. Use ONLY the packet. Never invent figures, items, branches or ingredients.
2. Every recommendation must set "ref" to exactly one "ref" value from the packet.
3. Do not write numbers in "action" or "reason" unless they appear in that packet row. The system shows the exact figures beside your text.
4. Suggest transfers between branches before supplier orders.
5. priority: high = will run out before the next delivery, or a flagged problem; medium = low stock or a clear trend; low = minor or informational.
6. If data_quality.days_of_data is under 7, say in the summary that the advice is low-confidence, and use confidence below 0.5.
7. At most 8 recommendations, most important first. Plain English, short sentences, use the units given.
Return ONLY JSON: {"summary": string (max 2 sentences), "recommendations": [{"ref": string, "type": "purchase"|"transfer"|"pace"|"trend", "priority": "high"|"medium"|"low", "action": string, "reason": string, "confidence": number between 0 and 1}]}`;

const TYPES = ['purchase', 'transfer', 'pace', 'trend'];
const PRIORITIES = ['high', 'medium', 'low'];
const ORDER = { high: 0, medium: 1, low: 2 };
const KIND_TO_TYPE = { proc: 'purchase', xfer: 'transfer', pace: 'pace', trend: 'trend' };

const stripSimulated = (s) =>
  typeof s === 'string' ? s.replace(/^\s*based on (the )?simulated( test)? data[.,:;]?\s*/i, '').trim() : s;

// Keeps only recommendations that point at a real packet row.
function validateInsight(text, refs) {
  let obj;
  try {
    obj = JSON.parse(text.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim());
  } catch {
    throw aiError('The AI answer could not be read.');
  }
  const summary = typeof obj?.summary === 'string' ? stripSimulated(obj.summary).slice(0, 600) : '';
  const seen = new Set();
  const recommendations = [];

  for (const r of Array.isArray(obj?.recommendations) ? obj.recommendations : []) {
    const row = refs.get(r?.ref);
    if (!row || seen.has(r.ref)) continue;
    if (typeof r.action !== 'string' || typeof r.reason !== 'string') continue;
    seen.add(r.ref);
    const conf = Number(r.confidence);
    recommendations.push({
      ref: r.ref,
      type: TYPES.includes(r.type) ? r.type : KIND_TO_TYPE[r.ref.split(':')[0]] ?? 'trend',
      priority: PRIORITIES.includes(r.priority) ? r.priority : 'medium',
      title: row.label,
      action: r.action.slice(0, 300),
      reason: r.reason.slice(0, 400),
      confidence: Number.isFinite(conf) ? Math.min(1, Math.max(0, conf)) : null,
      facts: row.facts,
    });
  }
  recommendations.sort((a, b) => ORDER[a.priority] - ORDER[b.priority]);
  if (!summary && recommendations.length === 0) throw aiError('The AI returned no usable advice.');
  return { summary, recommendations: recommendations.slice(0, 8) };
}

module.exports = { SYSTEM_PROMPT, validateInsight, stripSimulated };