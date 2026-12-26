-- UUID-compatible non-destructive migration for kome-autoservice
-- Applied to Supabase project ujrsgnrrhxzsgjcuzbrj on 2026-12-26.
-- Preserves all existing tables and data.

-- 1. Missing tables (UUID foreign keys matching live schema)
CREATE TABLE IF NOT EXISTS public.bookings (
  id text PRIMARY KEY DEFAULT ('BK-' || replace(gen_random_uuid()::text, '-', '')),
  car_id uuid REFERENCES public.cars(id) ON DELETE SET NULL,
  customer_name text,
  phone text,
  car text,
  preferred_date text,
  preferred_time text,
  notes text,
  status text NOT NULL DEFAULT 'در انتظار تایید',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_bookings_status ON public.bookings (status);
CREATE INDEX IF NOT EXISTS idx_bookings_car_id ON public.bookings (car_id);

CREATE TABLE IF NOT EXISTS public.alerts (
  id text PRIMARY KEY DEFAULT ('ALT-' || replace(gen_random_uuid()::text, '-', '')),
  message text NOT NULL,
  is_read boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.articles (
  id text PRIMARY KEY,
  title text NOT NULL,
  category text,
  summary text,
  content text NOT NULL,
  image_url text,
  published boolean NOT NULL DEFAULT true,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_articles_published ON public.articles (published, created_at DESC);

CREATE TABLE IF NOT EXISTS public.otp_codes (
  id bigserial PRIMARY KEY,
  phone text NOT NULL,
  code_hash text NOT NULL,
  purpose text NOT NULL DEFAULT 'login',
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  attempts integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_otp_codes_phone_created ON public.otp_codes (phone, created_at DESC);

-- 2. Missing columns on existing tables
ALTER TABLE public.cars ADD COLUMN IF NOT EXISTS source text DEFAULT 'in_shop';
ALTER TABLE public.official_services ADD COLUMN IF NOT EXISTS final_amount numeric;

ALTER TABLE public.sms_logs ADD COLUMN IF NOT EXISTS body_id text;
ALTER TABLE public.sms_logs ADD COLUMN IF NOT EXISTS params text;
ALTER TABLE public.sms_logs ADD COLUMN IF NOT EXISTS type text;
ALTER TABLE public.sms_logs ADD COLUMN IF NOT EXISTS rec_id text;
ALTER TABLE public.sms_logs ADD COLUMN IF NOT EXISTS raw_response jsonb;
ALTER TABLE public.sms_logs ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

-- 3. UUID-based SECURITY DEFINER helper functions with fixed search_path
CREATE OR REPLACE FUNCTION public.is_kome_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT (SELECT auth.uid()) IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.admin_profiles a
    WHERE a.id = (SELECT auth.uid())
      AND a.is_active = true
  );
$$;

CREATE OR REPLACE FUNCTION public.is_active_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT (SELECT auth.uid()) IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.admin_profiles a
    WHERE a.id = (SELECT auth.uid())
      AND a.is_active = true
  );
$$;

CREATE OR REPLACE FUNCTION public.is_kome_owner()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT (SELECT auth.uid()) IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.admin_profiles a
    WHERE a.id = (SELECT auth.uid())
      AND a.is_active = true
      AND a.role = 'owner'
  );
$$;

-- Restrict EXECUTE on SECURITY DEFINER functions
REVOKE EXECUTE ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated;

REVOKE EXECUTE ON FUNCTION public.is_kome_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_kome_admin() TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.is_active_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_active_admin() TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.is_kome_owner() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_kome_owner() TO authenticated, service_role;

-- 4. Enable RLS on all new tables
ALTER TABLE public.bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.articles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.otp_codes ENABLE ROW LEVEL SECURITY;

-- Ensure Data API grants for public catalog/articles
GRANT SELECT ON TABLE public.products TO anon, authenticated;
GRANT SELECT ON TABLE public.articles TO anon, authenticated;

-- 5. Close open products policy & enforce admin-only writes
DROP POLICY IF EXISTS "Authenticated manage products" ON public.products;
DROP POLICY IF EXISTS "Admin manage products" ON public.products;
CREATE POLICY "Admin manage products" ON public.products
  FOR ALL TO authenticated
  USING (public.is_kome_admin())
  WITH CHECK (public.is_kome_admin());

DROP POLICY IF EXISTS "Public read products" ON public.products;
CREATE POLICY "Public read products" ON public.products
  FOR SELECT USING (true);

-- 6. Policies for new tables
DROP POLICY IF EXISTS "Public read published articles" ON public.articles;
CREATE POLICY "Public read published articles" ON public.articles
  FOR SELECT USING (published = true);

DROP POLICY IF EXISTS "Admin manage articles" ON public.articles;
CREATE POLICY "Admin manage articles" ON public.articles
  FOR ALL TO authenticated
  USING (public.is_kome_admin())
  WITH CHECK (public.is_kome_admin());

DROP POLICY IF EXISTS "Admin manage bookings" ON public.bookings;
CREATE POLICY "Admin manage bookings" ON public.bookings
  FOR ALL TO authenticated
  USING (public.is_kome_admin())
  WITH CHECK (public.is_kome_admin());

DROP POLICY IF EXISTS "Admin manage alerts" ON public.alerts;
CREATE POLICY "Admin manage alerts" ON public.alerts
  FOR ALL TO authenticated
  USING (public.is_kome_admin())
  WITH CHECK (public.is_kome_admin());

-- otp_codes intentionally has NO anon/authenticated policies (service_role only)

-- 7. Scope existing table policies strictly TO authenticated using is_kome_admin()/is_kome_owner()
DROP POLICY IF EXISTS "admins can view own profile and owners view all" ON public.admin_profiles;
DROP POLICY IF EXISTS "only owner can manage admins" ON public.admin_profiles;
DROP POLICY IF EXISTS "only owner can update admins" ON public.admin_profiles;
DROP POLICY IF EXISTS "only owner can delete admins" ON public.admin_profiles;
DROP POLICY IF EXISTS "Admin manage admin_profiles" ON public.admin_profiles;

CREATE POLICY "Admin view profiles" ON public.admin_profiles
  FOR SELECT TO authenticated
  USING (((SELECT auth.uid()) = id) OR public.is_kome_admin());

CREATE POLICY "Owner insert admin_profiles" ON public.admin_profiles
  FOR INSERT TO authenticated
  WITH CHECK (public.is_kome_owner());

CREATE POLICY "Owner update admin_profiles" ON public.admin_profiles
  FOR UPDATE TO authenticated
  USING (public.is_kome_owner())
  WITH CHECK (public.is_kome_owner());

CREATE POLICY "Owner delete admin_profiles" ON public.admin_profiles
  FOR DELETE TO authenticated
  USING (public.is_kome_owner() AND id <> (SELECT auth.uid()));

DROP POLICY IF EXISTS "admins full access - customers" ON public.customers;
CREATE POLICY "Admin manage customers" ON public.customers
  FOR ALL TO authenticated
  USING (public.is_kome_admin())
  WITH CHECK (public.is_kome_admin());

DROP POLICY IF EXISTS "admins full access - cars" ON public.cars;
CREATE POLICY "Admin manage cars" ON public.cars
  FOR ALL TO authenticated
  USING (public.is_kome_admin())
  WITH CHECK (public.is_kome_admin());

DROP POLICY IF EXISTS "admins full access - official_services" ON public.official_services;
CREATE POLICY "Admin manage official_services" ON public.official_services
  FOR ALL TO authenticated
  USING (public.is_kome_admin())
  WITH CHECK (public.is_kome_admin());

DROP POLICY IF EXISTS "personal logs managed via edge function only" ON public.personal_logs;
CREATE POLICY "Admin manage personal_logs" ON public.personal_logs
  FOR ALL TO authenticated
  USING (public.is_kome_admin())
  WITH CHECK (public.is_kome_admin());

DROP POLICY IF EXISTS "admins full access - sms_logs" ON public.sms_logs;
CREATE POLICY "Admin manage sms_logs" ON public.sms_logs
  FOR ALL TO authenticated
  USING (public.is_kome_admin())
  WITH CHECK (public.is_kome_admin());

DROP POLICY IF EXISTS "admins full access - ai_usage_logs" ON public.ai_usage_logs;
CREATE POLICY "Admin manage ai_usage_logs" ON public.ai_usage_logs
  FOR ALL TO authenticated
  USING (public.is_kome_admin())
  WITH CHECK (public.is_kome_admin());

DROP POLICY IF EXISTS "admins full access - parts_catalog" ON public.parts_catalog;
CREATE POLICY "Admin manage parts_catalog" ON public.parts_catalog
  FOR ALL TO authenticated
  USING (public.is_kome_admin())
  WITH CHECK (public.is_kome_admin());

DROP POLICY IF EXISTS "admins full access - satisfaction_surveys" ON public.satisfaction_surveys;
CREATE POLICY "Admin manage satisfaction_surveys" ON public.satisfaction_surveys
  FOR ALL TO authenticated
  USING (public.is_kome_admin())
  WITH CHECK (public.is_kome_admin());

-- 8. Storage RLS policies for public bucket kome-media (admin write/update/delete, public read)
DROP POLICY IF EXISTS "kome_media_public_read" ON storage.objects;
CREATE POLICY "kome_media_public_read" ON storage.objects
  FOR SELECT USING (bucket_id = 'kome-media');

DROP POLICY IF EXISTS "kome_media_admin_insert" ON storage.objects;
CREATE POLICY "kome_media_admin_insert" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'kome-media' AND public.is_kome_admin());

DROP POLICY IF EXISTS "kome_media_admin_update" ON storage.objects;
CREATE POLICY "kome_media_admin_update" ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket_id = 'kome-media' AND public.is_kome_admin())
  WITH CHECK (bucket_id = 'kome-media' AND public.is_kome_admin());

DROP POLICY IF EXISTS "kome_media_admin_delete" ON storage.objects;
CREATE POLICY "kome_media_admin_delete" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'kome-media' AND public.is_kome_admin());
