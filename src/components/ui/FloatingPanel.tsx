import { useLayoutEffect, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';

const GAP = 6;
const EDGE = 12;

/**
 * A dropdown list that floats above everything (rendered on the page body), so a popup with
 * scrolling content never cuts it off. It sits under the anchor, or above it when there is
 * more room there, and follows the anchor when the page or the popup scrolls.
 */
export default function FloatingPanel({
  anchorRef,
  panelRef,
  maxHeight = 288,
  className = '',
  children,
  role,
  ariaLabel,
}: {
  anchorRef: RefObject<HTMLElement | null>;
  /** So the "tap outside closes it" check can tell the list is part of the field */
  panelRef: RefObject<HTMLDivElement | null>;
  maxHeight?: number;
  className?: string;
  children: ReactNode;
  role?: string;
  ariaLabel?: string;
}) {
  // Placed straight on the element (no state), before the first paint
  useLayoutEffect(() => {
    const place = () => {
      const anchor = anchorRef.current;
      const panel = panelRef.current;
      if (!anchor || !panel) return;
      const r = anchor.getBoundingClientRect();
      const below = window.innerHeight - r.bottom - GAP - EDGE;
      const above = r.top - GAP - EDGE;
      const openUp = below < Math.min(maxHeight, 220) && above > below;
      panel.style.left = `${r.left}px`;
      panel.style.width = `${r.width}px`;
      panel.style.maxHeight = `${Math.max(120, Math.min(maxHeight, openUp ? above : below))}px`;
      if (openUp) {
        panel.style.top = '';
        panel.style.bottom = `${window.innerHeight - r.top + GAP}px`;
      } else {
        panel.style.bottom = '';
        panel.style.top = `${r.bottom + GAP}px`;
      }
      panel.style.visibility = 'visible';
    };
    place();
    window.addEventListener('resize', place);
    // Capture: also when a popup's own content scrolls
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [anchorRef, panelRef, maxHeight]);

  return createPortal(
    <div
      ref={panelRef}
      role={role}
      aria-label={ariaLabel}
      style={{ position: 'fixed', visibility: 'hidden' }}
      className={`z-[80] overflow-y-auto overscroll-contain bg-white border border-slate-200 rounded-2xl shadow-xl animate-in fade-in duration-100 ${className}`}
    >
      {children}
    </div>,
    document.body
  );
}
