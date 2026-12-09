import { useState } from 'react';

/**
 * Desktop sidebar open or closed to icons only, remembered on this device.
 * The rider portal and the staff/owner console each pass their own key.
 */
export function useSidebarCollapsed(storageKey: string): [boolean, () => void] {
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(storageKey) === '1';
    } catch {
      return false;
    }
  });
  const toggle = () => {
    setCollapsed((closed) => {
      try {
        localStorage.setItem(storageKey, closed ? '0' : '1');
      } catch {
        /* private mode: just not remembered */
      }
      return !closed;
    });
  };
  return [collapsed, toggle];
}
