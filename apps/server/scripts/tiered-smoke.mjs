// E2E check for FR-4.12 / FR-4.13 (tiered routing by unreplied count + working hours), sqlite only.
// Start the server with FB_APP_SECRET=test on port 3999 and a fresh SQLITE_PATH, then:
//   node scripts/tiered-smoke.mjs [baseUrl] [sqlitePath]
import { createHmac, createCipheriv, randomBytes, randomUUID } from 'crypto';
import Database from 'better-sqlite3';
import { io } from 'socket.io-client';

const BASE = process.argv[2] ?? 'http://localhost:3999';
const DB = process.argv[3] ?? './data/smoke.sqlite';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (cond, msg) => { console.log(`${cond ? '✔' : '✘'} ${msg}`); if (!cond) process.exitCode = 1; };
async function call(path, { token, method = 'GET', json } = {}) {
  const res = await fetch(BASE + '/api' + path, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(json ? { 'Content-Type': 'application/json' } : {}) }, body: json ? JSON.stringify(json) : undefined });
  return res.json().catch(() => ({}));
}
function webhook(psid, text) {
  const body = JSON.stringify({ object: 'page', entry: [{ id: 'PAGE_T', time: Date.now(), messaging: [{ sender: { id: psid }, recipient: { id: 'PAGE_T' }, timestamp: Date.now(), message: { mid: `m_${randomUUID()}`, text } }] }] });
  return fetch(BASE + '/api/webhooks/facebook', { method: 'POST', body, headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': 'sha256=' + createHmac('sha256', 'test').update(body).digest('hex') } });
}

const admin = (await call('/auth/login', { method: 'POST', json: { email: 'admin@example.com', password: 'admin123' } })).token;
const db = new Database(DB);
const key = Buffer.from(process.env.ENCRYPTION_KEY, 'base64');
const iv = randomBytes(12); const c = createCipheriv('aes-256-gcm', key, iv);
const enc = Buffer.concat([c.update('FAKE', 'utf8'), c.final()]);
db.prepare(`INSERT OR IGNORE INTO pages (id, channel, externalId, name, accessTokenEnc, isActive, createdAt) VALUES (?, 'MESSENGER', 'PAGE_T', 'Tier page', ?, 1, datetime('now'))`)
  .run(randomUUID(), [iv, c.getAuthTag(), enc].map((b) => b.toString('base64')).join('.'));

const mk = async (name, max) => {
  const email = `${name}${Date.now()}@example.com`;
  const u = await call('/users', { token: admin, method: 'POST', json: { name, email, password: 'secret123', maxConcurrent: max } });
  const t = (await call('/auth/login', { method: 'POST', json: { email, password: 'secret123' } })).token;
  return { id: u.id, token: t };
};
const star = await mk('Star', 3);
const second = await mk('Second', 5);
const A = await mk('TierA', 50), B = await mk('TierB', 50), C = await mk('TierC', 50);
db.close();

// ratings: C > A > B (C is BUSY, so the online ones still come first in each round)
const month = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 7);
const manual = (await call('/rating/criteria', { token: admin })).find((c) => c.kind === 'MANUAL');
for (const [u, p] of [[C, manual.maxPoints], [A, Math.round(manual.maxPoints / 2)], [B, 1]]) {
  await call('/rating/manual', { token: admin, method: 'PUT', json: { month, userId: u.id, criterionId: manual.id, points: p } });
}
await call('/settings', { token: admin, method: 'PUT', json: { 'routing.strategy': 'tiered', 'routing.tiers': [2, 4], 'routing.workHours': { enabled: false } } });
const sockets = [A, B, C].map((u) => io(BASE + '/inbox', { auth: { token: u.token }, transports: ['websocket'] }));
await sleep(1000);
await call(`/presence/${C.id}/status`, { token: admin, method: 'PATCH', json: { status: 'BUSY' } });
await sleep(300);

const list = async () => {
  const r = await call('/conversations?limit=100', { token: admin });
  return Array.isArray(r) ? r : r.items ?? [];
};
const count = (l, u) => l.filter((x) => (x.assignee?.id ?? x.assigneeId) === u.id).length;
let sent = 0;
// wait until every customer we sent exists (each new contact triggers a slow profile lookup), then let routing settle
const send = async (n, tag) => {
  for (let i = 0; i < n; i++) { await webhook(`T_${tag}_${Date.now()}_${i}`, `chào ${tag} ${i}`); sent++; await sleep(150); }
  for (let k = 0; k < 60 && (await list()).length < sent; k++) await sleep(250);
  await sleep(800);
};

await send(9, 'a');
let l = await list();
ok(count(l, A) === 4 && count(l, B) === 3 && count(l, C) === 2,
  `round 2: online A,B then busy C; round 4 starts with online again (A=${count(l, A)} B=${count(l, B)} C=${count(l, C)}, want 4/3/2)`);

await send(4, 'b');
l = await list();
const queued = l.filter((x) => x.status === 'QUEUED');
ok(count(l, B) === 4 && count(l, C) === 4 && queued.length === 1, `after the last round nobody gets more — 1 stays queued for Meta AI (queued=${queued.length})`);

// A replies to one customer → A has room → the queued customer goes to A
const mineA = l.find((x) => (x.assignee?.id ?? x.assigneeId) === A.id);
await call(`/conversations/${mineA.id}/messages`, { token: A.token, method: 'POST', json: { text: 'Dạ em chào anh' } });
await sleep(1200);
l = await list();
ok(count(l, A) === 5 && !l.some((x) => x.status === 'QUEUED'), `a sale's reply re-distributes the queue (A=${count(l, A)})`);

// outside working hours nothing is assigned
const vnNow = new Date(Date.now() + 7 * 3600_000);
const hh = (h) => `${String((vnNow.getUTCHours() + h + 24) % 24).padStart(2, '0')}:00`;
await call('/settings', { token: admin, method: 'PUT', json: { 'routing.tiers': [2, 10], 'routing.workHours': { enabled: true, start: hh(2), end: hh(3), days: [0, 1, 2, 3, 4, 5, 6] } } });
await send(1, 'night');
l = await list();
ok(l.filter((x) => x.status === 'QUEUED').length === 1, 'outside working hours the new customer waits in the queue');
await call('/settings', { token: admin, method: 'PUT', json: { 'routing.workHours': { enabled: true, start: hh(-1), end: hh(2) } } });
console.log('  (waiting for the next periodic drain, ≤30s)');
for (let i = 0; i < 36; i++) { await sleep(1000); if (!(await list()).some((x) => x.status === 'QUEUED')) break; }
l = await list();
ok(!l.some((x) => x.status === 'QUEUED'), 'when the shift starts the queue is handed out');

sockets.forEach((s) => s.disconnect());
process.exit();
