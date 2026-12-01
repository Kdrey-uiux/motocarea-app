import { useEffect, useState } from 'react';
import { AlertCircle, ArrowRight, CheckCircle2, Loader2, MessageSquare, Phone } from '../icons';
import { formatPHMobile } from '../../utils/validators';
import { CODE_LENGTH, RESEND_SECONDS, sendPhoneCode, toE164, verifyPhoneCode } from '../../lib/phoneVerification';

interface PhoneVerifyStepProps {
  /** The 10 digits after +63 */
  phoneDigits: string;
  /** Called after the code was accepted */
  onVerified: () => void | Promise<void>;
  /** Back to the form to fix the number (hidden when not given) */
  onChangeNumber?: () => void;
}

/**
 * "Verify your mobile number": texts a 6-digit code and checks it. The text is only
 * sent when the rider presses the button, never on page load (each text costs money).
 */
export default function PhoneVerifyStep({ phoneDigits, onVerified, onChangeNumber }: PhoneVerifyStepProps) {
  const [sent, setSent] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [code, setCode] = useState('');
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = window.setTimeout(() => setCooldown((s) => s - 1), 1000);
    return () => window.clearTimeout(t);
  }, [cooldown]);

  const phone = toE164(phoneDigits);
  const shown = formatPHMobile(phoneDigits);

  const handleSend = async () => {
    if (sending || cooldown > 0) return;
    setError(null);
    setSending(true);
    const result = await sendPhoneCode(phone);
    setSending(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setSent(true);
    setCode('');
    setCooldown(RESEND_SECONDS);
    window.setTimeout(() => document.getElementById('verify-code')?.focus(), 50);
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (verifying) return;
    setError(null);
    setVerifying(true);
    const result = await verifyPhoneCode(phone, code);
    if (!result.ok) {
      setVerifying(false);
      setError(result.error);
      return;
    }
    setDone(true);
    await onVerified();
  };

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3">
        <span className="w-10 h-10 rounded-2xl bg-orange-50 text-orange-600 flex items-center justify-center shrink-0">
          <MessageSquare className="w-5 h-5" />
        </span>
        <div className="min-w-0">
          <h2 className="text-lg font-bold text-slate-900">Verify your mobile number</h2>
          <p className="text-sm text-slate-500 leading-relaxed">
            {sent ? 'We texted a 6-digit code to ' : 'We’ll text a 6-digit code to '}
            <span className="font-semibold text-slate-800 tabular-nums whitespace-nowrap">{shown}</span>. This keeps
            your bookings safe and lets you sign in with this number.
          </p>
        </div>
      </div>

      {error && (
        <div role="alert" className="p-3 bg-rose-50 border border-rose-200 rounded-2xl flex items-start gap-2 text-rose-700 text-sm">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {!sent ? (
        <button
          type="button"
          onClick={handleSend}
          disabled={sending}
          className="w-full h-12 bg-orange-500 hover:bg-orange-600 text-white font-semibold rounded-full transition cursor-pointer shadow-lg shadow-orange-500/25 disabled:opacity-60 disabled:cursor-not-allowed flex items-center justify-center gap-2"
        >
          {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Phone className="w-4 h-4" />}
          {sending ? 'Sending…' : 'Text me the code'}
        </button>
      ) : (
        <form onSubmit={handleVerify} noValidate className="space-y-3">
          <div>
            <label htmlFor="verify-code" className="block text-sm font-semibold text-slate-700 mb-1.5">
              6-digit code
            </label>
            <input
              id="verify-code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={CODE_LENGTH}
              value={code}
              onChange={(e) => {
                setCode(e.target.value.replace(/\D/g, '').slice(0, CODE_LENGTH));
                setError(null);
              }}
              placeholder="••••••"
              className="w-full bg-slate-50 border border-slate-200 rounded-2xl px-4 py-3 text-center text-2xl font-bold tracking-[0.5em] tabular-nums text-slate-900 placeholder:text-slate-300 focus:bg-white focus:outline-none focus:border-orange-500 focus:ring-4 focus:ring-orange-500/10 transition"
            />
          </div>
          <button
            type="submit"
            disabled={verifying || done || code.length !== CODE_LENGTH}
            className="w-full h-12 bg-orange-500 hover:bg-orange-600 text-white font-semibold rounded-full transition cursor-pointer shadow-lg shadow-orange-500/25 disabled:opacity-60 disabled:cursor-not-allowed flex items-center justify-center gap-2"
          >
            {done ? (
              <>
                <CheckCircle2 className="w-4 h-4" />
                Verified
              </>
            ) : verifying ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Checking…
              </>
            ) : (
              <>
                Verify and continue
                <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <button
              type="button"
              onClick={handleSend}
              disabled={sending || cooldown > 0 || done}
              className="font-semibold text-orange-600 hover:text-orange-700 disabled:text-slate-400 disabled:cursor-not-allowed cursor-pointer"
            >
              {cooldown > 0 ? `Send again in ${cooldown}s` : sending ? 'Sending…' : 'Send a new code'}
            </button>
            {onChangeNumber && !done && (
              <button type="button" onClick={onChangeNumber} className="text-slate-500 hover:text-slate-800 cursor-pointer">
                Change number
              </button>
            )}
          </div>
        </form>
      )}

      {!sent && onChangeNumber && (
        <button type="button" onClick={onChangeNumber} className="block mx-auto text-sm text-slate-500 hover:text-slate-800 cursor-pointer">
          Change number
        </button>
      )}
    </div>
  );
}
