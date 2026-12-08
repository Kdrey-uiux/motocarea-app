// Changing your own password: Google-only riders, the current-password check and plain error messages
import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { hasPasswordSignIn, passwordChangeErrorMessage, changeOwnPassword } from '../../src/lib/passwordChange';

describe('who can change a password', () => {
  it('email sign-ups can, Google-only sign-ups cannot', () => {
    expect(hasPasswordSignIn({ app_metadata: { provider: 'email', providers: ['email'] } })).toBe(true);
    expect(hasPasswordSignIn({ app_metadata: { provider: 'google', providers: ['google'] } })).toBe(false);
    // Email account that later linked Google still has a password
    expect(hasPasswordSignIn({ app_metadata: { provider: 'email', providers: ['email', 'google'] } })).toBe(true);
    expect(hasPasswordSignIn({ app_metadata: { provider: 'email' } })).toBe(true);
    expect(hasPasswordSignIn(null)).toBe(false);
  });
});

describe('password change messages', () => {
  it('turns Supabase errors into plain words', () => {
    expect(passwordChangeErrorMessage({ code: 'invalid_credentials' })).toBe('Your current password is incorrect.');
    expect(passwordChangeErrorMessage({ message: 'Current password required when setting new password.' })).toBe(
      'Your current password is incorrect.'
    );
    expect(passwordChangeErrorMessage({ code: 'same_password' })).toMatch(/different/);
    expect(passwordChangeErrorMessage({ code: 'weak_password' })).toMatch(/stronger/);
    expect(passwordChangeErrorMessage({ code: 'over_request_rate_limit' })).toMatch(/Too many tries/);
    expect(passwordChangeErrorMessage({ code: 'something_else', message: 'boom' })).toMatch(/could not be changed/);
  });
});

describe('changeOwnPassword', () => {
  const clientWith = (result: { error: unknown }) => {
    const updateUser = vi.fn().mockResolvedValue({ data: {}, ...result });
    return { client: { auth: { updateUser } } as unknown as SupabaseClient, updateUser };
  };

  it('sends the current password with the new one', async () => {
    const { client, updateUser } = clientWith({ error: null });
    expect(await changeOwnPassword(client, 'Old#Pass1', 'New#Pass2')).toBeNull();
    expect(updateUser).toHaveBeenCalledWith({ password: 'New#Pass2', current_password: 'Old#Pass1' });
  });

  it('stops early without a current password or when nothing changes', async () => {
    const { client, updateUser } = clientWith({ error: null });
    expect(await changeOwnPassword(client, '', 'New#Pass2')).toMatch(/current password/);
    expect(await changeOwnPassword(client, 'Same#Pass1', 'Same#Pass1')).toMatch(/different/);
    expect(updateUser).not.toHaveBeenCalled();
  });

  it('shows a wrong current password plainly', async () => {
    const { client } = clientWith({ error: { code: 'invalid_credentials', message: 'Invalid credentials' } });
    expect(await changeOwnPassword(client, 'Wrong#1', 'New#Pass2')).toBe('Your current password is incorrect.');
  });
});
