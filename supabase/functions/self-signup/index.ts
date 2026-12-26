// Edge Function: self-signup
// Handles public customer OTP flows:
// 1) action=send_otp             -> generates CSPRNG 6-digit OTP, stores salted SHA-256 hash in otp_codes, sends via MeliPayamak pattern 536759
// 2) action=verify_and_register  -> verifies OTP (attempt-limited, atomic consume), creates customer/car, returns token
// 3) action=verify_login         -> verifies OTP (attempt-limited, atomic consume), returns customer's active car tokens
import { createClient } from "npm:@supabase/supabase-js@2";

const ALLOWED_ORIGINS = new Set([
  "https://komeauto.ir",
  "https://www.komeauto.ir",
]);

const MELIPAYAMAK_PATTERN_URL = "https://rest.payamak-panel.com/api/SendSMS/BaseServiceNumber";
const OTP_BODY_ID = 536759;
const OTP_EXPIRY_MINUTES = 5;
const MAX_OTP_PER_10_MIN = 3;
const MAX_VERIFY_ATTEMPTS = 5;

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

function generateSecureOtp(): string {
  // Rejection sampling avoids modulo bias across [0, 899999]
  const buf = new Uint32Array(1);
  const limit = Math.floor(0x100000000 / 900000) * 900000;
  let value = 0;
  do {
    crypto.getRandomValues(buf);
    value = buf[0];
  } while (value >= limit);
  return String(100000 + (value % 900000));
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function hashOtp(code: string, saltHex?: string): Promise<string> {
  const salt = saltHex ?? bytesToHex(crypto.getRandomValues(new Uint8Array(16)));
  const data = new TextEncoder().encode(`${salt}:${code}`);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return `${salt}:${bytesToHex(digest)}`;
}

async function verifyOtpHash(code: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split(":");
  if (parts.length !== 2 || !/^[0-9a-f]{32}$/.test(parts[0]) || !/^[0-9a-f]{64}$/.test(parts[1])) {
    return false;
  }
  const expected = await hashOtp(code, parts[0]);
  const expectedHex = expected.split(":")[1];
  return timingSafeEqual(hexToBytes(expectedHex), hexToBytes(parts[1]));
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

async function verifyAndConsumeOtp(
  supabase: ReturnType<typeof createClient>,
  phone: string,
  code: string,
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const { data: otpRow, error: otpErr } = await supabase
    .from("otp_codes")
    .select("id, code_hash, expires_at, attempts")
    .eq("phone", phone)
    .is("consumed_at", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (otpErr || !otpRow) {
    return { ok: false, status: 400, error: "کد تایید معتبری یافت نشد. لطفاً دوباره درخواست بدهید." };
  }

  if (new Date(otpRow.expires_at).getTime() < Date.now()) {
    await supabase.from("otp_codes").update({ consumed_at: new Date().toISOString() }).eq("id", otpRow.id);
    return { ok: false, status: 400, error: "کد منقضی شده است. دوباره درخواست بدهید." };
  }

  if ((otpRow.attempts ?? 0) >= MAX_VERIFY_ATTEMPTS) {
    return { ok: false, status: 429, error: "تعداد تلاش‌های ناموفق بیش از حد مجاز بود. لطفاً کد جدید دریافت کنید." };
  }

  const matched = await verifyOtpHash(code, String(otpRow.code_hash || ""));
  if (!matched) {
    await supabase
      .from("otp_codes")
      .update({ attempts: (otpRow.attempts ?? 0) + 1 })
      .eq("id", otpRow.id);
    return { ok: false, status: 400, error: "کد واردشده صحیح نیست." };
  }

  // Atomic consume prevents replay/race conditions
  const { data: consumed, error: consumeErr } = await supabase
    .from("otp_codes")
    .update({ consumed_at: new Date().toISOString() })
    .eq("id", otpRow.id)
    .is("consumed_at", null)
    .select("id")
    .maybeSingle();

  if (consumeErr || !consumed) {
    return { ok: false, status: 409, error: "این کد قبلاً استفاده شده است." };
  }

  return { ok: true };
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

    const action = typeof body?.action === "string" ? body.action.trim() : "";

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceRoleKey) {
      return jsonResponse(req, { error: "تنظیمات سرور کامل نیست." }, 500);
    }

    const supabase = createClient(supabaseUrl, serviceRoleKey);

    if (action === "send_otp") {
      const phone = normalizeIranPhone(body?.phone);
      if (!phone) {
        return jsonResponse(req, { error: "شماره موبایل ایران نامعتبر است." }, 400);
      }

      const tenMinAgo = new Date(Date.now() - 10 * 60 * 1000).toISOString();
      const { count, error: countError } = await supabase
        .from("otp_codes")
        .select("id", { count: "exact", head: true })
        .eq("phone", phone)
        .gte("created_at", tenMinAgo);

      if (countError) {
        return jsonResponse(req, { error: "خطا در بررسی محدودیت ارسال کد." }, 500);
      }
      if ((count ?? 0) >= MAX_OTP_PER_10_MIN) {
        return jsonResponse(req, { error: "تعداد درخواست‌های شما زیاد بوده، چند دقیقه دیگر امتحان کنید." }, 429);
      }

      const code = generateSecureOtp();
      const codeHash = await hashOtp(code);
      const expiresAt = new Date(Date.now() + OTP_EXPIRY_MINUTES * 60 * 1000).toISOString();

      const { data: insertedOtp, error: insertError } = await supabase
        .from("otp_codes")
        .insert({
          phone,
          code_hash: codeHash,
          purpose: "auth",
          expires_at: expiresAt,
          attempts: 0,
        })
        .select("id")
        .single();

      if (insertError) {
        return jsonResponse(req, { error: "خطا در ذخیره کد تایید." }, 500);
      }

      // Pattern 536759: "کد تایید ورود به اتوسرویس کومه: {0} میباشد"
      const smsResult = await sendPatternSms(phone, OTP_BODY_ID, code);

      const { error: logErr } = await supabase.from("sms_logs").insert({
        phone,
        body_id: String(OTP_BODY_ID),
        params: null,
        message_preview: "کد تایید ورود/ثبت‌نام (۶ رقمی)",
        type: "otp",
        rec_id: smsResult.recId,
        status: smsResult.ok ? "sent" : "failed",
        raw_response: smsResult.rawResponse,
        created_at: new Date().toISOString(),
      });
      if (logErr) {
        console.error("sms_logs insert failed:", logErr.code);
      }

      if (!smsResult.ok) {
        await supabase.from("otp_codes").update({ consumed_at: new Date().toISOString() }).eq("id", insertedOtp.id);
        return jsonResponse(req, { error: "ارسال پیامک ناموفق بود، دوباره امتحان کنید." }, 502);
      }

      return jsonResponse(req, { success: true }, 200);
    }

    if (action === "verify_and_register") {
      const phone = normalizeIranPhone(body?.phone);
      const rawCode = typeof body?.code === "string"
        ? body.code
            .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
            .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
            .trim()
        : "";
      const fullName = cleanText(body?.full_name, 100);
      const carModel = cleanText(body?.car_model, 100);

      if (!phone || !/^\d{6}$/.test(rawCode) || fullName.length < 2 || carModel.length < 2) {
        return jsonResponse(req, { error: "اطلاعات واردشده ناقص یا نامعتبر است." }, 400);
      }

      const check = await verifyAndConsumeOtp(supabase, phone, rawCode);
      if (!check.ok) {
        return jsonResponse(req, { error: check.error }, check.status);
      }

      let { data: customer, error: customerFindError } = await supabase
        .from("customers")
        .select("id")
        .eq("phone", phone)
        .maybeSingle();

      if (customerFindError) {
        return jsonResponse(req, { error: "خطا در بررسی پرونده مشتری." }, 500);
      }

      if (!customer) {
        const { data: newCustomer, error: custError } = await supabase
          .from("customers")
          .insert({ full_name: fullName, phone })
          .select("id")
          .single();

        if (custError) {
          return jsonResponse(req, { error: "خطا در ایجاد پرونده مشتری." }, 500);
        }
        customer = newCustomer;
      }

      const { data: car, error: carError } = await supabase
        .from("cars")
        .insert({
          customer_id: customer.id,
          model: carModel,
          current_km: 0,
          source: "self_signup",
          is_active: true,
        })
        .select("access_token")
        .single();

      if (carError) {
        return jsonResponse(req, { error: "خطا در ثبت خودرو." }, 500);
      }

      return jsonResponse(req, { token: car.access_token }, 200);
    }

    if (action === "verify_login") {
      const phone = normalizeIranPhone(body?.phone);
      const rawCode = typeof body?.code === "string"
        ? body.code
            .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
            .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
            .trim()
        : "";

      if (!phone || !/^\d{6}$/.test(rawCode)) {
        return jsonResponse(req, { error: "اطلاعات واردشده ناقص یا نامعتبر است." }, 400);
      }

      const check = await verifyAndConsumeOtp(supabase, phone, rawCode);
      if (!check.ok) {
        return jsonResponse(req, { error: check.error }, check.status);
      }

      const { data: customer, error: customerError } = await supabase
        .from("customers")
        .select("id")
        .eq("phone", phone)
        .maybeSingle();

      if (customerError) {
        return jsonResponse(req, { error: "خطا در بررسی اطلاعات مشتری." }, 500);
      }
      if (!customer) {
        return jsonResponse(req, { error: "با این شماره پرونده‌ای پیدا نشد. لطفاً ابتدا ثبت‌نام کنید." }, 404);
      }

      const { data: cars, error: carsError } = await supabase
        .from("cars")
        .select("model, access_token")
        .eq("customer_id", customer.id)
        .eq("is_active", true);

      if (carsError) {
        return jsonResponse(req, { error: "خطا در دریافت لیست خودروها." }, 500);
      }
      if (!cars || cars.length === 0) {
        return jsonResponse(req, { error: "هیچ خودرویی برای این شماره ثبت نشده است." }, 404);
      }

      return jsonResponse(
        req,
        {
          token: cars[0].access_token,
          cars: cars.map((c) => ({ model: c.model, token: c.access_token })),
        },
        200,
      );
    }

    return jsonResponse(req, { error: "درخواست نامعتبر است." }, 400);
  } catch {
    return jsonResponse(req, { error: "خطای داخلی سرور." }, 500);
  }
});
