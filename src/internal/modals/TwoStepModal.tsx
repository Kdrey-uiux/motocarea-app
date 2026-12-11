import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2 } from '../../components/icons';
import { MfaSetupSteps } from '../../components/auth/MfaForms';
import { ScrollLock } from '../../hooks/useLockBodyScroll';
import { confirmMfaSetup, listMfaDevices, removeMfaDevice, startMfaSetup, type MfaDevice, type MfaSetup } from '../../lib/mfa';
import { workshopSupabase } from '../../lib/supabase';
import { formatShortDate } from '../../utils/dates';
import { recordAuditLog } from '../utils/databaseAuditLogger';
import { toast } from '../utils/toast';

/** The signed-in person's own two-step sign-in: the phones that give codes, and adding a backup */
export default function TwoStepModal({ currentUserName, onClose }: { currentUserName: string; onClose: () => void }) {
  const [devices, setDevices] = useState<MfaDevice[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [setup, setSetup] = useState<MfaSetup | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    () =>
      listMfaDevices(workshopSupabase).then((list) => {
        setFailed(!list);
        if (list) setDevices(list);
      }),
    []
  );
  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const log = (action: string, details: string) =>
    recordAuditLog({ ticketCode: 'PROFILE', action, actor: currentUserName, details });

  const start = async () => {
    setBusy(true);
    try {
      setSetup(await startMfaSetup(workshopSupabase));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not start the setup. Please try again.');
    }
    setBusy(false);
  };

  const confirm = async (code: string) => {
    if (!setup) return null;
    const problem = await confirmMfaSetup(workshopSupabase, setup.factorId, code);
    if (problem) return problem;
    const isFirst = devices?.length === 0;
    setSetup(null);
    toast.success(isFirst ? 'Two-step sign-in is on.' : 'Backup phone added.');
    log(
      isFirst ? 'MFA_ENABLED' : 'MFA_DEVICE_ADDED',
      isFirst ? `${currentUserName} turned on two-step sign-in.` : `${currentUserName} added a backup phone for two-step sign-in.`
    );
    await load();
    return null;
  };

  const remove = async (id: string) => {
    setBusy(true);
    const ok = await removeMfaDevice(workshopSupabase, id);
    await load();
    setBusy(false);
    if (!ok) {
      toast.error('Could not remove that phone. Please try again.');
      return;
    }
    toast.success('Phone removed.');
    log('MFA_DEVICE_REMOVED', `${currentUserName} removed a phone from two-step sign-in.`);
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[60] bg-slate-900/60 flex items-center justify-center p-4"
      onClick={(e) => {
        // Not while scanning: a stray click would lose the QR code
        if (e.target === e.currentTarget && !setup) onClose();
      }}
    >
      <ScrollLock />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="two-step-title"
        className="modal-surface bg-white rounded-[1.75rem] max-w-md w-full max-h-[calc(100dvh-2rem)] overflow-y-auto shadow-2xl p-6 space-y-4 animate-in fade-in zoom-in-95 duration-200"
      >
        <div>
          <h3 id="two-step-title" className="font-display text-lg font-bold tracking-tight text-slate-900">
            Two-step sign-in
          </h3>
          <p className="mt-1 text-sm text-slate-500">
            After your password, you also type a code from your phone. A stolen password alone can&apos;t open your account.
          </p>
        </div>

        {setup ? (
          <MfaSetupSteps setup={setup} onConfirm={confirm} />
        ) : failed ? (
          <p className="text-sm text-rose-600">Could not load your phones. Check your internet and open this again.</p>
        ) : !devices ? (
          <p className="text-sm text-slate-500 flex items-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading…
          </p>
        ) : devices.length > 0 ? (
          <>
            <ul className="rounded-2xl border border-slate-200 divide-y divide-slate-100">
              {devices.map((d, i) => (
                <li key={d.id} className="px-4 py-3 flex items-center justify-between gap-3 text-sm">
                  <span>
                    <span className="block font-semibold text-slate-900">{i === 0 ? 'Phone' : 'Backup phone'}</span>
                    <span className="block text-xs text-slate-500">Added {formatShortDate(d.addedAt)}</span>
                  </span>
                  {/* The last one can't be removed here: the account would have no second step */}
                  {devices.length > 1 && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => remove(d.id)}
                      className="text-sm font-semibold text-rose-600 hover:text-rose-700 cursor-pointer disabled:opacity-50"
                    >
                      Remove
                    </button>
                  )}
                </li>
              ))}
            </ul>
            {devices.length === 1 && (
              <p className="text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-2xl px-3.5 py-2.5">
                Add a backup phone, so you can still sign in if this one is lost.
              </p>
            )}
          </>
        ) : null}

        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          <button
            type="button"
            onClick={() => (setup ? setSetup(null) : onClose())}
            className="h-10 px-4 rounded-full border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-sm font-semibold transition cursor-pointer"
          >
            {setup ? 'Back' : 'Close'}
          </button>
          {!setup && !failed && devices && (
            <button
              type="button"
              disabled={busy}
              onClick={start}
              className="h-10 px-4 rounded-full bg-orange-500 hover:bg-orange-600 text-white text-sm font-semibold transition cursor-pointer disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
            >
              {busy && <Loader2 className="w-4 h-4 animate-spin" />}
              {devices.length === 0 ? 'Set up' : 'Add backup phone'}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
