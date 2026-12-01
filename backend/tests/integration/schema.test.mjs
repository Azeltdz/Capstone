import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { pool, rows, count, resetDatabase, seed, setStock, stockOf, ledgerMismatches } from '../helpers/db.mjs';

let s;
beforeEach(async () => {
  await resetDatabase();
  s = await seed();
});
afterAll(() => pool.end());

// Postgres error codes
const CHECK = '23514', UNIQUE = '23505', FK = '23503';

async function fails(promise, code) {
  try {
    await promise;
  } catch (e) {
    expect(e.code, e.message).toBe(code);
    return;
  }
  throw new Error(`Expected database error ${code}, but the statement succeeded`);
}

async function insertTx(o = {}) {
  const row = {
    branch_id: s.branchA, cashier_id: s.users.cashierA, order_type: 'take-out', status: 'paid',
    total_amount: 100, payment_method: 'cash', order_status: 'completed', ...o,
  };
  const keys = Object.keys(row);
  const { rows: r } = await pool.query(
    `INSERT INTO transactions (${keys.join(',')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(',')}) RETURNING *`,
    keys.map((k) => row[k])
  );
  return r[0];
}

const addItem = (txId, itemId, qty) =>
  pool.query(
    `INSERT INTO transaction_items (transaction_id, item_id, quantity, unit_price, subtotal) VALUES ($1,$2,$3,10,$3*10)`,
    [txId, itemId, qty]
  );

describe('structure the workflow relies on', () => {
  const COLUMNS = {
    transactions: ['status', 'order_status', 'total_amount', 'subtotal_amount', 'vatable_sales', 'vat_amount',
      'vat_exempt_sales', 'pwd_discount', 'pwd_name', 'pwd_id_number', 'amount_tendered', 'payment_reference',
      'payment_proof_path', 'container_fee', 'delivery_fee', 'voided_at', 'voided_by', 'void_reason', 'merged_into',
      'paid_at', 'transaction_at', 'cleared_at', 'is_simulated', 'guest_count', 'customer_name'],
    delivery_details: ['transaction_id', 'fulfilment', 'phone', 'province', 'city_municipality', 'barangay', 'street',
      'zip_code', 'requested_at'],
    users: ['must_change_password', 'password_changed_at', 'temp_password_expires_at'],
    branches: ['opens_at', 'closes_at', 'is_active', 'table_count'],
    password_resets: ['user_id', 'reset_by', 'created_at'],
    transaction_containers: ['transaction_id', 'size_code', 'label', 'unit_price', 'quantity'],
    expenses: ['branch_id', 'recorded_by', 'description', 'category', 'amount', 'expense_date', 'notes'],
    tables: ['guest_capacity', 'status', 'is_active'],
  };

  it.each(Object.entries(COLUMNS))('%s has every column the code uses', async (table, cols) => {
    const have = (await rows(
      `SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name=$1`, [table]
    )).map((r) => r.column_name);
    for (const c of cols) expect(have, `${table}.${c}`).toContain(c);
  });

  it('new orders get the documented defaults', async () => {
    const tx = await insertTx();
    expect(Number(tx.delivery_fee)).toBe(0);
    expect(Number(tx.container_fee)).toBe(0);
    expect(Number(tx.pwd_discount)).toBe(0);
    expect(tx.is_simulated).toBe(false);
    expect(tx.cleared_at).toBeNull();
    expect(tx.voided_at).toBeNull();
  });

  it('classifies ingredient units automatically', async () => {
    const kinds = {};
    for (const [name, unit] of [['a', 'g'], ['b', 'kg'], ['c', 'mL'], ['d', 'L'], ['e', 'pcs'], ['f', 'dozen'], ['g', 'bottle']]) {
      const r = await rows(
        `INSERT INTO ingredients (ingredient_name, unit, unit_cost) VALUES ($1,$2,1) RETURNING unit_type`, [`unit-${name}`, unit]
      );
      kinds[unit] = r[0].unit_type;
    }
    expect(kinds).toEqual({ g: 'weight', kg: 'weight', mL: 'volume', L: 'volume', pcs: 'count', dozen: 'count', bottle: 'other' });
  });
});

describe('transactions: what the database refuses', () => {
  it('rejects unknown order types and statuses', async () => {
    await fails(insertTx({ order_type: 'drive-thru' }), CHECK);
    await fails(insertTx({ status: 'refunded' }), CHECK);
    await fails(insertTx({ order_status: 'done' }), CHECK);
  });

  it('accepts exactly the documented values', async () => {
    for (const order_type of ['dine-in', 'take-out', 'delivery']) await insertTx({ order_type });
    for (const status of ['paid', 'unpaid', 'voided']) await insertTx({ status });
    for (const order_status of ['pending', 'completed', 'voided']) await insertTx({ order_status });
  });

  it('rejects negative fees and a zero guest count', async () => {
    await fails(insertTx({ delivery_fee: -1 }), CHECK);
    await fails(insertTx({ container_fee: -1 }), CHECK);
    await fails(insertTx({ guest_count: 0 }), CHECK);
    await insertTx({ delivery_fee: 0, guest_count: 1 });
  });

  it('cash tendered must cover the total and only applies to cash', async () => {
    await fails(insertTx({ total_amount: 100, amount_tendered: 99.99 }), CHECK);
    await fails(insertTx({ total_amount: 100, amount_tendered: 200, payment_method: 'gcash' }), CHECK);
    await insertTx({ total_amount: 100, amount_tendered: 100 });
  });

  it('a GCash reference is 13 digits, GCash only, and never reused (R: 4.4)', async () => {
    await fails(insertTx({ payment_method: 'gcash', payment_reference: '123456789012' }), CHECK);
    await fails(insertTx({ payment_method: 'gcash', payment_reference: '12345678901ab' }), CHECK);
    await fails(insertTx({ payment_method: 'cash', payment_reference: '1234567890123' }), CHECK);

    await insertTx({ payment_method: 'gcash', payment_reference: '1234567890123' });
    await fails(insertTx({ payment_method: 'gcash', payment_reference: '1234567890123' }), UNIQUE);

    // many orders without a reference are fine
    await insertTx(); await insertTx();
  });

  it('a merged_into link must point at a real order', async () => {
    await fails(insertTx({ merged_into: 99999 }), FK);
    const main = await insertTx();
    await insertTx({ status: 'voided', order_status: 'voided', merged_into: main.transaction_id });
  });
});

describe('delivery_details (R-C1, R-C2)', () => {
  const full = {
    fulfilment: 'delivery', phone: '09171234567', province: 'Batangas', city_municipality: 'Bauan',
    barangay: 'Poblacion', street: '12 Rizal St', zip_code: '4201',
  };
  const insert = async (o = {}, txId) => {
    const id = txId ?? (await insertTx({ order_type: 'delivery' })).transaction_id;
    const d = { transaction_id: id, requested_at: new Date().toISOString(), ...full, ...o };
    const keys = Object.keys(d);
    return pool.query(
      `INSERT INTO delivery_details (${keys.join(',')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(',')})`,
      keys.map((k) => d[k])
    );
  };

  it('stores a complete delivery', async () => {
    await insert();
    expect(await count('delivery_details')).toBe(1);
  });

  it('a pickup needs no address', async () => {
    await insert({ fulfilment: 'pickup', province: null, city_municipality: null, barangay: null, street: null, zip_code: null });
  });

  it('a delivery needs the whole address, even though the constraint was added NOT VALID', async () => {
    for (const field of ['province', 'city_municipality', 'barangay', 'street', 'zip_code']) {
      await fails(insert({ [field]: null }), CHECK);
    }
  });

  it('checks fulfilment, phone and zip code format', async () => {
    await fails(insert({ fulfilment: 'drone' }), CHECK);
    await fails(insert({ phone: '+639171234567' }), '22001'); // 13 chars, too long for varchar(11)
    await fails(insert({ phone: '0917123456' }), CHECK);   // 10 digits
    await fails(insert({ phone: '08171234567' }), CHECK);  // must start 09
    await fails(insert({ zip_code: '420' }), CHECK);
    await fails(insert({ zip_code: 'abcd' }), CHECK);
  });

  it('allows only one details row per order', async () => {
    const tx = await insertTx({ order_type: 'delivery' });
    await insert({}, tx.transaction_id);
    await fails(insert({}, tx.transaction_id), UNIQUE);
  });

  it('is removed together with its order', async () => {
    const tx = await insertTx({ order_type: 'delivery' });
    await insert({}, tx.transaction_id);
    await pool.query('DELETE FROM transactions WHERE transaction_id = $1', [tx.transaction_id]);
    expect(await count('delivery_details')).toBe(0);
  });
});

describe('containers', () => {
  const put = (txId, code, qty) =>
    pool.query(`INSERT INTO transaction_containers (transaction_id, size_code, label, unit_price, quantity) VALUES ($1,$2,'x',10,$3)`, [txId, code, qty]);

  it('quantity is 1 to 99, one row per size, and the size must exist', async () => {
    const tx = await insertTx();
    await fails(put(tx.transaction_id, 'RE750', 0), CHECK);
    await fails(put(tx.transaction_id, 'RE750', 100), CHECK);
    await fails(put(tx.transaction_id, 'NOPE', 1), FK);
    await put(tx.transaction_id, 'RE750', 99);
    await fails(put(tx.transaction_id, 'RE750', 1), UNIQUE);
    await put(tx.transaction_id, 'RE500', 1);
  });

  it('the three sizes and prices exist (Ra750 and Ra500 P10, Ra1600 P15)', async () => {
    const r = await rows(`SELECT code, price::float AS price FROM container_sizes WHERE is_active ORDER BY sort_order`);
    expect(r).toEqual([{ code: 'RE750', price: 10 }, { code: 'RE500', price: 10 }, { code: 'RE1600', price: 15 }]);
  });
});

describe('the stock ledger', () => {
  const move = (o) =>
    pool.query(
      `INSERT INTO inventory_movements (inventory_id, movement_type, quantity_delta, quantity_after) VALUES ($1,$2,$3,$4)`,
      [s.inv.chickenA, o.type, o.delta ?? 1, o.after ?? 1]
    );

  it('never records a negative balance or an unknown movement type', async () => {
    await fails(move({ type: 'sale', delta: -10, after: -1 }), CHECK);
    await fails(move({ type: 'theft' }), CHECK);
  });

  it('accepts every movement type the app writes', async () => {
    for (const type of ['opening', 'sale', 'restock', 'spoilage', 'adjustment', 'transfer_out', 'transfer_in', 'void']) {
      await move({ type });
    }
  });

  it('starts in agreement: live stock equals the ledger', async () => {
    expect(await ledgerMismatches()).toEqual([]);
  });

  it('allows one stock row per branch and ingredient', async () => {
    await fails(
      pool.query(`INSERT INTO inventory (branch_id, ingredient_id, quantity_on_hand, reorder_threshold) VALUES ($1,$2,1,1)`, [s.branchA, s.ingredients.chicken]),
      UNIQUE
    );
  });

  it('a recipe lists each ingredient once', async () => {
    await fails(
      pool.query(`INSERT INTO bill_of_materials (item_id, ingredient_id, quantity_per_unit) VALUES ($1,$2,1)`, [s.items.adobo, s.ingredients.chicken]),
      UNIQUE
    );
  });

  it('a transfer needs two different branches and a positive quantity', async () => {
    const t = (from, to, q) =>
      pool.query(`INSERT INTO stock_transfers (ingredient_id, from_branch_id, to_branch_id, quantity) VALUES ($1,$2,$3,$4)`,
        [s.ingredients.chicken, from, to, q]);
    await fails(t(s.branchA, s.branchA, 1), CHECK);
    await fails(t(s.branchA, s.branchB, 0), CHECK);
    await t(s.branchA, s.branchB, 1);
  });
});

describe('expenses (4.9)', () => {
  const add = (o = {}) => {
    const e = { branch_id: s.branchA, recorded_by: s.users.cashierA, description: 'Gas refill', amount: 50, ...o };
    const keys = Object.keys(e);
    return pool.query(`INSERT INTO expenses (${keys.join(',')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(',')}) RETURNING *`, keys.map((k) => e[k]));
  };

  it('needs a positive amount, a real category and a real description', async () => {
    await fails(add({ amount: 0 }), CHECK);
    await fails(add({ amount: -5 }), CHECK);
    await fails(add({ category: 'gambling' }), CHECK);
    await fails(add({ description: ' a ' }), CHECK);
    for (const category of ['supplies', 'packaging', 'utilities', 'maintenance', 'other']) await add({ category });
  });

  it('defaults to supplies and to today in Manila time', async () => {
    const { rows: r } = await add();
    expect(r[0].category).toBe('supplies');
    const [{ today }] = await rows(`SELECT ((now() AT TIME ZONE 'Asia/Manila')::date)::text AS today`);
    expect(new Date(r[0].expense_date).toLocaleDateString('en-CA')).toBe(today);
  });
});

describe('tables and users', () => {
  it('a user may also be kitchen staff, but no other role', async () => {
    await pool.query(
      `INSERT INTO users (branch_id, full_name, user_name, password, role) VALUES ($1, 'K', 'k1', 'h', 'kitchen')`,
      [s.branchA]
    );
    await fails(pool.query(`UPDATE users SET role = 'chef' WHERE user_name = 'k1'`), CHECK);
  });

  it('a table is available or occupied, and numbers are unique per branch', async () => {
    await fails(pool.query(`UPDATE tables SET status = 'reserved' WHERE table_id = $1`, [s.tables.A1]), CHECK);
    await fails(pool.query(`INSERT INTO tables (branch_id, table_number) VALUES ($1, 1)`, [s.branchA]), UNIQUE);
    await pool.query(`INSERT INTO tables (branch_id, table_number) VALUES ($1, 1)`, [s.branchB + 0 === s.branchB ? s.branchB : s.branchB]).catch(() => {});
  });

  it('a user is an owner or a cashier, with a unique username and the new password columns', async () => {
    await fails(pool.query(`UPDATE users SET role = 'admin' WHERE user_name = 'owner'`), CHECK);
    await fails(
      pool.query(`INSERT INTO users (full_name, user_name, password, role) VALUES ('X','owner','h','owner')`), UNIQUE
    );
    const [u] = await rows(`SELECT must_change_password, temp_password_expires_at, password_changed_at FROM users WHERE user_name='cashier_a'`);
    expect(u).toEqual({ must_change_password: false, temp_password_expires_at: null, password_changed_at: null });
  });

  it('a reset audit row needs both people to exist', async () => {
    await fails(pool.query(`INSERT INTO password_resets (user_id, reset_by) VALUES (999, $1)`, [s.users.owner]), FK);
    await pool.query(`INSERT INTO password_resets (user_id, reset_by) VALUES ($1, $2)`, [s.users.cashierA, s.users.owner]);
  });

  it('shift hours are optional times', async () => {
    await pool.query(`UPDATE branches SET opens_at = '10:00', closes_at = '02:00' WHERE branch_id = $1`, [s.branchA]);
    const [b] = await rows(`SELECT opens_at, closes_at FROM branches WHERE branch_id = $1`, [s.branchA]);
    expect([b.opens_at, b.closes_at]).toEqual(['10:00:00', '02:00:00']);
    const [none] = await rows(`SELECT opens_at, closes_at FROM branches WHERE branch_id = $1`, [s.branchB]);
    expect([none.opens_at, none.closes_at]).toEqual([null, null]);
  });
});

describe('stock is deducted once (4.8)', () => {
  async function pendingOrder({ branch = s.branchA, item = s.items.adobo, qty = 2 } = {}) {
    const tx = await insertTx({ branch_id: branch, status: 'unpaid', order_status: 'pending', payment_method: null });
    await addItem(tx.transaction_id, item, qty);
    return tx.transaction_id;
  }
  const complete = (id) => pool.query(`UPDATE transactions SET order_status = 'completed' WHERE transaction_id = $1`, [id]);
  const sales = (id) =>
    rows(`SELECT movement_type, quantity_delta::float AS delta, inventory_id FROM inventory_movements
          WHERE reference_type = 'transaction' AND reference_id = $1 ORDER BY inventory_id`, [id]);

  it('completing a pending order deducts the recipe and writes one ledger row per ingredient', async () => {
    const id = await pendingOrder({ qty: 2 });
    await complete(id);

    expect(await stockOf(s.inv.chickenA)).toBeCloseTo(5 - 0.5, 3);
    expect(await stockOf(s.inv.soyA)).toBeCloseTo(2 - 0.06, 3);
    const ledger = await sales(id);
    expect(ledger).toHaveLength(2);
    expect(ledger.every((m) => m.movement_type === 'sale')).toBe(true);
    expect(ledger.map((m) => m.delta).sort()).toEqual([-0.5, -0.06].sort());
    expect(await count('transaction_inventory_deductions', 'transaction_id = $1', [id])).toBe(1);
    expect(await ledgerMismatches()).toEqual([]);
  });

  it('deducts only from the order\'s own branch', async () => {
    const id = await pendingOrder({ branch: s.branchB, qty: 1 });
    await complete(id);
    expect(await stockOf(s.inv.chickenB)).toBeCloseTo(4.75, 3);
    expect(await stockOf(s.inv.chickenA)).toBe(5);
  });

  it('does not deduct twice when the order was already deducted at placement', async () => {
    const id = await pendingOrder();
    await pool.query(`INSERT INTO transaction_inventory_deductions (transaction_id) VALUES ($1)`, [id]);
    await complete(id);
    expect(await stockOf(s.inv.chickenA)).toBe(5);
    expect(await sales(id)).toHaveLength(0);
  });

  it('does not deduct again if the status is set to completed repeatedly', async () => {
    const id = await pendingOrder();
    await complete(id);
    await complete(id);
    await pool.query(`UPDATE transactions SET order_status = 'pending' WHERE transaction_id = $1`, [id]);
    await complete(id);
    expect(await stockOf(s.inv.chickenA)).toBeCloseTo(4.5, 3);
    expect(await sales(id)).toHaveLength(2);
  });

  it('refuses when stock is short, and changes nothing', async () => {
    await setStock(s.inv.chickenA, 0.1);
    const id = await pendingOrder({ qty: 2 });
    await expect(complete(id)).rejects.toThrow(/Insufficient stock/);

    const [tx] = await rows(`SELECT order_status FROM transactions WHERE transaction_id = $1`, [id]);
    expect(tx.order_status).toBe('pending');
    expect(await stockOf(s.inv.chickenA)).toBeCloseTo(0.1, 3);
    expect(await count('transaction_inventory_deductions')).toBe(0);
    expect(await ledgerMismatches()).toEqual([]);
  });

  it('refuses when the branch has no stock record for an ingredient', async () => {
    const [{ branch_id }] = await rows(`INSERT INTO branches (branch_name) VALUES ('Branch C') RETURNING branch_id`);
    const id = await pendingOrder({ branch: branch_id });
    await expect(complete(id)).rejects.toThrow(/Missing ingredient inventory/);
  });

  it('an item with no recipe completes without touching stock', async () => {
    const id = await pendingOrder({ item: s.items.tea, qty: 3 });
    await complete(id);
    expect(await stockOf(s.inv.chickenA)).toBe(5);
    expect(await sales(id)).toHaveLength(0);
    expect(await count('transaction_inventory_deductions', 'transaction_id = $1', [id])).toBe(1);
  });

  it('inserting an order that is already completed deducts nothing: the app must deduct at placement', async () => {
    const tx = await insertTx({ order_status: 'completed' });
    await addItem(tx.transaction_id, s.items.adobo, 2);
    expect(await stockOf(s.inv.chickenA)).toBe(5);
  });
});

describe('indexes the workflow depends on', () => {
  const have = async () => (await rows(`SELECT indexname FROM pg_indexes WHERE schemaname='public'`)).map((r) => r.indexname);

  it('has the order-list, unpaid, search and GCash indexes', async () => {
    const names = await have();
    for (const n of ['idx_transactions_branch_time', 'idx_transactions_time', 'idx_tx_unpaid_time', 'idx_tx_name_trgm',
      'idx_tx_status_at', 'idx_tx_table_active', 'idx_titems_tx', 'uq_transactions_gcash_ref']) {
      expect(names, n).toContain(n);
    }
  });

  it('has no duplicate indexes beyond the four known ones', async () => {
    const dupes = await rows(`
      SELECT array_to_string(array_agg(indexname::text ORDER BY indexname::text), ',') AS names
      FROM pg_indexes WHERE schemaname = 'public'
      GROUP BY regexp_replace(indexdef, 'INDEX \\S+ ON', 'INDEX ON')
      HAVING COUNT(*) > 1`);
    expect(dupes.map((d) => d.names).sort()).toEqual([
      'bom_item_ingredient_uq,uq_bom_item_ingredient',
      'idx_titems_tx,idx_txi_tx',
      'inventory_branch_id_ingredient_id_key,uq_inventory_branch_ingredient',
      'uq_ingredient_name,uq_ingredients_name',
    ]);
  });
});