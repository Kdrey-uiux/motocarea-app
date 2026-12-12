import { phMobileDigits } from './validators';
import { supabase } from '../lib/supabase';

/**
 * Version of the Terms of Service / Privacy Policy a rider agrees to.
 * Saved with their consent (profiles.terms_version, migration 19); bump it when the
 * legal text changes so riders are asked to agree again.
 */
export const TERMS_VERSION = '2026-10';

export interface RiderProfileFields {
  full_name?: string | null;
  phone_number?: string | null;
  terms_accepted_at?: string | null;
  /** Set by the database when the number was confirmed with an SMS code (migration 29) */
  phone_verified_at?: string | null;
  /** False when the owner blocked the rider (migration 29) */
  is_active?: boolean | null;
  blocked_reason?: string | null;
  /**
   * False when the SMS code is not in use: migration 29 not run, or the switch from
   * migration 30 is OFF. The number then only needs to look right, as before.
   */
  verificationAvailable?: boolean;
}

/** Name, number and Terms are filled in (the SMS check comes after) */
export function hasRiderDetails(profile: RiderProfileFields | null | undefined): boolean {
  if (!profile) return false;
  const name = (profile.full_name || '').trim();
  return (
    name.length >= 2 &&
    name !== 'Rider Customer' &&
    Boolean(phMobileDigits(profile.phone_number || '')) &&
    Boolean(profile.terms_accepted_at)
  );
}

/** The mobile number was confirmed with an SMS code (always true before migration 29) */
export function isRiderPhoneVerified(profile: RiderProfileFields | null | undefined): boolean {
  if (!profile) return false;
  return profile.verificationAvailable === false || Boolean(profile.phone_verified_at);
}

/**
 * A rider can use the dashboard once the shop can reach them and they agreed to the Terms:
 * a real name, a PH mobile number confirmed by SMS code, and consent on file. New and
 * Google sign-ups finish on the Complete your profile page first.
 * (The database checks the same before a booking: rider_profile_complete, migration 29.)
 */
export function isRiderProfileComplete(profile: RiderProfileFields | null | undefined): boolean {
  return hasRiderDetails(profile) && isRiderPhoneVerified(profile);
}

/** The owner blocked this rider */
export function isRiderBlocked(profile: RiderProfileFields | null | undefined): boolean {
  return profile?.is_active === false;
}

// Postgres error code for a column that does not exist yet
const COLUMN_NOT_FOUND = '42703';

/**
 * Is the SMS code switched on (migration 30)? Before migration 30 there is no switch,
 * so the SMS step stays on as in migration 29.
 */
export async function isPhoneVerificationRequired(): Promise<boolean> {
  const { data, error } = await supabase.rpc('phone_verification_required');
  if (error) return true;
  return data !== false;
}

/** The signed-in rider's own profile, working with or without migrations 29 and 30 */
export async function fetchRiderProfile(userId: string): Promise<RiderProfileFields | null> {
  const full = await supabase
    .from('profiles')
    .select('full_name, phone_number, terms_accepted_at, phone_verified_at, is_active, blocked_reason')
    .eq('id', userId)
    .maybeSingle();
  if (!full.error) {
    if (!full.data) return null;
    return { ...full.data, verificationAvailable: await isPhoneVerificationRequired() };
  }
  if (full.error.code !== COLUMN_NOT_FOUND) throw full.error;

  const basic = await supabase
    .from('profiles')
    .select('full_name, phone_number, terms_accepted_at, is_active')
    .eq('id', userId)
    .maybeSingle();
  if (basic.error) throw basic.error;
  return basic.data ? { ...basic.data, verificationAvailable: false } : null;
}
