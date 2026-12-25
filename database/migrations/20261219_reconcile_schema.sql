-- =============================================================================
-- HOMESEVA MIGRATION: 20261219_reconcile_schema.sql
-- Non-destructive, idempotent reconciliation for B01, B02, B11, B15, B24,
-- B49, B55, B59, B69.
--
-- GUARANTEES:
-- - gentle_leads (507+ rows) is NEVER dropped, truncated, or recreated.
-- - Empty drifted gentle_* tables are aligned ONLY when row count == 0.
-- - crockery_invoices / crockery_payments / crockery_invoice_lines keep all rows.
-- =============================================================================

BEGIN;

-- 1. Auth token revocation versions (B24)
ALTER TABLE public.super_admin_credentials
  ADD COLUMN IF NOT EXISTS token_version INT NOT NULL DEFAULT 0;

ALTER TABLE public.role_members
  ADD COLUMN IF NOT EXISTS token_version INT NOT NULL DEFAULT 0;

-- 2. role_members -> businesses(id) FK (B11) - only when zero orphans
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'role_members_business_id_fkey'
  ) THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.role_members rm
      LEFT JOIN public.businesses b ON b.id = rm.business_id
      WHERE b.id IS NULL
    ) THEN
      ALTER TABLE public.role_members
        ADD CONSTRAINT role_members_business_id_fkey
        FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;
    ELSE
      RAISE NOTICE 'Skipping role_members_business_id_fkey due to orphaned rows';
    END IF;
  END IF;
END $$;

-- 3. Add/backfill business_id on child tables (B11) & normalize slug defaults (B15)
ALTER TABLE public.gentle_daily_reports
  ADD COLUMN IF NOT EXISTS business_id TEXT NOT NULL DEFAULT 'b1000000-0000-0000-0000-000000000003';
UPDATE public.gentle_daily_reports
  SET business_id = 'b1000000-0000-0000-0000-000000000003'
  WHERE business_id IS NULL OR business_id = 'gentle-hair-wigs';
CREATE INDEX IF NOT EXISTS idx_gentle_daily_reports_biz_date
  ON public.gentle_daily_reports(business_id, report_date);

ALTER TABLE public.printbooth_daily_reports
  ADD COLUMN IF NOT EXISTS business_id TEXT NOT NULL DEFAULT 'b1000000-0000-0000-0000-000000000007';
UPDATE public.printbooth_daily_reports
  SET business_id = 'b1000000-0000-0000-0000-000000000007'
  WHERE business_id IS NULL OR business_id IN ('adjs', 'printbooth', '7');
CREATE INDEX IF NOT EXISTS idx_printbooth_daily_reports_biz_date
  ON public.printbooth_daily_reports(business_id, report_date);

ALTER TABLE public.prefab_site_logs
  ADD COLUMN IF NOT EXISTS business_id TEXT NOT NULL DEFAULT 'b1000000-0000-0000-0000-000000000001';
UPDATE public.prefab_site_logs l
  SET business_id = p.business_id
  FROM public.prefab_projects p
  WHERE l.project_id = p.id AND l.business_id <> p.business_id;

ALTER TABLE public.fma_subscriptions
  ADD COLUMN IF NOT EXISTS business_id TEXT NOT NULL DEFAULT 'b1000000-0000-0000-0000-000000000006';
UPDATE public.fma_subscriptions s
  SET business_id = a.business_id
  FROM public.fma_apps a
  WHERE s.app_id = a.id AND s.business_id <> a.business_id;

ALTER TABLE public.real_estate_leases
  ADD COLUMN IF NOT EXISTS business_id TEXT NOT NULL DEFAULT 'b1000000-0000-0000-0000-000000000010';
UPDATE public.real_estate_leases l
  SET business_id = p.business_id
  FROM public.real_estate_properties p
  WHERE l.property_id = p.id AND l.business_id <> p.business_id;

ALTER TABLE public.telecaller_daily_reports
  ALTER COLUMN business_id SET DEFAULT 'b1000000-0000-0000-0000-000000000003';
UPDATE public.telecaller_daily_reports
  SET business_id = 'b1000000-0000-0000-0000-000000000003'
  WHERE business_id IN ('gentle-hair-wigs', '3');

ALTER TABLE public.gentle_leave_applications
  ALTER COLUMN business_id SET DEFAULT 'b1000000-0000-0000-0000-000000000003';
UPDATE public.gentle_leave_applications
  SET business_id = 'b1000000-0000-0000-0000-000000000003'
  WHERE business_id IN ('gentle-hair-wigs', '3');

ALTER TABLE public.printbooth_leave_applications
  ALTER COLUMN business_id SET DEFAULT 'b1000000-0000-0000-0000-000000000007';
UPDATE public.printbooth_leave_applications
  SET business_id = 'b1000000-0000-0000-0000-000000000007'
  WHERE business_id IN ('adjs', 'printbooth', '7');

ALTER TABLE public.printbooth_crm_leads
  ALTER COLUMN business_id SET DEFAULT 'b1000000-0000-0000-0000-000000000007';
UPDATE public.printbooth_crm_leads
  SET business_id = 'b1000000-0000-0000-0000-000000000007'
  WHERE business_id IN ('adjs', 'printbooth', '7');

ALTER TABLE public.printbooth_machine_orders
  ALTER COLUMN business_id SET DEFAULT 'b1000000-0000-0000-0000-000000000007';
UPDATE public.printbooth_machine_orders
  SET business_id = 'b1000000-0000-0000-0000-000000000007'
  WHERE business_id IN ('adjs', 'printbooth', '7');

ALTER TABLE public.printbooth_support_tickets
  ALTER COLUMN business_id SET DEFAULT 'b1000000-0000-0000-0000-000000000007';
UPDATE public.printbooth_support_tickets
  SET business_id = 'b1000000-0000-0000-0000-000000000007'
  WHERE business_id IN ('adjs', 'printbooth', '7');

-- 4. Crockery schema fixes (B02, B49, B55, B59)
ALTER TABLE public.crockery_payments
  ADD COLUMN IF NOT EXISTS invoice_id TEXT REFERENCES public.crockery_invoices(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS crockery_payments_invoice_id_idx
  ON public.crockery_payments(invoice_id);

ALTER TABLE public.crockery_invoices
  ADD COLUMN IF NOT EXISTS customer_id TEXT;
CREATE INDEX IF NOT EXISTS crockery_invoices_customer_id_idx
  ON public.crockery_invoices(customer_id);

ALTER TABLE public.crockery_invoice_lines
  ALTER COLUMN quantity TYPE NUMERIC(12, 2) USING quantity::NUMERIC(12, 2);
ALTER TABLE public.crockery_invoice_lines
  ALTER COLUMN days TYPE NUMERIC(12, 2) USING days::NUMERIC(12, 2);

CREATE TABLE IF NOT EXISTS public.crockery_sequences (
  business_id TEXT NOT NULL,
  scope_key TEXT NOT NULL,
  last_value INT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (business_id, scope_key)
);

-- 5. Align the 5 empty drifted Gentle tables (ONLY if row count == 0!) (B01)
DO $$
DECLARE
  cnt INT;
BEGIN
  -- gentle_appointments (depends on gentle_leads FK in legacy DDL)
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'gentle_appointments' AND column_name = 'appointment_date'
  ) THEN
    SELECT count(*) INTO cnt FROM public.gentle_appointments;
    IF cnt = 0 THEN
      DROP TABLE public.gentle_appointments;
    ELSE
      RAISE EXCEPTION 'Refusing to drop non-empty gentle_appointments (% rows)', cnt;
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'gentle_studios' AND column_name = 'manager_name'
  ) THEN
    SELECT count(*) INTO cnt FROM public.gentle_studios;
    IF cnt = 0 THEN
      DROP TABLE public.gentle_studios;
    ELSE
      RAISE EXCEPTION 'Refusing to drop non-empty gentle_studios (% rows)', cnt;
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'gentle_orders' AND column_name = 'order_number'
  ) THEN
    SELECT count(*) INTO cnt FROM public.gentle_orders;
    IF cnt = 0 THEN
      DROP TABLE public.gentle_orders;
    ELSE
      RAISE EXCEPTION 'Refusing to drop non-empty gentle_orders (% rows)', cnt;
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'gentle_inventory' AND column_name = 'item_code'
  ) THEN
    SELECT count(*) INTO cnt FROM public.gentle_inventory;
    IF cnt = 0 THEN
      DROP TABLE public.gentle_inventory;
    ELSE
      RAISE EXCEPTION 'Refusing to drop non-empty gentle_inventory (% rows)', cnt;
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'gentle_invoices' AND column_name = 'invoice_number'
  ) THEN
    SELECT count(*) INTO cnt FROM public.gentle_invoices;
    IF cnt = 0 THEN
      DROP TABLE public.gentle_invoices;
    ELSE
      RAISE EXCEPTION 'Refusing to drop non-empty gentle_invoices (% rows)', cnt;
    END IF;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.gentle_studios (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "businessId" TEXT NOT NULL DEFAULT 'b1000000-0000-0000-0000-000000000003' REFERENCES public.businesses(id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  "shortName" TEXT NOT NULL,
  address TEXT,
  "isCustom" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE ("businessId", slug)
);

CREATE TABLE IF NOT EXISTS public.gentle_appointments (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "businessId" TEXT NOT NULL DEFAULT 'b1000000-0000-0000-0000-000000000003' REFERENCES public.businesses(id) ON DELETE CASCADE,
  "studioSlug" TEXT NOT NULL DEFAULT 'viman-nagar',
  "clientName" TEXT NOT NULL,
  phone TEXT NOT NULL,
  "serviceType" TEXT NOT NULL,
  suite TEXT NOT NULL,
  "stylistName" TEXT NOT NULL,
  "appointmentDate" TEXT NOT NULL,
  "timeSlot" TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Scheduled',
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.gentle_orders (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "businessId" TEXT NOT NULL DEFAULT 'b1000000-0000-0000-0000-000000000003' REFERENCES public.businesses(id) ON DELETE CASCADE,
  "studioSlug" TEXT NOT NULL DEFAULT 'viman-nagar',
  "clientName" TEXT NOT NULL,
  phone TEXT NOT NULL,
  "wigType" TEXT NOT NULL,
  density TEXT NOT NULL,
  "hairLength" TEXT NOT NULL,
  "hairShade" TEXT NOT NULL,
  amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  "advancePaid" NUMERIC(12, 2) NOT NULL DEFAULT 0,
  "fittingDate" TEXT NOT NULL,
  stage TEXT NOT NULL DEFAULT 'Measurements Recorded',
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.gentle_inventory (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "businessId" TEXT NOT NULL DEFAULT 'b1000000-0000-0000-0000-000000000003' REFERENCES public.businesses(id) ON DELETE CASCADE,
  "studioSlug" TEXT NOT NULL DEFAULT 'viman-nagar',
  sku TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  "stockQuantity" INT NOT NULL DEFAULT 0,
  "reorderLevel" INT NOT NULL DEFAULT 0,
  "unitPrice" NUMERIC(12, 2) NOT NULL DEFAULT 0,
  unit TEXT NOT NULL DEFAULT 'Units',
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.gentle_invoices (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "businessId" TEXT NOT NULL DEFAULT 'b1000000-0000-0000-0000-000000000003' REFERENCES public.businesses(id) ON DELETE CASCADE,
  "studioSlug" TEXT NOT NULL DEFAULT 'viman-nagar',
  "invoiceNumber" TEXT NOT NULL,
  "clientName" TEXT NOT NULL,
  phone TEXT NOT NULL,
  "itemsSummary" TEXT NOT NULL,
  subtotal NUMERIC(12, 2) NOT NULL DEFAULT 0,
  "gstAmount" NUMERIC(12, 2) NOT NULL DEFAULT 0,
  "totalAmount" NUMERIC(12, 2) NOT NULL DEFAULT 0,
  "paymentMode" TEXT NOT NULL DEFAULT 'UPI / QR Pay',
  "paymentStatus" TEXT NOT NULL DEFAULT 'Paid',
  "invoiceDate" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Create the 5 missing Gentle operational tables (B01)
CREATE TABLE IF NOT EXISTS public.gentle_measurements (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "businessId" TEXT NOT NULL DEFAULT 'b1000000-0000-0000-0000-000000000003' REFERENCES public.businesses(id) ON DELETE CASCADE,
  "studioSlug" TEXT NOT NULL DEFAULT 'viman-nagar',
  "clientName" TEXT NOT NULL,
  phone TEXT NOT NULL,
  "hairLossType" TEXT NOT NULL,
  circumference TEXT NOT NULL,
  "frontToNape" TEXT NOT NULL,
  "earToEar" TEXT NOT NULL,
  "templeToTemple" TEXT NOT NULL,
  "baseSize" TEXT NOT NULL,
  "baseMaterial" TEXT NOT NULL,
  "attachmentMethod" TEXT NOT NULL,
  notes TEXT,
  "recordedAt" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.gentle_finance_transactions (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "businessId" TEXT NOT NULL DEFAULT 'b1000000-0000-0000-0000-000000000003' REFERENCES public.businesses(id) ON DELETE CASCADE,
  "studioSlug" TEXT NOT NULL DEFAULT 'viman-nagar',
  type TEXT NOT NULL,
  category TEXT NOT NULL,
  description TEXT NOT NULL,
  amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  date TEXT NOT NULL,
  month TEXT NOT NULL,
  "paymentMode" TEXT NOT NULL DEFAULT 'UPI / QR Pay',
  "recordedBy" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.gentle_assets (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "businessId" TEXT NOT NULL DEFAULT 'b1000000-0000-0000-0000-000000000003' REFERENCES public.businesses(id) ON DELETE CASCADE,
  "studioSlug" TEXT NOT NULL DEFAULT 'viman-nagar',
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  quantity INT NOT NULL DEFAULT 1,
  condition TEXT NOT NULL DEFAULT 'Good',
  "purchaseCost" NUMERIC(12, 2) NOT NULL DEFAULT 0,
  location TEXT NOT NULL,
  "lastServiceDate" TEXT,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.gentle_daily_tasks (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "businessId" TEXT NOT NULL DEFAULT 'b1000000-0000-0000-0000-000000000003' REFERENCES public.businesses(id) ON DELETE CASCADE,
  "studioSlug" TEXT NOT NULL DEFAULT 'viman-nagar',
  "taskTitle" TEXT NOT NULL,
  category TEXT NOT NULL,
  "assignedTo" TEXT NOT NULL,
  "timeSlot" TEXT NOT NULL,
  completed BOOLEAN NOT NULL DEFAULT false,
  "completedAt" TEXT,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.gentle_call_logs (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "businessId" TEXT NOT NULL DEFAULT 'b1000000-0000-0000-0000-000000000003' REFERENCES public.businesses(id) ON DELETE CASCADE,
  "studioSlug" TEXT NOT NULL DEFAULT 'viman-nagar',
  "clientName" TEXT NOT NULL,
  phone TEXT NOT NULL,
  "callType" TEXT NOT NULL,
  status TEXT NOT NULL,
  notes TEXT NOT NULL,
  date TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes for Gentle operational tables
CREATE INDEX IF NOT EXISTS idx_gentle_orders_biz_studio ON public.gentle_orders("businessId", "studioSlug");
CREATE INDEX IF NOT EXISTS idx_gentle_appointments_biz_studio ON public.gentle_appointments("businessId", "studioSlug");
CREATE INDEX IF NOT EXISTS idx_gentle_inventory_biz_studio ON public.gentle_inventory("businessId", "studioSlug");
CREATE INDEX IF NOT EXISTS idx_gentle_invoices_biz_studio ON public.gentle_invoices("businessId", "studioSlug");
CREATE INDEX IF NOT EXISTS idx_gentle_measurements_biz_studio ON public.gentle_measurements("businessId", "studioSlug");
CREATE INDEX IF NOT EXISTS idx_gentle_finance_biz_month ON public.gentle_finance_transactions("businessId", month);
CREATE INDEX IF NOT EXISTS idx_gentle_assets_biz_studio ON public.gentle_assets("businessId", "studioSlug");
CREATE INDEX IF NOT EXISTS idx_gentle_tasks_biz_studio ON public.gentle_daily_tasks("businessId", "studioSlug");
CREATE INDEX IF NOT EXISTS idx_gentle_call_logs_biz_studio ON public.gentle_call_logs("businessId", "studioSlug");

-- 7. Archive orphaned empty gentle_crm_leads table if present & empty (B15)
DO $$
DECLARE
  cnt INT;
BEGIN
  IF to_regclass('public.gentle_crm_leads') IS NOT NULL
     AND to_regclass('public.gentle_crm_leads_legacy_archived') IS NULL THEN
    SELECT count(*) INTO cnt FROM public.gentle_crm_leads;
    IF cnt = 0 THEN
      ALTER TABLE public.gentle_crm_leads RENAME TO gentle_crm_leads_legacy_archived;
    END IF;
  END IF;
END $$;

-- 8. Deduplication race-condition guards on normalized phone (>= 10 digits) (B69)
CREATE UNIQUE INDEX IF NOT EXISTS gentle_leads_biz_phone_norm_uniq
  ON public.gentle_leads (business_id, regexp_replace(phone, '\D', '', 'g'))
  WHERE length(regexp_replace(phone, '\D', '', 'g')) >= 10;

CREATE UNIQUE INDEX IF NOT EXISTS printbooth_crm_leads_biz_phone_norm_uniq
  ON public.printbooth_crm_leads (business_id, regexp_replace(phone, '\D', '', 'g'))
  WHERE length(regexp_replace(phone, '\D', '', 'g')) >= 10;

COMMIT;
