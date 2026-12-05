// E2E check for FR-4.15 / FR-4.16 / FR-6.10 (module Rải đều, urgent alerts, daily report), sqlite only.
// Start the server with FB_APP_SECRET=test on port 3999 and a fresh SQLITE_PATH, then:
//   node scripts/spread-smoke.mjs [baseUrl] [sqlitePath]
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
  const body = JSON.stringify({ object: 'page', entry: [{ id: 'PAGE_R', time: Date.now(), messaging: [{ sender: { id: psid }, recipient: { id: 'PAGE_R' }, timestamp: Date.now(), message: { mid: `m_${randomUUID()}`, text } }] }] });
  return fetch(BASE + '/api/webhooks/facebook', { method: 'POST', body, headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': 'sha256=' + createHmac('sha256', 'test').update(body).digest('hex') } });
}

const admin = (await call('/auth/login', { method: 'POST', json: { email: 'admin@example.com', password: 'admin123' } })).token;
const db = new Database(DB);
const key = Buffer.from(process.env.ENCRYPTION_KEY, 'base64');
const iv = randomBytes(12); const c = createCipheriv('aes-256-gcm', key, iv);
const enc = Buffer.concat([c.update('FAKE', 'utf8'), c.final()]);
db.prepare(`INSERT OR IGNORE INTO pages (id, channel, externalId, name, accessTokenEnc, isActive, createdAt) VALUES (?, 'MESSENGER', 'PAGE_R', 'Spread page', ?, 1, datetime('now'))`)
  .run(randomUUID(), [iv, c.getAuthTag(), enc].map((b) => b.toString('base64')).join('.'));

const mk = async (name, max) => {
  const email = `${name}${Date.now()}@example.com`;
  const u = await call('/users', { token: admin, method: 'POST', json: { name, email, password: 'secret123', maxConcurrent: max } });
  const t = (await call('/auth/login', { method: 'POST', json: { email, password: 'secret123' } })).token;
  return { id: u.id, token: t };
};
const star = await mk('Star', 3);
const second = await mk('Second', 5);
const A = await mk('SpreadA', 50), B = await mk('SpreadB', 50);
db.close();
const month = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 7);
const manual = (await call('/rating/criteria', { token: admin })).find((c) => c.kind === 'MANUAL');
await call('/rating/manual', { token: admin, method: 'PUT', json: { month, userId: A.id, criterionId: manual.id, points: manual.maxPoints } });
await call('/rating/manual', { token: admin, method: 'PUT', json: { month, userId: B.id, criterionId: manual.id, points: 3, note: 'thái độ không thân thiện, thiếu lễ phép với khách' } });
await call('/settings', { token: admin, method: 'PUT', json: {
  'routing.strategy': 'spread', 'routing.spreadCap': 2, 'routing.workHours': { enabled: false },
  alerts: { enabled: true, queueOver: 1, backlogOver: 1, waitMinutes: 5, telegram: false },
} });
const got = { A: [], B: [], admin: [] };
const sockets = [[A, 'A'], [B, 'B']].map(([u, k]) => { const s = io(BASE + '/inbox', { auth: { token: u.token }, transports: ['websocket'] }); s.on('alert', (a) => got[k].push(a)); return s; });
const adm = io(BASE + '/inbox', { auth: { token: admin }, transports: ['websocket'] }); adm.on('alert', (a) => got.admin.push(a));
await sleep(1000);
await call(`/presence/${(await call('/me', { token: admin })).id}/status`, { token: admin, method: 'PATCH', json: { status: 'OFFLINE' } });

const list = async () => { const r = await call('/conversations?limit=100', { token: admin }); return Array.isArray(r) ? r : r.items ?? []; };
const owner = (x) => x.assignee?.id ?? x.assigneeId;
const order = [];
for (let i = 0; i < 4; i++) {
  await webhook(`R_${Date.now()}_${i}`, `chào ${i}`);
  let l = await list();
  for (let k = 0; k < 40 && l.filter((x) => owner(x)).length < i + 1; k++) { await sleep(250); l = await list(); }
  order.push(l.filter((x) => owner(x) === A.id).length + '/' + l.filter((x) => owner(x) === B.id).length);
}
ok(order.join(' ') === '1/0 1/1 2/1 2/2', `customers spread evenly, higher score first (${order.join(' ')})`);
for (let i = 0; i < 2; i++) { await webhook(`R2_${Date.now()}_${i}`, `ads ${i}`); await sleep(400); }
let l = await list();
for (let k = 0; k < 40 && l.length < 6; k++) { await sleep(250); l = await list(); }
await sleep(500); l = await list();
ok(l.filter((x) => x.status === 'QUEUED').length === 2, 'over the cap → customers wait in the queue');

// one of A's customers has been waiting 10 minutes
const db2 = new Database(DB);
const aConv = l.find((x) => owner(x) === A.id);
db2.prepare('UPDATE conversations SET lastCustomerMessageAt = ? WHERE id = ?').run(new Date(Date.now() - 10 * 60_000).toISOString().replace('T', ' ').slice(0, 23), aConv.id);
db2.prepare("UPDATE messages SET createdAt = ? WHERE conversationId = ? AND direction = 'IN'").run(new Date(Date.now() - 10 * 60_000).toISOString().replace('T', ' ').slice(0, 23), aConv.id);
db2.close();
console.log('  (waiting for the alert check, ≤30s)');
for (let i = 0; i < 40 && !(got.admin.some((a) => a.kind === 'QUEUE') && got.A.some((a) => a.kind === 'WAIT')); i++) await sleep(1000);
ok(got.admin.some((a) => a.kind === 'QUEUE'), 'admin gets the urgent "too many unassigned" alert');
ok(got.A.some((a) => a.kind === 'BACKLOG') && got.B.some((a) => a.kind === 'BACKLOG'), 'sales over the backlog limit get an urgent alert');
ok(got.A.some((a) => a.kind === 'WAIT' && a.conversationId === aConv.id), 'the sale gets an alert for the customer waiting > 5 minutes');
ok(!got.B.some((a) => a.kind === 'WAIT'), 'no wait alert for the sale whose customers are fresh');
ok((await call('/alerts', { token: A.token })).length >= 2, 'alerts are kept for the bell list');

// A answers; reports
await call(`/conversations/${aConv.id}/messages`, { token: A.token, method: 'POST', json: { text: 'Dạ em chào anh' } });
await sleep(800);
const rep = await call('/daily-report?fresh=1', { token: admin });
const ra = rep.rows?.find((r) => r.userId === A.id), rb = rep.rows?.find((r) => r.userId === B.id);
ok(ra && rb && ra.received >= 2 && rb.received >= 2, `daily report: received vs target (A ${ra?.received}/${ra?.target}, B ${rb?.received}/${rb?.target})`);
ok(ra?.late >= 1 && ra.rating.lines.length > 0, `daily report explains reply speed (A: ${ra?.speed} — ${ra?.speedWhy})`);
ok(rb?.rating.lines.some((x) => x.includes('thiếu lễ phép')), 'daily report quotes the manager\'s reason for manual points');
const mine = await call('/daily-report?fresh=1', { token: B.token });
ok(mine.rows?.length === 1 && mine.rows[0].userId === B.id, 'a sale sees only their own part');
await call('/daily-report/send', { token: admin, method: 'POST' });
await sleep(500);
ok(got.admin.some((a) => a.kind === 'REPORT'), 'sending the report notifies the admins');
console.log('--- report text ---\n' + (await call('/daily-report', { token: admin })).text);

[...sockets, adm].forEach((s) => s.disconnect());
process.exit();
