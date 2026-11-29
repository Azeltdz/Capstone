process.env.NODE_ENV = 'test';
const pool = require('./src/config/db');

const t = async (label, sql, params) => {
  const s = Date.now();
  try { const r = await pool.query(sql, params); console.log(label, 'ok', Date.now() - s, 'ms', r.rowCount, 'rows'); }
  catch (e) { console.log(label, 'FAILED', Date.now() - s, 'ms', e.message); }
};

(async () => {
  const base = `SELECT inv.branch_id, inv.ingredient_id, ing.ingredient_name, ing.unit, inv.quantity_on_hand
    FROM inventory inv
    JOIN ingredients ing ON ing.ingredient_id = inv.ingredient_id
    JOIN branches b ON b.branch_id = inv.branch_id AND b.is_active = true`;
  await t('join, no parameter', base);
  await t('join, null parameter', `${base} WHERE ($1::int IS NULL OR inv.branch_id = $1)`, [null]);
  await t('join, branch 2', `${base} WHERE ($1::int IS NULL OR inv.branch_id = $1)`, [2]);
  await t('waiting locks', `SELECT l.pid, l.mode, c.relname FROM pg_locks l JOIN pg_class c ON c.oid = l.relation
    WHERE NOT l.granted AND c.relname IN ('inventory','ingredients','branches')`);
  process.exit(0);
})();