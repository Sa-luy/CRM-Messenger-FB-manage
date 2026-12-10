import { useEffect, useState } from 'react';
import { StaffName } from '../components/StaffAvatar';
import { api, mediaUrl } from '../api/client';
import { useStore } from '../store/store';
import { type Label, type Page, type PresenceRow, type User, type Role, isSuper } from '../types';
import { STATUS_COLOR } from '../util';
import ZaloAccounts from '../components/ZaloAccounts';
import TikTokAccounts from '../components/TikTokAccounts';
import { TelegramAdmin } from '../components/TelegramAccounts';

type Score = { userId: string; score: number; onlineHours: number; avgReplySeconds: number | null; replies: number; source?: 'rating' | 'legacy'; ratingTotal?: number; grade?: string };
const fmtSecs = (n: number) => (n < 60 ? `${n}s` : `${Math.round(n / 60)}p`);

/** Online & free / full / busy / away / offline — what routing actually sees (FR-3.5). */
/** cap = module 1/2 limit of customers waiting for a reply (null = old strategies: open conversations vs per-user max). */
function workState(p?: PresenceRow, cap: number | null = null): { label: string; color: string } {
  if (!p || p.status === 'OFFLINE') return { label: 'Offline', color: STATUS_COLOR.OFFLINE };
  if (p.status === 'AWAY') return { label: 'Vắng mặt', color: STATUS_COLOR.AWAY };
  if (p.status === 'BUSY') return { label: 'Bận (tự đặt)', color: STATUS_COLOR.BUSY };
  if (cap !== null ? (p.pending ?? 0) >= cap : p.open >= p.max) return { label: 'Online · đầy việc', color: STATUS_COLOR.BUSY };
  return { label: 'Online · rảnh', color: STATUS_COLOR.ONLINE };
}

/** spec: FR-6.1 — Họ / Tên; accounts made before the split show their full name cut at the last word. */
function namesOf(u: User) {
  if (u.givenName || u.familyName) return { familyName: u.familyName ?? '', givenName: u.givenName ?? '' };
  const cut = u.name.trim().lastIndexOf(' ');
  return { familyName: cut > 0 ? u.name.slice(0, cut) : '', givenName: u.name.trim().slice(cut + 1) };
}

/** FR-6.12 — role picker: only a Super Admin grants Admin / Super Admin. */
const ROLE_TEXT: Record<Role, string> = { AGENT: 'Nhân viên', ADMIN: 'Admin', SUPER_ADMIN: 'Super Admin' };
const roleOptions = (Object.keys(ROLE_TEXT) as Role[]).map((r) => <option key={r} value={r}>{ROLE_TEXT[r]}</option>);

function Agents() {
  const [users, setUsers] = useState<User[]>([]);
  const [f, setF] = useState({ familyName: '', givenName: '', email: '', password: '', role: 'AGENT', maxConcurrent: 5 });
  const [err, setErr] = useState('');
  const load = () => api<User[]>('/users').then(setUsers);
  useEffect(() => { load(); }, []);
  // Modules 1/2 limit "customers waiting for a reply" for everyone; the per-user max only matters for the old strategies.
  const [routing, setRouting] = useState<{ strategy: string; cap: number; tiers: number[] } | null>(null);
  useEffect(() => {
    api<Record<string, any>>('/settings').then((v) => {
      const st = v['routing.strategy'];
      const tiers: number[] = v['routing.tiers'] ?? [5, 10, 15, 20];
      setRouting({ strategy: st, tiers, cap: st === 'spread' ? Number(v['routing.spreadCap'] ?? 20) : Math.max(...tiers) });
    }).catch(() => undefined);
  }, []);
  const moduleMode = routing?.strategy === 'tiered' || routing?.strategy === 'spread';
  const cap = moduleMode ? routing!.cap : null;
  // Live status: store is updated on every presence.update socket event; poll too so load (open/max) stays fresh.
  const presence = useStore((s) => s.presence);
  const [polled, setPolled] = useState<PresenceRow[]>([]);
  const [scores, setScores] = useState<Score[]>([]);
  const scoreOf = (id: string) => scores.find((x) => x.userId === id);
  useEffect(() => {
    const tick = () => {
      api<PresenceRow[]>('/presence').then(setPolled).catch(() => {});
      api<Score[]>('/scoring').then(setScores).catch(() => {});
    };
    tick(); const t = setInterval(tick, 10_000); return () => clearInterval(t);
  }, [presence]);
  const live = (id: string) => polled.find((p) => p.id === id) ?? presence.find((p) => p.id === id);

  async function create(e: React.FormEvent) {
    e.preventDefault(); setErr('');
    try { await api('/users', { method: 'POST', json: f }); setF({ familyName: '', givenName: '', email: '', password: '', role: 'AGENT', maxConcurrent: 5 }); load(); }
    catch (x: any) { setErr(x.message); }
  }
  const patch = (id: string, body: Partial<User> & { password?: string }) =>
    api(`/users/${id}`, { method: 'PATCH', json: body }).then(load).catch((x) => setErr(x.message));
  const me = useStore((s) => s.me);
  /** FR-6.12 — an Admin manages sales only; Admin / Super Admin accounts are the Super Admin's. */
  const canManage = (u: User) => isSuper(me) || u.role === 'AGENT';
  const [edit, setEdit] = useState<{ id: string; familyName: string; givenName: string; email: string } | null>(null);
  async function saveEdit() {
    if (!edit) return;
    setErr('');
    try { await api(`/users/${edit.id}`, { method: 'PATCH', json: { familyName: edit.familyName, givenName: edit.givenName, email: edit.email } }); setEdit(null); load(); }
    catch (x: any) { setErr(x.message); }
  }
  async function setStatusFor(id: string, status: string) {
    setErr('');
    try { await api(`/presence/${id}/status`, { method: 'PATCH', json: { status } }); api<PresenceRow[]>('/presence').then(setPolled); }
    catch (x: any) { setErr(x.message); }
  }
  const toggleLock = (u: User) => {
    if (u.isActive && !confirm(`Khoá tài khoản ${u.name}? Người này bị đăng xuất ngay, không nhận khách mới; hội thoại đang xử lý được chia lại cho người khác.`)) return;
    patch(u.id, { isActive: !u.isActive });
  };

  return (
    <>
      <form className="row gap wrap" onSubmit={create}>
        <input placeholder="Họ (vd: Nguyễn Thị)" value={f.familyName} onChange={(e) => setF({ ...f, familyName: e.target.value })} />
        <input placeholder="Tên (vd: Lan)" required style={{ width: 110 }} value={f.givenName} onChange={(e) => setF({ ...f, givenName: e.target.value })} />
        <input placeholder="Email" type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        <input placeholder="Mật khẩu (≥6)" type="password" required value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
        {isSuper(me) && <select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>{roleOptions}</select>}
        {!moduleMode && <label className="row gap small">Tối đa<input type="number" min={1} max={100} style={{ width: 70 }} value={f.maxConcurrent} onChange={(e) => setF({ ...f, maxConcurrent: Number(e.target.value) })} /></label>}
        <button className="btn primary">Thêm nhân viên</button>
      </form>
      {err && <div className="error">{err}</div>}
      {moduleMode && (
        <p className="muted small">
          Đang chia khách theo <b>{routing!.strategy === 'spread' ? `Module 2 — Rải đều: mỗi sale tối đa ${cap} khách chưa trả lời` : `Module 1 — Theo vòng ${routing!.tiers.join(' → ')} khách chưa trả lời, chia theo tỉ lệ điểm`}</b> (đặt ở Cài đặt, chung cho mọi sale).
          Cột "Số hội thoại tối đa" chỉ dùng cho cách chia cũ nên đang ẩn.
        </p>
      )}
      <table className="table">
        <thead><tr><th>Họ</th><th>Tên</th><th>Email</th><th>Trực tuyến</th>{moduleMode ? <th title="Khách đang chờ sale này trả lời / mức tối đa của module">Chưa trả lời</th> : <th>Đang xử lý</th>}<th title="% điểm tháng này ở trang Chấm điểm — dùng để chia khách khi chọn thuật toán “Theo điểm nhân viên”">Điểm</th><th>Vai trò</th><th title="Hệ thống tự chia khách mới cho người này khi họ online & còn chỗ">Nhận khách tự động</th>{!moduleMode && <th>Số hội thoại tối đa</th>}<th>Tài khoản</th><th></th></tr></thead>
        <tbody>{users.map((u) => (
          <tr key={u.id}>
            {edit?.id === u.id
              ? <><td><input value={edit.familyName} placeholder="Họ" onChange={(e) => setEdit({ ...edit, familyName: e.target.value })} /></td>
                  <td><input value={edit.givenName} placeholder="Tên" style={{ width: 90 }} onChange={(e) => setEdit({ ...edit, givenName: e.target.value })} /></td>
                  <td><input type="email" value={edit.email} onChange={(e) => setEdit({ ...edit, email: e.target.value })} /></td></>
              : <><td>{namesOf(u).familyName}</td><td className="nowrap"><StaffName id={u.id} name={namesOf(u).givenName} size={26} bold /></td><td>{u.email}</td></>}
            <td className="nowrap">{(() => { const p = live(u.id); const st = workState(p, cap); return <><span className="dot" style={{ background: st.color }} /> {st.label}</>; })()}
              {u.isActive && <select className="mini-select" value="" title="Quản trị đặt trạng thái cho nhân viên" onChange={(e) => e.target.value && setStatusFor(u.id, e.target.value)}>
                <option value="">Đặt…</option><option value="ONLINE">Đang có mặt</option><option value="BUSY">Bận</option><option value="AWAY">Vắng mặt</option><option value="OFFLINE">Offline</option>
              </select>}
            </td>
            <td>{live(u.id) ? (moduleMode ? <span title={`${live(u.id)!.open} hội thoại đang mở`}>{live(u.id)!.pending ?? 0}/{cap}</span> : `${live(u.id)!.open}/${live(u.id)!.max}`) : '—'}</td>
            <td className="nowrap">{(() => { const sc = scoreOf(u.id); if (sc?.source === 'rating') return <a href="/rating" title={`Chấm điểm tháng này: ${sc.ratingTotal} điểm · ${sc.grade}`}><b>{sc.score}%</b> <span className="muted small">{sc.grade}</span></a>; return sc ? <span title={`7 ngày: online ${sc.onlineHours} giờ · ${sc.replies} lần trả lời${sc.avgReplySeconds !== null ? ` · TB ${fmtSecs(sc.avgReplySeconds)}` : ''}`}><b>{sc.score}</b> <span className="muted small">{sc.onlineHours}h · {sc.avgReplySeconds !== null ? fmtSecs(sc.avgReplySeconds) : '—'}</span></span> : '—'; })()}</td>
            <td>{isSuper(me) && !(u.id === me?.id && u.role === 'SUPER_ADMIN')
              ? <select value={u.role} onChange={(e) => patch(u.id, { role: e.target.value as Role })}>{roleOptions}</select>
              : <span className={u.role === 'AGENT' ? '' : 'pill sent'}>{ROLE_TEXT[u.role]}</span>}</td>
            <td><label className="switch" title={u.autoAssign === null || u.autoAssign === undefined ? 'Theo mặc định của vai trò' : 'Đã đặt riêng'}>
              <input type="checkbox" disabled={!canManage(u)} checked={u.autoAssign ?? u.role === 'AGENT'} onChange={(e) => patch(u.id, { autoAssign: e.target.checked })} />
              <span>{(u.autoAssign ?? u.role === 'AGENT') ? 'Có' : 'Không'}</span>
            </label></td>
            {!moduleMode && <td><input type="number" min={1} max={100} style={{ width: 70 }} defaultValue={u.maxConcurrent} onBlur={(e) => Number(e.target.value) !== u.maxConcurrent && patch(u.id, { maxConcurrent: Number(e.target.value) })} /></td>}
            <td>{u.isActive ? <span className="pill sent">Hoạt động</span> : <span className="pill failed">Đã khoá</span>}</td>
            <td className="nowrap">
              {!canManage(u) ? <span className="muted small" title="Chỉ Super Admin được sửa tài khoản Admin / Super Admin">—</span> : <>
              {edit?.id === u.id
                ? <><button className="link" onClick={saveEdit}>Lưu</button>{' '}<button className="link" onClick={() => setEdit(null)}>Huỷ</button>{' '}</>
                : <><button className="link" onClick={() => setEdit({ id: u.id, ...namesOf(u), email: u.email })}>Sửa</button>{' '}</>}
              {u.id !== me?.id && <><button className={`link ${u.isActive ? 'danger' : ''}`} onClick={() => toggleLock(u)}>{u.isActive ? 'Khoá' : 'Mở khoá'}</button>{' '}</>}
              <button className="link" onClick={() => { const p = prompt('Mật khẩu mới (≥6 ký tự)'); if (p) patch(u.id, { password: p }); }}>Đổi mật khẩu</button>
              </>}
            </td>
          </tr>
        ))}</tbody>
      </table>
    </>
  );
}

type FbCreds = { appId: string; oauthRedirectUrl: string; appSecretSet: boolean; appSecretSource: 'dashboard' | 'env' | 'none'; appSecretHint: string; verifyToken: string; webhookUrl: string };

function MetaApp() {
  const [c, setC] = useState<FbCreds | null>(null);
  const [secret, setSecret] = useState('');
  const [token, setToken] = useState('');
  const [appId, setAppId] = useState('');
  const [msg, setMsg] = useState('');
  useEffect(() => { api<FbCreds>('/settings/facebook').then((r) => { setC(r); setToken(r.verifyToken); setAppId(r.appId); }); }, []);
  if (!c) return null;

  async function save(body: { appId?: string; appSecret?: string; verifyToken?: string }, ok: string) {
    setMsg('');
    try { const r = await api<FbCreds>('/settings/facebook', { method: 'PUT', json: body }); setC(r); setToken(r.verifyToken); setSecret(''); setMsg(ok); }
    catch (x: any) { setMsg(x.message); }
  }
  const copy = (t: string) => navigator.clipboard?.writeText(t).then(() => setMsg('Đã copy ✓'));

  return (
    <div className="settings">
      <h4>Meta App (Webhook)</h4>
      <form className="row gap wrap" onSubmit={(e) => { e.preventDefault(); save({ appId }, 'Đã lưu App ID ✓'); }}>
        App ID
        <input style={{ flex: 1, minWidth: 260 }} placeholder="ID ứng dụng (Cài đặt ứng dụng → Thông tin cơ bản)" value={appId} onChange={(e) => setAppId(e.target.value)} />
        <button className="btn">Lưu</button>
      </form>
      <label className="row gap wrap">Callback URL
        <code style={{ flex: 1 }}>{c.webhookUrl}</code>
        <button type="button" className="link" onClick={() => copy(c.webhookUrl)}>Copy</button>
      </label>
      <form className="row gap wrap" onSubmit={(e) => { e.preventDefault(); save({ verifyToken: token }, 'Đã lưu Verify Token ✓'); }}>
        Verify Token
        <input style={{ flex: 1, minWidth: 260 }} value={token} onChange={(e) => setToken(e.target.value)} />
        <button type="button" className="link" onClick={() => copy(token)}>Copy</button>
        <button type="button" className="link" onClick={() => save({ verifyToken: '' }, 'Đã tạo Verify Token mới ✓')}>Tạo mới</button>
        <button className="btn">Lưu</button>
      </form>
      <form className="row gap wrap" onSubmit={(e) => { e.preventDefault(); save({ appSecret: secret }, 'Đã lưu App Secret ✓'); }}>
        App Secret
        <input type="password" autoComplete="off" required style={{ flex: 1, minWidth: 260 }}
          placeholder={c.appSecretSet ? `Đang dùng ${c.appSecretHint}${c.appSecretSource === 'env' ? ' (từ .env)' : ''} — nhập để đổi` : 'Chưa có — dán App Secret (32 ký tự)'}
          value={secret} onChange={(e) => setSecret(e.target.value)} />
        <button className="btn primary">Lưu App Secret</button>
      </form>
      <p className="muted small">
        {c.appSecretSet ? '✓ Đã có App Secret.' : '⚠ Chưa có App Secret — tin nhắn từ Meta sẽ bị từ chối.'}{' '}
        App ID & App Secret lấy ở Meta App → Cài đặt ứng dụng → Thông tin cơ bản. Callback URL và Verify Token dán vào Messenger → Cài đặt → Webhooks.
        Để dùng nút "Kết nối bằng Facebook", thêm <code>{c.oauthRedirectUrl}</code> vào <i>URI chuyển hướng OAuth hợp lệ</i> (Đăng nhập bằng Facebook → Cài đặt)
        {' '}<button type="button" className="link" onClick={() => copy(c.oauthRedirectUrl)}>Copy</button>.
      </p>
      {msg && <div className="small">{msg}</div>}
    </div>
  );
}

/** Facebook permission → what it is called in the Facebook dialog / what it is for here. */
const FB_PERMS: Record<string, string> = {
  pages_show_list: 'Hiển thị danh sách Trang',
  pages_messaging: 'Quản lý và truy cập tin nhắn của Trang',
  pages_manage_metadata: 'Quản lý cài đặt Trang (webhook)',
  pages_read_engagement: 'Đọc nội dung và tương tác trên Trang',
  pages_read_user_content: 'Đọc nội dung người dùng trên Trang (bình luận)',
  pages_manage_engagement: 'Quản lý bình luận (trả lời, ẩn)',
  business_management: 'Quản lý doanh nghiệp (page trong Business Manager)',
};

type FoundPage = { id: string; name: string; pictureUrl: string | null; canMessage: boolean; connected: boolean };

function FacebookConnect({ onDone }: { onDone: () => void }) {
  const params = new URLSearchParams(location.search);
  const [key] = useState(params.get('fb'));
  const [msg, setMsg] = useState(params.get('fbError') ?? '');
  const [missing] = useState((params.get('missing') ?? '').split(',').filter(Boolean));
  const [found, setFound] = useState<FoundPage[] | null>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (params.has('fb') || params.has('fbError') || params.has('missing')) history.replaceState(null, '', '/admin/pages');
    if (!key) return;
    api<FoundPage[]>(`/facebook-login/sessions/${key}`).then((r) => {
      setFound(r); setSel(new Set(r.filter((p) => !p.connected && p.canMessage).map((p) => p.id)));
      if (!r.length) setMsg('Tài khoản này không quản lý fanpage nào (hoặc bạn chưa tích chọn page khi đăng nhập).');
    }).catch((x) => setMsg(x.message));
  }, [key]);

  async function login() {
    setMsg('');
    try { location.href = (await api<{ url: string }>('/facebook-login/url')).url; } catch (x: any) { setMsg(x.message); }
  }
  async function connect() {
    setBusy(true);
    try {
      const r = await api<{ name: string; ok: boolean; error?: string }[]>(`/facebook-login/sessions/${key}`, { method: 'POST', json: { pageIds: [...sel] } });
      setMsg(r.map((x) => (x.ok ? `✓ ${x.name}` : `✗ ${x.name}: ${x.error}`)).join(' · '));
      setFound(null); onDone();
    } catch (x: any) { setMsg(x.message); }
    setBusy(false);
  }
  const toggle = (id: string) => { const n = new Set(sel); n.has(id) ? n.delete(id) : n.add(id); setSel(n); };

  return (
    <div className="settings">
      <div className="row gap wrap">
        <button className="btn primary" onClick={login}>Kết nối bằng Facebook</button>
        <span className="muted small">Đăng nhập Facebook, tích các fanpage cần dùng — không phải copy token.</span>
      </div>
      {missing.length > 0 && (
        <div className="warn-box small">
          <b>⚠ Facebook chưa cấp đủ quyền</b> — thiếu:
          <ul>{missing.map((m) => <li key={m}>{FB_PERMS[m] ?? m} <code>{m}</code></li>)}</ul>
          Thiếu quyền bình luận thì không đọc / trả lời / ẩn được bình luận. Bấm "Kết nối bằng Facebook" lại, chọn
          <i> Chỉnh sửa quyền truy cập</i> và bật đủ các quyền trên.
        </div>
      )}
      {found && found.length > 0 && (
        <>
          <table className="table"><tbody>{found.map((p) => (
            <tr key={p.id}>
              <td><input type="checkbox" checked={sel.has(p.id)} onChange={() => toggle(p.id)} /></td>
              <td className="row gap">{p.pictureUrl && <img src={mediaUrl(p.pictureUrl)} width={28} height={28} style={{ borderRadius: 14 }} />}{p.name}</td>
              <td className="muted small">{p.id}</td>
              <td className="small">{p.connected ? 'Đã kết nối (chọn để làm mới token)' : !p.canMessage ? '⚠ Không có quyền nhắn tin' : ''}</td>
            </tr>
          ))}</tbody></table>
          <button className="btn primary" disabled={!sel.size || busy} onClick={connect}>{busy ? 'Đang kết nối…' : `Kết nối ${sel.size} fanpage`}</button>
        </>
      )}
      {msg && <div className="small pad">{msg}</div>}
    </div>
  );
}

function Pages() {
  const me = useStore((s) => s.me);
  const [pages, setPages] = useState<Page[]>([]);
  const [f, setF] = useState({ pageId: '', accessToken: '' });
  const [msg, setMsg] = useState('');
  const load = () => api<Page[]>('/pages').then(setPages);
  useEffect(() => { load(); }, []);

  async function connect(e: React.FormEvent) {
    e.preventDefault(); setMsg('Đang kết nối…');
    try { const p = await api<Page>('/pages', { method: 'POST', json: f }); setMsg(`Đã kết nối ${p.name} ✓`); setF({ pageId: '', accessToken: '' }); load(); }
    catch (x: any) { setMsg(x.message); }
  }

  return (
    <>
      <MetaApp />
      <h4>Fanpage</h4>
      <FacebookConnect onDone={load} />
      <p className="muted small">
        Hoặc nhập tay: lấy Page Access Token dài hạn từ Graph API Explorer hoặc System User trong Business Manager (quyền {Object.keys(FB_PERMS).map((k, i) => <span key={k}>{i ? ', ' : ''}<code>{k}</code></span>)}).
      </p>
      <form className="row gap wrap" onSubmit={connect}>
        <input placeholder="Page ID" required value={f.pageId} onChange={(e) => setF({ ...f, pageId: e.target.value })} />
        <input placeholder="Page Access Token" required style={{ flex: 1, minWidth: 300 }} value={f.accessToken} onChange={(e) => setF({ ...f, accessToken: e.target.value })} />
        <button className="btn primary">Kết nối fanpage</button>
      </form>
      {msg && <div className="small pad">{msg}</div>}
      <table className="table">
        <thead><tr><th>Fanpage / tài khoản</th><th>ID</th><th>Trạng thái</th><th></th></tr></thead>
        <tbody>{pages.map((p) => (
          <tr key={p.id}>
            <td className="row gap">{p.pictureUrl && <img src={mediaUrl(p.pictureUrl)} width={28} height={28} style={{ borderRadius: 14 }} />}{p.name}{p.channel === 'TIKTOK' && <span className="tag tt">TikTok</span>}</td>
            <td className="small">{p.externalId}</td><td>{p.isActive ? 'Đang kết nối' : 'Đã ngắt'}</td>
            <td className="nowrap">
              {p.channel !== 'TIKTOK' && <button className="link" onClick={() => api(`/pages/${p.id}/subscribe`, { method: 'POST' }).then(() => setMsg('Đã đăng ký lại webhook ✓')).catch((x) => setMsg(x.message))}>Đăng ký lại webhook</button>}{' '}
              {p.isActive && <button className="link danger" onClick={() => confirm('Ngắt kết nối fanpage này?') && api(`/pages/${p.id}`, { method: 'DELETE' }).then(load)}>Ngắt</button>}
            </td>
          </tr>
        ))}</tbody>
      </table>
      <TikTokAccounts onDone={load} />
      <ZaloAccounts />
      <TelegramAdmin superAdmin={isSuper(me)} />{/* FR-9.5 — API ID/hash: Super Admin only (FR-6.12); admins see who linked, never the chats */}
    </>
  );
}

function Labels() {
  const refresh = useStore((s) => s.refreshCatalog);
  const labels = useStore((s) => s.labels) as Label[];
  const [f, setF] = useState({ name: '', color: '#2563eb' });
  return (
    <>
      <form className="row gap" onSubmit={async (e) => { e.preventDefault(); await api('/labels', { method: 'POST', json: f }); setF({ name: '', color: '#2563eb' }); refresh(); }}>
        <input placeholder="Tên nhãn" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <input type="color" value={f.color} onChange={(e) => setF({ ...f, color: e.target.value })} />
        <button className="btn primary">Thêm nhãn</button>
      </form>
      <div className="tags pad">{labels.map((l) => (
        <span key={l.id} className="tag" style={{ borderColor: l.color, color: l.color }}>
          {l.name}{!l.system && <button className="icon-btn" onClick={() => api(`/labels/${l.id}`, { method: 'DELETE' }).then(refresh)}>✕</button>}
        </span>
      ))}</div>
    </>
  );
}


type FieldKey = 'name' | 'phone' | 'email' | 'ownerEmail' | 'address' | 'need' | 'status' | 'source' | 'note' | 'tags' | 'createdAt';
interface IntegStatus {
  crm: { enabled: boolean; url: string; method: string; headerName: string; fieldMap: Record<FieldKey, string>; keySet: boolean; keyHint: string };
  sheet: { enabled: boolean; url: string };
}
const FIELD_LABEL: [FieldKey, string, string][] = [
  ['name', 'Họ tên', 'name'], ['phone', 'Số điện thoại', 'phone'], ['email', 'Email khách hàng', 'email'],
  ['ownerEmail', 'Email nhân viên phụ trách', 'email_user'], ['address', 'Địa chỉ (tỉnh/thành)', 'address'], ['need', 'Nhu cầu khách hàng', 'need'],
  ['status', 'Trạng thái', 'status'], ['source', 'Nguồn', 'source'], ['note', 'Ghi chú (địa chỉ chi tiết…)', 'note'],
  ['tags', 'Nhãn (tags)', 'tags'], ['createdAt', 'Ngày tạo', 'createdAt'],
];
const SHEET_SCRIPT = `function doPost(e) {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getActiveSheet();
  var d = JSON.parse(e.postData.contents);
  if (sheet.getLastRow() === 0) sheet.appendRow(['Ngày tạo','Họ tên','SĐT','Email','Tỉnh/thành','Nhu cầu','Trạng thái','Nguồn','Nhãn','Ghi chú','NV phụ trách']);
  sheet.appendRow([d.createdAt, d.name, "'" + d.phone, d.email, d.address, d.need, d.status, d.source, d.tags, d.note, d.ownerEmail]);
  return ContentService.createTextOutput(JSON.stringify({ok:true})).setMimeType(ContentService.MimeType.JSON);
}`;
type TestResult = { ok: boolean; status: number; body: string; payload?: unknown } | null;

function TestBox({ r }: { r: TestResult }) {
  if (!r) return null;
  return (
    <div className={`result ${r.ok ? 'ok' : 'err'}`}>
      {r.ok ? `✓ Gửi thành công (HTTP ${r.status})` : `✗ Gửi thất bại${r.status ? ` (HTTP ${r.status})` : ''}`}
      {r.body ? `\nPhản hồi: ${r.body.slice(0, 400)}` : ''}
      {r.payload ? `\nDữ liệu đã gửi: ${JSON.stringify(r.payload)}` : ''}
    </div>
  );
}

/** FR-5.8 — push leads to the company CRM and/or a Google Sheet. */
function Integrations() {
  const [st, setSt] = useState<IntegStatus | null>(null);
  const [crm, setCrm] = useState<IntegStatus['crm'] | null>(null);
  const [key, setKey] = useState('');
  const [sheet, setSheet] = useState<IntegStatus['sheet'] | null>(null);
  const [msg, setMsg] = useState<{ crm?: string; sheet?: string }>({});
  const [test, setTest] = useState<{ crm?: TestResult; sheet?: TestResult }>({});
  const [busy, setBusy] = useState('');
  const load = (r: IntegStatus) => { setSt(r); setCrm(r.crm); setSheet(r.sheet); };
  useEffect(() => { api<IntegStatus>('/settings/integrations').then(load); }, []);
  if (!st || !crm || !sheet) return null;

  async function save(part: 'crm' | 'sheet', patch?: Partial<IntegStatus['crm']> & Partial<IntegStatus['sheet']>) {
    setMsg({});
    try {
      const body = part === 'crm'
        ? { crm: { enabled: crm!.enabled, url: crm!.url, method: crm!.method, headerName: crm!.headerName, fieldMap: crm!.fieldMap, ...patch, ...(key ? { key } : {}) } }
        : { sheet: { ...sheet!, ...patch } };
      load(await api<IntegStatus>('/settings/integrations', { method: 'PUT', json: body }));
      setKey('');
      setMsg({ [part]: 'Đã lưu ✓' });
      return true;
    } catch (x: any) { setMsg({ [part]: x.message }); return false; }
  }
  async function runTest(part: 'crm' | 'sheet') {
    setBusy(part); setTest({ ...test, [part]: null });
    try {
      if (!(await save(part))) return;
      setTest({ ...test, [part]: await api<TestResult>(`/settings/integrations/${part}/test`, { method: 'POST' }) });
    } catch (x: any) { setTest({ ...test, [part]: { ok: false, status: 0, body: x.message } }); }
    finally { setBusy(''); }
  }
  const toggle = (part: 'crm' | 'sheet', on: boolean) => {
    if (part === 'crm') setCrm({ ...crm, enabled: on }); else setSheet({ ...sheet, enabled: on });
    save(part, { enabled: on });
  };

  return (
    <>
      <div className="integ">
        <div className="integ-head">
          <h4>Đẩy khách hàng tiềm năng sang CRM</h4>
          <label className="row gap"><input type="checkbox" checked={crm.enabled} onChange={(e) => toggle('crm', e.target.checked)} /> {crm.enabled ? 'Đang bật' : 'Đang tắt'}</label>
        </div>
        <div className="muted small">Mỗi khi có khách tiềm năng mới (tự động hoặc nhập tay), thông tin được gửi dạng JSON sang phần mềm CRM. Lỗi mạng sẽ tự gửi lại.</div>
        <label>Đường dẫn API của CRM (Endpoint)
          <input placeholder="https://…" value={crm.url} onChange={(e) => setCrm({ ...crm, url: e.target.value })} />
        </label>
        <div className="grid3">
          <label>Tên header xác thực
            <input placeholder="Authorization" value={crm.headerName} onChange={(e) => setCrm({ ...crm, headerName: e.target.value })} />
          </label>
          <label>API Key / Token {crm.keySet && <span className="muted small">(đã lưu {crm.keyHint})</span>}
            <input type="password" autoComplete="new-password" placeholder={crm.keySet ? 'Để trống = giữ nguyên' : 'Dán key của CRM'} value={key} onChange={(e) => setKey(e.target.value)} />
          </label>
          <label>Phương thức
            <select value={crm.method} onChange={(e) => setCrm({ ...crm, method: e.target.value })}><option>POST</option><option>PUT</option><option>PATCH</option></select>
          </label>
        </div>
        <div className="muted small">Nếu CRM dùng Bearer, nhập header <b>Authorization</b> và key dạng <code>Bearer xxxxx</code>. Gửi đúng nguyên văn những gì bạn nhập.</div>
        <div className="map">
          <b>Tên trường gửi sang CRM</b>
          <div className="muted small">Đặt tên trường (key trong JSON) đúng như CRM yêu cầu. Để trống một ô để không gửi trường đó.</div>
          <div className="grid3">
            {FIELD_LABEL.map(([f, label, ph]) => (
              <label key={f} className="small">{label}
                <input placeholder={ph} value={crm.fieldMap[f] ?? ''} onChange={(e) => setCrm({ ...crm, fieldMap: { ...crm.fieldMap, [f]: e.target.value } })} />
              </label>
            ))}
          </div>
        </div>
        <div className="result ok">✓ Hệ thống tự kiểm tra số điện thoại trước khi gửi. Nếu SĐT này đã được đẩy sang CRM trước đó — từ hệ thống này, hoặc CRM trả lời “đã tồn tại / trùng” (HTTP 409) — lệnh gửi sẽ bị huỷ để chống ghi đè / trùng lặp dữ liệu (trạng thái “Trùng SĐT”, không thử lại). Số đã có sẵn trên CRM từ nguồn khác: admin bấm “Đã có trên CRM” ở thẻ khách hàng.</div>
        <div className="row gap">
          <button className="btn primary" onClick={() => save('crm')}>Lưu</button>
          <button className="btn" disabled={busy === 'crm'} onClick={() => runTest('crm')}>{busy === 'crm' ? 'Đang gửi…' : '⚡ Gửi thử sang CRM'}</button>
          <span className="small">{msg.crm}</span>
        </div>
        <TestBox r={test.crm ?? null} />
      </div>

      <div className="integ">
        <div className="integ-head">
          <h4>Ghi khách hàng vào Google Sheet</h4>
          <label className="row gap"><input type="checkbox" checked={sheet.enabled} onChange={(e) => toggle('sheet', e.target.checked)} /> {sheet.enabled ? 'Đang bật' : 'Đang tắt'}</label>
        </div>
        <div className="muted small">Mỗi khách hàng mới được thêm thành một dòng trong Google Sheet.</div>
        <label>Đường dẫn Web App (Apps Script)
          <input placeholder="https://script.google.com/macros/s/…/exec" value={sheet.url} onChange={(e) => setSheet({ ...sheet, url: e.target.value })} />
        </label>
        <div className="row gap">
          <button className="btn primary" onClick={() => save('sheet')}>Lưu</button>
          <button className="btn" disabled={busy === 'sheet'} onClick={() => runTest('sheet')}>{busy === 'sheet' ? 'Đang ghi…' : '⚡ Ghi thử một dòng'}</button>
          <span className="small">{msg.sheet}</span>
        </div>
        <TestBox r={test.sheet ?? null} />
        <details>
          <summary className="small">Hướng dẫn lấy đường dẫn (làm 1 lần)</summary>
          <ol className="small">
            <li>Mở Google Sheet → menu Tiện ích mở rộng → Apps Script.</li>
            <li>Dán đoạn mã bên dưới vào, bấm Lưu.</li>
            <li>Bấm Triển khai → Bản triển khai mới → Ứng dụng web.</li>
            <li>“Người có quyền truy cập” chọn <b>Bất kỳ ai</b> → Triển khai → cấp quyền.</li>
            <li>Sao chép đường dẫn kết thúc bằng <code>/exec</code> và dán vào ô trên.</li>
          </ol>
          <pre>{SHEET_SCRIPT}</pre>
        </details>
      </div>
    </>
  );
}

/** Company Telegram bot used for per-user "khách nhắn tin" alerts (each user sets their group in Hồ sơ cá nhân). */
function TelegramBot() {
  const [st, setSt] = useState<{ set: boolean; hint: string; botName: string } | null>(null);
  const [tok, setTok] = useState('');
  const [msg, setMsg] = useState('');
  useEffect(() => { api('/settings/telegram').then(setSt); }, []);
  if (!st) return null;
  const save = async (v: string) => {
    setMsg('');
    try { setSt(await api('/settings/telegram', { method: 'PUT', json: { botToken: v } })); setTok(''); setMsg(v ? 'Đã lưu ✓' : 'Đã xoá'); }
    catch (x: any) { setMsg(x.message); }
  };
  return (
    <div className="integ">
      <div className="integ-head"><h4>Thông báo Telegram</h4>{st.set && <span className="pill sent">@{st.botName || 'bot'} · {st.hint}</span>}</div>
      <div className="muted small">Tạo bot bằng @BotFather trên Telegram, dán Bot Token vào đây. Mỗi nhân viên tự nhập Group ID và bật thông báo ở <b>Hồ sơ cá nhân</b>.</div>
      <div className="row gap">
        <input type="password" autoComplete="new-password" style={{ flex: 1 }} placeholder={st.set ? 'Để trống = giữ nguyên' : '123456789:AAH…'} value={tok} onChange={(e) => setTok(e.target.value)} />
        <button className="btn primary" disabled={!tok} onClick={() => save(tok)}>Lưu</button>
        {st.set && <button className="btn" onClick={() => confirm('Xoá bot token? Mọi thông báo Telegram sẽ dừng.') && save('')}>Xoá</button>}
      </div>
      {msg && <div className="small">{msg}</div>}
    </div>
  );
}

function Fairness() {
  const [f, setF] = useState<any>(null);
  const load = () => api('/routing/fairness').then(setF).catch(() => setF(null));
  useEffect(() => { load(); const t = setInterval(load, 15000); return () => clearInterval(t); }, []);
  if (!f) return null;
  const reset = async () => { if (confirm('Bắt đầu đợt mới từ 0?')) setF(await api('/routing/fairness/reset', { method: 'POST' })); };
  const ST: Record<string, string> = { ONLINE: 'Online', BUSY: 'Bận', AWAY: 'Vắng mặt', OFFLINE: 'Offline' };
  return (
    <div style={{ marginTop: 8 }}>
      <div className="row gap small">
        <b>{f.mode === 'spread' ? `Hôm nay: ${f.total} khách đã rải` : `Đợt hiện tại: ${f.total}/${f.window || '—'} khách`}</b>
        <span className="muted">từ {new Date(f.startedAt).toLocaleString('vi-VN')}</span>
        <button className="btn small" onClick={reset}>Bắt đầu đợt mới</button>
      </div>
      {f.rows.length ? (
        <div className="table-wrap"><table className="table small">
          <thead><tr><th>Sale</th><th>Trạng thái</th><th>Điểm</th><th>Tỉ lệ</th><th>Đã nhận</th><th>{f.mode === 'spread' ? 'Mục tiêu (chia đều)' : 'Mục tiêu / đợt'}</th></tr></thead>
          <tbody>{f.rows.map((r: any) => (
            <tr key={r.userId}><td>{r.name}</td><td>{ST[r.status] ?? r.status}</td><td>{Math.round(r.score)}</td>
              <td>{r.sharePercent ? `${r.sharePercent}%` : '—'}</td><td>{r.received}</td><td>{r.target || '—'}</td></tr>
          ))}</tbody>
        </table></div>
      ) : <p className="muted small">Chưa có sale nào đang kết nối.</p>}
    </div>
  );
}

const WEEKDAYS = [[1, 'T2'], [2, 'T3'], [3, 'T4'], [4, 'T5'], [5, 'T6'], [6, 'T7'], [0, 'CN']] as const;

function Settings() {
  const me = useStore((s) => s.me);
  const [s, setS] = useState<Record<string, any> | null>(null);
  const [saved, setSaved] = useState('');
  const [tiersText, setTiersText] = useState('');
  const [sync, setSync] = useState('');
  useEffect(() => { api('/settings').then((v) => { setS(v); setTiersText((v['routing.tiers'] ?? []).join(', ')); }); }, []);
  if (!s) return null;
  const save = async () => {
    try {
      const tiers = tiersText.split(/[,\s]+/).map(Number).filter((n) => n > 0);
      const v = await api('/settings', { method: 'PUT', json: { ...s, 'routing.tiers': tiers } });
      setS(v); setTiersText((v['routing.tiers'] ?? []).join(', '));
      setSaved('Đã lưu ✓'); setTimeout(() => setSaved(''), 2000);
    } catch (e: any) { setSaved(`Lỗi: ${e.message}`); }
  };
  const syncNow = async () => {
    setSync('Đang đồng bộ…');
    try { await api('/sync/messages', { method: 'POST' }); setSync('Đã đồng bộ ✓'); } catch (e: any) { setSync(`Lỗi: ${e.message}`); }
    setTimeout(() => setSync(''), 3000);
  };
  const bool = (k: string, label: string) => (
    <label className="row gap"><input type="checkbox" checked={!!s[k]} onChange={(e) => setS({ ...s, [k]: e.target.checked })} /> {label}</label>
  );
  const wh = s['routing.workHours'] ?? { enabled: false, start: '08:00', end: '22:00', days: [] };
  const setWh = (p: Record<string, unknown>) => setS({ ...s, 'routing.workHours': { ...wh, ...p } });
  const strategy = s['routing.strategy'];
  const tiered = strategy === 'tiered';
  const al = s['alerts'] ?? { enabled: true, queueOver: 50, backlogOver: 10, waitMinutes: 5, telegram: false };
  const setAl = (p: Record<string, unknown>) => setS({ ...s, alerts: { ...al, ...p } });
  const rd = s['report.daily'] ?? { enabled: true, at: '' };
  const setRd = (p: Record<string, unknown>) => setS({ ...s, 'report.daily': { ...rd, ...p } });
  const pick = (v: string) => setS({ ...s, 'routing.strategy': v });
  const cm = s['comments'] ?? { enabled: true, privateReply: true, privateText: '', publicReply: true, publicText: '', hidePhone: true, hideNegative: true, maxAgeMinutes: 60 };
  const setCm = (p: Record<string, unknown>) => setS({ ...s, comments: { ...cm, ...p } });
  return (
    <div className="settings">
      <h4>Chia hội thoại</h4>
      {bool('routing.autoAssign', 'Tự động chia hội thoại cho nhân viên')}
      <p className="muted small">Chọn một module chia khách (bấm vào thẻ, rồi "Lưu cài đặt"):</p>
      <div className="module-cards">
        <button type="button" className={`module-card ${tiered ? 'on' : ''}`} onClick={() => pick('tiered')}>
          <b>{tiered ? '● ' : '○ '}Module 1 — Theo vòng + tỉ lệ điểm</b>
          <p>Chia theo vòng 5 → 10 → 15 → 20 khách chưa trả lời; mỗi đợt 50 khách chia theo tỉ lệ điểm (100đ ≈ 33, 50đ ≈ 17). Sale điểm cao nhận nhiều hơn.</p>
        </button>
        <button type="button" className={`module-card ${strategy === 'spread' ? 'on' : ''}`} onClick={() => pick('spread')}>
          <b>{strategy === 'spread' ? '● ' : '○ '}Module 2 — Rải đều</b>
          <p>Khách rải đều lần lượt cho các sale (sale điểm cao nhận trước khi bằng nhau), tối đa {s['routing.spreadCap'] ?? 20} khách chưa trả lời mỗi sale. Ads mạnh vẫn rải đều.</p>
        </button>
      </div>
      <label className="row gap small muted">Hoặc cách chia cũ
        <select value={['tiered', 'spread'].includes(strategy) ? '' : strategy} onChange={(e) => e.target.value && pick(e.target.value)}>
          <option value="">—</option>
          <option value="least_load">Ít việc nhất trước</option><option value="round_robin">Xoay vòng</option>
          <option value="score">Theo điểm nhân viên (đến khi đủ số tối đa)</option>
        </select>
      </label>
      {strategy === 'spread' && (
        <div className="hint-box">
          <label className="row gap">Tối đa khách chưa trả lời / sale
            <input type="number" min={1} max={500} style={{ width: 80 }} value={s['routing.spreadCap'] ?? 20}
              onChange={(e) => setS({ ...s, 'routing.spreadCap': Number(e.target.value) })} />
          </label>
          <p className="muted small">
            Mỗi khách mới giao cho sale <b>đang online</b> có ít khách nhất hôm nay (bằng nhau thì sale điểm cao trước), hết sale online thì đến sale bận, rồi vắng mặt.
            Sale đã có đủ số khách chưa trả lời thì tạm không nhận; tất cả đều đủ thì khách chờ ở hàng đợi cho AI của Meta trả lời và được giao khi có sale trả lời bớt.
            Đếm lại từ 0 mỗi ngày. Sale vào ca muộn không bị dồn khách để bù.
          </p>
          <Fairness />
        </div>
      )}
      {tiered && (
        <div className="hint-box">
          <label className="row gap">Các vòng (số khách chưa trả lời / sale)
            <input style={{ width: 160 }} value={tiersText} onChange={(e) => setTiersText(e.target.value)} placeholder="5, 10, 15, 20" />
          </label>
          <p className="muted small">
            Mỗi vòng giao cho sale <b>đang online</b> trước (điểm cao trước), hết thì đến sale <b>đang bận</b>, rồi sale <b>vắng mặt</b>.
            Mỗi sale nhận đến khi có đủ số khách <i>chưa trả lời</i> của vòng đó mới chuyển người tiếp theo; cả đội đủ thì sang vòng sau.
            Qua vòng cuối thì ngừng giao — khách nằm ở hàng đợi để AI của Meta Business trả lời, và được giao tiếp ngay khi có sale trả lời bớt khách.
            Chỉ tin nhắn sale gửi từ hệ thống này mới tính là đã trả lời (AI Meta trả lời không tính). Ở chế độ này không áp dụng "Tối đa" của từng nhân viên.
          </p>
          <label className="row gap" style={{ marginTop: 8 }}>Chia theo tỉ lệ điểm, mỗi đợt
            <input type="number" min={0} max={1000} style={{ width: 80 }} value={s['routing.fairWindow'] ?? 50}
              onChange={(e) => setS({ ...s, 'routing.fairWindow': Number(e.target.value) })} /> khách (0 = tắt)
          </label>
          <p className="muted small">
            Trong mỗi đợt, số khách của mỗi sale theo tỉ lệ điểm: 100 điểm và 50 điểm → khoảng 33 và 17 khách / 50, dù sale điểm cao trả lời nhanh đến đâu.
            Khách được xen kẽ (không dồn một mạch cho một người). Sale mới đăng nhập giữa đợt không bị dồn khách để bù. Hết đợt thì đếm lại từ đầu.
          </p>
          <Fairness />
        </div>
      )}
      <h4>Giờ làm việc</h4>
      <label className="row gap"><input type="checkbox" checked={!!wh.enabled} onChange={(e) => setWh({ enabled: e.target.checked })} /> Chỉ tự động chia trong giờ làm việc (giờ Việt Nam)</label>
      {wh.enabled && (
        <div className="hint-box">
          <div className="row gap">
            <label className="row gap">Từ <input type="time" value={wh.start} onChange={(e) => setWh({ start: e.target.value })} /></label>
            <label className="row gap">đến <input type="time" value={wh.end} onChange={(e) => setWh({ end: e.target.value })} /></label>
          </div>
          <div className="row gap" style={{ marginTop: 6 }}>
            {WEEKDAYS.map(([d, l]) => (
              <label key={d} className="row gap small">
                <input type="checkbox" checked={wh.days.includes(d)}
                  onChange={(e) => setWh({ days: e.target.checked ? [...wh.days, d] : wh.days.filter((x: number) => x !== d) })} /> {l}
              </label>
            ))}
          </div>
          <div style={{ marginTop: 8 }}>
            <b className="small">Giờ nghỉ (không chia khách)</b>
            {(wh.breaks ?? []).map((b: { start: string; end: string }, i: number) => {
              const setB = (p: Record<string, string>) => setWh({ breaks: wh.breaks.map((x: object, k: number) => (k === i ? { ...x, ...p } : x)) });
              return (
                <div key={i} className="row gap" style={{ marginTop: 4 }}>
                  <label className="row gap">Từ <input type="time" value={b.start} onChange={(e) => setB({ start: e.target.value })} /></label>
                  <label className="row gap">đến <input type="time" value={b.end} onChange={(e) => setB({ end: e.target.value })} /></label>
                  <button className="btn small" onClick={() => setWh({ breaks: wh.breaks.filter((_: object, k: number) => k !== i) })}>Xoá</button>
                </div>
              );
            })}
            {(wh.breaks ?? []).length < 5 && (
              <button className="btn small" style={{ marginTop: 4 }} onClick={() => setWh({ breaks: [...(wh.breaks ?? []), { start: '12:00', end: '13:00' }] })}>+ Thêm giờ nghỉ</button>
            )}
          </div>
          <p className="muted small">Trong giờ nghỉ (vd nghỉ trưa 12:00–13:00) và ngoài giờ (hết ca, giờ ngủ) hệ thống không giao khách và không gửi cảnh báo; khách vào hàng đợi để AI của Meta trả lời. Đầu ca, hàng đợi được chia lại tự động. Ca qua đêm: đặt giờ bắt đầu lớn hơn giờ kết thúc (vd 22:00 → 06:00).</p>
        </div>
      )}
      <h4>Cảnh báo gấp (cả 2 module)</h4>
      <label className="row gap"><input type="checkbox" checked={!!al.enabled} onChange={(e) => setAl({ enabled: e.target.checked })} /> Bật cảnh báo trong giờ làm việc</label>
      {al.enabled && (
        <div className="hint-box">
          <label className="row gap">Báo admin khi hàng đợi có hơn
            <input type="number" min={1} style={{ width: 70 }} value={al.queueOver} onChange={(e) => setAl({ queueOver: Number(e.target.value) })} /> khách chưa được phân
          </label>
          <label className="row gap">Báo sale khi có hơn
            <input type="number" min={1} style={{ width: 70 }} value={al.backlogOver} onChange={(e) => setAl({ backlogOver: Number(e.target.value) })} /> khách chưa trả lời
          </label>
          <label className="row gap">Báo sale khi khách chờ quá
            <input type="number" min={1} style={{ width: 70 }} value={al.waitMinutes} onChange={(e) => setAl({ waitMinutes: Number(e.target.value) })} /> phút chưa trả lời
          </label>
          <label className="row gap"><input type="checkbox" checked={!!al.telegram} onChange={(e) => setAl({ telegram: e.target.checked })} /> Gửi cả qua Telegram <span className="muted small">(cần cài bot Telegram — sẽ làm sau)</span></label>
          <p className="muted small">Cảnh báo hiện ngay trên màn hình (chuông 🔔, có âm báo) cho đúng người. Số phút chờ này cũng dùng để tính "trả lời trễ" trong chấm điểm và báo cáo.</p>
        </div>
      )}
      <h4>Báo cáo cuối ngày</h4>
      <label className="row gap"><input type="checkbox" checked={!!rd.enabled} onChange={(e) => setRd({ enabled: e.target.checked })} /> Tự động gửi báo cáo công bằng cho admin mỗi ngày</label>
      {rd.enabled && (
        <label className="row gap">Gửi lúc <input type="time" value={rd.at} onChange={(e) => setRd({ at: e.target.value })} />
          <span className="muted small">để trống = 5 phút sau khi hết giờ làm việc (không đặt giờ làm việc thì 23:00)</span>
        </label>
      )}
      <h4>Bình luận Facebook</h4>
      <label className="row gap"><input type="checkbox" checked={!!cm.enabled} onChange={(e) => setCm({ enabled: e.target.checked })} /> Tự động xử lý bình luận mới trên bài viết &amp; quảng cáo</label>
      {cm.enabled && (
        <div className="hint-box">
          <label className="row gap"><input type="checkbox" checked={!!cm.privateReply} onChange={(e) => setCm({ privateReply: e.target.checked })} /> Tự nhắn riêng vào Messenger của người bình luận</label>
          {cm.privateReply && <textarea rows={3} value={cm.privateText} onChange={(e) => setCm({ privateText: e.target.value })} />}
          <label className="row gap"><input type="checkbox" checked={!!cm.publicReply} onChange={(e) => setCm({ publicReply: e.target.checked })} /> Tự trả lời công khai dưới bình luận</label>
          {cm.publicReply && <textarea rows={2} value={cm.publicText} onChange={(e) => setCm({ publicText: e.target.value })} />}
          <label className="row gap"><input type="checkbox" checked={!!cm.hidePhone} onChange={(e) => setCm({ hidePhone: e.target.checked })} /> Tự ẩn bình luận có số điện thoại</label>
          <label className="row gap"><input type="checkbox" checked={!!cm.hideNegative} onChange={(e) => setCm({ hideNegative: e.target.checked })} /> Tự ẩn bình luận có từ khoá tiêu cực</label>
          <label className="row gap">Chỉ tự xử lý bình luận mới trong vòng
            <input type="number" min={1} max={10080} style={{ width: 80 }} value={cm.maxAgeMinutes} onChange={(e) => setCm({ maxAgeMinutes: Number(e.target.value) })} /> phút
          </label>
          <p className="muted small">
            <b>{'{name}'}</b> = tên người bình luận. Xử lý <b>ngay khi có bình luận mới</b> (Facebook báo về tức thì); cứ 2 phút hệ thống đọc lại bình luận để bắt các bình luận bị lỡ.
            Mỗi người chỉ nhận 1 tin nhắn riêng và 1 câu trả lời công khai cho mỗi bài (không spam khi khách bình luận nhiều lần). Meta chỉ cho nhắn riêng 1 lần mỗi bình luận, trong 7 ngày.
            Khi khách trả lời tin nhắn riêng, cuộc trò chuyện vào Hộp thư như tin nhắn thường (được chia cho sale), kèm bình luận gốc và bài viết / quảng cáo khách đã bình luận.
            Bình luận bị ẩn: chỉ người viết và bạn bè của họ còn thấy.
          </p>
        </div>
      )}
      <h4>Đồng bộ tin nhắn</h4>
      <p className="muted small">Mỗi phút hệ thống đọc lại hội thoại mới trên Facebook để lấy các tin bị lỡ (kể cả tin AI của Meta hoặc Business Suite trả lời ban đêm).</p>
      <div className="row gap"><button className="btn" onClick={syncNow}>Đồng bộ ngay</button><span>{sync}</span></div>
      {bool('routing.agentCanSeeQueue', 'Nhân viên được xem hội thoại trong hàng đợi (chỉ xem, không tự nhận)')}
      <h4>Messenger</h4>
      {bool('messenger.humanAgentTag', 'Dùng thẻ HUMAN_AGENT để trả lời sau 24h (tối đa 7 ngày, cần Meta duyệt)')}
      <h4>Khách có thái độ tiêu cực</h4>
      <label>Từ khoá tiêu cực (mỗi dòng một từ, không cần dấu) — khách nhắn có từ này thì hiện cảnh báo đỏ ngay trên khung chat cho sale
        <textarea rows={8} value={(s['chat.negativeKeywords'] ?? []).join('\n')}
          onChange={(e) => setS({ ...s, 'chat.negativeKeywords': e.target.value.split('\n').map((x) => x.trim()).filter(Boolean) })} />
      </label>
      <p className="muted small">So khớp cả cụm từ, có dấu hay không dấu đều được (vd "lua dao" bắt cả "LỪA ĐẢO"). Tránh từ quá ngắn dễ nhầm như "ngu" (trùng "ngủ").</p>
      <h4>Khách hàng tiềm năng</h4>
      {bool('leads.autoCreate', 'Tự động tạo lead khi đủ SĐT + địa chỉ + nhu cầu')}
      <label>Từ khoá nhu cầu (mỗi dòng một từ, không cần dấu)
        <textarea rows={8} value={(s['leads.needKeywords'] ?? []).join('\n')}
          onChange={(e) => setS({ ...s, 'leads.needKeywords': e.target.value.split('\n').map((x) => x.trim()).filter(Boolean) })} />
      </label>
      <div className="row gap"><button className="btn primary" onClick={save}>Lưu cài đặt</button><span>{saved}</span></div>
      {isSuper(me) && <>{/* FR-6.12 — CRM / Sheet / Telegram keys: Super Admin only */}
        <h4>Kết nối CRM &amp; Google Sheet</h4>
        <Integrations />
        <TelegramBot />
      </>}
    </div>
  );
}

const TABS = { agents: ['Nhân viên', Agents], pages: ['Fanpage & Zalo', Pages], labels: ['Nhãn', Labels], settings: ['Cài đặt hệ thống', Settings] } as const;

export const ADMIN_TABS = TABS;
export type AdminTab = keyof typeof TABS;

/** Sections are routed from the left sidebar: /admin/agents, /admin/pages, … (FR-6.5). */
export default function AdminPage({ tab }: { tab: AdminTab }) {
  const Comp = (TABS[tab] ?? TABS.agents)[1];
  return <div className="panel"><Comp /></div>;
}
