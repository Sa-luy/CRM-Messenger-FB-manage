// spec: FR-9.4 — Zalo cá nhân. One Zalo Web session (zca-js, unofficial) per sale's personal Zalo account.
// Customer 1:1 messages go to the inbox server (POST /channels/zalo/events); the server sends replies through
// POST /accounts/:uid/send. Groups are ignored. No bulk sending, no friend requests: only answers to people who wrote.
import http from 'node:http';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { SessionStore } from './store.mjs';
import { toEvent } from './convert.mjs';
import { createZalo, ThreadType, LoginEvent, CloseReason } from './zalo.mjs';

const PORT = Number(process.env.ZALO_BRIDGE_PORT ?? 3100);
const SERVER_URL = (process.env.ZALO_SERVER_URL ?? 'http://server:3000/api').replace(/\/$/, '');
const KEY = process.env.ENCRYPTION_KEY;
if (!KEY) { console.error('ENCRYPTION_KEY is required'); process.exit(1); }
/** Shared secret between server and bridge, derived from ENCRYPTION_KEY: nothing else to configure. */
export const SECRET = createHmac('sha256', Buffer.from(KEY, 'base64')).update('zalo-bridge').digest('hex');
// "natural" delay before each answer, with the typing indicator (FR-9.4 safety rule): ZALO_SEND_DELAY_MS=min-max
const [DELAY_MIN, DELAY_MAX] = (process.env.ZALO_SEND_DELAY_MS ?? '2000-5000').split('-').map(Number);
const RECONNECT_MS = [30_000, 60_000, 120_000, 300_000, 600_000];

const store = new SessionStore(process.env.ZALO_DATA_DIR ?? '/data/zalo', KEY);
/** uid → { api, name, avatar, connected, reason, retries, pending: [{ threadId, ref, text, file, at }] } */
const accounts = new Map();
/** login id → { state, qr, name, uid, error, at } */
const logins = new Map();
const log = (...a) => console.log(new Date().toISOString(), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- events to the server (retried while the server is down) ----------
const outbox = [];
async function post(event) {
  outbox.push({ event, tries: 0 });
  await flush();
}
let flushing = false;
async function flush() {
  if (flushing) return;
  flushing = true;
  try {
    while (outbox.length) {
      const item = outbox[0];
      try {
        const r = await fetch(`${SERVER_URL}/channels/zalo/events`, {
          method: 'POST', headers: { 'content-type': 'application/json', 'x-bridge-secret': SECRET }, body: JSON.stringify(item.event),
        });
        if (!r.ok && r.status >= 500) throw new Error(`server ${r.status}`);
        outbox.shift();
      } catch (e) {
        if (++item.tries > 360) { outbox.shift(); log('drop event after retries', item.event.type); continue; }
        setTimeout(() => { flushing = false; flush(); }, 10_000);
        return;
      }
    }
  } finally {
    if (!outbox.length) flushing = false;
  }
}

// ---------- accounts ----------
function status(acc, connected, reason = null) {
  const changed = acc.connected !== connected || acc.reason !== reason;
  acc.connected = connected;
  acc.reason = reason;
  if (changed) post({ type: 'status', accountUid: acc.uid, name: acc.name, avatar: acc.avatar, connected, reason });
}

/** Matches our own sends with their echo (isSelf) so the server keeps one message, not two. */
function takePending(acc, threadId, ev) {
  const now = Date.now();
  acc.pending = acc.pending.filter((p) => now - p.at < 120_000);
  const i = acc.pending.findIndex((p) => p.threadId === threadId
    && (ev.attachments.length ? !!p.file : !p.file && (p.text ?? '').trim() === (ev.text ?? '').trim()));
  if (i < 0) return undefined;
  return acc.pending.splice(i, 1)[0].ref;
}

function listen(acc) {
  const l = acc.api.listener;
  l.on('connected', () => { acc.retries = 0; status(acc, true); log(`listening ${acc.uid} (${acc.name})`); });
  l.on('message', (m) => {
    if (m.type !== ThreadType.User) return; // groups are not customers
    const ev = toEvent(acc.uid, m);
    if (!ev) return;
    if (ev.isSelf) ev.ref = takePending(acc, ev.threadId, ev);
    post(ev);
  });
  l.on('closed', (code, reason) => {
    log(`listener closed ${acc.uid}: ${code} ${reason}`);
    if (acc.stopped) return;
    // another Zalo Web tab took the session (3000) or Zalo kicked it (3003): reconnecting would kick the person back
    if (code === CloseReason.DuplicateConnection || code === CloseReason.KickConnection) {
      return status(acc, false, code === CloseReason.DuplicateConnection
        ? 'Zalo Web đang được mở ở nơi khác (chat.zalo.me) — đóng nó rồi bấm Kết nối lại'
        : 'Zalo đã ngắt phiên đăng nhập — quét lại mã QR');
    }
    status(acc, false, 'Mất kết nối với Zalo, đang thử kết nối lại');
    const wait = RECONNECT_MS[Math.min(acc.retries++, RECONNECT_MS.length - 1)];
    setTimeout(() => { if (!acc.stopped) reconnect(acc.uid).catch((e) => log('reconnect failed', acc.uid, e.message)); }, wait);
  });
  l.on('error', (e) => log(`listener error ${acc.uid}:`, e?.message ?? e));
  l.start();
}

async function open(session) {
  const zalo = createZalo();
  let api;
  try {
    api = await zalo.login(session.credentials);
  } catch (e) {
    const acc = accounts.get(session.uid) ?? { uid: session.uid, name: session.name, avatar: session.avatar, pending: [], retries: 0 };
    accounts.set(session.uid, acc);
    status(acc, false, 'Phiên Zalo hết hạn hoặc đã đăng xuất — quét lại mã QR');
    throw e;
  }
  const old = accounts.get(session.uid);
  if (old?.api) { old.stopped = true; try { old.api.listener.stop(); } catch { /* already stopped */ } }
  const acc = { uid: session.uid, name: session.name, avatar: session.avatar, api, pending: [], retries: old?.retries ?? 0 };
  accounts.set(session.uid, acc);
  listen(acc);
  return acc;
}

async function reconnect(uid) {
  const s = await store.get(uid);
  if (!s) throw Object.assign(new Error('Chưa có phiên đăng nhập cho tài khoản này'), { status: 404 });
  return open(s);
}

function startLogin() {
  const id = Math.random().toString(36).slice(2, 12);
  const entry = { state: 'starting', at: Date.now() };
  logins.set(id, entry);
  const zalo = createZalo();
  let creds = null;
  zalo.loginQR({}, (ev) => {
    switch (ev.type) {
      case LoginEvent.QRCodeGenerated: entry.state = 'qr'; entry.qr = `data:image/png;base64,${ev.data.image}`; break;
      case LoginEvent.QRCodeExpired: entry.state = 'expired'; ev.actions?.abort(); break;
      case LoginEvent.QRCodeScanned: entry.state = 'scanned'; entry.name = ev.data.display_name; entry.avatar = ev.data.avatar; break;
      case LoginEvent.QRCodeDeclined: entry.state = 'declined'; ev.actions?.abort(); break;
      case LoginEvent.GotLoginInfo: creds = ev.data; break;
    }
  }).then(async (api) => {
    const uid = String(await api.getOwnId());
    const credentials = creds ?? { ...api.getContext?.(), cookie: api.getCookie?.() };
    const session = { uid, name: entry.name ?? uid, avatar: entry.avatar ?? null, credentials };
    await store.put(session);
    const old = accounts.get(uid);
    if (old?.api) { old.stopped = true; try { old.api.listener.stop(); } catch { /* */ } }
    const acc = { uid, name: session.name, avatar: session.avatar, api, pending: [], retries: 0 };
    accounts.set(uid, acc);
    listen(acc);
    Object.assign(entry, { state: 'done', uid, qr: undefined });
    log(`logged in ${uid} (${session.name})`);
  }).catch((e) => {
    if (entry.state !== 'expired' && entry.state !== 'declined') Object.assign(entry, { state: 'error', error: e.message });
  });
  return id;
}

async function send(uid, body) {
  const acc = accounts.get(uid);
  if (!acc?.api) throw Object.assign(new Error('Tài khoản Zalo chưa kết nối'), { status: 409 });
  if (!acc.connected) throw Object.assign(new Error(acc.reason ?? 'Tài khoản Zalo đang mất kết nối'), { status: 409 });
  const { threadId, ref, text, file } = body;
  if (!threadId || (!text && !file)) throw Object.assign(new Error('threadId và text/file là bắt buộc'), { status: 400 });
  acc.pending.push({ threadId, ref, text, file: !!file, at: Date.now() });
  await acc.api.sendTypingEvent(threadId, ThreadType.User).catch(() => undefined);
  await sleep(DELAY_MIN + Math.random() * Math.max(0, DELAY_MAX - DELAY_MIN));
  const content = file
    ? { msg: text ?? '', attachments: [{ data: Buffer.from(file.base64, 'base64'), filename: safeName(file.name), metadata: { totalSize: Buffer.byteLength(file.base64, 'base64') } }] }
    : { msg: text };
  const r = await acc.api.sendMessage(content, threadId, ThreadType.User);
  const msgId = r?.message?.msgId ?? r?.attachment?.[0]?.msgId;
  return { msgId: msgId != null ? String(msgId) : null };
}
const safeName = (n) => (/\.[a-z0-9]{1,8}$/i.test(n ?? '') ? n : `${n || 'file'}.bin`).replace(/[\\/]/g, '_');

async function profile(uid, userId) {
  const acc = accounts.get(uid);
  if (!acc?.api) throw Object.assign(new Error('Tài khoản Zalo chưa kết nối'), { status: 409 });
  const r = await acc.api.getUserInfo(userId);
  const p = r?.changed_profiles?.[userId] ?? r?.changed_profiles?.[`${userId}_0`] ?? Object.values(r?.changed_profiles ?? {})[0];
  return { name: p?.displayName || p?.zaloName || null, avatar: p?.avatar || null };
}

async function remove(uid) {
  const acc = accounts.get(uid);
  if (acc) { acc.stopped = true; try { acc.api?.listener.stop(); } catch { /* */ } }
  accounts.delete(uid);
  await store.delete(uid);
}

// ---------- HTTP ----------
function authorized(req) {
  const got = Buffer.from(String(req.headers['x-bridge-secret'] ?? ''));
  const want = Buffer.from(SECRET);
  return got.length === want.length && timingSafeEqual(got, want);
}
async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const c of req) { size += c.length; if (size > 40 * 1024 * 1024) throw Object.assign(new Error('too large'), { status: 413 }); chunks.push(c); }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
}
const view = (a) => ({ uid: a.uid, name: a.name, avatar: a.avatar, connected: !!a.connected, reason: a.reason ?? null });

export const server = http.createServer(async (req, res) => {
  const reply = (code, data) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
  try {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname.split('/').filter(Boolean);
    if (req.method === 'GET' && url.pathname === '/health') return reply(200, { ok: true, accounts: accounts.size });
    if (!authorized(req)) return reply(403, { message: 'forbidden' });
    const body = req.method === 'POST' ? await readJson(req) : {};
    if (req.method === 'POST' && url.pathname === '/logins') return reply(200, { id: startLogin() });
    if (req.method === 'GET' && p[0] === 'logins' && p[1]) {
      const l = logins.get(p[1]);
      return l ? reply(200, l) : reply(404, { message: 'Phiên đăng nhập QR đã hết hạn' });
    }
    if (req.method === 'GET' && url.pathname === '/accounts') return reply(200, [...accounts.values()].map(view));
    if (p[0] === 'accounts' && p[1]) {
      const uid = p[1];
      if (req.method === 'DELETE' && p.length === 2) { await remove(uid); return reply(200, { ok: true }); }
      if (req.method === 'POST' && p[2] === 'reconnect') return reply(200, view(await reconnect(uid)));
      if (req.method === 'POST' && p[2] === 'send') return reply(200, await send(uid, body));
      if (req.method === 'POST' && p[2] === 'typing') {
        await accounts.get(uid)?.api?.sendTypingEvent(body.threadId, ThreadType.User).catch(() => undefined);
        return reply(200, { ok: true });
      }
      if (req.method === 'GET' && p[2] === 'users' && p[3]) return reply(200, await profile(uid, p[3]));
    }
    if (process.env.ZALO_FAKE === '1' && p[0] === 'fake') return reply(200, await (await import('./fake.mjs')).handle(p, body, { accounts, logins }));
    reply(404, { message: 'not found' });
  } catch (e) {
    log('error', req.method, req.url, e.message);
    reply(e.status ?? 500, { message: e.message });
  }
});

// login entries are only needed while someone is scanning
setInterval(() => { for (const [id, l] of logins) if (Date.now() - l.at > 15 * 60_000) logins.delete(id); }, 60_000).unref();

server.listen(PORT, async () => {
  log(`zalo-bridge on :${PORT}${process.env.ZALO_FAKE === '1' ? ' (FAKE mode)' : ''} → ${SERVER_URL}`);
  for (const s of await store.list()) {
    await open(s).then(() => log(`restored ${s.uid} (${s.name})`)).catch((e) => log(`restore ${s.uid} failed: ${e.message}`));
    await sleep(1500);
  }
});
