import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Two-step sign-in (MFA) for staff and the owner: after the password, a 6-digit code from an
 * authenticator app. Supabase Auth makes and checks the codes; the database refuses staff data
 * to a session that has not given one (migration 45), so skipping the screen gets nothing.
 */

/** ok = code given; code = ask for it; setup = must set it up first; off = not set up, not required */
export type MfaState = 'ok' | 'code' | 'setup' | 'off';

export interface MfaSetup {
  factorId: string;
  /** What the QR code holds */
  uri: string;
  /** The same key, to type when the camera can't scan */
  secret: string;
}

export interface MfaDevice {
  id: string;
  addedAt: string;
}

const STATES: string[] = ['ok', 'code', 'setup', 'off'];
const OFFLINE = "Can't reach the server. Check your internet and try again.";

/** Digits only, at most 6 ("123 456" -> "123456") */
export const cleanMfaCode = (text: string) => text.replace(/\D/g, '').slice(0, 6);

export function mfaErrorMessage(error: { code?: string; message?: string } | null | undefined): string {
  const code = error?.code ?? '';
  const message = (error?.message ?? '').toLowerCase();
  if (code.startsWith('over_') || message.includes('rate limit')) return 'Too many tries. Please wait a few minutes and try again.';
  if (code === 'mfa_verification_failed' || message.includes('invalid totp')) {
    return 'Wrong code. Use the newest code in your app, and check that your phone’s time is set to automatic.';
  }
  if (/fetch|network|timeout/.test(message)) return OFFLINE;
  return 'The code could not be checked. Please try again.';
}

/** Where this account is in two-step sign-in. Throws when the server can't be reached. */
export async function getMfaState(client: SupabaseClient): Promise<MfaState> {
  const { data, error } = await client.rpc('staff_mfa_state');
  if (!error && STATES.includes(data as string)) return data as MfaState;
  // Before migration 45 runs, the database does not ask for a code
  if (error && (error.code === 'PGRST202' || /could not find the function/i.test(error.message))) return 'off';
  throw new Error(OFFLINE);
}

/** Starts adding a phone; it counts only after confirmMfaSetup */
export async function startMfaSetup(client: SupabaseClient): Promise<MfaSetup> {
  const { data: list } = await client.auth.mfa.listFactors();
  // Setups that were started but never finished
  for (const f of list?.all ?? []) {
    if (f.status !== 'verified') await client.auth.mfa.unenroll({ factorId: f.id });
  }
  const { data, error } = await client.auth.mfa.enroll({
    factorType: 'totp',
    issuer: 'MotoCare',
    friendlyName: `Authenticator ${new Date().toISOString()}`,
  });
  if (error) {
    throw new Error(/fetch|network/i.test(error.message) ? OFFLINE : 'Could not start the setup. Please try again.');
  }
  return { factorId: data.id, uri: data.totp.uri, secret: data.totp.secret };
}

/** Finishes adding a phone; null when it worked, or a message to show */
export async function confirmMfaSetup(client: SupabaseClient, factorId: string, code: string): Promise<string | null> {
  const { error } = await client.auth.mfa.challengeAndVerify({ factorId, code });
  return error ? mfaErrorMessage(error) : null;
}

/** Checks a code against each of the account's phones; null when one matches, or a message to show */
export async function verifyMfaCode(client: SupabaseClient, code: string): Promise<string | null> {
  const { data, error: listError } = await client.auth.mfa.listFactors();
  if (listError) return mfaErrorMessage(listError);
  let message = 'This account’s phone was reset. Please sign in again.';
  for (const factor of data.totp) {
    const { error } = await client.auth.mfa.challengeAndVerify({ factorId: factor.id, code });
    if (!error) return null;
    message = mfaErrorMessage(error);
  }
  return message;
}

/** The phones this account can get codes from, oldest first; null when they can't be read */
export async function listMfaDevices(client: SupabaseClient): Promise<MfaDevice[] | null> {
  const { data, error } = await client.auth.mfa.listFactors();
  if (error) return null;
  return data.totp
    .map((f) => ({ id: f.id, addedAt: f.created_at }))
    .sort((a, b) => a.addedAt.localeCompare(b.addedAt));
}

export async function removeMfaDevice(client: SupabaseClient, factorId: string): Promise<boolean> {
  const { error } = await client.auth.mfa.unenroll({ factorId });
  return !error;
}
