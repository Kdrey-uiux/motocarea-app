/**
 * Lightweight toast notifications for the workshop console.
 * Call toast.error/success/info from anywhere; <ToastViewport /> (mounted in the
 * console) shows them. Replaces blocking browser alert() popups.
 */
export type ToastType = 'success' | 'error' | 'info';

/** Optional button on the toast, e.g. "View" to open where a motorcycle went */
export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastMessage {
  id: number;
  type: ToastType;
  message: string;
  action?: ToastAction;
}

export const TOAST_EVENT = 'motocare_toast';

let nextId = 1;

function show(type: ToastType, message: string, action?: ToastAction): void {
  if (typeof window === 'undefined') return;
  const detail: ToastMessage = { id: nextId++, type, message, action };
  window.dispatchEvent(new CustomEvent<ToastMessage>(TOAST_EVENT, { detail }));
}

export const toast = {
  success: (message: string, action?: ToastAction) => show('success', message, action),
  error: (message: string) => show('error', message),
  info: (message: string, action?: ToastAction) => show('info', message, action),
};
