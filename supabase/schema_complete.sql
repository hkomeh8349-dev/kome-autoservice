-- ============================================================================
-- اتوسرویس کومه | اسکیمای کامل و امن دیتابیس Supabase
-- نحوه اجرا: Supabase Dashboard -> SQL Editor -> New Query -> Paste & Run
-- این اسکریپت کاملاً Idempotent است (اجرای مجدد آن اطلاعات موجود را پاک نمی‌کند)
-- پس از اجرای این فایل، supabase/import_products.sql را اجرا کنید.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ۱. جدول ادمین‌ها
CREATE TABLE IF NOT EXISTS public.admin_profiles (
  id text PRIMARY KEY,
  full_name text NOT NULL,
  email text UNIQUE,
  role text NOT NULL DEFAULT 'ادمین ارشد',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- تابع کمکی برای بررسی ادمین فعال در RLS
CREATE OR REPLACE FUNCTION public.is_kome_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.admin_profiles a
    WHERE a.is_active = true
      AND (
        a.id = auth.uid()::text
        OR (a.email IS NOT NULL AND lower(a.email) = lower(coalesce(auth.jwt() ->> 'email', '')))
      )
  );
$$;

-- ۲. جدول مشتریان
CREATE TABLE IF NOT EXISTS public.customers (
  id text PRIMARY KEY DEFAULT ('CUST-' || replace(gen_random_uuid()::text, '-', '')),
  full_name text NOT NULL,
  phone text NOT NULL,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_customers_phone ON public.customers (phone);

-- ۳. جدول خودروها (با تولید خودکار access_token یکتا برای لینک پیامک /car/:token)
CREATE TABLE IF NOT EXISTS public.cars (
  id text PRIMARY KEY DEFAULT ('CAR-' || replace(gen_random_uuid()::text, '-', '')),
  customer_id text NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  model text NOT NULL,
  plate_number text,
  current_km integer NOT NULL DEFAULT 0,
  next_service_km integer,
  oil_health_percent integer DEFAULT 100,
  status_text text DEFAULT 'در وضعیت خوب',
  hero_image_url text,
  source text DEFAULT 'in_shop',
  access_token text UNIQUE NOT NULL DEFAULT encode(gen_random_bytes(16), 'hex'),
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.cars ADD COLUMN IF NOT EXISTS plate_number text;
ALTER TABLE public.cars ADD COLUMN IF NOT EXISTS access_token text;
UPDATE public.cars SET access_token = encode(gen_random_bytes(16), 'hex') WHERE access_token IS NULL;
ALTER TABLE public.cars ALTER COLUMN access_token SET DEFAULT encode(gen_random_bytes(16), 'hex');
CREATE INDEX IF NOT EXISTS idx_cars_customer_id ON public.cars (customer_id);
CREATE INDEX IF NOT EXISTS idx_cars_plate_number ON public.cars (plate_number);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cars_access_token ON public.cars (access_token);

-- ۴. جدول سرویس‌های رسمی ثبت‌شده در اتوسرویس
CREATE TABLE IF NOT EXISTS public.official_services (
  id text PRIMARY KEY DEFAULT ('SVC-' || replace(gen_random_uuid()::text, '-', '')),
  car_id text NOT NULL REFERENCES public.cars(id) ON DELETE CASCADE,
  service_date text NOT NULL,
  km_at_service integer NOT NULL,
  oil_used text,
  gearbox_note text,
  reason text,
  filters jsonb DEFAULT '[]'::jsonb,
  parts_done jsonb DEFAULT '[]'::jsonb,
  technical_summary text,
  final_amount numeric,
  discount_amount numeric,
  is_featured boolean NOT NULL DEFAULT false,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_official_services_car_id ON public.official_services (car_id);

-- ۵. جدول دفترچه شخصی مشتری
CREATE TABLE IF NOT EXISTS public.personal_logs (
  id text PRIMARY KEY DEFAULT ('PLOG-' || replace(gen_random_uuid()::text, '-', '')),
  car_id text NOT NULL REFERENCES public.cars(id) ON DELETE CASCADE,
  part_category text,
  part_name text NOT NULL,
  log_date text NOT NULL,
  km_at_log integer,
  next_km integer,
  status text,
  cost numeric,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_personal_logs_car_id ON public.personal_logs (car_id);

-- ۶. جدول نوبت‌دهی آنلاین (کانبان و تقویم)
CREATE TABLE IF NOT EXISTS public.bookings (
  id text PRIMARY KEY DEFAULT ('BK-' || replace(gen_random_uuid()::text, '-', '')),
  car_id text REFERENCES public.cars(id) ON DELETE SET NULL,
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

-- ۷. جدول اعلان‌های سیستمی
CREATE TABLE IF NOT EXISTS public.alerts (
  id text PRIMARY KEY DEFAULT ('ALT-' || replace(gen_random_uuid()::text, '-', '')),
  message text NOT NULL,
  is_read boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ۸. جدول گزارش ارسال پیامک (ملی‌پیامک)
CREATE TABLE IF NOT EXISTS public.sms_logs (
  id bigserial PRIMARY KEY,
  phone text NOT NULL,
  body_id text,
  params text,
  type text,
  rec_id text,
  status text,
  raw_response jsonb,
  sent_by text,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.sms_logs ADD COLUMN IF NOT EXISTS sent_by text;

-- ۹. جدول محصولات و انبار (هماهنگ با products-catalog.json و import_products.sql)
CREATE TABLE IF NOT EXISTS public.products (
  id text PRIMARY KEY,
  sku text,
  name text NOT NULL,
  brand text,
  category text,
  series text,
  base_type text,
  volume text,
  volume_group text,
  packaging text,
  usage_group text,
  sae text,
  api text,
  api_group text,
  short_description text,
  description text,
  buy_price numeric,
  sell_price numeric,
  stock integer NOT NULL DEFAULT 0,
  image_url text,
  images jsonb DEFAULT '[]'::jsonb,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_products_category ON public.products (category);
CREATE INDEX IF NOT EXISTS idx_products_brand ON public.products (brand);

-- ۱۰. جدول مقالات وبلاگ (همگام با پنل ادمین و صفحه مقالات سایت)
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

-- ۱۱. جدول نظرسنجی خدمات (ستاره‌ای)
CREATE TABLE IF NOT EXISTS public.surveys (
  id text PRIMARY KEY DEFAULT ('SRV-' || replace(gen_random_uuid()::text, '-', '')),
  service_id text REFERENCES public.official_services(id) ON DELETE SET NULL,
  car_id text REFERENCES public.cars(id) ON DELETE SET NULL,
  rating integer NOT NULL CHECK (rating >= 1 AND rating <= 5),
  comment text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ۱۲. جدول کدهای یکبار مصرف OTP (فقط توسط Edge Functions با Service Role قابل دسترسی است)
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
CREATE INDEX IF NOT EXISTS idx_otp_codes_phone ON public.otp_codes (phone, created_at DESC);

-- ============================================================================
-- سیاست‌های امنیتی Row Level Security (RLS)
-- نکته مهم: کلید service_role در Edge Functions به‌صورت خودکار از RLS عبور می‌کند.
-- ============================================================================

ALTER TABLE public.admin_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cars ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.official_services ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.personal_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sms_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.articles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.surveys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.otp_codes ENABLE ROW LEVEL SECURITY;

-- محصولات: خواندن عمومی برای فروشگاه، مدیریت کامل فقط برای ادمین فعال
DROP POLICY IF EXISTS "Public read products" ON public.products;
CREATE POLICY "Public read products" ON public.products FOR SELECT USING (true);
DROP POLICY IF EXISTS "Authenticated manage products" ON public.products;
DROP POLICY IF EXISTS "Admin manage products" ON public.products;
CREATE POLICY "Admin manage products" ON public.products
  FOR ALL TO authenticated
  USING (public.is_kome_admin())
  WITH CHECK (public.is_kome_admin());

-- مقالات: خواندن عمومی فقط برای مقالات منتشرشده، مدیریت کامل فقط برای ادمین فعال
DROP POLICY IF EXISTS "Public read published articles" ON public.articles;
CREATE POLICY "Public read published articles" ON public.articles
  FOR SELECT USING (published = true OR public.is_kome_admin());
DROP POLICY IF EXISTS "Admin manage articles" ON public.articles;
CREATE POLICY "Admin manage articles" ON public.articles
  FOR ALL TO authenticated
  USING (public.is_kome_admin())
  WITH CHECK (public.is_kome_admin());

-- جداول خصوصی پنل مدیریت: فقط ادمین فعال (مشتریان از طریق Edge Functions امن دسترسی دارند)
DROP POLICY IF EXISTS "Admin manage admin_profiles" ON public.admin_profiles;
CREATE POLICY "Admin manage admin_profiles" ON public.admin_profiles
  FOR ALL TO authenticated
  USING (public.is_kome_admin())
  WITH CHECK (public.is_kome_admin());

DROP POLICY IF EXISTS "Admin manage customers" ON public.customers;
CREATE POLICY "Admin manage customers" ON public.customers
  FOR ALL TO authenticated
  USING (public.is_kome_admin())
  WITH CHECK (public.is_kome_admin());

DROP POLICY IF EXISTS "Admin manage cars" ON public.cars;
CREATE POLICY "Admin manage cars" ON public.cars
  FOR ALL TO authenticated
  USING (public.is_kome_admin())
  WITH CHECK (public.is_kome_admin());

DROP POLICY IF EXISTS "Admin manage official_services" ON public.official_services;
CREATE POLICY "Admin manage official_services" ON public.official_services
  FOR ALL TO authenticated
  USING (public.is_kome_admin())
  WITH CHECK (public.is_kome_admin());

DROP POLICY IF EXISTS "Admin read personal_logs" ON public.personal_logs;
CREATE POLICY "Admin read personal_logs" ON public.personal_logs
  FOR SELECT TO authenticated
  USING (public.is_kome_admin());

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

DROP POLICY IF EXISTS "Admin read sms_logs" ON public.sms_logs;
CREATE POLICY "Admin read sms_logs" ON public.sms_logs
  FOR SELECT TO authenticated
  USING (public.is_kome_admin());

DROP POLICY IF EXISTS "Admin read surveys" ON public.surveys;
CREATE POLICY "Admin read surveys" ON public.surveys
  FOR SELECT TO authenticated
  USING (public.is_kome_admin());

-- جدول otp_codes هیچ Policy عمومی یا authenticated ندارد (فقط service_role)

-- ============================================================================
-- گام بعدی پس از اجرای این فایل (اختیاری ولی ضروری برای ورود اول ادمین):
-- 1) در Authentication -> Users یک کاربر با ایمیل و رمز قوی بسازید.
-- 2) ایمیل آن کاربر را جایگزین کنید و این دستور را اجرا نمایید:
--
-- INSERT INTO public.admin_profiles (id, full_name, email, role, is_active)
-- VALUES ('ADM-OWNER', 'مدیریت اتوسرویس کومه', 'YOUR_ADMIN_EMAIL@example.com', 'ادمین ارشد', true)
-- ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, is_active = true;
--
-- 3) برای آپلود تصاویر محصولات/مقالات در Supabase Storage، یک bucket عمومی
--    با نام `kome-media` بسازید (Public Read، و Write فقط برای ادمین).
-- ============================================================================
