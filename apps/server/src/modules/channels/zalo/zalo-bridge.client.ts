import { HttpException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, timingSafeEqual } from 'crypto';

export interface BridgeAccount { uid: string; name: string; avatar: string | null; connected: boolean; reason: string | null }
export interface BridgeLogin { state: 'starting' | 'qr' | 'scanned' | 'done' | 'expired' | 'declined' | 'error'; qr?: string; name?: string; avatar?: string; uid?: string; error?: string }

/**
 * FR-9.4 — HTTP client of apps/zalo-bridge (the process holding the Zalo Web sessions). Both sides derive the shared
 * secret from ENCRYPTION_KEY, so there is nothing more to configure than the bridge URL.
 */
@Injectable()
export class ZaloBridgeClient {
  constructor(private readonly config: ConfigService) {}

  secret(): string {
    const key = this.config.get<string>('encryptionKey') ?? '';
    return createHmac('sha256', Buffer.from(key, 'base64')).update('zalo-bridge').digest('hex');
  }

  verify(header: string | undefined): boolean {
    const got = Buffer.from(String(header ?? ''));
    const want = Buffer.from(this.secret());
    return got.length === want.length && timingSafeEqual(got, want);
  }

  async request<T>(method: string, path: string, body?: unknown, timeoutMs = 30_000): Promise<T> {
    const base = (this.config.get<string>('zaloBridgeUrl') ?? '').replace(/\/$/, '');
    let r: Response;
    try {
      r = await fetch(`${base}${path}`, {
        method, signal: AbortSignal.timeout(timeoutMs),
        headers: { 'content-type': 'application/json', 'x-bridge-secret': this.secret() },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (e) {
      throw new HttpException(`Không kết nối được dịch vụ Zalo (${(e as Error).message})`, 503);
    }
    const data: any = await r.json().catch(() => ({}));
    if (!r.ok) throw new HttpException(data?.message ?? `Zalo bridge ${r.status}`, r.status);
    return data as T;
  }

  accounts() { return this.request<BridgeAccount[]>('GET', '/accounts', undefined, 10_000); }
  startLogin() { return this.request<{ id: string }>('POST', '/logins', {}); }
  login(id: string) { return this.request<BridgeLogin>('GET', `/logins/${encodeURIComponent(id)}`); }
  reconnect(uid: string) { return this.request<BridgeAccount>('POST', `/accounts/${encodeURIComponent(uid)}/reconnect`, {}); }
  remove(uid: string) { return this.request<{ ok: true }>('DELETE', `/accounts/${encodeURIComponent(uid)}`); }
  send(uid: string, body: { threadId: string; ref?: string; text?: string; file?: { base64: string; name: string; mime: string; type: string } }) {
    // the bridge waits 2–5 s (typing shown) before sending: allow for it plus a big file
    return this.request<{ msgId: string | null }>('POST', `/accounts/${encodeURIComponent(uid)}/send`, body, 120_000);
  }
  typing(uid: string, threadId: string) { return this.request('POST', `/accounts/${encodeURIComponent(uid)}/typing`, { threadId }, 5_000); }
  profile(uid: string, userId: string) {
    return this.request<{ name: string | null; avatar: string | null }>('GET', `/accounts/${encodeURIComponent(uid)}/users/${encodeURIComponent(userId)}`, undefined, 10_000);
  }
}

/** Zalo accounts are pages with externalId "zalo:<uid>". */
export const ZALO_PREFIX = 'zalo:';
export const zaloUid = (pageExternalId: string) => pageExternalId.replace(/^zalo:/, '');
