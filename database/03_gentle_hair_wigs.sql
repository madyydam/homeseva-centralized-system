-- =============================================================================
-- HOMESEVA DATABASE: 03 - GENTLE HAIR WIGS STUDIO
-- =============================================================================
-- Business Slug: gentle-hair-wigs
-- Industry: Custom Hair Systems, Medical Aesthetics, Wig Styling & Consultations
-- Studios: Viman Nagar, Ravet & Kolhapur
-- =============================================================================

DO $$
DECLARE
  b_id TEXT;
BEGIN
  SELECT id::text INTO b_id FROM public.businesses WHERE slug = 'gentle-hair-wigs';
  IF b_id IS NULL THEN RETURN; END IF;

  -- 1. BUSINESS ROLES
  INSERT INTO public.business_roles (business_id, role_id, label, description, department, password, pin, subcompany_slug) VALUES
  (b_id, 'Studio Manager', 'Studio Manager', 'Studio operations, staff roster & desk oversight', 'Operations', '12345678', '1234', 'SHARED'),
  (b_id, 'Cold Caller', 'Cold Caller / Telecaller', 'Dedicated telecalling, follow-ups & monthly lead sheets CRM', 'Telecalling', '12345678', '1234', 'SHARED'),
  (b_id, 'Senior Wig Specialist & Stylist', 'Senior Wig Specialist & Stylist', 'Custom hair fittings, styling & cutting suites', 'Styling', '12345678', '1234', 'SHARED'),
  (b_id, 'Scalp & Measurement Consultant', 'Scalp & Measurement Consultant', 'Head contouring, base templates & scalp scans', 'Consultation', '12345678', '1234', 'SHARED'),
  (b_id, 'Billing & Front Desk', 'Billing & Front Desk', 'Counter POS, appointments & invoicing register', 'Front Desk', '12345678', '1234', 'SHARED'),
  (b_id, 'Inventory Coordinator (Wigs & Patches)', 'Inventory Coordinator (Wigs & Patches)', 'Lace systems, patch stock, tapes & adhesives', 'Inventory', '12345678', '1234', 'SHARED'),
  (b_id, 'Studio Partner / Owner', 'Studio Partner / Owner', 'Executive P&L oversight, studio audits & reports', 'Executive', '12345678', '1234', 'SHARED')
  ON CONFLICT (business_id, role_id) DO UPDATE SET
    label = EXCLUDED.label,
    description = EXCLUDED.description,
    department = EXCLUDED.department,
    subcompany_slug = EXCLUDED.subcompany_slug,
    updated_at = NOW();

  -- 2. TABS & MODULE NAVIGATION
  INSERT INTO public.tabs (business_id, tab_key, label, description, sort_order) VALUES
  (b_id, 'crm', 'CRM Leads Sheet', 'Lead management, conversion stages, notes and call tracking', 1),
  (b_id, 'telecalling', 'Cold Caller Desk', 'Dedicated telecaller leads, calling logs and follow-ups', 2),
  (b_id, 'finance', 'Finance & PnL', 'Monthly profit/loss statement, collections and expenses', 3),
  (b_id, 'sop', 'SOP & Knowledge Base', 'Standard Operating Procedures for fittings, consultation and care', 4),
  (b_id, 'google_sheets', 'Live Google Sheets', 'Direct spreadsheet synchronization and backup view', 5)
  ON CONFLICT (business_id, tab_key) DO UPDATE SET
    label = EXCLUDED.label,
    description = EXCLUDED.description,
    sort_order = EXCLUDED.sort_order;

END $$;

-- 4. GENTLE OPERATIONAL TABLES (Aligned with Prisma schema)
CREATE TABLE IF NOT EXISTS public.gentle_leads (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  business_id TEXT NOT NULL DEFAULT 'b1000000-0000-0000-0000-000000000003',
  sr_no INT,
  studio_slug TEXT NOT NULL DEFAULT 'viman-nagar',
  studio_name TEXT NOT NULL DEFAULT 'Studio of Viman Nagar',
  client_name TEXT NOT NULL DEFAULT 'Inquiry',
  phone TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Interested',
  custom_status_text TEXT,
  call_count INT NOT NULL DEFAULT 0,
  city TEXT,
  source TEXT,
  stage TEXT,
  hair_loss_concern TEXT,
  interest_category TEXT,
  estimated_budget NUMERIC(12, 2),
  assigned_specialist TEXT,
  last_contact_date TEXT,
  next_follow_up_date TEXT,
  notes TEXT,
  priority TEXT DEFAULT 'Normal',
  lead_date TIMESTAMPTZ DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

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

CREATE TABLE IF NOT EXISTS public.telecaller_daily_reports (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  business_id TEXT NOT NULL DEFAULT 'b1000000-0000-0000-0000-000000000003',
  telecaller_id TEXT NOT NULL,
  telecaller_name TEXT NOT NULL,
  branch TEXT DEFAULT 'viman-nagar',
  report_date DATE NOT NULL DEFAULT CURRENT_DATE,
  calls_made INT NOT NULL DEFAULT 0,
  calls_connected INT NOT NULL DEFAULT 0,
  interested_count INT NOT NULL DEFAULT 0,
  not_interested_count INT NOT NULL DEFAULT 0,
  callback_count INT NOT NULL DEFAULT 0,
  closed_count INT NOT NULL DEFAULT 0,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(business_id, telecaller_id, report_date)
);

CREATE TABLE IF NOT EXISTS public.gentle_daily_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id TEXT NOT NULL DEFAULT 'b1000000-0000-0000-0000-000000000003',
  member_id TEXT NOT NULL,
  member_name TEXT NOT NULL,
  report_date DATE NOT NULL,
  punch_in TEXT,
  punch_out TEXT,
  calls_made INT NOT NULL DEFAULT 0,
  machines_sold INT NOT NULL DEFAULT 0,
  notes TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT gentle_daily_reports_member_date_unique UNIQUE (member_id, report_date)
);

CREATE TABLE IF NOT EXISTS public.gentle_leave_applications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id TEXT NOT NULL DEFAULT 'b1000000-0000-0000-0000-000000000003',
  member_id TEXT NOT NULL,
  member_name TEXT NOT NULL,
  member_role TEXT NOT NULL DEFAULT 'Cold Caller',
  leave_date DATE NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Pending',
  reviewed_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT gentle_leave_member_date_unique UNIQUE (member_id, leave_date)
);

CREATE TABLE IF NOT EXISTS public.crm_lead_daily_activities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_slug TEXT NOT NULL,
  member_id TEXT NOT NULL,
  lead_id TEXT NOT NULL,
  activity_date DATE NOT NULL,
  is_new_lead BOOLEAN NOT NULL DEFAULT false,
  has_call_touch BOOLEAN NOT NULL DEFAULT false,
  actions JSONB NOT NULL DEFAULT '[]'::jsonb,
  status_at_time TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT crm_lead_daily_activity_unique UNIQUE (business_slug, member_id, lead_id, activity_date)
);

-- 5. INDEXES
CREATE INDEX IF NOT EXISTS idx_gentle_leads_biz ON public.gentle_leads(business_id);
CREATE INDEX IF NOT EXISTS idx_gentle_orders_biz_studio ON public.gentle_orders("businessId", "studioSlug");
CREATE INDEX IF NOT EXISTS idx_gentle_invoices_biz_studio ON public.gentle_invoices("businessId", "studioSlug");
CREATE INDEX IF NOT EXISTS idx_gentle_appointments_biz_studio ON public.gentle_appointments("businessId", "studioSlug");
CREATE INDEX IF NOT EXISTS idx_gentle_inventory_biz_studio ON public.gentle_inventory("businessId", "studioSlug");
CREATE INDEX IF NOT EXISTS idx_gentle_measurements_biz_studio ON public.gentle_measurements("businessId", "studioSlug");
CREATE INDEX IF NOT EXISTS idx_gentle_finance_biz_month ON public.gentle_finance_transactions("businessId", month);
CREATE INDEX IF NOT EXISTS idx_gentle_assets_biz_studio ON public.gentle_assets("businessId", "studioSlug");
CREATE INDEX IF NOT EXISTS idx_gentle_tasks_biz_studio ON public.gentle_daily_tasks("businessId", "studioSlug");
CREATE INDEX IF NOT EXISTS idx_gentle_call_logs_biz_studio ON public.gentle_call_logs("businessId", "studioSlug");
CREATE INDEX IF NOT EXISTS idx_telecaller_reports_biz_date ON public.telecaller_daily_reports(business_id, report_date);
CREATE INDEX IF NOT EXISTS idx_gentle_reports_member_date ON public.gentle_daily_reports(member_id, report_date);
CREATE INDEX IF NOT EXISTS idx_gentle_leave_member_date ON public.gentle_leave_applications(member_id, leave_date);
CREATE INDEX IF NOT EXISTS idx_gentle_leave_biz_created ON public.gentle_leave_applications(business_id, created_at);
CREATE INDEX IF NOT EXISTS idx_crm_lead_daily_activities_lookup ON public.crm_lead_daily_activities(business_slug, member_id, activity_date);
