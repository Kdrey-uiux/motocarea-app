// Migration 50: typed chat messages get a guessed answer (still waiting for staff) and a daily welcome.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const read = (name: string) =>
  readFileSync(path.resolve(__dirname, '../../supabase/migrations', name), 'utf8').replace(/\r\n/g, '\n');
const fn = (text: string) => {
  const start = text.indexOf('CREATE OR REPLACE FUNCTION public.auto_reply_to_rider()');
  return text.slice(start, text.indexOf('$$ LANGUAGE plpgsql', start));
};

describe('Chat auto reply for typed messages (migration 50)', () => {
  const m50 = fn(read('50_smarter_typed_replies.sql'));
  const m44 = fn(read('44_half_day.sql'));

  it('keeps every answer of migration 44', () => {
    // Each quick question and each answer branch is still there
    for (const line of m44.split('\n').filter((l) => /WHEN 'Hi, |reply := /.test(l))) {
      expect(m50).toContain(line);
    }
  });

  it('a guessed answer is saved as [AUTO_RECEIVED], so staff still see the chat as waiting', () => {
    expect(m50).toMatch(/IF guessed THEN\s+tag := '\[AUTO_RECEIVED\]';/);
  });

  it('welcomes a rider once a day while the shop is open', () => {
    expect(m50).toContain("public.auto_reply_topic(message) = 'welcome'");
    expect(m50).toContain("created_at >= (today::TIMESTAMP AT TIME ZONE 'Asia/Manila')");
  });

  it('understands common Tagalog words', () => {
    for (const word of ['magkano', 'kamusta', 'anong oras', 'saan', 'resched', 'ma-?late']) {
      expect(m50).toContain(word);
    }
  });
});
