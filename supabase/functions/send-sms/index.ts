// Edge Function: send-sms
// Admin-only pattern SMS sender via MeliPayamak REST API.
// Uses fail-closed UUID admin_profiles check and logs to public.sms_logs.
import { createClient } from "npm:@supabase/supabase-js@2";

const MELIPAYAMAK_USERNAME = Deno.env.get("MELIPAYAMAK_USERNAME") ?? "";
const MELIPAYAMAK_PASSWORD = Deno.env.get("MELIPAYAMAK_PASSWORD") ?? "";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

const MELIPAYAMAK_PATTERN_URL = "https://rest.payamak-panel.com/api/SendSMS/BaseServiceNumber";

const ALLOWED_ORIGINS = new Set([
  "https://komeauto.ir",
  "https://www.komeauto.ir",
]);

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

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { status: 200, headers: buildCorsHeaders(req) });
  }

  if (req.method !== "POST") {
    return jsonResponse(req, { error: "فقط درخواست POST مجاز است." }, 405);
  }

  try {
    if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
      return jsonResponse(req, { error: "پیکربندی احراز هویت سرور کامل نیست." }, 500);
    }

    const authHeader = req.headers.get("Authorization") ?? "";
    if (!authHeader.startsWith("Bearer ")) {
      return jsonResponse(req, { error: "احراز هویت الزامی است." }, 401);
    }
    const jwt = authHeader.slice(7).trim();
    if (!jwt) {
      return jsonResponse(req, { error: "توکن احراز هویت نامعتبر است." }, 401);
    }

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    const { data: userData, error: userErr } = await supabase.auth.getUser(jwt);
    if (userErr || !userData?.user) {
      return jsonResponse(req, { error: "نشست کاربری معتبر نیست. لطفاً دوباره وارد شوید." }, 401);
    }

    // Fail-closed admin check using UUID id (no email column in live admin_profiles)
    const { data: admin, error: adminErr } = await supabase
      .from("admin_profiles")
      .select("id, is_active")
      .eq("id", userData.user.id)
      .maybeSingle();

    if (adminErr || !admin || !admin.is_active) {
      return jsonResponse(req, { error: "شما مجوز ارسال پیامک از پنل مدیریت را ندارید." }, 403);
    }

    let payload: Record<string, unknown>;
    try {
      payload = await req.json();
    } catch {
      return jsonResponse(req, { error: "بدنه درخواست نامعتبر است." }, 400);
    }

    const phone = normalizeIranPhone(payload?.phone);
    const parsedBodyId = Number(payload?.bodyId);
    const text = typeof payload?.text === "string"
      ? payload.text.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "").trim().slice(0, 500)
      : "";
    const type = typeof payload?.type === "string" ? payload.type.trim().slice(0, 40) : "service_alert";

    if (!phone) {
      return jsonResponse(req, { error: "شماره موبایل ایران نامعتبر است." }, 400);
    }
    if (!Number.isInteger(parsedBodyId) || parsedBodyId <= 0) {
      return jsonResponse(req, { error: "شناسه قالب پیامک نامعتبر است." }, 400);
    }

    if (!MELIPAYAMAK_USERNAME || !MELIPAYAMAK_PASSWORD) {
      return jsonResponse(req, { error: "اطلاعات وب‌سرویس ملی‌پیامک روی سرور تنظیم نشده است." }, 500);
    }

    const meliRes = await fetch(MELIPAYAMAK_PATTERN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: MELIPAYAMAK_USERNAME,
        password: MELIPAYAMAK_PASSWORD,
        text,
        bodyId: parsedBodyId,
        to: phone,
      }),
      signal: AbortSignal.timeout(15000),
    });

    const meliData = await meliRes.json().catch(() => null);
    const isSent = meliRes.ok && (meliData?.RetStatus === 1 || Number(meliData?.Value) > 100);

    const { error: logErr } = await supabase.from("sms_logs").insert({
      phone,
      body_id: String(parsedBodyId),
      params: text,
      message_preview: text.slice(0, 100),
      type,
      rec_id: meliData?.Value ? String(meliData.Value) : null,
      status: isSent ? "sent" : "failed",
      raw_response: meliData,
      sent_by: userData.user.id,
      created_at: new Date().toISOString(),
    });
    if (logErr) {
      console.error("sms_logs insert failed:", logErr.code);
    }

    return jsonResponse(
      req,
      {
        RetStatus: meliData?.RetStatus ?? null,
        Value: meliData?.Value ?? null,
        StrRetStatus: typeof meliData?.StrRetStatus === "string" ? meliData.StrRetStatus : null,
      },
      meliRes.ok ? 200 : 502,
    );
  } catch {
    return jsonResponse(req, { error: "خطای داخلی سرور هنگام ارسال پیامک." }, 500);
  }
});
