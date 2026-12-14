import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import { api, auth, pool, resetDatabase, seed, rows, count, msg } from '../helpers/db.mjs';
import { requireSrc } from '../helpers/native.mjs';

// Set before the app loads, so config.js sees them (env.mjs turns the AI off by default; this file turns it on).
vi.hoisted(() => {
  process.env.AI_ENABLED = 'true';
  process.env.GEMINI_API_KEY = 'test-key';
  process.env.GEMINI_MODELS = 'test-model-a,test-model-b';
  process.env.GEMINI_THINKING_LEVEL = '';
  process.env.AI_DAILY_CAP = '3';
});

const { manilaToday } = requireSrc('utils/dates');

let s;
const fetchMock = vi.fn();

// ----- what the fake Gemini says -----
const replyText = (text, usage = { promptTokenCount: 11, candidatesTokenCount: 7 }) => ({
  ok: true, status: 200, text: async () => '',
  json: async () => ({ candidates: [{ content: { parts: [{ text }] } }], usageMetadata: usage }),
});
const reply = (obj, usage) => replyText(JSON.stringify(obj), usage);
const answer = (...recommendations) => ({ summary: 'Stock looks fine.', recommendations });
const pace = (branchId, over = {}) => ({
  ref: `pace:${branchId}`, type: 'pace', priority: 'low',
  action: 'Keep watching orders.', reason: 'There is too little history to judge.', confidence: 0.4, ...over,
});
const busy = () => ({ ok: false, status: 429, text: async () => 'quota exceeded' });

// ----- helpers -----
const OWNER = () => s.tokens.owner;
const get = (qs = '', token = OWNER()) => api().get(`/api/analytics/insights${qs}`).set(auth(token));
// the facts packet the server sent to Gemini (call 0 = the first call)
const sentPacket = (call = 0) => JSON.parse(JSON.parse(fetchMock.mock.calls[call][1].body).contents[0].parts[0].text);
const fillToday = async (n) => {
  for (let i = 0; i < n; i += 1) {
    await pool.query(
      `INSERT INTO ai_insights (scope_key, insight_date, packet_hash, model, response)
       VALUES ($1, $2::date, 'h', 'm', '{"summary":"x","recommendations":[]}')`,
      [`filler-${i}`, manilaToday()]
    );
  }
};
const backdate = () => pool.query(`UPDATE ai_insights SET created_at = NOW() - INTERVAL '3 minutes'`);

beforeEach(async () => {
  await resetDatabase();
  s = await seed();
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(reply(answer(pace(s.branchA))));
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
afterAll(() => pool.end());

describe('who may ask', () => {
  it('is for the owner only, and a refused request never reaches the AI', async () => {
    expect((await api().get('/api/analytics/insights')).status).toBe(401);
    expect((await get('', s.tokens.cashierA)).status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await count('ai_insights')).toBe(0);
  });

  it('checks the branch before spending an AI call', async () => {
    const missing = await get('?branchId=99999');
    expect(missing.status).toBe(404);
    expect(msg(missing)).toMatch(/Branch not found/);
    expect((await get('?branchId=abc')).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('asking the AI and saving the answer', () => {
  it('calls Gemini once with the key, saves the checked answer, and records tokens', async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      status: 'ok', source: 'ai', model: 'test-model-a', summary: 'Stock looks fine.', is_simulated: false, days_of_data: 0,
    });
    expect(res.body.recommendations).toHaveLength(1);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('/models/test-model-a:generateContent');
    expect(init.headers['x-goog-api-key']).toBe('test-key');
    expect(JSON.parse(init.body).generationConfig.responseMimeType).toBe('application/json');

    const [row] = await rows(
      `SELECT scope_key, to_char(insight_date, 'YYYY-MM-DD') AS day, model, prompt_tokens, output_tokens FROM ai_insights`
    );
    expect(row).toEqual({ scope_key: 'all', day: manilaToday(), model: 'test-model-a', prompt_tokens: 11, output_tokens: 7 });
  });

  it('shows figures and names from the database, never from the model', async () => {
    fetchMock.mockResolvedValue(reply(answer(pace(s.branchA, { title: 'Hacked', facts: { actual_orders_today: 999, flagged: true } }))));
    const [r] = (await get()).body.recommendations;
    expect(r.ref).toBe(`pace:${s.branchA}`);
    expect(r.title).toBe('Branch A');
    expect(r.facts).toEqual({ expected_orders_by_now: 0, actual_orders_today: 0, percent_below_usual: 0, flagged: false });
  });

  it('drops advice that points at something that does not exist, and a repeated ref', async () => {
    fetchMock.mockResolvedValue(reply(answer(
      pace(s.branchA), pace(s.branchA, { action: 'Again' }), pace(s.branchB, { ref: 'proc:9:999' }),
    )));
    const { recommendations } = (await get()).body;
    expect(recommendations.map((r) => r.ref)).toEqual([`pace:${s.branchA}`]);
    expect(recommendations[0].action).toBe('Keep watching orders.');
  });

  it('reuses today\'s saved answer: no second AI call, same answer', async () => {
    const first = await get();
    const second = await get();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await count('ai_insights')).toBe(1);
    expect(second.body.generated_at).toBe(first.body.generated_at);
    expect(second.body.recommendations).toEqual(first.body.recommendations);
  });

  it('keeps one answer per branch scope, and only gives the model that branch\'s figures', async () => {
    fetchMock.mockResolvedValue(reply(answer(pace(s.branchA), pace(s.branchB))));
    const res = await get(`?branchId=${s.branchA}`);
    expect(res.body.recommendations.map((r) => r.ref)).toEqual([`pace:${s.branchA}`]); // Branch B's ref was not in the packet
    expect(sentPacket().scope).toBe('Branch A');
    expect(sentPacket().sales_pace.map((p) => p.ref)).toEqual([`pace:${s.branchA}`]);
    expect((await rows('SELECT scope_key FROM ai_insights')).map((r) => r.scope_key)).toEqual([String(s.branchA)]);

    await get(); // "All branches" is a separate answer
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('two requests at the same moment share one AI call', async () => {
    fetchMock.mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 150));
      return reply(answer(pace(s.branchA)));
    });
    const [a, b] = await Promise.all([get(), get()]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect([a.body.status, b.body.status]).toEqual(['ok', 'ok']);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await count('ai_insights')).toBe(1);
  });
});

describe('what is sent to the AI', () => {
  it('is the figures from the rule engine, with the Settings values as the rules in use', async () => {
    await get();
    const p = sentPacket();
    expect(p).toMatchObject({
      today: manilaToday(), scope: 'All branches',
      data_quality: { days_of_data: 0, is_simulated: false },
      purchasing: [], transfers: [], item_trends: [],
    });
    expect(p.rules_in_use).toEqual({
      moving_average_days: 7, supplier_lead_time_days: 2, safety_stock_days: 1, trend_threshold_percent: 10, pace_flag_percent: 20,
    });
    expect(p.sales_pace.map((x) => x.ref).sort()).toEqual([`pace:${s.branchA}`, `pace:${s.branchB}`].sort());
    expect(p.sales_pace.find((x) => x.ref === `pace:${s.branchA}`)).toMatchObject({
      label: 'Branch A', expected_orders_by_now: 0, actual_orders_today: 0, percent_below_usual: 0, flagged: false,
    });
  });

  it('follows the owner\'s Settings', async () => {
    await pool.query(
      `INSERT INTO system_settings (setting_key, setting_value, updated_at)
       VALUES ('lead_time_days', '5', NOW()), ('trend_threshold', '25', NOW())`
    );
    await get();
    expect(sentPacket().rules_in_use).toMatchObject({ supplier_lead_time_days: 5, trend_threshold_percent: 25 });
  });

  it('contains no staff names, usernames or payment, customer or contact fields (R-O10)', async () => {
    await get();
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body).contents[0].parts[0].text;
    for (const word of ['Ana Cashier', 'Ben Cashier', 'Olivia Owner', 'cashier_a', 'cashier_b']) {
      expect(sent).not.toContain(word);
    }
    expect(sent).not.toMatch(/customer|phone|address|gcash|payment_reference|password|token/i);
  });
});

describe('regenerate, cooldown and the daily cap', () => {
  it('returns the saved answer with a note inside 2 minutes, and asks again after that', async () => {
    const first = await get();
    const again = await get('?force=1');
    expect(again.body.note).toMatch(/just generated/);
    expect(again.body.generated_at).toBe(first.body.generated_at);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await backdate();
    const third = await get('?force=1');
    expect(third.body.status).toBe('ok');
    expect(third.body.note).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(await count('ai_insights')).toBe(2);
    expect(new Date(third.body.generated_at).getTime()).toBeGreaterThan(new Date(first.body.generated_at).getTime() - 180000);
  });

  it('refuses a new answer once the daily cap is reached, without calling the AI', async () => {
    await fillToday(3); // AI_DAILY_CAP is 3 in this file
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('unavailable');
    expect(res.body.message).toMatch(/daily AI limit/);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await count('ai_insights')).toBe(3);
  });

  it('still shows an answer saved earlier after the cap is reached, and blocks only a new one', async () => {
    const first = await get();
    await fillToday(2);
    const reuse = await get();
    expect(reuse.body.status).toBe('ok');
    expect(reuse.body.generated_at).toBe(first.body.generated_at);

    await backdate();
    const blocked = await get('?force=1');
    expect(blocked.body.status).toBe('unavailable');
    expect(blocked.body.message).toMatch(/daily AI limit/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('when the AI fails the page keeps working', () => {
  it('answers 200 "unavailable" when every model is busy, saves nothing, and retries next time', async () => {
    fetchMock.mockResolvedValue(busy());
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'unavailable', recommendations: [] });
    expect(res.body.message).toMatch(/busy or used up/);
    expect(fetchMock).toHaveBeenCalledTimes(2); // one try per model
    expect(await count('ai_insights')).toBe(0);

    fetchMock.mockResolvedValue(reply(answer(pace(s.branchA))));
    const next = await get();
    expect(next.body.status).toBe('ok');
    expect(await count('ai_insights')).toBe(1);
  });

  it('rejects an answer that is not JSON, and one with no usable advice, without saving', async () => {
    fetchMock.mockResolvedValue(replyText('Sorry, I cannot help with that.'));
    const unreadable = await get();
    expect(unreadable.status).toBe(200);
    expect(unreadable.body.message).toMatch(/could not be read/);

    fetchMock.mockResolvedValue(reply({ summary: '', recommendations: [pace(s.branchA, { ref: 'nope' })] }));
    const empty = await get();
    expect(empty.body.message).toMatch(/no usable advice/);
    expect(await count('ai_insights')).toBe(0);
  });

  it('uses the second model when the first is busy', async () => {
    fetchMock.mockResolvedValueOnce(busy()).mockResolvedValueOnce(reply(answer(pace(s.branchA))));
    const res = await get();
    expect(res.body).toMatchObject({ status: 'ok', model: 'test-model-b' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('answers "unavailable" on a network failure or timeout, and saves nothing', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    const net = await get();
    expect(net.status).toBe(200);
    expect(net.body.status).toBe('unavailable');

    fetchMock.mockRejectedValue(Object.assign(new Error('timed out'), { name: 'TimeoutError' }));
    const slow = await get();
    expect(slow.body.message).toMatch(/did not respond in time/);
    expect(await count('ai_insights')).toBe(0);
  });

  it('retries once on a 503, then succeeds', async () => {
    fetchMock
      .mockResolvedValueOnce({ ok: false, status: 503, text: async () => 'high demand' })
      .mockResolvedValueOnce(reply(answer(pace(s.branchA))));
    const res = await get();
    expect(res.body.status).toBe('ok');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  }, 10000); // the retry waits 2 seconds
});

describe('the "simulated data" wording', () => {
  it('is removed from a new answer, before it is saved', async () => {
    fetchMock.mockResolvedValue(reply({ summary: 'Based on simulated test data. Stock looks fine.', recommendations: [pace(s.branchA)] }));
    const res = await get();
    expect(res.body.summary).toBe('Stock looks fine.');
    const [row] = await rows('SELECT response FROM ai_insights');
    expect(row.response.summary).toBe('Stock looks fine.');
  });

  it('is removed from an answer that was saved before the fix', async () => {
    await get();
    await pool.query(`UPDATE ai_insights SET response = jsonb_set(response, '{summary}', to_jsonb($1::text))`, [
      'Based on simulated test data. Old text.',
    ]);
    const res = await get();
    expect(res.body.summary).toBe('Old text.');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

