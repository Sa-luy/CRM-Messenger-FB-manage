// E2E check for FR-4.10 / FR-10 (score routing + reply-time tracking), sqlite only.
// Start the server with FB_APP_SECRET=test on port 3999 and a fresh SQLITE_PATH, then:
//   node scripts/score-smoke.mjs [baseUrl] [sqlitePath]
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
  const body = JSON.stringify({ object: 'page', entry: [{ id: 'PAGE_S', time: Date.now(), messaging: [{ sender: { id: psid }, recipient: { id: 'PAGE_S' }, timestamp: Date.now(), message: { mid: `m_${randomUUID()}`, text } }] }] });
  return fetch(BASE + '/api/webhooks/facebook', { method: 'POST', body, headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': 'sha256=' + createHmac('sha256', 'test').update(body).digest('hex') } });
}

const admin = (await call('/auth/login', { method: 'POST', json: { email: 'admin@example.com', password: 'admin123' } })).token;
const db = new Database(DB);
const key = Buffer.from(process.env.ENCRYPTION_KEY, 'base64');
const iv = randomBytes(12); const c = createCipheriv('aes-256-gcm', key, iv);
const enc = Buffer.concat([c.update('FAKE', 'utf8'), c.final()]);
db.prepare(`INSERT OR IGNORE INTO pages (id, channel, externalId, name, accessTokenEnc, isActive, createdAt) VALUES (?, 'MESSENGER', 'PAGE_S', 'Score page', ?, 1, datetime('now'))`)
  .run(randomUUID(), [iv, c.getAuthTag(), enc].map((b) => b.toString('base64')).join('.'));

const mk = async (name, max) => {
  const email = `${name}${Date.now()}@example.com`;
  const u = await call('/users', { token: admin, method: 'POST', json: { name, email, password: 'secret123', maxConcurrent: max } });
  const t = (await call('/auth/login', { method: 'POST', json: { email, password: 'secret123' } })).token;
  return { id: u.id, token: t };
};
const star = await mk('Star', 3);
const second = await mk('Second', 5);

// Star has a strong history (35h online, 1-min replies) → high score.
const day = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
db.prepare('INSERT INTO agent_daily_stats (userId, day, onlineSeconds, replyCount, replySecondsSum) VALUES (?, ?, ?, ?, ?)').run(star.id, day, 35 * 3600, 20, 20 * 60);
db.close();

// Routing uses this month's rating (Chấm điểm): give Star a manager score too, which refreshes the routing scores.
const month = day.slice(0, 7);
const manual = (await call('/rating/criteria', { token: admin })).find((c) => c.kind === 'MANUAL');
await call('/rating/manual', { token: admin, method: 'PUT', json: { month, userId: star.id, criterionId: manual.id, points: manual.maxPoints } });
await sleep(500);
await call('/settings', { token: admin, method: 'PUT', json: { 'routing.strategy': 'score' } });
const scores = await call('/scoring', { token: admin });
ok(scores.find((s) => s.userId === star.id)?.source === 'rating', 'routing score comes from the monthly rating');
const sStar = scores.find((s) => s.userId === star.id)?.score, sSecond = scores.find((s) => s.userId === second.id)?.score;
ok(sStar > sSecond, `Star scores higher (${sStar} vs ${sSecond})`);

const sockets = [star, second].map((u) => io(BASE + '/inbox', { auth: { token: u.token }, transports: ['websocket'] }));
await sleep(1000);

for (let i = 0; i < 5; i++) { await webhook(`S_${Date.now()}_${i}`, `xin chào ${i}`); await sleep(400); }
await sleep(800);
const convs = (await call('/conversations?limit=50', { token: admin })).items ?? (await call('/conversations?limit=50', { token: admin }));
const list = Array.isArray(convs) ? convs : convs.items ?? [];
const byStar = list.filter((x) => (x.assignee?.id ?? x.assigneeId) === star.id).length;
const bySecond = list.filter((x) => (x.assignee?.id ?? x.assigneeId) === second.id).length;
ok(byStar === 3, `high score fills up to its max (Star got ${byStar}/3)`);
ok(bySecond === 2, `overflow goes to the next agent (Second got ${bySecond})`);

// Reply-time tracking: Second answers one of their customers.
const mine = list.find((x) => (x.assignee?.id ?? x.assigneeId) === second.id);
await call(`/conversations/${mine.id}/messages`, { token: second.token, method: 'POST', json: { text: 'Dạ em chào anh' } });
await sleep(500);
const after = (await call('/scoring', { token: admin })).find((s) => s.userId === second.id);
ok(after.replies === 1 && after.avgReplySeconds !== null, `reply time recorded for Second (${after.replies} reply, avg ${after.avgReplySeconds}s)`);

sockets.forEach((s) => s.disconnect());
process.exit();
