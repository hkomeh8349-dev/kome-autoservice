// Edge Function: get-car-data
// Reads a single active vehicle profile by its secret access_token.
// Uses service_role server-side only; verify_jwt is false because customers are unauthenticated.
import { createClient } from "npm:@supabase/supabase-js@2";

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

    if (!isValidAccessToken(payload?.token)) {
      return jsonResponse(req, { error: "توکن نامعتبر است." }, 400);
    }
    const token = payload.token.trim();

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceRoleKey) {
      return jsonResponse(req, { error: "تنظیمات سرور کامل نیست." }, 500);
    }

    const supabase = createClient(supabaseUrl, serviceRoleKey);

    const { data: car, error: carError } = await supabase
      .from("cars")
      .select("id, customer_id, model, current_km, next_service_km, oil_health_percent, status_text, hero_image_url, is_active, access_token")
      .eq("access_token", token)
      .maybeSingle();

    if (carError || !car || !car.is_active) {
      return jsonResponse(req, { error: "پرونده‌ای با این لینک یافت نشد." }, 404);
    }

    const [{ data: services }, { data: personalLogs }, { data: partsCatalog }, { data: customer }, { data: siblingCars }] = await Promise.all([
      supabase
        .from("official_services")
        .select("id, service_date, km_at_service, reason, oil_used, gearbox_note, filters, parts_done, technical_summary, is_featured, survey_shown")
        .eq("car_id", car.id)
        .order("service_date", { ascending: false }),
      supabase
        .from("personal_logs")
        .select("id, part_category, part_name, log_date, km_at_log, next_km, status, cost, notes")
        .eq("car_id", car.id)
        .order("log_date", { ascending: false }),
      supabase
        .from("parts_catalog")
        .select("category, part_name, default_interval_km"),
      supabase
        .from("customers")
        .select("full_name, phone")
        .eq("id", car.customer_id)
        .maybeSingle(),
      supabase
        .from("cars")
        .select("model, access_token")
        .eq("customer_id", car.customer_id)
        .eq("is_active", true),
    ]);

    const userCars = (siblingCars || []).map((c) => ({ model: c.model, token: c.access_token }));

    const sanitizedServices = (services || []).map((s) => ({
      ...s,
      filters: (Array.isArray(s.filters) ? s.filters : []).map((f: { name?: unknown; status?: unknown }) => ({
        name: f?.name ?? "",
        status: f?.status ?? "",
      })),
    }));

    const featuredService = sanitizedServices.find((s) => s.is_featured);
    const showSurvey = !!(featuredService && featuredService.oil_used && !featuredService.survey_shown);
    const surveyServiceId = showSurvey ? featuredService.id : null;

    const { access_token: _tok, customer_id: _cid, ...carBase } = car;
    const carSafe = {
      ...carBase,
      owner_name: customer?.full_name || null,
      owner_phone: customer?.phone || null,
    };

    return jsonResponse(req, {
      car: carSafe,
      services: sanitizedServices,
      personalLogs: personalLogs || [],
      partsCatalog: partsCatalog || [],
      userCars,
      showSurvey,
      surveyServiceId,
    });
  } catch {
    return jsonResponse(req, { error: "خطای داخلی سرور." }, 500);
  }
});
