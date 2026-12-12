import { useState, useEffect, useMemo, useRef } from 'react';
import { supabase } from '../lib/supabase';
import { verifyCustomerSession, GOOGLE_SIGN_IN_FAILED_MESSAGE, WRONG_CREDENTIALS_MESSAGE } from '../lib/customerAuth';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import {
  LogIn,
  UserPlus,
  AlertCircle,
  Loader2,
  Mail,
  Eye,
  EyeOff,
  ArrowLeft,
  Check,
  RefreshCw
} from 'lucide-react';
import { motion } from 'motion/react';
import LegalTermsModal from '../components/legal/LegalTermsModal';
import MotoCareLogo from '../components/brand/MotoCareLogo';
import { CAPTCHA_ENABLED, getCaptchaToken } from '../lib/captcha';
import TurnstileWidget, { type TurnstileHandle } from '../components/auth/TurnstileWidget';
import GoogleSignInButton from '../components/auth/GoogleSignInButton';
import PasswordHint from '../components/auth/PasswordHint';
import FieldNote from '../components/ui/FieldNote';
import { passwordChecks, phMobileDigits, validateEmail, EMAIL_MAX_LENGTH, validateFirstName, validateLastName, toNameInput, tidyName } from '../utils/validators';
import { TERMS_VERSION } from '../utils/riderProfile';
import Checkbox from '../components/ui/Checkbox';

type AuthMode = 'signin' | 'register' | 'forgot_password';

const getAuthRedirectUrl = (path: string = '/login?verified=true') => {
  const base = (import.meta.env.VITE_SITE_URL || window.location.origin).replace(/\/$/, '');
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  return `${base}${cleanPath}`;
};

const AUTH_TIMEOUT_MS = 25000;

/** A failed Google sign-in comes back as ?error_description=... (or in the #hash) */
/** Supabase sends errors back in the URL (?error_description=... or #error_description=...) */
function readUrlAuthError(): { description: string; code: string | null } | null {
  const params = new URLSearchParams(window.location.search);
  const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const description = params.get('error_description') || hashParams.get('error_description');
  if (!description) return null;
  return { description: description.replace(/\+/g, ' '), code: params.get('error_code') || hashParams.get('error_code') };
}

/**
 * The message for an error that came back in the URL. Only a Google sign-in (?oauth=google)
 * is called a Google error; an old or used email link gets its own plain message.
 */
function readOAuthError(): string | null {
  const error = readUrlAuthError();
  if (!error) return null;
  const fromGoogle = new URLSearchParams(window.location.search).get('oauth') === 'google';
  if (fromGoogle) return `${GOOGLE_SIGN_IN_FAILED_MESSAGE} ${error.description}`;
  if (error.code === 'otp_expired' || /invalid or has expired/i.test(error.description)) {
    return 'This email link has expired or was already used. If you already confirmed your email, just sign in.';
  }
  return error.description;
}

function GoogleIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}

/**
 * Stops the form from spinning forever when Supabase Auth doesn't answer
 * (e.g. the confirmation email is stuck in the built-in mail service).
 */
function withAuthTimeout<T>(request: Promise<T>): Promise<T> {
  return Promise.race([
    request,
    new Promise<T>((_, reject) =>
      setTimeout(
        () =>
          reject(
            new Error(
              'The server is taking too long to respond. Please check your connection and try again in a minute. If you just signed up, check your email before trying again.'
            )
          ),
        AUTH_TIMEOUT_MS
      )
    ),
  ]);
}

export default function Login() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const [mode, setMode] = useState<AuthMode>('signin');

  // Form States
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [phone, setPhone] = useState(''); // 10 digits starting with 9 (following +63)
  const [email, setEmail] = useState('');
  const [loginIdentifier, setLoginIdentifier] = useState(''); // Email for Sign In & Forgot Password
  const [signInPassword, setSignInPassword] = useState('');
  const [registerPassword, setRegisterPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [agreedToTerms, setAgreedToTerms] = useState(false);
  const [hasReviewedTerms, setHasReviewedTerms] = useState(false);
  const [isLegalModalOpen, setIsLegalModalOpen] = useState(false);
  const [legalModalTab, setLegalModalTab] = useState<'terms' | 'privacy'>('terms');

  const switchMode = (targetMode: AuthMode) => {
    setMode(targetMode);
    setSignInPassword('');
    setRegisterPassword('');
    setConfirmPassword('');
    setShowPassword(false);
    setShowConfirmPassword(false);
    setErrorMessage(null);
    setSuccessMessage(null);
    setRecoverySentTo(null);
    setTouched((prev) => ({
      ...prev,
      loginIdentifier: false,
      password: false,
      confirmPassword: false,
    }));
  };

  // Field Touched / Dirty States
  const [touched, setTouched] = useState({
    firstName: false,
    lastName: false,
    phone: false,
    email: false,
    loginIdentifier: false,
    password: false,
    confirmPassword: false,
  });

  // Visibility States
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  // Status & Feedback States
  const [loading, setLoading] = useState(false);
  // Cloudflare check (only when a site key is set): one token per request
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const captchaRef = useRef<TurnstileHandle>(null);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(readOAuthError);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  // Forgot password: the (masked) email the reset link went to, shown on its own "check your email" screen
  const [recoverySentTo, setRecoverySentTo] = useState<string | null>(null);
  const [verificationSent, setVerificationSent] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [isResending, setIsResending] = useState(false);

  // Helper to mask email for privacy (e.g. r***r@gmail.com)
  const maskEmail = (rawEmail: string) => {
    const parts = rawEmail.split('@');
    if (parts.length !== 2) return rawEmail;
    const name = parts[0];
    const domain = parts[1];
    if (name.length <= 2) return `${name[0]}*@${domain}`;
    return `${name[0]}${'*'.repeat(name.length - 2)}${name[name.length - 1]}@${domain}`;
  };

  // --- Strict & Realistic Validation Functions ---

  // 3. Philippine Mobile Number Validation (Strict 10 digits following +63: 9XXXXXXXXX)
  const validatePhone = (phoneStr: string): { isValid: boolean; error: string | null } => {
    const cleaned = phoneStr.replace(/\D/g, '');
    if (!cleaned) {
      return { isValid: false, error: 'Mobile number is required.' };
    }
    if (!cleaned.startsWith('9')) {
      return { isValid: false, error: 'Must start with 9 (e.g. 917...).' };
    }
    if (cleaned.length < 10) {
      return { isValid: false, error: `Incomplete: ${cleaned.length}/10 digits.` };
    }
    if (cleaned.length > 10) {
      return { isValid: false, error: 'Must be exactly 10 digits.' };
    }
    return { isValid: true, error: null };
  };

  // 5. Strict Password Criteria (Register Only)
  // The password can't contain the rider's own name or email
  const passwordOwner = useMemo(() => ({ names: [firstName, lastName], email }), [firstName, lastName, email]);
  const passwordCriteria = useMemo(() => passwordChecks(registerPassword, passwordOwner), [registerPassword, passwordOwner]);

  const passwordScore = useMemo(() => {
    return passwordCriteria.filter((c) => c.valid).length;
  }, [passwordCriteria]);

  const isPasswordValid = passwordScore === passwordCriteria.length;
  const isPasswordsMatch = confirmPassword.length > 0 && registerPassword === confirmPassword;

  // Real-time Errors for UI Display
  const firstNameValidation = useMemo(() => validateFirstName(firstName), [firstName]);
  const lastNameValidation = useMemo(() => validateLastName(lastName), [lastName]);
  const phoneValidation = useMemo(() => validatePhone(phone), [phone]);
  const emailValidation = useMemo(() => validateEmail(email, { newAccount: true }), [email]);
  // Sign-up said this email already has an account (shown under the Email field, not as a banner)
  const emailTaken = mode === 'register' && Boolean(errorMessage?.includes('already exists'));
  // Sign in: email or a verified PH mobile number. Password reset: email only.
  const loginPhoneDigits = mode === 'signin' && !loginIdentifier.includes('@') ? phMobileDigits(loginIdentifier) : null;
  const loginIdentifierValidation = useMemo(() => {
    if (mode === 'signin' && !loginIdentifier.includes('@')) {
      if (phMobileDigits(loginIdentifier)) return { isValid: true, error: null };
      if (/^[\d\s+()-]+$/.test(loginIdentifier.trim()) && loginIdentifier.trim()) {
        return { isValid: false, error: 'Enter your mobile number like 0917 123 4567.' };
      }
    }
    return validateEmail(loginIdentifier);
  }, [loginIdentifier, mode]);

  // Overall Form Validation for Register
  const isFormValid = useMemo(() => {
    if (mode !== 'register') return true;
    return (
      firstNameValidation.isValid &&
      lastNameValidation.isValid &&
      phoneValidation.isValid &&
      emailValidation.isValid &&
      isPasswordValid &&
      isPasswordsMatch &&
      agreedToTerms
    );
  }, [
    mode,
    firstNameValidation.isValid,
    lastNameValidation.isValid,
    phoneValidation.isValid,
    emailValidation.isValid,
    isPasswordValid,
    isPasswordsMatch,
    agreedToTerms
  ]);

  // Auth Sync Broadcast Channel
  useEffect(() => {
    const hash = window.location.hash;
    const authChannel = new BroadcastChannel('motocare_auth_sync');

    // A used or expired confirmation link also comes back with ?verified=true, but with an error:
    // then only the error is shown, not "confirmed"
    if (readUrlAuthError()) {
      window.history.replaceState(null, '', '/login');
    } else if (
      searchParams.get('verified') === 'true' ||
      hash.includes('type=signup') ||
      hash.includes('type=email_verification')
    ) {
      supabase.auth.signOut().then(() => {
        setSuccessMessage('Email confirmed. You can sign in now.');
        setMode('signin');
        // Fresh sign-in form: no red fields before the rider has typed anything
        setTouched((prev) => ({ ...prev, loginIdentifier: false, password: false }));
        authChannel.postMessage({ action: 'EMAIL_VERIFIED_SUCCESS' });
        window.history.replaceState(null, '', '/login');
      });
    }

    authChannel.onmessage = (event) => {
      if (event.data?.action === 'EMAIL_VERIFIED_SUCCESS') {
        setVerificationSent(false);
        setMode('signin');
        setSuccessMessage('Email confirmed. You can sign in now.');
      } else if (event.data?.action === 'PASSWORD_RESET_SUCCESS') {
        setMode('signin');
        setErrorMessage(null);
        setSuccessMessage('Password changed. Sign in with your new password.');
      }
    };

    return () => {
      authChannel.close();
    };
  }, [searchParams]);

  // Auto-redirect if user already has an active authenticated session
  useEffect(() => {
    let isMounted = true;
    const checkActiveSession = async () => {
      // Don't auto-redirect if user is verifying email or resetting password
      const hash = window.location.hash;
      if (
        searchParams.get('verified') === 'true' ||
        hash.includes('type=signup') ||
        hash.includes('type=email_verification') ||
        hash.includes('type=recovery')
      ) {
        return;
      }

      try {
        // Only a verified customer login skips this page; deleted logins and
        // admin/staff accounts are signed out and stay on the customer login.
        const result = await verifyCustomerSession();
        if (result.status === 'customer' && isMounted) {
          navigate('/dashboard', { replace: true });
        } else if (result.status === 'workshop' && isMounted && searchParams.get('oauth') === 'google') {
          // Came back from Google with an admin/staff email
          setErrorMessage(GOOGLE_SIGN_IN_FAILED_MESSAGE);
        }
      } catch (err) {
        console.error('Session check on login error:', err);
      }
    };

    checkActiveSession();
    return () => {
      isMounted = false;
    };
  }, [navigate, searchParams]);

  // Resend cooldown timer
  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setInterval(() => {
      setResendCooldown((prev) => prev - 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [resendCooldown]);

  // Google sign-in: also creates the customer account on first use (profile trigger in 01_profiles.sql).
  // Comes back to this page, where the session check above sends customers to the dashboard.
  const handleGoogleSignIn = async () => {
    if (googleLoading || loading) return;
    setErrorMessage(null);
    setSuccessMessage(null);
    setGoogleLoading(true);
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: `${window.location.origin}/login?oauth=google`,
        queryParams: { prompt: 'select_account' },
      },
    });
    if (error) {
      setGoogleLoading(false);
      setErrorMessage(`Google sign-in failed: ${error.message}`);
    }
  };

  // Google button on this page (no redirect): Google gives an ID token, Supabase signs in with it.
  // New Google users get a customer account the same way (profile trigger in 01_profiles.sql).
  const handleGoogleCredential = async (idToken: string, rawNonce: string) => {
    if (googleLoading || loading) return;
    setErrorMessage(null);
    setSuccessMessage(null);
    setGoogleLoading(true);
    try {
      // CAPTCHA is on in Supabase, and this request counts as a sign-in
      const captcha = await getCaptchaToken('google');
      const { error } = await withAuthTimeout(
        supabase.auth.signInWithIdToken({
          provider: 'google',
          token: idToken,
          nonce: rawNonce,
          options: captcha ? { captchaToken: captcha } : undefined,
        })
      );
      if (error) throw error;

      const result = await verifyCustomerSession();
      if (result.status === 'customer') {
        navigate('/dashboard', { replace: true });
        return;
      }
      // Admin/staff email (already signed out again) or a login that didn't stick
      setErrorMessage(GOOGLE_SIGN_IN_FAILED_MESSAGE);
    } catch (err) {
      console.error('Google sign-in error:', err);
      const message = err instanceof Error ? err.message : '';
      setErrorMessage(message ? `Google sign-in failed: ${message}` : GOOGLE_SIGN_IN_FAILED_MESSAGE);
    }
    setGoogleLoading(false);
  };

  const checkUserRoleAndRedirect = async (userId: string) => {
    const { data: profile } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', userId)
      .maybeSingle();

    // Admin/staff accounts are never routed from the customer login into the workshop console
    const role = profile?.role?.toLowerCase();
    if (role === 'admin' || role === 'staff') {
      await supabase.auth.signOut({ scope: 'local' });
      throw new Error(WRONG_CREDENTIALS_MESSAGE);
    }
    navigate('/dashboard', { replace: true });
  };

  const handleResendVerification = async () => {
    if (resendCooldown > 0 || isResending) return;
    setIsResending(true);
    setErrorMessage(null);

    try {
      const { error } = await withAuthTimeout(supabase.auth.resend({
        type: 'signup',
        email: email.trim().toLowerCase(),
        options: {
          emailRedirectTo: getAuthRedirectUrl('/login?verified=true'),
        },
      }));

      if (error) throw error;
      setResendCooldown(60);
      setSuccessMessage('Verification link resent! Please check your email.');
    } catch (err: unknown) {
      setErrorMessage((err instanceof Error && err.message) || 'Failed to resend verification link. Please wait a moment.');
    } finally {
      setIsResending(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    // Sign in and forgot password: show what is missing first, before the security check is used up
    if (mode !== 'register' && (!loginIdentifierValidation.isValid || (mode === 'signin' && !signInPassword))) {
      setTouched((prev) => ({ ...prev, loginIdentifier: true, password: true }));
      setErrorMessage(null);
      setSuccessMessage(null);
      return;
    }

    // Register: every required field is checked first. Missing or wrong ones turn red with their
    // own message, the first one gets the cursor, and nothing is sent.
    if (mode === 'register') {
      const firstBad = [
        ['register-first-name', !firstNameValidation.isValid],
        ['register-last-name', !lastNameValidation.isValid],
        ['register-phone', !phoneValidation.isValid],
        ['register-email', !emailValidation.isValid],
        ['auth-password', !isPasswordValid],
        ['auth-confirm-password', !confirmPassword || registerPassword !== confirmPassword],
      ].find(([, bad]) => bad)?.[0] as string | undefined;
      if (firstBad) {
        setTouched({ firstName: true, lastName: true, phone: true, email: true, loginIdentifier: true, password: true, confirmPassword: true });
        setErrorMessage(null);
        setSuccessMessage(null);
        const el = document.getElementById(firstBad);
        el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el?.focus({ preventScroll: true });
        return;
      }
    }

    if (CAPTCHA_ENABLED && !captchaToken) {
      setErrorMessage('Please finish the security check above the button.');
      return;
    }
    const tokenForRequest = captchaToken ?? undefined;
    setLoading(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    // Mark fields touched
    setTouched({
      firstName: true,
      lastName: true,
      phone: true,
      email: true,
      loginIdentifier: true,
      password: true,
      confirmPassword: true,
    });

    try {
      if (mode === 'register') {
        if (!firstNameValidation.isValid) {
          throw new Error(firstNameValidation.error || 'Please enter a valid first name.');
        }

        if (!lastNameValidation.isValid) {
          throw new Error(lastNameValidation.error || 'Please enter a valid last name.');
        }

        if (!phoneValidation.isValid) {
          throw new Error(phoneValidation.error || 'Please enter a valid 10-digit mobile number.');
        }

        if (!emailValidation.isValid) {
          throw new Error(emailValidation.error || 'Please enter a valid email address.');
        }

        if (!isPasswordValid) {
          throw new Error('Password does not meet all security requirements.');
        }

        if (registerPassword !== confirmPassword) {
          throw new Error('Passwords do not match. Please verify your password confirmation.');
        }

        if (!agreedToTerms) {
          setIsLegalModalOpen(true);
          throw new Error('Please review and agree to the Terms of Service and Privacy Policy before creating an account.');
        }

        const clean10Phone = phone.replace(/\D/g, '').slice(0, 10);
        const canonicalPhone = `+63${clean10Phone}`;
        const cleanEmail = email.trim().toLowerCase();
        const fullName = `${tidyName(firstName)} ${tidyName(lastName)}`;

        // Create Account via Supabase (with the Cloudflare check when it is set up)
        const { data: signUpData, error: signUpError } = await withAuthTimeout(supabase.auth.signUp({
          email: cleanEmail,
          password: registerPassword,
          options: {
            captchaToken: tokenForRequest,
            data: {
              first_name: tidyName(firstName),
              last_name: tidyName(lastName),
              full_name: fullName,
              phone_number: canonicalPhone,
              // They ticked "I agree" above; the database saves when (migration 19)
              terms_version: TERMS_VERSION,
            },
            emailRedirectTo: getAuthRedirectUrl('/login?verified=true'),
          },
        }));

        if (signUpError) {
          const msg = signUpError.message.toLowerCase();
          if (msg.includes('already registered') || msg.includes('already in use')) {
            throw new Error('An account with this email already exists. Please sign in instead.');
          }
          if (msg.includes('rate limit')) {
            throw new Error('Too many registration attempts. Please wait a few moments before trying again.');
          }
          throw signUpError;
        }

        // With email confirmation ON, Supabase answers an existing email with a user that has no identities
        if (signUpData.user && signUpData.user.identities?.length === 0) {
          throw new Error('An account with this email already exists. Please sign in instead.');
        }

        // Direct session handling (if email confirmation is turned off in Supabase)
        if (signUpData.session && signUpData.user) {
          try {
            await supabase.from('profiles').upsert(
              {
                id: signUpData.user.id,
                full_name: fullName,
                phone_number: canonicalPhone,
                role: 'customer',
                terms_accepted_at: new Date().toISOString(),
                terms_version: TERMS_VERSION,
              },
              { onConflict: 'id' }
            );
          } catch (profileErr) {
            console.warn('Profile sync fallback:', profileErr);
          }

          setSuccessMessage('Account created successfully! Redirecting to your dashboard...');
          setTimeout(() => {
            navigate('/dashboard', { replace: true });
          }, 800);
          return;
        }

        // Email confirmation screen
        setVerificationSent(true);
        setResendCooldown(60);

      } else if (mode === 'signin') {
        // A verified mobile number works as well as the email (migration 29)
        const { data: authData, error: authError } = await withAuthTimeout(
          supabase.auth.signInWithPassword(
            loginPhoneDigits
              ? { phone: `+63${loginPhoneDigits}`, password: signInPassword, options: { captchaToken: tokenForRequest } }
              : {
                  email: loginIdentifier.trim().toLowerCase(),
                  password: signInPassword,
                  options: { captchaToken: tokenForRequest },
                }
          )
        );

        if (authError) {
          const msg = authError.message.toLowerCase();
          if (msg.includes('invalid login credentials')) {
            throw new Error(
              loginPhoneDigits
                ? 'Wrong mobile number or password. Signing in with a number works only after it was verified with a text code. You can always use your email.'
                : WRONG_CREDENTIALS_MESSAGE
            );
          }
          if (msg.includes('phone') && (msg.includes('disabled') || msg.includes('not enabled'))) {
            throw new Error('Signing in with a mobile number is not available yet. Please use your email.');
          }
          if (msg.includes('email not confirmed')) {
            throw new Error('Please confirm your email address first before signing in.');
          }
          throw authError;
        }

        if (authData.user) {
          await checkUserRoleAndRedirect(authData.user.id);
        }

      } else if (mode === 'forgot_password') {
        const recoveryEmail = loginIdentifier.trim().toLowerCase();

        const { error } = await withAuthTimeout(supabase.auth.resetPasswordForEmail(recoveryEmail, {
          redirectTo: getAuthRedirectUrl('/reset-password'),
          captchaToken: tokenForRequest,
        }));

        if (error) throw error;
        setRecoverySentTo(maskEmail(recoveryEmail));
      }
    } catch (err: unknown) {
      setErrorMessage((err instanceof Error && err.message) || 'An unexpected authentication error occurred.');
    } finally {
      setLoading(false);
      // The token was used up: get a fresh check for the next try
      captchaRef.current?.reset();
    }
  };

  return (
    <div className="relative min-h-screen bg-white text-slate-900 flex flex-col overflow-hidden selection:bg-orange-500 selection:text-white">
      {/* Decorative shapes (same family as the landing page) */}
      <motion.div
        aria-hidden="true"
        className="hidden sm:block pointer-events-none absolute -left-8 sm:left-[6%] bottom-6 sm:bottom-12 w-24 h-12 sm:w-32 sm:h-16 rounded-t-full border-[16px] sm:border-[22px] border-b-0 border-orange-500"
        initial={{ opacity: 0, y: 30 }}
        animate={{ opacity: 1, y: 0, rotate: [0, -8, 0] }}
        transition={{ opacity: { duration: 0.8, delay: 0.3 }, y: { duration: 0.8, delay: 0.3 }, rotate: { duration: 6, repeat: Infinity, ease: 'easeInOut' } }}
      />
      <motion.div
        aria-hidden="true"
        className="hidden sm:flex pointer-events-none absolute -right-4 sm:right-[7%] top-24 sm:top-32 flex-col gap-2"
        initial={{ opacity: 0, y: -20 }}
        animate={{ opacity: 1, y: 0, x: [0, -8, 0] }}
        transition={{ opacity: { duration: 0.8, delay: 0.4 }, y: { duration: 0.8, delay: 0.4 }, x: { duration: 7, repeat: Infinity, ease: 'easeInOut' } }}
      >
        <div className="w-10 h-10 sm:w-14 sm:h-14 rounded-tl-full bg-orange-200" />
        <div className="w-10 h-10 sm:w-14 sm:h-14 rounded-bl-full bg-amber-200" />
      </motion.div>

      {/* Top bar */}
      <header className="relative z-10 max-w-6xl w-full mx-auto px-4 sm:px-6 h-16 sm:h-20 flex items-center justify-between">
        <Link to="/" className="group" aria-label="MotoCare home">
          <MotoCareLogo className="h-11 sm:h-14 w-auto text-slate-900 transition-transform group-hover:scale-[1.03]" />
        </Link>
        {/* One back button: on Forgot password it goes back to sign in, otherwise home */}
        {mode === 'forgot_password' ? (
          <button
            type="button"
            onClick={() => switchMode('signin')}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50 transition cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to sign in</span>
          </button>
        ) : (
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50 transition"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Home</span>
          </Link>
        )}
      </header>

      <main className="relative z-10 flex-1 flex flex-col items-center justify-center px-4 sm:px-6 pb-12 pt-4">
      <motion.div
        initial={{ opacity: 0, y: 24, filter: 'blur(8px)' }}
        animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
        transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
        className="max-w-md w-full bg-white border border-slate-200/80 rounded-[1.75rem] sm:rounded-[2rem] p-6 sm:p-8 shadow-xl shadow-slate-900/[0.04]"
      >

        {/* Verification Sent Screen */}
        {verificationSent ? (
          <div className="text-center py-4 space-y-4">
            <div className="w-14 h-14 bg-orange-50 text-orange-600 border border-orange-200/80 rounded-full flex items-center justify-center mx-auto shadow-2xs animate-pulse">
              <Mail className="w-7 h-7" />
            </div>
            <h2 className="text-xl font-bold text-slate-900">Verify Your Email</h2>
            <p className="text-slate-600 text-sm leading-relaxed">
              We sent an account confirmation link to: <br />
              <span className="text-orange-600 font-semibold break-all">{email}</span>
            </p>
            <p className="text-slate-500 text-xs">
              Click the link in your email to activate your rider account. Once verified, you can sign in with your email immediately.
            </p>

            {/* Resend Action */}
            <div className="pt-2">
              <button
                type="button"
                onClick={handleResendVerification}
                disabled={resendCooldown > 0 || isResending}
                className="text-xs font-semibold text-orange-600 hover:text-orange-700 disabled:text-slate-400 flex items-center justify-center gap-1.5 mx-auto transition cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isResending ? 'animate-spin' : ''}`} />
                {resendCooldown > 0 ? `Resend email in ${resendCooldown}s` : 'Resend verification email'}
              </button>
            </div>

            <button
              onClick={() => {
                setVerificationSent(false);
                switchMode('signin');
              }}
              className="mt-4 w-full bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold py-2.5 rounded-full text-xs sm:text-sm transition cursor-pointer"
            >
              Back to Sign In
            </button>
          </div>
        ) : mode === 'forgot_password' && recoverySentTo ? (
          /* Forgot password: link sent */
          <div className="text-center py-2">
            <div className="w-14 h-14 bg-orange-50 text-orange-600 rounded-full flex items-center justify-center mx-auto">
              <Mail className="w-7 h-7" />
            </div>
            <h2 className="mt-4 text-2xl font-extrabold tracking-[-0.02em] text-slate-900">Check your email</h2>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">
              If <span className="font-semibold text-slate-900 break-all">{recoverySentTo}</span> has a MotoCare account, we sent it
              a link to choose a new password.
            </p>
            <p className="mt-2 text-xs text-slate-500">Not in your inbox? Check Spam or Promotions. The link works once.</p>
            <div className="mt-6 flex flex-col gap-2">
              <button
                type="button"
                onClick={() => switchMode('signin')}
                className="w-full bg-orange-500 hover:bg-orange-600 text-white font-semibold py-3 rounded-full transition shadow-sm shadow-orange-500/20 active:scale-[0.98] cursor-pointer"
              >
                Back to sign in
              </button>
              <button
                type="button"
                onClick={() => setRecoverySentTo(null)}
                className="w-full border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold py-3 rounded-full transition cursor-pointer"
              >
                Use a different email
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Header Titles */}
            <div className="text-center mb-6">
              {mode === 'forgot_password' ? (
                <div>
                  <span className="inline-flex items-center px-3.5 py-1 rounded-full text-xs font-medium bg-orange-100/70 text-orange-700">
                    Forgot password
                  </span>
                  <h2 className="mt-3 text-3xl sm:text-4xl font-extrabold tracking-[-0.03em] text-slate-900">
                    Reset <span className="text-orange-500">password</span>
                  </h2>
                  <p className="text-slate-500 text-sm mt-2">
                    Enter the email you signed up with. We'll send you a link to choose a new password.
                  </p>
                </div>
              ) : (
                <div>
                  <span className="inline-flex items-center px-3.5 py-1 rounded-full text-xs font-medium bg-orange-100/70 text-orange-700">
                    {mode === 'register' ? 'New Rider' : 'Rider Portal'}
                  </span>
                  <h2 className="mt-3 text-3xl sm:text-4xl font-extrabold tracking-[-0.03em] text-slate-900">
                    {mode === 'register' ? (
                      <>Create your <span className="text-orange-500">account</span></>
                    ) : (
                      <>Welcome <span className="text-orange-500">back</span></>
                    )}
                  </h2>
                  <p className="text-slate-500 text-sm mt-2">
                    {mode === 'register'
                      ? 'Register your profile to book motorcycle services & track repairs'
                      : 'Sign in to access your MotoCare portal'}
                  </p>
                </div>
              )}
            </div>

            {/* Success Alert */}
            {successMessage && (
              <p role="status" className="mb-4 flex items-center justify-center gap-1.5 text-sm text-slate-700 animate-in fade-in">
                <Check className="w-4 h-4 text-orange-500 shrink-0" />
                {successMessage}
              </p>
            )}

            {/* Error Alert */}
            {errorMessage && !errorMessage.includes('already exists') && (
              <div role="alert" className="mb-4 p-3 bg-rose-50 border border-rose-200 rounded-xl flex items-start gap-2 text-rose-700 text-xs font-medium animate-in fade-in">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span className="flex-1">{errorMessage}</span>
              </div>
            )}

            {/* Form */}
            <form onSubmit={handleSubmit} className="space-y-3.5 text-sm" noValidate>
              
              {/* REGISTER ONLY: Name Fields */}
              {mode === 'register' && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {/* First Name */}
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        First Name <span className="text-rose-500">*</span>
                      </label>
                      <input
                        id="register-first-name"
                        type="text"
                        value={firstName}
                        autoComplete="given-name"
                        onBlur={() => {
                          setFirstName(tidyName(firstName));
                          setTouched((p) => ({ ...p, firstName: true }));
                        }}
                        onChange={(e) => setFirstName(toNameInput(e.target.value))}
                        placeholder=""
                        className={`w-full bg-slate-50 border rounded-xl px-3.5 py-2.5 text-slate-900 focus:outline-none focus:bg-white text-xs sm:text-sm transition ${
                          touched.firstName && !firstNameValidation.isValid
                            ? 'border-rose-300 bg-rose-50/20 focus:border-rose-500 focus:ring-4 focus:ring-rose-500/10'
                            : 'border-slate-200 focus:border-orange-500 focus:ring-4 focus:ring-orange-500/10'
                        }`}
                      />
                      {touched.firstName && !firstNameValidation.isValid && (
                        <FieldNote tone="error">{firstNameValidation.error}</FieldNote>
                      )}
                    </div>

                    {/* Last Name */}
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Last Name <span className="text-rose-500">*</span>
                      </label>
                      <input
                        id="register-last-name"
                        type="text"
                        value={lastName}
                        autoComplete="family-name"
                        onBlur={() => {
                          setLastName(tidyName(lastName));
                          setTouched((p) => ({ ...p, lastName: true }));
                        }}
                        onChange={(e) => setLastName(toNameInput(e.target.value))}
                        placeholder=""
                        className={`w-full bg-slate-50 border rounded-xl px-3.5 py-2.5 text-slate-900 focus:outline-none focus:bg-white text-xs sm:text-sm transition ${
                          touched.lastName && !lastNameValidation.isValid
                            ? 'border-rose-300 bg-rose-50/20 focus:border-rose-500 focus:ring-4 focus:ring-rose-500/10'
                            : 'border-slate-200 focus:border-orange-500 focus:ring-4 focus:ring-orange-500/10'
                        }`}
                      />
                      {touched.lastName && !lastNameValidation.isValid && (
                        <FieldNote tone="error">{lastNameValidation.error}</FieldNote>
                      )}
                    </div>
                  </div>

                  {/* Philippine Mobile Number (Register: Integrated +63 Badge, 10 Digits) */}
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Mobile Number <span className="text-rose-500">*</span>
                    </label>
                    <div
                      className={`flex items-center bg-slate-50 border rounded-xl overflow-hidden focus-within:bg-white transition ${
                        touched.phone && !phoneValidation.isValid
                          ? 'border-rose-300 bg-rose-50/20 focus-within:border-rose-500 focus-within:ring-4 focus-within:ring-rose-500/10'
                          : 'border-slate-200 focus-within:border-orange-500 focus-within:ring-4 focus-within:ring-orange-500/10'
                      }`}
                    >
                      {/* Integrated +63 Badge */}
                      <div className="flex items-center gap-1 px-3 py-2.5 bg-slate-100/90 border-r border-slate-200 text-slate-700 font-semibold text-xs sm:text-sm select-none shrink-0">
                        <span>+63</span>
                      </div>
                      <input
                        id="register-phone"
                        type="tel"
                        value={phone}
                        onBlur={() => setTouched((p) => ({ ...p, phone: true }))}
                        onChange={(e) => {
                          let val = e.target.value.replace(/\D/g, '');
                          // If user types leading 0, automatically strip it so it starts with 9
                          if (val.startsWith('0')) {
                            val = val.slice(1);
                          }
                          setPhone(val.slice(0, 10));
                        }}
                        placeholder=""
                        maxLength={10}
                        className="w-full bg-transparent px-3 py-3 text-slate-900 focus:outline-none text-xs sm:text-sm font-mono tracking-wider"
                      />
                    </div>
                    {touched.phone && !phoneValidation.isValid ? (
                      <FieldNote tone="error">{phoneValidation.error}</FieldNote>
                    ) : (
                      <p className="text-[11px] text-slate-400 mt-1">
                        10 digits starting with 9 (e.g. 9171234567)
                      </p>
                    )}
                  </div>

                  {/* Email Address (Register): any real inbox; no misspelled gmail/yahoo or throwaway inboxes (validateEmail) */}
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Email Address <span className="text-rose-500">*</span>
                    </label>
                    <div className="relative">
                      <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                        <Mail className="w-3.5 h-3.5" />
                      </div>
                      <input
                        id="register-email"
                        type="email"
                        autoComplete="email"
                        maxLength={EMAIL_MAX_LENGTH}
                        value={email}
                        onBlur={() => setTouched((p) => ({ ...p, email: true }))}
                        onChange={(e) => {
                          setEmail(e.target.value);
                          if (emailTaken) setErrorMessage(null);
                        }}
                        placeholder=""
                        className={`w-full bg-slate-50 border rounded-xl pl-9 pr-3.5 py-2.5 text-slate-900 focus:outline-none focus:bg-white text-xs sm:text-sm transition ${
                          (touched.email && !emailValidation.isValid) || emailTaken
                            ? 'border-rose-300 bg-rose-50/20 focus:border-rose-500 focus:ring-4 focus:ring-rose-500/10'
                            : 'border-slate-200 focus:border-orange-500 focus:ring-4 focus:ring-orange-500/10'
                        }`}
                      />
                    </div>
                    {touched.email && !emailValidation.isValid && (
                      <FieldNote tone="error">
                        {emailValidation.suggestion ? (
                          <span>
                            {emailValidation.error}{' '}
                            <button
                              type="button"
                              onClick={() => setEmail(emailValidation.suggestion ?? '')}
                              className="font-semibold text-orange-600 hover:text-orange-700 hover:underline cursor-pointer"
                            >
                              Use it
                            </button>
                          </span>
                        ) : (
                          emailValidation.error
                        )}
                      </FieldNote>
                    )}
                    {touched.email && emailValidation.isValid && emailValidation.warning && (
                      <p className="mt-1.5 text-xs text-amber-700">
                        {emailValidation.warning}{' '}
                        <button
                          type="button"
                          onClick={() => setEmail(emailValidation.suggestion ?? '')}
                          className="font-semibold text-orange-600 hover:text-orange-700 hover:underline cursor-pointer"
                        >
                          Use it
                        </button>
                      </p>
                    )}
                    {/* Already signed up: say so right under the field, with a way to sign in */}
                    {emailValidation.isValid && emailTaken && (
                      <FieldNote tone="error"><span>
                          This email already has an account.{' '}
                          <button
                            type="button"
                            onClick={() => {
                              const existing = email.trim().toLowerCase();
                              switchMode('signin');
                              setLoginIdentifier(existing);
                            }}
                            className="font-semibold text-orange-600 hover:text-orange-700 hover:underline cursor-pointer"
                          >
                            Sign in
                          </button>
                        </span></FieldNote>
                    )}
                  </div>
                </>
              )}

              {/* SIGN IN & FORGOT PASSWORD: Email OR 10-Digit Mobile Number (Neutral Slate Styling) */}
              {mode !== 'register' && (
                <div>
                  <label htmlFor="login-identifier" className="block text-xs font-semibold text-slate-700 mb-1">
                    {mode === 'signin' ? 'Email or mobile number' : 'Email Address'} <span className="text-rose-500">*</span>
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                      <Mail className="w-3.5 h-3.5" />
                    </div>
                    <input
                      id="login-identifier"
                      type={mode === 'signin' ? 'text' : 'email'}
                      autoComplete={mode === 'signin' ? 'username' : 'email'}
                      value={loginIdentifier}
                      maxLength={EMAIL_MAX_LENGTH}
                      aria-invalid={touched.loginIdentifier && !loginIdentifierValidation.isValid}
                      onBlur={() => setTouched((p) => ({ ...p, loginIdentifier: true }))}
                      onChange={(e) => {
                        setLoginIdentifier(e.target.value);
                        setErrorMessage(null);
                      }}
                      placeholder=""
                      className={`w-full bg-slate-50 border rounded-xl pl-9 pr-3.5 py-2.5 text-slate-900 focus:outline-none focus:bg-white text-xs sm:text-sm transition ${
                        touched.loginIdentifier && !loginIdentifierValidation.isValid
                          ? 'border-rose-300 bg-rose-50/20 focus:border-rose-500 focus:ring-4 focus:ring-rose-500/10'
                          : 'border-slate-200 focus:border-orange-500 focus:ring-4 focus:ring-orange-500/10'
                      }`}
                    />
                  </div>
                  {touched.loginIdentifier && !loginIdentifierValidation.isValid && (
                    <FieldNote tone="error">
                        {loginIdentifierValidation.suggestion ? (
                          <span>
                            {loginIdentifierValidation.error}{' '}
                            <button
                              type="button"
                              onClick={() => setLoginIdentifier(loginIdentifierValidation.suggestion ?? '')}
                              className="font-semibold text-orange-600 hover:text-orange-700 hover:underline cursor-pointer"
                            >
                              Use it
                            </button>
                          </span>
                        ) : (
                          loginIdentifierValidation.error
                        )}
                  {touched.loginIdentifier && loginIdentifierValidation.isValid && loginIdentifierValidation.warning && (
                    <p className="mt-1.5 text-xs text-amber-700">
                      {loginIdentifierValidation.warning}{' '}
                      <button
                        type="button"
                        onClick={() => setLoginIdentifier(loginIdentifierValidation.suggestion ?? '')}
                        className="font-semibold text-orange-600 hover:text-orange-700 hover:underline cursor-pointer"
                      >
                        Use it
                      </button>
                    </p>
                  )}
                      </FieldNote>
                  )}
                </div>
              )}

              {/* Password Field (Sign In & Register) */}
              {mode !== 'forgot_password' && (
                <div>
                  <div className="flex justify-between items-center mb-1">
                    <label className="text-xs font-semibold text-slate-700">
                      Password <span className="text-rose-500">*</span>
                    </label>
                    {mode === 'signin' && (
                      <button
                        type="button"
                        onClick={() => switchMode('forgot_password')}
                        className="text-[11px] text-orange-600 hover:text-orange-700 font-semibold hover:underline cursor-pointer"
                      >
                        Forgot password?
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <input
                      id="auth-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                      value={mode === 'register' ? registerPassword : signInPassword}
                      aria-invalid={mode === 'signin' && touched.password && !signInPassword}
                      onBlur={() => setTouched((p) => ({ ...p, password: true }))}
                      onChange={(e) => {
                        if (mode === 'register') {
                          setRegisterPassword(e.target.value);
                        } else {
                          setSignInPassword(e.target.value);
                          setErrorMessage(null);
                        }
                      }}
                      placeholder=""
                      className={`w-full bg-slate-50 border rounded-xl pl-3.5 pr-10 py-2.5 text-slate-900 focus:outline-none focus:bg-white text-xs sm:text-sm transition ${
                        touched.password && (mode === 'register' ? !isPasswordValid : !signInPassword)
                          ? 'border-rose-300 bg-rose-50/20 focus:border-rose-500 focus:ring-4 focus:ring-rose-500/10'
                          : 'border-slate-200 focus:border-orange-500 focus:ring-4 focus:ring-orange-500/10'
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer p-1"
                      tabIndex={-1}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  {touched.password && (mode === 'register' ? !registerPassword : !signInPassword) && (
                    <FieldNote tone="error">Password is required.</FieldNote>
                  )}

                  {mode === 'register' && <PasswordHint password={registerPassword} owner={passwordOwner} />}
                </div>
              )}

              {/* Confirm Password (Register Only) */}
              {mode === 'register' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Confirm Password <span className="text-rose-500">*</span>
                  </label>
                  <div className="relative">
                    <input
                      id="auth-confirm-password"
                      type={showConfirmPassword ? 'text' : 'password'}
                      value={confirmPassword}
                      onBlur={() => setTouched((p) => ({ ...p, confirmPassword: true }))}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder=""
                      className={`w-full bg-slate-50 border rounded-xl pl-3.5 pr-10 py-2.5 text-slate-900 focus:outline-none focus:bg-white text-xs sm:text-sm transition ${
                        touched.confirmPassword && (!confirmPassword || !isPasswordsMatch)
                          ? 'border-rose-300 bg-rose-50/20 focus:border-rose-500 focus:ring-4 focus:ring-rose-500/10'
                          : 'border-slate-200 focus:border-orange-500 focus:ring-4 focus:ring-orange-500/10'
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer p-1"
                      tabIndex={-1}
                    >
                      {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  {touched.confirmPassword && !confirmPassword && (
                    <FieldNote tone="error">Type your password again.</FieldNote>
                  )}
                  {confirmPassword.length > 0 && !isPasswordsMatch && (
                    <FieldNote tone="error">Passwords do not match.</FieldNote>
                  )}
                  {confirmPassword.length > 0 && isPasswordsMatch && (
                    <FieldNote tone="ok">Passwords match</FieldNote>
                  )}
                </div>
              )}

              {/* Terms of Service & Privacy Policy Agreement (Register Only) */}
              {mode === 'register' && (
                <div className="pt-1">
                  <label 
                    className="flex items-start gap-2.5 text-xs text-slate-600 cursor-pointer select-none"
                    onClick={(e) => {
                      if (!hasReviewedTerms) {
                        e.preventDefault();
                        setLegalModalTab('terms');
                        setIsLegalModalOpen(true);
                      }
                    }}
                  >
                    <Checkbox
                      checked={agreedToTerms}
                      onChange={(e) => {
                        if (!hasReviewedTerms) {
                          e.preventDefault();
                          setLegalModalTab('terms');
                          setIsLegalModalOpen(true);
                          return;
                        }
                        setAgreedToTerms(e.target.checked);
                      }}
                      className="mt-0.5"
                    />
                    <span className="leading-relaxed">
                      I agree to the{' '}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setLegalModalTab('terms');
                          setIsLegalModalOpen(true);
                        }}
                        className="font-semibold text-slate-900 hover:text-orange-600 hover:underline cursor-pointer"
                      >
                        MotoCare Terms of Service
                      </button>{' '}
                      and{' '}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setLegalModalTab('privacy');
                          setIsLegalModalOpen(true);
                        }}
                        className="font-semibold text-slate-900 hover:text-orange-600 hover:underline cursor-pointer"
                      >
                        Privacy Policy
                      </button>
                      .
                    </span>
                  </label>
                </div>
              )}

              {/* Cloudflare security check (shows only when a site key is set) */}
              <TurnstileWidget
                key={mode}
                ref={captchaRef}
                action={mode === 'register' ? 'signup' : mode === 'forgot_password' ? 'password_reset' : 'login'}
                onToken={setCaptchaToken}
                className="pt-1"
              />

              {/* Submit Button */}
              <button
                type="submit"
                disabled={loading || (mode === 'register' && !isFormValid) || (CAPTCHA_ENABLED && !captchaToken)}
                className="w-full mt-2 bg-orange-500 hover:bg-orange-600 disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold py-3 rounded-full transition flex items-center justify-center gap-2 shadow-sm shadow-orange-500/20 active:scale-[0.98] cursor-pointer"
              >
                {loading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : mode === 'register' ? (
                  <>
                    <UserPlus className="w-4 h-4" /> Create Account
                  </>
                ) : mode === 'forgot_password' ? (
                  'Send reset link'
                ) : (
                  <>
                    <LogIn className="w-4 h-4" /> Sign In
                  </>
                )}
              </button>
            </form>

            {/* Google sign-in / sign-up */}
            {mode !== 'forgot_password' && (
              <div className="mt-4 space-y-3">
                <div className="flex items-center gap-3 text-xs text-slate-400">
                  <span className="h-px flex-1 bg-slate-200" />
                  or
                  <span className="h-px flex-1 bg-slate-200" />
                </div>
                <GoogleSignInButton
                  onCredential={handleGoogleCredential}
                  busy={googleLoading || loading}
                  fallback={
                    <button
                      type="button"
                      onClick={handleGoogleSignIn}
                      disabled={googleLoading || loading}
                      className="w-full bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-60 disabled:cursor-not-allowed text-slate-800 font-semibold py-3 rounded-full transition flex items-center justify-center gap-2.5 active:scale-[0.98] cursor-pointer"
                    >
                      {googleLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <GoogleIcon className="w-5 h-5" />}
                      Continue with Google
                    </button>
                  }
                />
                {mode === 'register' && (
                  <p className="text-[11px] text-slate-400 text-center leading-relaxed">
                    By continuing with Google, you agree to the{' '}
                    <button
                      type="button"
                      onClick={() => {
                        setLegalModalTab('terms');
                        setIsLegalModalOpen(true);
                      }}
                      className="text-orange-600 font-semibold hover:underline cursor-pointer"
                    >
                      Terms
                    </button>{' '}
                    and{' '}
                    <button
                      type="button"
                      onClick={() => {
                        setLegalModalTab('privacy');
                        setIsLegalModalOpen(true);
                      }}
                      className="text-orange-600 font-semibold hover:underline cursor-pointer"
                    >
                      Privacy Policy
                    </button>
                    .
                  </p>
                )}
              </div>
            )}

            {/* Bottom Switcher */}
            {mode !== 'forgot_password' && (
              <div className="mt-6 text-center text-xs text-slate-500 border-t border-slate-200/80 pt-4">
                {mode === 'register' ? (
                  <>
                    Already have an account?{' '}
                    <button
                      type="button"
                      onClick={() => switchMode('signin')}
                      className="text-orange-600 font-bold hover:underline ml-1 cursor-pointer inline-block py-2"
                    >
                      Sign In
                    </button>
                  </>
                ) : (
                  <>
                    Don't have an account yet?{' '}
                    <button
                      type="button"
                      onClick={() => switchMode('register')}
                      className="text-orange-600 font-bold hover:underline ml-1 cursor-pointer inline-block py-2"
                    >
                      Create Account
                    </button>
                  </>
                )}
              </div>
            )}
          </>
        )}
      </motion.div>

      <motion.p
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.6, delay: 0.4 }}
        className="mt-6 px-4 text-xs sm:text-sm text-slate-500 text-center text-balance"
      >
        Book online · Track every repair stage · Pay cash at the counter
      </motion.p>
      </main>

      {/* Philippine Law Compliant Terms of Service & Privacy Policy Modal */}
      <LegalTermsModal
        isOpen={isLegalModalOpen}
        onClose={() => setIsLegalModalOpen(false)}
        initialTab={legalModalTab}
        hasAgreed={agreedToTerms}
        onAccept={() => {
          setHasReviewedTerms(true);
          setAgreedToTerms(true);
        }}
      />
    </div>
  );
}