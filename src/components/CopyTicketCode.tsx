import { useEffect, useRef, useState } from 'react';
import { Copy } from './icons';

/** Copies text; falls back to a hidden text box for older phones and non-HTTPS pages */
async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to the old way
  }
  try {
    const box = document.createElement('textarea');
    box.value = text;
    box.setAttribute('readonly', '');
    box.style.position = 'fixed';
    box.style.opacity = '0';
    document.body.appendChild(box);
    box.select();
    box.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(box);
    return ok;
  } catch {
    return false;
  }
}

interface CopyTicketCodeProps {
  code: string;
  /** "large": big code with a Copy button (details screens). "inline": small text with a Copy link (lists). */
  size?: 'large' | 'inline';
  /** "onColor": white Copy link for use on the orange motorcycle card */
  tone?: 'default' | 'onColor';
  className?: string;
}

/**
 * Ticket code the rider can copy with one tap (for /track, or to send to the shop).
 * The code text itself can also be long-pressed and selected on phones.
 */
export default function CopyTicketCode({ code, size = 'inline', tone = 'default', className = '' }: CopyTicketCodeProps) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const handleCopy = async (e: React.MouseEvent) => {
    // Inside clickable rows: copying must not open the row
    e.stopPropagation();
    const ok = await copyText(code);
    setState(ok ? 'copied' : 'failed');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState('idle'), 2000);
  };

  const label = state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy failed' : 'Copy';

  if (size === 'large') {
    return (
      <div className={`flex items-center justify-between gap-3 rounded-2xl border border-orange-200 bg-orange-50/60 px-4 py-3 ${className}`}>
        <div className="min-w-0">
          <span className="block text-xs text-slate-500">Ticket code</span>
          <span className="block text-xl sm:text-2xl font-bold tracking-wider text-slate-900 tabular-nums select-all break-all">
            {code}
          </span>
        </div>
        <button
          type="button"
          onClick={handleCopy}
          className={`shrink-0 min-w-[84px] h-10 px-4 rounded-full text-sm font-semibold transition cursor-pointer ${
            state === 'copied'
              ? 'bg-emerald-600 text-white'
              : 'bg-orange-500 hover:bg-orange-600 text-white'
          }`}
          aria-live="polite"
        >
          {label}
        </button>
      </div>
    );
  }

  // On the orange card: bigger code and a light "Copy" button that reads well on orange
  if (tone === 'onColor') {
    return (
      <span className={`inline-flex flex-wrap items-center gap-x-2 gap-y-1 ${className}`}>
        {/* The code never breaks in the middle; the Copy button moves under it if there is no room */}
        <span className="text-base sm:text-lg font-bold tracking-wide tabular-nums select-all whitespace-nowrap">{code}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="h-7 px-3 rounded-full bg-white/20 hover:bg-white/30 text-white text-xs font-semibold transition cursor-pointer"
          aria-label={`Copy ticket code ${code}`}
          aria-live="polite"
        >
          {label}
        </button>
      </span>
    );
  }

  // Lists: the code, then a small Copy button that looks like a button
  return (
    <span className={`inline-flex items-center gap-2 ${className}`}>
      <span className="font-medium text-slate-600 tracking-wide tabular-nums select-all whitespace-nowrap">{code}</span>
      <button
        type="button"
        onClick={handleCopy}
        className={`inline-flex items-center gap-1 h-6 px-2 rounded-md border text-[11px] font-semibold transition cursor-pointer ${
          state === 'copied'
            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
            : 'border-slate-200 bg-white text-slate-600 hover:border-orange-300 hover:text-orange-700'
        }`}
        aria-label={`Copy ticket code ${code}`}
        aria-live="polite"
      >
        {state === 'idle' && <Copy className="w-3 h-3" />}
        {label}
      </button>
    </span>
  );
}
