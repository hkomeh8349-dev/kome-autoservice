# اتوسرویس کومه | Kome Auto Service

وب‌اپلیکیشن پیش‌رونده (PWA) و سامانه مدیریت هوشمند (CRM) اتوسرویس کومه با طراحی Liquid Glass، راست‌چین (RTL)، پشتیبانی از حالت شب/روز، کاتالوگ ۱۰۵ محصول روغن موتور، دفترچه دیجیتال خودرو و پنل مدیریت یکپارچه.

## ساختار فایل‌های اصلی

- `index.html` — صفحه اصلی مشتریان (پرونده خودرو via `/car/:token` یا `?t=`, کاتالوگ محصولات، دسته‌بندی چندوجهی، مقالات، پروفایل و مدیریت پلاک، نوبت‌دهی، تماس و مسیریابی).
- `admin/index.html` — پنل مدیریت و CRM (احراز هویت Supabase Auth، پیش‌نمایش دمو فقط خواندنی، میزکار KPI و نمودار SVG، برد کانبان نوبت‌ها، ثبت سرویس سریع با پلاک و کسر موجودی و پیامک، CRUD کامل محصولات/مقالات/ادمین‌ها).
- `liquid-glass.css` / `liquid-glass.js` — سیستم طراحی شیشه‌ای، انیمیشن‌های فنری، کامپوننت OTP Fusion، Toast با Undo و موتور صوتی Web Audio.
- `products-catalog.json` — کاتالوگ کامل ۱۰۵ محصول (مرجع اولیه فروشگاه و پنل ادمین در کنار Supabase).
- `manifest.json` / `sw.js` — تنظیمات PWA و Service Worker.
- `vercel.json` — مسیرهای بازنویسی (`/car/:token`, `/admin`).
- `robots.txt` / `sitemap.xml` — فایل‌های سئو.
- `supabase/schema_complete.sql` — اسکیمای کامل و Idempotent جداول و سیاست‌های امنیتی RLS.
- `supabase/import_products.sql` — ایمپورت ۱۰۵ محصول به جدول `products`.
- `supabase/functions/send-sms/index.ts` — Edge Function امن‌شده برای ارسال پیامک ملی‌پیامک (احراز هویت JWT + بررسی ادمین + Allowlist CORS + اعتبارسنجی شماره ایران).

## راه‌اندازی و دیپلوی Supabase

1. در **Supabase Dashboard → SQL Editor** ابتدا فایل `supabase/schema_complete.sql` و سپس `supabase/import_products.sql` را اجرا کنید.
2. در **Authentication → Users** حساب ادمین بسازید و ایمیل آن را طبق دستور داخل `schema_complete.sql` در جدول `admin_profiles` درج کنید.
3. در **Edge Functions → Secrets** این مقادیر را تنظیم کنید:
   - `MELIPAYAMAK_USERNAME`
   - `MELIPAYAMAK_PASSWORD`
   - `SUPABASE_URL`
   - `SUPABASE_SERVICE_ROLE_KEY`
4. دیپلوی تابع پیامک:
   ```bash
   supabase functions deploy send-sms
   ```
5. برای آپلود مستقیم تصاویر، یک Bucket عمومی به نام `kome-media` در Storage بسازید.

## موارد تکمیلی سمت مالک کسب‌وکار

- ورود قیمت خرید/فروش و موجودی برای ۱۰۵ محصول کاتالوگ.
- افزودن تصویر واقعی برای ۱۴ محصول فاقد عکس (`KOME-056, 066, 067, 069, 070, 071, 072, 073, 075, 082, 100, 101, 103, 104`).
- بررسی مشخصات ۱۲ محصول با برچسب `needs_review`.
- در صورت تمایل به بازبینی امنیتی ۶ Edge Function دیگر (`get-car-data`, `save-personal-log`, `ai-assistant`, `self-signup`, `book-appointment`, `submit-survey`)، سورس آن‌ها در ریپو قرار داده شود.
