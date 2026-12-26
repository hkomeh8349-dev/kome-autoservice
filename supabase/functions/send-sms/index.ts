import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2"

// خواندن اطلاعات امنیتی از متغیرهای محیطی (Secrets)
const MELIPAYAMAK_USERNAME = Deno.env.get("MELIPAYAMAK_USERNAME") ?? ""
const MELIPAYAMAK_PASSWORD = Deno.env.get("MELIPAYAMAK_PASSWORD") ?? ""
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? ""
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""

const ALLOWED_ORIGINS = new Set([
  "https://komeauto.ir",
  "https://www.komeauto.ir",
])

function buildCorsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("Origin") ?? ""
  const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)
  const allowOrigin = ALLOWED_ORIGINS.has(origin) || isLocal ? origin : "https://komeauto.ir"
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  }
}

function normalizeIranPhone(raw: unknown): string | null {
  if (typeof raw !== "string") return null
  const ascii = raw
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[\s\-()]/g, "")
  const m = ascii.match(/^(?:\+98|0098|0)?(9\d{9})$/)
  return m ? "0" + m[1] : null
}

serve(async (req) => {
  const corsHeaders = buildCorsHeaders(req)

  // مدیریت درخواست‌های مقدماتی CORS (Preflight)
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders })
  }

  if (req.method !== "POST") {
    return new Response(
      JSON.stringify({ error: "فقط درخواست POST مجاز است." }),
      { status: 405, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    )
  }

  try {
    // ۱. بررسی پیکربندی سرور
    if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
      return new Response(
        JSON.stringify({ error: "پیکربندی احراز هویت سرور کامل نیست." }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      )
    }

    // ۲. احراز هویت JWT ادمین
    const authHeader = req.headers.get("Authorization") ?? ""
    if (!authHeader.startsWith("Bearer ")) {
      return new Response(
        JSON.stringify({ error: "احراز هویت الزامی است." }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      )
    }
    const jwt = authHeader.slice(7).trim()
    if (!jwt) {
      return new Response(
        JSON.stringify({ error: "توکن احراز هویت نامعتبر است." }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      )
    }

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
    const { data: userData, error: userErr } = await supabase.auth.getUser(jwt)
    if (userErr || !userData?.user) {
      return new Response(
        JSON.stringify({ error: "نشست کاربری معتبر نیست. لطفاً دوباره وارد شوید." }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      )
    }

    // بررسی دسترسی در جدول admin_profiles (در صورت وجود رکورد در جدول)
    const { data: admins, error: adminErr } = await supabase
      .from("admin_profiles")
      .select("id, email, is_active")
      .limit(100)

    if (!adminErr && Array.isArray(admins) && admins.length > 0) {
      const uid = userData.user.id
      const uemail = (userData.user.email ?? "").toLowerCase()
      const matched = admins.find((a) =>
        a.id === uid || (typeof a.email === "string" && a.email.toLowerCase() === uemail)
      )
      if (!matched || matched.is_active === false) {
        return new Response(
          JSON.stringify({ error: "شما مجوز ارسال پیامک از پنل مدیریت را ندارید." }),
          { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        )
      }
    }

    // ۳. اعتبارسنجی ورودی‌ها
    const payload = await req.json()
    const phone = normalizeIranPhone(payload?.phone)
    const parsedBodyId = Number(payload?.bodyId)
    const text = typeof payload?.text === "string" ? payload.text.trim().slice(0, 500) : ""
    const type = typeof payload?.type === "string" ? payload.type.trim().slice(0, 40) : "service_alert"

    if (!phone) {
      return new Response(
        JSON.stringify({ error: "شماره موبایل ایران نامعتبر است." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      )
    }
    if (!Number.isInteger(parsedBodyId) || parsedBodyId <= 0) {
      return new Response(
        JSON.stringify({ error: "شناسه قالب پیامک نامعتبر است." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      )
    }

    if (!MELIPAYAMAK_USERNAME || !MELIPAYAMAK_PASSWORD) {
      return new Response(
        JSON.stringify({ error: "اطلاعات وب‌سرویس ملی‌پیامک روی سرور تنظیم نشده است." }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      )
    }

    // ۴. ارسال پیامک با وب‌سرویس پترن (SendByBaseNumber) ملی‌پیامک
    const meliRes = await fetch("https://rest.payamak-panel.com/api/SendSMS/SendByBaseNumber", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: MELIPAYAMAK_USERNAME,
        password: MELIPAYAMAK_PASSWORD,
        text, // متغیرهای قالب (مثلاً نام مشتری و لینک فاکتور)
        bodyId: parsedBodyId,
        to: phone,
      }),
    })

    const meliData = await meliRes.json()

    // ۵. ثبت نتیجه در جدول sms_logs به صورت امن با Service Role
    try {
      await supabase.from("sms_logs").insert([
        {
          phone,
          body_id: String(parsedBodyId),
          params: text,
          type,
          rec_id: meliData?.Value ? String(meliData.Value) : null,
          status: meliData?.RetStatus === 1 ? "sent" : "failed",
          raw_response: meliData,
          sent_by: userData.user.id,
          created_at: new Date().toISOString(),
        },
      ])
    } catch {
      // اگر جدول sms_logs ستون sent_by نداشت، ارسال پیامک متوقف نمی‌شود
    }

    return new Response(JSON.stringify(meliData), {
      status: meliRes.ok ? 200 : 502,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    })
  } catch {
    return new Response(
      JSON.stringify({ error: "خطای داخلی سرور هنگام ارسال پیامک." }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    )
  }
})
