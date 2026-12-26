// Edge Function: check-and-notify
// Called by an authenticated active admin after recording an official service.
// 1) Resets oil_reminder_sent when is_oil is true.
// 2) Sends one-time SMS reminders for due personal_logs items.
import { createClient } from "npm:@supabase/supabase-js@2";

const ALLOWED_ORIGINS = new Set([
  "https://komeauto.ir",
  "https://www.komeauto.ir",
]);

const MELIPAYAMAK_SEND_URL = "https://rest.payamak-panel.com/api/SendSMS/SendSMS";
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

async function sendSms(phone: string, text: string): Promise<boolean> {
  try {
    const username = Deno.env.get("MELIPAYAMAK_USERNAME");
    const password = Deno.env.get("MELIPAYAMAK_PASSWORD");
    const from = Deno.env.get("MELIPAYAMAK_SENDER_NUMBER");
    if (!username || !password || !from) return false;

    const res = await fetch(MELIPAYAMAK_SEND_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password, to: phone, from, text, isflash: false }),
      signal: AbortSignal.timeout(15000),
    });

    const result = await res.json().catch(() => null);
    if (!res.ok) return false;
    if (result?.Value !== undefined && String(result.Value).startsWith("0")) return false;
    if (result?.RetStatus !== undefined && Number(result.RetStatus) !== 1) return false;
    return true;
  } catch {
    return false;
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
      .select("id, model, customer_id")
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

    const notifications: string[] = [];
    if (customer?.phone && dueLogs && dueLogs.length > 0) {
      for (const log of dueLogs) {
        const partName = log.part_name || "قطعه ثبت‌شده";
        const nextKm = log.next_km ?? "";
        const text =
          `اتوسرویس کومه: طبق دفترچه شخصی شما، کارکرد قطعه «${partName}» ` +
          `خودروی «${car.model || "شما"}» به کیلومتر تعویض رسیده است ` +
          `(${nextKm} کیلومتر). لطفاً برای بررسی/تعویض به کومه مراجعه کنید.`;

        const sent = await sendSms(customer.phone, text);
        if (sent) {
          await supabase.from("personal_logs").update({ notified: true }).eq("id", log.id);
          notifications.push(partName);
        }
        await supabase.from("sms_logs").insert({
          car_id: carId,
          phone: customer.phone,
          message_preview: text.slice(0, 100),
          type: "part_reminder",
          status: sent ? "sent" : "failed",
          sent_by: user.id,
        });
      }
    }

    return jsonResponse(req, { success: true, notified: notifications }, 200);
  } catch {
    return jsonResponse(req, { error: "خطای داخلی سرور." }, 500);
  }
});
