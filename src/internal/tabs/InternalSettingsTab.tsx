import { useState, type FormEvent, type ReactNode } from 'react';
import FieldNote from '../../components/ui/FieldNote';
import { createPortal } from 'react-dom';
import { workshopSupabase } from '../../lib/supabase';
import { changeOwnPassword } from '../../lib/passwordChange';
import { passwordChecks } from '../../utils/validators';
import PasswordHint from '../../components/auth/PasswordHint';
import { usePasswordOwner } from '../../hooks/usePasswordOwner';
import type { ThemePreference } from '../../utils/theme';
import { ScrollLock } from '../../hooks/useLockBodyScroll';
import { isChatSoundOn, setChatSoundOn } from '../../lib/chatSound';
import { recordAuditLog } from '../utils/databaseAuditLogger';
import { toast } from '../utils/toast';
import { UserRole } from '../types/internal';
import WebsiteContentModal from '../modals/WebsiteContentModal';
import TwoStepModal from '../modals/TwoStepModal';
import { ArrowUpRight, Bell, CheckCircle, Clock, Edit, Eye, EyeOff, Globe, KeyRound, Loader2, Monitor, Moon, ShieldCheck, Sun, Users } from '../../components/icons';
import {
  BookingCapacity,
  dayLimits,
  MAX_MECHANICS,
  MAX_WORK_HOURS,
  MIN_MECHANICS,
  MIN_WORK_HOURS,
  ONLINE_SHARE_PERCENT,
  saveBookingCapacity,
  useBookingCapacity,
} from '../../utils/workshopCapacity';
import { useBayCount } from '../../utils/workshopBays';
import { formatWorkMins, getSharedServiceCatalog, needsShopReview } from '../../utils/serviceCatalog';

interface InternalSettingsTabProps {
  currentRole: UserRole;
  currentUserName: string;
  email: string;
  themePreference: ThemePreference;
  onChangeTheme: (preference: ThemePreference) => void;
}

const THEME_OPTIONS: { id: ThemePreference; label: string; icon: typeof Sun }[] = [
  { id: 'light', label: 'Light', icon: Sun },
  { id: 'dark', label: 'Dark', icon: Moon },
  { id: 'system', label: 'System', icon: Monitor },
];

const INPUT =
  'w-full bg-slate-50 border border-slate-200 rounded-2xl pl-3.5 pr-11 py-2.5 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:border-orange-500 focus:ring-4 focus:ring-orange-500/10 transition';

const CARD = 'bg-white border border-white/60 rounded-2xl sm:rounded-[1.75rem] card-elevated';

const OUTLINE_BTN =
  'w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-full border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-sm font-semibold transition cursor-pointer';

/** − 4 + : a small number picker */
function Stepper({
  value,
  min,
  max,
  label,
  onChange,
}: {
  value: number;
  min: number;
  max: number;
  label: string;
  onChange: (next: number) => void;
}) {
  const step = 'w-9 h-9 rounded-full border border-slate-200 bg-white hover:bg-slate-50 text-lg font-semibold text-slate-700 flex items-center justify-center transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed';
  return (
    <div className="flex items-center gap-2" role="group" aria-label={label}>
      <button type="button" className={step} disabled={value <= min} onClick={() => onChange(value - 1)} aria-label={`Fewer ${label.toLowerCase()}`}>
        −
      </button>
      <span className="w-8 text-center text-base font-bold text-slate-900 tabular-nums" aria-live="polite">
        {value}
      </span>
      <button type="button" className={step} disabled={value >= max} onClick={() => onChange(value + 1)} aria-label={`More ${label.toLowerCase()}`}>
        +
      </button>
    </div>
  );
}

/** One setting: icon, what it is, and its control on the right */
function SettingRow({
  icon: Icon,
  title,
  hint,
  children,
}: {
  icon: typeof Sun;
  title: string;
  hint: string;
  children: ReactNode;
}) {
  return (
    <li className="px-4 sm:px-6 py-4 hover:bg-slate-50/60 transition-colors flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-6">
      <div className="flex items-center gap-3 min-w-0 flex-1">
        <span className="w-10 h-10 rounded-xl bg-orange-50 text-orange-600 flex items-center justify-center shrink-0">
          <Icon className="w-[18px] h-[18px]" />
        </span>
        <div className="min-w-0">
          <p className="text-sm font-semibold text-slate-900">{title}</p>
          <p className="text-sm text-slate-500">{hint}</p>
        </div>
      </div>
      <div className="shrink-0">{children}</div>
    </li>
  );
}

function ChangePasswordModal({ currentUserName, onClose }: { currentUserName: string; onClose: () => void }) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // The new password can't contain the person's own name or email
  const account = usePasswordOwner();
  const passwordOwner = { ...account, names: [...(account.names ?? []), currentUserName] };
  const checks = passwordChecks(newPassword, passwordOwner);
  const isValid = checks.every((c) => c.valid);
  const passwordsMatch = confirmPassword.length > 0 && newPassword === confirmPassword;
  const showMismatch = confirmPassword.length > 0 && newPassword !== confirmPassword;

  const eyeButton = (
    <button
      type="button"
      onClick={() => setShowPassword((s) => !s)}
      className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
      aria-label={showPassword ? 'Hide passwords' : 'Show passwords'}
    >
      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
    </button>
  );

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!currentPassword) {
      setErrorMsg('Please enter your current password.');
      return;
    }
    if (!isValid) {
      setErrorMsg('The new password does not meet all the rules yet.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorMsg('The two passwords do not match.');
      return;
    }

    setSaving(true);
    // Supabase checks the current password, then emails a "password changed" notice
    const failure = await changeOwnPassword(workshopSupabase, currentPassword, newPassword);
    setSaving(false);
    if (failure) {
      setErrorMsg(failure);
      return;
    }

    recordAuditLog({
      ticketCode: 'PROFILE',
      action: 'PASSWORD_CHANGED',
      actor: currentUserName,
      details: `${currentUserName} changed their own password.`,
    });
    toast.success('Your password was changed. A notice was sent to your email.');
    onClose();
  };

  return createPortal(
    <div className="fixed inset-0 z-[60] bg-slate-900/60 flex items-center justify-center p-4">
      <ScrollLock />
      <form
        onSubmit={handleSubmit}
        className="bg-white rounded-[1.75rem] max-w-md w-full max-h-[92vh] overflow-y-auto shadow-2xl p-6 space-y-4 animate-in fade-in zoom-in-95 duration-200"
      >
        <div>
          <h3 className="font-display text-lg font-bold tracking-tight text-slate-900">Change password</h3>
          <p className="text-sm text-slate-500">You stay signed in on this device.</p>
        </div>

        {errorMsg && <p className="px-3.5 py-2.5 rounded-2xl bg-rose-50 text-rose-700 text-sm">{errorMsg}</p>}

        <div className="space-y-1.5">
          <label htmlFor="settings-current-password" className="text-sm font-semibold text-slate-800 block">
            Current password
          </label>
          <div className="relative">
            <input
              id="settings-current-password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              autoFocus
              value={currentPassword}
              onChange={(e) => {
                setCurrentPassword(e.target.value);
                setErrorMsg(null);
              }}
              className={INPUT}
            />
            {eyeButton}
          </div>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="settings-new-password" className="text-sm font-semibold text-slate-800 block">
            New password
          </label>
          <div className="relative">
            <input
              id="settings-new-password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => {
                setNewPassword(e.target.value);
                setErrorMsg(null);
              }}
              className={INPUT}
            />
            {eyeButton}
          </div>
          <PasswordHint password={newPassword} owner={passwordOwner} />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="settings-confirm-password" className="text-sm font-semibold text-slate-800 block">
            Confirm password
          </label>
          <div className="relative">
            <input
              id="settings-confirm-password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="new-password"
              value={confirmPassword}
              aria-invalid={showMismatch}
              onChange={(e) => {
                setConfirmPassword(e.target.value);
                setErrorMsg(null);
              }}
              className={`${INPUT} ${showMismatch ? '!border-rose-300 focus:!border-rose-500 focus:!ring-rose-500/10' : ''}`}
            />
            {eyeButton}
          </div>
          {showMismatch && <p className="text-xs font-medium text-rose-600">Passwords do not match.</p>}
          {passwordsMatch && <FieldNote tone="ok">Passwords match</FieldNote>}
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="px-4 py-2 rounded-full border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-sm font-semibold transition cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving || !currentPassword || !newPassword || !confirmPassword}
            className="px-5 py-2 rounded-full bg-orange-500 hover:bg-orange-600 text-white text-sm font-semibold shadow-md shadow-orange-500/25 transition cursor-pointer active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5"
          >
            {saving && <Loader2 className="w-4 h-4 animate-spin" />}
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </div>,
    document.body
  );
}

/** The signed-in person's own settings. Team, Services and Bays have their own pages. */
export default function InternalSettingsTab({
  currentRole,
  currentUserName,
  email,
  themePreference,
  onChangeTheme,
}: InternalSettingsTabProps) {
  const isOwner = currentRole === 'admin';
  const [isPasswordOpen, setIsPasswordOpen] = useState(false);
  const [isTwoStepOpen, setIsTwoStepOpen] = useState(false);
  const [soundOn, setSoundOn] = useState(isChatSoundOn);
  const [isWebsiteOpen, setIsWebsiteOpen] = useState(false);

  // Online bookings: how much work a day can take (owner only)
  const capacity = useBookingCapacity();
  const bayCount = useBayCount();
  const changeCapacity = async (next: BookingCapacity) => {
    const result = await saveBookingCapacity(next, currentUserName);
    if (!result.success) {
      toast.error(result.error || 'Could not save the booking capacity.');
      return;
    }
    recordAuditLog({
      ticketCode: 'WORKSHOP',
      action: 'BOOKING_CAPACITY_CHANGED',
      actor: currentUserName,
      details: `Online bookings: ${next.mechanics} mechanics, ${next.workHours} work hours a day, accept automatically ${next.autoAccept ? 'on' : 'off'}`,
      previousValue: `${capacity.mechanics} mechanics, ${capacity.workHours} hrs, auto ${capacity.autoAccept ? 'on' : 'off'}`,
      newValue: `${next.mechanics} mechanics, ${next.workHours} hrs, auto ${next.autoAccept ? 'on' : 'off'}`,
    });
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* The soft glows behind the cards come from the console layout (PageGlow), on every tab */}

      {/* Who is signed in: the full-width header of the page */}
      <section className={`${CARD} overflow-hidden`}>
        <div aria-hidden="true" className="relative h-20 sm:h-24 overflow-hidden bg-gradient-to-r from-orange-500 via-orange-400 to-amber-400">
          <span className="absolute -top-10 right-[12%] w-44 h-44 rounded-full blur-2xl" style={{ backgroundColor: 'rgba(254, 249, 195, 0.3)' }} />
          <span className="absolute -bottom-16 left-[30%] w-52 h-52 rounded-full blur-2xl" style={{ backgroundColor: 'rgba(253, 230, 138, 0.4)' }} />
        </div>
        <div className="px-5 sm:px-7 pb-5 flex flex-col sm:flex-row items-center sm:items-start gap-3 sm:gap-5 text-center sm:text-left">
          <span className="relative z-10 -mt-12 w-24 h-24 rounded-full border-4 border-white bg-gradient-to-tr from-orange-500 to-amber-400 text-white font-display font-bold text-3xl flex items-center justify-center shadow-md shadow-orange-500/25 shrink-0">
            {currentUserName.trim().charAt(0).toUpperCase()}
          </span>
          <div className="min-w-0 flex-1 sm:pt-3">
            <h2 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900 break-words">{currentUserName}</h2>
            <p className="text-sm text-slate-500 break-all">{email}</p>
            {!isOwner && <p className="mt-1 text-xs text-slate-400">To change your name or email, ask the shop owner.</p>}
          </div>
          <span className="sm:mt-4 px-3 py-1 rounded-full bg-orange-50 text-orange-700 text-xs font-semibold shrink-0">
            {isOwner ? 'Shop owner' : 'Staff'}
          </span>
        </div>
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 sm:gap-5 items-stretch">
      <section className={`${CARD} overflow-hidden`}>
        <h3 className="px-4 sm:px-6 pt-4 pb-1 text-xs font-semibold text-slate-400">Account</h3>
      <ul className="divide-y divide-slate-100">
        <SettingRow icon={KeyRound} title="Password" hint="Change your sign-in password.">
          <button type="button" onClick={() => setIsPasswordOpen(true)} className={OUTLINE_BTN}>
            Change
          </button>
        </SettingRow>

        <SettingRow icon={ShieldCheck} title="Two-step sign-in" hint="Password, then a code from your phone.">
          <button type="button" onClick={() => setIsTwoStepOpen(true)} className={OUTLINE_BTN}>
            Manage
          </button>
        </SettingRow>

        <SettingRow icon={Sun} title="Appearance" hint="Light or dark mode.">
          <div className="grid grid-cols-3 gap-0.5 p-1 rounded-full bg-slate-100" role="radiogroup" aria-label="Appearance">
            {THEME_OPTIONS.map((option) => {
              const Icon = option.icon;
              const isActive = themePreference === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  role="radio"
                  aria-checked={isActive}
                  onClick={() => onChangeTheme(option.id)}
                  className={`flex items-center justify-center gap-1.5 px-3 xl:px-2.5 2xl:px-3 py-1.5 rounded-full text-sm font-medium transition cursor-pointer ${
                    isActive ? 'bg-white text-orange-700 shadow-sm' : 'text-slate-500 hover:text-slate-900'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 xl:hidden 2xl:block" />
                  {option.label}
                </button>
              );
            })}
          </div>
        </SettingRow>

        <SettingRow icon={Bell} title="Sound for new messages" hint="A short ding when a rider messages the shop. Only on this computer or phone.">
          <button
              type="button"
              role="switch"
              aria-checked={soundOn}
              aria-label="Sound for new messages"
              onClick={() => {
                setChatSoundOn(!soundOn);
                setSoundOn(!soundOn);
              }}
              className={`relative w-12 h-7 rounded-full transition cursor-pointer ${soundOn ? 'bg-orange-500' : 'bg-slate-300'}`}
            >
              <span className={`absolute top-1 left-1 w-5 h-5 rounded-full bg-[#fff] shadow transition-transform ${soundOn ? 'translate-x-5' : ''}`} />
            </button>
        </SettingRow>

      </ul>
      </section>

      <section className={`${CARD} overflow-hidden`}>
        <h3 className="px-4 sm:px-6 pt-4 pb-1 text-xs font-semibold text-slate-400">Website</h3>
      <ul className="divide-y divide-slate-100">
        {isOwner && (
          <SettingRow icon={Edit} title="Website content" hint="Shop details, headline and services.">
            <button type="button" onClick={() => setIsWebsiteOpen(true)} className={OUTLINE_BTN}>
              Edit
            </button>
          </SettingRow>
        )}

        <SettingRow icon={Globe} title="Customer website" hint="See what riders see.">
          <a href="/" target="_blank" rel="noopener noreferrer" className={OUTLINE_BTN}>
            View website
            <ArrowUpRight className="w-4 h-4 text-slate-400" />
          </a>
        </SettingRow>
      </ul>
      </section>
      </div>

      {isOwner && (
        <section className={`${CARD} overflow-hidden`}>
          <h3 className="px-4 sm:px-6 pt-4 pb-1 text-xs font-semibold text-slate-400">Online bookings</h3>
          <ul className="divide-y divide-slate-100">
            <SettingRow
              icon={CheckCircle}
              title="Accept bookings automatically"
              hint={autoAcceptHint()}
            >
              <button
                type="button"
                role="switch"
                aria-checked={capacity.autoAccept}
                aria-label="Accept bookings automatically"
                onClick={() => changeCapacity({ ...capacity, autoAccept: !capacity.autoAccept })}
                className={`relative w-12 h-7 rounded-full transition cursor-pointer ${capacity.autoAccept ? 'bg-orange-500' : 'bg-slate-300'}`}
              >
                <span
                  className={`absolute top-1 left-1 w-5 h-5 rounded-full bg-[#fff] shadow transition-transform ${
                    capacity.autoAccept ? 'translate-x-5' : ''
                  }`}
                />
              </button>
            </SettingRow>
            <SettingRow icon={Users} title="Mechanics on a normal day" hint="Don't count job-order mechanics you only call on busy days.">
              <Stepper
                label="Mechanics"
                value={capacity.mechanics}
                min={MIN_MECHANICS}
                max={MAX_MECHANICS}
                onChange={(mechanics) => changeCapacity({ ...capacity, mechanics })}
              />
            </SettingRow>
            <SettingRow icon={Clock} title="Work hours a day" hint="Hours each mechanic works on the motorcycles.">
              <Stepper
                label="Work hours"
                value={capacity.workHours}
                min={MIN_WORK_HOURS}
                max={MAX_WORK_HOURS}
                onChange={(workHours) => changeCapacity({ ...capacity, workHours })}
              />
            </SettingRow>
          </ul>
          <p className="px-4 sm:px-6 pt-1 pb-4 text-sm text-slate-500 leading-relaxed">
            Riders can book a day until {formatWorkMins(dayLimits(capacity, bayCount).work)} of work is booked (
            {ONLINE_SHARE_PERCENT}% of {capacity.mechanics} × {capacity.workHours} hrs). The rest is kept for walk-ins and
            delays. Each service&apos;s time is set in Services.
          </p>
        </section>
      )}

      {isWebsiteOpen && <WebsiteContentModal currentUserName={currentUserName} onClose={() => setIsWebsiteOpen(false)} />}
      {isTwoStepOpen && <TwoStepModal currentUserName={currentUserName} onClose={() => setIsTwoStepOpen(false)} />}
      {isPasswordOpen && <ChangePasswordModal currentUserName={currentUserName} onClose={() => setIsPasswordOpen(false)} />}
    </div>
  );
}

/** Which bookings still wait for the owner's OK, read from the services list */
function autoAcceptHint(): string {
  const waiting = getSharedServiceCatalog()
    .filter((s) => needsShopReview(s.id, [s]))
    .map((s) => s.name || s.title);
  if (waiting.length === 0) return 'Only Something else waits for you. Change any service in Services.';
  const shown = waiting.length > 3 ? `${waiting.slice(0, 3).join(', ')} and ${waiting.length - 3} more` : waiting.join(', ');
  return `${shown} and Something else wait for you. Change any service in Services.`;
}
