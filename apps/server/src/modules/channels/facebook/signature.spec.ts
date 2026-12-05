import { createHmac } from 'crypto';
import { verifySignature } from './signature';

describe('verifySignature (FR-1.4)', () => {
  const secret = 'app-secret';
  const body = Buffer.from(JSON.stringify({ object: 'page', entry: [] }));
  const sig = 'sha256=' + createHmac('sha256', secret).update(body).digest('hex');

  it('accepts a valid signature', () => expect(verifySignature(body, sig, secret)).toBe(true));
  it('rejects a tampered body', () => expect(verifySignature(Buffer.from('{}'), sig, secret)).toBe(false));
  it('rejects a wrong secret', () => expect(verifySignature(body, sig, 'other')).toBe(false));
  it('rejects missing header', () => expect(verifySignature(body, undefined, secret)).toBe(false));
  it('rejects sha1 header', () => expect(verifySignature(body, 'sha1=abc', secret)).toBe(false));
  it('rejects when app secret not configured', () => expect(verifySignature(body, sig, '')).toBe(false));
});
