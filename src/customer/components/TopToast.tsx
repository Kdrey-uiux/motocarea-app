import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { AlertCircle, BookOpen, CheckCircle2, X } from '../../components/icons';

export interface TopToastMessage {
  /** Changes for every new message, so the same text can show again */
  key: number;
  tone: 'problem' | 'success' | 'info';
  title: string;
  message: string;
}

const LOOK = {
  problem: { icon: AlertCircle, color: 'text-rose-600 bg-rose-100' },
  // Rider screens stay orange, grey and white (no green)
  success: { icon: CheckCircle2, color: 'text-orange-600 bg-orange-50' },
  /** A tip, e.g. where to find the guide again */
  info: { icon: BookOpen, color: 'text-orange-600 bg-orange-50' },
};

/**
 * A short message that slides down from the top, like a phone notification
 * (same look as the notification popup). Closes by itself, or swipe it up / tap X.
 */
export default function TopToast({
  toast,
  onClose,
  seconds = 4,
}: {
  toast: TopToastMessage | null;
  onClose: () => void;
  seconds?: number;
}) {
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(onClose, seconds * 1000);
    return () => clearTimeout(timer);
  }, [toast, onClose, seconds]);

  return createPortal(
    <AnimatePresence>
      {toast && (
        <motion.div
          key={toast.key}
          role={toast.tone === 'problem' ? 'alert' : 'status'}
          initial={{ y: -120, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: -120, opacity: 0 }}
          transition={{ type: 'spring', stiffness: 420, damping: 34 }}
          drag="y"
          dragConstraints={{ top: 0, bottom: 0 }}
          dragElastic={{ top: 0.6, bottom: 0.1 }}
          onDragEnd={(_, info) => {
            if (info.offset.y < -40 || info.velocity.y < -400) onClose();
          }}
          className="fixed z-[60] top-3 inset-x-3 sm:inset-x-auto sm:right-6 sm:top-5 sm:w-[380px] print:hidden"
        >
          <div className="bg-white border border-slate-200/90 rounded-2xl shadow-2xl p-3.5 flex items-start gap-3">
            <span className={`w-10 h-10 rounded-xl ${LOOK[toast.tone].color} flex items-center justify-center shrink-0`}>
              {(() => {
                const Icon = LOOK[toast.tone].icon;
                return <Icon className="w-5 h-5" />;
              })()}
            </span>
            <span className="flex-1 min-w-0">
              <span className="block text-sm font-bold text-slate-900 leading-snug">{toast.title}</span>
              <span className="block text-[13px] text-slate-600 leading-snug mt-0.5">{toast.message}</span>
            </span>
            <button
              type="button"
              onClick={onClose}
              className="w-7 h-7 -mt-1 -mr-1 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center shrink-0 cursor-pointer"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}
