import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import type { PasswordOwner } from '../utils/validators';

/**
 * The signed-in person's name and email, so a new password can't contain them
 * (Change password for riders and staff, and the Reset password page).
 */
export function usePasswordOwner(): PasswordOwner {
  const [owner, setOwner] = useState<PasswordOwner>({});

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data } = await supabase.auth.getUser();
      const user = data.user;
      if (!user || cancelled) return;
      const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
      const text = (v: unknown) => (typeof v === 'string' ? v : null);
      const { data: profile } = await supabase.from('profiles').select('full_name').eq('id', user.id).maybeSingle();
      if (cancelled) return;
      setOwner({
        email: user.email ?? null,
        names: [
          profile?.full_name,
          text(meta.full_name),
          text(meta.name),
          text(meta.first_name),
          text(meta.last_name),
          text(meta.given_name),
          text(meta.family_name),
        ],
      });
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return owner;
}
