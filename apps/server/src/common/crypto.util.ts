// spec: FR-1.8 — AES-256-GCM for page access tokens
import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';

function key(b64: string): Buffer {
  const k = Buffer.from(b64, 'base64');
  if (k.length !== 32) throw new Error('ENCRYPTION_KEY must be 32 bytes base64');
  return k;
}

export function encrypt(plain: string, b64Key: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(b64Key), iv);
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString('base64')).join('.');
}

export function decrypt(payload: string, b64Key: string): string {
  const [iv, tag, enc] = payload.split('.').map((s) => Buffer.from(s, 'base64'));
  const d = createDecipheriv('aes-256-gcm', key(b64Key), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString('utf8');
}
