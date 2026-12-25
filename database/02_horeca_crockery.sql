-- =============================================================================
-- HOMESEVA DATABASE: 02 - HORECA ESSENTIALS & CROCKERY RENTAL
-- =============================================================================
-- Business Slug: horeca-essentials (with crockery-rental division)
-- Industry: Commercial Kitchenware Sales, Premium Event & Banquet Crockery Rentals
-- =============================================================================

DO $$
DECLARE
  b_id TEXT;
BEGIN
  SELECT id::text INTO b_id FROM public.businesses WHERE slug = 'horeca-essentials';
  IF b_id IS NULL THEN RETURN; END IF;

  -- 1. BUSINESS ROLES (STRICT ZERO-SHARED SUB-COMPANY VERTICAL ISOLATION)
  -- A. Crockery Rental Vertical Roles
  INSERT INTO public.business_roles (business_id, role_id, label, description, department, password, pin, subcompany_slug) VALUES
  (b_id, 'Owner', 'Owner (Crockery Rental)', 'Complete business oversight, banquet revenue P&L & rental expansion', 'Executive', '12345678', '1234', 'crockery-rental'),
  (b_id, 'General Manager', 'General Manager (Crockery)', 'Overall operations and logistics management for banquet crockery rentals', 'Management', '12345678', '1234', 'crockery-rental'),
  (b_id, 'Rental Logistics Supervisor', 'Rental Logistics Supervisor', 'Banquet and event hire logistics, delivery & return checks', 'Rental', '12345678', '1234', 'crockery-rental'),
  (b_id, 'Inventory & Warehousing Desk', 'Inventory & Warehousing Desk', 'Stock tracking, breakage register, and warehouse audits', 'Inventory', '12345678', '1234', 'crockery-rental'),
  (b_id, 'Banquet Billing & Invoicing', 'Banquet Billing & Invoicing', 'Invoicing, advances, security deposits, and settlement register', 'Finance', '12345678', '1234', 'crockery-rental'),

  -- B. Essentials Sales Vertical Roles
  (b_id, 'Store Manager', 'Store Manager (Sales)', 'Daily B2B orders, kitchenware stock coordination & customer requests', 'Operations', '12345678', '1234', 'essentials-sales'),
  (b_id, 'Sales Representative (Essentials)', 'Sales Representative (Essentials)', 'Commercial cutlery, chinaware, glassware & amenities sales', 'Sales', '12345678', '1234', 'essentials-sales'),
  (b_id, 'Billing & Accounts', 'Billing & Accounts (Sales)', 'Invoices, GST returns, accounts receivables & payment reconciliation', 'Finance', '12345678', '1234', 'essentials-sales'),
  (b_id, 'Logistics & Dispatch', 'Logistics & Dispatch (Sales)', 'Commercial kitchenware delivery manifests, transport logistics & LR receipts', 'Logistics', '12345678', '1234', 'essentials-sales'),
  (b_id, 'General Manager (Sales)', 'General Manager (Essentials Sales)', 'Commercial kitchenware sales oversight, wholesale distribution & expansion', 'Management', '12345678', '1234', 'essentials-sales'),
  (b_id, 'Owner (Sales)', 'Owner (Essentials Sales)', 'Executive P&L oversight, enterprise kitchenware contracts & growth', 'Executive', '12345678', '1234', 'essentials-sales')
  ON CONFLICT (business_id, role_id) DO UPDATE SET
    label = EXCLUDED.label,
    description = EXCLUDED.description,
    department = EXCLUDED.department,
    subcompany_slug = EXCLUDED.subcompany_slug,
    updated_at = NOW();

  -- 2. TABS & MODULE NAVIGATION
  INSERT INTO public.tabs (business_id, tab_key, label, description, sort_order) VALUES
  (b_id, 'crockery_rental', 'Crockery Rental App', 'Bookings, calendar availability, dispatch, and returns', 1),
  (b_id, 'essentials_sales', 'Essentials Supply', 'B2B kitchenware supply catalog and orders', 2),
  (b_id, 'finance', 'Invoices & Ledger', 'Banquet invoices, advance receipts, and ledger', 3),
  (b_id, 'inventory', 'Inventory Master', 'Crockery item stock, broken items and cleaning queue', 4)
  ON CONFLICT (business_id, tab_key) DO UPDATE SET
    label = EXCLUDED.label,
    description = EXCLUDED.description,
    sort_order = EXCLUDED.sort_order;

END $$;

-- 4. CROCKERY RENTAL RELATIONAL ENGINE (10 DEDICATED TABLES — ALIGNED WITH PRISMA SCHEMA)
CREATE TABLE IF NOT EXISTS public."crockery_items" (
  "id" TEXT NOT NULL,
  "business_id" TEXT NOT NULL DEFAULT 'horeca-essentials',
  "name" TEXT NOT NULL,
  "category" TEXT NOT NULL,
  "pack_size" INTEGER NOT NULL DEFAULT 1,
  "rent_per_day" DECIMAL(10, 2) NOT NULL DEFAULT 0,
  "rent_basis" TEXT NOT NULL DEFAULT 'per_day',
  "replacement_cost" DECIMAL(10, 2) NOT NULL DEFAULT 0,
  "total_quantity" INTEGER NOT NULL DEFAULT 0,
  "in_godown" INTEGER NOT NULL DEFAULT 0,
  "out_on_rent" INTEGER NOT NULL DEFAULT 0,
  "in_cleaning" INTEGER NOT NULL DEFAULT 0,
  "written_off" INTEGER NOT NULL DEFAULT 0,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "image" TEXT,
  "low_stock_threshold" INTEGER DEFAULT 50,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "crockery_items_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS public."crockery_customers" (
  "id" TEXT NOT NULL,
  "business_id" TEXT NOT NULL DEFAULT 'horeca-essentials',
  "name" TEXT NOT NULL,
  "phone" TEXT NOT NULL,
  "alt_phone" TEXT,
  "address" TEXT NOT NULL,
  "shipping_address" TEXT,
  "gstin" TEXT,
  "tag" TEXT NOT NULL DEFAULT 'regular',
  "notes" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "crockery_customers_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS public."crockery_bookings" (
  "id" TEXT NOT NULL,
  "business_id" TEXT NOT NULL DEFAULT 'horeca-essentials',
  "booking_number" TEXT NOT NULL,
  "customer_id" TEXT,
  "customer_name" TEXT NOT NULL,
  "customer_phone" TEXT NOT NULL,
  "customer_address" TEXT NOT NULL,
  "event_type" TEXT NOT NULL DEFAULT 'Wedding',
  "event_date" TEXT NOT NULL,
  "delivery_date" TEXT NOT NULL,
  "expected_return_date" TEXT NOT NULL,
  "actual_return_date" TEXT,
  "venue_name" TEXT NOT NULL,
  "venue_address" TEXT NOT NULL,
  "contact_person" TEXT,
  "status" TEXT NOT NULL DEFAULT 'Quotation',
  "transport_charge" DECIMAL(12, 2) NOT NULL DEFAULT 0,
  "discount" DECIMAL(12, 2) NOT NULL DEFAULT 0,
  "advance_paid" DECIMAL(12, 2) NOT NULL DEFAULT 0,
  "security_deposit" DECIMAL(12, 2) NOT NULL DEFAULT 0,
  "damage_charge" DECIMAL(12, 2) NOT NULL DEFAULT 0,
  "late_fee" DECIMAL(12, 2) NOT NULL DEFAULT 0,
  "notes" TEXT,
  "dispatched_at" TIMESTAMP(3),
  "returned_at" TIMESTAMP(3),
  "dispatched_by" TEXT,
  "vehicle_details" TEXT,
  "signature_dispatch" TEXT,
  "signature_return" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "crockery_bookings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS public."crockery_booking_items" (
  "id" TEXT NOT NULL,
  "business_id" TEXT NOT NULL DEFAULT 'horeca-essentials',
  "booking_id" TEXT NOT NULL,
  "item_id" TEXT,
  "item_name" TEXT NOT NULL,
  "category" TEXT NOT NULL DEFAULT 'plates',
  "pack_size" INTEGER NOT NULL DEFAULT 1,
  "quantity" INTEGER NOT NULL DEFAULT 1,
  "dispatched_quantity" INTEGER NOT NULL DEFAULT 0,
  "returned_good" INTEGER NOT NULL DEFAULT 0,
  "returned_broken" INTEGER NOT NULL DEFAULT 0,
  "returned_missing" INTEGER NOT NULL DEFAULT 0,
  "rate_snapshot" DECIMAL(10, 2) NOT NULL DEFAULT 0,
  "rent_basis" TEXT NOT NULL DEFAULT 'per_day',
  "replacement_cost_snapshot" DECIMAL(10, 2) NOT NULL DEFAULT 0,
  "damage_grade" TEXT,
  CONSTRAINT "crockery_booking_items_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS public."crockery_stock_movements" (
  "id" TEXT NOT NULL,
  "business_id" TEXT NOT NULL DEFAULT 'horeca-essentials',
  "item_id" TEXT NOT NULL,
  "item_name" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "quantity" INTEGER NOT NULL,
  "bucket_from" TEXT,
  "bucket_to" TEXT,
  "booking_id" TEXT,
  "booking_number" TEXT,
  "user" TEXT NOT NULL DEFAULT 'Staff',
  "reason" TEXT NOT NULL DEFAULT '',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "crockery_stock_movements_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS public."crockery_invoices" (
  "id" TEXT NOT NULL,
  "business_id" TEXT NOT NULL DEFAULT 'horeca-essentials',
  "firm" TEXT NOT NULL DEFAULT 'someshwar',
  "invoice_number" TEXT NOT NULL,
  "financial_year" TEXT NOT NULL DEFAULT '2026-27',
  "booking_id" TEXT,
  "booking_number" TEXT NOT NULL,
  "customer_id" TEXT,
  "customer_name" TEXT NOT NULL,
  "customer_phone" TEXT NOT NULL,
  "customer_address" TEXT NOT NULL,
  "customer_gstin" TEXT,
  "consignee_name" TEXT,
  "consignee_address" TEXT,
  "consignee_gstin" TEXT,
  "delivery_note" TEXT,
  "dispatch_doc_no" TEXT,
  "delivery_date" TEXT NOT NULL,
  "return_date" TEXT NOT NULL,
  "event_date" TEXT,
  "rent_days" INTEGER NOT NULL DEFAULT 1,
  "rent_amount" DECIMAL(12, 2) NOT NULL DEFAULT 0,
  "transport_charge" DECIMAL(12, 2) NOT NULL DEFAULT 0,
  "damage_amount" DECIMAL(12, 2) NOT NULL DEFAULT 0,
  "late_fee" DECIMAL(12, 2) NOT NULL DEFAULT 0,
  "discount" DECIMAL(12, 2) NOT NULL DEFAULT 0,
  "round_off" DECIMAL(10, 2) NOT NULL DEFAULT 0,
  "tax_amount" DECIMAL(12, 2) NOT NULL DEFAULT 0,
  "tax_rate" DECIMAL(6, 2) NOT NULL DEFAULT 0,
  "total_amount" DECIMAL(12, 2) NOT NULL DEFAULT 0,
  "advance_paid" DECIMAL(12, 2) NOT NULL DEFAULT 0,
  "balance_due" DECIMAL(12, 2) NOT NULL DEFAULT 0,
  "status" TEXT NOT NULL DEFAULT 'draft',
  "issued_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "issued_by" TEXT NOT NULL DEFAULT 'Billing Staff',
  "remarks" TEXT,
  CONSTRAINT "crockery_invoices_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS public."crockery_invoice_lines" (
  "id" TEXT NOT NULL,
  "business_id" TEXT NOT NULL DEFAULT 'horeca-essentials',
  "invoice_id" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "particulars" TEXT,
  "hsn_sac" TEXT DEFAULT '997319',
  "quantity" DECIMAL(12, 2) NOT NULL DEFAULT 1,
  "rate" DECIMAL(12, 2) NOT NULL DEFAULT 0,
  "per" TEXT DEFAULT 'Nos',
  "days" DECIMAL(12, 2) DEFAULT 1,
  "amount" DECIMAL(12, 2) NOT NULL DEFAULT 0,
  "type" TEXT NOT NULL DEFAULT 'rent',
  CONSTRAINT "crockery_invoice_lines_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS public."crockery_payments" (
  "id" TEXT NOT NULL,
  "business_id" TEXT NOT NULL DEFAULT 'horeca-essentials',
  "booking_id" TEXT,
  "invoice_id" TEXT,
  "booking_number" TEXT NOT NULL,
  "customer_id" TEXT,
  "customer_name" TEXT NOT NULL,
  "amount" DECIMAL(12, 2) NOT NULL DEFAULT 0,
  "method" TEXT NOT NULL DEFAULT 'UPI',
  "reference" TEXT,
  "notes" TEXT,
  "date" TEXT NOT NULL,
  "received_by" TEXT NOT NULL DEFAULT 'Staff',
  "direction" TEXT NOT NULL DEFAULT 'received',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "crockery_payments_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS public."crockery_package_combos" (
  "id" TEXT NOT NULL,
  "business_id" TEXT NOT NULL DEFAULT 'horeca-essentials',
  "name" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "suggested_guests" INTEGER NOT NULL DEFAULT 100,
  "items_json" JSONB NOT NULL DEFAULT '[]',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "crockery_package_combos_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS public."crockery_business_profile" (
  "id" TEXT NOT NULL,
  "business_id" TEXT NOT NULL DEFAULT 'horeca-essentials',
  "name" TEXT NOT NULL DEFAULT 'HomeSeva Crockery & Catering Rentals',
  "tagline" TEXT NOT NULL DEFAULT 'Commercial Tableware, Glassware & Buffet Catering Equipment Hire',
  "phone" TEXT NOT NULL DEFAULT '+91 98765 00000',
  "alt_phone" TEXT NOT NULL DEFAULT '',
  "email" TEXT NOT NULL DEFAULT 'rentals@homeseva.com',
  "address" TEXT NOT NULL DEFAULT 'HomeSeva Central Logistics Hub',
  "gstin" TEXT NOT NULL DEFAULT '',
  "upi_id" TEXT NOT NULL DEFAULT '',
  "bank_name" TEXT NOT NULL DEFAULT '',
  "account_number" TEXT NOT NULL DEFAULT '',
  "ifsc" TEXT NOT NULL DEFAULT '',
  "terms_conditions" TEXT NOT NULL DEFAULT E'1. All counts must be verified upon delivery and return.\n2. Broken or missing pieces will be charged at current replacement cost.\n3. Overdue rentals attract standard daily fee plus late surcharge.',
  "default_prep_days" INTEGER NOT NULL DEFAULT 0,
  "return_buffer_days" INTEGER NOT NULL DEFAULT 1,
  "cleaning_stage_enabled" BOOLEAN NOT NULL DEFAULT true,
  "late_fee_multiplier" DECIMAL(5, 2) NOT NULL DEFAULT 1.0,
  "min_advance_percent" DECIMAL(5, 2) NOT NULL DEFAULT 25.0,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "crockery_business_profile_pkey" PRIMARY KEY ("id")
);

-- 5. INDEXES
CREATE INDEX IF NOT EXISTS "crockery_items_business_id_idx" ON public."crockery_items"("business_id");
CREATE INDEX IF NOT EXISTS "crockery_items_category_idx" ON public."crockery_items"("category");
CREATE INDEX IF NOT EXISTS "crockery_customers_business_id_idx" ON public."crockery_customers"("business_id");
CREATE INDEX IF NOT EXISTS "crockery_customers_phone_idx" ON public."crockery_customers"("phone");
CREATE UNIQUE INDEX IF NOT EXISTS "crockery_bookings_booking_number_key" ON public."crockery_bookings"("booking_number");
CREATE INDEX IF NOT EXISTS "crockery_bookings_business_id_idx" ON public."crockery_bookings"("business_id");
CREATE INDEX IF NOT EXISTS "crockery_bookings_status_idx" ON public."crockery_bookings"("status");
CREATE INDEX IF NOT EXISTS "crockery_bookings_customer_phone_idx" ON public."crockery_bookings"("customer_phone");
CREATE INDEX IF NOT EXISTS "crockery_booking_items_booking_id_idx" ON public."crockery_booking_items"("booking_id");
CREATE INDEX IF NOT EXISTS "crockery_booking_items_item_id_idx" ON public."crockery_booking_items"("item_id");
CREATE INDEX IF NOT EXISTS "crockery_stock_movements_business_id_idx" ON public."crockery_stock_movements"("business_id");
CREATE INDEX IF NOT EXISTS "crockery_stock_movements_item_id_idx" ON public."crockery_stock_movements"("item_id");
CREATE UNIQUE INDEX IF NOT EXISTS "crockery_invoices_invoice_number_key" ON public."crockery_invoices"("invoice_number");
CREATE INDEX IF NOT EXISTS "crockery_invoices_business_id_idx" ON public."crockery_invoices"("business_id");
CREATE INDEX IF NOT EXISTS "crockery_invoices_booking_id_idx" ON public."crockery_invoices"("booking_id");
CREATE INDEX IF NOT EXISTS "crockery_invoices_customer_id_idx" ON public."crockery_invoices"("customer_id");
CREATE INDEX IF NOT EXISTS "crockery_invoices_status_idx" ON public."crockery_invoices"("status");
CREATE INDEX IF NOT EXISTS "crockery_invoice_lines_invoice_id_idx" ON public."crockery_invoice_lines"("invoice_id");
CREATE INDEX IF NOT EXISTS "crockery_payments_business_id_idx" ON public."crockery_payments"("business_id");
CREATE INDEX IF NOT EXISTS "crockery_payments_booking_id_idx" ON public."crockery_payments"("booking_id");
CREATE INDEX IF NOT EXISTS "crockery_payments_invoice_id_idx" ON public."crockery_payments"("invoice_id");
CREATE INDEX IF NOT EXISTS "crockery_package_combos_business_id_idx" ON public."crockery_package_combos"("business_id");
CREATE UNIQUE INDEX IF NOT EXISTS "crockery_business_profile_business_id_key" ON public."crockery_business_profile"("business_id");

-- 6. FOREIGN KEYS (IDEMPOTENT)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crockery_bookings_customer_id_fkey') THEN
    ALTER TABLE public."crockery_bookings" ADD CONSTRAINT "crockery_bookings_customer_id_fkey"
      FOREIGN KEY ("customer_id") REFERENCES public."crockery_customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crockery_booking_items_booking_id_fkey') THEN
    ALTER TABLE public."crockery_booking_items" ADD CONSTRAINT "crockery_booking_items_booking_id_fkey"
      FOREIGN KEY ("booking_id") REFERENCES public."crockery_bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crockery_booking_items_item_id_fkey') THEN
    ALTER TABLE public."crockery_booking_items" ADD CONSTRAINT "crockery_booking_items_item_id_fkey"
      FOREIGN KEY ("item_id") REFERENCES public."crockery_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crockery_stock_movements_item_id_fkey') THEN
    ALTER TABLE public."crockery_stock_movements" ADD CONSTRAINT "crockery_stock_movements_item_id_fkey"
      FOREIGN KEY ("item_id") REFERENCES public."crockery_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crockery_invoices_booking_id_fkey') THEN
    ALTER TABLE public."crockery_invoices" ADD CONSTRAINT "crockery_invoices_booking_id_fkey"
      FOREIGN KEY ("booking_id") REFERENCES public."crockery_bookings"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crockery_invoice_lines_invoice_id_fkey') THEN
    ALTER TABLE public."crockery_invoice_lines" ADD CONSTRAINT "crockery_invoice_lines_invoice_id_fkey"
      FOREIGN KEY ("invoice_id") REFERENCES public."crockery_invoices"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crockery_payments_booking_id_fkey') THEN
    ALTER TABLE public."crockery_payments" ADD CONSTRAINT "crockery_payments_booking_id_fkey"
      FOREIGN KEY ("booking_id") REFERENCES public."crockery_bookings"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- 7. CUSTOMER-WISE RATE CARDS (IDEMPOTENT)
CREATE TABLE IF NOT EXISTS public."crockery_customer_rates" (
  "id" TEXT NOT NULL,
  "business_id" TEXT NOT NULL DEFAULT 'horeca-essentials',
  "customer_id" TEXT NOT NULL,
  "item_id" TEXT NOT NULL,
  "rate" DECIMAL(12, 2) NOT NULL DEFAULT 0,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "crockery_customer_rates_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "crockery_customer_rates_customer_id_item_id_key" ON public."crockery_customer_rates"("customer_id", "item_id");
CREATE INDEX IF NOT EXISTS "crockery_customer_rates_business_id_idx" ON public."crockery_customer_rates"("business_id");
CREATE INDEX IF NOT EXISTS "crockery_customer_rates_customer_id_idx" ON public."crockery_customer_rates"("customer_id");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crockery_customer_rates_customer_id_fkey') THEN
    ALTER TABLE public."crockery_customer_rates" ADD CONSTRAINT "crockery_customer_rates_customer_id_fkey"
      FOREIGN KEY ("customer_id") REFERENCES public."crockery_customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crockery_customer_rates_item_id_fkey') THEN
    ALTER TABLE public."crockery_customer_rates" ADD CONSTRAINT "crockery_customer_rates_item_id_fkey"
      FOREIGN KEY ("item_id") REFERENCES public."crockery_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- 8. NULLABLE BOOKING ITEM ID FOR CUSTOM BOOKING ITEMS (IDEMPOTENT)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'crockery_booking_items'
      AND column_name = 'item_id' AND is_nullable = 'NO'
  ) THEN
    ALTER TABLE public."crockery_booking_items" ALTER COLUMN "item_id" DROP NOT NULL;
  END IF;
END $$;

ALTER TABLE public."crockery_booking_items" DROP CONSTRAINT IF EXISTS "crockery_booking_items_item_id_fkey";
ALTER TABLE public."crockery_booking_items" ADD CONSTRAINT "crockery_booking_items_item_id_fkey"
  FOREIGN KEY ("item_id") REFERENCES public."crockery_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 9. SEPARATE SHIPPING ADDRESS ON CUSTOMERS (IDEMPOTENT)
ALTER TABLE public."crockery_customers" ADD COLUMN IF NOT EXISTS "shipping_address" TEXT;

-- 10. NULLABLE BOOKING ID ON INVOICES FOR DIRECT BILLS (IDEMPOTENT)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'crockery_invoices'
      AND column_name = 'booking_id' AND is_nullable = 'NO'
  ) THEN
    ALTER TABLE public."crockery_invoices" ALTER COLUMN "booking_id" DROP NOT NULL;
  END IF;
END $$;
