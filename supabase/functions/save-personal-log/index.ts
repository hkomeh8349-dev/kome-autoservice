// Edge Function: save-personal-log
// Saves a customer personal maintenance log entry authenticated by the vehicle's access_token.
// Enforces server-side restriction blocking oil & filter entries (reserved for Kome staff).
import { createClient } from "npm:@supabase/supabase-js@2";

const ALLOWED_ORIGINS = new Set([
  "https://komeauto.ir",
  "https://www.komeauto.ir",
]);

const MELIPAYAMAK_SEND_URL = "https://rest.payamak-panel.com/api/SendSMS/SendSMS";

const FORBIDDEN_KEYWORDS = [
  "روغنموتور",
  "موتورروغن",
  "روغن",
  "فیلترروغن",
  "فیلترهوا",
  "فیلترکابین",
  "فیلتربنزین",
  "فیلتر",
];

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

function cleanText(raw: unknown, maxLen: number): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "").trim().slice(0, maxLen);
}

function normalizeForKeywordCheck(raw: string): string {
  return raw
    .replace(/[ي]/g, "ی")
    .replace(/[ك]/g, "ک")
    .replace(/[\u200c\u200b\u200d\uFEFF\s\-_.,/\\]/g, "")
    .toLowerCase();
}

async function sendSms(phone: string, text: string): Promise<boolean> {
  try {
    const username = Deno.env.get("MELIPAYAMAK_USERNAME");
    const password = Deno.env.get("MELIPAYAMAK_PASSWORD");
    const from = Deno.env.get("MELIPAYAMAK_SENDER_NUMBER");

    if (!username || !password || !from) {
      return false;
    }

    const smsRes = await fetch(MELIPAYAMAK_SEND_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password, to: phone, from, text, isflash: false }),
      signal: AbortSignal.timeout(15000),
    });

    const smsResult = await smsRes.json().catch(() => null);
    if (!smsRes.ok) return false;
    if (smsResult?.Value !== undefined && String(smsResult.Value).startsWith("0")) return false;
    if (smsResult?.RetStatus !== undefined && Number(smsResult.RetStatus) !== 1) return false;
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
    let body: Record<string, unknown>;
    try {
      body = await req.json();
    } catch {
      return jsonResponse(req, { error: "بدنه درخواست نامعتبر است." }, 400);
    }

    const token = isValidAccessToken(body?.token) ? body.token.trim() : null;
    const partCategory = cleanText(body?.part_category, 60) || null;
    const normalizedName = cleanText(body?.part_name, 120);
    const logDate = cleanText(body?.log_date, 40);
    const status = cleanText(body?.status, 60);
    const notes = cleanText(body?.notes, 1000) || null;

    if (
      !token ||
      !normalizedName ||
      logDate.length < 4 ||
      body?.km_at_log === undefined ||
      body?.km_at_log === null ||
      body?.next_km === undefined ||
      body?.next_km === null ||
      !status
    ) {
      return jsonResponse(req, { error: "لطفاً همه فیلدهای الزامی را کامل وارد کنید." }, 400);
    }

    const kmAtLog = Number(body.km_at_log);
    const nextKm = Number(body.next_km);
    if (
      !Number.isFinite(kmAtLog) || kmAtLog < 0 || kmAtLog > 5_000_000 ||
      !Number.isFinite(nextKm) || nextKm < 0 || nextKm > 5_000_000
    ) {
      return jsonResponse(req, { error: "کیلومتر واردشده معتبر نیست." }, 400);
    }
    if (nextKm < kmAtLog) {
      return jsonResponse(req, { error: "کیلومتر تعویض بعدی نمی‌تواند کمتر از کیلومتر فعلی باشد." }, 400);
    }

    let costVal: number | null = null;
    if (body?.cost !== undefined && body?.cost !== null && body?.cost !== "") {
      const parsedCost = Number(body.cost);
      if (!Number.isFinite(parsedCost) || parsedCost < 0 || parsedCost > 10_000_000_000) {
        return jsonResponse(req, { error: "مبلغ هزینه واردشده معتبر نیست." }, 400);
      }
      costVal = parsedCost;
    }

    const foldedName = normalizeForKeywordCheck(normalizedName);
    if (FORBIDDEN_KEYWORDS.some((kw) => foldedName.includes(kw))) {
      return jsonResponse(
        req,
        { error: "ثبت تعویض روغن و فیلترها فقط توسط اتوسرویس کومه انجام می‌شود و در این بخش قابل ثبت نیست." },
        403,
      );
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceRoleKey) {
      return jsonResponse(req, { error: "تنظیمات سرور کامل نیست." }, 500);
    }

    const supabase = createClient(supabaseUrl, serviceRoleKey);

    const { data: car, error: carError } = await supabase
      .from("cars")
      .select("id, is_active, model, next_service_km, oil_reminder_sent, customer_id")
      .eq("access_token", token)
      .maybeSingle();

    if (carError || !car || !car.is_active) {
      return jsonResponse(req, { error: "پرونده‌ای با این لینک یافت نشد." }, 404);
    }

    const { data: inserted, error: insertError } = await supabase
      .from("personal_logs")
      .insert({
        car_id: car.id,
        part_category: partCategory,
        part_name: normalizedName,
        log_date: logDate,
        km_at_log: Math.round(kmAtLog),
        next_km: Math.round(nextKm),
        status,
        cost: costVal,
        notes,
        notified: false,
      })
      .select("id, part_category, part_name, log_date, km_at_log, next_km, status, cost, notes")
      .single();

    if (insertError) {
      return jsonResponse(req, { error: "خطا در ذخیره‌سازی اطلاعات." }, 500);
    }

    // Send one-time oil reminder SMS if mileage passed next_service_km
    if (car.next_service_km && kmAtLog >= Number(car.next_service_km) && !car.oil_reminder_sent) {
      const { data: customer } = await supabase
        .from("customers")
        .select("phone")
        .eq("id", car.customer_id)
        .maybeSingle();

      if (customer?.phone) {
        const text =
          `اتوسرویس کومه: طبق دفترچه شخصی شما، کارکرد خودروی «${car.model || "شما"}» ` +
          `به کیلومتر تعویض روغن رسیده است (${car.next_service_km} کیلومتر). ` +
          `لطفاً برای سرویس به کومه مراجعه کنید.`;

        const sent = await sendSms(customer.phone, text);
        if (sent) {
          await supabase.from("cars").update({ oil_reminder_sent: true }).eq("id", car.id);
        }
        await supabase.from("sms_logs").insert({
          car_id: car.id,
          phone: customer.phone,
          message_preview: text.slice(0, 100),
          type: "oil_reminder",
          status: sent ? "sent" : "failed",
        });
      }
    }

    return jsonResponse(req, { log: inserted }, 200);
  } catch {
    return jsonResponse(req, { error: "خطای داخلی سرور." }, 500);
  }
});
