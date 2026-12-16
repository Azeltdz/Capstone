BEGIN;

-- ============================================================
-- 1. CLEAR EXISTING MENU, BOM, INGREDIENTS AND RELATED STOCK
-- Development reset. Branches/users/tables and transaction
-- headers are preserved. Existing transaction line items,
-- forecasts and inventory movement history are cleared.
-- ============================================================

-- DELETE FROM public.inventory_movements;
-- DELETE FROM public.ai_forecasts;
-- DELETE FROM public.transaction_items;
-- DELETE FROM public.bill_of_materials;
-- DELETE FROM public.inventory;
-- DELETE FROM public.menu_items;
-- DELETE FROM public.ingredients;

-- ============================================================
-- 2. CREATE DATA INTEGRITY CONSTRAINTS
-- ============================================================

-- CREATE UNIQUE INDEX IF NOT EXISTS uq_menu_items_name
--     ON public.menu_items (item_name);

-- CREATE UNIQUE INDEX IF NOT EXISTS uq_ingredients_name
--     ON public.ingredients (ingredient_name);

-- CREATE UNIQUE INDEX IF NOT EXISTS uq_bom_item_ingredient
--     ON public.bill_of_materials (item_id, ingredient_id);

-- CREATE UNIQUE INDEX IF NOT EXISTS uq_inventory_branch_ingredient
--     ON public.inventory (branch_id, ingredient_id);

-- ============================================================
-- 3. MENU ITEMS
-- Prices are in Philippine pesos (PHP).
-- ============================================================

INSERT INTO public.menu_items
    (item_name, category, selling_price, is_available)
VALUES
-- LOMI
('Lomi Special', 'Lomi', 90, true),
('Shanghai Lomi', 'Lomi', 100, true),
('Sisig Lomi', 'Lomi', 120, true),
('Lechon Lomi', 'Lomi', 120, true),
('Fried Chicken Lomi', 'Lomi', 150, true),
('Chicken Fillet Lomi', 'Lomi', 150, true),
('Vegi Lomi', 'Lomi', 120, true),
('Mini Fiesta', 'Lomi', 130, true),
('Lomi Fiesta', 'Lomi', 350, true),

-- PANSIT
('Miki Guisado', 'Pansit', 90, true),
('Bihon', 'Pansit', 90, true),
('Canton', 'Pansit', 120, true),
('Miki Bihon', 'Pansit', 160, true),
('Canton Bihon', 'Pansit', 190, true),
('Guisado Supreme', 'Pansit', 250, true),
('Bihon Supreme', 'Pansit', 250, true),
('Canton Supreme', 'Pansit', 270, true),
('Miki Bihon Supreme', 'Pansit', 270, true),
('Canton Bihon Supreme', 'Pansit', 270, true),

-- CHAMI
('Chami Plain', 'Chami', 100, true),
('Shanghai Chami', 'Chami', 130, true),
('Sisig Chami', 'Chami', 130, true),
('Lechon Chami', 'Chami', 130, true),
('Tapa Chami', 'Chami', 130, true),
('Pupor Chami', 'Chami', 130, true),
('Fried Chicken Chami', 'Chami', 170, true),
('Chicken Fillet Chami', 'Chami', 150, true),

-- SIZZLING
('Sizzling Sisig Rice', 'Sizzling', 170, true),
('Sizzling Burger Steak Rice', 'Sizzling', 170, true),
('Sizzling Fried Chicken Rice', 'Sizzling', 170, true),
('Sizzling Tokwa'' Baboy Rice', 'Sizzling', 170, true),
('Sizzling Chopsuey Rice', 'Sizzling', 170, true),
('Sizzling Hungarian Rice', 'Sizzling', 170, true),
('Sizzling Pork Chop Rice', 'Sizzling', 170, true),

-- EGG RICE TOPPINGS
('Lechon Rice', 'Egg Rice Toppings', 120, true),
('Sisig Rice', 'Egg Rice Toppings', 120, true),
('Fried Chicken Rice', 'Egg Rice Toppings', 160, true),
('Chicken Fillet Rice', 'Egg Rice Toppings', 150, true),
('Fish Fillet Rice', 'Egg Rice Toppings', 150, true),
('Pupor Rice', 'Egg Rice Toppings', 120, true),
('Shanghai Rice', 'Egg Rice Toppings', 110, true),
('Tocino Rice', 'Egg Rice Toppings', 120, true),

-- NASI GORENG
('Nasi Lechon', 'Nasi Goreng', 150, true),
('Nasi Sisig', 'Nasi Goreng', 150, true),
('Nasi Chicken Fillet', 'Nasi Goreng', 150, true),
('Nasi Shanghai', 'Nasi Goreng', 150, true),
('Nasi Tocino', 'Nasi Goreng', 150, true),
('Nasi Tapa', 'Nasi Goreng', 150, true),
('Nasi Fried Chicken', 'Nasi Goreng', 180, true),

-- SILOG
('Fried Chicken Silog', 'Silog', 170, true),
('Bang Silog', 'Silog', 150, true),
('Fish Fillet Silog', 'Silog', 150, true),
('Chicken Fillet Silog', 'Silog', 150, true),
('Hungarian Silog', 'Silog', 150, true),
('Pork Chop Silog', 'Silog', 150, true),
('Tap Silog', 'Silog', 120, true),
('Tocilog', 'Silog', 120, true),
('Long Silog', 'Silog', 120, true),
('Lechon Silog', 'Silog', 120, true),
('Sisilog', 'Silog', 120, true),
('Hot Silog', 'Silog', 110, true),
('Shanghai Silog', 'Silog', 110, true),
('Pupor Silog', 'Silog', 120, true);

-- ============================================================
-- 4. SAMPLE INGREDIENTS
-- Unit costs are estimates. Replace with actual supplier costs.
-- Only Lomi and Pansit have BOM recipes below.
-- ============================================================

INSERT INTO public.ingredients
    (ingredient_name, unit, unit_cost, supplier_name)
VALUES
('Fresh Lomi Noodles', 'g', 0.085, 'Local Noodle Supplier'),
('Miki Noodles', 'g', 0.090, 'Local Noodle Supplier'),
('Bihon Noodles', 'g', 0.100, 'Grocery Supplier'),
('Canton Noodles', 'g', 0.095, 'Local Noodle Supplier'),
('Pork Shoulder', 'g', 0.320, 'Local Meat Supplier'),
('Pork Liver', 'g', 0.180, 'Local Meat Supplier'),
('Egg', 'pcs', 9.00, 'Local Poultry Supplier'),
('Cabbage', 'g', 0.100, 'Local Vegetable Supplier'),
('Carrot', 'g', 0.100, 'Local Vegetable Supplier'),
('Green Beans', 'g', 0.120, 'Local Vegetable Supplier'),
('Garlic', 'g', 0.220, 'Local Vegetable Supplier'),
('Onion', 'g', 0.140, 'Local Vegetable Supplier'),
('Chicken Stock', 'mL', 0.060, 'Kitchen Production'),
('Cornstarch', 'g', 0.090, 'Grocery Supplier'),
('Soy Sauce', 'mL', 0.080, 'Grocery Supplier'),
('Fish Sauce', 'mL', 0.070, 'Grocery Supplier'),
('Oyster Sauce', 'mL', 0.130, 'Grocery Supplier'),
('Black Pepper', 'g', 0.500, 'Grocery Supplier'),
('Cooking Oil', 'mL', 0.095, 'Grocery Supplier'),
('Shanghai Roll', 'pcs', 12.00, 'Local Food Supplier'),
('Sisig Pork', 'g', 0.300, 'Local Meat Supplier'),
('Lechon Pork', 'g', 0.450, 'Local Meat Supplier'),
('Fried Chicken Piece', 'pcs', 45.00, 'Kitchen Production'),
('Chicken Fillet', 'pcs', 35.00, 'Local Meat Supplier'),
('Mixed Vegetables', 'g', 0.150, 'Local Vegetable Supplier'),
('Kikiam', 'pcs', 10.00, 'Local Food Supplier'),
('Shrimp', 'g', 0.400, 'Local Seafood Supplier'),
('Chicken Meat', 'g', 0.280, 'Local Meat Supplier');

-- ============================================================
-- 5. COMMON BATANGAS-STYLE LOMI RECIPE
-- Sample quantities per serving; adjust to the actual recipe.
-- ============================================================

INSERT INTO public.bill_of_materials
    (item_id, ingredient_id, quantity_per_unit, unit, notes)
SELECT
    m.item_id,
    i.ingredient_id,
    r.qty,
    r.unit,
    'Sample Batangas-style Lomi base'
FROM public.menu_items m
CROSS JOIN (
    VALUES
        ('Fresh Lomi Noodles', 150::numeric, 'g'),
        ('Egg', 1::numeric, 'pcs'),
        ('Pork Shoulder', 40::numeric, 'g'),
        ('Pork Liver', 25::numeric, 'g'),
        ('Cabbage', 30::numeric, 'g'),
        ('Garlic', 5::numeric, 'g'),
        ('Onion', 10::numeric, 'g'),
        ('Chicken Stock', 300::numeric, 'mL'),
        ('Cornstarch', 15::numeric, 'g'),
        ('Soy Sauce', 10::numeric, 'mL'),
        ('Fish Sauce', 5::numeric, 'mL'),
        ('Black Pepper', 1::numeric, 'g'),
        ('Cooking Oil', 10::numeric, 'mL')
) AS r(ingredient_name, qty, unit)
JOIN public.ingredients i
    ON i.ingredient_name = r.ingredient_name
WHERE m.category = 'Lomi';

-- Lomi-specific toppings
INSERT INTO public.bill_of_materials
    (item_id, ingredient_id, quantity_per_unit, unit, notes)
SELECT
    m.item_id,
    i.ingredient_id,
    r.qty,
    r.unit,
    'Sample Lomi variant topping'
FROM (
    VALUES
        ('Shanghai Lomi', 'Shanghai Roll', 2::numeric, 'pcs'),
        ('Sisig Lomi', 'Sisig Pork', 50::numeric, 'g'),
        ('Lechon Lomi', 'Lechon Pork', 50::numeric, 'g'),
        ('Fried Chicken Lomi', 'Fried Chicken Piece', 1::numeric, 'pcs'),
        ('Chicken Fillet Lomi', 'Chicken Fillet', 1::numeric, 'pcs'),
        ('Vegi Lomi', 'Mixed Vegetables', 80::numeric, 'g'),
        ('Mini Fiesta', 'Shanghai Roll', 1::numeric, 'pcs'),
        ('Mini Fiesta', 'Kikiam', 1::numeric, 'pcs'),
        ('Mini Fiesta', 'Chicken Fillet', 1::numeric, 'pcs'),
        ('Lomi Fiesta', 'Shanghai Roll', 2::numeric, 'pcs'),
        ('Lomi Fiesta', 'Kikiam', 2::numeric, 'pcs'),
        ('Lomi Fiesta', 'Fried Chicken Piece', 1::numeric, 'pcs'),
        ('Lomi Fiesta', 'Chicken Fillet', 1::numeric, 'pcs'),
        ('Lomi Fiesta', 'Sisig Pork', 30::numeric, 'g'),
        ('Lomi Fiesta', 'Lechon Pork', 30::numeric, 'g')
) AS r(item_name, ingredient_name, qty, unit)
JOIN public.menu_items m ON m.item_name = r.item_name
JOIN public.ingredients i ON i.ingredient_name = r.ingredient_name;

-- ============================================================
-- 6. COMMON PANSIT RECIPE
-- Sample quantities per serving; noodle quantity is added below.
-- ============================================================

INSERT INTO public.bill_of_materials
    (item_id, ingredient_id, quantity_per_unit, unit, notes)
SELECT
    m.item_id,
    i.ingredient_id,
    r.qty,
    r.unit,
    'Sample Pansit base recipe'
FROM public.menu_items m
CROSS JOIN (
    VALUES
        ('Pork Shoulder', 40::numeric, 'g'),
        ('Chicken Meat', 30::numeric, 'g'),
        ('Cabbage', 30::numeric, 'g'),
        ('Carrot', 20::numeric, 'g'),
        ('Green Beans', 20::numeric, 'g'),
        ('Garlic', 5::numeric, 'g'),
        ('Onion', 10::numeric, 'g'),
        ('Chicken Stock', 100::numeric, 'mL'),
        ('Soy Sauce', 10::numeric, 'mL'),
        ('Oyster Sauce', 10::numeric, 'mL'),
        ('Fish Sauce', 5::numeric, 'mL'),
        ('Black Pepper', 1::numeric, 'g'),
        ('Cooking Oil', 10::numeric, 'mL')
) AS r(ingredient_name, qty, unit)
JOIN public.ingredients i ON i.ingredient_name = r.ingredient_name
WHERE m.category = 'Pansit';

-- Pansit noodle portions
INSERT INTO public.bill_of_materials
    (item_id, ingredient_id, quantity_per_unit, unit, notes)
SELECT
    m.item_id,
    i.ingredient_id,
    r.qty,
    r.unit,
    'Sample Pansit noodle portion'
FROM (
    VALUES
        ('Miki Guisado', 'Miki Noodles', 150::numeric, 'g'),
        ('Bihon', 'Bihon Noodles', 120::numeric, 'g'),
        ('Canton', 'Canton Noodles', 150::numeric, 'g'),
        ('Miki Bihon', 'Miki Noodles', 75::numeric, 'g'),
        ('Miki Bihon', 'Bihon Noodles', 75::numeric, 'g'),
        ('Canton Bihon', 'Canton Noodles', 75::numeric, 'g'),
        ('Canton Bihon', 'Bihon Noodles', 75::numeric, 'g'),
        ('Guisado Supreme', 'Miki Noodles', 150::numeric, 'g'),
        ('Bihon Supreme', 'Bihon Noodles', 120::numeric, 'g'),
        ('Canton Supreme', 'Canton Noodles', 150::numeric, 'g'),
        ('Miki Bihon Supreme', 'Miki Noodles', 75::numeric, 'g'),
        ('Miki Bihon Supreme', 'Bihon Noodles', 75::numeric, 'g'),
        ('Canton Bihon Supreme', 'Canton Noodles', 75::numeric, 'g'),
        ('Canton Bihon Supreme', 'Bihon Noodles', 75::numeric, 'g')
) AS r(item_name, ingredient_name, qty, unit)
JOIN public.menu_items m ON m.item_name = r.item_name
JOIN public.ingredients i ON i.ingredient_name = r.ingredient_name;

-- Supreme toppings
INSERT INTO public.bill_of_materials
    (item_id, ingredient_id, quantity_per_unit, unit, notes)
SELECT
    m.item_id,
    i.ingredient_id,
    r.qty,
    r.unit,
    'Sample Supreme topping'
FROM (
    VALUES
        ('Guisado Supreme', 'Shrimp', 30::numeric, 'g'),
        ('Guisado Supreme', 'Kikiam', 1::numeric, 'pcs'),
        ('Bihon Supreme', 'Shrimp', 30::numeric, 'g'),
        ('Bihon Supreme', 'Kikiam', 1::numeric, 'pcs'),
        ('Canton Supreme', 'Shrimp', 30::numeric, 'g'),
        ('Canton Supreme', 'Kikiam', 1::numeric, 'pcs'),
        ('Miki Bihon Supreme', 'Shrimp', 30::numeric, 'g'),
        ('Miki Bihon Supreme', 'Kikiam', 1::numeric, 'pcs'),
        ('Canton Bihon Supreme', 'Shrimp', 30::numeric, 'g'),
        ('Canton Bihon Supreme', 'Kikiam', 1::numeric, 'pcs')
) AS r(item_name, ingredient_name, qty, unit)
JOIN public.menu_items m ON m.item_name = r.item_name
JOIN public.ingredients i ON i.ingredient_name = r.ingredient_name;

-- ============================================================
-- 7. INITIALIZE INVENTORY FOR ACTIVE BRANCHES
-- Sample opening quantities. Replace with physical stock counts.
-- ============================================================

INSERT INTO public.inventory
    (branch_id, ingredient_id, quantity_on_hand, reorder_threshold)
SELECT
    b.branch_id,
    i.ingredient_id,
    CASE
        WHEN i.unit = 'g' THEN 5000
        WHEN i.unit = 'mL' THEN 5000
        WHEN i.unit = 'pcs' THEN 100
        ELSE 0
    END,
    CASE
        WHEN i.unit = 'g' THEN 1000
        WHEN i.unit = 'mL' THEN 500
        WHEN i.unit = 'pcs' THEN 20
        ELSE 0
    END
FROM public.branches b
CROSS JOIN public.ingredients i
WHERE b.is_active IS TRUE;

-- Record initial stock in the movement ledger.
INSERT INTO public.inventory_movements
    (inventory_id, movement_type, quantity_delta, quantity_after, reason)
SELECT
    inv.inventory_id,
    'opening',
    inv.quantity_on_hand,
    inv.quantity_on_hand,
    'Sample opening stock initialized by menu seed script'
FROM public.inventory inv
JOIN public.ingredients i ON i.ingredient_id = inv.ingredient_id;

-- ============================================================
-- 8. IDEMPOTENCY TABLE
-- One deduction claim per transaction.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.transaction_inventory_deductions (
    transaction_id integer PRIMARY KEY
        REFERENCES public.transactions(transaction_id),
    deducted_at timestamptz NOT NULL DEFAULT now()
);

-- ============================================================
-- 9. ATOMIC BOM INVENTORY DEDUCTION FUNCTION
-- Trigger runs when order_status changes to completed.
-- Orders must be created as pending, have their items inserted,
-- and then be marked completed to invoke this workflow.
-- ============================================================

CREATE OR REPLACE FUNCTION public.deduct_inventory_for_completed_order()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    req record;
    stock_qty numeric;
    new_qty numeric;
BEGIN
    IF NEW.order_status <> 'completed'
       OR OLD.order_status = 'completed' THEN
        RETURN NEW;
    END IF;

    -- Claim the transaction once. A failed deduction rolls back
    -- this insert together with all inventory changes.
    INSERT INTO public.transaction_inventory_deductions (transaction_id)
    VALUES (NEW.transaction_id)
    ON CONFLICT (transaction_id) DO NOTHING;

    IF NOT FOUND THEN
        RETURN NEW;
    END IF;

    -- Every BOM ingredient must have inventory at this branch.
    IF EXISTS (
        SELECT 1
        FROM public.transaction_items ti
        JOIN public.bill_of_materials bom ON bom.item_id = ti.item_id
        LEFT JOIN public.inventory inv
          ON inv.ingredient_id = bom.ingredient_id
         AND inv.branch_id = NEW.branch_id
        WHERE ti.transaction_id = NEW.transaction_id
          AND inv.inventory_id IS NULL
    ) THEN
        RAISE EXCEPTION
            'Cannot complete order %: an ingredient has no inventory record for branch %.',
            NEW.transaction_id, NEW.branch_id;
    END IF;

    -- Aggregate ingredient requirements across all items and lock
    -- inventory rows in a consistent order to reduce deadlocks.
    FOR req IN
        SELECT
            inv.inventory_id,
            inv.ingredient_id,
            SUM(ti.quantity::numeric * bom.quantity_per_unit) AS required_qty
        FROM public.transaction_items ti
        JOIN public.bill_of_materials bom ON bom.item_id = ti.item_id
        JOIN public.inventory inv
          ON inv.ingredient_id = bom.ingredient_id
         AND inv.branch_id = NEW.branch_id
        WHERE ti.transaction_id = NEW.transaction_id
        GROUP BY inv.inventory_id, inv.ingredient_id
        ORDER BY inv.inventory_id
    LOOP
        SELECT quantity_on_hand
        INTO stock_qty
        FROM public.inventory
        WHERE inventory_id = req.inventory_id
        FOR UPDATE;

        IF stock_qty < req.required_qty THEN
            RAISE EXCEPTION
                'Insufficient stock for ingredient %. Required: %, available: %.',
                req.ingredient_id, req.required_qty, stock_qty;
        END IF;

        new_qty := stock_qty - req.required_qty;

        UPDATE public.inventory
        SET quantity_on_hand = new_qty,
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
                new_qty,
                'Automatic BOM deduction for completed order',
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
-- 10. VERIFY
-- ============================================================

SELECT category, COUNT(*) AS item_count
FROM public.menu_items
GROUP BY category
ORDER BY category;

SELECT
    m.item_name,
    m.selling_price,
    i.ingredient_name,
    bom.quantity_per_unit,
    bom.unit
FROM public.bill_of_materials bom
JOIN public.menu_items m ON m.item_id = bom.item_id
JOIN public.ingredients i ON i.ingredient_id = bom.ingredient_id
ORDER BY m.category, m.item_name, i.ingredient_name;