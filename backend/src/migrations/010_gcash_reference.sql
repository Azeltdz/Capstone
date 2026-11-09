-- GCash reference number (13 digits) for GCash payments
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS payment_reference varchar(13);

ALTER TABLE transactions DROP CONSTRAINT IF EXISTS chk_payment_reference;
ALTER TABLE transactions ADD CONSTRAINT chk_payment_reference
  CHECK (payment_reference IS NULL OR (payment_method = 'gcash' AND payment_reference ~ '^[0-9]{13}$'));

-- the same reference number can only be used on one order
CREATE UNIQUE INDEX IF NOT EXISTS uq_transactions_gcash_ref
  ON transactions (payment_reference) WHERE payment_reference IS NOT NULL;