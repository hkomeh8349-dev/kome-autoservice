// Edge Function: submit-survey
// Submits a satisfaction survey once per official service using a valid car access_token.
// Uses atomic conditional update on official_services to prevent duplicate submissions.
import { createClient } from "npm:@supabase/supabase-js@2";

const ALLOWED_ORIGINS = new Set([
  "https://komeauto.ir",
  "https://www.komeauto.ir",
]);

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

function isValidAccessToken(raw: unknown): raw is string {
  return typeof raw === "string" && /^[A-Za-z0-9_-]{16,128}$/.test(raw.trim());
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

    const token = isValidAccessToken(payload?.token) ? payload.token.trim() : null;
    const serviceId = typeof payload?.service_id === "string" ? payload.service_id.trim() : "";
    const ratingNum = Number(payload?.rating);
    const comment = typeof payload?.comment === "string"
      ? payload.comment.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "").trim().slice(0, 1000)
      : "";

    if (!token || !UUID_RE.test(serviceId)) {
      return jsonResponse(req, { error: "اطلاعات ارسالی نامعتبر است." }, 400);
    }
    if (!Number.isInteger(ratingNum) || ratingNum < 1 || ratingNum > 5) {
      return jsonResponse(req, { error: "امتیاز باید عدد صحیح بین ۱ تا ۵ باشد." }, 400);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceRoleKey) {
      return jsonResponse(req, { error: "تنظیمات سرور کامل نیست." }, 500);
    }

    const supabase = createClient(supabaseUrl, serviceRoleKey);

    const { data: car, error: carError } = await supabase
      .from("cars")
      .select("id, is_active")
      .eq("access_token", token)
      .maybeSingle();

    if (carError || !car || !car.is_active) {
      return jsonResponse(req, { error: "پرونده‌ای با این لینک یافت نشد." }, 404);
    }

    const { data: service, error: serviceError } = await supabase
      .from("official_services")
      .select("id, survey_shown")
      .eq("id", serviceId)
      .eq("car_id", car.id)
      .maybeSingle();

    if (serviceError || !service) {
      return jsonResponse(req, { error: "سرویس مرتبط یافت نشد." }, 404);
    }

    if (service.survey_shown === true) {
      return jsonResponse(req, { error: "نظرسنجی برای این سرویس قبلاً ثبت شده است." }, 409);
    }

    // Atomic claim to eliminate double-submission race condition
    const { data: claimed, error: claimError } = await supabase
      .from("official_services")
      .update({ survey_shown: true })
      .eq("id", serviceId)
      .eq("car_id", car.id)
      .eq("survey_shown", false)
      .select("id")
      .maybeSingle();

    if (claimError) {
      return jsonResponse(req, { error: "خطا در ثبت وضعیت نظرسنجی." }, 500);
    }
    if (!claimed) {
      return jsonResponse(req, { error: "نظرسنجی برای این سرویس قبلاً ثبت شده است." }, 409);
    }

    const { error: insertError } = await supabase
      .from("satisfaction_surveys")
      .insert({
        car_id: car.id,
        service_id: serviceId,
        rating: ratingNum,
        comment: comment || null,
      });

    if (insertError) {
      // Roll back claim flag on insert failure
      await supabase
        .from("official_services")
        .update({ survey_shown: false })
        .eq("id", serviceId)
        .eq("car_id", car.id);
      return jsonResponse(req, { error: "ثبت نظرسنجی انجام نشد." }, 500);
    }

    return jsonResponse(req, { success: true }, 200);
  } catch {
    return jsonResponse(req, { error: "خطای داخلی سرور." }, 500);
  }
});
