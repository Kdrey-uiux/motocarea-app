import { useEffect, useState } from 'react';
import { BTN_PRIMARY, BTN_SECONDARY } from '../../components/ui/buttonStyles';
import { createPortal } from 'react-dom';
import { MessageSquare, ChevronRight } from '../../components/icons';
import { TabType } from '../../types/dashboard';
import { TIME_SLOTS } from '../../utils/bookingLifecycle';
import { useShopInfo } from '../../utils/shopInfo';
import LegalTermsModal from '../../components/legal/LegalTermsModal';
import type { ThemePreference } from '../../utils/theme';
import { supabase } from '../../lib/supabase';
import { CARE_TIP_LAST_MONTH, PMS_INTERVAL_MONTHS } from '../../utils/serviceSchedule';
import { isChatSoundOn, setChatSoundOn } from '../../lib/chatSound';

interface SettingsTabProps {
  onOpenPasswordModal: () => void;
  /** False for riders who only sign in with Google (they have no MotoCare password) */
  canChangePassword?: boolean;
  onOpenHelpdesk: () => void;
  onNavigateTab: (tab: TabType) => void;
  themePreference?: ThemePreference;
  onChangeTheme?: (preference: ThemePreference) => void;
}

const APPEARANCE_OPTIONS: { id: ThemePreference; label: string }[] = [
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
  { id: 'system', label: 'System' },
];

type SettingsSection = 'warranty' | 'booking' | 'emails' | 'privacy' | 'account';

const SECTIONS = [
  { id: 'warranty' as SettingsSection, label: 'Warranty & payment', hint: '7-day workmanship warranty' },
  { id: 'booking' as SettingsSection, label: 'Booking rules', hint: 'Windows, grace period, cancelling' },
  { id: 'emails' as SettingsSection, label: 'Notifications', hint: 'Emails and message sound' },
  { id: 'privacy' as SettingsSection, label: 'Privacy & your data', hint: 'What we keep and who sees it' },
  { id: 'account' as SettingsSection, label: 'Account & security', hint: 'Password and sign-in' },
];

// "08:00 AM - 10:00 AM" -> "8:00 AM – 10:00 AM"
const formatWindow = (id: string) => id.replace(/^0/, '').replace(' - 0', ' – ').replace(' - ', ' – ');

const card = 'bg-white border border-slate-200/70 rounded-2xl sm:rounded-[1.75rem] card-elevated';

/** One rule: a check icon, a bold title, and a plain explanation */
function Rule({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <li className="py-3.5 first:pt-0 last:pb-0">
      <p className="text-sm font-semibold text-slate-900">{title}</p>
      <div className="mt-0.5 text-sm text-slate-500 leading-relaxed">{children}</div>
    </li>
  );
}

/** A content card with an icon header and a list of rules */
function SectionCard({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  return (
    <div className={`${card} p-5 sm:p-6`}>
      <h3 className="font-display text-lg font-bold tracking-tight text-slate-900">{title}</h3>
      <p className="text-sm text-slate-500">{subtitle}</p>
      <ul className="mt-4 pt-4 border-t border-slate-100 divide-y divide-slate-100">{children}</ul>
    </div>
  );
}

export default function SettingsTab({
  onOpenPasswordModal,
  canChangePassword = true,
  onOpenHelpdesk,
  onNavigateTab,
  themePreference = 'system',
  onChangeTheme,
}: SettingsTabProps) {
  const shop = useShopInfo();
  // The care tip email links to /dashboard/settings#emails
  const [activeSection, setActiveSection] = useState<SettingsSection>(() =>
    window.location.hash === '#emails' ? 'emails' : 'warranty'
  );
  const [legalTab, setLegalTab] = useState<'terms' | 'privacy' | null>(null);

  // Change password and Ask the shop are already the buttons at the top
  const quickLinks = [
    { label: 'My profile & motorcycles', onClick: () => onNavigateTab('profile') },
    { label: 'Full terms & privacy policy', onClick: () => setLegalTab('terms') },
  ];

  return (
    <div className="space-y-4 sm:space-y-5 pb-24 sm:pb-12">
      {/* Header */}
      <div className={`${card} p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4`}>
        <div>
          <h2 className="text-2xl sm:text-4xl font-extrabold text-slate-900 tracking-[-0.03em] leading-tight">
            Settings & <span className="text-orange-500">policies</span>
          </h2>
          <p className="mt-1 text-sm text-slate-500 max-w-xl leading-relaxed">
            How bookings, the warranty, and your data work at MotoCare.
          </p>
        </div>
        <div className={`${canChangePassword ? 'grid grid-cols-2' : 'flex'} sm:flex items-center gap-2 shrink-0`}>
          {canChangePassword && (
          <button
            type="button"
            onClick={onOpenPasswordModal}
            className={BTN_SECONDARY}
          >
            <span className="sm:hidden">Password</span>
            <span className="hidden sm:inline">Change password</span>
          </button>
          )}
          <button
            type="button"
            onClick={onOpenHelpdesk}
            className={BTN_PRIMARY}
          >
            <MessageSquare className="w-4 h-4 shrink-0" />
            Ask the shop
          </button>
        </div>
      </div>

      {/* Phones and tablets: all four sections visible, two per row on phones */}
      <div className="lg:hidden grid grid-cols-2 sm:grid-cols-5 gap-1.5">
        {SECTIONS.map((section) => {
          const isActive = activeSection === section.id;
          return (
            <button
              key={section.id}
              type="button"
              onClick={() => setActiveSection(section.id)}
              aria-pressed={isActive}
              className={`px-3 py-2.5 rounded-full text-xs font-semibold text-center truncate border transition cursor-pointer ${
                isActive
                  ? 'bg-orange-50 text-orange-700 border-orange-200'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {section.label}
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 items-start">
        {/* Desktop: section list + quick links */}
        <div className="hidden lg:block lg:col-span-4 space-y-4">
          <nav className={`${card} p-2`}>
            {SECTIONS.map((section) => {
              const isActive = activeSection === section.id;
              return (
                <button
                  key={section.id}
                  type="button"
                  onClick={() => setActiveSection(section.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`relative w-full px-4 py-3 rounded-2xl flex items-center gap-3 text-left transition cursor-pointer ${
                    isActive ? 'bg-orange-50' : 'hover:bg-slate-50'
                  }`}
                >
                  {isActive && <span aria-hidden="true" className="absolute left-0 top-3 bottom-3 w-1 rounded-full bg-orange-500" />}
                  <span className="min-w-0 flex-1">
                    <span className={`block text-sm font-semibold ${isActive ? 'text-orange-700' : 'text-slate-900'}`}>
                      {section.label}
                    </span>
                    <span className="block text-xs text-slate-400 truncate">{section.hint}</span>
                  </span>
                  <ChevronRight className={`w-4 h-4 shrink-0 ${isActive ? 'text-orange-400' : 'text-slate-300'}`} />
                </button>
              );
            })}
          </nav>

          <QuickLinks links={quickLinks} />
        </div>

        {/* Content */}
        <div className="lg:col-span-8 space-y-4">
          {activeSection === 'warranty' && (
            <>
              <SectionCard title="Warranty" subtitle="Covers the work we did on your motorcycle.">
                <Rule title="7-day workmanship warranty">
                  If a problem from the work we did comes back within 7 calendar days of release, bring the motorcycle
                  back and we&apos;ll re-check and fix it with no labor charge.
                </Rule>
                <Rule title="Replaced parts">Parts we install carry their manufacturer&apos;s warranty.</Rule>
                <Rule title="How to claim">
                  Message the shop first, then bring the motorcycle with your ticket number or gate pass.
                </Rule>
                <Rule title="Not covered">
                  Problems from work done elsewhere after release, accidents, misuse, and normal wear of consumables
                  like brake pads, tires, and bulbs.
                </Rule>
              </SectionCard>

              <SectionCard title="Payment" subtitle="Nothing is paid online.">
                <Rule title="Pay at the counter on pickup">
                  You pay in cash at the shop when you collect your motorcycle. There is no deposit and no online
                  payment.
                </Rule>
                <Rule title="Prices are estimates">
                  Service prices shown in the app are estimates. The final amount is confirmed at the shop after the
                  inspection.
                </Rule>
                <Rule title="Extra parts need your OK">
                  If the mechanic finds something else that needs replacing, we ask you first before doing it.
                </Rule>
              </SectionCard>
            </>
          )}

          {activeSection === 'booking' && (
            <SectionCard
              title="Booking rules"
              subtitle="The same rules the booking calendar follows."
            >
              <Rule title="Monday to Saturday, until the day is full">
                We&apos;re closed on Sundays. Each service takes its own time, so a day fills up by the work booked, not by
                a fixed number. Quick jobs like a change oil still fit on busy days.
              </Rule>
              <Rule title="Pick an arrival window">
                <span className="flex flex-wrap gap-1.5 mt-1.5">
                  {TIME_SLOTS.map((slot) => (
                    <span
                      key={slot.id}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 text-xs font-medium"
                    >
                      {formatWindow(slot.id)}
                    </span>
                  ))}
                </span>
              </Rule>
              <Rule title={`${TIME_SLOTS[0].graceMinutes}-minute grace period`}>
                You can still check in up to {TIME_SLOTS[0].graceMinutes} minutes after your window ends. After that the
                booking is marked as missed and the slot opens for other riders. Running late? Message the shop before
                your window ends.
              </Rule>
              <Rule title="Cancelling or changing">
                You can cancel or move your booking online until work starts. After that, message the shop.
              </Rule>
              <Rule title="Walk-ins are welcome">
                No booking? Come during shop hours and get a ticket at the counter, as long as there&apos;s room.
              </Rule>
              <Rule title="Before you hand over the keys">
                Please take valuables out of the top box and remove phone holders and cameras.
              </Rule>
              <li className="pt-3.5">
                <p className="text-sm text-slate-500 leading-relaxed">
                  <span className="font-semibold text-slate-700">Shop hours:</span> {shop.hours}
                  <br />
                  {shop.address} · {shop.phone}
                </p>
              </li>
            </SectionCard>
          )}

          {activeSection === 'emails' && <EmailSettings />}

          {activeSection === 'privacy' && (
            <SectionCard title="Privacy & your data" subtitle="Following the Data Privacy Act (RA 10173).">
              <Rule title="What we keep">
                Your name, email, and phone number; your motorcycles; your bookings and service history; your chats
                with the shop; and any reviews you write.
              </Rule>
              <Rule title="Who can see it">
                Only you and MotoCare staff. Other riders can never see your profile, motorcycles, or tickets.
              </Rule>
              <Rule title="The public tracking page">
                Anyone with your ticket number sees only the service, the repair stage, and a partly hidden plate
                number. Keep your ticket number to yourself.
              </Rule>
              <Rule title="Emails we send">
                Booking updates (accepted, drop-off reminders, ready for pickup), maintenance reminders, and monthly
                care tips you can turn off in Emails &amp; reminders. They&apos;re sent through our email provider
                (Resend).
              </Rule>
              <Rule title="We never sell your data">Your details are used only to run your service, never for ads.</Rule>
              <Rule title="Fix or delete your data">
                Edit your details anytime in My Profile. To delete your account, message the shop.
              </Rule>
              <li>
                <button
                  type="button"
                  onClick={() => setLegalTab('privacy')}
                  className="text-sm font-semibold text-orange-600 hover:text-orange-700 inline-flex items-center gap-1 cursor-pointer"
                >
                  Read the full privacy policy
                  <ChevronRight className="w-4 h-4" />
                </button>
              </li>
            </SectionCard>
          )}

          {activeSection === 'account' && (
            <SectionCard title="Account & security" subtitle="Keep your account safe.">
              {onChangeTheme && (
                <Rule title="Appearance">
                  <span className="block">Light, dark, or follow your phone&apos;s setting. Saved on this device.</span>
                  <span className="mt-2 inline-grid grid-cols-3 gap-1 p-1 rounded-full bg-slate-100" role="radiogroup" aria-label="Appearance">
                    {APPEARANCE_OPTIONS.map((option) => (
                      <button
                        key={option.id}
                        type="button"
                        role="radio"
                        aria-checked={themePreference === option.id}
                        onClick={() => onChangeTheme(option.id)}
                        className={`px-4 py-1.5 rounded-full text-xs font-semibold transition cursor-pointer ${
                          themePreference === option.id ? 'bg-white text-orange-700 shadow-sm' : 'text-slate-500 hover:text-slate-900'
                        }`}
                      >
                        {option.label}
                      </button>
                    ))}
                  </span>
                </Rule>
              )}
              <Rule title="Your password stays private">
                Passwords are kept by our secure sign-in service. Not even the shop staff can see it.
              </Rule>
              {canChangePassword ? (
                <Rule title="Use a strong password">
                  At least 8 characters with upper and lower case letters, a number, and a symbol. You need your current
                  password to change it, and we email you when it changes.{' '}
                  <button
                    type="button"
                    onClick={onOpenPasswordModal}
                    className="font-semibold text-orange-600 hover:text-orange-700 cursor-pointer"
                  >
                    Change password
                  </button>
                </Rule>
              ) : (
                <Rule title="You sign in with Google">
                  Your password is managed by your Google account, so there is no MotoCare password to change here. To
                  keep your account safe, turn on 2-Step Verification in Google.
                </Rule>
              )}
              <Rule title="Secure connection">Everything between your phone and our servers is encrypted (HTTPS).</Rule>
              <Rule title="On a shared phone or computer">Sign out when you&apos;re done.</Rule>
            </SectionCard>
          )}

          {/* Phones: quick links under the content */}
          <div className="lg:hidden">
            <QuickLinks links={quickLinks} />
          </div>
        </div>
      </div>

      {legalTab &&
        createPortal(
          <LegalTermsModal key={legalTab} isOpen initialTab={legalTab} onClose={() => setLegalTab(null)} />,
          document.body
        )}
    </div>
  );
}

/** Booking and maintenance emails always come; the monthly care tip can be turned off (profiles.care_tips_off) */
function EmailSettings() {
  const [tipsOn, setTipsOn] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [soundOn, setSoundOn] = useState(isChatSoundOn);

  useEffect(() => {
    let active = true;
    (async () => {
      const { data: auth } = await supabase.auth.getUser();
      const userId = auth.user?.id;
      if (!userId) return;
      const { data, error } = await supabase.from('profiles').select('care_tips_off').eq('id', userId).maybeSingle();
      if (!active) return;
      if (error) setProblem("Couldn't load this setting. Please try again later.");
      else setTipsOn(!data?.care_tips_off);
    })();
    return () => {
      active = false;
    };
  }, []);

  const toggle = async () => {
    if (tipsOn === null || saving) return;
    const next = !tipsOn;
    setSaving(true);
    setProblem(null);
    setTipsOn(next);
    const { data: auth } = await supabase.auth.getUser();
    const { error } = auth.user
      ? await supabase.from('profiles').update({ care_tips_off: !next }).eq('id', auth.user.id)
      : { error: new Error('Signed out') };
    if (error) {
      setTipsOn(!next);
      setProblem("Couldn't save. Check your connection and try again.");
    }
    setSaving(false);
  };

  return (
    <SectionCard title="Notifications" subtitle="Emails and sounds, and what you can turn off.">
      <Rule title="Sound for new messages">
        <span className="flex items-start justify-between gap-4">
          <span>A short ding when the shop messages you. Only on this phone or computer.</span>
          <button
            type="button"
            role="switch"
            aria-checked={soundOn}
            aria-label="Sound for new messages"
            onClick={() => {
              setChatSoundOn(!soundOn);
              setSoundOn(!soundOn);
            }}
            className={`relative shrink-0 w-12 h-7 rounded-full transition cursor-pointer ${soundOn ? 'bg-orange-500' : 'bg-slate-300'}`}
          >
            <span className={`absolute top-1 left-1 w-5 h-5 rounded-full bg-[#fff] shadow transition-transform ${soundOn ? 'translate-x-5' : ''}`} />
          </button>
        </span>
      </Rule>
      <Rule title="Monthly care tips">
        <span className="flex items-start justify-between gap-4">
          <span>
            A short tip once a month after a service, like checking your tires or brakes, for up to{' '}
            {CARE_TIP_LAST_MONTH} months. Just a reminder to look after your motorcycle; you never have to come in.
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={tipsOn === true}
            aria-label="Monthly care tips"
            disabled={tipsOn === null || saving}
            onClick={toggle}
            className={`relative shrink-0 w-12 h-7 rounded-full transition cursor-pointer disabled:cursor-default disabled:opacity-60 ${
              tipsOn ? 'bg-orange-500' : 'bg-slate-300'
            }`}
          >
            <span
              className={`absolute top-1 left-1 w-5 h-5 rounded-full bg-[#fff] shadow transition-transform ${tipsOn ? 'translate-x-5' : ''}`}
            />
          </button>
        </span>
        {problem && <span className="mt-1.5 block text-xs text-rose-600">{problem}</span>}
      </Rule>
      <Rule title={`Maintenance reminder every ${PMS_INTERVAL_MONTHS} months`}>
        A week before and on the day your motorcycle is due for maintenance. This one always comes.
      </Rule>
      <Rule title="Booking updates">
        When your booking is accepted, the day before and the morning of your drop-off, and when your motorcycle is
        ready, or if a booking is missed. These always come.
      </Rule>
    </SectionCard>
  );
}

function QuickLinks({
  links,
}: {
  links: { label: string; onClick: () => void }[];
}) {
  return (
    <div className={`${card} p-2`}>
      <p className="px-3 pt-2 pb-1 text-xs font-medium text-slate-400">Quick links</p>
      {links.map((link) => (
        <button
          key={link.label}
          type="button"
          onClick={link.onClick}
          className="w-full px-3 py-2.5 rounded-xl flex items-center gap-3 text-left hover:bg-slate-50 transition cursor-pointer"
        >
          <span className="flex-1 text-sm font-medium text-slate-700">{link.label}</span>
          <ChevronRight className="w-4 h-4 text-slate-300 shrink-0" />
        </button>
      ))}
    </div>
  );
}
