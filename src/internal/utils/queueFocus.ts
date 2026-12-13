/**
 * "View" after a motorcycle moves to another Queue list: opens that list and
 * briefly lights up the motorcycle so staff can see where it went.
 * Cards mark themselves with data-ticket-id. Only the ticket id is passed (never names).
 */
export type QueueList = 'todo' | 'inshop' | 'ready' | 'upcoming';

export const QUEUE_FOCUS_EVENT = 'motocare_queue_focus';

export interface QueueFocus {
  tab: QueueList;
  ticketId: string;
}

/** Ask the Queue page to open a list and light up one motorcycle */
export function focusInQueue(tab: QueueList, ticketId: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<QueueFocus>(QUEUE_FOCUS_EVENT, { detail: { tab, ticketId } }));
}

const FLASH_CLASSES = ['ring-2', 'ring-orange-400', 'ring-offset-2', 'rounded-2xl'];

/** Scroll to the card and light it up for a moment. Tries a few times while the list loads. */
export function flashTicketCard(ticketId: string, tries = 10): void {
  if (typeof document === 'undefined') return;
  const el = document.querySelector<HTMLElement>(`[data-ticket-id="${CSS.escape(ticketId)}"]`);
  if (!el) {
    if (tries > 0) setTimeout(() => flashTicketCard(ticketId, tries - 1), 150);
    return;
  }
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  el.classList.add(...FLASH_CLASSES);
  setTimeout(() => el.classList.remove(...FLASH_CLASSES), 2400);
}
