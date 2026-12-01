import { describe, it, expect, beforeEach } from 'vitest';
import { api, auth, rows, count, msg, resetDatabase, seed } from '../helpers/db.mjs';
import { requireSrc } from '../helpers/native.mjs';

// Settings routes: system settings, the security status card, and per-branch receipt settings.
// Expectations come from settingsRoutes, settingsController, settingsModel, settingsValidators and settingsDefaults.

const { DEFAULT_SETTINGS } = requireSrc('constants/settingsDefaults');

let s;
beforeEach(async () => {
  await resetDatabase();
  s = await seed();
});

const owner = () => auth(s.tokens.owner);
const getSettings = () => api().get('/api/settings').set(owner());
const putSettings = (body) => api().put('/api/settings').set(owner()).send(body);
const stored = async () =>
  Object.fromEntries((await rows('SELECT setting_key, setting_value FROM system_settings')).map((r) => [r.setting_key, r.setting_value]));

const receiptUrl = (branchId) => `/api/branches/${branchId}/settings/receipt`;
const getReceipt = (branchId) => api().get(receiptUrl(branchId)).set(owner());
const putReceipt = (branchId, body) => api().put(receiptUrl(branchId)).set(owner()).send(body);
const receiptRow = async (branchId) => (await rows('SELECT * FROM receipt_settings WHERE branch_id = $1', [branchId]))[0];

describe('reading settings', () => {
  it('returns the built-in defaults when nothing has been saved', async () => {
    const res = await getSettings();
    expect(res.status).toBe(200);
    expect(res.body).toEqual(DEFAULT_SETTINGS);
    expect(Object.keys(res.body)).toHaveLength(7);
  });

  it('the defaults are the ones the workflow uses', async () => {
    const res = await getSettings();
    expect(res.body).toMatchObject({
      moving_average_window: '7',
      trend_threshold: '10',
      anomaly_threshold: '20',
      lead_time_days: '2',
      safety_stock_days: '1',
    });
  });

  it('a saved value replaces its default and the other settings stay at their defaults', async () => {
    await putSettings({ lead_time_days: 5 });
    const res = await getSettings();
    expect(res.body).toEqual({ ...DEFAULT_SETTINGS, lead_time_days: '5' });
  });
});

describe('saving settings', () => {
  it('saves one setting and returns all of them', async () => {
    const res = await putSettings({ moving_average_window: 14 });
    expect(res.status).toBe(200);
    expect(res.body.message).toBe('Settings updated');
    expect(res.body.settings).toEqual({ ...DEFAULT_SETTINGS, moving_average_window: '14' });
    expect(await stored()).toEqual({ moving_average_window: '14' });
  });

  it('saves several settings in one request', async () => {
    const res = await putSettings({ trend_threshold: 15, anomaly_threshold: 25, lead_time_days: 3, safety_stock_days: 2 });
    expect(res.status).toBe(200);
    expect(await stored()).toEqual({ trend_threshold: '15', anomaly_threshold: '25', lead_time_days: '3', safety_stock_days: '2' });
  });

  it('keeps numbers as text, including decimals', async () => {
    await putSettings({ trend_threshold: 12.5, low_stock_default_kg: 2.75 });
    expect(await stored()).toEqual({ trend_threshold: '12.5', low_stock_default_kg: '2.75' });
  });

  it('saving the same setting again changes it instead of adding a second row', async () => {
    await putSettings({ lead_time_days: 3 });
    await putSettings({ lead_time_days: 4 });
    expect(await count('system_settings')).toBe(1);
    expect((await stored()).lead_time_days).toBe('4');
  });

  it('a later save does not erase settings saved earlier', async () => {
    await putSettings({ lead_time_days: 3 });
    await putSettings({ safety_stock_days: 2 });
    expect(await stored()).toEqual({ lead_time_days: '3', safety_stock_days: '2' });
  });

  it('an empty request changes nothing', async () => {
    const res = await putSettings({});
    expect(res.status).toBe(200);
    expect(res.body.settings).toEqual(DEFAULT_SETTINGS);
    expect(await count('system_settings')).toBe(0);
  });

  it('refuses an unknown setting and names it', async () => {
    const res = await putSettings({ not_a_setting: 1 });
    expect(res.status).toBe(400);
    expect(msg(res)).toBe('Unknown setting key(s): not_a_setting');
    expect(await count('system_settings')).toBe(0);
  });

  it('names every unknown setting', async () => {
    const res = await putSettings({ foo: 1, bar: 2 });
    expect(res.status).toBe(400);
    expect(msg(res)).toBe('Unknown setting key(s): foo, bar');
  });

  it('saves nothing at all when one setting in the request is unknown', async () => {
    const res = await putSettings({ lead_time_days: 5, not_a_setting: 1 });
    expect(res.status).toBe(400);
    expect(await count('system_settings')).toBe(0);
  });

  it('saves nothing at all when one value in the request is out of range', async () => {
    const res = await putSettings({ lead_time_days: 5, safety_stock_days: 99 });
    expect(res.status).toBe(400);
    expect(await count('system_settings')).toBe(0);
  });

  it.each([
    ['moving_average_window', 0, 'moving_average_window must be 1-30'],
    ['moving_average_window', 31, 'moving_average_window must be 1-30'],
    ['moving_average_window', 1.5, 'moving_average_window must be 1-30'],
    ['moving_average_window', 'abc', 'moving_average_window must be 1-30'],
    ['trend_threshold', -1, 'trend_threshold must be 0-100'],
    ['trend_threshold', 101, 'trend_threshold must be 0-100'],
    ['trend_threshold', 'abc', 'trend_threshold must be 0-100'],
    ['anomaly_threshold', -0.5, 'anomaly_threshold must be 0-100'],
    ['anomaly_threshold', 100.5, 'anomaly_threshold must be 0-100'],
    ['low_stock_default_kg', -1, 'low_stock_default_kg must be 0 or more'],
    ['low_stock_default_pcs', -1, 'low_stock_default_pcs must be 0 or more'],
    ['lead_time_days', -1, 'lead_time_days must be 0-30'],
    ['lead_time_days', 31, 'lead_time_days must be 0-30'],
    ['lead_time_days', 1.5, 'lead_time_days must be 0-30'],
    ['safety_stock_days', -1, 'safety_stock_days must be 0-30'],
    ['safety_stock_days', 31, 'safety_stock_days must be 0-30'],
  ])('refuses %s = %j', async (key, value, text) => {
    const res = await putSettings({ [key]: value });
    expect(res.status).toBe(400);
    expect(msg(res)).toContain(text);
    expect(await count('system_settings')).toBe(0);
  });

  it.each([
    ['moving_average_window', 1],
    ['moving_average_window', 30],
    ['trend_threshold', 0],
    ['trend_threshold', 100],
    ['anomaly_threshold', 0],
    ['anomaly_threshold', 100],
    ['low_stock_default_kg', 0],
    ['low_stock_default_pcs', 0],
    ['lead_time_days', 0],
    ['lead_time_days', 30],
    ['safety_stock_days', 0],
    ['safety_stock_days', 30],
  ])('accepts the limit value %s = %j', async (key, value) => {
    const res = await putSettings({ [key]: value });
    expect(res.status).toBe(200);
    expect((await stored())[key]).toBe(String(value));
  });
});

describe('who can use settings', () => {
  it('only the owner can read or change them', async () => {
    for (const token of [s.tokens.cashierA, s.tokens.kitchenA]) {
      expect((await api().get('/api/settings').set(auth(token))).status).toBe(403);
      expect((await api().put('/api/settings').set(auth(token)).send({ lead_time_days: 9 })).status).toBe(403);
    }
    expect((await api().get('/api/settings')).status).toBe(401);
    expect((await api().put('/api/settings').send({ lead_time_days: 9 })).status).toBe(401);
    expect(await count('system_settings')).toBe(0);
  });
});

describe('security status card', () => {
  it('lists the four checks, each with a label, a value and an ok flag', async () => {
    const res = await api().get('/api/settings/security-status').set(owner());
    expect(res.status).toBe(200);
    expect(res.body.map((r) => r.key)).toEqual(['password_hashing', 'authentication', 'database_backups', 'transport_security']);
    for (const row of res.body) {
      expect(typeof row.label).toBe('string');
      expect(typeof row.value).toBe('string');
      expect(typeof row.ok).toBe('boolean');
    }
  });

  it('reports HTTPS as not active outside production', async () => {
    const res = await api().get('/api/settings/security-status').set(owner());
    const https = res.body.find((r) => r.key === 'transport_security');
    expect(https.ok).toBe(false);
    expect(https.value).toBe('Inactive (dev mode)');
  });

  it('is for the owner only', async () => {
    expect((await api().get('/api/settings/security-status').set(auth(s.tokens.cashierA))).status).toBe(403);
    expect((await api().get('/api/settings/security-status').set(auth(s.tokens.kitchenA))).status).toBe(403);
    expect((await api().get('/api/settings/security-status')).status).toBe(401);
  });
});

describe('receipt settings', () => {
  it('a branch with nothing saved returns empty values, not an error', async () => {
    const res = await getReceipt(s.branchA);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ branch_id: s.branchA, business_name: null, footer_message: null });
    expect(await count('receipt_settings')).toBe(0);
  });

  it('saves a business name and a footer for a branch', async () => {
    const res = await putReceipt(s.branchA, { business_name: 'Filipee Antipolo', footer_message: 'Salamat po!' });
    expect(res.status).toBe(200);
    expect(res.body.message).toBe('Receipt settings updated');
    expect(res.body.settings).toMatchObject({ branch_id: s.branchA, business_name: 'Filipee Antipolo', footer_message: 'Salamat po!' });

    const read = await getReceipt(s.branchA);
    expect(read.body).toMatchObject({ business_name: 'Filipee Antipolo', footer_message: 'Salamat po!' });
    expect(await receiptRow(s.branchA)).toMatchObject({ business_name: 'Filipee Antipolo', footer_message: 'Salamat po!' });
  });

  it('a second save that sends only the footer keeps the business name', async () => {
    await putReceipt(s.branchA, { business_name: 'Filipee Antipolo', footer_message: 'Salamat po!' });
    const res = await putReceipt(s.branchA, { footer_message: 'Come again!' });
    expect(res.status).toBe(200);
    expect(res.body.settings).toMatchObject({ business_name: 'Filipee Antipolo', footer_message: 'Come again!' });
  });

  it('a second save that sends only the business name keeps the footer', async () => {
    await putReceipt(s.branchA, { business_name: 'Filipee Antipolo', footer_message: 'Salamat po!' });
    const res = await putReceipt(s.branchA, { business_name: 'Filipee Main' });
    expect(res.status).toBe(200);
    expect(res.body.settings).toMatchObject({ business_name: 'Filipee Main', footer_message: 'Salamat po!' });
  });

  it('an empty footer clears the footer', async () => {
    await putReceipt(s.branchA, { business_name: 'Filipee Antipolo', footer_message: 'Salamat po!' });
    const res = await putReceipt(s.branchA, { footer_message: '' });
    expect(res.status).toBe(200);
    expect(res.body.settings.footer_message).toBe('');
    expect(res.body.settings.business_name).toBe('Filipee Antipolo');
  });

  it('keeps one row per branch however many times it is saved', async () => {
    await putReceipt(s.branchA, { business_name: 'One' });
    await putReceipt(s.branchA, { business_name: 'Two' });
    await putReceipt(s.branchA, { footer_message: 'Three' });
    expect(await count('receipt_settings', 'branch_id = $1', [s.branchA])).toBe(1);
  });

  it('settings of one branch never touch the other branch', async () => {
    await putReceipt(s.branchA, { business_name: 'Antipolo Shop', footer_message: 'A footer' });
    await putReceipt(s.branchB, { business_name: 'Cubao Shop' });

    expect((await getReceipt(s.branchA)).body).toMatchObject({ business_name: 'Antipolo Shop', footer_message: 'A footer' });
    expect((await getReceipt(s.branchB)).body).toMatchObject({ business_name: 'Cubao Shop', footer_message: null });
  });

  it.each([
    ['an empty business name', { business_name: '' }],
    ['a business name that is not text', { business_name: 123 }],
    ['a footer that is not text', { footer_message: 123 }],
  ])('refuses %s', async (_name, body) => {
    const res = await putReceipt(s.branchA, body);
    expect(res.status).toBe(400);
    expect(await count('receipt_settings')).toBe(0);
  });

  it('answers 404 for a branch that does not exist', async () => {
    const get = await getReceipt(9999);
    expect(get.status).toBe(404);
    expect(msg(get)).toBe('Branch not found');

    const put = await putReceipt(9999, { business_name: 'Ghost' });
    expect(put.status).toBe(404);
    expect(msg(put)).toBe('Branch not found');
    expect(await count('receipt_settings')).toBe(0);
  });

  it('only the owner can read or change them', async () => {
    for (const token of [s.tokens.cashierA, s.tokens.kitchenA]) {
      expect((await api().get(receiptUrl(s.branchA)).set(auth(token))).status).toBe(403);
      expect((await api().put(receiptUrl(s.branchA)).set(auth(token)).send({ business_name: 'Hacked' })).status).toBe(403);
    }
    expect((await api().get(receiptUrl(s.branchA))).status).toBe(401);
    expect((await api().put(receiptUrl(s.branchA)).send({ business_name: 'Hacked' })).status).toBe(401);
    expect(await count('receipt_settings')).toBe(0);
  });
});

describe('known gaps: each fails until the matching fix is applied', () => {
  it('refuses a business name that is only spaces', async () => {
    const res = await putReceipt(s.branchA, { business_name: '   ' });
    expect(res.status).toBe(400);
    expect(await count('receipt_settings')).toBe(0);
  });

  it.each(['abc', '1.5', '3000000000'])('GET receipt settings with branch id %s answers 400 or 404, never a server error', async (id) => {
    const res = await getReceipt(id);
    expect([400, 404]).toContain(res.status);
  });

  it.each(['abc', '1.5', '3000000000'])('PUT receipt settings with branch id %s answers 400 or 404, never a server error', async (id) => {
    const res = await putReceipt(id, { business_name: 'X' });
    expect([400, 404]).toContain(res.status);
  });
});