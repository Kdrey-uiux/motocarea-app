import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { db } from '../../lib/supabase';
import { readSharedSetting, saveSharedSetting, SHARED_SETTINGS } from '../../lib/sharedSettings';
import { InternalTicket, UserRole } from '../types/internal';
import { recordAuditLog } from '../utils/databaseAuditLogger';
import { Send, Loader2, Search, ArrowLeft } from '../../components/icons';
import { BTN_PRIMARY, BTN_SECONDARY, BTN_SECONDARY_SM } from '../../components/ui/buttonStyles';
import { toast } from '../utils/toast';
import { SkeletonGroup, SkeletonRow } from '../../components/ui/Skeleton';
import { AUTO_REPLY_LABEL, findWaitingMessage, isRecordUpdateEcho, isAutoReply, isSystemMessage, summarizeMessage } from '../../utils/systemMessages';
import { fetchMissedSummary, formatPauseDate, MISSED_POLICY, MissedSummary } from '../../lib/missedPolicy';
import { staffQuickReplies } from '../utils/staffQuickReplies';
import { useShopInfo } from '../../utils/shopInfo';

interface InternalMessagesTabProps {
  tickets: InternalTicket[];
  currentStaffName?: string;
  /** Only the owner can block or unblock a rider */
  currentRole?: UserRole;
  /** Customer conversation to open first (e.g. "Reply" from the Action Center) */
  initialUserId?: string;
}

interface ChatMessage {
  id: string;
  ticket_code?: string;
  user_id?: string;
  sender_role: 'customer' | 'staff' | 'admin';
  sender_name?: string;
  message: string;
  created_at: string;
  /** Read by the shop (the rider sees "Seen") */
  is_read?: boolean;
}

interface CustomerConversation {
  userId: string;
  customerName: string;
  customerPhone: string;
  /** Number confirmed by SMS code; null before migration 29 */
  phoneVerified: boolean | null;
  blocked: boolean;
  blockedReason: string | null;
  bikeModel?: string;
  latestMessage: string;
  latestTime: string;
  isResolved?: boolean;
  messages: ChatMessage[];
}



interface ChatProfile {
  full_name: string;
  phone_number: string;
  phone_verified: boolean | null;
  blocked: boolean;
  blocked_reason: string | null;
}

// Postgres error code for a column that does not exist yet (migration 29 not run)
const COLUMN_NOT_FOUND = '42703';

interface ChatData {
  messages: ChatMessage[];
  profiles: Map<string, ChatProfile>;
  bikes: Map<string, string>;
}

/** All chat messages plus the customer names/phones and first bike for each conversation */
async function queryChatData(): Promise<ChatData> {
  const { data, error } = await db().from('messages').select('*').order('created_at', { ascending: true });
  if (error) throw error;
  const messages: ChatMessage[] = ((data || []) as ChatMessage[]).filter((m) => !isRecordUpdateEcho(m));

  const userIds = Array.from(new Set(messages.map((m) => m.user_id).filter(Boolean)));
  const profiles = new Map<string, ChatProfile>();
  const bikes = new Map<string, string>();
  if (userIds.length > 0) {
    type ProfileRow = {
      id: string;
      full_name: string | null;
      phone_number: string | null;
      phone_verified_at?: string | null;
      is_active?: boolean | null;
      blocked_reason?: string | null;
    };
    const [profResult, { data: bikeRows }] = await Promise.all([
      db()
        .from('profiles')
        .select('id, full_name, phone_number, phone_verified_at, is_active, blocked_reason')
        .in('id', userIds),
      db().from('motorcycles').select('user_id, model').in('user_id', userIds),
    ]);
    let profs = profResult.data as ProfileRow[] | null;
    const hasVerification = profResult.error?.code !== COLUMN_NOT_FOUND;
    if (!hasVerification) {
      const basic = await db().from('profiles').select('id, full_name, phone_number, is_active').in('id', userIds);
      profs = basic.data as ProfileRow[] | null;
    }
    profs?.forEach((p) =>
      profiles.set(p.id, {
        full_name: p.full_name || 'Rider Customer',
        phone_number: p.phone_number || 'N/A',
        phone_verified: hasVerification ? Boolean(p.phone_verified_at) : null,
        blocked: p.is_active === false,
        blocked_reason: p.blocked_reason ?? null,
      })
    );
    bikeRows?.forEach((b) => {
      if (b.user_id && !bikes.has(b.user_id)) bikes.set(b.user_id, b.model);
    });
  }
  return { messages, profiles, bikes };
}

/** "10:01 PM" for today, "Oct 18" for older messages */
function shortTime(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/** Divider label between days in a chat: Today, Yesterday, or the date */
function dayLabel(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

export default function InternalMessagesTab({
  tickets,
  currentStaffName = 'Workshop Reception',
  currentRole,
  initialUserId,
}: InternalMessagesTabProps) {
  const [chatData, setChatData] = useState<ChatData | null>(null);
  // Owner: the rider whose Block / Unblock panel is open, and the reason typed
  const [blockPanelFor, setBlockPanelFor] = useState<string | null>(null);
  const [blockReason, setBlockReason] = useState('');
  const [blockSaving, setBlockSaving] = useState(false);
  const [pickedUserId, setSelectedUserId] = useState<string | null>(initialUserId ?? null);
  const [inputText, setInputText] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [activeSubTab, setActiveSubTab] = useState<'ACTIVE' | 'ARCHIVED'>('ACTIVE');
  const [listSearch, setListSearch] = useState('');
  // Resolved chats are shared across all staff devices via Supabase app_settings
  const [resolvedIds, setResolvedIds] = useState<string[]>(() =>
    readSharedSetting<string[]>(SHARED_SETTINGS.resolvedConversations, [])
  );

  useEffect(() => {
    const handleResolvedChange = () => {
      setResolvedIds(readSharedSetting<string[]>(SHARED_SETTINGS.resolvedConversations, []));
    };
    window.addEventListener(SHARED_SETTINGS.resolvedConversations.event, handleResolvedChange);
    return () => window.removeEventListener(SHARED_SETTINGS.resolvedConversations.event, handleResolvedChange);
  }, []);

  const chatBoxRef = useRef<HTMLDivElement>(null);

  const toggleResolved = (userId: string) => {
    const updated = resolvedIds.includes(userId)
      ? resolvedIds.filter((id) => id !== userId)
      : [...resolvedIds, userId];
    setResolvedIds(updated);
    saveSharedSetting(SHARED_SETTINGS.resolvedConversations, updated, currentStaffName).then((res) => {
      if (!res.success) {
        toast.error('Error: ' + (res.error || 'Failed to save conversation status.'));
      }
    });
  };

  // Fetch messages (+ names and bikes) from Supabase; conversations are built below
  const fetchMessages = useCallback(() => {
    return queryChatData()
      .then(setChatData)
      .catch((err) => console.error('Failed to load chat:', err))
      .finally(() => setLoading(false));
  }, []);

  // Owner only: block a rider (no booking, no chat) or let them back in
  const isOwner = currentRole === 'admin';
  const setRiderBlocked = async (convo: CustomerConversation, block: boolean) => {
    const reason = blockReason.trim();
    if (block && reason.length < 5) {
      toast.error('Write the reason (at least 5 characters). It is shown to the rider.');
      return;
    }
    setBlockSaving(true);
    const { data, error } = await db()
      .from('profiles')
      .update(block ? { is_active: false, blocked_reason: reason } : { is_active: true })
      .eq('id', convo.userId)
      .eq('role', 'customer')
      .select('id');
    if (error || !data?.length) {
      setBlockSaving(false);
      toast.error(
        error?.code === COLUMN_NOT_FOUND
          ? 'Blocking is not set up yet. Run migration 29 in Supabase first.'
          : error?.message || 'The rider could not be changed. Refresh and try again.'
      );
      return;
    }
    await recordAuditLog({
      ticketCode: 'RIDER',
      action: block ? 'RIDER_BLOCKED' : 'RIDER_UNBLOCKED',
      actor: currentStaffName,
      details: block
        ? `Blocked rider ${convo.customerName} (${convo.customerPhone}). Reason: ${reason}`
        : `Unblocked rider ${convo.customerName} (${convo.customerPhone}).`,
      previousValue: block ? 'Active' : 'Blocked',
      newValue: block ? 'Blocked' : 'Active',
    });
    setBlockSaving(false);
    setBlockPanelFor(null);
    setBlockReason('');
    toast.success(block ? `${convo.customerName} is blocked.` : `${convo.customerName} can book and chat again.`);
    fetchMessages();
  };

  const conversations = useMemo<CustomerConversation[]>(() => {
    if (!chatData) return [];
    const userMap = new Map<string, ChatMessage[]>();
    chatData.messages.forEach((msg) => {
      const uid = msg.user_id || 'guest-rider';
      if (!userMap.has(uid)) userMap.set(uid, []);
      userMap.get(uid)!.push(msg);
    });

    const convList: CustomerConversation[] = [];
    userMap.forEach((msgs, uid) => {
      const matchingTicket = tickets.find((t) => t.user_id === uid);
      const profile = chatData.profiles.get(uid);
      const last = msgs[msgs.length - 1];
      convList.push({
        userId: uid,
        customerName: matchingTicket?.customer_name || profile?.full_name || 'Rider Customer',
        customerPhone: matchingTicket?.customer_phone || profile?.phone_number || 'N/A',
        phoneVerified: profile ? profile.phone_verified : null,
        blocked: profile?.blocked ?? false,
        blockedReason: profile?.blocked_reason ?? null,
        bikeModel: matchingTicket?.motorcycles?.model || chatData.bikes.get(uid) || '',
        latestMessage: last?.message || '',
        latestTime: last?.created_at || '',
        isResolved: resolvedIds.includes(uid),
        messages: msgs,
      });
    });
    return convList.sort((x, y) => new Date(y.latestTime).getTime() - new Date(x.latestTime).getTime());
  }, [chatData, tickets, resolvedIds]);

  // Until staff pick a chat, the newest conversation is open
  const selectedUserId = pickedUserId ?? conversations[0]?.userId ?? null;

  useEffect(() => {
    fetchMessages();

    // Realtime chat subscription
    const realtimeClient = db();
    const messageChannel = realtimeClient
      .channel('internal_messages_realtime')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, () => {
        fetchMessages();
      })
      .subscribe();

    // 10s resilient polling fallback (Audit Loophole #7)
    const pollInterval = setInterval(fetchMessages, 10000);

    return () => {
      realtimeClient.removeChannel(messageChannel);
      clearInterval(pollInterval);
    };
  }, [fetchMessages]);

  const scrolledChatRef = useRef<string | null>(null);
  useEffect(() => {
    // Scroll only the chat box, not the whole page (scrollIntoView also moved the page up on phones).
    // Jump straight to the latest message when a chat opens; glide only for new messages.
    const box = chatBoxRef.current;
    if (!box) return;
    // On phones the chat box stays hidden until a chat is tapped, so tapping counts as opening it
    const chatKey = `${pickedUserId ?? ''}|${selectedUserId ?? ''}`;
    const opened = scrolledChatRef.current !== chatKey;
    scrolledChatRef.current = chatKey;
    box.scrollTo({ top: box.scrollHeight, behavior: opened ? 'auto' : 'smooth' });
  }, [pickedUserId, selectedUserId, conversations]);

  const activeConversations = useMemo(() => {
    return conversations.filter((c) => !resolvedIds.includes(c.userId));
  }, [conversations, resolvedIds]);

  const archivedConversations = useMemo(() => {
    return conversations.filter((c) => resolvedIds.includes(c.userId));
  }, [conversations, resolvedIds]);

  // Quick replies that fit the open rider's booking (filled in with their motorcycle and date)
  const shop = useShopInfo();
  const quick = useMemo(() => {
    if (!pickedUserId) return null;
    const riderTickets = tickets.filter((t) => t.user_id === pickedUserId);
    const lastRider = [...(chatData?.messages ?? [])]
      .filter((m) => m.user_id === pickedUserId && m.sender_role === 'customer')
      .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
    return staffQuickReplies(riderTickets, shop, lastRider?.message ?? null);
  }, [pickedUserId, tickets, chatData, shop]);

  // Online-booking pause of the open rider (3 missed bookings in 90 days)
  const [pauseInfo, setPauseInfo] = useState<{ userId: string; summary: MissedSummary | null } | null>(null);
  const [liftingPause, setLiftingPause] = useState(false);
  const openUserId = pickedUserId;
  useEffect(() => {
    if (!openUserId) return;
    let cancelled = false;
    fetchMissedSummary(openUserId).then((summary) => {
      if (!cancelled) setPauseInfo({ userId: openUserId, summary });
    });
    return () => {
      cancelled = true;
    };
  }, [openUserId]);

  // Owner only: let a paused rider book online again before the 30 days are up
  const liftBookingPause = async (convo: CustomerConversation) => {
    setLiftingPause(true);
    const { data, error } = await db()
      .from('profiles')
      .update({ booking_pause_lifted_at: new Date().toISOString() })
      .eq('id', convo.userId)
      .eq('role', 'customer')
      .select('id');
    if (error || !data?.length) {
      setLiftingPause(false);
      toast.error(
        error?.code === COLUMN_NOT_FOUND
          ? 'The missed booking policy is not set up yet. Run migration 35 in Supabase first.'
          : error?.message || 'The pause could not be lifted. Refresh and try again.'
      );
      return;
    }
    await recordAuditLog({
      ticketCode: 'RIDER',
      action: 'BOOKING_PAUSE_LIFTED',
      actor: currentStaffName,
      details: `Lifted the online booking pause of ${convo.customerName} (${convo.customerPhone}).`,
    });
    setPauseInfo({ userId: convo.userId, summary: await fetchMissedSummary(convo.userId) });
    setLiftingPause(false);
    toast.success(`${convo.customerName} can book online again.`);
  };

  const currentConvo = useMemo(() => {
    return conversations.find((c) => c.userId === selectedUserId);
  }, [conversations, selectedUserId]);

  // Opening a chat marks the rider's messages as read, so the rider sees "Seen"
  useEffect(() => {
    if (!selectedUserId || !chatData || document.visibilityState !== 'visible') return;
    const unread = chatData.messages.some((m) => m.user_id === selectedUserId && m.sender_role === 'customer' && m.is_read === false);
    if (!unread) return;
    db()
      .from('messages')
      .update({ is_read: true })
      .eq('user_id', selectedUserId)
      .eq('sender_role', 'customer')
      .eq('is_read', false)
      .then(({ error }) => {
        if (error) console.warn('Could not mark the chat as read:', error.message);
      });
  }, [selectedUserId, chatData]);

  const handleSendMessage = async (customText?: string) => {
    const textToSend = customText || inputText;
    if (!textToSend.trim() || !selectedUserId) return;

    setSending(true);
    try {
      // 1. Attempt insert with sender_name
      let { error } = await db().from('messages').insert({
        user_id: selectedUserId,
        sender_role: 'staff',
        sender_name: currentStaffName,
        message: textToSend.trim(),
      });

      // 2. Fallback without sender_name if column not in schema cache
      if (error && (error.code === 'PGRST204' || error.message?.includes('sender_name'))) {
        const fallback = await db().from('messages').insert({
          user_id: selectedUserId,
          sender_role: 'staff',
          message: textToSend.trim(),
        });
        error = fallback.error;
      }

      if (error) {
        if (error.code === '42501' || error.message?.includes('policy')) {
          throw new Error("Your account can't send replies right now. Refresh the page or sign in again.");
        }
        throw error;
      }

      setInputText('');
      await fetchMessages();
    } catch (err: unknown) {
      console.error('Failed to send message:', err);
      toast.error(err instanceof Error ? err.message : 'Failed to send message. Please verify network connection.');
    } finally {
      setSending(false);
    }
  };

  const listedConversations = (activeSubTab === 'ACTIVE' ? activeConversations : archivedConversations).filter((c) => {
    const q = listSearch.trim().toLowerCase();
    if (!q) return true;
    return [c.customerName, c.bikeModel, c.customerPhone].some((f) => (f || '').toLowerCase().includes(q));
  });

  // Messages grouped by calendar day, for the date dividers in the chat
  const messageGroups = useMemo(() => {
    if (!currentConvo) return [];
    const groups: { day: string; messages: ChatMessage[] }[] = [];
    currentConvo.messages.forEach((msg) => {
      const day = new Date(msg.created_at).toDateString();
      const last = groups[groups.length - 1];
      if (last && last.day === day) last.messages.push(msg);
      else groups.push({ day, messages: [msg] });
    });
    return groups;
  }, [currentConvo]);

  return (
    // Fills the screen below the top bar and the page title (InternalConsole)
    <div className="grid grid-cols-1 md:grid-cols-12 gap-4 h-[calc(100dvh-11rem)] sm:h-[calc(100dvh-13.5rem)] lg:h-[calc(100dvh-12rem)] min-h-[32rem]">
      {/* Left: conversations (hidden on phones while a chat is open) */}
      <div
        className={`md:col-span-5 lg:col-span-4 bg-white border border-slate-200/70 rounded-2xl sm:rounded-[1.75rem] card-elevated flex-col overflow-hidden min-h-0 ${
          pickedUserId ? 'hidden md:flex' : 'flex'
        }`}
      >
        <div className="px-4 pt-4 pb-3 space-y-3 border-b border-slate-100">
          {/* Open and resolved chats (the list updates by itself) */}
          <div className="flex items-center p-1 bg-slate-100 rounded-full">
            {(
              [
                { id: 'ACTIVE', label: 'Open', count: activeConversations.length },
                { id: 'ARCHIVED', label: 'Resolved', count: archivedConversations.length },
              ] as const
            ).map((tab) => {
              const selected = activeSubTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveSubTab(tab.id)}
                  aria-pressed={selected}
                  className={`flex-1 py-1.5 rounded-full text-sm flex items-center justify-center gap-1.5 transition cursor-pointer ${
                    selected ? 'bg-white text-slate-900 font-semibold shadow-xs' : 'text-slate-500 hover:text-slate-900 font-medium'
                  }`}
                >
                  {tab.label}
                  <span className="text-xs text-slate-400 tabular-nums">{tab.count}</span>
                </button>
              );
            })}
          </div>
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={listSearch}
              onChange={(e) => setListSearch(e.target.value)}
              placeholder="Search name, motorcycle, phone"
              className="w-full bg-slate-50 focus:bg-white border border-slate-200 rounded-full pl-9 pr-3 py-2 text-sm text-slate-900 placeholder:not-italic placeholder:text-slate-400 focus:outline-none focus:border-orange-500 focus:ring-4 focus:ring-orange-500/10 transition"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto thin-scrollbar p-2 space-y-0.5">
          {loading ? (
            <SkeletonGroup label="Loading conversations">
              {[0, 1, 2, 3, 4].map((i) => (
                <SkeletonRow key={i} />
              ))}
            </SkeletonGroup>
          ) : listedConversations.length === 0 ? (
            <div className="p-8 text-center">
              <p className="text-sm text-slate-500">
                {listSearch.trim()
                  ? 'No conversation matches your search.'
                  : activeSubTab === 'ACTIVE'
                  ? 'No open conversations.'
                  : 'No resolved conversations yet.'}
              </p>
            </div>
          ) : (
            listedConversations.map((c) => {
              const isSelected = selectedUserId === c.userId;
              const last = c.messages[c.messages.length - 1];
              const waiting = !c.isResolved && findWaitingMessage([...c.messages].reverse()) !== null;
              const preview = last
                ? isAutoReply(last)
                  ? `${AUTO_REPLY_LABEL}: ${summarizeMessage(last.message)}`
                  : `${last.sender_role === 'customer' ? '' : 'You: '}${summarizeMessage(last.message)}`
                : 'No message yet';
              return (
                <button
                  key={c.userId}
                  type="button"
                  onClick={() => setSelectedUserId(c.userId)}
                  className={`w-full text-left px-3 py-2.5 rounded-2xl flex items-center gap-3 transition cursor-pointer ${
                    isSelected ? 'bg-slate-100' : 'hover:bg-slate-50'
                  }`}
                >
                  <span
                    className={`w-12 h-12 rounded-full flex items-center justify-center font-bold text-base shrink-0 ${
                      isSelected ? 'bg-gradient-to-tr from-orange-500 to-amber-400 text-white' : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {c.customerName.charAt(0).toUpperCase()}
                  </span>
                  <span className="flex-1 min-w-0">
                    <span className="flex items-center justify-between gap-2">
                      <span className={`text-sm text-slate-900 truncate ${waiting ? 'font-bold' : 'font-semibold'}`}>{c.customerName}</span>
                      {/* Orange time = waiting for your reply */}
                      <span className={`text-[11px] shrink-0 ${waiting ? 'text-orange-600 font-semibold' : 'text-slate-400'}`}>
                        {shortTime(c.latestTime)}
                      </span>
                    </span>
                    {c.bikeModel && <span className="block text-xs text-slate-400 truncate">{c.bikeModel}</span>}
                    <span className={`mt-0.5 block text-sm truncate ${waiting ? 'text-slate-900 font-medium' : 'text-slate-500'}`}>
                      {preview}
                    </span>
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Right: the open conversation (on phones only when one is picked) */}
      <div
        className={`md:col-span-7 lg:col-span-8 bg-white border border-slate-200/70 rounded-2xl sm:rounded-[1.75rem] card-elevated flex-col overflow-hidden min-h-0 ${
          pickedUserId ? 'flex' : 'hidden md:flex'
        }`}
      >
        {currentConvo ? (
          <>
            {/* Chat header */}
            <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => setSelectedUserId(null)}
                  className="md:hidden w-9 h-9 -ml-1 rounded-full flex items-center justify-center text-slate-500 hover:bg-slate-100 cursor-pointer shrink-0"
                  aria-label="Back to conversations"
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>
                <span className="w-10 h-10 rounded-full bg-gradient-to-tr from-orange-500 to-amber-400 text-white flex items-center justify-center font-bold shrink-0">
                  {currentConvo.customerName.charAt(0).toUpperCase()}
                </span>
                <div className="min-w-0">
                  <h3 className="font-display text-base font-bold tracking-tight text-slate-900 truncate">
                    {currentConvo.customerName}
                  </h3>
                  {/* Motorcycle, then the number (tap to call); each line cuts off on its own on small screens */}
                  {currentConvo.bikeModel && <p className="text-xs text-slate-500 truncate">{currentConvo.bikeModel}</p>}
                  <p className="text-xs text-slate-500 truncate">
                    {currentConvo.customerPhone && currentConvo.customerPhone !== 'N/A' && (
                      <a href={`tel:${currentConvo.customerPhone}`} className="hover:text-orange-600" title="Call the customer">
                        {currentConvo.customerPhone}
                      </a>
                    )}
                    {currentConvo.blocked ? (
                      <span className="ml-1.5 font-semibold text-rose-600">Blocked</span>
                    ) : currentConvo.phoneVerified === true ? (
                      <span className="ml-1.5 font-medium text-emerald-600" title="Mobile number verified by text code">
                        ✓<span className="hidden sm:inline"> Verified</span>
                      </span>
                    ) : null}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {isOwner && currentConvo.userId !== 'guest-rider' && (
                  <button
                    type="button"
                    onClick={() => {
                      setBlockReason('');
                      setBlockPanelFor(blockPanelFor === currentConvo.userId ? null : currentConvo.userId);
                    }}
                    aria-expanded={blockPanelFor === currentConvo.userId}
                    className={`${BTN_SECONDARY_SM} ${currentConvo.blocked ? '' : '!text-rose-600'}`}
                    title={currentConvo.blocked ? 'Let this rider book and chat again' : 'Stop this rider from booking and chatting'}
                  >
                    {currentConvo.blocked ? 'Unblock' : 'Block'}
                  </button>
                )}
                <button type="button" onClick={() => toggleResolved(currentConvo.userId)} className={BTN_SECONDARY_SM}>
                  {resolvedIds.includes(currentConvo.userId) ? 'Reopen' : 'Resolve'}
                </button>
              </div>
            </div>

            {/* Owner: block / unblock this rider */}
            {isOwner && blockPanelFor === currentConvo.userId && (
              <div className="px-4 sm:px-6 py-3 border-b border-slate-100 bg-slate-50/60 space-y-2">
                {currentConvo.blocked ? (
                  <>
                    <p className="text-sm text-slate-700">
                      <span className="font-semibold">Unblock {currentConvo.customerName}?</span> They can book and send
                      messages again.
                      {currentConvo.blockedReason ? ` Blocked for: ${currentConvo.blockedReason}` : ''}
                    </p>
                  </>
                ) : (
                  <>
                    <p className="text-sm text-slate-700">
                      <span className="font-semibold">Block {currentConvo.customerName}?</span> They can&apos;t book or send
                      messages until you unblock them. Their bookings that are not at the shop yet are cancelled.
                    </p>
                    <label htmlFor="block-reason" className="sr-only">
                      Reason
                    </label>
                    <input
                      id="block-reason"
                      value={blockReason}
                      maxLength={200}
                      onChange={(e) => setBlockReason(e.target.value)}
                      placeholder="Reason, shown to the rider (e.g. fake name and number)"
                      className="w-full bg-white border border-slate-200 rounded-2xl px-3.5 py-2.5 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-orange-500"
                    />
                  </>
                )}
                <div className="flex justify-end gap-2">
                  <button type="button" disabled={blockSaving} onClick={() => setBlockPanelFor(null)} className={BTN_SECONDARY}>
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={blockSaving}
                    onClick={() => setRiderBlocked(currentConvo, !currentConvo.blocked)}
                    className={
                      currentConvo.blocked
                        ? BTN_PRIMARY
                        : 'inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-full bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold transition active:scale-95 cursor-pointer disabled:opacity-50'
                    }
                  >
                    {blockSaving && <Loader2 className="w-4 h-4 animate-spin" />}
                    {currentConvo.blocked ? 'Yes, unblock' : 'Yes, block rider'}
                  </button>
                </div>
              </div>
            )}

            {/* Missed booking policy: paused riders (all staff see it; the owner can lift it) */}
            {pauseInfo?.userId === currentConvo.userId && pauseInfo.summary?.pausedUntil && (
              <div className="px-4 sm:px-6 py-3 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <p className="text-sm text-slate-700">
                  <span className="font-semibold text-rose-600">
                    Online booking paused until {formatPauseDate(pauseInfo.summary.pausedUntil)}
                  </span>{' '}
                  · {pauseInfo.summary.missedCount} missed in {MISSED_POLICY.windowDays} days
                </p>
                {isOwner && (
                  <button
                    type="button"
                    disabled={liftingPause}
                    onClick={() => liftBookingPause(currentConvo)}
                    className={BTN_SECONDARY}
                  >
                    {liftingPause ? 'Lifting…' : 'Lift pause'}
                  </button>
                )}
              </div>
            )}

            {/* Messages, like Messenger: rider on the left (one avatar per group), the shop on the right */}
            <div ref={chatBoxRef} className="flex-1 overflow-y-auto thin-scrollbar px-3 sm:px-6 py-4 bg-white flex flex-col">
              {/* Few messages sit at the bottom, next to the message box */}
              <div className="mt-auto">
              {messageGroups.map((group) => (
                <div key={group.day}>
                  <p className="pt-4 pb-2 first:pt-0 text-center text-[11px] font-semibold text-slate-400">
                    {dayLabel(group.messages[0].created_at)}
                  </p>

                  {group.messages.map((msg, i) => {
                    const time = new Date(msg.created_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
                    // One group = same sender, less than 10 minutes apart
                    const who = (m: typeof msg) => (isAutoReply(m) ? 'auto' : m.sender_role === 'customer' ? 'rider' : `staff:${m.sender_name || ''}`);
                    const gap = (a: typeof msg, b: typeof msg) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
                    const prev = group.messages[i - 1];
                    const next = group.messages[i + 1];
                    const firstOfRun = !prev || who(prev) !== who(msg) || gap(prev, msg) >= 10 * 60 * 1000;
                    const lastOfRun = !next || who(next) !== who(msg) || gap(msg, next) >= 10 * 60 * 1000;

                    // Automatic messages (auto replies, reminders, reschedules, record updates) are grey;
                    // staff messages are solid orange; the rider's are white
                    const auto = isAutoReply(msg);
                    const isShop = msg.sender_role === 'staff' || msg.sender_role === 'admin';
                    const text = isSystemMessage(msg.message) ? summarizeMessage(msg.message) : msg.message;
                    // Rounded like Messenger: the corner next to the avatar side is tighter inside a group
                    const corners = isShop
                      ? `${firstOfRun ? '' : 'rounded-tr-md'} ${lastOfRun ? '' : 'rounded-br-md'}`
                      : `${firstOfRun ? '' : 'rounded-tl-md'} ${lastOfRun ? '' : 'rounded-bl-md'}`;
                    return (
                      <div key={msg.id} className={firstOfRun ? 'pt-3' : 'pt-0.5'}>
                        {/* Who sent it (shop side): staff name or Auto reply */}
                        {isShop && firstOfRun && (
                          <p className="mb-1 pr-1 text-right text-[11px] font-semibold text-slate-400">
                            {auto ? AUTO_REPLY_LABEL : msg.sender_name || 'Workshop staff'}
                          </p>
                        )}
                        <div className={`flex items-end gap-2 ${isShop ? 'justify-end' : 'justify-start'}`}>
                          {!isShop &&
                            (lastOfRun ? (
                              <span className="w-7 h-7 rounded-full bg-slate-200 text-slate-600 text-xs font-bold flex items-center justify-center shrink-0">
                                {currentConvo.customerName.charAt(0).toUpperCase()}
                              </span>
                            ) : (
                              <span className="w-7 shrink-0" aria-hidden="true" />
                            ))}
                          <div
                            className={`min-w-0 max-w-[80%] sm:max-w-[65%] px-3.5 py-2 text-sm leading-relaxed whitespace-pre-wrap break-words rounded-2xl ${corners} ${
                              auto
                                ? 'bg-slate-100 text-slate-700'
                                : isShop
                                ? 'bg-orange-500 text-white'
                                : 'bg-white text-slate-900 border border-slate-200'
                            }`}
                          >
                            {text}
                          </div>
                        </div>
                        {lastOfRun && (
                          <p className={`mt-1 text-[11px] text-slate-400 ${isShop ? 'pr-1 text-right' : 'pl-10'}`}>{time}</p>
                        )}
                      </div>
                    );
                  })}
                </div>
              ))}
              </div>
            </div>

            {/* Quick replies + composer */}
            <div className="border-t border-slate-100 bg-white px-3 sm:px-4 pt-3 pb-3 space-y-2.5">
              <div className="flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {(quick?.replies.length ?? 0) > 0 && <span className="hidden sm:inline text-xs text-slate-400 shrink-0 pr-1">Quick replies</span>}
                {(quick?.replies ?? []).map((reply) => {
                  const suggested = reply.key === quick?.suggestedKey;
                  return (
                    <button
                      key={reply.key}
                      type="button"
                      disabled={sending}
                      onClick={() => setInputText(reply.text)}
                      className={`px-3 py-1.5 rounded-full border text-xs whitespace-nowrap transition cursor-pointer shrink-0 disabled:opacity-50 ${
                        suggested
                          ? 'border-orange-300 bg-orange-50 text-orange-700 font-semibold'
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-orange-50 hover:border-orange-200 hover:text-orange-700'
                      }`}
                      title={suggested ? 'Answers their last question. Puts it in the message box.' : 'Put this in the message box'}
                    >
                      {reply.text}
                    </button>
                  );
                })}
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  placeholder={`Message ${currentConvo.customerName.split(' ')[0]}…`}
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && handleSendMessage()}
                  className="flex-1 bg-slate-50 focus:bg-white border border-slate-200 rounded-full px-4 py-2.5 text-sm text-slate-900 placeholder:not-italic placeholder:text-slate-400 focus:outline-none focus:border-orange-500 focus:ring-4 focus:ring-orange-500/10 transition"
                />
                <button
                  type="button"
                  disabled={sending || !inputText.trim()}
                  onClick={() => handleSendMessage()}
                  className="w-11 h-11 rounded-full bg-orange-500 hover:bg-orange-600 disabled:opacity-40 text-white flex items-center justify-center transition cursor-pointer shadow-md shadow-orange-500/25 active:scale-95 shrink-0"
                  aria-label="Send message"
                >
                  {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                </button>
              </div>
            </div>
          </>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
            <p className="font-display font-bold text-slate-900">No conversation open</p>
            <p className="text-sm text-slate-500">Pick a customer on the left to read and reply.</p>
          </div>
        )}
      </div>
    </div>
  );
}
