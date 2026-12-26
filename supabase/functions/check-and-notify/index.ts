// Edge Function: check-and-notify
// Called by an authenticated active admin after recording an official service.
// 1) Resets oil_reminder_sent when is_oil is true.
// 2) Sends one-time SMS reminders for due personal_logs items via MeliPayamak pattern 536760 (BaseServiceNumber).
import { createClient } from "npm:@supabase/supabase-js@2";

const ALLOWED_ORIGINS = new Set([
  "https://komeauto.ir",
  "https://www.komeauto.ir",
]);

const MELIPAYAMAK_PATTERN_URL = "https://rest.payamak-panel.com/api/SendSMS/BaseServiceNumber";
const PART_REMINDER_BODY_ID = 536760;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

interface SmsSendResult {
  ok: boolean;
  recId: string | null;
  rawResponse: Record<string, unknown> | null;
}

async function sendPatternSms(phone: string, bodyId: number, text: string): Promise<SmsSendResult> {
  try {
    const username = Deno.env.get("MELIPAYAMAK_USERNAME");
    const password = Deno.env.get("MELIPAYAMAK_PASSWORD");

    const missing: string[] = [];
    if (!username) missing.push("MELIPAYAMAK_USERNAME");
    if (!password) missing.push("MELIPAYAMAK_PASSWORD");
    if (missing.length > 0) {
      console.error("MeliPayamak missing env:", missing.join(","));
      return { ok: false, recId: null, rawResponse: { error: "missing_env", missing } };
    }

    const res = await fetch(MELIPAYAMAK_PATTERN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password, to: phone, bodyId, text }),
      signal: AbortSignal.timeout(15000),
    });

    const rawText = await res.text().catch(() => "");
    let result: Record<string, unknown> | null = null;
    try {
      const parsed = rawText ? JSON.parse(rawText) : null;
      result = parsed && typeof parsed === "object" ? parsed : { value: parsed };
    } catch {
      result = { http_status: res.status, body_preview: rawText.slice(0, 200) };
    }

    const valueStr = result?.Value !== undefined && result?.Value !== null ? String(result.Value).trim() : "";
    const retStatusNum = result?.RetStatus !== undefined && result?.RetStatus !== null ? Number(result.RetStatus) : NaN;
    const isErrorValue = valueStr === "" || valueStr.startsWith("-") || valueStr === "0" || Number(valueStr) <= 0;
    const isOk = res.ok && !isErrorValue && (Number.isNaN(retStatusNum) || retStatusNum === 1);

    if (!isOk) {
      console.error("MeliPayamak BaseServiceNumber failed:", {
        body_id: bodyId,
        http_status: res.status,
        value: valueStr || null,
        ret_status: Number.isNaN(retStatusNum) ? null : retStatusNum,
      });
    }

    return {
      ok: isOk,
      recId: valueStr || null,
      rawResponse: { http_status: res.status, ...result },
    };
  } catch (err) {
    const errName = err instanceof Error ? err.name : "unknown_error";
    console.error("MeliPayamak BaseServiceNumber exception:", errName);
    return { ok: false, recId: null, rawResponse: { error: "fetch_exception", name: errName } };
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { status: 200, headers: buildCorsHeaders(req) });
  }

  if (req.method !== "POST") {
    return jsonResponse(req, { error: "فقط درخواست POST مجاز است." }, 405);
  }

  try {
    const authHeader = req.headers.get("Authorization") ?? "";
    if (!authHeader.startsWith("Bearer ")) {
      return jsonResponse(req, { error: "دسترسی غیرمجاز." }, 401);
    }
    const jwt = authHeader.slice(7).trim();
    if (!jwt) {
      return jsonResponse(req, { error: "توکن احراز هویت نامعتبر است." }, 401);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceRoleKey) {
      return jsonResponse(req, { error: "تنظیمات سرور کامل نیست." }, 500);
    }

    const supabase = createClient(supabaseUrl, serviceRoleKey);

    const { data: { user }, error: userError } = await supabase.auth.getUser(jwt);
    if (userError || !user) {
      return jsonResponse(req, { error: "نشست شما منقضی شده است." }, 401);
    }

    // Fail-closed active admin verification against UUID admin_profiles.id
    const { data: admin, error: adminError } = await supabase
      .from("admin_profiles")
      .select("id, is_active")
      .eq("id", user.id)
      .maybeSingle();

    if (adminError || !admin || !admin.is_active) {
      return jsonResponse(req, { error: "شما دسترسی ادمین ندارید." }, 403);
    }

    let payload: Record<string, unknown>;
    try {
      payload = await req.json();
    } catch {
      return jsonResponse(req, { error: "بدنه درخواست نامعتبر است." }, 400);
    }

    const carId = typeof payload?.car_id === "string" ? payload.car_id.trim() : "";
    const kmAtService = Number(payload?.km_at_service);
    const isOil = payload?.is_oil === true;

    if (!UUID_RE.test(carId) || !Number.isFinite(kmAtService) || kmAtService < 0 || kmAtService > 5_000_000) {
      return jsonResponse(req, { error: "اطلاعات ارسالی نامعتبر است." }, 400);
    }

    const { data: car, error: carError } = await supabase
      .from("cars")
      .select("id, model, customer_id, access_token")
      .eq("id", carId)
      .maybeSingle();

    if (carError || !car) {
      return jsonResponse(req, { error: "خودرو یافت نشد." }, 404);
    }

    const { data: customer } = await supabase
      .from("customers")
      .select("phone")
      .eq("id", car.customer_id)
      .maybeSingle();

    if (isOil) {
      await supabase.from("cars").update({ oil_reminder_sent: false }).eq("id", carId);
    }

    const { data: dueLogs, error: dueLogsError } = await supabase
      .from("personal_logs")
      .select("id, part_name, next_km")
      .eq("car_id", carId)
      .eq("notified", false)
      .not("next_km", "is", null)
      .lte("next_km", kmAtService);

    if (dueLogsError) {
      return jsonResponse(req, { error: "خطا در بررسی دفترچه شخصی." }, 500);
    }

    // Pattern 536760:
    // "مشتری گرامی، طبق سوابق اتوسرویس کومه موعد بررسی یا تعویض قطعه {0} خودروی شما در کیلومتر {1} فرا رسیده است. مشاهده سوابق: https://komeauto.ir/{2}"
    const notifications: string[] = [];
    if (customer?.phone && car.access_token && dueLogs && dueLogs.length > 0) {
      for (const log of dueLogs) {
        const safePartName = String(log.part_name || "قطعه مصرفی").replace(/;/g, " ").trim().slice(0, 60);
        const safeNextKm = String(Math.round(Number(log.next_km ?? kmAtService)));
        const params = `${safePartName};${safeNextKm};car/${car.access_token}`;

        const smsResult = await sendPatternSms(customer.phone, PART_REMINDER_BODY_ID, params);
        if (smsResult.ok) {
          await supabase.from("personal_logs").update({ notified: true }).eq("id", log.id);
          notifications.push(safePartName);
        }
        const { error: logErr } = await supabase.from("sms_logs").insert({
          car_id: carId,
          phone: customer.phone,
          body_id: String(PART_REMINDER_BODY_ID),
          params,
          message_preview: `یادآوری قطعه ${safePartName} (${safeNextKm} کیلومتر)`.slice(0, 100),
          type: "part_reminder",
          rec_id: smsResult.recId,
          status: smsResult.ok ? "sent" : "failed",
          raw_response: smsResult.rawResponse,
          sent_by: user.id,
          created_at: new Date().toISOString(),
        });
        if (logErr) {
          console.error("sms_logs insert failed:", logErr.code);
        }
      }
    }

    return jsonResponse(req, { success: true, notified: notifications }, 200);
  } catch {
    return jsonResponse(req, { error: "خطای داخلی سرور." }, 500);
  }
});
