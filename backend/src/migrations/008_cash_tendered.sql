-- Cash the customer handed over. Change is computed (amount_tendered - total_amount), never stored.
ALTER TABLE transactions
  ADD COLUMN IF NOT EXISTS amount_tendered NUMERIC(12,2);

ALTER TABLE transactions DROP CONSTRAINT IF EXISTS chk_amount_tendered;
ALTER TABLE transactions
  ADD CONSTRAINT chk_amount_tendered
  CHECK (amount_tendered IS NULL OR (amount_tendered >= total_amount AND payment_method = 'cash'));