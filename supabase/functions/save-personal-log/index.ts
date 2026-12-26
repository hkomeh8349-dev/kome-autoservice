// Edge Function: save-personal-log
// Saves a customer personal maintenance log entry authenticated by the vehicle's access_token.
// Enforces server-side restriction blocking oil & filter entries (reserved for Kome staff).
// Sends oil reminder via MeliPayamak service-line pattern 536761 (BaseServiceNumber).
import { createClient } from "npm:@supabase/supabase-js@2";

const ALLOWED_ORIGINS = new Set([
  "https://komeauto.ir",
  "https://www.komeauto.ir",
]);

const MELIPAYAMAK_PATTERN_URL = "https://rest.payamak-panel.com/api/SendSMS/BaseServiceNumber";
const OIL_REMINDER_BODY_ID = 536761;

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

    const smsRes = await fetch(MELIPAYAMAK_PATTERN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password, to: phone, bodyId, text }),
      signal: AbortSignal.timeout(15000),
    });

    const rawText = await smsRes.text().catch(() => "");
    let smsResult: Record<string, unknown> | null = null;
    try {
      const parsed = rawText ? JSON.parse(rawText) : null;
      smsResult = parsed && typeof parsed === "object" ? parsed : { value: parsed };
    } catch {
      smsResult = { http_status: smsRes.status, body_preview: rawText.slice(0, 200) };
    }

    const valueStr = smsResult?.Value !== undefined && smsResult?.Value !== null ? String(smsResult.Value).trim() : "";
    const retStatusNum = smsResult?.RetStatus !== undefined && smsResult?.RetStatus !== null ? Number(smsResult.RetStatus) : NaN;
    const isErrorValue = valueStr === "" || valueStr.startsWith("-") || valueStr === "0" || Number(valueStr) <= 0;
    const isOk = smsRes.ok && !isErrorValue && (Number.isNaN(retStatusNum) || retStatusNum === 1);

    if (!isOk) {
      console.error("MeliPayamak BaseServiceNumber failed:", {
        body_id: bodyId,
        http_status: smsRes.status,
        value: valueStr || null,
        ret_status: Number.isNaN(retStatusNum) ? null : retStatusNum,
      });
    }

    return {
      ok: isOk,
      recId: valueStr || null,
      rawResponse: { http_status: smsRes.status, ...smsResult },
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

    // Send one-time oil reminder SMS via pattern 536761:
    // "حواست به روغن ماشینت هست؟ مشاهده سوابق و رزرو نوبت: https://komeauto.ir/{0}"
    if (car.next_service_km && kmAtLog >= Number(car.next_service_km) && !car.oil_reminder_sent) {
      const { data: customer } = await supabase
        .from("customers")
        .select("phone")
        .eq("id", car.customer_id)
        .maybeSingle();

      if (customer?.phone) {
        const pathVar = `car/${token}`;
        const smsResult = await sendPatternSms(customer.phone, OIL_REMINDER_BODY_ID, pathVar);
        if (smsResult.ok) {
          await supabase.from("cars").update({ oil_reminder_sent: true }).eq("id", car.id);
        }
        const { error: logErr } = await supabase.from("sms_logs").insert({
          car_id: car.id,
          phone: customer.phone,
          body_id: String(OIL_REMINDER_BODY_ID),
          params: pathVar,
          message_preview: "یادآوری سرویس دوره‌ای روغن",
          type: "oil_reminder",
          rec_id: smsResult.recId,
          status: smsResult.ok ? "sent" : "failed",
          raw_response: smsResult.rawResponse,
          created_at: new Date().toISOString(),
        });
        if (logErr) {
          console.error("sms_logs insert failed:", logErr.code);
        }
      }
    }

    return jsonResponse(req, { log: inserted }, 200);
  } catch {
    return jsonResponse(req, { error: "خطای داخلی سرور." }, 500);
  }
});
