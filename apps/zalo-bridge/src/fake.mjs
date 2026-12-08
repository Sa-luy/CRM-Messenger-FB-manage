// ZALO_FAKE=1 — a stand-in for zca-js so the whole path (QR login, inbound, replies, echoes, kicks) can be tested
// end to end without a Zalo account. Driven by POST /fake/* (see handle) from scripts/zalo-smoke.mjs.
import { EventEmitter } from 'node:events';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const waiting = []; // pending QR logins: resolve({ uid, name })
const apis = new Map(); // uid → fake api
export const sent = [];
let nextId = 1000;

class FakeListener extends EventEmitter {
  start() { setTimeout(() => this.emit('connected'), 10); }
  stop() { this.emit('closed', 1000, 'manual'); }
}

function makeApi(uid) {
  const api = {
    uid,
    listener: new FakeListener(),
    getOwnId: () => uid,
    getContext: () => ({ imei: `imei-${uid}`, userAgent: 'fake' }),
    getCookie: () => [{ key: 'zpw', value: uid }],
    sendTypingEvent: async () => ({}),
    getUserInfo: async (id) => ({ changed_profiles: { [id]: { displayName: `Khách Zalo ${id}`, avatar: null } } }),
    sendMessage: async (content, threadId) => {
      const msgId = String(nextId++);
      const att = content.attachments?.[0];
      sent.push({ uid, threadId, msgId, text: content.msg ?? null, file: att ? att.filename : null });
      // Zalo sends our own message back to the listener (selfListen) — before or after the send returns
      setTimeout(() => api.listener.emit('message', userMessage(uid, threadId, true, msgId,
        att ? { msgType: 'share.file', content: { href: `http://fake/${att.filename}`, title: att.filename } } : { content: content.msg })), 5);
      return att ? { message: null, attachment: [{ msgId }] } : { message: { msgId }, attachment: [] };
    },
  };
  apis.set(uid, api);
  return api;
}

function userMessage(uid, threadId, isSelf, msgId, o) {
  return {
    type: 0, threadId, isSelf,
    data: { msgId, cliMsgId: msgId, msgType: o.msgType ?? 'webchat', uidFrom: isSelf ? uid : threadId, idTo: isSelf ? threadId : uid,
      dName: isSelf ? 'Me' : `Khách Zalo ${threadId}`, ts: String(Date.now()), content: o.content },
  };
}

globalThis.__FakeZalo = class FakeZalo {
  async login(credentials) {
    const uid = credentials?.imei?.replace(/^imei-/, '');
    if (!uid || credentials.revoked) throw new Error('fake: session revoked');
    return makeApi(uid);
  }
  loginQR(_opts, cb) {
    return new Promise((resolve) => {
      cb({ type: 0, data: { image: PNG, code: 'x', token: 't', options: {} }, actions: { abort() {}, retry() {}, saveToFile() {} } });
      waiting.push(({ uid, name }) => {
        cb({ type: 2, data: { display_name: name, avatar: '' }, actions: { abort() {}, retry() {} } });
        cb({ type: 4, data: { imei: `imei-${uid}`, userAgent: 'fake', cookie: [] }, actions: null });
        resolve(makeApi(uid));
      });
    });
  }
};

export async function handle(p, body) {
  switch (p[1]) {
    case 'scan': { // the person scans the oldest QR with their phone
      const next = waiting.shift();
      if (!next) throw Object.assign(new Error('no QR waiting'), { status: 409 });
      next({ uid: String(body.uid), name: body.name ?? `Zalo ${body.uid}` });
      return { ok: true };
    }
    case 'inbound': { // a customer (or the sale, from the phone: isSelf) writes
      const api = apis.get(String(body.uid));
      if (!api) throw Object.assign(new Error('no such account'), { status: 404 });
      const msgId = String(body.msgId ?? nextId++);
      api.listener.emit('message', { ...userMessage(api.uid, String(body.threadId), !!body.isSelf, msgId, body), type: body.group ? 1 : 0 });
      return { msgId };
    }
    case 'kick': apis.get(String(body.uid))?.listener.emit('closed', body.code ?? 3000, 'fake kick'); return { ok: true };
    case 'sent': return sent;
    default: throw Object.assign(new Error('unknown fake action'), { status: 404 });
  }
}
