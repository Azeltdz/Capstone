const pool = require('../config/db');
const { TZ } = require('../utils/dates');
const { calcOrderTotals } = require('../utils/pricing');
const httpError = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const round2 = (n) => Math.round(n * 100) / 100;
const round3 = (n) => Math.round(n * 1000) / 1000;
const isConnectionError = (err) => /Connection terminated|ECONNRESET|ETIMEDOUT|timeout/i.test(err?.message ?? '');
const GCASH_REF = /^[0-9]{13}$/;
const mapRefError = (err) =>
  err?.code === '23505' && String(err.constraint).includes('uq_transactions_gcash_ref')
    ? httpError(400, 'This GCash reference number was already used on another order')
    : err;

function addFee(totals, fee) {
  if (!(fee > 0)) return totals;
  const vatable = round2(fee / 1.12);
  return {
    ...totals,
    subtotal: round2(totals.subtotal + fee),
    vatableSales: round2(totals.vatableSales + vatable),
    vatAmount: round2(totals.vatAmount + (fee - vatable)),
    total: round2(totals.total + fee),
  };
}

const toLocalPhone = (p) => {
  const digits = String(p ?? '').replace(/\D/g, '');
  return digits.startsWith('63') ? `0${digits.slice(2)}` : digits;
};

async function createOrderWithItems({
  branch_id, cashier_id, table_id, order_type, payment_method, payment_status = 'paid',
  customer_name, guest_count, items, pwd, amount_tendered, payment_reference, proof_method, containers, join_table, delivery
}) {
  const isPaid = payment_status === 'paid';
  const client = await pool.connect();
  let destroy = false;
  try {
    await client.query('BEGIN');
    const { rows: branchRows } = await client.query(
      'SELECT is_active FROM branches WHERE branch_id = $1 FOR SHARE',
      [branch_id]
    );
    if (!branchRows.length) throw httpError(404, 'Branch not found');
    if (!branchRows[0].is_active) throw httpError(403, "This branch is deactivated and can't take orders.");
    // 1. Menu items, priced here on the server (never trust a price from the browser)
    const requestedIds = [...new Set(items.map((i) => Number(i.item_id)))];
    const { rows: menuItems } = await client.query(
      `SELECT item_id, item_name, selling_price, is_available FROM menu_items WHERE item_id = ANY($1::int[])`,
      [requestedIds]
    );
    if (menuItems.length !== requestedIds.length) throw httpError(404, 'One or more menu items not found');
    const unavailable = menuItems.filter((m) => !m.is_available);
    if (unavailable.length) {
      throw httpError(400, `Item(s) unavailable: ${unavailable.map((m) => m.item_name).join(', ')}`);
    }
    const menuById = new Map(menuItems.map((m) => [m.item_id, m]));
    // 2. Merge repeated lines (keeping notes and the PWD flag), then price each one
    const merged = new Map();
    for (const i of items) {
      const id = Number(i.item_id);
      const note = typeof i.note === 'string' ? i.note.trim() : '';
      const prev = merged.get(id);
      if (!prev) {
        merged.set(id, { quantity: Number(i.quantity), notes: note ? [note] : [], pwd: i.pwd === true });
      } else {
        prev.quantity += Number(i.quantity);
        if (note && !prev.notes.includes(note)) prev.notes.push(note);
        prev.pwd = prev.pwd && i.pwd === true; // only PWD if every merged line was ticked
      }
    }
    const qtyByItem = new Map([...merged].map(([id, m]) => [id, m.quantity]));
    const lines = [...merged].map(([item_id, m]) => {
      const mi = menuById.get(item_id);
      const unit_price = Number(mi.selling_price);
      return {
        item_id,
        item_name: mi.item_name,
        quantity: m.quantity,
        unit_price,
        subtotal: round2(unit_price * m.quantity),
        note: m.notes.length ? m.notes.join('; ').slice(0, 120) : null,
        pwd_applied: m.pwd,
      };
    });
    const hasPwd = lines.some((l) => l.pwd_applied);
    const pwdName = hasPwd ? pwd?.name?.trim() || null : null; 
    const pwdId = hasPwd ? pwd?.id_number?.trim() || null : null;
    const baseTotals = calcOrderTotals(lines.map((l) => ({ price: l.unit_price, qty: l.quantity, pwd: l.pwd_applied })));
    let containerRows = [];
    if (Array.isArray(containers) && containers.length) {
      const { rows: sizes } = await client.query(
        `SELECT code, label, price FROM container_sizes WHERE is_active = true AND code = ANY($1::text[])`,
        [containers.map((c) => c.code)]
      );
      const sizeByCode = new Map(sizes.map((s) => [s.code, s]));
      containerRows = containers.map((c) => {
        const s = sizeByCode.get(c.code);
        if (!s) throw httpError(400, `Container ${c.code} is not available`);
        return { size_code: s.code, label: s.label, unit_price: Number(s.price), quantity: Number(c.quantity) };
      });
    }
    const containerFee = round2(containerRows.reduce((sum, c) => sum + c.unit_price * c.quantity, 0));
    const isDeliveryOrder = order_type === 'delivery' && delivery;
    const deliveryFee = isDeliveryOrder && delivery.fulfilment === 'delivery' ? round2(Number(delivery.delivery_fee) || 0) : 0;
    const totals = addFee(baseTotals, round2(containerFee + deliveryFee));
    const total_amount = totals.total;
    // Cash handed over (cash only). The change is worked out from this and never stored.
    const tendered = isPaid && payment_method === 'cash' && amount_tendered != null ? round2(Number(amount_tendered)) : null;
    if (tendered !== null && tendered < total_amount) {
      throw httpError(400, `Cash received (₱${tendered.toFixed(2)}) is less than the total (₱${total_amount.toFixed(2)})`);
    }
    const reference = isPaid && payment_method === 'gcash' && proof_method !== 'photo' ? String(payment_reference ?? '') : null;
    if (reference !== null && !GCASH_REF.test(reference)) {
      throw httpError(400, 'GCash reference number must be exactly 13 digits');
    }
    // 3. Stock: one query for every recipe line, one to lock the stock rows, one to deduct
    const { rows: recipe } = await client.query(
      `SELECT item_id, ingredient_id, quantity_per_unit FROM bill_of_materials WHERE item_id = ANY($1::int[])`,
      [requestedIds]
    );
    const needed = new Map();
    for (const r of recipe) {
      needed.set(
        r.ingredient_id,
        (needed.get(r.ingredient_id) ?? 0) + Number(r.quantity_per_unit) * qtyByItem.get(r.item_id)
      );
    }
    let deductions = [];
    if (needed.size) {
      const { rows: stock } = await client.query(
        `SELECT inv.inventory_id, inv.ingredient_id, inv.quantity_on_hand, ing.ingredient_name, ing.unit
          FROM inventory inv
          JOIN ingredients ing ON ing.ingredient_id = inv.ingredient_id
          WHERE inv.branch_id = $1 AND inv.ingredient_id = ANY($2::int[])
          ORDER BY inv.ingredient_id
          FOR UPDATE OF inv`,
        [branch_id, [...needed.keys()]]
      );
      const stockByIngredient = new Map(stock.map((s) => [s.ingredient_id, s]));

      for (const [ingredient_id, qty] of needed) {
        const s = stockByIngredient.get(ingredient_id);
        if (!s) throw httpError(400, `No inventory record for ingredient_id ${ingredient_id} at this branch`);
        if (Number(s.quantity_on_hand) < round3(qty)) {
          throw httpError(
            400,
            `Insufficient stock for ${s.ingredient_name} (needs ${round3(qty)} ${s.unit}, has ${Number(s.quantity_on_hand)})`
          );
        }
      }

      deductions = stock.map((s) => ({ inventory_id: s.inventory_id, qty: round3(needed.get(s.ingredient_id)) }));
      const { rows: left } = await client.query(
        `UPDATE inventory inv SET quantity_on_hand = inv.quantity_on_hand - d.qty, last_updated = NOW()
          FROM unnest($1::int[], $2::numeric[]) AS d(inventory_id, qty)
          WHERE inv.inventory_id = d.inventory_id
          RETURNING inv.inventory_id, inv.quantity_on_hand`,
        [deductions.map((d) => d.inventory_id), deductions.map((d) => d.qty)]
      );
      const leftById = new Map(left.map((r) => [r.inventory_id, Number(r.quantity_on_hand)]));
      deductions.forEach((d) => { d.after = leftById.get(d.inventory_id); });
    }
    // 4. Dine-in: take the table, or join it as another party if seats are free
    let table_number = null;
    if (order_type === 'dine-in') {
      if (!table_id) throw httpError(400, 'table_id is required for dine-in orders');
      const { rows: [tb] } = await client.query(
        `SELECT table_number, guest_capacity, status FROM tables
          WHERE table_id = $1 AND branch_id = $2 AND is_active = true FOR UPDATE`,
        [table_id, branch_id]
      );
      if (!tb) throw httpError(404, 'Table not found for this branch');
      if (tb.status === 'occupied') {
        if (!join_table) throw httpError(409, 'Table is already occupied');
        const { rows: [used] } = await client.query(
          `SELECT COALESCE(SUM(guest_count), 0)::int AS taken FROM transactions
            WHERE table_id = $1 AND status IN ('paid', 'unpaid') AND cleared_at IS NULL`, [table_id]);
        const left = (tb.guest_capacity ?? 4) - used.taken;
        if (left <= 0) throw httpError(400, 'This table is full');
        if ((guest_count || 1) > left) throw httpError(400, `Only ${left} seat${left === 1 ? '' : 's'} left at this table`);
      } else {
        await client.query(`UPDATE tables SET status = 'occupied' WHERE table_id = $1`, [table_id]);
      }
      table_number = tb.table_number;
    }
    // 5. Save the sale and its lines.
    //    transactions.status is the payment status: 'paid' or 'unpaid'. order_status starts as 'pending'.
    const {
      rows: [tx],
    } = await client.query(
      `INSERT INTO transactions
          (branch_id, cashier_id, table_id, order_type, status, order_status, total_amount, payment_method,
            customer_name, guest_count, subtotal_amount, vatable_sales, vat_amount, vat_exempt_sales,
            pwd_discount, pwd_name, pwd_id_number, paid_at, amount_tendered, payment_reference, container_fee, delivery_fee, transaction_at)
        VALUES ($1, $2, $3, $4, $5, 'pending', $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, NOW())
       RETURNING *`,
      [
        branch_id, cashier_id, order_type === 'dine-in' ? table_id : null, order_type,
        isPaid ? 'paid' : 'unpaid', total_amount, isPaid ? payment_method : null,
        customer_name || null, guest_count || null,
        totals.subtotal, totals.vatableSales, totals.vatAmount, totals.vatExemptSales,
        totals.pwdDiscount, pwdName, pwdId,
        isPaid ? new Date() : null, tendered, reference, containerFee, deliveryFee,
      ]
    );

    await client.query(
      `INSERT INTO transaction_items (transaction_id, item_id, quantity, unit_price, subtotal, note, pwd_applied)
          SELECT $1, d.item_id, d.quantity, d.unit_price, d.subtotal, d.note, d.pwd_applied
          FROM unnest($2::int[], $3::int[], $4::numeric[], $5::numeric[], $6::text[], $7::boolean[])
              AS d(item_id, quantity, unit_price, subtotal, note, pwd_applied)`,
      [
        tx.transaction_id,
        lines.map((l) => l.item_id), lines.map((l) => l.quantity),
        lines.map((l) => l.unit_price), lines.map((l) => l.subtotal),
        lines.map((l) => l.note), lines.map((l) => l.pwd_applied),
      ]
    );

    await client.query(
      `INSERT INTO transaction_inventory_deductions (transaction_id) VALUES ($1)
          ON CONFLICT (transaction_id) DO NOTHING`,
      [tx.transaction_id]
    );

    if (containerRows.length) {
      await client.query(
        `INSERT INTO transaction_containers (transaction_id, size_code, label, unit_price, quantity)
          SELECT $1, d.c, d.l, d.p, d.q
          FROM unnest($2::text[], $3::text[], $4::numeric[], $5::int[]) AS d(c, l, p, q)`,
        [tx.transaction_id, containerRows.map((c) => c.size_code), containerRows.map((c) => c.label),
          containerRows.map((c) => c.unit_price), containerRows.map((c) => c.quantity)]
      );
    }

    let deliveryRow = null;
    if (isDeliveryOrder) {
      const d = delivery;
      const isDel = d.fulfilment === 'delivery';
      const { rows: [saved] } = await client.query(
        `INSERT INTO delivery_details
            (transaction_id, fulfilment, phone, email, province, city_municipality, barangay, street, zip_code, requested_at)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
        [tx.transaction_id, d.fulfilment, toLocalPhone(d.phone), d.email?.trim() || null,
          isDel ? d.province : null, isDel ? d.city_municipality.trim() : null,
          isDel ? d.barangay.trim() : null, isDel ? d.street.trim() : null,
          isDel ? d.zip_code : null, new Date(d.requested_at)]
      );
      deliveryRow = saved;
    }

    if (deductions.length) {
      await client.query(
        `INSERT INTO inventory_movements
            (inventory_id, movement_type, quantity_delta, quantity_after, reference_type, reference_id, performed_by)
          SELECT m.inventory_id, 'sale', -m.qty, m.qty_after, 'transaction', $1, $2
          FROM unnest($3::int[], $4::numeric[], $5::numeric[]) AS m(inventory_id, qty, qty_after)`,
        [tx.transaction_id, cashier_id, deductions.map((d) => d.inventory_id),
          deductions.map((d) => d.qty), deductions.map((d) => d.after)]
      );
    }

    await client.query('COMMIT');

    return {
      ...tx,
      total_amount,
      table_number,
      items: lines,
      containers: containerRows,
      delivery: deliveryRow,
      delivery_fee: deliveryFee,
      container_fee: containerFee,
      payment_status: tx.status,
      subtotal_amount: totals.subtotal,
      vatable_sales: totals.vatableSales,
      vat_amount: totals.vatAmount,
      vat_exempt_sales: totals.vatExemptSales,
      pwd_discount: totals.pwdDiscount,
      amount_tendered: tendered,
      change_amount: tendered === null ? null : round2(tendered - total_amount),
    };
  } catch (err) {
    destroy = isConnectionError(err);
    try {
      await client.query('ROLLBACK');
    } catch {
      destroy = true;
    }
    throw mapRefError(err);
  } finally {
    client.release(destroy);
  }
}

async function getOrdersFiltered({ branch_id, order_type, payment_status, payment_method, date, search, page, page_size }) {
  const conditions = [];
  const values = [];
  const add = (v) => { values.push(v); return `$${values.length}`; };

  if (branch_id) conditions.push(`t.branch_id = ${add(branch_id)}`);
  if (order_type) conditions.push(`t.order_type = ${add(order_type)}`);
  if (payment_status) conditions.push(`t.status = ${add(payment_status)}`);
  if (payment_method) conditions.push(`t.payment_method = ${add(payment_method)}`);
  if (date) {
    const d = add(date);
    conditions.push(`t.transaction_at >= (((${d}::date)::timestamp) AT TIME ZONE '${TZ}')`);
    conditions.push(`t.transaction_at < ((((${d}::date + 1))::timestamp) AT TIME ZONE '${TZ}')`);
  }
  const term = search ? search.trim() : '';
  if (term) {
    const tableMatch = term.match(/^table\s*(\d{1,3})$/i);
    if (tableMatch) {
      conditions.push(`tb.table_number = ${add(Number(tableMatch[1]))}`);
    } else {
      const escaped = term.replace(/[\\%_]/g, '\\$&');
      const idText = term.replace(/^#?\s*(txn-)?/i, '');
      const ors = [`t.customer_name ILIKE ${add(`%${escaped}%`)}`];
      if (/^\d{1,9}$/.test(idText)) ors.push(`t.transaction_id = ${add(Number(idText))}`);
      conditions.push(`(${ors.join(' OR ')})`);
    }
  }

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const from = `FROM transactions t
      JOIN users u ON u.user_id = t.cashier_id
      LEFT JOIN tables tb ON tb.table_id = t.table_id
      JOIN branches b ON b.branch_id = t.branch_id`;

  const paged = Number.isInteger(page) && page >= 1;
  const size = paged ? Math.min(Math.max(Number(page_size) || 25, 1), 100) : 500;
  const filterValues = [...values];
  const limit = add(size);
  const offset = add(paged ? (page - 1) * size : 0);

  const { rows } = await pool.query(
    `SELECT t.*, t.status AS payment_status, u.full_name AS cashier_name, tb.table_number, b.branch_name,
            COUNT(*) OVER() AS total_count
      ${from} ${where}
      ORDER BY t.transaction_at DESC, t.transaction_id DESC
      LIMIT ${limit} OFFSET ${offset}`,
    values
  );
  if (!paged) return rows.map(({ total_count, ...r }) => r);

  let total = rows.length ? Number(rows[0].total_count) : 0;
  if (!rows.length && page > 1) {
    const { rows: [c] } = await pool.query(`SELECT COUNT(*)::int AS n ${from} ${where}`, filterValues);
    total = c.n;
  }
  return { items: rows.map(({ total_count, ...r }) => r), total, page, page_size: size };
}

async function getOrderById(id) {
  const { rows } = await pool.query(
    `SELECT t.*, t.status AS payment_status, u.full_name AS cashier_name, tb.table_number, b.branch_name,
            rs.business_name AS receipt_business_name, rs.footer_message AS receipt_footer_message,
            COALESCE((
              SELECT json_agg(json_build_object(
                        'tx_item_id', ti.tx_item_id, 'item_id', ti.item_id, 'item_name', mi.item_name,
                        'quantity', ti.quantity, 'unit_price', ti.unit_price, 'subtotal', ti.subtotal,
                        'note', ti.note, 'pwd_applied', ti.pwd_applied
                      ) ORDER BY ti.tx_item_id)
              FROM transaction_items ti
              JOIN menu_items mi ON mi.item_id = ti.item_id
              WHERE ti.transaction_id = t.transaction_id
            ), '[]'::json) AS items,
            COALESCE((
              SELECT json_agg(json_build_object(
                        'size_code', c.size_code, 'label', c.label,
                        'unit_price', c.unit_price, 'quantity', c.quantity
                      ) ORDER BY c.size_code)
              FROM transaction_containers c
              WHERE c.transaction_id = t.transaction_id
            ), '[]'::json) AS containers,
            (SELECT row_to_json(dd) FROM delivery_details dd WHERE dd.transaction_id = t.transaction_id) AS delivery
      FROM transactions t
      JOIN users u ON u.user_id = t.cashier_id
      JOIN branches b ON b.branch_id = t.branch_id
      LEFT JOIN tables tb ON tb.table_id = t.table_id
      LEFT JOIN receipt_settings rs ON rs.branch_id = t.branch_id
      WHERE t.transaction_id = $1`,
    [id]
  );
  return rows[0] ?? null;
}

async function settleOrder({ id, payment_method, amount_tendered = null, payment_reference = null, proof_method = 'reference', branch_id = null }) {
  const tendered = payment_method === 'cash' && amount_tendered != null ? round2(Number(amount_tendered)) : null;
  const needsRef = payment_method === 'gcash' && proof_method !== 'photo';
  const reference = needsRef ? String(payment_reference ?? '') : null;
  if (needsRef && !GCASH_REF.test(reference)) {
    throw httpError(400, 'GCash reference number must be exactly 13 digits');
  }
  let rows;
  try {
    ({ rows } = await pool.query(
      `UPDATE transactions
          SET status = 'paid', payment_method = $2::text, paid_at = NOW(), amount_tendered = $4::numeric,
              payment_reference = $5::text
        WHERE transaction_id = $1 AND status = 'unpaid'
          AND ($3::int IS NULL OR branch_id = $3)
          AND ($4::numeric IS NULL OR $4::numeric >= total_amount)
        RETURNING transaction_id`,
      [id, payment_method, branch_id, tendered, reference]
    ));
  } catch (err) {
    throw mapRefError(err);
  }
  if (rows.length) return getOrderById(id);

  const { rows: found } = await pool.query(
    'SELECT branch_id, status, total_amount FROM transactions WHERE transaction_id = $1',
    [id]
  );
  if (!found.length || (branch_id && found[0].branch_id !== branch_id)) throw httpError(404, 'Order not found');
  if (found[0].status === 'paid') throw httpError(409, 'Order is already paid');
  if (found[0].status === 'unpaid') {
    throw httpError(400, `Cash received (₱${(tendered ?? 0).toFixed(2)}) is less than the total (₱${Number(found[0].total_amount).toFixed(2)})`);
  }
  throw httpError(409, 'This order cannot be paid');
}

async function completeOrder({ id, branch_id = null }) {
  await pool.query(
    `UPDATE transactions SET order_status = 'completed'
      WHERE transaction_id = $1 AND order_status = 'pending' AND status <> 'voided'
        AND ($2::int IS NULL OR branch_id = $2)`,
    [id, branch_id]
  );
  const order = await getOrderById(id);
  if (!order || (branch_id && order.branch_id !== branch_id)) throw httpError(404, 'Order not found');
  if (order.status === 'voided') throw httpError(400, "A voided order can't be completed");
  return order;
}

async function withTx(fn) {
  const client = await pool.connect();
  let destroy = false;
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    destroy = isConnectionError(err);
    try { await client.query('ROLLBACK'); } catch { destroy = true; }
    throw err;
  } finally {
    client.release(destroy);
  }
}

// Void: unpaid + still pending only. Puts the stock back and frees the table.
async function voidOrder({ id, reason, user_id, branch_id = null }) {
  await withTx(async (client) => {
    const { rows: [o] } = await client.query(
      `SELECT transaction_id, branch_id, table_id, status, order_status
          FROM transactions WHERE transaction_id = $1 FOR UPDATE`, [id]);
    if (!o || (branch_id && o.branch_id !== branch_id)) throw httpError(404, 'Order not found');
    if (o.status === 'voided') throw httpError(400, 'This order is already voided');
    if (o.status === 'paid') throw httpError(400, "A paid order can't be voided here");
    if (o.order_status !== 'pending') throw httpError(400, "A completed order can't be voided");

    // Reverse the exact stock movements this order made
    const { rows: moves } = await client.query(
      `SELECT inventory_id, SUM(quantity_delta) AS delta FROM inventory_movements
        WHERE reference_type = 'transaction' AND reference_id = $1 AND movement_type = 'sale'
        GROUP BY inventory_id`, [id]);
    if (moves.length) {
      const ids = moves.map((m) => m.inventory_id);
      const back = moves.map((m) => round3(-Number(m.delta)));
      const { rows: after } = await client.query(
        `UPDATE inventory inv SET quantity_on_hand = inv.quantity_on_hand + d.qty, last_updated = NOW()
          FROM unnest($1::int[], $2::numeric[]) AS d(inventory_id, qty)
          WHERE inv.inventory_id = d.inventory_id
          RETURNING inv.inventory_id, inv.quantity_on_hand`, [ids, back]);
      const afterById = new Map(after.map((r) => [r.inventory_id, Number(r.quantity_on_hand)]));
      await client.query(
        `INSERT INTO inventory_movements
            (inventory_id, movement_type, quantity_delta, quantity_after, reference_type, reference_id, performed_by)
          SELECT m.inventory_id, 'void', m.qty, m.qty_after, 'transaction', $1, $2
          FROM unnest($3::int[], $4::numeric[], $5::numeric[]) AS m(inventory_id, qty, qty_after)`,
        [id, user_id, ids, back, ids.map((i) => afterById.get(i))]);
    }
    await client.query(
      `UPDATE transactions SET status = 'voided', voided_at = NOW(), voided_by = $2, void_reason = $3, table_id = NULL
        WHERE transaction_id = $1`, [id, user_id, reason]);
    if (o.table_id) await freeTableIfEmpty(client, o.table_id);
  });
  return getOrderById(id);
}

// Transfer: move the whole order to an empty table.
async function transferOrder({ id, to_table_id, branch_id = null }) {
  await withTx(async (client) => {
    const { rows: [o] } = await client.query(
      `SELECT transaction_id, branch_id, table_id, status, order_status
          FROM transactions WHERE transaction_id = $1 FOR UPDATE`, [id]);
    if (!o || (branch_id && o.branch_id !== branch_id)) throw httpError(404, 'Order not found');
    if (!o.table_id || o.status === 'voided' || o.order_status !== 'pending') {
      throw httpError(400, 'Only an active dine-in order can be transferred');
    }
    if (o.table_id === Number(to_table_id)) throw httpError(400, 'The order is already on that table');
    const { rows: taken } = await client.query(
      `UPDATE tables SET status = 'occupied'
        WHERE table_id = $1 AND branch_id = $2 AND is_active = true AND status = 'available'
        RETURNING table_id`, [to_table_id, o.branch_id]);
    if (!taken.length) throw httpError(400, 'That table is not available');
    await client.query(`UPDATE transactions SET table_id = $2 WHERE transaction_id = $1`, [id, to_table_id]);
    await freeTableIfEmpty(client, o.table_id);
  });
  return getOrderById(id);
}

// Combine: merge other unpaid dine-in orders into main_id (one bill).
async function combineOrders({ main_id, other_ids, user_id, branch_id = null }) {
  const ids = [...new Set([Number(main_id), ...other_ids.map(Number)])];
  if (ids.length < 2) throw httpError(400, 'Choose at least two different orders to combine');
  const others = ids.filter((i) => i !== Number(main_id));

  await withTx(async (client) => {
    const { rows: orders } = await client.query(
      `SELECT * FROM transactions WHERE transaction_id = ANY($1::int[]) ORDER BY transaction_id FOR UPDATE`, [ids]);
    if (orders.length !== ids.length) throw httpError(404, 'One of the orders was not found');
    const main = orders.find((o) => o.transaction_id === Number(main_id));
    if (branch_id && orders.some((o) => o.branch_id !== branch_id)) throw httpError(404, 'Order not found');
    if (orders.some((o) => o.branch_id !== main.branch_id)) throw httpError(400, 'Orders must be from the same branch');
    if (orders.some((o) => o.status !== 'unpaid' || o.order_status !== 'pending' || !o.table_id)) {
      throw httpError(400, 'Only unpaid, active dine-in orders can be combined');
    }

    const { rows: mainLines } = await client.query(
      `SELECT tx_item_id, item_id, quantity, unit_price, note, pwd_applied
          FROM transaction_items WHERE transaction_id = $1`, [main.transaction_id]);

    for (const oid of others) {
      const { rows: lines } = await client.query(
        `SELECT tx_item_id, item_id, quantity, unit_price, note, pwd_applied
            FROM transaction_items WHERE transaction_id = $1`, [oid]);
      for (const l of lines) {
        const m = mainLines.find((x) => x.item_id === l.item_id && Number(x.unit_price) === Number(l.unit_price));
        if (m) {
          const qty = Math.min(99, m.quantity + l.quantity);
          const note = [m.note, l.note].filter(Boolean).filter((n, i, a) => a.indexOf(n) === i).join('; ').slice(0, 120) || null;
          const pwd = m.pwd_applied && l.pwd_applied;
          await client.query(
            `UPDATE transaction_items SET quantity = $2, subtotal = $3, note = $4, pwd_applied = $5 WHERE tx_item_id = $1`,
            [m.tx_item_id, qty, round2(Number(m.unit_price) * qty), note, pwd]);
          await client.query(`DELETE FROM transaction_items WHERE tx_item_id = $1`, [l.tx_item_id]);
          Object.assign(m, { quantity: qty, note, pwd_applied: pwd });
        } else {
          await client.query(`UPDATE transaction_items SET transaction_id = $2 WHERE tx_item_id = $1`, [l.tx_item_id, main.transaction_id]);
          mainLines.push(l);
        }
      }
      await client.query(
        `INSERT INTO transaction_containers (transaction_id, size_code, label, unit_price, quantity)
          SELECT $1, size_code, label, unit_price, quantity FROM transaction_containers WHERE transaction_id = $2
          ON CONFLICT (transaction_id, size_code)
          DO UPDATE SET quantity = LEAST(99, transaction_containers.quantity + EXCLUDED.quantity)`,
        [main.transaction_id, oid]);
      await client.query(`DELETE FROM transaction_containers WHERE transaction_id = $1`, [oid]);
    }

    const { rows: finalLines } = await client.query(
      `SELECT unit_price, quantity, pwd_applied FROM transaction_items WHERE transaction_id = $1`, [main.transaction_id]);
    const { rows: [fee] } = await client.query(
      `SELECT COALESCE(SUM(unit_price * quantity), 0) AS fee FROM transaction_containers WHERE transaction_id = $1`,
      [main.transaction_id]);
    const containerFee = round2(Number(fee.fee));
    const totals = addFee(
      calcOrderTotals(finalLines.map((l) => ({ price: Number(l.unit_price), qty: l.quantity, pwd: l.pwd_applied }))),
      containerFee);
    const guests = orders.reduce((s, o) => s + (o.guest_count ?? 0), 0) || null;
    const pick = (k) => orders.map((o) => o[k]).find(Boolean) ?? null;

    await client.query(
      `UPDATE transactions SET total_amount = $2, subtotal_amount = $3, vatable_sales = $4, vat_amount = $5,
              vat_exempt_sales = $6, pwd_discount = $7, container_fee = $8, guest_count = $9,
              customer_name = $10, pwd_name = $11, pwd_id_number = $12
        WHERE transaction_id = $1`,
      [main.transaction_id, totals.total, totals.subtotal, totals.vatableSales, totals.vatAmount,
        totals.vatExemptSales, totals.pwdDiscount, containerFee, guests,
        main.customer_name ?? pick('customer_name'), main.pwd_name ?? pick('pwd_name'), main.pwd_id_number ?? pick('pwd_id_number')]);

    // Stock already consumed by the other orders now belongs to the main order (so a later void restores all of it)
    await client.query(
      `UPDATE inventory_movements SET reference_id = $1
        WHERE reference_type = 'transaction' AND reference_id = ANY($2::int[])`, [main.transaction_id, others]);

    const freedTables = [...new Set(orders.filter((o) => o.transaction_id !== main.transaction_id).map((o) => o.table_id))];

    await client.query(
      `UPDATE transactions SET status = 'voided', voided_at = NOW(), voided_by = $2,
              void_reason = $3, merged_into = $4, table_id = NULL
        WHERE transaction_id = ANY($1::int[])`,
      [others, user_id, `Combined into order #${main.transaction_id}`, main.transaction_id]);

    for (const tid of freedTables) await freeTableIfEmpty(client, tid);
  });
  return getOrderById(main_id);
}

async function setProofPath({ id, path }) {
  const { rows } = await pool.query(
    `UPDATE transactions t SET payment_proof_path = $2
      FROM (SELECT payment_proof_path AS old FROM transactions WHERE transaction_id = $1) o
      WHERE t.transaction_id = $1
      RETURNING o.old AS old_path`, [id, path]);
  return rows[0]?.old_path ?? null;
}

// Frees the table only when no party is still seated there.
async function freeTableIfEmpty(client, tableId) {
  await client.query(
    `UPDATE tables SET status = 'available'
      WHERE table_id = $1
        AND NOT EXISTS (SELECT 1 FROM transactions
                        WHERE table_id = $1 AND status IN ('paid', 'unpaid') AND cleared_at IS NULL)`,
    [tableId]
  );
}

module.exports = {
  createOrderWithItems, getOrdersFiltered, getOrderById, settleOrder, completeOrder,
  voidOrder, transferOrder, combineOrders, setProofPath, freeTableIfEmpty,
};