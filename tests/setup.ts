// Safety net for every test: nothing may reach the internet, Supabase or the live site.
// A test that needs fetch (the Edge Function tests) replaces it with a fake on purpose.
import { beforeEach } from 'vitest';

const blockedFetch = (input: unknown) => {
  throw new Error(`Network is blocked in tests (tried: ${String(input)})`);
};

beforeEach(() => {
  globalThis.fetch = blockedFetch as typeof fetch;
  if (typeof localStorage !== 'undefined') localStorage.clear();
});
