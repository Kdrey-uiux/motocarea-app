import { createPortal } from 'react-dom';
import { useState, useEffect, useRef } from 'react';
import { supabase } from '../../lib/supabase';
import { ChatMessage, ServiceTicket, UserProfile } from '../../types/dashboard';
import { riderChatState, RiderChatState } from '../../utils/riderBookingState';
import {
  Send,
  MessageSquare,
  Loader2,
  X,
  Wrench,
  ShieldCheck,
  Stamp,
  CheckCircle2,
  AlertTriangle,
  Calendar,
  CalendarSync
} from '../../components/icons';
import { ScrollLock } from '../../hooks/useLockBodyScroll';
import { autoReplyText } from '../../utils/systemMessages';
import { Skeleton, SkeletonGroup } from '../../components/ui/Skeleton';

interface MessagesModalProps {
  isOpen: boolean;
  onClose: () => void;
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
    { label: 'Pick a new date', text: Q.change },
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

function formatMessageTimestamp(dateStr: string): string {
  const date = new Date(dateStr);
  const now = new Date();

  const timeStr = date.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });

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

  if (isToday) {
    return `Today, ${timeStr}`;
  }
  if (isYesterday) {
    return `Yesterday, ${timeStr}`;
  }
  if (date.getFullYear() === now.getFullYear()) {
    const monthDay = date.toLocaleDateString([], { month: 'short', day: 'numeric' });
    return `${monthDay}, ${timeStr}`;
  }
  const fullDate = date.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
  return `${fullDate}, ${timeStr}`;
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
  isOpen,
  onClose,
  userId,
  userProfile,
  onRescheduleTicket,
  activeTickets = [],
  serviceHistory = [],
}: MessagesModalProps) {
  const quickMessages = QUICK_MESSAGES[riderChatState(activeTickets, serviceHistory)];
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [inputText, setInputText] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const feedRef = useRef<HTMLDivElement>(null);

  // The part of the screen the rider can see. On phones the keyboard covers the bottom,
  // so the chat is sized to what is left above it (otherwise the messages scroll off-screen).
  const [visibleArea, setVisibleArea] = useState<{ top: number; height: number } | null>(null);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!isOpen || !vv) return;
    const update = () => setVisibleArea({ top: vv.offsetTop, height: vv.height });
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, [isOpen]);

  // Scroll only the message list (never the page), so the newest message stays in view
  const scrollToBottom = () => {
    const feed = feedRef.current;
    if (feed) feed.scrollTop = feed.scrollHeight;
  };

  useEffect(() => {
    if (isOpen) {
      scrollToBottom();
    }
  }, [messages, isOpen, visibleArea?.height]);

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
        setMessages(data as ChatMessage[]);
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
          setMessages((prev) => {
            if (prev.some((m) => m.id === newMsg.id)) return prev;
            return [...prev, newMsg];
          });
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

    if (text.startsWith('[HARDCOPY_REQUEST]')) {
      try {
        const data = JSON.parse(text.replace('[HARDCOPY_REQUEST]', '').trim());
        return (
          <div className="space-y-1 text-left">
            <div className="flex items-center gap-1.5 font-bold text-xs">
              <Stamp className="w-3.5 h-3.5 shrink-0" />
              <span>Official Hardcopy Requested</span>
            </div>
            <div className="text-[11px] opacity-95">
              Unit: <span className="font-semibold">{data.bikeModel}</span> ({data.plateNumber})
            </div>
            <div className="text-[10px] opacity-80 pt-0.5">
              Purpose: {data.purpose} • Ref #{data.id}
            </div>
          </div>
        );
      } catch {
        return text;
      }
    }

    if (text.startsWith('[HARDCOPY_STATUS_UPDATE]')) {
      try {
        const data = JSON.parse(text.replace('[HARDCOPY_STATUS_UPDATE]', '').trim());
        const isReady = data.status === 'READY_FOR_PICKUP';
        return (
          <div className="space-y-1 text-left">
            <div className="flex items-center gap-1.5 font-bold text-xs">
              <CheckCircle2 className={`w-3.5 h-3.5 shrink-0 ${isReady ? 'text-emerald-300' : ''}`} />
              <span>{isReady ? 'Hardcopy Ready for Pickup!' : 'Hardcopy Status Update'}</span>
            </div>
            <div className="text-[11px] opacity-95">
              {data.message || `Official stamped copy for ${data.bikeModel} is ready at Santa Maria Front Desk.`}
            </div>
            <div className="text-[10px] opacity-80 font-mono">
              Claim Ref: #{data.requestId}
            </div>
          </div>
        );
      } catch {
        return text;
      }
    }

    if (text.startsWith('[MISSED_BOOKING_NOTICE]')) {
      try {
        const data = JSON.parse(text.replace('[MISSED_BOOKING_NOTICE]', '').trim());
        return (
          <div className="space-y-2 text-left p-1">
            <div className="flex items-center gap-1.5 font-bold text-xs text-rose-700">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>Missed Drop-off Window</span>
            </div>
            <p className="text-[11px] text-slate-700 leading-snug">
              {data.message}
            </p>
            <div className="bg-rose-50/80 border border-rose-200/80 rounded-xl p-2 text-[10px] space-y-0.5 font-mono text-slate-600">
              <div>Ref Ticket: <span className="font-bold text-rose-800">#{data.ticketCode}</span></div>
              <div>Unit: <span className="font-semibold text-slate-800">{data.bikeModel}</span> ({data.plateNumber})</div>
            </div>
            {onRescheduleTicket && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onRescheduleTicket(data.ticketCode);
                }}
                className="w-full py-2 px-3 bg-orange-500 hover:bg-orange-600 text-white rounded-full text-xs font-semibold flex items-center justify-center gap-1.5 shadow-xs transition cursor-pointer active:scale-95"
              >
                <CalendarSync className="w-3.5 h-3.5" />
                <span>Reschedule Booking Now</span>
              </button>
            )}
          </div>
        );
      } catch {
        return text;
      }
    }

    if (text.startsWith('[BOOKING_REMINDER]')) {
      try {
        const data = JSON.parse(text.replace('[BOOKING_REMINDER]', '').trim());
        return (
          <div className="space-y-2 text-left p-1">
            <div className="flex items-center gap-1.5 font-bold text-xs text-amber-800">
              <Calendar className="w-4 h-4 text-amber-600 shrink-0" />
              <span>MotoCare Appointment Reminder</span>
            </div>
            <p className="text-[11px] text-slate-700 leading-snug">
              {data.message}
            </p>
            <div className="bg-amber-50/80 border border-amber-200/80 rounded-xl p-2 text-[10px] space-y-0.5 text-slate-600">
              <div>Ref: <span className="font-mono font-bold text-slate-800">#{data.ticketCode}</span></div>
              <div>Unit: <span className="font-semibold text-slate-800">{data.bikeModel}</span> ({data.plateNumber})</div>
              <div>Window: <span className="font-semibold text-amber-900">{data.timeWindow}</span></div>
            </div>
          </div>
        );
      } catch {
        return text;
      }
    }

    if (text.startsWith('[RESCHEDULE_CONFIRMED]')) {
      try {
        const data = JSON.parse(text.replace('[RESCHEDULE_CONFIRMED]', '').trim());
        return (
          <div className="space-y-2 text-left p-1">
            <div className="flex items-center gap-1.5 font-bold text-xs text-emerald-800">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>Appointment Rescheduled</span>
            </div>
            <p className="text-[11px] text-slate-700 leading-snug">
              {data.message}
            </p>
            <div className="bg-emerald-50/80 border border-emerald-200/80 rounded-xl p-2 text-[10px] space-y-0.5 text-slate-600">
              <div>Ref: <span className="font-mono font-bold text-slate-800">#{data.ticketCode}</span></div>
              <div>New Date: <span className="font-semibold text-slate-800">{data.newDropoffDate}</span></div>
              <div>Window: <span className="font-semibold text-emerald-900">{data.newTimeWindow}</span></div>
            </div>
          </div>
        );
      } catch {
        return text;
      }
    }

    return text;
  };

  if (!isOpen) return null;

  // Rendered at the end of <body> so the dark overlay always covers the whole screen
  return createPortal(
    <div
      className="fixed inset-x-0 top-0 h-[100dvh] z-50 bg-black/40 backdrop-blur-xs flex items-end sm:items-center justify-end sm:justify-end sm:p-6"
      style={visibleArea ? { top: visibleArea.top, height: visibleArea.height } : undefined}
    >
      <ScrollLock />
      {/* Phones: as tall as 580px or the space above the keyboard, whichever is smaller */}
      <div className="bg-white w-full sm:w-[420px] h-[min(580px,100%)] sm:h-[580px] sm:max-h-[90vh] rounded-t-[2rem] sm:rounded-[2rem] shadow-2xl border border-slate-200/90 flex flex-col overflow-hidden animate-in fade-in slide-in-from-bottom-5 duration-200">
        
        {/* Header Bar (Light Green Theme, Clean & Harmonious) */}
        <div className="px-5 py-3.5 border-b border-emerald-100 bg-emerald-50/80 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-2xl bg-emerald-100 text-emerald-700 border border-emerald-200/80 flex items-center justify-center shadow-2xs">
              <Wrench className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-slate-900 leading-tight tracking-tight">
                  MotoCare Workshop Helpdesk
                </span>
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
              </div>
              <span className="text-[11px] text-slate-500 font-medium block">
                Staff reply during shop hours
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2.5 rounded-full text-slate-400 hover:text-slate-700 hover:bg-emerald-100/70 transition cursor-pointer"
            title="Close Helpdesk Chat"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Message Feed Area */}
        <div ref={feedRef} className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 space-y-2 bg-slate-50">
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
              <div className="w-12 h-12 rounded-2xl bg-orange-50 text-orange-600 flex items-center justify-center border border-orange-100 shadow-xs">
                <MessageSquare className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <div className="text-sm font-bold text-slate-800">
                  Welcome, {userProfile?.full_name?.split(' ')[0] || 'Rider'}!
                </div>
                <p className="text-xs text-slate-500 max-w-xs leading-relaxed">
                  Have a question about your motorcycle service, bay queue, or parts quotation? Send a message directly to our workshop desk.
                </p>
              </div>
              <div className="pt-2 flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-1 rounded-full">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Tap a quick question below</span>
              </div>
            </div>
          ) : (
            messages.map((msg, idx) => {
              const isMe = msg.sender_role === 'customer';
              const timeFormatted = formatMessageTimestamp(msg.created_at);

              const prevMsg = idx > 0 ? messages[idx - 1] : null;
              const isNewDay =
                !prevMsg ||
                new Date(msg.created_at).toDateString() !== new Date(prevMsg.created_at).toDateString();
              const dividerLabel = getDateDividerLabel(msg.created_at);

              return (
                <div key={msg.id} className="space-y-1">
                  {isNewDay && (
                    <div className="flex items-center justify-center my-2.5">
                      <span className="text-[10px] font-semibold bg-slate-200/80 text-slate-600 px-3 py-0.5 rounded-full shadow-2xs">
                        {dividerLabel}
                      </span>
                    </div>
                  )}

                  <div className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}>
                    <div className="text-[11px] text-slate-400 mb-0.5 px-1.5 font-medium">
                      {isMe ? 'You' : autoReplyText(msg.message) !== null ? 'MotoCare · Automatic reply' : 'Advisor'} • {timeFormatted}
                    </div>
                    <div
                      className={`max-w-[85%] px-4 py-2.5 rounded-2xl text-xs leading-relaxed ${
                        isMe
                          ? 'bg-orange-500 text-white rounded-br-xs card-elevated font-medium'
                          : 'bg-white border border-slate-200/80 text-slate-800 rounded-bl-xs card-elevated font-normal'
                      }`}
                    >
                      {renderMessageContent(msg.message)}
                    </div>
                  </div>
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
        <div className="px-3.5 pt-3 bg-white border-t border-slate-100 flex gap-1.5 overflow-x-auto no-scrollbar shrink-0" role="group" aria-label="Quick messages">
          {quickMessages.map((quick) => (
            <button
              key={quick.label}
              type="button"
              disabled={sending || loading}
              onClick={() => setInputText(quick.text)}
              className="shrink-0 px-3 py-1.5 rounded-full border border-slate-200 bg-white hover:bg-orange-50 hover:border-orange-200 hover:text-orange-700 text-xs text-slate-600 whitespace-nowrap transition cursor-pointer disabled:opacity-50"
              title="Put this in the message box"
            >
              {quick.label}
            </button>
          ))}
        </div>

        {/* Input Footer Bar */}
        <form
          onSubmit={handleSendMessage}
          className="px-3.5 pt-2.5 pb-3.5 bg-white flex items-center gap-2 shrink-0"
        >
          <input
            type="text"
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            onFocus={() => window.setTimeout(scrollToBottom, 300)}
            maxLength={2000}
            placeholder="Type your message to workshop..."
            className="flex-1 min-w-0 bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-base sm:text-xs text-slate-800 focus:outline-none focus:border-orange-500 focus:bg-white focus:ring-4 focus:ring-orange-500/10 transition"
            disabled={sending || loading}
          />
          <button
            type="submit"
            disabled={sending || !inputText.trim()}
            className="bg-orange-500 hover:bg-orange-600 disabled:opacity-40 text-white px-4 py-2.5 rounded-full text-xs font-semibold flex items-center gap-1.5 transition shrink-0 shadow-sm shadow-orange-500/20 cursor-pointer active:scale-95"
            title="Send Message"
          >
            {sending ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Send className="w-3.5 h-3.5" />
            )}
            <span className="hidden sm:inline">Send</span>
          </button>
        </form>
      </div>
    </div>
    ,
    document.body
  );
}
