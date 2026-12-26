// Edge Function: book-appointment
// Public endpoint for online service booking from index.html.
// Validates inputs, rate-limits per phone number, links car_id when car_token is valid,
// inserts into public.bookings, and creates an admin alert in public.alerts.
import { createClient } from "npm:@supabase/supabase-js@2";

const ALLOWED_ORIGINS = new Set([
  "https://komeauto.ir",
  "https://www.komeauto.ir",
]);

const MAX_BOOKINGS_PER_HOUR = 5;

function buildCorsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("Origin") ?? "";
  const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  const allowOrigin = ALLOWED_ORIGINS.has(origin) || isLocal ? origin : "https://komeauto.ir";
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

function jsonResponse(req: Request, body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...buildCorsHeaders(req), "Content-Type": "application/json" },
  });
}

function normalizeIranPhone(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const ascii = raw
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[\s\-()]/g, "");
  const m = ascii.match(/^(?:\+98|0098|0)?(9\d{9})$/);
  return m ? "0" + m[1] : null;
}

function cleanText(raw: unknown, maxLen: number): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "").trim().slice(0, maxLen);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { status: 200, headers: buildCorsHeaders(req) });
  }

  if (req.method !== "POST") {
    return jsonResponse(req, { error: "فقط درخواست POST مجاز است." }, 405);
  }

  try {
    let payload: Record<string, unknown>;
    try {
      payload = await req.json();
    } catch {
      return jsonResponse(req, { error: "بدنه درخواست نامعتبر است." }, 400);
    }

    const fullName = cleanText(payload?.full_name, 100);
    const phone = normalizeIranPhone(payload?.phone);
    const carModel = cleanText(payload?.car_model, 100);
    const preferredDate = cleanText(payload?.preferred_date, 40);
    const preferredTime = cleanText(payload?.preferred_time, 30);
    const notes = cleanText(payload?.notes, 500);
    const carToken = typeof payload?.car_token === "string" ? payload.car_token.trim() : "";

    if (fullName.length < 2) {
      return jsonResponse(req, { error: "لطفاً نام و نام‌خانوادگی معتبر وارد کنید." }, 400);
    }
    if (!phone) {
      return jsonResponse(req, { error: "شماره موبایل ایران نامعتبر است." }, 400);
    }
    if (carModel.length < 2) {
      return jsonResponse(req, { error: "لطفاً مدل خودرو را وارد کنید." }, 400);
    }
    if (preferredDate.length < 4 || preferredTime.length < 2) {
      return jsonResponse(req, { error: "لطفاً تاریخ و ساعت پیشنهادی را انتخاب کنید." }, 400);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceRoleKey) {
      return jsonResponse(req, { error: "تنظیمات سرور کامل نیست." }, 500);
    }

    const supabase = createClient(supabaseUrl, serviceRoleKey);

    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const { count, error: countErr } = await supabase
      .from("bookings")
      .select("id", { count: "exact", head: true })
      .eq("phone", phone)
      .gte("created_at", oneHourAgo);

    if (countErr) {
      return jsonResponse(req, { error: "خطا در بررسی محدودیت ثبت نوبت." }, 500);
    }
    if ((count ?? 0) >= MAX_BOOKINGS_PER_HOUR) {
      return jsonResponse(req, { error: "تعداد درخواست‌های رزرو شما زیاد بوده است. لطفاً کمی بعد دوباره تلاش کنید." }, 429);
    }

    let carId: string | null = null;
    if (carToken && /^[A-Za-z0-9_-]{16,128}$/.test(carToken)) {
      const { data: car } = await supabase
        .from("cars")
        .select("id, is_active")
        .eq("access_token", carToken)
        .maybeSingle();
      if (car?.is_active) {
        carId = car.id;
      }
    }

    const { data: booking, error: insertError } = await supabase
      .from("bookings")
      .insert({
        car_id: carId,
        customer_name: fullName,
        phone,
        car: carModel,
        preferred_date: preferredDate,
        preferred_time: preferredTime,
        notes: notes || null,
        status: "در انتظار تایید",
      })
      .select("id")
      .single();

    if (insertError) {
      return jsonResponse(req, { error: "خطا در ثبت رزرو نوبت." }, 500);
    }

    await supabase.from("alerts").insert({
      message: `رزرو نوبت جدید: ${fullName} (${carModel}) — ${preferredDate} ساعت ${preferredTime}`,
      is_read: false,
    });

    return jsonResponse(req, { success: true, booking_id: booking.id }, 201);
  } catch {
    return jsonResponse(req, { error: "خطای داخلی سرور." }, 500);
  }
});
