
-- ============================================
-- FILIPEE'S BISTRO
-- INITIAL BRANCH AND USER INITIALIZATION
-- ============================================

BEGIN;

-- Enable password hashing
CREATE EXTENSION IF NOT EXISTS pgcrypto;


-- ============================================
-- 1. INSERT BRANCHES
-- ============================================

INSERT INTO public.branches (
    branch_name,
    location,
    contact_number,
    table_count,
    is_active,
    opens_at,
    closes_at
)
VALUES
(
    'Poblacion',
    'Bauan, Batangas',
    '009565445021',
    0,
    TRUE,
    NULL,
    NULL
),
(
    'San Roque',
    'San Roque, Batangas',
    '09565445021',
    0,
    TRUE,
    NULL,
    NULL
);


-- ============================================
-- 2. INSERT USERS
-- ============================================

INSERT INTO public.users (
    branch_id,
    full_name,
    user_name,
    password,
    role,
    is_active,
    must_change_password
)
VALUES

-- OWNER
(
    NULL,
    'Filipina A. Sarabia',
    'owner',
    crypt('admin123', gen_salt('bf', 10)),
    'owner',
    TRUE,
    FALSE
),

-- POBLACION CASHIER
(
    (SELECT branch_id FROM public.branches
     WHERE branch_name = 'Poblacion'),
    'Poblacion Cashier',
    'cashier1',
    crypt('cashier123', gen_salt('bf', 10)),
    'cashier',
    TRUE,
    FALSE
),

-- SAN ROQUE CASHIER
(
    (SELECT branch_id FROM public.branches
     WHERE branch_name = 'San Roque'),
    'San Roque Cashier',
    'cashier2',
    crypt('cashier123', gen_salt('bf', 10)),
    'cashier',
    TRUE,
    FALSE
),

-- POBLACION KITCHEN
(
    (SELECT branch_id FROM public.branches
     WHERE branch_name = 'Poblacion'),
    'Poblacion Kitchen',
    'kitchen1',
    crypt('kitchen123', gen_salt('bf', 10)),
    'kitchen',
    TRUE,
    FALSE
),

-- SAN ROQUE KITCHEN
(
    (SELECT branch_id FROM public.branches
     WHERE branch_name = 'San Roque'),
    'San Roque Kitchen',
    'kitchen2',
    crypt('kitchen123', gen_salt('bf', 10)),
    'kitchen',
    TRUE,
    FALSE
);

COMMIT;
