import { workshopSupabase, WORKSHOP_TOKEN_STORAGE_KEY } from '../../lib/supabase';
import { getCaptchaToken } from '../../lib/captcha';
import { getMfaState, type MfaState } from '../../lib/mfa';

const INTERNAL_AUTH_KEY = 'motocare_internal_auth_session';
const INTERNAL_SUPABASE_TOKEN_KEY = WORKSHOP_TOKEN_STORAGE_KEY;
const REMEMBERED_EMAIL_KEY = 'motocare_remembered_internal_email';

/** Workshop data cached for this tab only (Activity Logs, staff list); cleared on sign-out */
export const AUDIT_CACHE_KEY = 'motocare_internal_audit_logs';
export const STAFF_CACHE_KEY = 'motocare_internal_staff_registry';

function clearWorkshopCaches(): void {
  for (const key of [AUDIT_CACHE_KEY, STAFF_CACHE_KEY]) {
    try {
      sessionStorage.removeItem(key);
      // Older builds kept these in localStorage, where they outlived the sign-out
      localStorage.removeItem(key);
    } catch {
      // ignore
    }
  }
}

// Remove copies older builds left behind on this computer
try {
  localStorage.removeItem(AUDIT_CACHE_KEY);
  localStorage.removeItem(STAFF_CACHE_KEY);
} catch {
  // ignore
}

/** Tab-isolated staff/admin Supabase client (see lib/supabase). */
const internalTabAuthClient = workshopSupabase;

export interface InternalSession {
  userId: string;
  email: string;
  fullName: string;
  role: 'admin' | 'staff';
  position: string;
  isActive: boolean;
  loggedAt: string;
}

/**
 * Returns the tab-isolated Supabase client when this tab has a real staff/admin
 * Supabase login, otherwise null. Used for queries (e.g. customer profiles) that
 * need staff permissions instead of the public anonymous access.
 */
export async function getInternalAuthedClient() {
  try {
    const { data } = await internalTabAuthClient.auth.getSession();
    return data.session ? internalTabAuthClient : null;
  } catch {
    return null;
  }
}

/**
 * Returns the Supabase Auth user id stored by this tab's internal auth client, or null.
 */
function getSupabaseAuthUserId(): string | null {
  try {
    const raw = sessionStorage.getItem(INTERNAL_SUPABASE_TOKEN_KEY);
    if (!raw) return null;
    const stored = JSON.parse(raw);
    return typeof stored?.user?.id === 'string' ? stored.user.id : null;
  } catch {
    return null;
  }
}

/**
 * Reads the active session for THIS specific browser tab (sessionStorage).
 * The session is only valid when this tab also holds a real Supabase Auth login
 * for the same user, so a hand-written session entry cannot unlock the console.
 */
export function getInternalSession(): InternalSession | null {
  try {
    // Discard any legacy shared localStorage session (pre-Supabase-only login)
    localStorage.removeItem(INTERNAL_AUTH_KEY);

    const tabRaw = sessionStorage.getItem(INTERNAL_AUTH_KEY);
    if (!tabRaw) return null;
    const session: InternalSession = JSON.parse(tabRaw);

    if (!session?.userId || session.userId !== getSupabaseAuthUserId()) {
      sessionStorage.removeItem(INTERNAL_AUTH_KEY);
      return null;
    }

    return session;
  } catch {
    return null;
  }
}

/**
 * Saves the session strictly in THIS tab's sessionStorage so multiple tabs
 * (e.g. Tab 1 = Admin, Tab 2 = Staff) can run simultaneously without conflict.
 */
export function setInternalSession(session: InternalSession): void {
  try {
    sessionStorage.setItem(INTERNAL_AUTH_KEY, JSON.stringify(session));
    // Ensure legacy shared localStorage key is cleared so tabs don't collide
    localStorage.removeItem(INTERNAL_AUTH_KEY);
  } catch {
    // ignore
  }
}

/**
 * Logs out ONLY the current browser tab (`scope: 'local'`) without logging out
 * other open Staff, Admin, or Customer tabs.
 */
export function clearInternalSession(): void {
  try {
    sessionStorage.removeItem(INTERNAL_AUTH_KEY);
    localStorage.removeItem(INTERNAL_AUTH_KEY);
    clearWorkshopCaches();
    internalTabAuthClient.auth.signOut({ scope: 'local' }).catch(() => {});
  } catch {
    // ignore
  }
}

export function getRememberedEmail(): string {
  try {
    return localStorage.getItem(REMEMBERED_EMAIL_KEY) || '';
  } catch {
    return '';
  }
}

export function setRememberedEmail(email: string): void {
  try {
    if (email) {
      localStorage.setItem(REMEMBERED_EMAIL_KEY, email);
    } else {
      localStorage.removeItem(REMEMBERED_EMAIL_KEY);
    }
  } catch {
    // ignore
  }
}

/** Opens the console on this tab (after the password, and the code when the account needs one) */
export function finishInternalSignIn(session: InternalSession, rememberMe: boolean): void {
  setInternalSession(session);
  setRememberedEmail(rememberMe ? session.email : '');
}

/**
 * Unified Login Authenticator for /internal
 * Uses Tab-Isolated Supabase Authentication only (no local/built-in account fallbacks).
 * Strictly inspects role & active status: Blocks 'customer' and deactivated staff accounts.
 */
export async function authenticateInternal(
  email: string,
  password?: string,
  rememberMe: boolean = false,
  /** Token from the visible Cloudflare box; without it a quiet check runs */
  captchaToken?: string
): Promise<{
  success: boolean;
  session?: InternalSession;
  error?: string;
  /** Password is right, but two-step sign-in comes next: finishInternalSignIn(session) after the code */
  mfa?: 'code' | 'setup';
}> {
  const cleanEmail = email.trim().toLowerCase();

  if (!cleanEmail || !password) {
    return { success: false, error: 'Enter your work email and password.' };
  }

  try {
    // Whoever was signed in on this tab before is out, even if this sign-in stops halfway
    sessionStorage.removeItem(INTERNAL_AUTH_KEY);
    const token = captchaToken ?? (await getCaptchaToken('staff_login'));
    const { data: authData, error: authError } =
      await internalTabAuthClient.auth.signInWithPassword({
        email: cleanEmail,
        password,
        options: { captchaToken: token },
      });

    // Created but not confirmed yet (usually a staff account made before migration 13)
    if (authError && authError.message.toLowerCase().includes('email not confirmed')) {
      return {
        success: false,
        error: "This account isn't confirmed yet. Ask the shop owner.",
      };
    }

    if (!authError && authData.user) {
      // The role comes only from the profiles table (signup metadata is user-editable)
      const { data: profile } = await internalTabAuthClient
        .from('profiles')
        .select('full_name, role, position, is_active')
        .eq('id', authData.user.id)
        .maybeSingle();

      const resolvedRole = String(profile?.role || 'customer').toLowerCase();

      // STRICT ROLE GUARD: Customers are forbidden from the internal workshop floor
      if (resolvedRole !== 'admin' && resolvedRole !== 'staff') {
        await internalTabAuthClient.auth.signOut({ scope: 'local' });
        return {
          success: false,
          error: 'Wrong email or password.',
        };
      }

      // ACTIVE PERSONNEL CHECK: Block deactivated accounts
      if (profile && profile.is_active === false) {
        await internalTabAuthClient.auth.signOut({ scope: 'local' });
        return {
          success: false,
          error: 'This account is turned off. Ask the shop owner.',
        };
      }

      const finalRole: 'admin' | 'staff' = resolvedRole === 'admin' ? 'admin' : 'staff';
      const session: InternalSession = {
        userId: authData.user.id,
        email: cleanEmail,
        fullName:
          profile?.full_name ||
          authData.user.user_metadata?.full_name ||
          (finalRole === 'admin' ? 'Shop Owner' : 'Workshop Staff'),
        role: finalRole,
        position:
          profile?.position ||
          (finalRole === 'admin' ? 'Shop Owner & General Manager' : 'Staff'),
        isActive: true,
        loggedAt: new Date().toISOString(),
      };

      // The console opens only after the second step, when this account has one
      let mfa: MfaState;
      try {
        mfa = await getMfaState(internalTabAuthClient);
      } catch (err) {
        await internalTabAuthClient.auth.signOut({ scope: 'local' });
        throw err;
      }
      if (mfa === 'code' || mfa === 'setup') return { success: true, session, mfa };

      finishInternalSignIn(session, rememberMe);
      return { success: true, session };
    }

    return {
      success: false,
      error: 'Wrong email or password.',
    };
  } catch (err: unknown) {
    const raw = err instanceof Error ? err.message : '';
    // Short, plain messages instead of raw server text
    const msg = /reach the server/i.test(raw)
      ? raw
      : /captcha/i.test(raw)
      ? 'Security check failed. Please try again.'
      : /fetch|network|timeout/i.test(raw)
        ? "Can't reach the server. Check your internet and try again."
        : raw || 'Wrong email or password.';
    return { success: false, error: msg };
  }
}

