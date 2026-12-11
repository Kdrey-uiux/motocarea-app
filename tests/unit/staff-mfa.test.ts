// Two-step sign-in (MFA) of staff and the owner (migration 45)
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { cleanMfaCode, getMfaState, listMfaDevices, mfaErrorMessage, startMfaSetup, verifyMfaCode } from '../../src/lib/mfa';

const asClient = (c: unknown) => c as SupabaseClient;
const withState = (result: unknown) => asClient({ rpc: vi.fn().mockResolvedValue(result) });
const withMfa = (mfa: unknown) => asClient({ auth: { mfa } });
const WRONG = { code: 'mfa_verification_failed', message: 'Invalid TOTP code entered' };

describe('where an account is in two-step sign-in', () => {
  it('follows the database', async () => {
    for (const state of ['ok', 'code', 'setup', 'off']) {
      expect(await getMfaState(withState({ data: state, error: null }))).toBe(state);
    }
  });

  it('is off only when migration 45 has not run; any other problem stops the sign-in', async () => {
    expect(await getMfaState(withState({ data: null, error: { code: 'PGRST202', message: 'x' } }))).toBe('off');
    await expect(getMfaState(withState({ data: null, error: { message: 'Failed to fetch' } }))).rejects.toThrow(/internet/);
    await expect(getMfaState(withState({ data: 'hmm', error: null }))).rejects.toThrow();
  });
});

describe('the code', () => {
  it('keeps six digits', () => {
    expect(cleanMfaCode('123 456')).toBe('123456');
    expect(cleanMfaCode('12a34567')).toBe('123456');
  });

  it('works from the main or the backup phone', async () => {
    const listFactors = vi.fn().mockResolvedValue({ data: { totp: [{ id: 'main' }, { id: 'backup' }] }, error: null });
    const right = (id: string) => vi.fn().mockImplementation(async (a) => ({ error: a.factorId === id ? null : WRONG }));
    expect(await verifyMfaCode(withMfa({ listFactors, challengeAndVerify: right('main') }), '123456')).toBeNull();
    expect(await verifyMfaCode(withMfa({ listFactors, challengeAndVerify: right('backup') }), '123456')).toBeNull();
    expect(await verifyMfaCode(withMfa({ listFactors, challengeAndVerify: right('none') }), '123456')).toMatch(/Wrong code/);
  });

  it('never passes an account without a phone', async () => {
    const listFactors = vi.fn().mockResolvedValue({ data: { totp: [] }, error: null });
    expect(await verifyMfaCode(withMfa({ listFactors }), '123456')).toMatch(/sign in again/);
  });

  it('explains problems in plain words', () => {
    expect(mfaErrorMessage({ code: 'over_request_rate_limit' })).toMatch(/Too many tries/);
    expect(mfaErrorMessage({ message: 'Failed to fetch' })).toMatch(/internet/);
    expect(mfaErrorMessage({ message: 'AuthApiError 500' })).not.toMatch(/500/);
  });
});

describe('the phones', () => {
  it('a new setup clears the unfinished ones, never a working phone', async () => {
    const unenroll = vi.fn().mockResolvedValue({ error: null });
    const client = withMfa({
      listFactors: vi.fn().mockResolvedValue({ data: { all: [{ id: 'ok', status: 'verified' }, { id: 'half', status: 'unverified' }] } }),
      unenroll,
      enroll: vi.fn().mockResolvedValue({ data: { id: 'new', totp: { uri: 'otpauth://x', secret: 'S' } }, error: null }),
    });
    expect(await startMfaSetup(client)).toEqual({ factorId: 'new', uri: 'otpauth://x', secret: 'S' });
    expect(unenroll.mock.calls).toEqual([[{ factorId: 'half' }]]);
  });

  it('are listed oldest first', async () => {
    const totp = [{ id: 'b', created_at: '2026-12-13' }, { id: 'a', created_at: '2026-12-12' }];
    const list = await listMfaDevices(withMfa({ listFactors: vi.fn().mockResolvedValue({ data: { totp }, error: null }) }));
    expect(list?.map((d) => d.id)).toEqual(['a', 'b']);
  });
});

describe('the database (migration 45)', () => {
  const sql = readFileSync('supabase/migrations/45_staff_mfa.sql', 'utf8');

  it('asks for the code in both staff checks, and starts switched off', () => {
    expect(sql.match(/AND public\.staff_mfa_state\(\) IN \('ok', 'off'\)/g)).toHaveLength(2);
    expect(sql).toContain("VALUES ('staff_mfa', false)");
    expect(sql).toContain('ON CONFLICT (key) DO NOTHING');
  });

  it('only the owner can reset, and only staff', () => {
    expect(sql).toContain("WHERE id = p_user_id AND role = 'staff'");
    expect(sql).toContain('IF NOT public.is_admin() THEN');
  });
});
