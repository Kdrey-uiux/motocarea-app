import type { SupabaseClient, User } from '@supabase/supabase-js';

/**
 * Changing your own password (rider Settings and the staff/owner console).
 *
 * The current password is always sent along with the new one. Supabase Auth checks it
 * when "Require current password" is on in the Supabase dashboard, so a phone left
 * signed in cannot be used to take over the account. After the change Supabase can
 * email a "Your password was changed" notice (Security notifications).
 */

/**
 * Does this account sign in with email and password? Riders who only used
 * "Continue with Google" have no MotoCare password; Google handles their sign-in.
 */
export function hasPasswordSignIn(user: Pick<User, 'app_metadata'> | null | undefined): boolean {
  const meta = user?.app_metadata ?? {};
  const providers = Array.isArray(meta.providers) ? (meta.providers as string[]) : [];
  if (providers.length > 0) return providers.includes('email');
  return meta.provider === 'email';
}

/** A plain message for anything Supabase can say when changing the password */
export function passwordChangeErrorMessage(error: { code?: string; message?: string } | null | undefined): string {
  const code = error?.code ?? '';
  const message = (error?.message ?? '').toLowerCase();
  if (code === 'invalid_credentials' || message.includes('current password')) {
    return 'Your current password is incorrect.';
  }
  if (code === 'same_password' || message.includes('different from the old')) {
    return 'Your new password must be different from your current one.';
  }
  if (code === 'weak_password') return 'That password is too easy to guess. Please choose a stronger one.';
  if (code === 'reauthentication_needed' || code === 'reauthentication_not_valid') {
    return 'For your safety, please sign out, sign in again, and then change your password.';
  }
  if (code.startsWith('over_') || message.includes('rate limit')) {
    return 'Too many tries. Please wait a few minutes and try again.';
  }
  return 'Your password could not be changed. Please try again.';
}

/** Changes the signed-in user's password; returns null when it worked, or a message to show */
export async function changeOwnPassword(
  client: SupabaseClient,
  currentPassword: string,
  newPassword: string
): Promise<string | null> {
  if (!currentPassword) return 'Please enter your current password.';
  if (currentPassword === newPassword) return 'Your new password must be different from your current one.';
  const { error } = await client.auth.updateUser({ password: newPassword, current_password: currentPassword });
  return error ? passwordChangeErrorMessage(error) : null;
}
