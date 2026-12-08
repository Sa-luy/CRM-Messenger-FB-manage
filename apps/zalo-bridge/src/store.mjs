// Zalo Web sessions (cookie, imei, userAgent) on disk, AES-256-GCM with ENCRYPTION_KEY, one file per account, 0600.
// Whoever has a session can read and write as that person: never log it, never send it anywhere but Zalo.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

export class SessionStore {
  constructor(dir, b64Key) {
    this.dir = dir;
    this.key = Buffer.from(b64Key, 'base64');
    if (this.key.length !== 32) throw new Error('ENCRYPTION_KEY must be 32 bytes base64');
  }
  file(uid) {
    if (!/^[0-9A-Za-z_-]+$/.test(uid)) throw new Error('bad uid');
    return path.join(this.dir, `${uid}.session`);
  }
  encrypt(obj) {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.key, iv);
    const enc = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
    return [iv, c.getAuthTag(), enc].map((b) => b.toString('base64')).join('.');
  }
  decrypt(text) {
    const [iv, tag, enc] = text.trim().split('.').map((s) => Buffer.from(s, 'base64'));
    const d = createDecipheriv('aes-256-gcm', this.key, iv);
    d.setAuthTag(tag);
    return JSON.parse(Buffer.concat([d.update(enc), d.final()]).toString('utf8'));
  }
  async put(session) {
    await fs.mkdir(this.dir, { recursive: true, mode: 0o700 });
    const f = this.file(session.uid);
    await fs.writeFile(`${f}.tmp`, this.encrypt(session), { mode: 0o600 });
    await fs.rename(`${f}.tmp`, f);
  }
  async get(uid) {
    try { return this.decrypt(await fs.readFile(this.file(uid), 'utf8')); } catch { return null; }
  }
  async delete(uid) {
    await fs.rm(this.file(uid), { force: true });
  }
  async list() {
    let names = [];
    try { names = await fs.readdir(this.dir); } catch { return []; }
    const out = [];
    for (const n of names.filter((x) => x.endsWith('.session'))) {
      const s = await this.get(n.slice(0, -'.session'.length));
      if (s) out.push(s);
    }
    return out;
  }
}
