// =========================================================================
// send-sms — Supabase Auth "Send SMS" hook that texts the code through Semaphore (PH)
//
// Supabase Auth makes the 6-digit code, checks it, expires it and limits wrong tries.
// This function only DELIVERS it, after its own checks:
//   - the request really comes from Supabase Auth (signed with the hook secret)
//   - Philippine mobile numbers only (+639XXXXXXXXX), so nobody can run up costs
//     with foreign numbers
//   - at most MAX_PER_PHONE_PER_DAY texts per number and MAX_PER_USER_PER_DAY per
//     account in 24 hours (public.sms_send_log, migration 29)
// The code is never written to logs or the database.
//
// Secrets (Supabase Dashboard > Edge Functions > Secrets):
//   SEND_SMS_HOOK_SECRET    from Auth > Hooks > Send SMS hook (starts with "v1,whsec_")
//   SEMAPHORE_API_KEY       from semaphore.co > Account > API
//   SEMAPHORE_SENDER_NAME   optional; your approved sender name (Semaphore's default if empty)
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase automatically.
//
// Deploy with JWT verification OFF (Supabase Auth signs the request instead):
//   supabase functions deploy send-sms --no-verify-jwt --project-ref cqkwlyqajtajkvctgdeu
// or in the Dashboard editor: create "send-sms", paste this file, turn off "Verify JWT".
// Then Auth > Hooks > Send SMS hook > HTTPS > https://<project>.supabase.co/functions/v1/send-sms
// =========================================================================

import { createClient } from 'npm:@supabase/supabase-js@2';
import { Webhook } from 'npm:standardwebhooks@1.0.0';

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (req: Request) => Response | Promise<Response>): void;
};

const MAX_PER_PHONE_PER_DAY = 5;
const MAX_PER_USER_PER_DAY = 8;
const SEMAPHORE_OTP_URL = 'https://api.semaphore.co/api/v4/otp';

interface HookPayload {
  user: { id?: string; phone?: string; phone_change?: string };
  sms: { otp: string | number; sms_type?: string; phone?: string };
}

const onlyDigits = (v: unknown) => String(v ?? '').replace(/\D/g, '');
const isPhMobile = (digits: string) => /^639\d{9}$/.test(digits);

// Supabase Auth reads { error: { http_code, message } } and shows the message to the app
function fail(httpCode: number, message: string): Response {
  return new Response(JSON.stringify({ error: { http_code: httpCode, message } }), {
    status: httpCode,
    headers: { 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return fail(405, 'Method not allowed.');

  const hookSecret = Deno.env.get('SEND_SMS_HOOK_SECRET');
  const apiKey = Deno.env.get('SEMAPHORE_API_KEY');
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!hookSecret || !apiKey || !supabaseUrl || !serviceKey) {
    console.error('send-sms: missing secrets');
    return fail(500, 'Text messages are not set up yet. Please try again later.');
  }

  // 1. Only Supabase Auth may call this
  const body = await req.text();
  let payload: HookPayload;
  try {
    const wh = new Webhook(hookSecret.replace('v1,whsec_', ''));
    payload = wh.verify(body, Object.fromEntries(req.headers)) as HookPayload;
  } catch {
    return fail(401, 'Invalid request.');
  }

  const otp = onlyDigits(payload?.sms?.otp);
  const userId = payload?.user?.id ?? null;
  const smsType = payload?.sms?.sms_type ?? '';
  // Auth stores numbers without "+", e.g. 639171234567. When a rider adds or changes a
  // number, the NEW number is in user.phone_change (user.phone is the old one or empty).
  const candidates = [
    smsType === 'phone_change' ? payload?.user?.phone_change : undefined,
    payload?.sms?.phone,
    payload?.user?.phone,
    payload?.user?.phone_change,
  ].map(onlyDigits);
  const digits = candidates.find(isPhMobile) ?? '';
  if (!/^\d{4,10}$/.test(otp)) {
    console.error('send-sms: no usable code in the request', { smsType, otpLength: otp.length });
    return fail(400, 'Invalid request.');
  }

  // 2. Philippine mobile numbers only
  if (!digits) {
    // Only the shape is logged, never the number or the code
    console.error('send-sms: no PH mobile number', {
      smsType,
      has_user_phone: Boolean(payload?.user?.phone),
      has_phone_change: Boolean(payload?.user?.phone_change),
      has_sms_phone: Boolean(payload?.sms?.phone),
    });
    return fail(400, 'Please use a Philippine mobile number (+63 9XX XXX XXXX).');
  }

  // 3. Daily caps per number and per account
  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { count: phoneCount, error: phoneErr } = await admin
    .from('sms_send_log')
    .select('id', { count: 'exact', head: true })
    .eq('phone', digits)
    .gte('sent_at', since);
  if (phoneErr) {
    console.error('send-sms: log check failed', phoneErr.message);
    return fail(500, 'We could not send the code right now. Please try again later.');
  }
  if ((phoneCount ?? 0) >= MAX_PER_PHONE_PER_DAY) {
    return fail(429, 'Too many codes were sent to this number today. Please try again tomorrow.');
  }
  if (userId) {
    const { count: userCount } = await admin
      .from('sms_send_log')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .gte('sent_at', since);
    if ((userCount ?? 0) >= MAX_PER_USER_PER_DAY) {
      return fail(429, 'Too many codes were requested for this account today. Please try again tomorrow.');
    }
  }

  // 4. Send through Semaphore's priority OTP route, with Supabase's code
  const form = new URLSearchParams({
    apikey: apiKey,
    number: digits,
    message: 'MotoCare: Your verification code is {otp}. It expires in 5 minutes. Never share this code with anyone.',
    code: otp,
  });
  const sender = Deno.env.get('SEMAPHORE_SENDER_NAME');
  if (sender) form.set('sendername', sender);

  let sent = false;
  try {
    const res = await fetch(SEMAPHORE_OTP_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });
    const result = await res.json().catch(() => null);
    // Success is a list of queued messages; errors come back as an object
    sent = res.ok && Array.isArray(result) && result.length > 0;
    if (!sent) console.error('send-sms: Semaphore refused', res.status, JSON.stringify(result)?.slice(0, 300));
  } catch (e) {
    console.error('send-sms: Semaphore unreachable', e instanceof Error ? e.message : e);
  }
  if (!sent) return fail(502, 'We could not send the code right now. Please try again in a few minutes.');

  await admin.from('sms_send_log').insert({ user_id: userId, phone: digits });
  return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
});
