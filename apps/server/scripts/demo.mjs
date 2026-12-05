// Local demo data WITHOUT Facebook: creates a fake fanpage, 2 agents and sends signed webhooks
// as if customers were messaging the page. Run while the server is up:
//   npm run demo   (from D:\Chatbot)   or   node apps/server/scripts/demo.mjs
// Agents: lan@demo.local / minh@demo.local, password demo123
import { createHmac, createCipheriv, randomBytes, randomUUID } from 'crypto';
import { readFileSync } from 'fs';
import { createRequire } from 'module';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

// Work from apps/server regardless of where the script is launched.
const SERVER_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(SERVER_DIR);
const Database = createRequire(join(SERVER_DIR, 'package.json'))('better-sqlite3');

const env = Object.fromEntries(readFileSync('.env', 'utf8').split(/\r?\n/).filter((l) => /^\w+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const BASE = `http://localhost:${env.PORT || 3000}`;
const PAGE = 'DEMO_PAGE';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (env.DB_TYPE && env.DB_TYPE !== 'sqlite') throw new Error('demo.mjs only supports DB_TYPE=sqlite');
if (!env.FB_APP_SECRET) throw new Error('Set FB_APP_SECRET in .env');

async function call(path, { token, method = 'GET', json } = {}) {
  const res = await fetch(BASE + '/api' + path, {
    method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(json ? { 'Content-Type': 'application/json' } : {}) },
    body: json ? JSON.stringify(json) : undefined,
  });
  return res.json().catch(() => ({}));
}

async function say(psid, text, extra = {}) {
  const body = JSON.stringify({ object: 'page', entry: [{ id: PAGE, time: Date.now(), messaging: [{
    sender: { id: psid }, recipient: { id: PAGE }, timestamp: Date.now(), message: { mid: `demo_${randomUUID()}`, text }, ...extra }] }] });
  const res = await fetch(BASE + '/api/webhooks/facebook', {
    method: 'POST', body,
    headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': 'sha256=' + createHmac('sha256', env.FB_APP_SECRET).update(body).digest('hex') },
  });
  console.log(`  ${customers[psid]}: "${text}" → ${res.status}`);
  await sleep(700);
}

// 1. fake page + named contacts directly in the DB (Graph API can't be called without a real token)
const db = new Database(env.SQLITE_PATH || './data/inbox.sqlite');
let page = db.prepare('SELECT id FROM pages WHERE externalId = ?').get(PAGE);
if (!page) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', Buffer.from(env.ENCRYPTION_KEY, 'base64'), iv);
  const enc = Buffer.concat([c.update('DEMO_TOKEN', 'utf8'), c.final()]);
  page = { id: randomUUID() };
  db.prepare(`INSERT INTO pages (id, channel, externalId, name, accessTokenEnc, isActive, createdAt) VALUES (?, 'MESSENGER', ?, 'GS Power (demo)', ?, 1, datetime('now'))`)
    .run(page.id, PAGE, [iv, c.getAuthTag(), enc].map((b) => b.toString('base64')).join('.'));
}
// New customers on every run, so you can watch them being routed to whoever is online.
const run = Date.now().toString(36).slice(-4);
const NAMES = ['Nam Tran', 'Tuấn Nguyễn', 'Trung Thành', 'Hồ Bình', 'Hùng Nguyễn', 'Duy Tiến', 'Thanh Vũ', 'Mai Anh'];
const pick = (i) => NAMES[(parseInt(run, 36) + i) % NAMES.length];
const P = { A: `P_${run}_A`, B: `P_${run}_B`, C: `P_${run}_C` };
const customers = { [P.A]: pick(0), [P.B]: pick(1), [P.C]: pick(2) };
for (const [psid, name] of Object.entries(customers)) {
  db.prepare(`INSERT OR IGNORE INTO contacts (id, pageId, channel, externalId, name, createdAt) VALUES (?, ?, 'MESSENGER', ?, ?, datetime('now'))`)
    .run(randomUUID(), page.id, psid, name);
}
db.close();
console.log('✔ fake fanpage "GS Power (demo)"');

// 2. agents
const admin = await call('/auth/login', { method: 'POST', json: { email: env.ADMIN_EMAIL, password: env.ADMIN_PASSWORD } });
if (!admin.token) throw new Error('Admin login failed — is the server running?');
for (const [name, email] of [['Lan', 'lan@demo.local'], ['Minh', 'minh@demo.local']]) {
  await call('/users', { token: admin.token, method: 'POST', json: { name, email, password: 'demo123', maxConcurrent: 3 } });
}
console.log('✔ agents lan@demo.local, minh@demo.local (password demo123)');

// 3. customers write in
console.log('Sending customer messages…');
await say(P.A, 'Giá pin lưu trữ GS Power 16kWh là bao nhiêu?', {
  referral: { source: 'ADS', type: 'OPEN_THREAD', ad_id: '120210000000001', ads_context_data: { ad_title: 'PIN LƯU TRỮ GS POWER 16kWh: CHẤT LƯỢNG CHUẨN HÀN' } },
});
await say(P.B, 'Tư vấn giúp mình hệ giảm tiền điện tháng 3 triệu');
await say(P.C, 'shop ơi');
await say(P.A, 'sđt anh 0912 345 678, zalo luôn nhé');
await say(P.A, 'nhà anh ở thôn 3 xã Kỳ Tân, huyện Kỳ Anh, Hà Tĩnh');
console.log(`
Done. ${customers[P.A]} now has phone + address + need → auto lead (tab "Khách tiềm năng").`);
