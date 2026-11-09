-- 1) Container sizes and the containers chosen on an order
CREATE TABLE IF NOT EXISTS container_sizes (
  code varchar(10) PRIMARY KEY,
  label varchar(40) NOT NULL,
  price numeric(10,2) NOT NULL CHECK (price >= 0),
  is_active boolean NOT NULL DEFAULT true,
  sort_order int NOT NULL DEFAULT 0
);
INSERT INTO container_sizes (code, label, price, sort_order) VALUES
  ('RA750','Ra750',10,1), ('RA500','Ra500',10,2), ('RA1600','Ra1600',15,3)
ON CONFLICT (code) DO UPDATE SET label=EXCLUDED.label, price=EXCLUDED.price, sort_order=EXCLUDED.sort_order;
DELETE FROM container_sizes WHERE code = 'RA16';

CREATE TABLE IF NOT EXISTS transaction_containers (
  id bigserial PRIMARY KEY,
  transaction_id integer NOT NULL REFERENCES transactions(transaction_id) ON DELETE CASCADE,
  size_code varchar(10) NOT NULL REFERENCES container_sizes(code),
  label varchar(40) NOT NULL,
  unit_price numeric(10,2) NOT NULL CHECK (unit_price >= 0),
  quantity int NOT NULL CHECK (quantity BETWEEN 1 AND 99),
  UNIQUE (transaction_id, size_code)
);

ALTER TABLE transactions
  ADD COLUMN IF NOT EXISTS container_fee numeric(10,2) NOT NULL DEFAULT 0 CHECK (container_fee >= 0),
  ADD COLUMN IF NOT EXISTS delivery_fee  numeric(10,2) NOT NULL DEFAULT 0 CHECK (delivery_fee >= 0),
  ADD COLUMN IF NOT EXISTS voided_at   timestamptz,
  ADD COLUMN IF NOT EXISTS voided_by   integer REFERENCES users(user_id),
  ADD COLUMN IF NOT EXISTS void_reason varchar(200),
  ADD COLUMN IF NOT EXISTS merged_into integer REFERENCES transactions(transaction_id);

-- 2) Allow the new values 'voided' (transactions.status) and 'void' (inventory_movements.movement_type)
--    without needing to know your existing constraint names.
CREATE OR REPLACE FUNCTION pg_temp.add_check_value(tbl regclass, col text, val text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE r record; def text;
BEGIN
  FOR r IN SELECT conname, pg_get_constraintdef(oid) AS d FROM pg_constraint
           WHERE conrelid = tbl AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%' || col || '%' LOOP
    IF r.d LIKE '%''' || val || '''%' THEN CONTINUE; END IF;
    def := regexp_replace(r.d, '(ARRAY\[|IN \()', '\1''' || val || ''', ', 'i');
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', tbl, r.conname);
    EXECUTE format('ALTER TABLE %s ADD CONSTRAINT %I %s', tbl, r.conname, def);
  END LOOP;
END $$;
SELECT pg_temp.add_check_value('transactions', 'status', 'voided');
SELECT pg_temp.add_check_value('inventory_movements', 'movement_type', 'void');