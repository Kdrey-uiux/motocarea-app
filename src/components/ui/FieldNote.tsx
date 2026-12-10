import type { ReactNode } from 'react';
import { Check, AlertCircle } from '../icons';

/**
 * One small line under a form field. Same look on every form:
 *   ok    = plain grey check and grey text ("Strong password", "Passwords match")
 *   error = red icon and red text ("Plate number is required.")
 */
export default function FieldNote({
  tone,
  children,
  id,
  className = '',
}: {
  tone: 'ok' | 'error';
  children: ReactNode;
  id?: string;
  className?: string;
}) {
  if (tone === 'ok') {
    return (
      <p id={id} className={`mt-1.5 flex items-center gap-1 text-xs text-slate-500 ${className}`}>
        <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        {children}
      </p>
    );
  }
  return (
    <p id={id} role="alert" className={`mt-1.5 flex items-start gap-1.5 text-xs font-medium text-rose-600 ${className}`}>
      <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}
