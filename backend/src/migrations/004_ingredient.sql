BEGIN;

-- ============================================================
-- FILIPEE'S BISTRO
-- INGREDIENTS + BOM + BRANCH INVENTORY INITIALIZATION
-- Reference pricing: November 2026 estimates
-- Currency: PHP
-- ============================================================

-- 1. RESET INGREDIENT-RELATED DATA
-- Preserve menu items, branches, users and transaction history.

-- DELETE FROM public.stock_transfers;
-- DELETE FROM public.inventory_movements;
-- DELETE FROM public.inventory;
-- DELETE FROM public.bill_of_materials;
-- DELETE FROM public.ingredients;

-- 2. ENSURE DATA INTEGRITY

CREATE UNIQUE INDEX IF NOT EXISTS uq_ingredient_name
ON public.ingredients (ingredient_name);

CREATE UNIQUE INDEX IF NOT EXISTS uq_inventory_branch_ingredient
ON public.inventory (branch_id, ingredient_id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_bom_item_ingredient
ON public.bill_of_materials (item_id, ingredient_id);

-- 3. INSERT INGREDIENTS
-- unit_cost is PHP per g, mL or piece.
-- Prices are estimates, not confirmed Bauan supplier quotations.

INSERT INTO public.ingredients
    (ingredient_name, unit, unit_cost, supplier_name)
VALUES
    ('Fresh Noodles', 'g', 0.095, 'Local Noodle Supplier'),
    ('Bihon Noodles', 'g', 0.055, 'Grocery Supplier'),
    ('Canton Noodles', 'g', 0.095, 'Local Noodle Supplier'),

    ('Soup Stock', 'mL', 0.035, 'Kitchen Production'),
    ('Soy Sauce', 'mL', 0.065, 'Grocery Supplier'),
    ('Chami Sauce', 'mL', 0.120, 'Grocery Supplier'),
    ('Cooking Oil', 'mL', 0.103, 'Grocery Supplier'),

    ('General Seasoning', 'g', 0.180, 'Grocery Supplier'),
    ('Seasoning Mix 1', 'g', 0.250, 'Grocery Supplier'),
    ('Seasoning Mix 2', 'g', 0.250, 'Grocery Supplier'),
    ('Seasoning Mix 3', 'g', 0.250, 'Grocery Supplier'),
    ('Chili Powder', 'g', 0.350, 'Grocery Supplier'),
    ('Cornstarch', 'g', 0.090, 'Grocery Supplier'),

    ('Egg', 'pcs', 9.00, 'Local Poultry Supplier'),
    ('Boiled Egg', 'pcs', 9.00, 'Local Poultry Supplier'),

    ('Kikiam Flakes', 'g', 0.220, 'Local Food Supplier'),
    ('Kikiam', 'g', 0.220, 'Local Food Supplier'),
    ('Pork Liver', 'g', 0.25026, 'Local Meat Supplier'),
    ('Pupor', 'pcs', 8.00, 'Local Food Supplier'),

    ('Carrots', 'pcs', 1.50, 'Bauan Public Market'),
    ('Bottle Gourd (Upo)', 'pcs', 1.75, 'Bauan Public Market'),
    ('Cabbage', 'g', 0.095, 'Bauan Public Market'),

    ('Lechon Pork', 'g', 0.380, 'Local Meat Supplier'),
    ('Chicken Fillet', 'g', 0.230, 'Local Meat Supplier'),
    ('Pork Sisig', 'g', 0.320, 'Local Meat Supplier'),
    ('Shanghai Rolls', 'pcs', 5.00, 'Local Food Supplier'),
    ('Siomai', 'pcs', 5.00, 'Local Food Supplier'),

    ('Tapa', 'g', 0.380, 'Local Meat Supplier');

-- 4. ENSURE REQUIRED MENU ITEMS EXIST
-- Existing menu items are not deleted or repriced.

INSERT INTO public.menu_items
    (item_name, category, selling_price, is_available)
SELECT v.item_name, v.category, v.price, true
FROM (
    VALUES
        ('Lomi Special', 'Lomi', 98::numeric),
        ('Shanghai Lomi', 'Lomi', 100::numeric),
        ('Sisig Lomi', 'Lomi', 120::numeric),
        ('Lechon Lomi', 'Lomi', 120::numeric),
        ('Fried Chicken Lomi', 'Lomi', 150::numeric),
        ('Chicken Fillet Lomi', 'Lomi', 150::numeric),
        ('Vegi Lomi', 'Lomi', 120::numeric),
        ('Mini Fiesta', 'Lomi', 130::numeric),
        ('Lomi Fiesta', 'Lomi', 350::numeric),

        ('Chami Plain', 'Chami', 100::numeric),
        ('Shanghai Chami', 'Chami', 130::numeric),
        ('Sisig Chami', 'Chami', 130::numeric),
        ('Lechon Chami', 'Chami', 130::numeric),
        ('Tapa Chami', 'Chami', 130::numeric),
        ('Pupor Chami', 'Chami', 130::numeric),
        ('Fried Chicken Chami', 'Chami', 170::numeric),
        ('Chicken Fillet Chami', 'Chami', 150::numeric),

        ('Miki Guisado', 'Pansit', 98::numeric),
        ('Bihon', 'Pansit', 98::numeric),
        ('Canton', 'Pansit', 120::numeric),
        ('Miki Bihon', 'Pansit', 160::numeric),
        ('Canton Bihon', 'Pansit', 190::numeric)
) AS v(item_name, category, price)
WHERE NOT EXISTS (
    SELECT 1
    FROM public.menu_items m
    WHERE lower(trim(m.item_name)) = lower(trim(v.item_name))
);

-- 5. COMMON LOMI BASE RECIPE
-- Applied to all Lomi items.

INSERT INTO public.bill_of_materials
    (item_id, ingredient_id, quantity_per_unit, unit, notes)
SELECT
    m.item_id,
    i.ingredient_id,
    r.qty,
    r.unit,
    'Standard Lomi base recipe'
FROM public.menu_items m
CROSS JOIN (
    VALUES
        ('Fresh Noodles', 150::numeric, 'g'),
        ('Soup Stock', 300::numeric, 'mL'),
        ('Soy Sauce', 7.5::numeric, 'mL'),
        ('General Seasoning', 1.25::numeric, 'g'),
        ('Seasoning Mix 1', 1.25::numeric, 'g'),
        ('Seasoning Mix 2', 1.25::numeric, 'g'),
        ('Seasoning Mix 3', 1.25::numeric, 'g'),
        ('Cornstarch', 15::numeric, 'g'),
        ('Egg', 0.5::numeric, 'pcs')
) AS r(ingredient_name, qty, unit)
JOIN public.ingredients i
    ON i.ingredient_name = r.ingredient_name
WHERE m.category = 'Lomi';

-- LOMI TOPPINGS

INSERT INTO public.bill_of_materials
    (item_id, ingredient_id, quantity_per_unit, unit, notes)
SELECT
    m.item_id,
    i.ingredient_id,
    r.qty,
    r.unit,
    'Lomi topping'
FROM (
    VALUES
        ('Shanghai Lomi', 'Kikiam Flakes', 30::numeric, 'g'),
        ('Shanghai Lomi', 'Shanghai Rolls', 4::numeric, 'pcs'),

        ('Sisig Lomi', 'Pork Sisig', 80::numeric, 'g'),

        ('Lechon Lomi', 'Lechon Pork', 50::numeric, 'g'),

        ('Fried Chicken Lomi', 'Chicken Fillet', 50::numeric, 'g'),

        ('Chicken Fillet Lomi', 'Chicken Fillet', 50::numeric, 'g'),

        ('Vegi Lomi', 'Carrots', 1::numeric, 'pcs'),
        ('Vegi Lomi', 'Bottle Gourd (Upo)', 2::numeric, 'pcs'),

        ('Mini Fiesta', 'Kikiam Flakes', 30::numeric, 'g'),
        ('Mini Fiesta', 'Pork Liver', 4::numeric, 'pcs'),
        ('Mini Fiesta', 'Boiled Egg', 0.25::numeric, 'pcs'),
        ('Mini Fiesta', 'Pupor', 4::numeric, 'pcs'),

        ('Lomi Fiesta', 'Kikiam Flakes', 30::numeric, 'g'),
        ('Lomi Fiesta', 'Pork Liver', 5::numeric, 'pcs'),
        ('Lomi Fiesta', 'Boiled Egg', 0.25::numeric, 'pcs'),
        ('Lomi Fiesta', 'Pupor', 5::numeric, 'pcs')
) AS r(item_name, ingredient_name, qty, unit)
JOIN public.menu_items m
    ON m.item_name = r.item_name
JOIN public.ingredients i
    ON i.ingredient_name = r.ingredient_name;

-- 6. COMMON CHAMI BASE RECIPE

INSERT INTO public.bill_of_materials
    (item_id, ingredient_id, quantity_per_unit, unit, notes)
SELECT
    m.item_id,
    i.ingredient_id,
    r.qty,
    r.unit,
    'Standard Chami base recipe'
FROM public.menu_items m
CROSS JOIN (
    VALUES
        ('Fresh Noodles', 180::numeric, 'g'),
        ('Chami Sauce', 45::numeric, 'mL'),
        ('Chili Powder', 1.25::numeric, 'g'),
        ('Seasoning Mix 1', 1.25::numeric, 'g'),
        ('Seasoning Mix 2', 1.25::numeric, 'g'),
        ('Soup Stock', 250::numeric, 'mL'),
        ('Carrots', 4::numeric, 'pcs'),
        ('Bottle Gourd (Upo)', 6::numeric, 'pcs'),
        ('Cabbage', 30::numeric, 'g'),
        ('Cooking Oil', 15::numeric, 'mL')
) AS r(ingredient_name, qty, unit)
JOIN public.ingredients i
    ON i.ingredient_name = r.ingredient_name
WHERE m.category = 'Chami';

-- CHAMI TOPPINGS

INSERT INTO public.bill_of_materials
    (item_id, ingredient_id, quantity_per_unit, unit, notes)
SELECT
    m.item_id,
    i.ingredient_id,
    r.qty,
    r.unit,
    'Chami topping'
FROM (
    VALUES
        ('Lechon Chami', 'Lechon Pork', 50::numeric, 'g'),
        ('Chicken Fillet Chami', 'Chicken Fillet', 50::numeric, 'g'),
        ('Sisig Chami', 'Pork Sisig', 80::numeric, 'g'),
        ('Shanghai Chami', 'Shanghai Rolls', 8::numeric, 'pcs'),
        ('Pupor Chami', 'Siomai', 4::numeric, 'pcs'),
        ('Tapa Chami', 'Tapa', 50::numeric, 'g'),
        ('Fried Chicken Chami', 'Chicken Fillet', 50::numeric, 'g')
) AS r(item_name, ingredient_name, qty, unit)
JOIN public.menu_items m
    ON m.item_name = r.item_name
JOIN public.ingredients i
    ON i.ingredient_name = r.ingredient_name;

-- 7. MIKI GUISADO RECIPE

INSERT INTO public.bill_of_materials
    (item_id, ingredient_id, quantity_per_unit, unit, notes)
SELECT
    m.item_id,
    i.ingredient_id,
    r.qty,
    r.unit,
    'Guisado (soft and slightly sticky noodles) recipe'
FROM public.menu_items m
CROSS JOIN (
    VALUES
        ('Fresh Noodles', 180::numeric, 'g'),
        ('Soy Sauce', 15::numeric, 'mL'),
        ('Seasoning Mix 1', 1.25::numeric, 'g'),
        ('Seasoning Mix 2', 1.25::numeric, 'g'),
        ('Soup Stock', 150::numeric, 'mL'),
        ('Carrots', 4::numeric, 'pcs'),
        ('Bottle Gourd (Upo)', 6::numeric, 'pcs'),
        ('Cabbage', 30::numeric, 'g'),
        ('Cooking Oil', 15::numeric, 'mL'),
        ('Kikiam', 20::numeric, 'g'),
        ('Pupor', 2::numeric, 'pcs')
) AS r(ingredient_name, qty, unit)
JOIN public.ingredients i
    ON i.ingredient_name = r.ingredient_name
WHERE m.item_name = 'Miki Guisado';

-- 8. BIHON RECIPE

INSERT INTO public.bill_of_materials
    (item_id, ingredient_id, quantity_per_unit, unit, notes)
SELECT
    m.item_id,
    i.ingredient_id,
    r.qty,
    r.unit,
    'Bihon recipe'
FROM public.menu_items m
CROSS JOIN (
    VALUES
        ('Bihon Noodles', 75::numeric, 'g'),
        ('Soy Sauce', 22.5::numeric, 'mL'),
        ('Seasoning Mix 1', 2.5::numeric, 'g'),
        ('Seasoning Mix 2', 1.25::numeric, 'g'),
        ('Soup Stock', 300::numeric, 'mL'),
        ('Carrots', 4::numeric, 'pcs'),
        ('Bottle Gourd (Upo)', 6::numeric, 'pcs'),
        ('Cabbage', 30::numeric, 'g'),
        ('Cooking Oil', 15::numeric, 'mL'),
        ('Kikiam', 20::numeric, 'g'),
        ('Pupor', 2::numeric, 'pcs')
) AS r(ingredient_name, qty, unit)
JOIN public.ingredients i
    ON i.ingredient_name = r.ingredient_name
WHERE m.item_name = 'Bihon';

-- 9. CANTON RECIPE

INSERT INTO public.bill_of_materials
    (item_id, ingredient_id, quantity_per_unit, unit, notes)
SELECT
    m.item_id,
    i.ingredient_id,
    r.qty,
    r.unit,
    'Canton recipe'
FROM public.menu_items m
CROSS JOIN (
    VALUES
        ('Canton Noodles', 100::numeric, 'g'),
        ('Soy Sauce', 15::numeric, 'mL'),
        ('Seasoning Mix 1', 1.25::numeric, 'g'),
        ('Seasoning Mix 2', 1.25::numeric, 'g'),
        ('Soup Stock', 250::numeric, 'mL'),
        ('Carrots', 4::numeric, 'pcs'),
        ('Bottle Gourd (Upo)', 6::numeric, 'pcs'),
        ('Cabbage', 20::numeric, 'g'),
        ('Cooking Oil', 15::numeric, 'mL'),
        ('General Seasoning', 1.25::numeric, 'g'),
        ('Kikiam', 20::numeric, 'g'),
        ('Pupor', 2::numeric, 'pcs')
) AS r(ingredient_name, qty, unit)
JOIN public.ingredients i
    ON i.ingredient_name = r.ingredient_name
WHERE m.item_name = 'Canton';

-- 10. CANTON BIHON RECIPE

INSERT INTO public.bill_of_materials
    (item_id, ingredient_id, quantity_per_unit, unit, notes)
SELECT
    m.item_id,
    i.ingredient_id,
    r.qty,
    r.unit,
    'Canton Bihon recipe'
FROM public.menu_items m
CROSS JOIN (
    VALUES
        ('Bihon Noodles', 50::numeric, 'g'),
        ('Canton Noodles', 50::numeric, 'g'),
        ('Soy Sauce', 15::numeric, 'mL'),
        ('Seasoning Mix 1', 1.25::numeric, 'g'),
        ('Seasoning Mix 2', 1.25::numeric, 'g'),
        ('Soup Stock', 300::numeric, 'mL'),
        ('Carrots', 4::numeric, 'pcs'),
        ('Bottle Gourd (Upo)', 6::numeric, 'pcs'),
        ('Cabbage', 20::numeric, 'g'),
        ('Cooking Oil', 15::numeric, 'mL'),
        ('Kikiam', 20::numeric, 'g'),
        ('Pupor', 2::numeric, 'pcs')
) AS r(ingredient_name, qty, unit)
JOIN public.ingredients i
    ON i.ingredient_name = r.ingredient_name
WHERE m.item_name = 'Canton Bihon';

-- 11. INITIALIZE TWO BRANCH INVENTORIES
-- Poblacion = full restock
-- San Roque = 60% of Poblacion quantity
-- Reorder threshold = 30% of Poblacion quantity

DO $$
DECLARE
    poblacion_id integer;
    san_roque_id integer;
BEGIN

    SELECT branch_id INTO poblacion_id
    FROM public.branches
    WHERE lower(trim(branch_name)) = 'poblacion branch'
    LIMIT 1;

    SELECT branch_id INTO san_roque_id
    FROM public.branches
    WHERE lower(trim(branch_name)) = 'san roque branch'
    LIMIT 1;

    IF poblacion_id IS NULL OR san_roque_id IS NULL THEN
        RAISE EXCEPTION
        'Required branches not found. Check that branch names are exactly Poblacion Branch and San Roque Branch.';
    END IF;

    -- POBLACION BRANCH: FULL RESTOCK

    INSERT INTO public.inventory
        (branch_id, ingredient_id, quantity_on_hand, reorder_threshold)
    SELECT
        poblacion_id,
        i.ingredient_id,
        v.stock_qty,
        v.stock_qty * 0.30
    FROM public.ingredients i
    JOIN (
        VALUES
            ('Fresh Noodles', 15000::numeric),
            ('Bihon Noodles', 10000::numeric),
            ('Canton Noodles', 10000::numeric),
            ('Soup Stock', 30000::numeric),
            ('Soy Sauce', 5000::numeric),
            ('Chami Sauce', 3000::numeric),
            ('Cooking Oil', 5000::numeric),
            ('General Seasoning', 1000::numeric),
            ('Seasoning Mix 1', 500::numeric),
            ('Seasoning Mix 2', 500::numeric),
            ('Seasoning Mix 3', 500::numeric),
            ('Chili Powder', 500::numeric),
            ('Cornstarch', 3000::numeric),
            ('Egg', 120::numeric),
            ('Boiled Egg', 60::numeric),
            ('Kikiam Flakes', 3000::numeric),
            ('Kikiam', 3000::numeric),
            ('Pork Liver', 2000::numeric),
            ('Pupor', 200::numeric),
            ('Carrots', 100::numeric),
            ('Bottle Gourd (Upo)', 100::numeric),
            ('Cabbage', 5000::numeric),
            ('Lechon Pork', 3000::numeric),
            ('Chicken Fillet', 5000::numeric),
            ('Pork Sisig', 3000::numeric),
            ('Shanghai Rolls', 200::numeric),
            ('Siomai', 200::numeric),
            ('Tapa', 2000::numeric)
    ) AS v(ingredient_name, stock_qty)
        ON v.ingredient_name = i.ingredient_name;

    -- SAN ROQUE BRANCH: 60% STOCK LEVEL

    INSERT INTO public.inventory
        (branch_id, ingredient_id, quantity_on_hand, reorder_threshold)
    SELECT
        san_roque_id,
        i.ingredient_id,
        v.stock_qty * 0.60,
        v.stock_qty * 0.30
    FROM public.ingredients i
    JOIN (
        VALUES
            ('Fresh Noodles', 15000::numeric),
            ('Bihon Noodles', 10000::numeric),
            ('Canton Noodles', 10000::numeric),
            ('Soup Stock', 30000::numeric),
            ('Soy Sauce', 5000::numeric),
            ('Chami Sauce', 3000::numeric),
            ('Cooking Oil', 5000::numeric),
            ('General Seasoning', 1000::numeric),
            ('Seasoning Mix 1', 500::numeric),
            ('Seasoning Mix 2', 500::numeric),
            ('Seasoning Mix 3', 500::numeric),
            ('Chili Powder', 500::numeric),
            ('Cornstarch', 3000::numeric),
            ('Egg', 120::numeric),
            ('Boiled Egg', 60::numeric),
            ('Kikiam Flakes', 3000::numeric),
            ('Kikiam', 3000::numeric),
            ('Pork Liver', 2000::numeric),
            ('Pupor', 200::numeric),
            ('Carrots', 100::numeric),
            ('Bottle Gourd (Upo)', 100::numeric),
            ('Cabbage', 5000::numeric),
            ('Lechon Pork', 3000::numeric),
            ('Chicken Fillet', 5000::numeric),
            ('Pork Sisig', 3000::numeric),
            ('Shanghai Rolls', 200::numeric),
            ('Siomai', 200::numeric),
            ('Tapa', 2000::numeric)
    ) AS v(ingredient_name, stock_qty)
        ON v.ingredient_name = i.ingredient_name;

END $$;

-- 12. RECORD OPENING STOCK MOVEMENTS

INSERT INTO public.inventory_movements
    (
        inventory_id,
        movement_type,
        quantity_delta,
        quantity_after,
        reason,
        reference_type
    )
SELECT
    inventory_id,
    'opening',
    quantity_on_hand,
    quantity_on_hand,
    'Initial ingredient stock setup - November 2026',
    'initial_setup'
FROM public.inventory;

-- 13. AUTOMATIC BOM INVENTORY DEDUCTION
-- Deduct only when an order transitions to completed.
-- The transaction must first be pending and contain its items.

CREATE OR REPLACE FUNCTION public.deduct_inventory_for_completed_order()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    req record;
    current_stock numeric;
    remaining_stock numeric;
BEGIN

    IF NEW.order_status <> 'completed'
       OR OLD.order_status = 'completed' THEN
        RETURN NEW;
    END IF;

    -- Prevent duplicate deductions.

    INSERT INTO public.transaction_inventory_deductions
        (transaction_id)
    VALUES (NEW.transaction_id)
    ON CONFLICT (transaction_id) DO NOTHING;

    IF NOT FOUND THEN
        RETURN NEW;
    END IF;

    -- Validate missing inventory records.

    IF EXISTS (
        SELECT 1
        FROM public.transaction_items ti
        JOIN public.bill_of_materials bom
            ON bom.item_id = ti.item_id
        LEFT JOIN public.inventory inv
            ON inv.ingredient_id = bom.ingredient_id
           AND inv.branch_id = NEW.branch_id
        WHERE ti.transaction_id = NEW.transaction_id
          AND inv.inventory_id IS NULL
    ) THEN
        RAISE EXCEPTION
        'Missing ingredient inventory for transaction % at branch %',
        NEW.transaction_id, NEW.branch_id;
    END IF;

    -- Aggregate BOM requirements and lock inventory rows.

    FOR req IN
        SELECT
            inv.inventory_id,
            inv.ingredient_id,
            SUM(ti.quantity::numeric * bom.quantity_per_unit)
                AS required_qty
        FROM public.transaction_items ti
        JOIN public.bill_of_materials bom
            ON bom.item_id = ti.item_id
        JOIN public.inventory inv
            ON inv.ingredient_id = bom.ingredient_id
           AND inv.branch_id = NEW.branch_id
        WHERE ti.transaction_id = NEW.transaction_id
        GROUP BY inv.inventory_id, inv.ingredient_id
        ORDER BY inv.inventory_id
    LOOP

        SELECT quantity_on_hand
        INTO current_stock
        FROM public.inventory
        WHERE inventory_id = req.inventory_id
        FOR UPDATE;

        IF current_stock < req.required_qty THEN
            RAISE EXCEPTION
            'Insufficient stock for ingredient ID %. Required: %, Available: %',
            req.ingredient_id, req.required_qty, current_stock;
        END IF;

        remaining_stock := current_stock - req.required_qty;

        UPDATE public.inventory
        SET
            quantity_on_hand = remaining_stock,
            last_updated = now()
        WHERE inventory_id = req.inventory_id;

        INSERT INTO public.inventory_movements
            (
                inventory_id,
                movement_type,
                quantity_delta,
                quantity_after,
                reason,
                reference_type,
                reference_id,
                performed_by
            )
        VALUES
            (
                req.inventory_id,
                'sale',
                -req.required_qty,
                remaining_stock,
                'Automatic BOM deduction after order completion',
                'transaction',
                NEW.transaction_id,
                NEW.cashier_id
            );

    END LOOP;

    RETURN NEW;

END;
$$;

DROP TRIGGER IF EXISTS trg_deduct_inventory_on_completion
ON public.transactions;

CREATE TRIGGER trg_deduct_inventory_on_completion
AFTER UPDATE OF order_status
ON public.transactions
FOR EACH ROW
WHEN (
    OLD.order_status IS DISTINCT FROM NEW.order_status
    AND NEW.order_status = 'completed'
)
EXECUTE FUNCTION public.deduct_inventory_for_completed_order();

COMMIT;

-- ============================================================
-- 14. VERIFICATION
-- ============================================================

-- Ingredient list and estimated costs.

SELECT
    ingredient_name,
    unit,
    unit_cost,
    supplier_name
FROM public.ingredients
ORDER BY ingredient_name;

-- BOM recipes.

SELECT
    m.item_name,
    i.ingredient_name,
    bom.quantity_per_unit,
    bom.unit
FROM public.bill_of_materials bom
JOIN public.menu_items m
    ON m.item_id = bom.item_id
JOIN public.ingredients i
    ON i.ingredient_id = bom.ingredient_id
ORDER BY m.category, m.item_name, i.ingredient_name;

-- Branch stock comparison.

SELECT
    b.branch_name,
    i.ingredient_name,
    inv.quantity_on_hand,
    inv.reorder_threshold,
    CASE
        WHEN inv.quantity_on_hand <= inv.reorder_threshold
            THEN 'Low Stock'
        WHEN inv.quantity_on_hand <= inv.reorder_threshold * 1.5
            THEN 'Approaching Reorder'
        ELSE 'In Stock'
    END AS stock_status
FROM public.inventory inv
JOIN public.branches b
    ON b.branch_id = inv.branch_id
JOIN public.ingredients i
    ON i.ingredient_id = inv.ingredient_id
ORDER BY i.ingredient_name, b.branch_name;
