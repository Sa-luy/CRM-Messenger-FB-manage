// End-to-end smoke test without Facebook: fake page row + signed webhooks + an agent socket.
// Usage: start the server with FB_APP_SECRET=test, then: node scripts/smoke.mjs [baseUrl] [sqlitePath]
import { createHmac, createCipheriv, randomBytes, randomUUID } from 'crypto';
import Database from 'better-sqlite3';
import { io } from 'socket.io-client';

const BASE = process.argv[2] ?? 'http://localhost:3999';
const DB = process.argv[3] ?? './data/smoke.sqlite';
const SECRET = 'test';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (cond, msg) => { console.log(`${cond ? '✔' : '✘'} ${msg}`); if (!cond) process.exitCode = 1; };

async function call(path, { token, method = 'GET', json } = {}) {
  const res = await fetch(BASE + '/api' + path, {
    method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(json ? { 'Content-Type': 'application/json' } : {}) },
    body: json ? JSON.stringify(json) : undefined,
  });
  const t = await res.text();
  try { return { status: res.status, body: JSON.parse(t) }; } catch { return { status: res.status, body: t }; }
}

function webhook(psid, mid, text, extra = {}) {
  const body = JSON.stringify({ object: 'page', entry: [{ id: 'PAGE1', time: Date.now(), messaging: [{
    sender: { id: psid }, recipient: { id: 'PAGE1' }, timestamp: Date.now(), message: { mid, text }, ...extra }] }] });
  return fetch(BASE + '/api/webhooks/facebook', {
    method: 'POST', body,
    headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': 'sha256=' + createHmac('sha256', SECRET).update(body).digest('hex') },
  });
}

const admin = (await call('/auth/login', { method: 'POST', json: { email: 'admin@example.com', password: 'admin123' } })).body.token;
ok(!!admin, 'admin login');
// routing does not assign outside working hours (default lunch break 12:00–13:00): keep the test independent of the clock
await call('/settings', { token: admin, method: 'PUT', json: { 'routing.workHours': { enabled: false } } });

// verify GET
const v = await fetch(BASE + '/api/webhooks/facebook?hub.mode=subscribe&hub.verify_token=my-verify-token&hub.challenge=42');
ok((await v.text()) === '42', 'webhook verification challenge');

// bad signature
const bad = await fetch(BASE + '/api/webhooks/facebook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': 'sha256=00' }, body: '{}' });
ok(bad.status === 403, 'invalid signature rejected (403)');

// fake page directly in DB (token encrypted with ENCRYPTION_KEY)
const key = Buffer.from(process.env.ENCRYPTION_KEY, 'base64');
const iv = randomBytes(12); const c = createCipheriv('aes-256-gcm', key, iv);
const enc = Buffer.concat([c.update('FAKE_TOKEN', 'utf8'), c.final()]);
const db = new Database(DB);
db.prepare(`INSERT OR IGNORE INTO pages (id, channel, externalId, name, accessTokenEnc, isActive, createdAt) VALUES (?, 'MESSENGER', 'PAGE1', 'GS Power', ?, 1, datetime('now'))`)
  .run(randomUUID(), [iv, c.getAuthTag(), enc].map((b) => b.toString('base64')).join('.'));

// agent
const email = `lan${Date.now()}@example.com`;
await call('/users', { token: admin, method: 'POST', json: { name: 'Lan', email, password: 'secret123', maxConcurrent: 1 } });
const agent = (await call('/auth/login', { method: 'POST', json: { email, password: 'secret123' } })).body;
ok(!!agent.token, 'agent created & logged in');

// 1) no agent online → queued
await webhook('PSID_A', 'm_a1_' + Date.now(), 'Giá pin lưu trữ GS Power 16kWh là bao nhiêu?', { referral: { source: 'ADS', ad_id: 'AD123', ads_context_data: { ad_title: 'PIN LƯU TRỮ GS POWER 16kWh' } } });
await sleep(1500);
let list = (await call('/conversations?filter=queue', { token: admin })).body.items;
const convA = list.find((x) => x.contact?.externalId === 'PSID_A');
ok(convA && convA.status === 'QUEUED', 'conversation queued when nobody is online');
ok(convA?.adId === 'AD123' && convA.labels.some((l) => l.name === 'Trả lời quảng cáo'), 'ad referral captured + ad label');

// 2) agent comes online → queue drained to agent
const events = [];
const sock = io(BASE + '/inbox', { auth: { token: agent.token }, transports: ['websocket'] });
sock.onAny((ev, payload) => events.push([ev, payload]));
await sleep(1500);
let conv = (await call(`/conversations/${convA.id}`, { token: admin })).body;
ok(conv.status === 'OPEN' && conv.assigneeId === agent.user.id, 'queued conversation assigned when agent connects');
ok(events.some(([e, p]) => e === 'conversation.upsert' && p.id === convA.id), 'agent received realtime conversation.upsert');

// 3) second customer while agent is at capacity (max 1) → queued
await webhook('PSID_B', 'm_b1_' + Date.now(), 'tư vấn giúp mình hệ giảm tiền điện');
await sleep(1200);
list = (await call('/conversations?filter=queue', { token: admin })).body.items;
const convB = list.find((x) => x.contact?.externalId === 'PSID_B');
ok(convB?.status === 'QUEUED', 'agent at maxConcurrent → new conversation queued');

// 4) lead extraction over several messages
await webhook('PSID_A', 'm_a2_' + Date.now(), 'sđt của anh 0912.345.678');
await webhook('PSID_A', 'm_a3_' + Date.now(), 'Thôn 3, xã Kỳ Tân, huyện Kỳ Anh, Hà Tĩnh');
await sleep(1500);
const lead = (await call(`/conversations/${convA.id}/lead`, { token: agent.token })).body;
ok(lead.extraction?.phone === '0912345678' && !!lead.extraction?.address && !!lead.extraction?.need, 'phone + address + need extracted');
ok(lead.leads?.[0]?.source === 'AUTO', 'AUTO lead created');
conv = (await call(`/conversations/${convA.id}`, { token: agent.token })).body;
ok(conv.labels.some((l) => l.name === 'Đủ thông tin'), 'qualified label applied');
ok(events.some(([e]) => e === 'message.new'), 'agent received realtime message.new');

// 5) duplicate mid ignored
const mid = 'm_dup_' + Date.now();
await webhook('PSID_A', mid, 'xin chào'); await webhook('PSID_A', mid, 'xin chào');
await sleep(1000);
const msgs = (await call(`/conversations/${convA.id}/messages`, { token: agent.token })).body;
ok(msgs.filter((m) => m.externalId === mid).length === 1, 'duplicate webhook message ignored');

// 6) admin visibility
const other = await call(`/conversations/${convA.id}/messages`, { token: admin });
ok(other.status === 200, 'admin can read any conversation');

// 7) close A → B drained to agent
await call(`/conversations/${convA.id}/done`, { token: agent.token, method: 'POST' });
await sleep(1200);
conv = (await call(`/conversations/${convB.id}`, { token: admin })).body;
ok(conv.assigneeId === agent.user.id, 'closing a conversation frees capacity → next queued assigned');

// 8) manual lead
const manual = await call('/leads', { token: agent.token, method: 'POST', json: { conversationId: convB.id, phone: '+84 389 123 456', name: 'B', need: 'hệ hybrid' } });
ok(manual.status === 201 && manual.body.phone === '0389123456' && manual.body.source === 'MANUAL', 'manual lead created by agent');

// 9) sending fails gracefully with fake token (Graph rejects) and is marked FAILED
const sent = await call(`/conversations/${convB.id}/messages`, { token: agent.token, method: 'POST', json: { text: 'Dạ em chào anh' } });
ok(sent.status === 201 && ['FAILED', 'SENT'].includes(sent.body[0]?.status), `outbound message persisted (status ${sent.body[0]?.status})`);

// 10) FR-4.1 — a thread that starts with the page's own message (greeting / Meta AI) is not queued or routed;
// the customer's first message brings it in like any other
const echo = JSON.stringify({ object: 'page', entry: [{ id: 'PAGE1', time: Date.now(), messaging: [{
  sender: { id: 'PAGE1' }, recipient: { id: 'PSID_E' }, timestamp: Date.now(), message: { mid: 'm_echo_' + Date.now(), text: 'Chào bạn! Shop có thể giúp gì?', is_echo: true, app_id: 123 } }] }] });
await fetch(BASE + '/api/webhooks/facebook', { method: 'POST', body: echo, headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': 'sha256=' + createHmac('sha256', SECRET).update(echo).digest('hex') } });
await sleep(1000);
const convE = () => db.prepare(`SELECT c.status, c.assigneeId, c.salePending FROM conversations c JOIN contacts ct ON ct.id = c.contactId WHERE ct.externalId = 'PSID_E'`).get();
let e1 = convE();
ok(e1?.status === 'DONE' && !e1.assigneeId && !e1.salePending, `page-only thread is not queued or assigned (status ${e1?.status})`);
await webhook('PSID_E', 'm_e1_' + Date.now(), 'Cho mình hỏi giá');
await sleep(1500);
e1 = convE();
ok(e1?.status !== 'DONE' && !!e1.salePending, `customer's first message brings it in (status ${e1?.status})`);

// FR-2.1 — a conversation read by someone else becomes unread again for the sale it is handed to
const email2 = `minh${Date.now()}@example.com`;
const minh = (await call('/users', { token: admin, method: 'POST', json: { name: 'Minh', email: email2, password: 'secret123', maxConcurrent: 5 } })).body;
await call(`/conversations/${convA.id}/read`, { token: admin, method: 'POST' });
const readBefore = (await call(`/conversations/${convA.id}`, { token: admin })).body.unreadCount;
await call(`/conversations/${convA.id}/assign`, { token: admin, method: 'POST', json: { userId: minh.id } });
const handed = (await call(`/conversations/${convA.id}`, { token: admin })).body;
ok(readBefore === 0 && handed.assigneeId === minh.id && handed.unreadCount === 1, `handed-over conversation is unread for the new sale (${readBefore} → ${handed.unreadCount})`);

sock.disconnect();
db.close();
