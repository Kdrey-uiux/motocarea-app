import { createPortal } from 'react-dom';
import { useState, useMemo } from 'react';
import { supabase } from '../../lib/supabase';
import { changeOwnPassword } from '../../lib/passwordChange';
import {
  KeyRound,
  Eye,
  EyeOff,
  Loader2,
  X,
  AlertCircle,
  CheckCircle2
} from '../../components/icons';
import { ScrollLock } from '../../hooks/useLockBodyScroll';
import { passwordChecks } from '../../utils/validators';
import PasswordHint from '../../components/auth/PasswordHint';
import FieldNote from '../../components/ui/FieldNote';
import { usePasswordOwner } from '../../hooks/usePasswordOwner';

interface ChangePasswordModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function ChangePasswordModal({ isOpen, onClose }: ChangePasswordModalProps) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [passwordLoading, setPasswordLoading] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordSuccess, setPasswordSuccess] = useState<string | null>(null);
  const [touched, setTouched] = useState({
    currentPassword: false,
    newPassword: false,
    confirmPassword: false,
  });

  // Concise 6-Point Strict Password Criteria (Zero text-wrapping across all screen widths)
  // The new password can't contain the rider's own name or email
  const passwordOwner = usePasswordOwner();
  const passwordCriteria = useMemo(() => passwordChecks(newPassword, passwordOwner), [newPassword, passwordOwner]);

  const passwordScore = useMemo(() => {
    return passwordCriteria.filter((c) => c.valid).length;
  }, [passwordCriteria]);

  const isPasswordValid = passwordScore === passwordCriteria.length;
  const isPasswordsMatch = confirmPassword.length > 0 && newPassword === confirmPassword;

  if (!isOpen) return null;

  const fieldBase =
    'w-full bg-white border rounded-xl pl-3.5 pr-11 py-2.5 text-sm text-slate-900 placeholder:not-italic placeholder:text-slate-400 focus:outline-none focus:ring-4 transition';
  const eyeButton =
    'absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordError(null);
    setPasswordSuccess(null);

    // Required fields first: every missing or wrong one turns red with its own message, the
    // cursor goes to the first, and nothing is sent
    const firstBad = !currentPassword
      ? 'cpw-current'
      : !isPasswordValid
      ? 'cpw-new'
      : !isPasswordsMatch
      ? 'cpw-confirm'
      : null;
    if (firstBad) {
      setTouched({ currentPassword: true, newPassword: true, confirmPassword: true });
      document.getElementById(firstBad)?.focus();
      return;
    }

    setPasswordLoading(true);
    try {
      // Supabase checks the current password, then emails a "password changed" notice
      const failure = await changeOwnPassword(supabase, currentPassword, newPassword);
      if (failure) {
        setPasswordError(failure);
        return;
      }

      setPasswordSuccess('Password updated. We sent a notice to your email.');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setTouched({ currentPassword: false, newPassword: false, confirmPassword: false });
      setTimeout(() => {
        onClose();
        setPasswordSuccess(null);
      }, 1500);
    } catch {
      setPasswordError('Your password could not be changed. Please check your connection and try again.');
    } finally {
      setPasswordLoading(false);
    }
  };

  const handleClose = () => {
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setPasswordError(null);
    setPasswordSuccess(null);
    setTouched({ currentPassword: false, newPassword: false, confirmPassword: false });
    onClose();
  };

  // Rendered at the end of <body> so the dark overlay always covers the whole screen
  return createPortal(
    <div className="fixed inset-0 z-[60] bg-slate-900/60 flex items-center justify-center p-3 sm:p-4">
      <ScrollLock />
      <form
        onSubmit={handleSubmit}
        noValidate
        className="bg-white w-full max-w-md rounded-[1.75rem] shadow-2xl overflow-hidden flex flex-col max-h-[92vh] animate-in fade-in zoom-in-95 duration-200"
      >
        {/* Header */}
        <div className="px-5 sm:px-6 pt-5 pb-4 border-b border-slate-200/80 flex items-start justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-11 h-11 rounded-2xl bg-orange-50 text-orange-600 flex items-center justify-center shrink-0">
              <KeyRound className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <h3 className="font-display text-lg font-bold tracking-tight text-slate-900">Change password</h3>
              <p className="text-sm text-slate-500">Use one you don&apos;t use anywhere else.</p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="w-9 h-9 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center transition cursor-pointer shrink-0"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 sm:p-6 overflow-y-auto space-y-4">

        {/* Error Alert */}
        {passwordError && (
          <div className="p-3 bg-rose-50 border border-rose-200/80 rounded-2xl flex items-center gap-2 text-rose-700 text-sm animate-in fade-in">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span className="flex-1">{passwordError}</span>
          </div>
        )}

        {/* Success Alert */}
        {passwordSuccess && (
          <div className="p-3 bg-orange-50 border border-orange-200/80 rounded-2xl flex items-center gap-2 text-orange-700 text-sm animate-in fade-in">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span className="flex-1">{passwordSuccess}</span>
          </div>
        )}

          {/* Current password: proves it's really the account owner */}
          <div>
            <label htmlFor="cpw-current" className="block text-sm font-medium text-slate-700 mb-1.5">
              Current password <span className="text-rose-500">*</span>
            </label>
            <div className="relative">
              <input
                id="cpw-current"
                type={showCurrentPassword ? 'text' : 'password'}
                required
                autoComplete="current-password"
                value={currentPassword}
                onBlur={() => setTouched((p) => ({ ...p, currentPassword: true }))}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="The password you sign in with"
                aria-invalid={touched.currentPassword && !currentPassword}
                className={`${fieldBase} ${
                  touched.currentPassword && !currentPassword
                    ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-500/10'
                    : 'border-slate-200 focus:border-orange-500 focus:ring-orange-500/10'
                }`}
              />
              <button
                type="button"
                onClick={() => setShowCurrentPassword(!showCurrentPassword)}
                className={eyeButton}
                title={showCurrentPassword ? 'Hide password' : 'Show password'}
              >
                {showCurrentPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            {touched.currentPassword && !currentPassword && <Missing>Current password is required.</Missing>}
          </div>

          {/* New Password Field */}
          <div>
            <label htmlFor="cpw-new" className="block text-sm font-medium text-slate-700 mb-1.5">
              New password <span className="text-rose-500">*</span>
            </label>
            <div className="relative">
              <input
                id="cpw-new"
                type={showNewPassword ? 'text' : 'password'}
                required
                value={newPassword}
                onBlur={() => setTouched((p) => ({ ...p, newPassword: true }))}
                onChange={(e) => setNewPassword(e.target.value)}
                autoComplete="new-password"
                placeholder="Enter at least 8 characters"
                className={`${fieldBase} ${
                  isPasswordValid
                    ? 'border-orange-300 focus:border-orange-500 focus:ring-orange-500/10'
                    : touched.newPassword
                    ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-500/10'
                    : 'border-slate-200 focus:border-orange-500 focus:ring-orange-500/10'
                }`}
              />
              <button
                type="button"
                onClick={() => setShowNewPassword(!showNewPassword)}
                className={eyeButton}
                title={showNewPassword ? 'Hide password' : 'Show password'}
              >
                {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>

            {touched.newPassword && !newPassword && <Missing>New password is required.</Missing>}
            <PasswordHint password={newPassword} owner={passwordOwner} />
          </div>

          {/* Confirm Password Field */}
          <div>
            <label htmlFor="cpw-confirm" className="block text-sm font-medium text-slate-700 mb-1.5">
              Confirm new password <span className="text-rose-500">*</span>
            </label>
            <div className="relative">
              <input
                id="cpw-confirm"
                type={showConfirmPassword ? 'text' : 'password'}
                required
                value={confirmPassword}
                onBlur={() => setTouched((p) => ({ ...p, confirmPassword: true }))}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter your new password"
                className={`${fieldBase} ${
                  confirmPassword.length > 0 && isPasswordsMatch
                    ? 'border-orange-300 focus:border-orange-500 focus:ring-orange-500/10'
                    : touched.confirmPassword || (confirmPassword.length > 0 && !isPasswordsMatch)
                    ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-500/10'
                    : 'border-slate-200 focus:border-orange-500 focus:ring-orange-500/10'
                }`}
              />
              <button
                type="button"
                onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                className={eyeButton}
                title={showConfirmPassword ? 'Hide password' : 'Show password'}
              >
                {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>

            {touched.confirmPassword && !confirmPassword && <Missing>Type your new password again.</Missing>}
            {/* Real-time Matching Feedback */}
            {confirmPassword.length > 0 && !isPasswordsMatch && (
              <FieldNote tone="error">Passwords do not match.</FieldNote>
            )}
            {confirmPassword.length > 0 && isPasswordsMatch && (
              <FieldNote tone="ok">Passwords match</FieldNote>
            )}
          </div>

        </div>

        {/* Footer */}
        <div className="px-5 sm:px-6 py-3.5 border-t border-slate-200/80 flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={handleClose}
            className="px-4 py-2 rounded-full border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-sm font-semibold transition cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={passwordLoading || !currentPassword || !isPasswordValid || !isPasswordsMatch}
            className="px-5 py-2 rounded-full bg-orange-500 hover:bg-orange-600 text-white text-sm font-semibold shadow-md shadow-orange-500/25 transition cursor-pointer flex items-center gap-1.5 active:scale-95 disabled:opacity-50 disabled:shadow-none disabled:cursor-not-allowed disabled:active:scale-100 disabled:hover:bg-orange-500"
          >
            {passwordLoading && <Loader2 className="w-4 h-4 animate-spin" />}
            Update password
          </button>
        </div>
      </form>
    </div>
    ,
    document.body
  );
}

/** Red message under a required field that was left empty */
function Missing({ children }: { children: string }) {
  return <FieldNote tone="error">{children}</FieldNote>;
}
