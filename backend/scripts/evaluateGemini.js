require('dotenv').config();
const fs = require('fs');
const path = require('path');
const config = require('../src/config/config');
const analytics = require('../src/services/analyticsService');
const { buildPacket } = require('../src/services/aiInsightsService');
const { callGemini } = require('../src/services/aiAdvisor');
const { SYSTEM_PROMPT, validateInsight } = require('../src/utils/aiPrompt');

const N = 10;
const OUT_FILE = path.join(__dirname, 'gemini_recs.json');
const nums = (s) => (String(s).match(/\d+(\.\d+)?/g) ?? []);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const { packet, refs } = await buildPacket(null);
  const t = await analytics.getTrends(null);

  console.log('Scope:', packet.scope);
  console.log('Period:', t.scope.period_start, 'to', t.scope.period_end, '| days_of_data:', t.scope.days_of_data);
  console.log('Rules in use:', packet.rules_in_use);
  console.log('Rows sent -> purchasing:', packet.purchasing.length, '| transfers:', packet.transfers.length,
    '| sales_pace:', packet.sales_pace.length, '| item_trends:', packet.item_trends.length);
  console.log('Branches in packet:', packet.sales_pace.map((p) => p.label).join(', '));
  console.log('Models configured:', config.geminiModels.join(', '));

  const urgentRefs = [...refs.entries()]
    .filter(([, v]) => v.facts.urgent === true || v.facts.flagged === true)
    .map(([k]) => k);

  const results = [];
  const dump = [];

  for (let i = 0; i < N; i++) {
    let text, model;
    try {
      ({ text, model } = await callGemini({ system: SYSTEM_PROMPT, user: JSON.stringify(packet) }));
    } catch (err) {
      console.log(`Run ${i + 1} failed on every model: ${err.message}`);
      results.push({
        run: i + 1, model: 'none (all failed)', validJson: false, rawRecs: 0, keptRecs: 0,
        claims: 0, correct: 0, urgentCovered: 0, urgentTotal: urgentRefs.length, highOnUrgent: 0, refs: [],
      });
      await sleep(5000);
      continue;
    }

    let raw = [];
    try { raw = JSON.parse(text).recommendations ?? []; } catch {}
    let out = null;
    try { out = validateInsight(text, refs); } catch {}
    const recs = out?.recommendations ?? [];

    // save the text so raters can score it (Appendix L)
    recs.forEach((r) => dump.push({
      run: i + 1, model, summary: out.summary, ref: r.ref, type: r.type, priority: r.priority,
      title: r.title, action: r.action, reason: r.reason, facts: JSON.stringify(r.facts),
    }));
    fs.writeFileSync(OUT_FILE, JSON.stringify(dump, null, 2));

    // claims = every number written in action/reason; correct = it appears in that ref's packet row
    let claims = 0, correct = 0;
    for (const r of recs) {
      const rowJson = JSON.stringify(refs.get(r.ref).facts);
      for (const n of nums(`${r.action} ${r.reason}`)) { claims++; if (rowJson.includes(n)) correct++; }
    }
    const kept = new Set(recs.map((r) => r.ref));
    results.push({
      run: i + 1, model, validJson: !!out, rawRecs: raw.length, keptRecs: recs.length,
      claims, correct,
      urgentCovered: urgentRefs.filter((r) => kept.has(r)).length, urgentTotal: urgentRefs.length,
      highOnUrgent: recs.filter((r) => urgentRefs.includes(r.ref) && r.priority === 'high').length,
      refs: [...kept],
    });
    await sleep(5000); // stay under the free-tier rate limit
  }

  const jac = (a, b) => {
    const A = new Set(a), B = new Set(b);
    const u = new Set([...A, ...B]).size;
    return u ? [...A].filter((x) => B.has(x)).length / u : 1;
  };
  const answered = results.filter((r) => r.validJson);
  const overlaps = answered.slice(1).map((r) => jac(answered[0].refs, r.refs));

  console.table(results.map(({ refs, ...r }) => r));
  console.log('Runs answered:', answered.length, '/', N);
  console.log('Mean ref overlap vs first answered run:',
    (overlaps.reduce((a, b) => a + b, 0) / (overlaps.length || 1)).toFixed(2));
  console.log('Packet days_of_data:', packet.data_quality.days_of_data, '| simulated:', packet.data_quality.is_simulated);
  console.log('Recommendations saved to:', OUT_FILE);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });