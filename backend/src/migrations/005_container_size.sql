INSERT INTO public.container_sizes (code, label, price, sort_order)
VALUES
    ('RE750', 'Ra750', 10, 1),
    ('RE500', 'Ra500', 10, 2),
    ('RE1600', 'Ra1600', 15, 3)
ON CONFLICT (code) DO NOTHING;