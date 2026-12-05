// Automated tests (npm test). Separate from vite.config.ts, so the website build is not affected.
import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve: {
    alias: {
      // Edge Functions import Deno-style "npm:" packages; in tests they get a pretend Supabase
      // (no network) and the same webhook library from node_modules
      'npm:@supabase/supabase-js@2': path.resolve(import.meta.dirname, 'supabase/scripts/local-test/mock-supabase.mjs'),
      'npm:standardwebhooks@1.0.0': 'standardwebhooks',
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'jsdom',
    setupFiles: ['tests/setup.ts'],
  },
});
