import { useEffect, useState } from 'react';
import { api } from '../api/client';
import TikTokGuide from './TikTokGuide';

type TtCreds = { appId: string; authUrl: string; secretSet: boolean; secretHint: string; redirectUri: string };

/**
 * spec: FR-9.3 — TikTok: app credentials (super admin) and "Kết nối TikTok" for a TikTok Business account.
 * Connected accounts show in the page table above (kênh TikTok); their video comments land in "Bình luận trên TikTok".
 */
export default function TikTokAccounts({ onDone }: { onDone: () => void }) {
  const params = new URLSearchParams(location.search);
  const [c, setC] = useState<TtCreds | null>(null);
  const [appId, setAppId] = useState('');
  const [authUrl, setAuthUrl] = useState('');
  const [secret, setSecret] = useState('');
  const [msg, setMsg] = useState(params.get('ttError') ? `✗ ${params.get('ttError')}` : params.get('tt') ? `✓ Đã kết nối TikTok ${params.get('tt')}` : '');

  useEffect(() => {
    if (params.has('tt') || params.has('ttError')) { history.replaceState(null, '', '/admin/pages'); onDone(); }
    api<TtCreds>('/tiktok/settings').then((r) => { setC(r); setAppId(r.appId); setAuthUrl(r.authUrl); }).catch(() => undefined);
  }, []);
  if (!c) return null;

  async function save(body: Partial<{ appId: string; secret: string; authUrl: string }>, ok: string) {
    setMsg('');
    try { const r = await api<TtCreds>('/tiktok/settings', { method: 'PUT', json: body }); setC(r); setSecret(''); setMsg(ok); }
    catch (x: any) { setMsg(x.message); }
  }
  async function connect() {
    setMsg('');
    try { location.href = (await api<{ url: string }>('/tiktok/connect-url')).url; } catch (x: any) { setMsg(x.message); }
  }
  const ready = !!(c.appId && c.secretSet && c.authUrl);

  return (
    <div className="settings">
      <h4>TikTok</h4>
      <TikTokGuide redirectUri={c.redirectUri} />
      <form className="row gap wrap" onSubmit={(e) => { e.preventDefault(); save({ appId }, 'Đã lưu App ID ✓'); }}>
        App ID
        <input style={{ flex: 1, minWidth: 260 }} placeholder="My Apps → App Detail → Basic Information" value={appId} onChange={(e) => setAppId(e.target.value)} />
        <button className="btn">Lưu</button>
      </form>
      <form className="row gap wrap" onSubmit={(e) => { e.preventDefault(); save({ secret }, 'Đã lưu Secret ✓'); }}>
        Secret
        <input type="password" autoComplete="off" required style={{ flex: 1, minWidth: 260 }}
          placeholder={c.secretSet ? `Đang dùng ${c.secretHint} — nhập để đổi` : 'Chưa có — dán Secret của app TikTok'}
          value={secret} onChange={(e) => setSecret(e.target.value)} />
        <button className="btn">Lưu Secret</button>
      </form>
      <form className="row gap wrap" onSubmit={(e) => { e.preventDefault(); save({ authUrl }, 'Đã lưu Authorization URL ✓'); }}>
        Authorization URL
        <input style={{ flex: 1, minWidth: 260 }} placeholder="TikTok account holder authorization URL (My Apps → Basic Information)" value={authUrl} onChange={(e) => setAuthUrl(e.target.value)} />
        <button className="btn">Lưu</button>
      </form>
      <div className="row gap wrap">
        <button className="btn primary" disabled={!ready} onClick={connect}>Kết nối TikTok</button>
        <span className="muted small">
          {ready ? 'Đăng nhập tài khoản TikTok Business và bấm Cho phép — bình luận video sẽ về tab "Bình luận trên TikTok" (2 phút/lần).'
            : 'Nhập đủ App ID, Secret và Authorization URL trước.'}
          {' '}Redirect URL đang dùng: <code>{c.redirectUri}</code>
        </span>
      </div>
      {msg && <div className="small pad">{msg}</div>}
    </div>
  );
}
