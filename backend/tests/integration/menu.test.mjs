import { describe, it, expect, beforeEach, vi } from 'vitest';
import sharp from 'sharp';
import { api, auth, pool, rows, count, msg, resetDatabase, seed } from '../helpers/db.mjs';
import { fakeStorage } from '../helpers/native.mjs';

// Menu items, recipes (bill of materials), ingredients and menu photos.
// Expectations come from menuRoutes/Controller/Model, bomRoutes/Controller/Model, ingredientRoutes/Controller/Model,
// menuValidators, upload.js and imageStorage.js. The photo storage is a recording fake (see helpers/native.mjs).

// If every test answers 404, the routes are mounted under other names in app.js. Change these three lines.
const MENU = '/api/menu-items';
const BOM = '/api/bom';
const INGREDIENTS = '/api/ingredients';

let s;
beforeEach(async () => {
  await resetDatabase();
  s = await seed();
  fakeStorage.uploads.length = 0;
  fakeStorage.removed.length = 0;
  fakeStorage.failUpload = false;
});

const owner = () => auth(s.tokens.owner);
const createItem = (body) => api().post(MENU).set(owner()).send(body);
const editItem = (id, body) => api().put(`${MENU}/${id}`).set(owner()).send(body);
const saveRecipe = (itemId, body) => api().put(`${MENU}/${itemId}/recipe`).set(owner()).send(body);
const itemRow = async (id) => (await rows('SELECT * FROM menu_items WHERE item_id = $1', [id]))[0];
const bomRows = (itemId) =>
  rows('SELECT ingredient_id, quantity_per_unit, unit FROM bill_of_materials WHERE item_id = $1 ORDER BY ingredient_id', [itemId]);
const bomOf = async (itemId) => (await api().get(`${MENU}/${itemId}/bom`).set(owner())).body;
const costOf = (lines) => lines.reduce((sum, l) => sum + Number(l.quantity_per_unit) * Number(l.unit_cost), 0);
const ingredientRow = async (id) => (await rows('SELECT * FROM ingredients WHERE ingredient_id = $1', [id]))[0];

// A paid sale of one menu item, written straight into the database.
async function addSaleOf(itemId, { qty = 1, price = 149 } = {}) {
  const { rows: [t] } = await pool.query(
    `INSERT INTO transactions (branch_id, cashier_id, order_type, total_amount, status, order_status)
     VALUES ($1, $2, 'take-out', $3, 'paid', 'completed') RETURNING transaction_id`,
    [s.branchA, s.users.cashierA, price * qty]
  );
  await pool.query(
    `INSERT INTO transaction_items (transaction_id, item_id, quantity, unit_price, subtotal) VALUES ($1, $2, $3, $4, $5)`,
    [t.transaction_id, itemId, qty, price, price * qty]
  );
  return t.transaction_id;
}

// Real pictures, so the real resize/convert code runs.
const picture = (format, w = 40, h = 30) =>
  sharp({ create: { width: w, height: h, channels: 3, background: '#cc3322' } })[format]().toBuffer();
const withPhoto = (req, fields, buf, { filename = 'dish.png', contentType = 'image/png' } = {}) => {
  for (const [k, v] of Object.entries(fields)) req = req.field(k, v);
  return req.attach('image', buf, { filename, contentType });
};
const createWithPhoto = (fields, buf, file) => withPhoto(api().post(MENU).set(owner()), fields, buf, file);
const editWithPhoto = (id, fields, buf, file) => withPhoto(api().put(`${MENU}/${id}`).set(owner()), fields, buf, file);

describe('listing and reading the menu', () => {
  it('the owner sees every item, hidden ones included, sorted by category then name', async () => {
    await pool.query(`INSERT INTO menu_items (item_name, category, selling_price) VALUES ('Cola', 'Drinks', 40)`);
    const res = await api().get(MENU).set(owner());
    expect(res.status).toBe(200);
    expect(res.body.map((i) => i.item_name)).toEqual(['Cola', 'Chicken Adobo', 'Hidden Special', 'Iced Tea', 'Sample Dish']);
  });

  it('a cashier sees only items that are on the menu', async () => {
    const res = await api().get(MENU).set(auth(s.tokens.cashierA));
    expect(res.status).toBe(200);
    expect(res.body.map((i) => i.item_name)).toEqual(['Chicken Adobo', 'Iced Tea', 'Sample Dish']);
  });

  it('a kitchen account cannot read the menu, and a request with no sign-in is refused', async () => {
    expect((await api().get(MENU).set(auth(s.tokens.kitchenA))).status).toBe(403);
    expect((await api().get(MENU)).status).toBe(401);
  });

  it('reads one item', async () => {
    const res = await api().get(`${MENU}/${s.items.adobo}`).set(owner());
    expect(res.status).toBe(200);
    expect(res.body.item_name).toBe('Chicken Adobo');
    expect(Number(res.body.selling_price)).toBe(149);
  });

  it('answers 404 for an item that does not exist and 400 for an id that is not a number', async () => {
    expect((await api().get(`${MENU}/9999`).set(owner())).status).toBe(404);
    expect((await api().get(`${MENU}/abc`).set(owner())).status).toBe(400);
    expect((await api().get(`${MENU}/0`).set(owner())).status).toBe(400);
  });
});

describe('creating a menu item', () => {
  it('creates an item that is on the menu, with no photo', async () => {
    const res = await createItem({ item_name: 'Pancit', category: 'Noodles', selling_price: 120 });
    expect(res.status).toBe(201);
    expect(res.body.message).toBe('Menu item created');
    expect(res.body.item).toMatchObject({ item_name: 'Pancit', category: 'Noodles', is_available: true, image_url: null });
    expect(Number(res.body.item.selling_price)).toBe(120);
    expect(fakeStorage.uploads).toHaveLength(0);
  });

  it('trims the name and stores an empty category as none', async () => {
    const res = await createItem({ item_name: '  Pancit  ', category: '', selling_price: 120 });
    expect(res.status).toBe(201);
    expect(res.body.item.item_name).toBe('Pancit');
    expect(res.body.item.category).toBeNull();
  });

  it('can start hidden', async () => {
    const res = await createItem({ item_name: 'Pancit', selling_price: 120, is_available: false });
    expect(res.status).toBe(201);
    expect(res.body.item.is_available).toBe(false);
  });

  it('a new item has no recipe', async () => {
    const res = await createItem({ item_name: 'Pancit', selling_price: 120 });
    expect(await bomOf(res.body.item.item_id)).toEqual([]);
  });

  it.each([
    ['a missing name', { selling_price: 100 }],
    ['a name of only spaces', { item_name: '   ', selling_price: 100 }],
    ['a name over 100 characters', { item_name: 'x'.repeat(101), selling_price: 100 }],
    ['a category over 50 characters', { item_name: 'Pancit', category: 'x'.repeat(51), selling_price: 100 }],
    ['a missing price', { item_name: 'Pancit' }],
    ['a price of 0', { item_name: 'Pancit', selling_price: 0 }],
    ['a negative price', { item_name: 'Pancit', selling_price: -5 }],
    ['a price that is not a number', { item_name: 'Pancit', selling_price: 'abc' }],
    ['a price over 1,000,000', { item_name: 'Pancit', selling_price: 1000001 }],
    ['an availability that is not true or false', { item_name: 'Pancit', selling_price: 100, is_available: 'maybe' }],
  ])('refuses %s', async (_name, body) => {
    const before = await count('menu_items');
    const res = await createItem(body);
    expect(res.status).toBe(400);
    expect(await count('menu_items')).toBe(before);
  });

  it('accepts the smallest price, 0.01', async () => {
    const res = await createItem({ item_name: 'Sample Sip', selling_price: 0.01 });
    expect(res.status).toBe(201);
    expect(Number(res.body.item.selling_price)).toBe(0.01);
  });

  it('refuses the same name in the same category, ignoring capital letters', async () => {
    const res = await createItem({ item_name: 'chicken adobo', category: 'main', selling_price: 100 });
    expect(res.status).toBe(409);
    expect(msg(res)).toContain('already exists');
    expect(await count('menu_items')).toBe(4);
  });

  it('is for the owner only', async () => {
    const body = { item_name: 'Pancit', selling_price: 120 };
    expect((await api().post(MENU).set(auth(s.tokens.cashierA)).send(body)).status).toBe(403);
    expect((await api().post(MENU).set(auth(s.tokens.kitchenA)).send(body)).status).toBe(403);
    expect((await api().post(MENU).send(body)).status).toBe(401);
    expect(await count('menu_items')).toBe(4);
  });
});

describe('editing a menu item', () => {
  it('changes name, category and price', async () => {
    const res = await editItem(s.items.tea, { item_name: 'Lemon Tea', category: 'Drinks', selling_price: 55 });
    expect(res.status).toBe(200);
    expect(res.body.message).toBe('Menu item updated');
    expect(res.body.item).toMatchObject({ item_name: 'Lemon Tea', category: 'Drinks' });
    expect(Number(res.body.item.selling_price)).toBe(55);
  });

  it('leaves what was not sent as it was', async () => {
    const res = await editItem(s.items.tea, { selling_price: 50 });
    expect(res.body.item).toMatchObject({ item_name: 'Iced Tea', category: 'Main', is_available: true });
  });

  it('hides an item from cashiers and shows it again', async () => {
    expect((await editItem(s.items.tea, { is_available: false })).body.item.is_available).toBe(false);
    const hidden = await api().get(MENU).set(auth(s.tokens.cashierA));
    expect(hidden.body.map((i) => i.item_name)).not.toContain('Iced Tea');

    expect((await editItem(s.items.tea, { is_available: true })).body.item.is_available).toBe(true);
    const shown = await api().get(MENU).set(auth(s.tokens.cashierA));
    expect(shown.body.map((i) => i.item_name)).toContain('Iced Tea');
  });

  it('a price change does not touch what old sales were charged', async () => {
    const tx = await addSaleOf(s.items.adobo, { price: 149 });
    await editItem(s.items.adobo, { selling_price: 200 });
    const [line] = await rows('SELECT unit_price FROM transaction_items WHERE transaction_id = $1', [tx]);
    expect(Number(line.unit_price)).toBe(149);
    expect(Number((await itemRow(s.items.adobo)).selling_price)).toBe(200);
  });

  it('refuses a name already used in the same category, but allows keeping its own name', async () => {
    const clash = await editItem(s.items.tea, { item_name: 'chicken adobo' });
    expect(clash.status).toBe(409);
    expect((await itemRow(s.items.tea)).item_name).toBe('Iced Tea');

    const same = await editItem(s.items.adobo, { item_name: 'Chicken Adobo', selling_price: 150 });
    expect(same.status).toBe(200);
  });

  it.each([
    ['an empty name', { item_name: '' }],
    ['a name of only spaces', { item_name: '   ' }],
    ['a name over 100 characters', { item_name: 'x'.repeat(101) }],
    ['a price of 0', { selling_price: 0 }],
    ['a price that is not a number', { selling_price: 'abc' }],
    ['an availability that is not true or false', { is_available: 'maybe' }],
  ])('refuses %s and changes nothing', async (_name, body) => {
    const res = await editItem(s.items.tea, body);
    expect(res.status).toBe(400);
    expect((await itemRow(s.items.tea)).item_name).toBe('Iced Tea');
    expect(Number((await itemRow(s.items.tea)).selling_price)).toBe(45);
  });

  it('answers 404 for an item that does not exist', async () => {
    expect((await editItem(9999, { selling_price: 10 })).status).toBe(404);
  });

  it('is for the owner only', async () => {
    expect((await api().put(`${MENU}/${s.items.tea}`).set(auth(s.tokens.cashierA)).send({ selling_price: 1 })).status).toBe(403);
    expect((await api().put(`${MENU}/${s.items.tea}`).set(auth(s.tokens.kitchenA)).send({ selling_price: 1 })).status).toBe(403);
    expect((await api().put(`${MENU}/${s.items.tea}`).send({ selling_price: 1 })).status).toBe(401);
    expect(Number((await itemRow(s.items.tea)).selling_price)).toBe(45);
  });
});

describe('deleting a menu item', () => {
  it('deletes an item that was never sold, with its recipe and forecast rows', async () => {
    await pool.query(
      `INSERT INTO ai_forecasts (branch_id, item_id, computed_date, moving_avg_qty, trend_label)
       VALUES ($1, $2, CURRENT_DATE, 3, 'stable')`,
      [s.branchA, s.items.adobo]
    );
    const res = await api().delete(`${MENU}/${s.items.adobo}`).set(owner());
    expect(res.status).toBe(200);
    expect(res.body.message).toBe('Menu item deleted');
    expect(await itemRow(s.items.adobo)).toBeUndefined();
    expect(await count('bill_of_materials', 'item_id = $1', [s.items.adobo])).toBe(0);
    expect(await count('ai_forecasts', 'item_id = $1', [s.items.adobo])).toBe(0);
  });

  it('refuses to delete an item that has been sold, and says to hide it instead', async () => {
    await addSaleOf(s.items.tea, { price: 45 });
    const res = await api().delete(`${MENU}/${s.items.tea}`).set(owner());
    expect(res.status).toBe(409);
    expect(msg(res)).toContain('Hide it from the menu instead');
    expect(await itemRow(s.items.tea)).toBeTruthy();
  });

  it('an item that was sold can still be hidden', async () => {
    await addSaleOf(s.items.tea, { price: 45 });
    const res = await editItem(s.items.tea, { is_available: false });
    expect(res.status).toBe(200);
    expect(res.body.item.is_available).toBe(false);
  });

  it('answers 404 for an item that does not exist', async () => {
    expect((await api().delete(`${MENU}/9999`).set(owner())).status).toBe(404);
  });

  it('is for the owner only', async () => {
    expect((await api().delete(`${MENU}/${s.items.tea}`).set(auth(s.tokens.cashierA))).status).toBe(403);
    expect((await api().delete(`${MENU}/${s.items.tea}`).set(auth(s.tokens.kitchenA))).status).toBe(403);
    expect((await api().delete(`${MENU}/${s.items.tea}`)).status).toBe(401);
    expect(await itemRow(s.items.tea)).toBeTruthy();
  });
});

describe('reading a recipe and its cost', () => {
  it('lists the ingredients of a recipe with name, unit and unit cost', async () => {
    const lines = await bomOf(s.items.adobo);
    expect(lines).toHaveLength(2);
    const chicken = lines.find((l) => l.ingredient_id === s.ingredients.chicken);
    expect(chicken).toMatchObject({ ingredient_name: 'Chicken Thigh', ingredient_unit: 'kg' });
    expect(Number(chicken.quantity_per_unit)).toBe(0.25);
    expect(Number(chicken.unit_cost)).toBe(180);
  });

  it('the seeded adobo recipe costs 47.70 per plate (0.25 kg chicken + 0.03 L soy sauce)', async () => {
    expect(costOf(await bomOf(s.items.adobo))).toBeCloseTo(47.7, 2);
  });

  it('an item with no recipe has an empty list', async () => {
    expect(await bomOf(s.items.tea)).toEqual([]);
  });

  it('answers 404 for an item that does not exist', async () => {
    expect((await api().get(`${MENU}/9999/bom`).set(owner())).status).toBe(404);
  });

  it('is for the owner only', async () => {
    expect((await api().get(`${MENU}/${s.items.adobo}/bom`).set(auth(s.tokens.cashierA))).status).toBe(403);
    expect((await api().get(`${MENU}/${s.items.adobo}/bom`).set(auth(s.tokens.kitchenA))).status).toBe(403);
    expect((await api().get(`${MENU}/${s.items.adobo}/bom`)).status).toBe(401);
  });
});

describe('adding one ingredient to a recipe', () => {
  const add = (itemId, body) => api().post(`${MENU}/${itemId}/bom`).set(owner()).send(body);

  it('adds an ingredient and takes the unit from the ingredient, not from the request', async () => {
    const res = await add(s.items.tea, { ingredient_id: s.ingredients.salt, quantity_per_unit: 5, unit: 'kg' });
    expect(res.status).toBe(201);
    expect(res.body.message).toBe('Ingredient added to recipe');
    expect(res.body.entry.unit).toBe('g');
    expect(Number(res.body.entry.quantity_per_unit)).toBe(5);
    expect(await bomRows(s.items.tea)).toHaveLength(1);
  });

  it('refuses an ingredient that is already in the recipe', async () => {
    const res = await add(s.items.adobo, { ingredient_id: s.ingredients.chicken, quantity_per_unit: 1 });
    expect(res.status).toBe(409);
    expect(msg(res)).toContain('already in this item');
    expect(await bomRows(s.items.adobo)).toHaveLength(2);
  });

  it('answers 404 for an item or an ingredient that does not exist', async () => {
    expect((await add(9999, { ingredient_id: s.ingredients.salt, quantity_per_unit: 1 })).status).toBe(404);
    const noIngredient = await add(s.items.tea, { ingredient_id: 9999, quantity_per_unit: 1 });
    expect(noIngredient.status).toBe(404);
    expect(msg(noIngredient)).toBe('Ingredient not found');
  });

  it.each([
    ['a missing ingredient', { quantity_per_unit: 1 }],
    ['a missing quantity', { ingredient_id: 1 }],
    ['a quantity of 0', { ingredient_id: 1, quantity_per_unit: 0 }],
    ['a negative quantity', { ingredient_id: 1, quantity_per_unit: -2 }],
    ['a quantity that is not a number', { ingredient_id: 1, quantity_per_unit: 'abc' }],
  ])('refuses %s', async (_name, body) => {
    const res = await add(s.items.tea, body);
    expect(res.status).toBe(400);
    expect(await bomRows(s.items.tea)).toHaveLength(0);
  });

  it('is for the owner only', async () => {
    const body = { ingredient_id: s.ingredients.salt, quantity_per_unit: 1 };
    expect((await api().post(`${MENU}/${s.items.tea}/bom`).set(auth(s.tokens.cashierA)).send(body)).status).toBe(403);
    expect((await api().post(`${MENU}/${s.items.tea}/bom`).set(auth(s.tokens.kitchenA)).send(body)).status).toBe(403);
    expect(await bomRows(s.items.tea)).toHaveLength(0);
  });
});

describe('changing or removing one recipe line', () => {
  const lineOf = async (itemId, ingredientId) =>
    (await rows('SELECT * FROM bill_of_materials WHERE item_id = $1 AND ingredient_id = $2', [itemId, ingredientId]))[0];

  it('changes the quantity and the note of a line', async () => {
    const line = await lineOf(s.items.adobo, s.ingredients.chicken);
    const res = await api().put(`${BOM}/${line.bom_id}`).set(owner()).send({ quantity_per_unit: 0.3, notes: 'bigger plate' });
    expect(res.status).toBe(200);
    expect(res.body.message).toBe('Recipe entry updated');
    expect(Number(res.body.entry.quantity_per_unit)).toBe(0.3);
    expect(res.body.entry.notes).toBe('bigger plate');
  });

  it('a changed quantity changes the cost of the item', async () => {
    const line = await lineOf(s.items.adobo, s.ingredients.chicken);
    await api().put(`${BOM}/${line.bom_id}`).set(owner()).send({ quantity_per_unit: 0.5 });
    expect(costOf(await bomOf(s.items.adobo))).toBeCloseTo(0.5 * 180 + 0.03 * 90, 2);
  });

  it('removes a line', async () => {
    const line = await lineOf(s.items.adobo, s.ingredients.soy);
    const res = await api().delete(`${BOM}/${line.bom_id}`).set(owner());
    expect(res.status).toBe(200);
    expect(res.body.message).toBe('Ingredient removed from recipe');
    expect(await bomRows(s.items.adobo)).toHaveLength(1);
  });

  it('answers 404 for a line that does not exist', async () => {
    expect((await api().put(`${BOM}/9999`).set(owner()).send({ quantity_per_unit: 1 })).status).toBe(404);
    expect((await api().delete(`${BOM}/9999`).set(owner())).status).toBe(404);
  });

  it('is for the owner only', async () => {
    const line = await lineOf(s.items.adobo, s.ingredients.chicken);
    for (const token of [s.tokens.cashierA, s.tokens.kitchenA]) {
      expect((await api().put(`${BOM}/${line.bom_id}`).set(auth(token)).send({ quantity_per_unit: 9 })).status).toBe(403);
      expect((await api().delete(`${BOM}/${line.bom_id}`).set(auth(token))).status).toBe(403);
    }
    expect((await api().delete(`${BOM}/${line.bom_id}`)).status).toBe(401);
    expect(Number((await lineOf(s.items.adobo, s.ingredients.chicken)).quantity_per_unit)).toBe(0.25);
  });
});

describe('saving a whole recipe', () => {
  it('replaces every line of the recipe', async () => {
    const res = await saveRecipe(s.items.adobo, { lines: [{ ingredient_id: s.ingredients.salt, quantity_per_unit: 2 }] });
    expect(res.status).toBe(200);
    expect(res.body.message).toBe('Recipe saved');
    const lines = await bomRows(s.items.adobo);
    expect(lines).toHaveLength(1);
    expect(lines[0].ingredient_id).toBe(s.ingredients.salt);
    expect(Number(lines[0].quantity_per_unit)).toBe(2);
  });

  it('an empty list clears the recipe', async () => {
    expect((await saveRecipe(s.items.adobo, { lines: [] })).status).toBe(200);
    expect(await bomRows(s.items.adobo)).toHaveLength(0);
  });

  it('can change the selling price in the same save', async () => {
    const res = await saveRecipe(s.items.adobo, {
      lines: [{ ingredient_id: s.ingredients.chicken, quantity_per_unit: 0.3 }],
      selling_price: 175,
    });
    expect(res.status).toBe(200);
    expect(Number((await itemRow(s.items.adobo)).selling_price)).toBe(175);
  });

  it('leaves the price alone when none is sent', async () => {
    await saveRecipe(s.items.adobo, { lines: [] });
    expect(Number((await itemRow(s.items.adobo)).selling_price)).toBe(149);
  });

  it('rounds quantities to 3 decimals and takes units from the ingredients', async () => {
    await saveRecipe(s.items.tea, { lines: [{ ingredient_id: s.ingredients.soy, quantity_per_unit: 0.1236 }] });
    const [line] = await bomRows(s.items.tea);
    expect(Number(line.quantity_per_unit)).toBe(0.124);
    expect(line.unit).toBe('L');
  });

  it('the new recipe sets the new cost: 0.5 kg chicken + 0.03 L soy sauce is 92.70', async () => {
    await saveRecipe(s.items.adobo, {
      lines: [
        { ingredient_id: s.ingredients.chicken, quantity_per_unit: 0.5 },
        { ingredient_id: s.ingredients.soy, quantity_per_unit: 0.03 },
      ],
    });
    expect(costOf(await bomOf(s.items.adobo))).toBeCloseTo(92.7, 2);
  });

  it('refuses the same ingredient twice and changes nothing', async () => {
    const res = await saveRecipe(s.items.adobo, {
      lines: [
        { ingredient_id: s.ingredients.salt, quantity_per_unit: 1 },
        { ingredient_id: s.ingredients.salt, quantity_per_unit: 2 },
      ],
    });
    expect(res.status).toBe(400);
    expect(msg(res)).toBe('An ingredient can only appear once in a recipe.');
    expect(await bomRows(s.items.adobo)).toHaveLength(2);
  });

  it('refuses an ingredient that does not exist, and the old recipe and price stay as they were', async () => {
    const res = await saveRecipe(s.items.adobo, {
      lines: [{ ingredient_id: 9999, quantity_per_unit: 1 }],
      selling_price: 999,
    });
    expect(res.status).toBe(400);
    expect(msg(res)).toBe('One or more ingredients no longer exist.');
    expect(await bomRows(s.items.adobo)).toHaveLength(2);
    expect(Number((await itemRow(s.items.adobo)).selling_price)).toBe(149);
  });

  it('answers 404 for an item that does not exist', async () => {
    const res = await saveRecipe(9999, { lines: [] });
    expect(res.status).toBe(404);
    expect(msg(res)).toBe('Menu item not found');
  });

  it('accepts 50 ingredients and refuses 51', async () => {
    const { rows: made } = await pool.query(
      `INSERT INTO ingredients (ingredient_name, unit, unit_cost)
       SELECT 'Bulk ' || g, 'g', 1 FROM generate_series(1, 50) g RETURNING ingredient_id`
    );
    const lines = made.map((r) => ({ ingredient_id: r.ingredient_id, quantity_per_unit: 1 }));

    expect((await saveRecipe(s.items.tea, { lines })).status).toBe(200);
    expect(await bomRows(s.items.tea)).toHaveLength(50);

    const tooMany = await saveRecipe(s.items.sample, { lines: [...lines, { ingredient_id: s.ingredients.salt, quantity_per_unit: 1 }] });
    expect(tooMany.status).toBe(400);
    expect(msg(tooMany)).toContain('at most 50');
    expect(await bomRows(s.items.sample)).toHaveLength(0);
  });

  it.each([
    ['lines that are not a list', { lines: 'chicken' }],
    ['no lines at all', {}],
    ['a quantity of 0', { lines: [{ ingredient_id: 1, quantity_per_unit: 0 }] }],
    ['a quantity under 0.001', { lines: [{ ingredient_id: 1, quantity_per_unit: 0.0004 }] }],
    ['a quantity that is not a number', { lines: [{ ingredient_id: 1, quantity_per_unit: 'abc' }] }],
    ['a quantity over 100,000', { lines: [{ ingredient_id: 1, quantity_per_unit: 100001 }] }],
    ['an ingredient id of 0', { lines: [{ ingredient_id: 0, quantity_per_unit: 1 }] }],
    ['a price of 0', { lines: [], selling_price: 0 }],
  ])('refuses %s and keeps the recipe', async (_name, body) => {
    const res = await saveRecipe(s.items.adobo, body);
    expect(res.status).toBe(400);
    expect(await bomRows(s.items.adobo)).toHaveLength(2);
  });

  it('is for the owner only', async () => {
    const body = { lines: [] };
    expect((await api().put(`${MENU}/${s.items.adobo}/recipe`).set(auth(s.tokens.cashierA)).send(body)).status).toBe(403);
    expect((await api().put(`${MENU}/${s.items.adobo}/recipe`).set(auth(s.tokens.kitchenA)).send(body)).status).toBe(403);
    expect((await api().put(`${MENU}/${s.items.adobo}/recipe`).send(body)).status).toBe(401);
    expect(await bomRows(s.items.adobo)).toHaveLength(2);
  });
});

describe('ingredients', () => {
  const create = (body) => api().post(INGREDIENTS).set(owner()).send(body);
  const edit = (id, body) => api().put(`${INGREDIENTS}/${id}`).set(owner()).send(body);

  it('lists ingredients by name', async () => {
    const res = await api().get(INGREDIENTS).set(owner());
    expect(res.status).toBe(200);
    expect(res.body.map((i) => i.ingredient_name)).toEqual(['Chicken Thigh', 'Salt', 'Soy Sauce']);
  });

  it('reads one ingredient and answers 404 for one that does not exist', async () => {
    const res = await api().get(`${INGREDIENTS}/${s.ingredients.chicken}`).set(owner());
    expect(res.status).toBe(200);
    expect(res.body.ingredient_name).toBe('Chicken Thigh');
    expect((await api().get(`${INGREDIENTS}/9999`).set(owner())).status).toBe(404);
  });

  it('creates an ingredient and works out whether it is a weight, volume or count', async () => {
    const res = await create({ ingredient_name: 'Garlic', unit: 'kg', unit_cost: 120, supplier_name: 'Palengke' });
    expect(res.status).toBe(201);
    expect(res.body.message).toBe('Ingredient created');
    expect(res.body.ingredient).toMatchObject({ ingredient_name: 'Garlic', unit: 'kg', supplier_name: 'Palengke', unit_type: 'weight' });
    expect(Number(res.body.ingredient.unit_cost)).toBe(120);
  });

  it('allows a cost of 0', async () => {
    expect((await create({ ingredient_name: 'Free Water', unit: 'L', unit_cost: 0 })).status).toBe(201);
  });

  it.each([
    ['a missing name', { unit: 'kg', unit_cost: 1 }],
    ['a unit that is not on the list', { ingredient_name: 'Garlic', unit: 'furlong', unit_cost: 1 }],
    ['a missing unit', { ingredient_name: 'Garlic', unit_cost: 1 }],
    ['a negative cost', { ingredient_name: 'Garlic', unit: 'kg', unit_cost: -1 }],
    ['a cost that is not a number', { ingredient_name: 'Garlic', unit: 'kg', unit_cost: 'abc' }],
    ['a missing cost', { ingredient_name: 'Garlic', unit: 'kg' }],
  ])('refuses %s', async (_name, body) => {
    const res = await create(body);
    expect(res.status).toBe(400);
    expect(await count('ingredients')).toBe(3);
  });

  it('changes the name, cost and supplier', async () => {
    const res = await edit(s.ingredients.salt, { ingredient_name: 'Rock Salt', unit_cost: 0.2, supplier_name: 'Mang Tony' });
    expect(res.status).toBe(200);
    expect(res.body.message).toBe('Ingredient updated');
    expect(res.body.ingredient).toMatchObject({ ingredient_name: 'Rock Salt', supplier_name: 'Mang Tony' });
    expect(Number(res.body.ingredient.unit_cost)).toBe(0.2);
  });

  it('a new ingredient cost changes the cost of every recipe that uses it', async () => {
    await edit(s.ingredients.chicken, { unit_cost: 200 });
    expect(costOf(await bomOf(s.items.adobo))).toBeCloseTo(0.25 * 200 + 0.03 * 90, 2);
  });

  it('changes the unit of an ingredient that nothing uses', async () => {
    const made = await create({ ingredient_name: 'Garlic', unit: 'kg', unit_cost: 1 });
    const res = await edit(made.body.ingredient.ingredient_id, { unit: 'g' });
    expect(res.status).toBe(200);
    expect(res.body.ingredient.unit).toBe('g');
  });

  it('refuses a new unit while the ingredient is in a recipe or in stock', async () => {
    const res = await edit(s.ingredients.chicken, { unit: 'g' });
    expect(res.status).toBe(400);
    expect(msg(res)).toContain("Unit can't be changed");
    expect((await ingredientRow(s.ingredients.chicken)).unit).toBe('kg');
  });

  it('sending the unit it already has is fine even while it is in use', async () => {
    expect((await edit(s.ingredients.chicken, { unit: 'kg', unit_cost: 190 })).status).toBe(200);
  });

  it.each([
    ['an empty name', { ingredient_name: '' }],
    ['a name of only spaces', { ingredient_name: '   ' }],
    ['a name over 100 characters', { ingredient_name: 'x'.repeat(101) }],
    ['a unit that is not on the list', { unit: 'furlong' }],
    ['a negative cost', { unit_cost: -1 }],
    ['a cost over 1,000,000', { unit_cost: 1000001 }],
  ])('refuses %s when editing', async (_name, body) => {
    const res = await edit(s.ingredients.salt, body);
    expect(res.status).toBe(400);
    expect((await ingredientRow(s.ingredients.salt)).ingredient_name).toBe('Salt');
  });

  it('answers 404 when editing or deleting an ingredient that does not exist', async () => {
    expect((await edit(9999, { unit_cost: 1 })).status).toBe(404);
    expect((await api().delete(`${INGREDIENTS}/9999`).set(owner())).status).toBe(404);
  });

  it('deletes an ingredient that nothing uses', async () => {
    const made = await create({ ingredient_name: 'Garlic', unit: 'kg', unit_cost: 1 });
    const res = await api().delete(`${INGREDIENTS}/${made.body.ingredient.ingredient_id}`).set(owner());
    expect(res.status).toBe(200);
    expect(res.body.message).toBe('Ingredient deleted');
    expect(await count('ingredients')).toBe(3);
  });

  it('refuses to delete an ingredient used in a recipe or kept in stock', async () => {
    const inRecipe = await api().delete(`${INGREDIENTS}/${s.ingredients.chicken}`).set(owner());
    expect(inRecipe.status).toBe(400);
    expect(msg(inRecipe)).toContain('used in a recipe or has inventory records');

    // Salt is in stock at Branch A but in no recipe.
    const inStock = await api().delete(`${INGREDIENTS}/${s.ingredients.salt}`).set(owner());
    expect(inStock.status).toBe(400);
    expect(await ingredientRow(s.ingredients.salt)).toBeTruthy();
  });

  it('is for the owner only', async () => {
    for (const token of [s.tokens.cashierA, s.tokens.kitchenA]) {
      expect((await api().get(INGREDIENTS).set(auth(token))).status).toBe(403);
      expect((await api().post(INGREDIENTS).set(auth(token)).send({ ingredient_name: 'X', unit: 'kg', unit_cost: 1 })).status).toBe(403);
      expect((await api().put(`${INGREDIENTS}/${s.ingredients.salt}`).set(auth(token)).send({ unit_cost: 9 })).status).toBe(403);
      expect((await api().delete(`${INGREDIENTS}/${s.ingredients.salt}`).set(auth(token))).status).toBe(403);
    }
    expect((await api().get(INGREDIENTS)).status).toBe(401);
    expect(await count('ingredients')).toBe(3);
  });
});

describe('menu photos', () => {
  const PATH_FORMAT = /^menu-items\/[0-9a-f-]{36}\.webp$/;

  it.each([
    ['png', 'image/png', 'dish.png'],
    ['jpeg', 'image/jpeg', 'dish.jpg'],
    ['webp', 'image/webp', 'dish.webp'],
  ])('accepts a %s photo and stores it as WEBP', async (format, contentType, filename) => {
    const res = await createWithPhoto({ item_name: 'Photo Dish', selling_price: '120' }, await picture(format), { filename, contentType });
    expect(res.status).toBe(201);
    expect(fakeStorage.uploads).toHaveLength(1);
    expect(fakeStorage.uploads[0].path).toMatch(PATH_FORMAT);
    expect(fakeStorage.uploads[0].options.contentType).toBe('image/webp');
    expect(res.body.item.image_url).toContain('/object/public/');
    expect(res.body.item.image_url).toContain(fakeStorage.uploads[0].path);
  });

  it('shrinks a big photo to fit inside 800 pixels and keeps its shape', async () => {
    await createWithPhoto({ item_name: 'Big Photo', selling_price: '120' }, await picture('png', 2000, 1000));
    const stored = await sharp(fakeStorage.uploads[0].data).metadata();
    expect(stored.format).toBe('webp');
    expect(stored.width).toBe(800);
    expect(stored.height).toBe(400);
  });

  it('does not stretch a small photo', async () => {
    await createWithPhoto({ item_name: 'Small Photo', selling_price: '120' }, await picture('png', 40, 30));
    const stored = await sharp(fakeStorage.uploads[0].data).metadata();
    expect([stored.width, stored.height]).toEqual([40, 30]);
  });

  it('never uses the name of the uploaded file', async () => {
    await createWithPhoto({ item_name: 'Odd Name', selling_price: '120' }, await picture('png'), { filename: '../../evil name.png' });
    expect(fakeStorage.uploads[0].path).toMatch(PATH_FORMAT);
    expect(fakeStorage.uploads[0].path).not.toContain('evil');
  });

  it('refuses a file type that is not JPEG, PNG or WEBP', async () => {
    const gif = Buffer.from('GIF89a' + 'x'.repeat(40));
    const res = await createWithPhoto({ item_name: 'Gif Dish', selling_price: '120' }, gif, { filename: 'a.gif', contentType: 'image/gif' });
    expect(res.status).toBe(400);
    expect(msg(res)).toBe('Only JPEG, PNG, or WEBP images are allowed');
    expect(await count('menu_items', "item_name = 'Gif Dish'")).toBe(0);
    expect(fakeStorage.uploads).toHaveLength(0);
  });

  it('refuses a file that says it is a picture but is not', async () => {
    const res = await createWithPhoto({ item_name: 'Fake Photo', selling_price: '120' }, Buffer.from('this is plain text, not a picture at all'));
    expect(res.status).toBe(400);
    expect(msg(res)).toContain('not a valid JPEG, PNG, or WEBP image');
    expect(await count('menu_items', "item_name = 'Fake Photo'")).toBe(0);
    expect(fakeStorage.uploads).toHaveLength(0);
  });

  it('refuses a damaged picture that only starts like a PNG', async () => {
    const damaged = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(20, 7)]);
    const res = await createWithPhoto({ item_name: 'Damaged Photo', selling_price: '120' }, damaged);
    expect(res.status).toBe(400);
    expect(msg(res)).toContain("couldn't be read");
    expect(await count('menu_items', "item_name = 'Damaged Photo'")).toBe(0);
  });

  it('when the storage service fails, answers 502 and does not create the item', async () => {
    fakeStorage.failUpload = true;
    const res = await createWithPhoto({ item_name: 'Lost Photo', selling_price: '120' }, await picture('png'));
    expect(res.status).toBe(502);
    expect(await count('menu_items', "item_name = 'Lost Photo'")).toBe(0);
  });

  it('a duplicate name is refused before any photo is uploaded', async () => {
    const res = await createWithPhoto({ item_name: 'Chicken Adobo', category: 'Main', selling_price: '120' }, await picture('png'));
    expect(res.status).toBe(409);
    expect(fakeStorage.uploads).toHaveLength(0);
  });

  it('a cashier cannot upload a photo', async () => {
    const res = await withPhoto(
      api().post(MENU).set(auth(s.tokens.cashierA)),
      { item_name: 'Sneaky', selling_price: '1' },
      await picture('png')
    );
    expect(res.status).toBe(403);
    expect(fakeStorage.uploads).toHaveLength(0);
  });

  it('a new photo replaces the old one and the old file is removed from storage', async () => {
    const made = await createWithPhoto({ item_name: 'Photo Dish', selling_price: '120' }, await picture('png'));
    const oldPath = fakeStorage.uploads[0].path;
    const oldUrl = made.body.item.image_url;

    const res = await editWithPhoto(made.body.item.item_id, { selling_price: '130' }, await picture('jpeg'), { filename: 'b.jpg', contentType: 'image/jpeg' });
    expect(res.status).toBe(200);
    expect(res.body.item.image_url).not.toBe(oldUrl);
    expect(res.body.item.image_url).toContain(fakeStorage.uploads[1].path);
    await vi.waitFor(() => expect(fakeStorage.removed).toContain(oldPath));
  });

  it('editing without a photo keeps the photo it has', async () => {
    const made = await createWithPhoto({ item_name: 'Photo Dish', selling_price: '120' }, await picture('png'));
    const res = await editItem(made.body.item.item_id, { selling_price: 130 });
    expect(res.status).toBe(200);
    expect(res.body.item.image_url).toBe(made.body.item.image_url);
    expect(fakeStorage.removed).toHaveLength(0);
  });

  it('deleting an item removes its photo from storage', async () => {
    const made = await createWithPhoto({ item_name: 'Photo Dish', selling_price: '120' }, await picture('png'));
    const res = await api().delete(`${MENU}/${made.body.item.item_id}`).set(owner());
    expect(res.status).toBe(200);
    await vi.waitFor(() => expect(fakeStorage.removed).toContain(fakeStorage.uploads[0].path));
  });
});

describe('known gaps: each fails until the matching fix is applied', () => {
  // The same family as the tables and inventory gaps: a huge or non-numeric id becomes a 500 error.
  const idCalls = {
    'GET /menu-items/:id': (id) => api().get(`${MENU}/${id}`).set(owner()),
    'PUT /menu-items/:id': (id) => editItem(id, { item_name: 'X' }),
    'DELETE /menu-items/:id': (id) => api().delete(`${MENU}/${id}`).set(owner()),
    'GET /menu-items/:id/bom': (id) => api().get(`${MENU}/${id}/bom`).set(owner()),
    'POST /menu-items/:id/bom': (id) =>
      api().post(`${MENU}/${id}/bom`).set(owner()).send({ ingredient_id: s.ingredients.salt, quantity_per_unit: 1 }),
    'PUT /menu-items/:id/recipe': (id) => saveRecipe(id, { lines: [] }),
    'PUT /bom/:id': (id) => api().put(`${BOM}/${id}`).set(owner()).send({ quantity_per_unit: 1 }),
    'DELETE /bom/:id': (id) => api().delete(`${BOM}/${id}`).set(owner()),
    'GET /ingredients/:id': (id) => api().get(`${INGREDIENTS}/${id}`).set(owner()),
    'PUT /ingredients/:id': (id) => api().put(`${INGREDIENTS}/${id}`).set(owner()).send({ ingredient_name: 'X' }),
    'DELETE /ingredients/:id': (id) => api().delete(`${INGREDIENTS}/${id}`).set(owner()),
  };
  for (const [label, call] of Object.entries(idCalls)) {
    it.each(['abc', '3000000000'])(`${label} with id %s answers 400 or 404, never a server error`, async (id) => {
      const res = await call(id);
      expect([400, 404]).toContain(res.status);
    });
  }

  it.each([
    ['a quantity of -1', -1],
    ['a quantity of 0', 0],
    ['a quantity that is not a number', 'abc'],
  ])('editing a recipe line refuses %s', async (_name, quantity) => {
    const [line] = await rows('SELECT bom_id FROM bill_of_materials WHERE item_id = $1 AND ingredient_id = $2', [s.items.adobo, s.ingredients.chicken]);
    const res = await api().put(`${BOM}/${line.bom_id}`).set(owner()).send({ quantity_per_unit: quantity });
    expect(res.status).toBe(400);
    expect((await rows('SELECT quantity_per_unit FROM bill_of_materials WHERE bom_id = $1', [line.bom_id]))[0].quantity_per_unit).toBe('0.250');
  });

  it('adding a recipe line refuses a quantity too big for the database', async () => {
    const res = await api().post(`${MENU}/${s.items.tea}/bom`).set(owner()).send({ ingredient_id: s.ingredients.salt, quantity_per_unit: 99999999 });
    expect(res.status).toBe(400);
  });

  it('saving a recipe refuses an ingredient id too big for the database', async () => {
    const res = await saveRecipe(s.items.adobo, { lines: [{ ingredient_id: 3000000000, quantity_per_unit: 1 }] });
    expect(res.status).toBe(400);
  });

  it('refuses a new ingredient whose name is only spaces', async () => {
    const res = await api().post(INGREDIENTS).set(owner()).send({ ingredient_name: '   ', unit: 'kg', unit_cost: 1 });
    expect(res.status).toBe(400);
    expect(await count('ingredients')).toBe(3);
  });

  it('refuses a new ingredient whose cost is too big for the database', async () => {
    const res = await api().post(INGREDIENTS).set(owner()).send({ ingredient_name: 'Gold Dust', unit: 'g', unit_cost: 99999999999 });
    expect(res.status).toBe(400);
  });

  it('answers 400 or 409 for an ingredient name that already exists, not a server error', async () => {
    const res = await api().post(INGREDIENTS).set(owner()).send({ ingredient_name: 'Chicken Thigh', unit: 'kg', unit_cost: 1 });
    expect([400, 409]).toContain(res.status);
    expect(await count('ingredients')).toBe(3);
  });

  it('answers 400 or 409 for a menu item name that exists in another category, not a server error', async () => {
    const res = await createItem({ item_name: 'Chicken Adobo', category: 'Dessert', selling_price: 100 });
    expect([400, 409]).toContain(res.status);
    expect(await count('menu_items')).toBe(4);
  });

  it('answers 400 or 413 for a photo over 5 MB, not a server error', async () => {
    const big = Buffer.alloc(5 * 1024 * 1024 + 1024, 1);
    const res = await createWithPhoto({ item_name: 'Huge Photo', selling_price: '120' }, big);
    expect([400, 413]).toContain(res.status);
    expect(await count('menu_items', "item_name = 'Huge Photo'")).toBe(0);
  });
});