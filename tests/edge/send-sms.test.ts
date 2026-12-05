// @vitest-environment node
// send-sms (Supabase Auth "Send SMS" hook) with a pretend database. No text is sent:
// the call to Semaphore is caught and kept in `texts`.
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { Webhook } from 'standardwebhooks';
import { db, loadFunction, resetDb } from './helpers';

const RAW_SECRET = randomBytes(32).toString('base64');
const HOOK_SECRET = `v1,whsec_${RAW_SECRET}`;
let handler: (req: Request) => Promise<Response>;
let texts: { number: string; code: string }[] = [];
let semaphoreOk = true;

beforeAll(async () => {
  handler = await loadFunction(path.resolve(__dirname, '../../supabase/functions/send-sms/index.ts'), {
    SEND_SMS_HOOK_SECRET: HOOK_SECRET,
    SEMAPHORE_API_KEY: 'test',
    SUPABASE_URL: 'http://local',
    SUPABASE_SERVICE_ROLE_KEY: 'local',
  });
});

beforeEach(() => {
  resetDb();
  texts = [];
  semaphoreOk = true;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    if (!String(url).includes('api.semaphore.co')) throw new Error(`Unexpected network call: ${url}`);
    const form = new URLSearchParams(String(init.body));
    if (!semaphoreOk) return new Response('{"senderName":"No active sender name found."}', { status: 500 });
    texts.push({ number: form.get('number') || '', code: form.get('code') || '' });
    return new Response('[{"message_id":1}]', { status: 200 });
  }) as typeof fetch;
});

/** A request signed the way Supabase Auth signs it */
async function hook(payload: unknown, { sign = true } = {}) {
  const body = JSON.stringify(payload);
  const id = `msg_${Math.random().toString(36).slice(2)}`;
  const now = new Date();
  const signature = sign ? new Webhook(RAW_SECRET).sign(id, now, body) : 'v1,invalid';
  const res = await handler(
    new Request('http://local/send-sms', {
      method: 'POST',
      headers: {
        'webhook-id': id,
        'webhook-timestamp': String(Math.floor(now.getTime() / 1000)),
        'webhook-signature': signature,
        'Content-Type': 'application/json',
      },
      body,
    })
  );
  return { status: res.status, body: await res.json() };
}

const addNumber = (phone: string, user = 'u1', otp = '123456') => ({
  user: { id: user, phone: '', phone_change: phone },
  sms: { otp, sms_type: 'phone_change' },
});

describe('send-sms', () => {
  it('refuses a request that Supabase Auth did not sign', async () => {
    const res = await hook(addNumber('639171234567'), { sign: false });
    expect(res.status).toBe(401);
    expect(texts).toHaveLength(0);
  });

  it('texts the code to the new number when a rider adds a number', async () => {
    const res = await hook(addNumber('639171234567'));
    expect(res.status).toBe(200);
    expect(texts).toEqual([{ number: '639171234567', code: '123456' }]);
    expect(db.sms_send_log).toHaveLength(1);
  });

  it('refuses numbers outside the Philippines', async () => {
    const res = await hook(addNumber('14155550123'));
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/Philippine mobile number/);
    expect(texts).toHaveLength(0);
  });

  it('stops after 5 texts to the same number in a day', async () => {
    for (let i = 0; i < 5; i++) expect((await hook(addNumber('639171234567', `u${i}`))).status).toBe(200);
    const sixth = await hook(addNumber('639171234567', 'u9'));
    expect(sixth.status).toBe(429);
    expect(texts).toHaveLength(5);
  });

  it('stops after 8 texts for the same account in a day', async () => {
    for (let i = 0; i < 8; i++) expect((await hook(addNumber(`63917123456${i}`, 'u1'))).status).toBe(200);
    expect((await hook(addNumber('639181234567', 'u1'))).status).toBe(429);
  });

  it('reports a Semaphore problem without logging a text', async () => {
    semaphoreOk = false;
    const res = await hook(addNumber('639171234567'));
    expect(res.status).toBe(502);
    expect(db.sms_send_log).toHaveLength(0);
  });
});
