// FR-9.4 end-to-end smoke test for Zalo cá nhân, with the bridge in FAKE mode (no Zalo account needed).
// Start the server with ZALO_BRIDGE_URL=http://localhost:3101 on a fresh DB, and the bridge with
//   ZALO_FAKE=1 ZALO_BRIDGE_PORT=3101 ZALO_SERVER_URL=http://localhost:3999/api ZALO_SEND_DELAY_MS=0-0 ZALO_DATA_DIR=<tmp>
// then: node scripts/zalo-smoke.mjs [serverBase] [bridgeBase]
import { createHmac } from 'crypto';
import { io } from 'socket.io-client';

const BASE = process.argv[2] ?? 'http://localhost:3999';
const BRIDGE = process.argv[3] ?? 'http://localhost:3101';
const SECRET = createHmac('sha256', Buffer.from(process.env.ENCRYPTION_KEY, 'base64')).update('zalo-bridge').digest('hex');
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
const fake = (action, body = {}) => fetch(`${BRIDGE}/fake/${action}`, {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-bridge-secret': SECRET }, body: JSON.stringify(body),
}).then((r) => r.json());
const sent = () => fetch(`${BRIDGE}/fake/sent`, { method: 'POST', headers: { 'x-bridge-secret': SECRET } }).then((r) => r.json());
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await sleep(250); }
}

const admin = (await call('/auth/login', { method: 'POST', json: { email: 'admin@example.com', password: 'admin123' } })).body.token;
ok(!!admin, 'admin login');
await call('/settings', { token: admin, method: 'PUT', json: { 'routing.workHours': { enabled: false } } });
const mk = async (name) => {
  const email = `${name.toLowerCase()}${Date.now()}@example.com`;
  await call('/users', { token: admin, method: 'POST', json: { name, email, password: 'secret123', maxConcurrent: 5 } });
  return (await call('/auth/login', { method: 'POST', json: { email, password: 'secret123' } })).body;
};
const lan = await mk('Lan');
const minh = await mk('Minh');
ok(!!lan.token && !!minh.token, 'two sales created');

// bridge refuses calls without the shared secret
const noSecret = await fetch(`${BRIDGE}/accounts`);
ok(noSecret.status === 403, 'bridge rejects requests without the secret');
const badEvent = await fetch(`${BASE}/api/channels/zalo/events`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-bridge-secret': 'nope' }, body: '{}' });
ok(badEvent.status === 403, 'server rejects bridge events without the secret');

// 1) the admin links the company Zalo by scanning the QR code (sales cannot)
const start = await call('/zalo/accounts/login', { token: admin, method: 'POST', json: {} });
ok(!!start.body.id, 'QR login started');
const qr = await until(async () => { const r = await call(`/zalo/accounts/login/${start.body.id}`, { token: admin }); return r.body.state === 'qr' ? r.body : null; });
ok(qr?.qr?.startsWith('data:image/png;base64,'), 'QR image returned');
await fake('scan', { uid: 'Z100', name: 'Zalo Công ty' });
const done = await until(async () => { const r = await call(`/zalo/accounts/login/${start.body.id}`, { token: admin }); return r.body.state === 'done' ? r.body : null; });
ok(!!done?.accountId, 'scan → account linked');
const acc = (await call('/zalo/accounts', { token: admin })).body;
ok(acc.length === 1 && acc[0].name === 'Zalo Công ty' && acc[0].connected && !acc[0].ownerUserId, 'admin sees it connected, shared (no owner)');
ok(!(await call('/pages', { token: admin })).body.some((p) => p.channel === 'ZALO'), 'Zalo accounts are not listed as Facebook pages');
ok((await call('/zalo/accounts', { token: lan.token })).body.length === 0, 'a sale does not see the company number');
await sleep(300);

// 2) only Lan online → a customer message is routed to her like Messenger
const sock = io(BASE + '/inbox', { auth: { token: lan.token }, transports: ['websocket'] });
await new Promise((r) => sock.on('connect', r));
await sleep(500);
await fake('inbound', { uid: 'Z100', threadId: 'C1', content: 'Chào em, giá pin lưu trữ 16kWh bao nhiêu? SĐT anh 0905123456' });
const conv = await until(async () => { const b = (await call('/conversations?tab=zalo', { token: admin })).body; return (b.items ?? b)[0]; });
ok(!!conv, 'customer message arrives in the Zalo tab');
const routed = await until(async () => { const c = (await call(`/conversations/${conv.id}`, { token: admin })).body; return c.assigneeId === lan.user.id && c.status === 'OPEN' ? c : null; });
ok(!!routed, 'routed to the online sale (Lan), OPEN');
ok(conv?.contact?.name === 'Khách Zalo C1', 'customer name read from Zalo');
const counts = (await call('/conversations/counts', { token: lan.token })).body;
ok(counts.zalo >= 1, 'Zalo unread count');
ok((await call(`/conversations/${conv.id}`, { token: minh.token })).status >= 403, "Minh cannot open Lan's chat");

// group messages are ignored
await fake('inbound', { uid: 'Z100', threadId: 'G1', group: true, content: 'tin nhóm' });
await sleep(800);
const list1 = (await call('/conversations?tab=zalo', { token: admin })).body;
const items1 = list1.items ?? list1;
ok(items1.length === 1, 'group messages do not create conversations');

// 3) Lan answers from the inbox → sent through Zalo once (echo merged)
const form = new FormData(); form.append('text', 'Dạ em gửi anh báo giá ạ');
const r = await fetch(`${BASE}/api/conversations/${conv.id}/messages`, { method: 'POST', headers: { Authorization: `Bearer ${lan.token}` }, body: form });
ok(r.status < 300, 'reply accepted');
await sleep(1200);
const s1 = await sent();
ok(s1.some((m) => m.threadId === 'C1' && m.text === 'Dạ em gửi anh báo giá ạ'), 'reply delivered to the customer on Zalo');
let msgs = (await call(`/conversations/${conv.id}/messages`, { token: lan.token })).body;
msgs = msgs.items ?? msgs;
const outs = msgs.filter((m) => m.direction === 'OUT' && m.text === 'Dạ em gửi anh báo giá ạ');
ok(outs.length === 1 && outs[0].status === 'SENT', 'one OUT message, SENT (echo not duplicated)');

// 4) Lan writes from her phone → shown in the chat as her message
await fake('inbound', { uid: 'Z100', threadId: 'C1', isSelf: true, content: 'Anh cho em xin địa chỉ nhé' });
await sleep(800);
msgs = (await call(`/conversations/${conv.id}/messages`, { token: lan.token })).body; msgs = msgs.items ?? msgs;
ok(msgs.some((m) => m.direction === 'OUT' && m.text === 'Anh cho em xin địa chỉ nhé' && /điện thoại/.test(m.senderName ?? '')), 'message sent from the phone appears as OUT (điện thoại)');

// 5) admin pins the number to Minh → the next customer message goes to Minh, even offline; then back to shared
ok((await call(`/zalo/accounts/${acc[0].id}/owner`, { token: admin, method: 'POST', json: { ownerUserId: minh.user.id } })).status < 300, 'pinned to Minh');
await fake('inbound', { uid: 'Z100', threadId: 'C1', content: 'Địa chỉ 12 Lê Lợi, Đà Nẵng' });
const pinned = await until(async () => { const c = (await call(`/conversations/${conv.id}`, { token: admin })).body; return c.assigneeId === minh.user.id && c.status === 'OPEN' ? c : null; });
ok(!!pinned, 'pinned number: chat goes to its sale');
ok((await call(`/zalo/accounts/${acc[0].id}/owner`, { token: admin, method: 'POST', json: { ownerUserId: null } })).status < 300, 'back to shared');
ok(!(await call('/zalo/accounts', { token: admin })).body[0].ownerUserId, 'no owner any more');

// 5b) Minh links his own Zalo from his profile → its chats always go to him, even while he is offline
const mStart = await call('/zalo/accounts/login', { token: minh.token, method: 'POST', json: { ownerUserId: null } });
await until(async () => (await call(`/zalo/accounts/login/${mStart.body.id}`, { token: minh.token })).body.state === 'qr');
ok((await call(`/zalo/accounts/login/${mStart.body.id}`, { token: lan.token })).status === 404, "Lan cannot poll Minh's QR login");
await fake('scan', { uid: 'Z200', name: 'Zalo Minh' });
const mDone = await until(async () => { const r = await call(`/zalo/accounts/login/${mStart.body.id}`, { token: minh.token }); return r.body.state === 'done' ? r.body : null; });
ok(!!mDone?.accountId, 'Minh links his own Zalo');
const accMinh = (await call('/zalo/accounts', { token: minh.token })).body;
ok(accMinh.length === 1 && accMinh[0].ownerUserId === minh.user.id, 'Minh sees only his own number, owned by him');
ok((await call(`/zalo/accounts/${accMinh[0].id}`, { token: lan.token, method: 'DELETE' })).status === 403, "Lan cannot disconnect Minh's Zalo");
await fake('inbound', { uid: 'Z200', threadId: 'C9', content: 'Em ơi tư vấn điện mặt trời' });
const mConv = await until(async () => { const b = (await call('/conversations?tab=zalo', { token: minh.token })).body; return (b.items ?? b).find((c) => c.assigneeId === minh.user.id && c.status === 'OPEN' && c.contact?.name === 'Khách Zalo C9'); });
ok(!!mConv, "customer of Minh's own Zalo → assigned to Minh (offline), not to Lan");
ok((await call(`/zalo/accounts/${accMinh[0].id}`, { token: minh.token, method: 'DELETE' })).status < 300, 'Minh disconnects his Zalo');

// 6) Zalo Web opened elsewhere → disconnected + alert to the admins
await fake('kick', { uid: 'Z100', code: 3000 });
const down = await until(async () => { const a = (await call('/zalo/accounts', { token: admin })).body[0]; return a && !a.connected ? a : null; });
ok(!!down && /Zalo Web/.test(down.note ?? ''), 'kick → shown as disconnected with the reason');
const alerts = await until(async () => (await call('/alerts', { token: admin })).body.find((a) => a.kind === 'ZALO'));
ok(!!alerts, 'admins get the ZALO alert');
const failSend = new FormData(); failSend.append('text', 'test khi mất kết nối');
await fetch(`${BASE}/api/conversations/${conv.id}/messages`, { method: 'POST', headers: { Authorization: `Bearer ${admin}` }, body: failSend });
await sleep(800);
msgs = (await call(`/conversations/${conv.id}/messages`, { token: admin })).body; msgs = msgs.items ?? msgs;
ok(msgs.find((m) => m.text === 'test khi mất kết nối')?.status === 'FAILED', 'sending while disconnected → FAILED (can retry)');

// 7) reconnect
const rc = await call(`/zalo/accounts/${acc[0].id}/reconnect`, { token: admin, method: 'POST' });
ok(rc.status < 300, 'reconnect accepted');
const up = await until(async () => (await call('/zalo/accounts', { token: admin })).body[0]?.connected);
ok(!!up, 'connected again');

// 7b) the company SIM is lost: a new number is scanned, a customer already writes to it, then the admin replaces
const nStart = await call('/zalo/accounts/login', { token: admin, method: 'POST', json: {} });
await until(async () => (await call(`/zalo/accounts/login/${nStart.body.id}`, { token: admin })).body.state === 'qr');
await fake('scan', { uid: 'Z300', name: 'Zalo Công ty mới' });
const nDone = await until(async () => { const r = await call(`/zalo/accounts/login/${nStart.body.id}`, { token: admin }); return r.body.state === 'done' ? r.body : null; });
ok(!!nDone?.accountId, 'new company number linked');
await fake('inbound', { uid: 'Z300', threadId: 'C1', content: 'Anh nhắn qua số mới nè' });
await until(async () => { const b = (await call('/conversations?tab=zalo', { token: admin })).body; return (b.items ?? b).length >= 2; });
ok((await call(`/zalo/accounts/${acc[0].id}/replace`, { token: lan.token, method: 'POST', json: { newId: nDone.accountId } })).status === 403, 'a sale cannot replace numbers');
const rep = await call(`/zalo/accounts/${acc[0].id}/replace`, { token: admin, method: 'POST', json: { newId: nDone.accountId } });
ok(rep.status < 300 && rep.body.customers >= 1 && rep.body.merged === 1, `old number replaced (${rep.body.customers} customers, ${rep.body.merged} merged)`);
const after = (await call('/conversations?tab=zalo', { token: admin })).body; const afterItems = after.items ?? after;
const c1 = afterItems.find((c) => c.contact?.externalId === 'C1' || c.id === conv.id);
ok(afterItems.filter((c) => c.contact?.name === 'Khách Zalo C1').length === 1 && c1?.id === conv.id, 'one chat for the customer: the old one kept');
let hist = (await call(`/conversations/${conv.id}/messages`, { token: admin })).body; hist = hist.items ?? hist;
ok(hist.some((m) => m.text?.includes('16kWh')) && hist.some((m) => m.text === 'Anh nhắn qua số mới nè'), 'old history and the message to the new number are in the same chat');
const accs = (await call('/zalo/accounts', { token: admin })).body;
ok(accs.length === 1 && accs[0].id === nDone.accountId, 'only the new number is listed');
await fake('inbound', { uid: 'Z300', threadId: 'C1', content: 'Tin tiếp theo' });
ok(!!(await until(async () => { let h = (await call(`/conversations/${conv.id}/messages`, { token: admin })).body; h = h.items ?? h; return h.some((m) => m.text === 'Tin tiếp theo'); })), 'next messages to the new number land in the old chat');
const r2 = new FormData(); r2.append('text', 'Dạ em nhận được rồi ạ');
await fetch(`${BASE}/api/conversations/${conv.id}/messages`, { method: 'POST', headers: { Authorization: `Bearer ${admin}` }, body: r2 });
await sleep(1200);
ok((await sent()).some((m) => m.uid === 'Z300' && m.threadId === 'C1' && m.text === 'Dạ em nhận được rồi ạ'), 'replies to the old chat go out from the new number');
acc[0] = accs[0];

// 8) a sale cannot remove it; the admin can
ok((await call(`/zalo/accounts/${acc[0].id}`, { token: lan.token, method: 'DELETE' })).status === 403, 'a sale cannot disconnect the Zalo number');
ok((await call(`/zalo/accounts/${acc[0].id}`, { token: admin, method: 'DELETE' })).status < 300, 'admin disconnects it');
ok((await call('/zalo/accounts', { token: admin })).body.length === 0, 'account removed from the list');
sock.close();
