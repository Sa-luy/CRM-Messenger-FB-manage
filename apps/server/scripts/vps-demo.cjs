// Push test customer messages into a deployed (Postgres) instance, from INSIDE the server container:
//   docker compose -f docker-compose.vps.yml exec -T server node - < apps/server/scripts/vps-demo.cjs
// Creates a fake page "Fanpage thử nghiệm (demo)" + fresh customers each run, then sends webhooks
// signed with the App Secret currently in use (dashboard value, else FB_APP_SECRET). Never prints secrets.
const { createHmac, createCipheriv, createDecipheriv, randomBytes, randomUUID } = require('crypto');
const { Client } = require('/app/server/node_modules/pg');

const KEY = Buffer.from(process.env.ENCRYPTION_KEY, 'base64');
const PAGE = 'DEMO_PAGE';
const BASE = 'http://127.0.0.1:3000';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const enc = (s) => { const iv = randomBytes(12); const c = createCipheriv('aes-256-gcm', KEY, iv); const e = Buffer.concat([c.update(s, 'utf8'), c.final()]); return [iv, c.getAuthTag(), e].map((b) => b.toString('base64')).join('.'); };
const dec = (p) => { const [iv, tag, e] = p.split('.').map((s) => Buffer.from(s, 'base64')); const d = createDecipheriv('aes-256-gcm', KEY, iv); d.setAuthTag(tag); return Buffer.concat([d.update(e), d.final()]).toString('utf8'); };

(async () => {
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  const row = (await db.query(`SELECT value FROM settings WHERE key = 'secret.fb.appSecret'`)).rows[0];
  const stored = row && JSON.parse(typeof row.value === 'string' ? row.value : JSON.stringify(row.value));
  const SECRET = (stored && dec(stored)) || process.env.FB_APP_SECRET;
  if (!SECRET) throw new Error('No App Secret configured');

  let page = (await db.query(`SELECT id FROM pages WHERE "externalId" = $1`, [PAGE])).rows[0];
  if (!page) {
    page = { id: randomUUID() };
    await db.query(`INSERT INTO pages (id, channel, "externalId", name, "accessTokenEnc", "isActive", "createdAt") VALUES ($1, 'MESSENGER', $2, 'Fanpage thử nghiệm (demo)', $3, true, now())`, [page.id, PAGE, enc('DEMO_TOKEN')]);
  }
  const run = Date.now().toString(36).slice(-4);
  const NAMES = ['Nam Trần', 'Tuấn Nguyễn', 'Trung Thành', 'Hồ Bình', 'Hùng Nguyễn', 'Duy Tiến', 'Thanh Vũ', 'Mai Anh', 'Thu Hà', 'Quốc Bảo'];
  const off = parseInt(run, 36);
  const N = Number(process.env.N || 0); // N>0: N new customers, one message each (load test)
  const P = (N > 0 ? Array.from({ length: N }, (_, i) => String(i + 1)) : ['A', 'B', 'C', 'D']).map((k) => `P_${run}_${k}`);
  const who = Object.fromEntries(P.map((p, i) => [p, NAMES[(off + i) % NAMES.length] + (N > NAMES.length ? ` ${i + 1}` : '')]));
  for (const p of P) {
    await db.query(`INSERT INTO contacts (id, "pageId", channel, "externalId", name, "createdAt") VALUES ($1, $2, 'MESSENGER', $3, $4, now()) ON CONFLICT DO NOTHING`, [randomUUID(), page.id, p, who[p]]);
  }
  await db.end();

  async function say(psid, text, extra = {}) {
    const body = JSON.stringify({ object: 'page', entry: [{ id: PAGE, time: Date.now(), messaging: [{
      sender: { id: psid }, recipient: { id: PAGE }, timestamp: Date.now(), message: { mid: `demo_${randomUUID()}`, text }, ...extra }] }] });
    const res = await fetch(BASE + '/api/webhooks/facebook', { method: 'POST', body, headers: {
      'Content-Type': 'application/json', 'X-Hub-Signature-256': 'sha256=' + createHmac('sha256', SECRET).update(body).digest('hex') } });
    console.log(`  ${who[psid]}: "${text}" -> ${res.status}`);
    await sleep(1200);
  }

  if (N > 0) {
    const Q = ['Giá pin lưu trữ 16kWh bao nhiêu ạ?', 'Tư vấn điện mặt trời giúp mình', 'Inverter hybrid còn hàng không?', 'shop ơi', 'Lắp đặt có tận nơi không ạ?'];
    for (let i = 0; i < N; i++) await say(P[i], Q[i % Q.length]);
    console.log('DONE');
    return;
  }
  await say(P[0], 'Giá pin lưu trữ 16kWh bên mình bao nhiêu vậy shop?', {
    referral: { source: 'ADS', type: 'OPEN_THREAD', ad_id: '120210000000001', ads_context_data: { ad_title: 'PIN LƯU TRỮ 16kWh – BẢO HÀNH 10 NĂM' } },
  });
  await say(P[1], 'Tư vấn giúp mình hệ điện mặt trời cho nhà dùng khoảng 3 triệu tiền điện/tháng');
  await say(P[2], 'shop ơi');
  await say(P[3], 'Inverter hybrid 8kW còn hàng không ạ?');
  await say(P[0], 'sđt anh 0912 345 678, gọi zalo luôn nhé');
  await say(P[0], 'nhà anh ở thôn 3 xã Kỳ Tân, huyện Kỳ Anh, Hà Tĩnh');
  await say(P[2], 'cho mình hỏi lắp đặt có tận nơi không');
  console.log(`DONE: ${who[P[0]]} has phone + address + need -> auto lead`);
})().catch((e) => { console.error('ERROR', e.message); process.exit(1); });
