const TOKEN_KEY = 'inbox.token';

export const auth = {
  get token() { return localStorage.getItem(TOKEN_KEY); },
  set(token: string | null) { token ? localStorage.setItem(TOKEN_KEY, token) : localStorage.removeItem(TOKEN_KEY); },
};

export class ApiError extends Error { constructor(msg: string, public status: number) { super(msg); } }

export async function api<T = any>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const headers: Record<string, string> = { ...(init.headers as Record<string, string>) };
  if (auth.token) headers.Authorization = `Bearer ${auth.token}`;
  let body = init.body;
  if (init.json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(init.json); }
  const res = await fetch(`/api${path}`, { ...init, headers, body });
  if (res.status === 401) { auth.set(null); if (!location.pathname.startsWith('/login')) location.href = '/login'; }
  const text = await res.text();
  const data = text ? (() => { try { return JSON.parse(text); } catch { return text; } })() : null;
  if (!res.ok) {
    const m = data?.message;
    throw new ApiError(Array.isArray(m) ? m.join(', ') : m ?? `Lỗi ${res.status}`, res.status);
  }
  return data as T;
}

/** Media is served behind auth; <img>/<video> can't send headers so pass the token in the query. */
export function mediaUrl(url: string | null | undefined) {
  if (!url) return '';
  if (!url.startsWith('/api/media/')) return url;
  return `${url}?t=${encodeURIComponent(auth.token ?? '')}`;
}

export const qs = (o: Record<string, unknown>) =>
  '?' + Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&');
