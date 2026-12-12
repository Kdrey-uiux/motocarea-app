import { createPortal } from 'react-dom';
import { useState, useEffect, useRef } from 'react';
import { supabase } from '../../lib/supabase';
import { ChatMessage, ServiceTicket, UserProfile } from '../../types/dashboard';
import { riderChatState, RiderChatState } from '../../utils/riderBookingState';
import {
  Send,
  Loader2,
  X,
  ChevronDown,
} from '../../components/icons';
import { ScrollLock } from '../../hooks/useLockBodyScroll';
import { AUTO_REPLY_LABEL, autoReplyText, isRecordUpdateEcho } from '../../utils/systemMessages';
import { SHOP_DISPLAY_NAME, useShopInfo } from '../../utils/shopInfo';
import { parseOpenHours, shopOpenStatus } from '../../utils/shopHours';
import { useShopClosures } from '../../utils/shopClosures';
import { formatDayDate } from '../../utils/dates';
import { Skeleton, SkeletonGroup } from '../../components/ui/Skeleton';

interface MessagesModalProps {
  /**
   * 'page' = the Messages page (inside the dashboard, always open)
   * 'dock' = a small chat window at the bottom right (like Facebook): the page behind stays usable
   * 'modal' = popup with a dark overlay
   */
  variant?: 'modal' | 'page' | 'dock';
  isOpen?: boolean;
  onClose?: () => void;
  userId: string | null;
  userProfile: UserProfile | null;
  onRescheduleTicket?: (ticketCode: string) => void;
  /** The rider's open bookings and history, so the quick replies fit their situation */
  activeTickets?: ServiceTicket[];
  serviceHistory?: ServiceTicket[];
}

// Short label on the chip; the full sentence goes into the message box.
// The database answers these exact sentences: keep them the same as migration 34.
const Q = {
  status: 'Hi, may I know the status of my motorcycle?',
  pickup: 'Hi, what time can I pick up my motorcycle?',
  cost: 'Hi, may I get a cost estimate for my repair?',
  late: 'Hi, I may be late for my appointment. Can I still come in?',
  change: 'Hi, I need help changing my booking.',
  book: 'Hi, how do I book a service?',
  hours: 'Hi, what are your shop hours and location?',
};

/** Only the questions that make sense for where the rider's booking is */
const QUICK_MESSAGES: Record<RiderChatState, { label: string; text: string }[]> = {
  none: [
    { label: 'How to book', text: Q.book },
    { label: 'Shop hours & location', text: Q.hours },
  ],
  missed: [
    { label: 'Help with my booking', text: Q.change },
    { label: 'How to book', text: Q.book },
  ],
  idle: [
    { label: 'How to book', text: Q.book },
    { label: 'Shop hours & location', text: Q.hours },
  ],
  waiting: [
    { label: 'Booking status', text: Q.status },
    { label: 'Change my booking', text: Q.change },
  ],
  booked: [
    { label: 'Booking status', text: Q.status },
    { label: 'Running late', text: Q.late },
    { label: 'Change my booking', text: Q.change },
  ],
  in_shop: [
    { label: 'Repair status', text: Q.status },
    { label: 'Pickup time', text: Q.pickup },
    { label: 'Cost estimate', text: Q.cost },
  ],
  ready: [
    { label: 'Pickup time', text: Q.pickup },
    { label: 'Shop hours & location', text: Q.hours },
  ],
};

/** Time only: the date divider above already says which day */
function formatMessageTime(dateStr: string): string {
  return new Date(dateStr).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

/** An automatic reply from the system, not a person at the shop */
const isAutoMessage = (m: ChatMessage) => m.sender_role !== 'customer' && autoReplyText(m.message) !== null;

/**
 * Messages from the same side within 10 minutes sit together (one avatar, one time).
 * Automatic replies never group with the staff's own replies, so riders can tell them apart.
 */
const sameSide = (a: ChatMessage, b: ChatMessage) =>
  (a.sender_role === 'customer') === (b.sender_role === 'customer') &&
  isAutoMessage(a) === isAutoMessage(b) &&
  new Date(a.created_at).toDateString() === new Date(b.created_at).toDateString() &&
  Math.abs(new Date(b.created_at).getTime() - new Date(a.created_at).getTime()) < 10 * 60 * 1000;

/** "Open now" or "Closed now · Opens tomorrow 8:00 AM" (Philippine time) */
function openStatusText(status: { open: boolean; opensAt: number | null }): string {
  if (status.open || status.opensAt === null) return 'Open now · We reply here during shop hours';
  const ph = (ms: number, opts: Intl.DateTimeFormatOptions) => new Date(ms).toLocaleString('en-US', { timeZone: 'Asia/Manila', ...opts });
  const day = (ms: number) => ph(ms, { year: 'numeric', month: '2-digit', day: '2-digit' });
  const now = Date.now();
  const time = ph(status.opensAt, { hour: 'numeric', minute: '2-digit' });
  const when =
    day(status.opensAt) === day(now)
      ? time
      : day(status.opensAt) === day(now + 86_400_000)
      ? `tomorrow ${time}`
      : `${ph(status.opensAt, { weekday: 'short' })} ${time}`;
  return `Closed now · Opens ${when}`;
}

/** Auto replies come from the shop too (like a Facebook Page), so the same initials, in grey */
function AutoAvatar() {
  return (
    <span aria-hidden="true" className="shrink-0 w-7 h-7 rounded-full bg-slate-200 text-slate-500 text-[10px] font-bold flex items-center justify-center">
      GM
    </span>
  );
}

/** The shop's picture in the chat */
function ShopAvatar({ size = 'sm' }: { size?: 'sm' | 'lg' }) {
  return (
    <span
      aria-hidden="true"
      className={`shrink-0 rounded-full bg-gradient-to-br from-orange-500 to-amber-500 text-white font-bold flex items-center justify-center ${
        size === 'lg' ? 'w-14 h-14 text-base' : 'w-7 h-7 text-[10px]'
      }`}
    >
      GM
    </span>
  );
}

function getDateDividerLabel(dateStr: string): string {
  const date = new Date(dateStr);
  const now = new Date();

  const isToday =
    date.getDate() === now.getDate() &&
    date.getMonth() === now.getMonth() &&
    date.getFullYear() === now.getFullYear();

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    date.getDate() === yesterday.getDate() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getFullYear() === yesterday.getFullYear();

  if (isToday) return 'Today';
  if (isYesterday) return 'Yesterday';
  if (date.getFullYear() === now.getFullYear()) {
    return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
  }
  return date.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
}

export default function MessagesModal({
  variant = 'modal',
  isOpen: isOpenProp = false,
  onClose,
  userId,
  userProfile,
  onRescheduleTicket,
  activeTickets = [],
  serviceHistory = [],
}: MessagesModalProps) {
  const isPage = variant === 'page';
  const isDock = variant === 'dock';
  const isOpen = isPage || isOpenProp;
  // Dock only: folded down to its title bar
  const [minimized, setMinimized] = useState(false);
  const showBody = !(isDock && minimized);
  // Opens unfolded every time
  const [wasOpen, setWasOpen] = useState(isOpen);
  if (wasOpen !== isOpen) {
    setWasOpen(isOpen);
    if (isOpen) setMinimized(false);
  }
  const quickMessages = QUICK_MESSAGES[riderChatState(activeTickets, serviceHistory)];
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [inputText, setInputText] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const shop = useShopInfo();
  const closures = useShopClosures();
  // Checked again every minute, so "Open now" turns into "Closed now" at closing time
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    if (!isOpen) return;
    const timer = window.setInterval(() => setClock(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, [isOpen]);
  const statusText = openStatusText(shopOpenStatus(clock, parseOpenHours(shop.openHours, closures)));
  const feedRef = useRef<HTMLDivElement>(null);

  // The part of the screen the rider can see. On phones the keyboard covers the bottom,
  // so the chat is sized to what is left above it (otherwise the messages scroll off-screen).
  const [visibleArea, setVisibleArea] = useState<{ top: number; height: number } | null>(null);
  useEffect(() => {
    const vv = window.visualViewport;
    // The page version sits in the normal page, so the browser handles the keyboard there
    if (!isOpen || isPage || !vv) return;
    const update = () => setVisibleArea({ top: vv.offsetTop, height: vv.height });
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, [isOpen, isPage]);

  // Scroll only the message list (never the page), so the newest message stays in view
  const scrollToBottom = () => {
    const feed = feedRef.current;
    if (feed) feed.scrollTop = feed.scrollHeight;
  };

  useEffect(() => {
    if (isOpen) {
      scrollToBottom();
    }
  }, [messages, isOpen, visibleArea?.height, minimized]);

  useEffect(() => {
    if (!userId || !isOpen) return;

    const fetchMessages = async () => {
      setLoading(true);
      const { data, error } = await supabase
        .from('messages')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: true });

      if (!error && data) {
        setMessages((data as ChatMessage[]).filter((m) => !isRecordUpdateEcho(m)));
      }
      setLoading(false);
    };

    fetchMessages();

    const channel = supabase
      .channel(`chat_${userId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'messages',
          filter: `user_id=eq.${userId}`,
        },
        (payload) => {
          const newMsg = payload.new as ChatMessage;
          if (isRecordUpdateEcho(newMsg)) return;
          setMessages((prev) => {
            if (prev.some((m) => m.id === newMsg.id)) return prev;
            return [...prev, newMsg];
          });
        }
      )
      // The shop opened the chat: the rider's messages turn "Seen"
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'messages', filter: `user_id=eq.${userId}` },
        (payload) => {
          const changed = payload.new as ChatMessage;
          setMessages((prev) => prev.map((m) => (m.id === changed.id ? { ...m, is_read: changed.is_read } : m)));
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [userId, isOpen]);

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanText = inputText.trim();
    if (!cleanText || !userId || sending) return;

    setSending(true);
    setSendError(null);
    setInputText('');

    try {
      const { data, error } = await supabase
        .from('messages')
        .insert({
          user_id: userId,
          sender_role: 'customer',
          message: cleanText,
        })
        .select()
        .single();

      if (error) throw error;
      if (data) {
        const sentMsg = data as ChatMessage;
        setMessages((prev) =>
          prev.some((m) => m.id === sentMsg.id) ? prev : [...prev, sentMsg]
        );
      }
    } catch (err: unknown) {
      console.error('Failed to send message:', err);
      setInputText(cleanText);
      // The database explains limits such as "sending messages too fast"
      const reason = (err as { message?: string })?.message;
      setSendError(reason || 'Your message was not sent. Check your internet and try again.');
    } finally {
      setSending(false);
    }
  };

  const renderMessageContent = (text: string) => {
    const autoText = autoReplyText(text);
    if (autoText !== null) {
      return <span className="whitespace-pre-line">{autoText}</span>;
    }

    // Automatic notices are saved as "[TAG] {json}". Show them short, built from their
    // details, so the motorcycle, time or ticket is said once.
    const tag = text.match(/^\[([A-Z_]+)\]/)?.[1];
    if (!tag) return text;
    let data: Record<string, string | undefined>;
    try {
      data = JSON.parse(text.slice(tag.length + 2).trim());
    } catch {
      return text;
    }
    const bike = [data.bikeModel, data.plateNumber && data.plateNumber !== 'N/A' ? `(${data.plateNumber})` : '']
      .filter(Boolean)
      .join(' ');

    const notice = (title: string, titleColor: string, lines: (string | undefined | false)[], action?: React.ReactNode) => (
      <div className="space-y-1">
        <p className={`text-[13px] font-bold ${titleColor}`}>{title}</p>
        {lines.filter(Boolean).map((line, i) => (
          <p key={i} className={i === 0 ? '' : 'text-xs opacity-70'}>{line}</p>
        ))}
        {action}
      </div>
    );

    switch (tag) {
      case 'HARDCOPY_REQUEST':
        return notice('Maintenance record requested', 'text-white', [bike, data.purpose && `For: ${String(data.purpose).replace(/^for\s+/i, '')}`]);
      case 'HARDCOPY_STATUS_UPDATE':
        return data.status === 'READY_FOR_PICKUP'
          ? notice('Maintenance record ready', 'text-orange-700', [bike, 'Pick it up at the shop.'])
          : notice('Maintenance record claimed', 'text-slate-900', [bike, 'Thank you!']);
      case 'BOOKING_REMINDER':
        return notice('Drop-off today', 'text-orange-700', [
          `Bring your ${bike || 'motorcycle'} in the ${data.timeWindow || 'time you picked'}.`,
          data.ticketCode && `Ticket ${data.ticketCode}`,
        ]);
      case 'RESCHEDULE_CONFIRMED':
        return notice('Booking moved', 'text-slate-900', [
          [data.newDropoffDate, data.newTimeWindow].filter(Boolean).join(' · '),
          data.ticketCode && `Ticket ${data.ticketCode}`,
        ]);
      case 'SHOP_CLOSED':
        return notice(
          data.closesAt ? 'Shop closes early on your day' : 'Shop closed on your day',
          'text-orange-700',
          [
            `${data.closesAt ? `We close at ${data.closesAt} on` : 'We are closed on'} ${formatDayDate(data.date)}${data.reason ? ` (${data.reason})` : ''}. Your booking for ${bike || 'your motorcycle'} is saved.`,
            data.ticketCode && `Ticket ${data.ticketCode}`,
          ],
          onRescheduleTicket && data.ticketCode ? (
            <button
              type="button"
              onClick={() => {
                onClose?.();
                onRescheduleTicket(data.ticketCode!);
              }}
              className="mt-2 h-9 px-4 bg-orange-500 hover:bg-orange-600 text-white rounded-full text-xs font-semibold transition cursor-pointer active:scale-95"
            >
              Pick a new date
            </button>
          ) : undefined
        );
      case 'SHOP_OPEN_AGAIN':
        return notice('Shop is open again', 'text-slate-900', [data.message, data.ticketCode && `Ticket ${data.ticketCode}`]);
      case 'MISSED_BOOKING_NOTICE':
        return notice(
          'Missed drop-off',
          'text-rose-700',
          [`Your ${bike || 'motorcycle'} wasn't brought in. Your booking details are saved.`, data.ticketCode && `Ticket ${data.ticketCode}`],
          onRescheduleTicket && data.ticketCode ? (
            <button
              type="button"
              onClick={() => {
                onClose?.();
                onRescheduleTicket(data.ticketCode!);
              }}
              className="mt-2 h-9 px-4 bg-orange-500 hover:bg-orange-600 text-white rounded-full text-xs font-semibold transition cursor-pointer active:scale-95"
            >
              Pick a new date
            </button>
          ) : undefined
        );
      default:
        return text;
    }
  };

  if (!isOpen) return null;

  const panel = (
      <div
        className={
          isDock
            ? `bg-white w-full sm:w-[380px] ${showBody ? 'h-[min(560px,85dvh)]' : ''} rounded-t-[1.5rem] border border-b-0 border-slate-200 shadow-[0_-8px_40px_-8px_rgba(15,23,42,0.3)] flex flex-col overflow-hidden animate-in fade-in slide-in-from-bottom-5 duration-200`
            : isPage
            ? // Fills the screen below the top bar, so only the messages scroll
              'bg-white w-full max-w-4xl mx-auto h-[calc(100dvh-6rem)] sm:h-[calc(100dvh-7.5rem)] lg:h-[calc(100dvh-8.5rem)] min-h-[420px] rounded-[1.75rem] border border-slate-200/90 card-elevated flex flex-col overflow-hidden'
            : // Phones: as tall as 580px or the space above the keyboard, whichever is smaller
              'bg-white w-full sm:w-[420px] h-[min(580px,100%)] sm:h-[580px] sm:max-h-[90vh] rounded-t-[2rem] sm:rounded-[2rem] shadow-2xl border border-slate-200/90 flex flex-col overflow-hidden animate-in fade-in slide-in-from-bottom-5 duration-200'
        }
      >

        <div
          className={`px-5 py-3.5 border-b border-slate-100 bg-white flex items-center justify-between gap-2 shrink-0 ${isDock ? 'sm:cursor-pointer sm:select-none' : ''}`}
          // Tablets/computers only: phones just close it (no folding down)
          onClick={isDock ? () => window.matchMedia('(min-width: 640px)').matches && setMinimized((m) => !m) : undefined}
        >
          <div className="min-w-0 flex items-center gap-3">
            <span className="hidden min-[360px]:block"><ShopAvatar /></span>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-slate-900 truncate">
                {SHOP_DISPLAY_NAME} <span className="font-medium text-slate-400">(MotoCare)</span>
              </h2>
              <p className={`text-xs truncate ${statusText.startsWith('Open') ? 'text-emerald-700' : 'text-slate-500'}`}>{statusText}</p>
            </div>
          </div>

          <div className="flex items-center gap-0.5 shrink-0" onClick={(e) => e.stopPropagation()}>
          {isDock && (
            <button
              type="button"
              onClick={() => setMinimized((m) => !m)}
              className="hidden sm:inline-flex p-2.5 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
              title={minimized ? 'Open' : 'Minimize'}
              aria-label={minimized ? 'Open chat' : 'Minimize chat'}
            >
              <ChevronDown className={`w-4 h-4 transition-transform ${minimized ? 'rotate-180' : ''}`} />
            </button>
          )}
          {!isPage && (
            <button
              type="button"
              onClick={onClose}
              className="p-2.5 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
              title="Close"
            >
              <X className="w-4 h-4" />
            </button>
          )}
          </div>
        </div>

        {showBody && (
        <>
        {/* Message Feed Area */}
        <div ref={feedRef} className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3.5 py-4 sm:px-5 bg-slate-50">
          {loading ? (
            <SkeletonGroup label="Loading your messages" className="space-y-4 pt-1">
              {/* Chat bubbles, shop on the left and rider on the right */}
              {[
                { me: false, w: 'w-3/5' },
                { me: true, w: 'w-1/2' },
                { me: false, w: 'w-2/3' },
                { me: true, w: 'w-2/5' },
              ].map((b, i) => (
                <div key={i} className={`flex gap-2 ${b.me ? 'justify-end' : 'justify-start'}`}>
                  {!b.me && <Skeleton className="w-7 h-7 rounded-full shrink-0" />}
                  <div className={`flex flex-col gap-1.5 ${b.w} ${b.me ? 'items-end' : 'items-start'}`}>
                    <Skeleton className="h-2.5 w-16" />
                    <Skeleton className="h-10 w-full rounded-2xl" />
                  </div>
                </div>
              ))}
            </SkeletonGroup>
          ) : messages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center p-6 space-y-3">
              <ShopAvatar size="lg" />
              <div className="space-y-1">
                <p className="text-sm font-bold text-slate-900">
                  {SHOP_DISPLAY_NAME} <span className="font-medium text-slate-400">(MotoCare)</span>
                </p>
                <p className="text-xs text-slate-500">{shop.hours}</p>
                <p className="pt-2 text-sm text-slate-600 max-w-xs leading-relaxed">
                  Hi, {userProfile?.full_name?.split(' ')[0] || 'Rider'}! Ask about your booking or repair. Tap a question below or type your own.
                </p>
              </div>
            </div>
          ) : (
            messages.map((msg, idx) => {
              const isMe = msg.sender_role === 'customer';
              const prevMsg = idx > 0 ? messages[idx - 1] : null;
              const nextMsg = idx < messages.length - 1 ? messages[idx + 1] : null;
              const isNewDay =
                !prevMsg || new Date(msg.created_at).toDateString() !== new Date(prevMsg.created_at).toDateString();
              // Like Messenger: one avatar and one time per group of messages from the same side
              const firstOfRun = !prevMsg || isNewDay || !sameSide(prevMsg, msg);
              const lastOfRun = !nextMsg || !sameSide(msg, nextMsg);
              const isAuto = isAutoMessage(msg);
              const isLastMine = isMe && !messages.slice(idx + 1).some((m) => m.sender_role === 'customer');
              const caption = lastOfRun ? formatMessageTime(msg.created_at) : '';

              return (
                <div key={msg.id} className={firstOfRun ? 'pt-3 first:pt-0' : 'pt-0.5'}>
                  {isNewDay && (
                    <div className="flex items-center justify-center mb-3">
                      <span className="text-[11px] font-semibold text-slate-400">{getDateDividerLabel(msg.created_at)}</span>
                    </div>
                  )}

                  {/* Who is talking: the shop's staff, or the automatic reply */}
                  {!isMe && firstOfRun && (
                    <p className={`pl-10 mb-1 text-[11px] font-semibold ${isAuto ? 'text-slate-400' : 'text-slate-500'}`}>
                      {isAuto ? AUTO_REPLY_LABEL : SHOP_DISPLAY_NAME}
                    </p>
                  )}
                  <div className={`flex items-end gap-2 ${isMe ? 'justify-end' : 'justify-start'}`}>
                    {!isMe &&
                      (lastOfRun ? isAuto ? <AutoAvatar /> : <ShopAvatar /> : <span className="w-7 shrink-0" aria-hidden="true" />)}
                    <div
                      className={`min-w-0 max-w-[80%] ${isPage ? 'sm:max-w-[65%]' : ''} px-3.5 py-2.5 text-sm leading-relaxed break-words rounded-2xl ${
                        isMe
                          ? `bg-orange-500 text-white ${lastOfRun ? 'rounded-br-md' : ''}`
                          : isAuto
                          ? `bg-slate-100 text-slate-700 ${lastOfRun ? 'rounded-bl-md' : ''}`
                          : `bg-white border border-slate-200/80 text-slate-800 shadow-2xs ${lastOfRun ? 'rounded-bl-md' : ''}`
                      }`}
                    >
                      {renderMessageContent(msg.message)}
                    </div>
                  </div>
                  {(caption || (isLastMine && msg.is_read)) && (
                    <p className={`text-[11px] text-slate-400 mt-1 px-1 ${isMe ? 'text-right' : 'pl-10'}`}>
                      {[caption, isLastMine && msg.is_read && 'Seen'].filter(Boolean).join(' · ')}
                    </p>
                  )}
                </div>
              );
            })
          )}
          <div ref={messagesEndRef} />
        </div>

        {sendError && (
          <p role="alert" className="px-3.5 pt-2.5 bg-white border-t border-slate-100 text-xs text-rose-600 shrink-0">
            {sendError}
          </p>
        )}

        {/* Quick messages */}
        <div className="px-3.5 sm:px-5 pt-3 bg-white border-t border-slate-100 flex gap-2 overflow-x-auto no-scrollbar shrink-0" role="group" aria-label="Quick messages">
          {quickMessages.map((quick) => (
            <button
              key={quick.label}
              type="button"
              disabled={sending || loading}
              onClick={() => setInputText(quick.text)}
              className="shrink-0 h-8 px-3.5 rounded-full border border-orange-200 bg-orange-50/60 hover:bg-orange-100 text-xs font-semibold text-orange-700 whitespace-nowrap transition cursor-pointer disabled:opacity-50"
              title="Put this in the message box"
            >
              {quick.label}
            </button>
          ))}
        </div>

        {/* Input Footer Bar */}
        <form
          onSubmit={handleSendMessage}
          className="px-3.5 sm:px-5 pt-2.5 pb-3.5 bg-white flex items-center gap-2 shrink-0"
        >
          <input
            type="text"
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            onFocus={() => window.setTimeout(scrollToBottom, 300)}
            maxLength={2000}
            placeholder="Write a message"
            className="flex-1 min-w-0 h-11 bg-slate-50 border border-slate-200 rounded-full px-4 text-base sm:text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-orange-500 focus:bg-white focus:ring-4 focus:ring-orange-500/10 transition"
            disabled={sending || loading}
          />
          <button
            type="submit"
            disabled={sending || !inputText.trim()}
            className="h-11 w-11 sm:w-auto sm:px-5 rounded-full bg-orange-500 hover:bg-orange-600 text-white text-sm font-semibold flex items-center justify-center gap-1.5 transition shrink-0 cursor-pointer active:scale-95 disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-default disabled:active:scale-100"
            title="Send"
            aria-label="Send"
          >
            {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            <span className="hidden sm:inline">Send</span>
          </button>
        </form>
        </>
        )}
      </div>
  );

  if (isPage) return panel;

  // Dock: bottom right, no dark overlay, so the rest of the page can still be used.
  // On phones it sits right above the keyboard.
  if (isDock) {
    const keyboard = visibleArea ? Math.max(0, window.innerHeight - visibleArea.top - visibleArea.height) : 0;
    return createPortal(
      <div className="fixed z-50 right-0 sm:right-6 left-0 sm:left-auto print:hidden" style={{ bottom: keyboard }}>
        {panel}
      </div>,
      document.body
    );
  }

  // Rendered at the end of <body> so the dark overlay always covers the whole screen
  return createPortal(
    <div
      className="fixed inset-x-0 top-0 h-[100dvh] z-50 bg-black/40 flex items-end sm:items-center justify-end sm:justify-end sm:p-6"
      style={visibleArea ? { top: visibleArea.top, height: visibleArea.height } : undefined}
    >
      <ScrollLock />
      {panel}
    </div>,
    document.body
  );
}
