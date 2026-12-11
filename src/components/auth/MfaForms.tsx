import { useState, type FormEvent } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Check, Copy, Loader2 } from '../icons';
import { cleanMfaCode, type MfaSetup } from '../../lib/mfa';

const CODE_INPUT =
  'w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-3 text-center text-2xl font-semibold tracking-[0.4em] tabular-nums text-slate-900 placeholder:text-slate-300 focus:bg-white focus:outline-none focus:border-orange-500 focus:ring-4 focus:ring-orange-500/10 transition';

interface CodeFormProps {
  submitLabel: string;
  /** Returns a message when the code is refused; null when it worked */
  onSubmit: (code: string) => Promise<string | null>;
}

/** One box for the 6-digit code from the authenticator app */
export function MfaCodeForm({ submitLabel, onSubmit }: CodeFormProps) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || code.length !== 6) return;
    setBusy(true);
    setError(null);
    let problem: string | null;
    try {
      problem = await onSubmit(code);
    } catch {
      problem = 'The code could not be checked. Please try again.';
    }
    if (problem) {
      setError(problem);
      setCode('');
    }
    setBusy(false);
  };

  return (
    <form onSubmit={submit} className="space-y-3" noValidate>
      <div>
        <label htmlFor="mfa-code" className="block text-sm font-medium text-slate-700 mb-1.5">
          6-digit code
        </label>
        <input
          id="mfa-code"
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          autoFocus
          value={code}
          placeholder="000000"
          aria-invalid={Boolean(error)}
          aria-describedby={error ? 'mfa-code-error' : undefined}
          onChange={(e) => {
            setCode(cleanMfaCode(e.target.value));
            setError(null);
          }}
          className={CODE_INPUT}
        />
        {error && (
          <p id="mfa-code-error" role="alert" className="mt-1.5 text-sm text-rose-600">
            {error}
          </p>
        )}
      </div>
      <button
        type="submit"
        disabled={busy || code.length !== 6}
        className="w-full bg-orange-500 hover:bg-orange-600 active:scale-[0.99] text-white font-semibold py-3 rounded-full text-sm transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
      >
        {busy && <Loader2 className="w-4 h-4 animate-spin" />}
        {busy ? 'Checking…' : submitLabel}
      </button>
    </form>
  );
}

/** Adding a phone: scan the QR code, then prove it works with a code */
export function MfaSetupSteps({ setup, onConfirm }: { setup: MfaSetup; onConfirm: CodeFormProps['onSubmit'] }) {
  const [copied, setCopied] = useState(false);

  const copyKey = async () => {
    try {
      await navigator.clipboard.writeText(setup.secret);
      setCopied(true);
    } catch {
      // The key is on the screen and can be selected by hand
    }
  };

  return (
    <div className="space-y-4">
      <ol className="space-y-1.5 text-sm text-slate-600 list-decimal pl-5">
        <li>
          Install <strong className="font-semibold text-slate-800">Google Authenticator</strong> (or any authenticator app) on
          your phone.
        </li>
        <li>In the app, tap + and scan this QR code.</li>
        <li>Type the 6-digit code the app shows.</li>
      </ol>
      {/* Always black on white, so phones can scan it in dark mode too */}
      <div className="w-fit mx-auto p-3 rounded-2xl border border-slate-200" style={{ backgroundColor: '#ffffff' }}>
        <QRCodeSVG value={setup.uri} size={172} level="M" marginSize={1} bgColor="#ffffff" fgColor="#000000" />
      </div>
      <details className="text-sm text-slate-500">
        <summary className="cursor-pointer text-xs font-semibold text-orange-600">Can&apos;t scan it?</summary>
        <p className="mt-2 text-xs">Choose &quot;Enter a setup key&quot; in the app and type:</p>
        <div className="mt-1 flex items-center gap-2">
          <code className="min-w-0 flex-1 break-all rounded-lg bg-slate-100 px-2.5 py-1.5 text-xs text-slate-800 select-all">
            {setup.secret}
          </code>
          <button
            type="button"
            onClick={copyKey}
            aria-label={copied ? 'Copied' : 'Copy the setup key'}
            className="w-8 h-8 shrink-0 rounded-full border border-slate-200 flex items-center justify-center text-slate-600 hover:bg-slate-50 cursor-pointer"
          >
            {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
          </button>
        </div>
      </details>
      <MfaCodeForm submitLabel="Turn on" onSubmit={onConfirm} />
    </div>
  );
}
