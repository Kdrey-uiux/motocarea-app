// LOCAL TEST of the maintenance reminders and monthly care tips in supabase/functions/notify-customer/index.ts
// Runs the real function code on this computer with a pretend database.
// Nothing is deployed, no email is sent, and Supabase is not touched.
//
//   node supabase/scripts/local-test/test-maintenance.mjs
//
// The emails it would send are saved as HTML files in supabase/scripts/local-test/output/
import { registerHooks } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(here, 'output');
mkdirSync(OUT, { recursive: true });

// 1. Point the function's Supabase import at the pretend client
const mockUrl = pathToFileURL(path.join(here, 'mock-supabase.mjs')).href;
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('npm:@supabase/supabase-js')) return { url: mockUrl, shortCircuit: true };
    return next(specifier, context);
  },
});
const { db, authUsers } = await import(mockUrl);

// 2. Pretend Deno (secrets) and catch the request handler
const env = {
  NOTIFY_SECRET: 'local-test',
  RESEND_API_KEY: 'not-used-locally',
  NOTIFY_FROM_EMAIL: 'MotoCare <notifications@motocare.live>',
  SITE_URL: 'https://www.motocare.live',
  SUPABASE_URL: 'http://local',
  SUPABASE_SERVICE_ROLE_KEY: 'local',
};
let handler;
globalThis.Deno = { env: { get: (k) => env[k] }, serve: (h) => (handler = h) };

// 3. Instead of sending through Resend, save each email as a file
const sent = [];
globalThis.fetch = async (url, init) => {
  if (!String(url).includes('api.resend.com')) throw new Error(`Unexpected network call: ${url}`);
  const { to, subject, html } = JSON.parse(init.body);
  const file = `${String(sent.length + 1).padStart(2, '0')}-${subject.replace(/[^a-z0-9]+/gi, '-').slice(0, 60)}.html`;
  writeFileSync(path.join(OUT, file), html);
  sent.push({ to, subject, file });
  return new Response('{"id":"local"}', { status: 200 });
};

// 4. Sample data, relative to today in the Philippines
const manila = (days = 0) => new Date(Date.now() + days * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
const monthsBack = (key, n) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 - n, d)).toISOString().slice(0, 10);
};
const releasedOn = (key) => `${key}T03:00:00Z`; // 11:00 AM in the Philippines
const in7 = monthsBack(manila(7), 6); // released 6 months before (today + 7) -> due next week
const today = monthsBack(manila(0), 6); // released 6 months before today -> due today

const rider = (id, name, email, active = true) => {
  db.profiles.push({ id, full_name: name, email, is_active: active });
  authUsers[id] = email;
};
const bike = (id, model, plate) => db.motorcycles.push({ id, model, plate_number: plate });
let n = 0;
const ticket = (code, user, bikeId, status, released, extra = {}) =>
  db.service_tickets.push({
    id: `t${++n}`, ticket_code: code, user_id: user, motorcycle_id: bikeId, status, stage: status === 'COMPLETED' ? 5 : 1,
    notes: '', dropoff_date: null, service_type: 'Change Oil', paid_at: released ? releasedOn(released) : null,
    updated_at: released ? releasedOn(released) : new Date().toISOString(), ...extra,
  });

rider('u1', 'Juan Dela Cruz', 'juan@example.test');
rider('u2', 'Maria Santos', 'maria@example.test');
rider('u3', 'Paolo Reyes', 'paolo@example.test');
rider('u4', 'Andrea Villanueva', 'andrea@example.test');
rider('u5', 'Liza Garcia', 'liza@example.test', false); // blocked
rider('u6', 'Carlo Mendoza', 'carlo@example.test');
bike('b1', 'Honda Click 125i', 'ABC 1234');
bike('b2', 'Yamaha NMAX 155', 'NMX 5678');
bike('b3', 'Suzuki Raider R150', 'RDR 1111');
bike('b4', 'Honda Beat', 'BT 2222');
bike('b5', 'Kawasaki Barako 175', 'KB 3333');
bike('b6', 'Yamaha Mio i 125', 'MIO 4444');
bike('b7', 'Honda TMX 155', 'TMX 5555');

ticket('MC-DUE7', 'u1', 'b1', 'COMPLETED', in7); //               expect: sent (due next week)
ticket('MC-DUE0', 'u2', 'b2', 'COMPLETED', today); //             expect: sent (due today)
ticket('MC-OLD', 'u3', 'b3', 'COMPLETED', in7); //                expect: skipped (serviced again)
ticket('MC-NEWER', 'u3', 'b3', 'COMPLETED', manila(-10));
ticket('MC-BOOKED', 'u4', 'b4', 'COMPLETED', today); //           expect: skipped (already booked)
ticket('MC-NEXT', 'u4', 'b4', 'IN_PROGRESS', null, { dropoff_date: manila(3) });
ticket('MC-BLOCK', 'u5', 'b5', 'COMPLETED', today); //            expect: skipped (rider is blocked)
ticket('MC-EARLY', 'u6', 'b6', 'COMPLETED', monthsBack(manila(0), 5)); // expect: sent (care tip, month 5)
ticket('MC-W-WALKIN', null, 'b7', 'COMPLETED', today); //         expect: not listed (walk-in)

// 5. Load the real function and call it
await import(pathToFileURL(path.resolve(here, '../../functions/notify-customer/index.ts')).href);
const call = async (body) => {
  const res = await handler(new Request('http://local/notify-customer', {
    method: 'POST',
    headers: { 'x-motocare-secret': 'local-test', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }));
  return res.json();
};

const expect = {
  'MC-DUE7': 'sent', 'MC-DUE0': 'sent', 'MC-OLD': 'skipped: serviced again or already booked',
  'MC-BOOKED': 'skipped: serviced again or already booked', 'MC-BLOCK': 'skipped: rider is blocked',
  'MC-EARLY': 'sent',
};
let ok = true;
const check = (label, got, want) => {
  const pass = got === want;
  ok &&= pass;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${label}: ${got ?? '(not listed)'}${pass ? '' : `   (expected: ${want ?? '(not listed)'})`}`);
};

console.log(`Today (PH): ${manila(0)}  |  due next week: ${manila(7)}  |  due today: ${manila(0)}\n`);
console.log('Run 1: daily maintenance reminders');
const r1 = await call({ kind: 'maintenance_reminders' });
for (const code of ['MC-DUE7', 'MC-DUE0', 'MC-OLD', 'MC-BOOKED', 'MC-BLOCK', 'MC-EARLY', 'MC-W-WALKIN']) {
  check(code, r1.results?.[code], expect[code]);
}

console.log('\nRun 2: same day again (each reminder only once)');
const r2 = await call({ kind: 'maintenance_reminders' });
check('MC-DUE7', r2.results?.['MC-DUE7'], 'skipped: already sent');
check('MC-DUE0', r2.results?.['MC-DUE0'], 'skipped: already sent');

console.log('\nRun 3: test email for one ticket (maintenance_test)');
const r3 = await call({ kind: 'maintenance_test', ticket_id: 't1' });
check('maintenance_test', r3.result, 'sent');

console.log('\nRun 3b: sample care tips, months 1 to 5 and 8 (care_tip_test)');
for (const month of [1, 2, 3, 4, 5, 8]) {
  const r = await call({ kind: 'care_tip_test', ticket_id: 't1', month });
  check(`care tip, month ${month}`, r.result, 'sent');
}

console.log('\nRun 4: the other emails still work (ready for pickup)');
db.service_tickets.push({ id: 'tr', ticket_code: 'MC-READY', user_id: 'u1', motorcycle_id: 'b1', status: 'READY_FOR_PICKUP', stage: 5, notes: '', dropoff_date: null, service_type: 'CVT Cleaning', paid_at: null, updated_at: null });
const r4 = await call({ kind: 'ready', ticket_id: 'tr' });
check('ready email', r4.result, 'sent');

console.log(`\nEmails saved (not sent) in ${OUT}:`);
for (const s of sent) console.log(`  ${s.file}   to ${s.to}`);
console.log(ok ? '\nALL CHECKS PASSED' : '\nSOME CHECKS FAILED');
process.exit(ok ? 0 : 1);
