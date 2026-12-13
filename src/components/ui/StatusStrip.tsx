import type { ReactNode } from 'react';

/** Status pill colors: orange = needs action now, grey = just so you know */
const STRIP_TONE = {
  action: 'bg-orange-100 text-orange-800',
  info: 'bg-slate-100 text-slate-700',
} as const;

/**
 * One slim card: a status pill, a short title, one short line, and the buttons on the right.
 * The same look everywhere: the rider's "What's next" and the owner's requests on the console Dashboard.
 * `children` shows under the row (e.g. a confirm step).
 */
export default function StatusStrip({
  status,
  tone = 'action',
  title,
  detail,
  actions,
  children,
}: {
  /** Optional: leave out when the list heading or tab already says it */
  status?: string;
  tone?: keyof typeof STRIP_TONE;
  title?: ReactNode;
  detail?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="bg-white border border-slate-200/80 rounded-2xl sm:rounded-[1.75rem] card-elevated px-4 py-3.5 sm:px-5 animate-in fade-in duration-200">
      {/* Same height with or without buttons, so it doesn't jump */}
      <div className="sm:min-h-[2.75rem] flex flex-col sm:flex-row sm:items-center gap-3">
        <div className="min-w-0 flex-1 flex flex-col items-start gap-1 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-2.5">
          {status && <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold whitespace-nowrap ${STRIP_TONE[tone]}`}>{status}</span>}
          {title && <span className="text-[15px] font-bold text-slate-900 leading-snug break-words">{title}</span>}
          {detail && <span className="text-sm text-slate-500 leading-snug break-words">{detail}</span>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
      </div>
      {children}
    </div>
  );
}
