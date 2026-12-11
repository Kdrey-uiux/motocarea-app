import { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { verifyMfaCode } from '../lib/mfa';
import { MfaCodeForm } from '../components/auth/MfaForms';
import { ArrowLeft, Check, Eye, EyeOff, Loader2, AlertCircle } from 'lucide-react';
import MotoCareLogo from '../components/brand/MotoCareLogo';
import PasswordHint from '../components/auth/PasswordHint';
import FieldNote from '../components/ui/FieldNote';
import { passwordChecks } from '../utils/validators';
import { usePasswordOwner } from '../hooks/usePasswordOwner';

const INPUT =
  'w-full bg-slate-50 border border-slate-200 rounded-xl pl-3.5 pr-10 py-2.5 text-slate-900 placeholder-slate-400 focus:outline-none focus:border-orange-500 focus:ring-4 focus:ring-orange-500/10 focus:bg-white text-sm transition';

/** Opened from the "Reset your password" email: the link signs this browser in, then the user picks a new password. */
export default function ResetPassword() {
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [linkExpired, setLinkExpired] = useState(false);
  // Staff with two-step sign-in: the code from their phone comes before the new password is saved
  const [needsCode, setNeedsCode] = useState(false);
  // Where to sign in after the change (riders and the workshop have different sign-in pages)
  const [doneLoginPath, setDoneLoginPath] = useState<string | null>(null);

  // Same rules as sign-up, and the password can't contain their name or email
  const passwordOwner = usePasswordOwner();
  const passwordOk = passwordChecks(password, passwordOwner).every((c) => c.valid);
  const matches = confirmPassword.length > 0 && password === confirmPassword;
  // Required fields turn red with a message once left (or when Save is tapped)
  const [touched, setTouched] = useState({ password: false, confirm: false });
  const BAD = '!border-rose-400 focus:!border-rose-500 focus:!ring-rose-500/10';

  const handleUpdatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    // Every missing or wrong field turns red, the cursor goes to the first, nothing is sent
    const firstBad = !passwordOk ? 'new-password' : !matches ? 'confirm-password' : null;
    if (firstBad) {
      setTouched({ password: true, confirm: true });
      document.getElementById(firstBad)?.focus();
      return;
    }

    await savePassword();
  };

  const handleCode = async (code: string): Promise<string | null> => {
    const problem = await verifyMfaCode(supabase, code);
    if (problem) return problem;
    setNeedsCode(false);
    await savePassword();
    return null;
  };

  const savePassword = async () => {
    setLoading(true);
    try {
      const { data: updated, error } = await supabase.auth.updateUser({ password });
      if (error) throw error;

      // Staff/admin links come from the Team page; send them back to the workshop login
      let loginPath = '/login';
      if (updated.user) {
        const { data: profile } = await supabase.from('profiles').select('role').eq('id', updated.user.id).maybeSingle();
        if (profile?.role === 'admin' || profile?.role === 'staff') loginPath = '/internal/login';
      }
      // The reset link signed this browser in; sign out so the new password is used to log in
      await supabase.auth.signOut({ scope: 'local' });

      // Tell other open tabs that the reset is done
      const authChannel = new BroadcastChannel('motocare_auth_sync');
      authChannel.postMessage({ action: 'PASSWORD_RESET_SUCCESS' });
      authChannel.close();

      setDoneLoginPath(loginPath);
    } catch (err: unknown) {
      const msg = (err instanceof Error && err.message) || '';
      if ((err as { code?: string } | null)?.code === 'insufficient_aal' || /aal2/i.test(msg)) {
        setNeedsCode(true);
        return;
      }
      // No session from the link: it expired or was already used
      if (/session|expired|invalid|jwt/i.test(msg)) {
        setLinkExpired(true);
      } else if (/different from the old|same password/i.test(msg)) {
        setErrorMessage('Pick a password that is different from your old one.');
      } else {
        setErrorMessage(msg || 'Could not change your password. Please try again.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative min-h-screen bg-white text-slate-900 flex flex-col selection:bg-orange-500 selection:text-white">
      {/* Top bar (same as the sign-in page) */}
      <header className="relative z-10 max-w-6xl w-full mx-auto px-4 sm:px-6 h-16 sm:h-20 flex items-center justify-between">
        <Link to="/" className="group" aria-label="MotoCare home">
          <MotoCareLogo className="h-11 sm:h-14 w-auto text-slate-900 transition-transform group-hover:scale-[1.03]" />
        </Link>
        <Link
          to="/login"
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50 transition"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to sign in</span>
        </Link>
      </header>

      <main className="relative z-10 flex-1 flex flex-col items-center justify-center px-4 sm:px-6 pb-12 pt-4">
        <div className="max-w-md w-full bg-white border border-slate-200/80 rounded-[1.75rem] sm:rounded-[2rem] p-6 sm:p-8 shadow-xl shadow-slate-900/[0.04]">
          {doneLoginPath ? (
            /* Done */
            <div className="text-center py-2">
              <div className="w-14 h-14 bg-orange-50 text-orange-600 rounded-full flex items-center justify-center mx-auto">
                <Check className="w-7 h-7" />
              </div>
              <h2 className="mt-4 text-2xl font-extrabold tracking-[-0.02em] text-slate-900">Password changed</h2>
              <p className="mt-2 text-sm text-slate-600">Sign in with your new password.</p>
              <button
                type="button"
                onClick={() => navigate(doneLoginPath, { replace: true })}
                className="mt-6 w-full bg-orange-500 hover:bg-orange-600 text-white font-semibold py-3 rounded-full transition shadow-sm shadow-orange-500/20 active:scale-[0.98] cursor-pointer"
              >
                Sign in
              </button>
            </div>
          ) : linkExpired ? (
            /* The link no longer works */
            <div className="text-center py-2">
              <div className="w-14 h-14 bg-slate-100 text-slate-500 rounded-full flex items-center justify-center mx-auto">
                <AlertCircle className="w-7 h-7" />
              </div>
              <h2 className="mt-4 text-2xl font-extrabold tracking-[-0.02em] text-slate-900">This link has expired</h2>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                Reset links work once and only for a short time. Ask for a new one with <strong>Forgot password</strong> on the
                sign-in page.
              </p>
              <Link
                to="/login"
                className="mt-6 block w-full bg-orange-500 hover:bg-orange-600 text-white font-semibold py-3 rounded-full transition shadow-sm shadow-orange-500/20 active:scale-[0.98]"
              >
                Go to sign in
              </Link>
            </div>
          ) : (
            <>
              <div className="text-center mb-6">
                <span className="inline-flex items-center px-3.5 py-1 rounded-full text-xs font-medium bg-orange-100/70 text-orange-700">
                  Forgot password
                </span>
                <h2 className="mt-3 text-3xl sm:text-4xl font-extrabold tracking-[-0.03em] text-slate-900">
                  New <span className="text-orange-500">password</span>
                </h2>
                <p className="text-slate-500 text-sm mt-2">Choose a new password for your MotoCare account.</p>
              </div>

              {errorMessage && (
                <div role="alert" className="mb-4 p-3 bg-rose-50 border border-rose-200 rounded-xl flex items-center gap-2 text-rose-700 text-xs font-medium">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{errorMessage}</span>
                </div>
              )}

              {needsCode && (
                <>
                  <p className="mb-4 text-sm text-slate-600">One more step: open the authenticator app on your phone.</p>
                  <MfaCodeForm submitLabel="Save new password" onSubmit={handleCode} />
                </>
              )}
              <form hidden={needsCode} onSubmit={handleUpdatePassword} className="space-y-3.5 text-sm" noValidate>
                <div>
                  <label htmlFor="new-password" className="block text-xs font-semibold text-slate-700 mb-1">
                    New password <span className="text-rose-500">*</span>
                  </label>
                  <div className="relative">
                    <input
                      id="new-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      autoFocus
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      onBlur={() => setTouched((t) => ({ ...t, password: true }))}
                      placeholder="At least 8 characters"
                      aria-invalid={touched.password && !passwordOk}
                      className={`${INPUT} ${touched.password && !passwordOk ? BAD : ''}`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer p-1"
                      aria-label={showPassword ? 'Hide passwords' : 'Show passwords'}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  {touched.password && !password && (
                    <FieldNote tone="error">New password is required.</FieldNote>
                  )}
                  <PasswordHint password={password} owner={passwordOwner} />
                </div>

                <div>
                  <label htmlFor="confirm-password" className="block text-xs font-semibold text-slate-700 mb-1">
                    Type it again <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="confirm-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    onBlur={() => setTouched((t) => ({ ...t, confirm: true }))}
                    placeholder="Same password"
                    aria-invalid={touched.confirm && !matches}
                    className={`${INPUT} ${touched.confirm && !matches ? BAD : ''}`}
                  />
                  {touched.confirm && !confirmPassword && (
                    <FieldNote tone="error">Type your new password again.</FieldNote>
                  )}
                  {confirmPassword.length > 0 && (
                    <FieldNote tone={matches ? 'ok' : 'error'}>{matches ? 'Passwords match' : 'Passwords do not match.'}</FieldNote>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full mt-2 bg-orange-500 hover:bg-orange-600 disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold py-3 rounded-full transition flex items-center justify-center gap-2 shadow-sm shadow-orange-500/20 active:scale-[0.98] cursor-pointer"
                >
                  {loading && <Loader2 className="w-4 h-4 animate-spin" />}
                  Save new password
                </button>
              </form>
            </>
          )}
        </div>
      </main>
    </div>
  );
}
