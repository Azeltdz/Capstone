--
-- PostgreSQL database dump
--

\restrict 8E2JisUp40NaEVZrcl8ylNeafsArMAGV5qh5F2Vt5ZonspSorTOHPmNPMWoA1Rg

-- Dumped from database version 17.6
-- Dumped by pg_dump version 18.6

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: public; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA public;


--
-- Name: SCHEMA public; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON SCHEMA public IS 'standard public schema';


--
-- Name: deduct_inventory_for_completed_order(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.deduct_inventory_for_completed_order() RETURNS trigger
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


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: ai_forecasts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ai_forecasts (
    forecast_id integer NOT NULL,
    branch_id integer NOT NULL,
    item_id integer NOT NULL,
    computed_date date NOT NULL,
    moving_avg_qty numeric(10,2),
    trend_label character varying(10),
    recommendation text,
    reorder_qty numeric(10,2),
    computed_at timestamp with time zone DEFAULT now(),
    CONSTRAINT ai_forecasts_trend_label_check CHECK (((trend_label)::text = ANY ((ARRAY['increasing'::character varying, 'stable'::character varying, 'decreasing'::character varying])::text[])))
);


--
-- Name: ai_forecasts_forecast_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.ai_forecasts_forecast_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ai_forecasts_forecast_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.ai_forecasts_forecast_id_seq OWNED BY public.ai_forecasts.forecast_id;


--
-- Name: ai_insights; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ai_insights (
    insight_id bigint NOT NULL,
    scope_key text NOT NULL,
    insight_date date NOT NULL,
    packet_hash text NOT NULL,
    model text NOT NULL,
    response jsonb NOT NULL,
    prompt_tokens integer,
    output_tokens integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: ai_insights_insight_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.ai_insights_insight_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ai_insights_insight_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.ai_insights_insight_id_seq OWNED BY public.ai_insights.insight_id;


--
-- Name: bill_of_materials; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.bill_of_materials (
    bom_id integer NOT NULL,
    item_id integer NOT NULL,
    ingredient_id integer NOT NULL,
    quantity_per_unit numeric(10,3) NOT NULL,
    unit character varying,
    notes text
);


--
-- Name: bill_of_materials_bom_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.bill_of_materials_bom_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: bill_of_materials_bom_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.bill_of_materials_bom_id_seq OWNED BY public.bill_of_materials.bom_id;


--
-- Name: branches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.branches (
    branch_id integer NOT NULL,
    branch_name character varying NOT NULL,
    location text,
    contact_number character varying,
    table_count integer DEFAULT 0 NOT NULL,
    is_active boolean DEFAULT true,
    created_at timestamp with time zone DEFAULT now(),
    opens_at time without time zone,
    closes_at time without time zone
);


--
-- Name: branches_branch_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.branches_branch_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: branches_branch_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.branches_branch_id_seq OWNED BY public.branches.branch_id;


--
-- Name: container_sizes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.container_sizes (
    code character varying(10) NOT NULL,
    label character varying(40) NOT NULL,
    price numeric(10,2) NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    CONSTRAINT container_sizes_price_check CHECK ((price >= (0)::numeric))
);


--
-- Name: delivery_details; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.delivery_details (
    transaction_id integer NOT NULL,
    fulfilment character varying(10) NOT NULL,
    phone character varying(11) NOT NULL,
    email character varying(120),
    street character varying(120),
    zip_code character varying(4),
    requested_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    province character varying(60),
    city_municipality character varying(100),
    barangay character varying(120),
    CONSTRAINT delivery_details_fulfilment_check CHECK (((fulfilment)::text = ANY ((ARRAY['delivery'::character varying, 'pickup'::character varying])::text[]))),
    CONSTRAINT delivery_details_phone_check CHECK (((phone)::text ~ '^09[0-9]{9}$'::text)),
    CONSTRAINT delivery_details_zip_code_check CHECK (((zip_code IS NULL) OR ((zip_code)::text ~ '^[0-9]{4}$'::text)))
);


--
-- Name: expenses; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.expenses (
    expense_id integer NOT NULL,
    branch_id integer NOT NULL,
    recorded_by integer NOT NULL,
    description character varying(120) NOT NULL,
    category character varying(20) DEFAULT 'supplies'::character varying NOT NULL,
    amount numeric(10,2) NOT NULL,
    expense_date date DEFAULT ((now() AT TIME ZONE 'Asia/Manila'::text))::date NOT NULL,
    notes character varying(250),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT expenses_amount_check CHECK ((amount > (0)::numeric)),
    CONSTRAINT expenses_category_check CHECK (((category)::text = ANY ((ARRAY['supplies'::character varying, 'packaging'::character varying, 'utilities'::character varying, 'maintenance'::character varying, 'other'::character varying])::text[]))),
    CONSTRAINT expenses_description_check CHECK ((length(btrim((description)::text)) >= 2))
);


--
-- Name: expenses_expense_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.expenses_expense_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: expenses_expense_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.expenses_expense_id_seq OWNED BY public.expenses.expense_id;


--
-- Name: ingredients; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ingredients (
    ingredient_id integer NOT NULL,
    ingredient_name character varying NOT NULL,
    unit character varying NOT NULL,
    unit_cost numeric(10,2) NOT NULL,
    supplier_name character varying,
    updated_at timestamp with time zone DEFAULT now(),
    unit_type character varying(10) GENERATED ALWAYS AS (
CASE
    WHEN ((unit)::text = ANY ((ARRAY['g'::character varying, 'kg'::character varying])::text[])) THEN 'weight'::text
    WHEN ((unit)::text = ANY ((ARRAY['mL'::character varying, 'L'::character varying])::text[])) THEN 'volume'::text
    WHEN ((unit)::text = ANY ((ARRAY['pcs'::character varying, 'dozen'::character varying])::text[])) THEN 'count'::text
    ELSE 'other'::text
END) STORED
);


--
-- Name: ingredients_ingredient_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.ingredients_ingredient_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ingredients_ingredient_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.ingredients_ingredient_id_seq OWNED BY public.ingredients.ingredient_id;


--
-- Name: inventory; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inventory (
    inventory_id integer NOT NULL,
    branch_id integer NOT NULL,
    ingredient_id integer NOT NULL,
    quantity_on_hand numeric(10,3) DEFAULT 0 NOT NULL,
    reorder_threshold numeric(10,3) NOT NULL,
    last_updated timestamp with time zone DEFAULT now()
);


--
-- Name: inventory_backup_before_sim; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inventory_backup_before_sim (
    inventory_id integer,
    branch_id integer,
    ingredient_id integer,
    quantity_on_hand numeric(10,3),
    reorder_threshold numeric(10,3),
    last_updated timestamp with time zone,
    backed_up_at timestamp with time zone
);


--
-- Name: inventory_inventory_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.inventory_inventory_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: inventory_inventory_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.inventory_inventory_id_seq OWNED BY public.inventory.inventory_id;


--
-- Name: inventory_movements; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inventory_movements (
    movement_id bigint NOT NULL,
    inventory_id integer NOT NULL,
    movement_type character varying(12) NOT NULL,
    quantity_delta numeric(12,3) NOT NULL,
    quantity_after numeric(12,3) NOT NULL,
    reason text,
    reference_type character varying(20),
    reference_id integer,
    performed_by integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT inventory_movements_movement_type_check CHECK (((movement_type)::text = ANY (ARRAY['void'::text, ('opening'::character varying)::text, ('sale'::character varying)::text, ('restock'::character varying)::text, ('spoilage'::character varying)::text, ('adjustment'::character varying)::text, ('transfer_out'::character varying)::text, ('transfer_in'::character varying)::text]))),
    CONSTRAINT inventory_movements_quantity_after_check CHECK ((quantity_after >= (0)::numeric))
);


--
-- Name: inventory_movements_movement_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.inventory_movements_movement_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: inventory_movements_movement_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.inventory_movements_movement_id_seq OWNED BY public.inventory_movements.movement_id;


--
-- Name: menu_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.menu_items (
    item_id integer NOT NULL,
    item_name character varying NOT NULL,
    category character varying,
    selling_price numeric(10,2) NOT NULL,
    is_available boolean DEFAULT true,
    image_url text,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: menu_items_item_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.menu_items_item_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: menu_items_item_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.menu_items_item_id_seq OWNED BY public.menu_items.item_id;


--
-- Name: password_resets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.password_resets (
    reset_id integer NOT NULL,
    user_id integer NOT NULL,
    reset_by integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: password_resets_reset_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.password_resets_reset_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: password_resets_reset_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.password_resets_reset_id_seq OWNED BY public.password_resets.reset_id;


--
-- Name: receipt_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.receipt_settings (
    branch_id integer NOT NULL,
    business_name character varying,
    footer_message text
);


--
-- Name: sim_row_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sim_row_log (
    tbl text NOT NULL,
    row_id bigint NOT NULL
);


--
-- Name: stock_transfers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.stock_transfers (
    transfer_id integer NOT NULL,
    ingredient_id integer NOT NULL,
    from_branch_id integer NOT NULL,
    to_branch_id integer NOT NULL,
    quantity numeric(12,3) NOT NULL,
    note text,
    created_by integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT chk_transfer_branches CHECK ((from_branch_id <> to_branch_id)),
    CONSTRAINT stock_transfers_quantity_check CHECK ((quantity > (0)::numeric))
);


--
-- Name: stock_transfers_transfer_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.stock_transfers_transfer_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: stock_transfers_transfer_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.stock_transfers_transfer_id_seq OWNED BY public.stock_transfers.transfer_id;


--
-- Name: system_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.system_settings (
    setting_key character varying NOT NULL,
    setting_value character varying NOT NULL,
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: tables; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tables (
    table_id integer NOT NULL,
    branch_id integer NOT NULL,
    table_number integer NOT NULL,
    guest_capacity integer DEFAULT 4,
    status character varying(10) DEFAULT 'available'::character varying NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    CONSTRAINT tables_status_check CHECK (((status)::text = ANY ((ARRAY['available'::character varying, 'occupied'::character varying])::text[])))
);


--
-- Name: tables_table_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tables_table_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tables_table_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tables_table_id_seq OWNED BY public.tables.table_id;


--
-- Name: transaction_containers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.transaction_containers (
    id bigint NOT NULL,
    transaction_id integer NOT NULL,
    size_code character varying(10) NOT NULL,
    label character varying(40) NOT NULL,
    unit_price numeric(10,2) NOT NULL,
    quantity integer NOT NULL,
    CONSTRAINT transaction_containers_quantity_check CHECK (((quantity >= 1) AND (quantity <= 99))),
    CONSTRAINT transaction_containers_unit_price_check CHECK ((unit_price >= (0)::numeric))
);


--
-- Name: transaction_containers_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.transaction_containers_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: transaction_containers_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.transaction_containers_id_seq OWNED BY public.transaction_containers.id;


--
-- Name: transaction_inventory_deductions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.transaction_inventory_deductions (
    transaction_id integer NOT NULL,
    deducted_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: transaction_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.transaction_items (
    tx_item_id integer NOT NULL,
    transaction_id integer NOT NULL,
    item_id integer NOT NULL,
    quantity integer NOT NULL,
    unit_price numeric(10,2) NOT NULL,
    subtotal numeric(10,2) NOT NULL,
    note character varying(120),
    pwd_applied boolean DEFAULT false NOT NULL
);


--
-- Name: transaction_items_tx_item_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.transaction_items_tx_item_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: transaction_items_tx_item_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.transaction_items_tx_item_id_seq OWNED BY public.transaction_items.tx_item_id;


--
-- Name: transactions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.transactions (
    transaction_id integer NOT NULL,
    branch_id integer NOT NULL,
    cashier_id integer NOT NULL,
    table_id integer,
    order_type character varying(10) NOT NULL,
    status character varying(10) DEFAULT 'paid'::character varying NOT NULL,
    total_amount numeric(10,2) NOT NULL,
    payment_method character varying(20),
    receipt_url text,
    transaction_at timestamp with time zone DEFAULT now(),
    customer_name character varying(100),
    guest_count integer,
    order_status character varying(10) DEFAULT 'completed'::character varying NOT NULL,
    paid_at timestamp with time zone,
    subtotal_amount numeric(12,2),
    vatable_sales numeric(12,2),
    vat_amount numeric(12,2),
    vat_exempt_sales numeric(12,2),
    pwd_discount numeric(12,2) DEFAULT 0 NOT NULL,
    pwd_name character varying(100),
    pwd_id_number character varying(50),
    amount_tendered numeric(12,2),
    payment_reference character varying(13),
    container_fee numeric(10,2) DEFAULT 0 NOT NULL,
    delivery_fee numeric(10,2) DEFAULT 0 NOT NULL,
    voided_at timestamp with time zone,
    voided_by integer,
    void_reason character varying(200),
    merged_into integer,
    payment_proof_path text,
    cleared_at timestamp with time zone,
    is_simulated boolean DEFAULT false NOT NULL,
    CONSTRAINT chk_amount_tendered CHECK (((amount_tendered IS NULL) OR ((amount_tendered >= total_amount) AND ((payment_method)::text = 'cash'::text)))),
    CONSTRAINT chk_order_status CHECK (((order_status)::text = ANY (ARRAY['voided'::text, ('pending'::character varying)::text, ('completed'::character varying)::text]))),
    CONSTRAINT chk_payment_reference CHECK (((payment_reference IS NULL) OR (((payment_method)::text = 'gcash'::text) AND ((payment_reference)::text ~ '^[0-9]{13}$'::text)))),
    CONSTRAINT transactions_container_fee_check CHECK ((container_fee >= (0)::numeric)),
    CONSTRAINT transactions_delivery_fee_check CHECK ((delivery_fee >= (0)::numeric)),
    CONSTRAINT transactions_guest_count_check CHECK (((guest_count IS NULL) OR (guest_count > 0))),
    CONSTRAINT transactions_order_type_check CHECK (((order_type)::text = ANY ((ARRAY['dine-in'::character varying, 'take-out'::character varying, 'delivery'::character varying])::text[]))),
    CONSTRAINT transactions_status_check CHECK (((status)::text = ANY (ARRAY['voided'::text, ('paid'::character varying)::text, ('unpaid'::character varying)::text])))
);


--
-- Name: transactions_transaction_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.transactions_transaction_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: transactions_transaction_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.transactions_transaction_id_seq OWNED BY public.transactions.transaction_id;


--
-- Name: users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.users (
    user_id integer NOT NULL,
    branch_id integer,
    full_name character varying NOT NULL,
    user_name character varying NOT NULL,
    password character varying NOT NULL,
    role character varying(10) NOT NULL,
    is_active boolean DEFAULT true,
    created_at timestamp with time zone DEFAULT now(),
    must_change_password boolean DEFAULT false NOT NULL,
    password_changed_at timestamp with time zone,
    temp_password_expires_at timestamp with time zone,
    CONSTRAINT users_role_check CHECK (((role)::text = ANY ((ARRAY['owner'::character varying, 'cashier'::character varying, 'kitchen'::character varying])::text[])))
);


--
-- Name: users_user_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.users_user_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: users_user_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.users_user_id_seq OWNED BY public.users.user_id;


--
-- Name: ai_forecasts forecast_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_forecasts ALTER COLUMN forecast_id SET DEFAULT nextval('public.ai_forecasts_forecast_id_seq'::regclass);


--
-- Name: ai_insights insight_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_insights ALTER COLUMN insight_id SET DEFAULT nextval('public.ai_insights_insight_id_seq'::regclass);


--
-- Name: bill_of_materials bom_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bill_of_materials ALTER COLUMN bom_id SET DEFAULT nextval('public.bill_of_materials_bom_id_seq'::regclass);


--
-- Name: branches branch_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.branches ALTER COLUMN branch_id SET DEFAULT nextval('public.branches_branch_id_seq'::regclass);


--
-- Name: expenses expense_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.expenses ALTER COLUMN expense_id SET DEFAULT nextval('public.expenses_expense_id_seq'::regclass);


--
-- Name: ingredients ingredient_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ingredients ALTER COLUMN ingredient_id SET DEFAULT nextval('public.ingredients_ingredient_id_seq'::regclass);


--
-- Name: inventory inventory_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory ALTER COLUMN inventory_id SET DEFAULT nextval('public.inventory_inventory_id_seq'::regclass);


--
-- Name: inventory_movements movement_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_movements ALTER COLUMN movement_id SET DEFAULT nextval('public.inventory_movements_movement_id_seq'::regclass);


--
-- Name: menu_items item_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.menu_items ALTER COLUMN item_id SET DEFAULT nextval('public.menu_items_item_id_seq'::regclass);


--
-- Name: password_resets reset_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.password_resets ALTER COLUMN reset_id SET DEFAULT nextval('public.password_resets_reset_id_seq'::regclass);


--
-- Name: stock_transfers transfer_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_transfers ALTER COLUMN transfer_id SET DEFAULT nextval('public.stock_transfers_transfer_id_seq'::regclass);


--
-- Name: tables table_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tables ALTER COLUMN table_id SET DEFAULT nextval('public.tables_table_id_seq'::regclass);


--
-- Name: transaction_containers id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.transaction_containers ALTER COLUMN id SET DEFAULT nextval('public.transaction_containers_id_seq'::regclass);


--
-- Name: transaction_items tx_item_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.transaction_items ALTER COLUMN tx_item_id SET DEFAULT nextval('public.transaction_items_tx_item_id_seq'::regclass);


--
-- Name: transactions transaction_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.transactions ALTER COLUMN transaction_id SET DEFAULT nextval('public.transactions_transaction_id_seq'::regclass);


--
-- Name: users user_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users ALTER COLUMN user_id SET DEFAULT nextval('public.users_user_id_seq'::regclass);


--
-- Name: ai_forecasts ai_forecasts_branch_item_day_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_forecasts
    ADD CONSTRAINT ai_forecasts_branch_item_day_key UNIQUE (branch_id, item_id, computed_date);


--
-- Name: ai_forecasts ai_forecasts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_forecasts
    ADD CONSTRAINT ai_forecasts_pkey PRIMARY KEY (forecast_id);


--
-- Name: ai_insights ai_insights_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_insights
    ADD CONSTRAINT ai_insights_pkey PRIMARY KEY (insight_id);


--
-- Name: bill_of_materials bill_of_materials_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bill_of_materials
    ADD CONSTRAINT bill_of_materials_pkey PRIMARY KEY (bom_id);


--
-- Name: bill_of_materials bom_item_ingredient_uq; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bill_of_materials
    ADD CONSTRAINT bom_item_ingredient_uq UNIQUE (item_id, ingredient_id);


--
-- Name: branches branches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.branches
    ADD CONSTRAINT branches_pkey PRIMARY KEY (branch_id);


--
-- Name: delivery_details chk_delivery_address; Type: CHECK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE public.delivery_details
    ADD CONSTRAINT chk_delivery_address CHECK ((((fulfilment)::text = 'pickup'::text) OR ((province IS NOT NULL) AND (city_municipality IS NOT NULL) AND (barangay IS NOT NULL) AND (street IS NOT NULL) AND (zip_code IS NOT NULL)))) NOT VALID;


--
-- Name: container_sizes container_sizes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.container_sizes
    ADD CONSTRAINT container_sizes_pkey PRIMARY KEY (code);


--
-- Name: delivery_details delivery_details_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.delivery_details
    ADD CONSTRAINT delivery_details_pkey PRIMARY KEY (transaction_id);


--
-- Name: expenses expenses_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.expenses
    ADD CONSTRAINT expenses_pkey PRIMARY KEY (expense_id);


--
-- Name: ingredients ingredients_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ingredients
    ADD CONSTRAINT ingredients_pkey PRIMARY KEY (ingredient_id);


--
-- Name: inventory inventory_branch_id_ingredient_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory
    ADD CONSTRAINT inventory_branch_id_ingredient_id_key UNIQUE (branch_id, ingredient_id);


--
-- Name: inventory_movements inventory_movements_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_movements
    ADD CONSTRAINT inventory_movements_pkey PRIMARY KEY (movement_id);


--
-- Name: inventory inventory_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory
    ADD CONSTRAINT inventory_pkey PRIMARY KEY (inventory_id);


--
-- Name: menu_items menu_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.menu_items
    ADD CONSTRAINT menu_items_pkey PRIMARY KEY (item_id);


--
-- Name: password_resets password_resets_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.password_resets
    ADD CONSTRAINT password_resets_pkey PRIMARY KEY (reset_id);


--
-- Name: receipt_settings receipt_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.receipt_settings
    ADD CONSTRAINT receipt_settings_pkey PRIMARY KEY (branch_id);


--
-- Name: sim_row_log sim_row_log_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sim_row_log
    ADD CONSTRAINT sim_row_log_pkey PRIMARY KEY (tbl, row_id);


--
-- Name: stock_transfers stock_transfers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_transfers
    ADD CONSTRAINT stock_transfers_pkey PRIMARY KEY (transfer_id);


--
-- Name: system_settings system_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.system_settings
    ADD CONSTRAINT system_settings_pkey PRIMARY KEY (setting_key);


--
-- Name: tables tables_branch_id_table_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tables
    ADD CONSTRAINT tables_branch_id_table_number_key UNIQUE (branch_id, table_number);


--
-- Name: tables tables_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tables
    ADD CONSTRAINT tables_pkey PRIMARY KEY (table_id);


--
-- Name: transaction_containers transaction_containers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.transaction_containers
    ADD CONSTRAINT transaction_containers_pkey PRIMARY KEY (id);


--
-- Name: transaction_containers transaction_containers_transaction_id_size_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.transaction_containers
    ADD CONSTRAINT transaction_containers_transaction_id_size_code_key UNIQUE (transaction_id, size_code);


--
-- Name: transaction_inventory_deductions transaction_inventory_deductions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.transaction_inventory_deductions
    ADD CONSTRAINT transaction_inventory_deductions_pkey PRIMARY KEY (transaction_id);


--
-- Name: transaction_items transaction_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.transaction_items
    ADD CONSTRAINT transaction_items_pkey PRIMARY KEY (tx_item_id);


--
-- Name: transactions transactions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.transactions
    ADD CONSTRAINT transactions_pkey PRIMARY KEY (transaction_id);


--
-- Name: users users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (user_id);


--
-- Name: users users_user_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_user_name_key UNIQUE (user_name);


--
-- Name: idx_ai_insights_scope_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ai_insights_scope_date ON public.ai_insights USING btree (scope_key, insight_date, created_at DESC);


--
-- Name: idx_expenses_branch_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_expenses_branch_date ON public.expenses USING btree (branch_id, expense_date);


--
-- Name: idx_mov_ref; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_mov_ref ON public.inventory_movements USING btree (reference_type, reference_id);


--
-- Name: idx_movements_inventory_time; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_movements_inventory_time ON public.inventory_movements USING btree (inventory_id, created_at DESC, movement_id DESC);


--
-- Name: idx_stock_transfers_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_stock_transfers_created ON public.stock_transfers USING btree (created_at DESC);


--
-- Name: idx_titems_tx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_titems_tx ON public.transaction_items USING btree (transaction_id);


--
-- Name: idx_transactions_branch_time; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_transactions_branch_time ON public.transactions USING btree (branch_id, transaction_at DESC);


--
-- Name: idx_transactions_simulated; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_transactions_simulated ON public.transactions USING btree (transaction_id) WHERE is_simulated;


--
-- Name: idx_transactions_table_time; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_transactions_table_time ON public.transactions USING btree (table_id, transaction_at DESC) WHERE (table_id IS NOT NULL);


--
-- Name: idx_transactions_time; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_transactions_time ON public.transactions USING btree (transaction_at DESC);


--
-- Name: idx_transactions_unpaid; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_transactions_unpaid ON public.transactions USING btree (branch_id) WHERE ((status)::text = 'unpaid'::text);


--
-- Name: idx_tx_name_trgm; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_tx_name_trgm ON public.transactions USING gin (customer_name extensions.gin_trgm_ops);


--
-- Name: idx_tx_status_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_tx_status_at ON public.transactions USING btree (status, transaction_at DESC);


--
-- Name: idx_tx_table_active; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_tx_table_active ON public.transactions USING btree (table_id) WHERE ((cleared_at IS NULL) AND (table_id IS NOT NULL));


--
-- Name: idx_tx_unpaid_time; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_tx_unpaid_time ON public.transactions USING btree (branch_id, transaction_at DESC) WHERE ((status)::text = 'unpaid'::text);


--
-- Name: idx_txi_item; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_txi_item ON public.transaction_items USING btree (item_id);


--
-- Name: idx_txi_tx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_txi_tx ON public.transaction_items USING btree (transaction_id);


--
-- Name: uq_bom_item_ingredient; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_bom_item_ingredient ON public.bill_of_materials USING btree (item_id, ingredient_id);


--
-- Name: uq_ingredient_name; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_ingredient_name ON public.ingredients USING btree (ingredient_name);


--
-- Name: uq_ingredients_name; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_ingredients_name ON public.ingredients USING btree (ingredient_name);


--
-- Name: uq_inventory_branch_ingredient; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_inventory_branch_ingredient ON public.inventory USING btree (branch_id, ingredient_id);


--
-- Name: uq_menu_items_name; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_menu_items_name ON public.menu_items USING btree (item_name);


--
-- Name: uq_transactions_gcash_ref; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_transactions_gcash_ref ON public.transactions USING btree (payment_reference) WHERE (payment_reference IS NOT NULL);


--
-- Name: transactions trg_deduct_inventory_on_completion; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_deduct_inventory_on_completion AFTER UPDATE OF order_status ON public.transactions FOR EACH ROW WHEN ((((old.order_status)::text IS DISTINCT FROM (new.order_status)::text) AND ((new.order_status)::text = 'completed'::text))) EXECUTE FUNCTION public.deduct_inventory_for_completed_order();


--
-- Name: ai_forecasts ai_forecasts_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_forecasts
    ADD CONSTRAINT ai_forecasts_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.branches(branch_id);


--
-- Name: ai_forecasts ai_forecasts_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_forecasts
    ADD CONSTRAINT ai_forecasts_item_id_fkey FOREIGN KEY (item_id) REFERENCES public.menu_items(item_id);


--
-- Name: bill_of_materials bill_of_materials_ingredient_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bill_of_materials
    ADD CONSTRAINT bill_of_materials_ingredient_id_fkey FOREIGN KEY (ingredient_id) REFERENCES public.ingredients(ingredient_id);


--
-- Name: bill_of_materials bill_of_materials_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bill_of_materials
    ADD CONSTRAINT bill_of_materials_item_id_fkey FOREIGN KEY (item_id) REFERENCES public.menu_items(item_id);


--
-- Name: delivery_details delivery_details_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.delivery_details
    ADD CONSTRAINT delivery_details_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES public.transactions(transaction_id) ON DELETE CASCADE;


--
-- Name: expenses expenses_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.expenses
    ADD CONSTRAINT expenses_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.branches(branch_id);


--
-- Name: expenses expenses_recorded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.expenses
    ADD CONSTRAINT expenses_recorded_by_fkey FOREIGN KEY (recorded_by) REFERENCES public.users(user_id);


--
-- Name: inventory inventory_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory
    ADD CONSTRAINT inventory_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.branches(branch_id);


--
-- Name: inventory inventory_ingredient_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory
    ADD CONSTRAINT inventory_ingredient_id_fkey FOREIGN KEY (ingredient_id) REFERENCES public.ingredients(ingredient_id);


--
-- Name: inventory_movements inventory_movements_inventory_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_movements
    ADD CONSTRAINT inventory_movements_inventory_id_fkey FOREIGN KEY (inventory_id) REFERENCES public.inventory(inventory_id);


--
-- Name: inventory_movements inventory_movements_performed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_movements
    ADD CONSTRAINT inventory_movements_performed_by_fkey FOREIGN KEY (performed_by) REFERENCES public.users(user_id);


--
-- Name: password_resets password_resets_reset_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.password_resets
    ADD CONSTRAINT password_resets_reset_by_fkey FOREIGN KEY (reset_by) REFERENCES public.users(user_id);


--
-- Name: password_resets password_resets_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.password_resets
    ADD CONSTRAINT password_resets_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(user_id);


--
-- Name: receipt_settings receipt_settings_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.receipt_settings
    ADD CONSTRAINT receipt_settings_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.branches(branch_id);


--
-- Name: stock_transfers stock_transfers_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_transfers
    ADD CONSTRAINT stock_transfers_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(user_id);


--
-- Name: stock_transfers stock_transfers_from_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_transfers
    ADD CONSTRAINT stock_transfers_from_branch_id_fkey FOREIGN KEY (from_branch_id) REFERENCES public.branches(branch_id);


--
-- Name: stock_transfers stock_transfers_ingredient_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_transfers
    ADD CONSTRAINT stock_transfers_ingredient_id_fkey FOREIGN KEY (ingredient_id) REFERENCES public.ingredients(ingredient_id);


--
-- Name: stock_transfers stock_transfers_to_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_transfers
    ADD CONSTRAINT stock_transfers_to_branch_id_fkey FOREIGN KEY (to_branch_id) REFERENCES public.branches(branch_id);


--
-- Name: tables tables_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tables
    ADD CONSTRAINT tables_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.branches(branch_id);


--
-- Name: transaction_containers transaction_containers_size_code_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.transaction_containers
    ADD CONSTRAINT transaction_containers_size_code_fkey FOREIGN KEY (size_code) REFERENCES public.container_sizes(code) ON UPDATE CASCADE;


--
-- Name: transaction_containers transaction_containers_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.transaction_containers
    ADD CONSTRAINT transaction_containers_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES public.transactions(transaction_id) ON DELETE CASCADE;


--
-- Name: transaction_inventory_deductions transaction_inventory_deductions_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.transaction_inventory_deductions
    ADD CONSTRAINT transaction_inventory_deductions_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES public.transactions(transaction_id);


--
-- Name: transaction_items transaction_items_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.transaction_items
    ADD CONSTRAINT transaction_items_item_id_fkey FOREIGN KEY (item_id) REFERENCES public.menu_items(item_id);


--
-- Name: transaction_items transaction_items_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.transaction_items
    ADD CONSTRAINT transaction_items_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES public.transactions(transaction_id);


--
-- Name: transactions transactions_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.transactions
    ADD CONSTRAINT transactions_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.branches(branch_id);


--
-- Name: transactions transactions_cashier_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.transactions
    ADD CONSTRAINT transactions_cashier_id_fkey FOREIGN KEY (cashier_id) REFERENCES public.users(user_id);


--
-- Name: transactions transactions_merged_into_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.transactions
    ADD CONSTRAINT transactions_merged_into_fkey FOREIGN KEY (merged_into) REFERENCES public.transactions(transaction_id);


--
-- Name: transactions transactions_table_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.transactions
    ADD CONSTRAINT transactions_table_id_fkey FOREIGN KEY (table_id) REFERENCES public.tables(table_id);


--
-- Name: transactions transactions_voided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.transactions
    ADD CONSTRAINT transactions_voided_by_fkey FOREIGN KEY (voided_by) REFERENCES public.users(user_id);


--
-- Name: users users_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.branches(branch_id);


--
-- Name: ai_forecasts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ai_forecasts ENABLE ROW LEVEL SECURITY;

--
-- Name: ai_insights; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ai_insights ENABLE ROW LEVEL SECURITY;

--
-- Name: bill_of_materials; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.bill_of_materials ENABLE ROW LEVEL SECURITY;

--
-- Name: branches; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.branches ENABLE ROW LEVEL SECURITY;

--
-- Name: container_sizes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.container_sizes ENABLE ROW LEVEL SECURITY;

--
-- Name: delivery_details; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.delivery_details ENABLE ROW LEVEL SECURITY;

--
-- Name: expenses; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;

--
-- Name: ingredients; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ingredients ENABLE ROW LEVEL SECURITY;

--
-- Name: inventory; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.inventory ENABLE ROW LEVEL SECURITY;

--
-- Name: inventory_backup_before_sim; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.inventory_backup_before_sim ENABLE ROW LEVEL SECURITY;

--
-- Name: inventory_movements; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.inventory_movements ENABLE ROW LEVEL SECURITY;

--
-- Name: menu_items; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.menu_items ENABLE ROW LEVEL SECURITY;

--
-- Name: password_resets; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.password_resets ENABLE ROW LEVEL SECURITY;

--
-- Name: receipt_settings; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.receipt_settings ENABLE ROW LEVEL SECURITY;

--
-- Name: sim_row_log; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.sim_row_log ENABLE ROW LEVEL SECURITY;

--
-- Name: stock_transfers; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.stock_transfers ENABLE ROW LEVEL SECURITY;

--
-- Name: system_settings; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.system_settings ENABLE ROW LEVEL SECURITY;

--
-- Name: tables; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.tables ENABLE ROW LEVEL SECURITY;

--
-- Name: transaction_containers; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.transaction_containers ENABLE ROW LEVEL SECURITY;

--
-- Name: transaction_inventory_deductions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.transaction_inventory_deductions ENABLE ROW LEVEL SECURITY;

--
-- Name: transaction_items; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.transaction_items ENABLE ROW LEVEL SECURITY;

--
-- Name: transactions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;

--
-- Name: users; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;

--
-- PostgreSQL database dump complete
--

\unrestrict 8E2JisUp40NaEVZrcl8ylNeafsArMAGV5qh5F2Vt5ZonspSorTOHPmNPMWoA1Rg

