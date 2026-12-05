import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export class GraphError extends Error {
  constructor(message: string, public readonly status: number, public readonly body: unknown) {
    super(message);
  }
}

/** Thin Graph API wrapper (spec: FR-1.1, FR-1.2, FR-2.6). */
@Injectable()
export class GraphClient {
  private readonly log = new Logger(GraphClient.name);
  constructor(private readonly config: ConfigService) {}

  private url(path: string) {
    return `${process.env.GRAPH_BASE_URL ?? 'https://graph.facebook.com'}/${this.config.get('fb.graphVersion')}/${path.replace(/^\//, '')}`;
  }

  async request<T = any>(method: 'GET' | 'POST' | 'DELETE', path: string, token: string, body?: unknown): Promise<T> {
    const u = new URL(this.url(path));
    u.searchParams.set('access_token', token);
    const init: RequestInit = { method };
    if (body instanceof FormData) init.body = body;
    else if (body !== undefined) {
      init.body = JSON.stringify(body);
      init.headers = { 'Content-Type': 'application/json' };
    }
    const res = await fetch(u, init);
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok || json.error) {
      const msg = json?.error?.message ?? `Graph ${res.status}`;
      this.log.warn(`${method} ${path} failed: ${msg}`);
      throw new GraphError(msg, res.status, json);
    }
    return json as T;
  }

  getPage(pageId: string, token: string) {
    return this.request<{ id: string; name: string; picture?: { data?: { url?: string } } }>(
      'GET', `${pageId}?fields=id,name,picture.type(large)`, token);
  }

  /** OAuth token endpoint (code exchange / long-lived exchange); no access_token param. */
  async oauthToken(params: Record<string, string>): Promise<{ access_token: string; expires_in?: number }> {
    const u = new URL(this.url('oauth/access_token'));
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
    const res = await fetch(u);
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok || json.error) throw new GraphError(json?.error?.message ?? `Graph ${res.status}`, res.status, json);
    return json;
  }

  /** Pages the user manages, with page access tokens (long-lived when the user token is long-lived). */
  async myPages(userToken: string) {
    type P = { id: string; name: string; access_token?: string; tasks?: string[]; picture?: { data?: { url?: string } } };
    const out: P[] = [];
    let path: string | null = 'me/accounts?fields=id,name,access_token,tasks,picture&limit=100';
    for (let i = 0; path && i < 20; i++) {
      const r: { data: P[]; paging?: { next?: string } } = await this.request('GET', path, userToken);
      out.push(...r.data);
      path = r.paging?.next ? r.paging.next.replace(/^https:\/\/graph\.facebook\.com\/v[\d.]+\//, '').replace(/([?&])access_token=[^&]*&?/, '$1') : null;
    }
    return out;
  }

  subscribeApp(pageId: string, token: string) {
    const fields = 'messages,messaging_postbacks,message_reads,message_deliveries,messaging_referrals,message_echoes,feed';
    return this.request('POST', `${pageId}/subscribed_apps?subscribed_fields=${fields}`, token);
  }
}
