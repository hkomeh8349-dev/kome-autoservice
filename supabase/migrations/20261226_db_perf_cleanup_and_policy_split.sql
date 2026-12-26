-- Non-destructive performance & RLS policy cleanup migration
-- Applied to Supabase project ujrsgnrrhxzsgjcuzbrj on 2026-12-26.

-- 1. Drop duplicate index on public.cars (keep unique constraint cars_access_token_key)
DROP INDEX IF EXISTS public.idx_cars_token;

-- 2. Add covering indexes for all 7 unindexed foreign keys
CREATE INDEX IF NOT EXISTS idx_cars_created_by ON public.cars (created_by);
CREATE INDEX IF NOT EXISTS idx_customers_created_by ON public.customers (created_by);
CREATE INDEX IF NOT EXISTS idx_official_services_created_by ON public.official_services (created_by);
CREATE INDEX IF NOT EXISTS idx_satisfaction_surveys_car_id ON public.satisfaction_surveys (car_id);
CREATE INDEX IF NOT EXISTS idx_satisfaction_surveys_service_id ON public.satisfaction_surveys (service_id);
CREATE INDEX IF NOT EXISTS idx_sms_logs_car_id ON public.sms_logs (car_id);
CREATE INDEX IF NOT EXISTS idx_sms_logs_sent_by ON public.sms_logs (sent_by);

-- 3. Resolve multiple_permissive_policies on public.products (keep single SELECT policy for all)
DROP POLICY IF EXISTS "Admin manage products" ON public.products;
DROP POLICY IF EXISTS "Admin insert products" ON public.products;
DROP POLICY IF EXISTS "Admin update products" ON public.products;
DROP POLICY IF EXISTS "Admin delete products" ON public.products;

CREATE POLICY "Admin insert products" ON public.products
  FOR INSERT TO authenticated
  WITH CHECK (public.is_kome_admin());

CREATE POLICY "Admin update products" ON public.products
  FOR UPDATE TO authenticated
  USING (public.is_kome_admin())
  WITH CHECK (public.is_kome_admin());

CREATE POLICY "Admin delete products" ON public.products
  FOR DELETE TO authenticated
  USING (public.is_kome_admin());

-- 4. Resolve multiple_permissive_policies on public.articles (split anon vs authenticated SELECT + admin write ops)
DROP POLICY IF EXISTS "Public read published articles" ON public.articles;
DROP POLICY IF EXISTS "Authenticated read articles" ON public.articles;
DROP POLICY IF EXISTS "Admin manage articles" ON public.articles;
DROP POLICY IF EXISTS "Admin insert articles" ON public.articles;
DROP POLICY IF EXISTS "Admin update articles" ON public.articles;
DROP POLICY IF EXISTS "Admin delete articles" ON public.articles;

CREATE POLICY "Public read published articles" ON public.articles
  FOR SELECT TO anon
  USING (published = true);

CREATE POLICY "Authenticated read articles" ON public.articles
  FOR SELECT TO authenticated
  USING ((published = true) OR public.is_kome_admin());

CREATE POLICY "Admin insert articles" ON public.articles
  FOR INSERT TO authenticated
  WITH CHECK (public.is_kome_admin());

CREATE POLICY "Admin update articles" ON public.articles
  FOR UPDATE TO authenticated
  USING (public.is_kome_admin())
  WITH CHECK (public.is_kome_admin());

CREATE POLICY "Admin delete articles" ON public.articles
  FOR DELETE TO authenticated
  USING (public.is_kome_admin());
