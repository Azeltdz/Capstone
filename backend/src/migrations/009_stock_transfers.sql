-- 009: record stock transfers between branches. Safe to run more than once.

-- 1. Allow the two new movement types. The old CHECK is found by what it checks, so its name doesn't matter.
DO $$
DECLARE c record;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'inventory_movements'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%movement_type%'
  LOOP
    EXECUTE format('ALTER TABLE inventory_movements DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;

ALTER TABLE inventory_movements
  ADD CONSTRAINT inventory_movements_movement_type_check
  CHECK (movement_type IN ('opening','sale','restock','spoilage','adjustment','transfer_out','transfer_in'));

-- 2. One row per transfer, so the owner has a record of who moved what and when.
CREATE TABLE IF NOT EXISTS stock_transfers (
  transfer_id    SERIAL PRIMARY KEY,
  ingredient_id  INTEGER NOT NULL REFERENCES ingredients(ingredient_id),
  from_branch_id INTEGER NOT NULL REFERENCES branches(branch_id),
  to_branch_id   INTEGER NOT NULL REFERENCES branches(branch_id),
  quantity       NUMERIC(12,3) NOT NULL CHECK (quantity > 0),
  note           TEXT,
  created_by     INTEGER REFERENCES users(user_id),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_transfer_branches CHECK (from_branch_id <> to_branch_id)
);
CREATE INDEX IF NOT EXISTS idx_stock_transfers_created ON stock_transfers (created_at DESC);