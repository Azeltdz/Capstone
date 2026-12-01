import bcrypt from 'bcrypt';
import request from 'supertest';
import { requireApp, requireSrc } from './native.mjs';

export const pool = requireSrc('config/db');
const { clearUserCache } = requireSrc('middleware/authMiddleware');
const generateToken = requireSrc('utils/generateToken');
const app = requireApp();

export { clearUserCache };
export const PASSWORD = 'secret123';
export const api = () => request(app);
export const auth = (token) => ({ Authorization: `Bearer ${token}` });
export const tokenFor = (user) => generateToken(user);

const one = async (sql, params = []) => (await pool.query(sql, params)).rows[0];
export const rows = async (sql, params = []) => (await pool.query(sql, params)).rows;
export const count = async (table, where = 'TRUE', params = []) =>
  Number((await one(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`, params)).n);

// The message a failed request carries: either { message } or express-validator's { errors: [...] }.
export const msg = (res) => res.body?.message ?? (res.body?.errors ?? []).map((e) => e.msg).join(' | ');

export async function resetDatabase() {
  // container_sizes is reference data and is kept.
  await pool.query(`
    TRUNCATE inventory_movements, transaction_inventory_deductions, transaction_containers, delivery_details,
              transaction_items, transactions, expenses, stock_transfers, ai_forecasts, ai_insights, receipt_settings,
              system_settings, inventory, bill_of_materials, menu_items, ingredients, tables, users, branches
    RESTART IDENTITY CASCADE`);
  clearUserCache(); // ids restart from 1, so a remembered user from the last test would be wrong
}

// The three container sizes the restaurant sells, all active (a test may switch one off).
export const ensureContainers = () =>
  pool.query(`
    INSERT INTO container_sizes (code, label, price, is_active, sort_order) VALUES
      ('RE750','Ra750',10,true,1), ('RE500','Ra500',10,true,2), ('RE1600','Ra1600',15,true,3)
    ON CONFLICT (code) DO UPDATE
      SET label = EXCLUDED.label, price = EXCLUDED.price, is_active = true, sort_order = EXCLUDED.sort_order`);

// A small restaurant: two branches, five accounts (an owner, a cashier and a kitchen account in each branch,
// except the owner), and a few recipes. staff.test.mjs counts these accounts (SEEDED_USERS = 5).
export async function seed() {
  await ensureContainers();
  const hash = bcrypt.hashSync(PASSWORD, 4); // cheap hash, tests only
  const id = async (sql, params) => Object.values(await one(sql, params))[0];

  const branchA = await id(`INSERT INTO branches (branch_name, location) VALUES ('Branch A', 'Antipolo') RETURNING branch_id`);
  const branchB = await id(`INSERT INTO branches (branch_name, location) VALUES ('Branch B', 'Cubao') RETURNING branch_id`);

  const user = (name, full, role, branch) =>
    id(
      `INSERT INTO users (branch_id, full_name, user_name, password, role) VALUES ($1, $2, $3, $4, $5) RETURNING user_id`,
      [branch, full, name, hash, role]
    );
  const owner = await user('owner', 'Olivia Owner', 'owner', null);
  const cashierA = await user('cashier_a', 'Ana Cashier', 'cashier', branchA);
  const cashierB = await user('cashier_b', 'Ben Cashier', 'cashier', branchB);
  const kitchenA = await user('kitchen_a', 'Karl Kitchen', 'kitchen', branchA);
  const kitchenB = await user('kitchen_b', 'Kara Kitchen', 'kitchen', branchB);

  const ing = (name, unit, cost) =>
    id(`INSERT INTO ingredients (ingredient_name, unit, unit_cost) VALUES ($1, $2, $3) RETURNING ingredient_id`, [name, unit, cost]);
  const chicken = await ing('Chicken Thigh', 'kg', 180);
  const soy = await ing('Soy Sauce', 'L', 90);
  const salt = await ing('Salt', 'g', 0.1);

  const item = (name, price, available = true) =>
    id(`INSERT INTO menu_items (item_name, category, selling_price, is_available) VALUES ($1, 'Main', $2, $3) RETURNING item_id`, [name, price, available]);
  const adobo = await item('Chicken Adobo', 149);
  const tea = await item('Iced Tea', 45); // no recipe
  const hidden = await item('Hidden Special', 99, false);
  const sample = await item('Sample Dish', 280); // no recipe; the 280 peso example from the workflow document

  await pool.query(
    `INSERT INTO bill_of_materials (item_id, ingredient_id, quantity_per_unit, unit) VALUES ($1, $2, 0.25, 'kg'), ($1, $3, 0.03, 'L')`,
    [adobo, chicken, soy]
  );

  const stock = (branch, ingredient, qty, reorder) =>
    id(
      `INSERT INTO inventory (branch_id, ingredient_id, quantity_on_hand, reorder_threshold) VALUES ($1, $2, $3, $4) RETURNING inventory_id`,
      [branch, ingredient, qty, reorder]
    );
  const inv = {
    chickenA: await stock(branchA, chicken, 5, 2),
    soyA: await stock(branchA, soy, 2, 0.5),
    saltA: await stock(branchA, salt, 1000, 200),
    chickenB: await stock(branchB, chicken, 5, 2),
    soyB: await stock(branchB, soy, 2, 0.5),
  };
  await pool.query(
    `INSERT INTO inventory_movements (inventory_id, movement_type, quantity_delta, quantity_after, reason)
      SELECT inventory_id, 'opening', quantity_on_hand, quantity_on_hand, 'seed' FROM inventory`
  );

  const tableIds = {};
  for (const [branch, label, numbers] of [[branchA, 'A', [1, 2, 3]], [branchB, 'B', [1, 2]]]) {
    for (const n of numbers) {
      tableIds[`${label}${n}`] = await id(
        `INSERT INTO tables (branch_id, table_number, guest_capacity) VALUES ($1, $2, 4) RETURNING table_id`, [branch, n]
      );
    }
  }
  await pool.query(`UPDATE branches b SET table_count = (SELECT COUNT(*) FROM tables t WHERE t.branch_id = b.branch_id)`);

  const tokens = {
    owner: tokenFor({ user_id: owner, role: 'owner', branch_id: null }),
    cashierA: tokenFor({ user_id: cashierA, role: 'cashier', branch_id: branchA }),
    cashierB: tokenFor({ user_id: cashierB, role: 'cashier', branch_id: branchB }),
    kitchenA: tokenFor({ user_id: kitchenA, role: 'kitchen', branch_id: branchA }),
    kitchenB: tokenFor({ user_id: kitchenB, role: 'kitchen', branch_id: branchB }),
  };

  return {
    branchA, branchB, users: { owner, cashierA, cashierB, kitchenA, kitchenB }, tokens,
    items: { adobo, tea, hidden, sample }, ingredients: { chicken, soy, salt }, inv, tables: tableIds,
  };
}

// An EXTRA kitchen account in one branch, on top of the seeded kitchen_a and kitchen_b.
// The default username differs from the seeded ones because users.user_name is unique.
export async function addKitchen(branchId, name = 'kitchen_extra', full = 'Kai Kitchen') {
  const hash = bcrypt.hashSync(PASSWORD, 4);
  const { user_id } = await one(
    `INSERT INTO users (branch_id, full_name, user_name, password, role)
      VALUES ($1, $2, $3, $4, 'kitchen') RETURNING user_id`,
    [branchId, full, name, hash]
  );
  return { user_id, token: tokenFor({ user_id, role: 'kitchen', branch_id: branchId }) };
}

// Change stock the way a real stock count would, so the ledger still adds up.
export async function setStock(inventoryId, qty) {
  const { quantity_on_hand } = await one('SELECT quantity_on_hand FROM inventory WHERE inventory_id = $1', [inventoryId]);
  await pool.query('UPDATE inventory SET quantity_on_hand = $2 WHERE inventory_id = $1', [inventoryId, qty]);
  await pool.query(
    `INSERT INTO inventory_movements (inventory_id, movement_type, quantity_delta, quantity_after, reason)
     VALUES ($1, 'adjustment', $2::numeric - $3::numeric, $2::numeric, 'test setup')`,
    [inventoryId, qty, Number(quantity_on_hand)]
  );
}

export const stockOf = async (inventoryId) =>
  Number((await one('SELECT quantity_on_hand FROM inventory WHERE inventory_id = $1', [inventoryId])).quantity_on_hand);

// Every stock record's live quantity must equal the sum of its ledger. Must always be empty.
export const ledgerMismatches = () =>
  rows(`
    SELECT inv.inventory_id, inv.quantity_on_hand, COALESCE(SUM(m.quantity_delta), 0) AS ledger
    FROM inventory inv LEFT JOIN inventory_movements m USING (inventory_id)
    GROUP BY inv.inventory_id, inv.quantity_on_hand
    HAVING inv.quantity_on_hand <> COALESCE(SUM(m.quantity_delta), 0)`);

export const tableStatus = async (tableId) =>
  (await one('SELECT status FROM tables WHERE table_id = $1', [tableId])).status;

// The current Manila clock time as HH:MM, moved by some minutes (negative = earlier).
export const manilaTime = (offsetMinutes = 0) => {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Manila', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(Date.now() + offsetMinutes * 60000));
  const get = (type) => parts.find((p) => p.type === type).value;
  return `${get('hour')}:${get('minute')}`;
};

// Sets a branch's opening hours (pass null, null for no limit) and clears the remembered users.
export async function setHours(branchId, opens, closes) {
  await pool.query('UPDATE branches SET opens_at = $2::time, closes_at = $3::time WHERE branch_id = $1', [
    branchId, opens, closes,
  ]);
  clearUserCache();
}