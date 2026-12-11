import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Loader2 } from '../../components/icons';
import { ScrollLock } from '../../hooks/useLockBodyScroll';

interface ConfirmDialogProps {
  title: string;
  /** One short line under the title */
  message?: ReactNode;
  confirmLabel: string;
  /** Red confirm button, for removing or cancelling something */
  danger?: boolean;
  /** Ask for a short text too (e.g. a reason). The typed text is passed to onConfirm. */
  input?: { label: string; placeholder?: string; required?: boolean };
  /** Keeps the dialog open with a spinner while the change is saved */
  busy?: boolean;
  onConfirm: (text: string) => void;
  onClose: () => void;
}

/**
 * The console's own "Are you sure?" popup, used instead of the browser's confirm() and prompt()
 * (those block the page and look different on every phone).
 */
export default function ConfirmDialog({
  title,
  message,
  confirmLabel,
  danger = false,
  input,
  busy = false,
  onConfirm,
  onClose,
}: ConfirmDialogProps) {
  const [text, setText] = useState('');
  const [missing, setMissing] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);

  // Focus the text box (or the confirm button) once, when the dialog opens
  const hasInput = Boolean(input);
  useEffect(() => {
    (hasInput ? inputRef.current : confirmRef.current)?.focus();
  }, [hasInput]);

  // Esc closes it, like the other popups
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  const submit = () => {
    if (busy) return;
    const clean = text.trim();
    if (input?.required && !clean) {
      setMissing(true);
      inputRef.current?.focus();
      return;
    }
    onConfirm(clean);
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[70] bg-slate-900/60 flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <ScrollLock />
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        className="modal-surface bg-white rounded-[1.75rem] max-w-md w-full max-h-[calc(100dvh-2rem)] overflow-y-auto shadow-2xl p-6 space-y-4 animate-in fade-in zoom-in-95 duration-200"
      >
        <div>
          <h3 id="confirm-dialog-title" className="font-display text-lg font-bold tracking-tight text-slate-900">
            {title}
          </h3>
          {message && <div className="mt-1 text-sm text-slate-500 leading-relaxed">{message}</div>}
        </div>

        {input && (
          <div className="space-y-1.5">
            <label htmlFor="confirm-dialog-input" className="text-sm font-semibold text-slate-800 block">
              {input.label}
              {input.required && <span className="text-rose-500"> *</span>}
            </label>
            <textarea
              id="confirm-dialog-input"
              ref={inputRef}
              rows={2}
              value={text}
              maxLength={200}
              onChange={(e) => {
                setText(e.target.value);
                if (missing) setMissing(false);
              }}
              placeholder={input.placeholder}
              aria-invalid={missing}
              className={`w-full bg-slate-50 border rounded-2xl p-3 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-4 transition resize-none ${
                missing
                  ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-500/10'
                  : 'border-slate-200 focus:border-orange-500 focus:ring-orange-500/10'
              }`}
            />
            {missing && <p className="text-xs text-rose-600">Please write a short reason.</p>}
          </div>
        )}

        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="h-10 px-4 rounded-full border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-sm font-semibold transition cursor-pointer disabled:opacity-50"
          >
            Back
          </button>
          <button
            ref={confirmRef}
            type="button"
            onClick={submit}
            disabled={busy}
            className={`h-10 px-4 rounded-full text-white text-sm font-semibold transition cursor-pointer inline-flex items-center justify-center gap-1.5 disabled:opacity-50 ${
              danger ? 'bg-rose-600 hover:bg-rose-700' : 'bg-orange-500 hover:bg-orange-600'
            }`}
          >
            {busy && <Loader2 className="w-4 h-4 animate-spin" />}
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
