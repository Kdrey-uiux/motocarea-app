// Runs a Supabase Edge Function in a test: pretend Deno (secrets) and pretend Supabase (in memory).
// The function's "npm:@supabase/supabase-js@2" import is pointed at mock-supabase.mjs (vitest.config.mts).
// @ts-expect-error plain JS helper without types
import { db, authUsers } from '../../supabase/scripts/local-test/mock-supabase.mjs';

export { db, authUsers };

type Handler = (req: Request) => Promise<Response>;

export async function loadFunction(file: string, env: Record<string, string>): Promise<Handler> {
  let handler: Handler | null = null;
  (globalThis as unknown as { Deno: unknown }).Deno = {
    env: { get: (k: string) => env[k] },
    serve: (h: Handler) => {
      handler = h;
    },
  };
  await import(/* @vite-ignore */ file);
  if (!handler) throw new Error(`${file} did not start a server`);
  return handler;
}

export function resetDb(): void {
  for (const table of Object.keys(db)) db[table].length = 0;
  for (const id of Object.keys(authUsers)) delete authUsers[id];
}

/** Philippine calendar date, days from now (YYYY-MM-DD) */
export function manila(days = 0): string {
  return new Date(Date.now() + days * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
}

export function monthsBack(key: string, n: number): string {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 - n, d)).toISOString().slice(0, 10);
}
