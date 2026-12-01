import { supabase } from './supabase';

/**
 * Mobile number verification with an SMS code (migration 29, Edge Function send-sms).
 *
 * Supabase Auth makes, sends (through our send-sms hook) and checks the 6-digit code,
 * expires it and limits wrong tries. When the code is right, the database marks the
 * rider's profile verified (profiles.phone_verified_at); the app never sets it itself.
 * A verified number can also be used to sign in (with the same password).
 */

/** Seconds before "Send again" works (Supabase also refuses faster resends) */
export const RESEND_SECONDS = 60;
export const CODE_LENGTH = 6;

/** "9171234567" (10 digits after +63) -> "+639171234567" */
export function toE164(digits10: string): string {
  return `+63${digits10}`;
}

function friendly(raw: string | undefined, step: 'send' | 'verify'): string {
  const msg = (raw || '').toLowerCase();
  if (msg.includes('already') && (msg.includes('registered') || msg.includes('exists') || msg.includes('use'))) {
    return 'This mobile number is already used by another MotoCare account. Use your own number, or sign in to that account.';
  }
  // Only a code check can mean a wrong code; a failed send must not say so
  if (step === 'verify' && (msg.includes('expired') || msg.includes('invalid') || msg.includes('token'))) {
    return 'That code is wrong or has expired. Check the text message, or send a new code.';
  }
  if (step === 'send' && (msg.includes('invalid request') || msg.includes('hook') || msg.includes('sms provider'))) {
    return 'We could not send the code right now. Please try again in a few minutes.';
  }
  if (msg.includes('rate limit') || msg.includes('too many') || msg.includes('seconds')) {
    return raw && /too many codes/i.test(raw)
      ? raw
      : 'Please wait a moment before asking for another code.';
  }
  if (msg.includes('philippine')) return raw as string;
  if (msg.includes('phone') && msg.includes('disabled')) {
    return 'Text message codes are not turned on yet. Please try again later.';
  }
  return raw || 'Something went wrong. Please try again.';
}

/** Texts a code to the number. The number is not saved until the code is entered. */
export async function sendPhoneCode(phoneE164: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const { error } = await supabase.auth.updateUser({ phone: phoneE164 });
  if (error) return { ok: false, error: friendly(error.message, 'send') };
  return { ok: true };
}

/** Checks the code. When it is right, the database marks the number verified. */
export async function verifyPhoneCode(
  phoneE164: string,
  code: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const token = code.replace(/\D/g, '');
  if (token.length !== CODE_LENGTH) return { ok: false, error: `Enter the ${CODE_LENGTH}-digit code from the text message.` };
  const { error } = await supabase.auth.verifyOtp({ phone: phoneE164, token, type: 'phone_change' });
  if (error) return { ok: false, error: friendly(error.message, 'verify') };
  return { ok: true };
}
