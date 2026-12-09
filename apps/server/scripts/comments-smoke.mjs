// FR-1.8 smoke test: Facebook comments → auto private reply (opens a linked DM with the post / ad), public reply,
// auto-hide, manual hide / reply. A fake Graph API runs on :3998.
// Usage: start the server with FB_APP_SECRET=test GRAPH_BASE_URL=http://localhost:3998, then:
//   node scripts/comments-smoke.mjs [baseUrl] [sqlitePath]
import { createHmac, createCipheriv, randomBytes, randomUUID } from 'crypto';
import { createServer } from 'http';
import Database from 'better-sqlite3';
import { io } from 'socket.io-client';

const BASE = process.argv[2] ?? 'http://localhost:3999';
const DB = process.argv[3] ?? './data/smoke.sqlite';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (cond, msg) => { console.log(`${cond ? '✔' : '✘'} ${msg}`); if (!cond) process.exitCode = 1; };

// ---- fake Graph API ----
const calls = [];
const graph = createServer(async (req, res) => {
  let body = '';
  for await (const c of req) body += c;
  const u = new URL(req.url, 'http://x');
  const path = u.pathname.replace(/^\/v[\d.]+\//, '');
  const json = body ? JSON.parse(body) : {};
  calls.push({ method: req.method, path, json });
  let out = {};
  // C9: Meta AI holds the customer's Messenger thread for the first two tries (#10), then lets go
  if (req.method === 'POST' && path === 'PAGE1/messages' && json.recipient?.comment_id === 'PAGE1_POST1_C9' && calls.filter((x) => x.json.recipient?.comment_id === 'PAGE1_POST1_C9').length <= 2) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: { message: '(#10) Another app is controlling this thread now.', code: 10 } }));
  }
  if (req.method === 'POST' && path === 'PAGE1/messages' && json.recipient?.comment_id === 'PAGE1_POST1_C10') {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: { message: '(#10900) Activity already replied to', code: 10900 } }));
  }
  if (req.method === 'POST' && path === 'PAGE1/messages' && json.recipient?.comment_id) out = { recipient_id: json.recipient.comment_id === 'PAGE1_POST1_C9' ? 'PSID_C9' : 'PSID_C1', message_id: `m_priv_${calls.length}` };
  else if (req.method === 'POST' && path.endsWith('/comments')) out = { id: `${path.split('/')[0]}_reply` };
  else if (req.method === 'POST') out = { success: true };
  else if (path === 'PAGE1_POST1') out = { message: 'Combo điện mặt trời 10kWh — giảm 20% tháng này', permalink_url: 'https://www.facebook.com/PAGE1/posts/POST1', is_published: false };
  else if (path.endsWith('/picture')) out = { data: { is_silhouette: true } };
  else if (path === 'PSID_C1') out = { name: 'Khách Bình Luận' };
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(out));
});
await new Promise((r) => graph.listen(3998, r));

async function call(path, { token, method = 'GET', json } = {}) {
  const res = await fetch(BASE + '/api' + path, {
    method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(json ? { 'Content-Type': 'application/json' } : {}) },
    body: json ? JSON.stringify(json) : undefined,
  });
  const t = await res.text();
  try { return { status: res.status, body: JSON.parse(t) }; } catch { return { status: res.status, body: t }; }
}
function feed(value) {
  const body = JSON.stringify({ object: 'page', entry: [{ id: 'PAGE1', time: Date.now(), changes: [{ field: 'feed', value: { item: 'comment', post_id: 'PAGE1_POST1', created_time: Math.floor(Date.now() / 1000), ...value } }] }] });
  return fetch(BASE + '/api/webhooks/facebook', {
    method: 'POST', body, headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': 'sha256=' + createHmac('sha256', 'test').update(body).digest('hex') },
  });
}
async function until(fn, ms = 8000) { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(250); } return v; }

const key = Buffer.from(process.env.ENCRYPTION_KEY, 'base64');
const iv = randomBytes(12); const c = createCipheriv('aes-256-gcm', key, iv);
const enc = Buffer.concat([c.update('FAKE_TOKEN', 'utf8'), c.final()]);
new Database(DB).prepare(`INSERT OR IGNORE INTO pages (id, channel, externalId, name, accessTokenEnc, isActive, createdAt) VALUES (?, 'MESSENGER', 'PAGE1', 'GS Power', ?, 1, datetime('now'))`)
  .run(randomUUID(), [iv, c.getAuthTag(), enc].map((b) => b.toString('base64')).join('.'));
const admin = (await call('/auth/login', { method: 'POST', json: { email: 'admin@example.com', password: 'admin123' } })).body.token;
// a sale online with auto routing on: a comment turned into a Messenger chat must reach them
await call('/settings', { token: admin, method: 'PUT', json: { 'routing.autoAssign': true, 'routing.workHours': { enabled: false } } });
const saleEmail = `cmt${Date.now()}@example.com`;
await call('/users', { token: admin, method: 'POST', json: { name: 'Sale Cmt', email: saleEmail, password: 'secret123', maxConcurrent: 5 } });
const sale = (await call('/auth/login', { method: 'POST', json: { email: saleEmail, password: 'secret123' } })).body;
const sock = io(BASE + '/inbox', { auth: { token: sale.token }, transports: ['websocket'] });
await new Promise((r) => sock.on('connect', r));
await sleep(500);

// 1) first comment → thread + private reply (DM linked to comment and ad post) + public reply
await feed({ verb: 'add', comment_id: 'PAGE1_POST1_C1', from: { id: 'U1', name: 'Nguyễn Văn Bình' }, message: 'Combo này giá bao nhiêu vậy shop?' });
const thread = await until(async () => (await call('/conversations?tab=fb_comments', { token: admin })).body.items?.[0]);
ok(thread?.type === 'COMMENT' && thread.post?.isAd && thread.post.text?.includes('10kWh'), 'comment thread created with its post (ad)');
const routedCmt = await until(async () => { const t = (await call(`/conversations/${thread.id}`, { token: admin })).body; return t.assigneeId === sale.user.id ? t : null; });
ok(!!routedCmt, 'the comment thread is routed to the online sale like a chat');
const other = await (async () => {
  const em = `cmt2${Date.now()}@example.com`;
  await call('/users', { token: admin, method: 'POST', json: { name: 'Sale Khác', email: em, password: 'secret123', maxConcurrent: 5 } });
  return (await call('/auth/login', { method: 'POST', json: { email: em, password: 'secret123' } })).body;
})();
ok((await call(`/conversations/${thread.id}`, { token: other.token })).status === 403, 'another sale cannot open a comment handed to someone else');
ok(!(await call('/comments/posts', { token: other.token })).body.length && (await call('/comments/posts', { token: sale.token })).body.length === 1, 'the post view lists only the comments of the sale');
const dmId = await until(async () => (await call(`/conversations/${thread.id}`, { token: admin })).body.linkedConversationId);
ok(!!dmId, 'private reply opened a linked Messenger conversation');
const priv = calls.find((x) => x.path === 'PAGE1/messages' && x.json.recipient?.comment_id === 'PAGE1_POST1_C1');
ok(priv?.json.message.text.includes('Nguyễn Văn Bình'), 'private message sent to the comment with the name filled in');
const dm = (await call(`/conversations/${dmId}`, { token: admin })).body;
ok(dm.type === 'DM' && dm.origin?.text?.includes('giá bao nhiêu') && dm.post?.isAd, 'DM keeps the comment and the ad post');
ok(dm.labels.some((l) => l.name === 'Trả lời quảng cáo'), 'DM from an ad comment gets the ad label');
const routedDm = await until(async () => { const d = (await call(`/conversations/${dmId}`, { token: admin })).body; return d.assigneeId === sale.user.id && d.status === 'OPEN' ? d : null; });
ok(!!routedDm, 'the Messenger chat from the comment goes to the sale holding the comment');
const dmMsgs = (await call(`/conversations/${dmId}/messages`, { token: admin })).body;
ok(dmMsgs.some((m) => m.direction === 'SYSTEM' && m.text.includes('bình luận bài quảng cáo')) && dmMsgs.some((m) => m.direction === 'OUT' && m.senderType === 'BOT'), 'DM shows the comment note and our private message');
ok(calls.some((x) => x.path === 'PAGE1_POST1_C1/comments'), 'public reply posted under the comment');

// 2) customer's message arrives in that DM (same PSID) → same conversation
const mid = 'm_cust_' + Date.now();
const wb = JSON.stringify({ object: 'page', entry: [{ id: 'PAGE1', time: Date.now(), messaging: [{ sender: { id: 'PSID_C1' }, recipient: { id: 'PAGE1' }, timestamp: Date.now(), message: { mid, text: 'Mình ở Đông Hà' } }] }] });
await fetch(BASE + '/api/webhooks/facebook', { method: 'POST', body: wb, headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': 'sha256=' + createHmac('sha256', 'test').update(wb).digest('hex') } });
ok(!!(await until(async () => (await call(`/conversations/${dmId}/messages`, { token: admin })).body.some?.((m) => m.externalId === mid))), "customer's reply lands in the linked DM");

// 3) second comment with a phone → hidden, no second private message / public reply
const before = calls.length;
await feed({ verb: 'add', comment_id: 'PAGE1_POST1_C2', from: { id: 'U1', name: 'Nguyễn Văn Bình' }, message: 'gọi mình 0912 345 678 nhé' });
const hiddenMsg = await until(async () => (await call(`/conversations/${thread.id}/messages`, { token: admin })).body.find?.((m) => m.externalId === 'PAGE1_POST1_C2' && m.hidden));
ok(!!hiddenMsg, 'comment with a phone number hidden automatically');
const later = calls.slice(before);
ok(!later.some((x) => x.path === 'PAGE1/messages' && x.json.recipient?.comment_id) && !later.some((x) => x.path.endsWith('/comments')), 'no second private / public reply for the same commenter and post');

// 4) the page's own reply comes back through the webhook → not duplicated
await feed({ verb: 'add', comment_id: 'PAGE1_POST1_C1_reply', parent_id: 'PAGE1_POST1_C1', from: { id: 'PAGE1', name: 'GS Power' }, message: 'x' });
await sleep(800);
const msgs = (await call(`/conversations/${thread.id}/messages`, { token: admin })).body;
ok(msgs.filter((m) => m.externalId === 'PAGE1_POST1_C1_reply').length === 1, "page's own reply not duplicated by its webhook");

// 5) manual: unhide, reply from the composer, private reply refused twice
const r1 = await call(`/conversations/${thread.id}/comments/${hiddenMsg.id}/hide`, { token: admin, method: 'POST', json: { hidden: false } });
ok(r1.body.hidden === false && calls.some((x) => x.path === 'PAGE1_POST1_C2' && x.json.is_hidden === false), 'manual unhide');
const fd = new FormData(); fd.append('text', 'Dạ shop gọi lại ngay ạ');
const sent = await fetch(`${BASE}/api/conversations/${thread.id}/messages`, { method: 'POST', body: fd, headers: { Authorization: `Bearer ${admin}` } });
ok(sent.status < 300 && calls.some((x) => x.path === 'PAGE1_POST1_C2/comments' && x.json.message === 'Dạ shop gọi lại ngay ạ'), 'composer in a comment thread answers the latest comment publicly');
const c1 = msgs.find((m) => m.externalId === 'PAGE1_POST1_C1');
const again = await call(`/conversations/${thread.id}/comments/${c1.id}/private-reply`, { token: admin, method: 'POST', json: { text: 'hi' } });
ok(again.status === 400, 'second private message to the same comment refused (Meta allows one)');

// 6) customer deletes a comment
await feed({ verb: 'remove', comment_id: 'PAGE1_POST1_C2', from: { id: 'U1' } });
ok(!!(await until(async () => (await call(`/conversations/${thread.id}/messages`, { token: admin })).body.find?.((m) => m.externalId === 'PAGE1_POST1_C2' && m.deleted))), 'deleted comment marked');

// 7) comment threads are never routed / queued
const queue = (await call('/conversations?filter=queue', { token: admin })).body.items;
ok(!queue.some((x) => x.type === 'COMMENT'), 'comment threads are not in the queue');

// 8) a comment thread already moved to Messenger is off the inbox (all / messenger tabs, badges) but stays in the comment tab
const all = (await call('/conversations', { token: admin })).body.items;
const fbc = (await call('/conversations?tab=fb_comments', { token: admin })).body.items;
const counts = (await call('/conversations/counts', { token: admin })).body;
ok(!all.some((x) => x.id === thread.id) && all.some((x) => x.id === dmId) && fbc.some((x) => x.id === thread.id), 'moved-to-DM comment thread hidden from the inbox, kept for the post view');
ok(counts.all === all.filter((x) => x.unreadCount > 0).length, `inbox badge leaves the moved comment thread out (${JSON.stringify(counts)} vs ${all.filter((x) => x.unreadCount > 0).length})`);

// 9) private message refused while another app holds the thread (#10) → tried again automatically until it goes through
// (server started with PRIVATE_RETRY_DELAYS=1,1,1 → retries a second apart, checked every 15 s)
await feed({ verb: 'add', comment_id: 'PAGE1_POST1_C9', from: { id: 'U9', name: 'Trần Thị Chín' }, message: 'tư vấn giúp em' });
const t9 = await until(async () => (await call('/conversations?tab=fb_comments', { token: admin })).body.items?.find((x) => x.contact?.name === 'Trần Thị Chín'));
const note9 = await until(async () => (await call(`/conversations/${t9.id}/messages`, { token: admin })).body.find?.((m) => m.direction === 'SYSTEM' && m.text.includes('sẽ tự gửi lại')));
ok(!!note9, 'failed private message (#10) says it will be retried');
const dm9 = await until(async () => (await call(`/conversations/${t9.id}`, { token: admin })).body.linkedConversationId, 60000);
const tries9 = calls.filter((x) => x.json.recipient?.comment_id === 'PAGE1_POST1_C9').length;
ok(!!dm9 && tries9 === 3, `private message retried until sent, then linked to the DM (${tries9} tries)`);
const after9 = calls.length; await sleep(16000);
ok(!calls.slice(after9).some((x) => x.json.recipient?.comment_id === 'PAGE1_POST1_C9'), 'no more tries once it went through');

// 10) Meta AI already messaged the commenter privately (#10900) → counts as moved to Messenger, off the inbox, no retry
await feed({ verb: 'add', comment_id: 'PAGE1_POST1_C10', from: { id: 'U10', name: 'Lê Văn Mười' }, message: 'giá sao ạ' });
const t10 = await until(async () => (await call('/conversations?tab=fb_comments', { token: admin })).body.items?.find((x) => x.contact?.name === 'Lê Văn Mười' && x.privateRepliedAt));
const inbox10 = (await call('/conversations', { token: admin })).body.items;
ok(!!t10 && !inbox10.some((x) => x.id === t10.id), 'comment already messaged by another Meta app (#10900) leaves the inbox');
await sleep(16000);
ok(calls.filter((x) => x.json.recipient?.comment_id === 'PAGE1_POST1_C10').length === 1, 'and is not retried');

graph.close();
sock.close();
