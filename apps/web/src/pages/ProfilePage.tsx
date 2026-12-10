import ZaloAccounts from '../components/ZaloAccounts';
import { MyTelegram } from '../components/TelegramAccounts';
import { ROLE_LABEL, type Role } from '../types';
import { useEffect, useRef, useState } from 'react';
import { Avatar } from '../util';
import { api, auth } from '../api/client';
import { useStore } from '../store/store';

interface Profile {
  id: string; name: string; email: string; role: Role; avatarUrl: string | null;
  telegramChatId: string; telegramEnabled: boolean; telegramReady: boolean; telegramBot: string;
  facebookLinked: boolean; facebookName: string;
}
type Note = { ok: boolean; text: string } | null;

/** spec: FR-6.14 — the picked photo is cropped to its centre square and shrunk to 256×256 JPEG in the browser before upload. */
const AVATAR_PX = 256;
const AVATAR_MAX_INPUT = 15 * 1024 * 1024;
async function squareAvatar(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, fail) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => fail(new Error('Không đọc được ảnh này')); i.src = url; });
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    const c = document.createElement('canvas'); c.width = c.height = AVATAR_PX;
    const g = c.getContext('2d')!;
    g.fillStyle = '#fff'; g.fillRect(0, 0, AVATAR_PX, AVATAR_PX); // transparent PNG → white, not black
    g.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, AVATAR_PX, AVATAR_PX);
    return await new Promise<Blob>((ok, fail) => c.toBlob((b) => (b ? ok(b) : fail(new Error('Không xử lý được ảnh'))), 'image/jpeg', 0.88));
  } finally { URL.revokeObjectURL(url); }
}
const NoteLine = ({ n }: { n: Note }) => (n ? <div className={`small ${n.ok ? 'ok-text' : 'error'}`}>{n.text}</div> : null);

/** "Hồ sơ cá nhân" — every user: own info, Telegram alerts, Facebook link, password. */
export default function ProfilePage() {
  const bootstrap = useStore((s) => s.bootstrap);
  const [p, setP] = useState<Profile | null>(null);
  const [form, setForm] = useState({ name: '', email: '', telegramChatId: '', telegramEnabled: false });
  const [pw, setPw] = useState({ current: '', next: '', confirm: '' });
  const [show, setShow] = useState(false);
  const [note, setNote] = useState<{ info?: Note; fb?: Note; pw?: Note; av?: Note }>({});
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const refreshUsers = useStore((s) => s.refreshUsers);

  const load = (r: Profile) => { setP(r); setForm({ name: r.name, email: r.email, telegramChatId: r.telegramChatId, telegramEnabled: r.telegramEnabled }); };
  useEffect(() => {
    api<Profile>('/me/profile').then(load);
    const q = new URLSearchParams(location.search);
    if (q.get('fbLinked')) setNote({ fb: { ok: true, text: 'Đã liên kết Facebook ✓ Từ giờ có thể bấm “Đăng nhập bằng Facebook”.' } });
    if (q.get('fbError')) setNote({ fb: { ok: false, text: q.get('fbError')! } });
    if (q.toString()) history.replaceState(null, '', '/profile');
  }, []);
  if (!p) return <div className="muted">Đang tải…</div>;

  async function saveInfo(e: React.FormEvent) {
    e.preventDefault();
    try {
      const r = await api<{ profile: Profile; token: string }>('/me/profile', { method: 'PATCH', json: form });
      auth.set(r.token); load(r.profile); bootstrap().catch(() => undefined);
      setNote({ info: { ok: true, text: 'Đã lưu thay đổi ✓' } });
    } catch (x: any) { setNote({ info: { ok: false, text: x.message } }); }
  }
  async function pickAvatar(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f || !p) return;
    if (!f.type.startsWith('image/')) return setNote({ av: { ok: false, text: 'Chỉ chọn được tệp ảnh (JPG, PNG, WEBP…)' } });
    if (f.size > AVATAR_MAX_INPUT) return setNote({ av: { ok: false, text: 'Ảnh quá lớn (tối đa 15 MB)' } });
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', await squareAvatar(f), 'avatar.jpg');
      const r = await api<{ avatarUrl: string }>('/me/profile/avatar', { method: 'POST', body: fd });
      setP({ ...p, avatarUrl: r.avatarUrl }); refreshUsers().catch(() => undefined);
      setNote({ av: { ok: true, text: 'Đã cập nhật ảnh đại diện ✓' } });
    } catch (x: any) { setNote({ av: { ok: false, text: x.message } }); }
    finally { setBusy(false); }
  }
  async function removeAvatar() {
    if (!p || !confirm('Gỡ ảnh đại diện? Sẽ hiện lại chữ cái đầu tên.')) return;
    try {
      await api('/me/profile/avatar', { method: 'DELETE' });
      setP({ ...p, avatarUrl: null }); refreshUsers().catch(() => undefined);
      setNote({ av: { ok: true, text: 'Đã gỡ ảnh đại diện.' } });
    } catch (x: any) { setNote({ av: { ok: false, text: x.message } }); }
  }
  async function testTelegram() {
    try {
      await api('/me/profile', { method: 'PATCH', json: { telegramChatId: form.telegramChatId } });
      await api('/me/profile/telegram/test', { method: 'POST' });
      setNote({ info: { ok: true, text: 'Đã gửi tin thử vào nhóm Telegram ✓' } });
    } catch (x: any) { setNote({ info: { ok: false, text: x.message } }); }
  }
  async function linkFb() {
    try { const r = await api<{ url: string }>('/facebook-login/link-url'); location.href = r.url; }
    catch (x: any) { setNote({ fb: { ok: false, text: x.message } }); }
  }
  async function unlinkFb() {
    if (!confirm('Bỏ liên kết Facebook? Sau đó chỉ đăng nhập được bằng email và mật khẩu.')) return;
    await api('/facebook-login/link', { method: 'DELETE' });
    load(await api<Profile>('/me/profile'));
    setNote({ fb: { ok: true, text: 'Đã bỏ liên kết.' } });
  }
  async function changePw(e: React.FormEvent) {
    e.preventDefault();
    if (pw.next !== pw.confirm) return setNote({ pw: { ok: false, text: 'Mật khẩu nhập lại không khớp' } });
    try {
      await api('/me/profile/password', { method: 'POST', json: { current: pw.current, next: pw.next } });
      setPw({ current: '', next: '', confirm: '' });
      setNote({ pw: { ok: true, text: 'Đã đổi mật khẩu ✓' } });
    } catch (x: any) { setNote({ pw: { ok: false, text: x.message } }); }
  }

  return (
    <div className="profile">
      <div className="profile-head">
        {/* spec: FR-6.14 — click the avatar to upload your own picture */}
        <button type="button" className="profile-avatar-btn" disabled={busy} title="Đổi ảnh đại diện" onClick={() => fileRef.current?.click()}>
          <Avatar name={p.name} url={p.avatarUrl} size={64} />
          <span className="cam" aria-hidden>📷</span>
        </button>
        <input ref={fileRef} type="file" accept="image/*" hidden onChange={pickAvatar} />
        <div>
          <h3>Hồ sơ cá nhân</h3><div className="muted small">{ROLE_LABEL[p.role]} · Quản lý thông tin, mật khẩu và liên kết Facebook của bạn</div>
          <div className="av-actions small">
            <button type="button" className="link" disabled={busy} onClick={() => fileRef.current?.click()}>{busy ? 'Đang tải ảnh…' : p.avatarUrl ? 'Đổi ảnh đại diện' : 'Tải ảnh đại diện'}</button>
            {p.avatarUrl && <button type="button" className="link danger" disabled={busy} onClick={removeAvatar}>Gỡ ảnh</button>}
          </div>
          <NoteLine n={note.av ?? null} />
        </div>
      </div>

      <form className="card profile-card" onSubmit={saveInfo}>
        <h4>Thông tin cá nhân</h4>
        <div className="grid2">
          <label>Họ và tên<input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
          <label>Email đăng nhập<input type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
        </div>
        <hr />
        <label>Telegram Group ID riêng
          <input placeholder="Ví dụ: -100xxxxxxxxxx" value={form.telegramChatId} onChange={(e) => setForm({ ...form, telegramChatId: e.target.value })} />
        </label>
        <div className="muted small">
          Nhận thông báo khi khách hàng bạn phụ trách nhắn tin. Để trống nếu không dùng.
          {p.telegramReady
            ? <> Thêm bot <b>@{p.telegramBot || 'của công ty'}</b> vào nhóm Telegram, rồi lấy Group ID (ví dụ nhờ @RawDataBot) và dán vào đây.</>
            : <> <b>Quản trị viên chưa cài Telegram bot</b> (Cài đặt → Thông báo Telegram).</>}
        </div>
        <label className="row gap"><input type="checkbox" checked={form.telegramEnabled} onChange={(e) => setForm({ ...form, telegramEnabled: e.target.checked })} /> Bật thông báo Telegram khi khách nhắn tin</label>
        <div className="row gap end">
          {form.telegramChatId && p.telegramReady && <button type="button" className="btn" onClick={testTelegram}>Gửi thử Telegram</button>}
          <button className="btn primary">Lưu thay đổi</button>
        </div>
        <NoteLine n={note.info ?? null} />
      </form>

      <div className="card profile-card">
        <h4>Liên kết Facebook</h4>
        <div className="row gap between">
          <span>{p.facebookLinked
            ? <>Đã liên kết với Facebook <b>{p.facebookName}</b>. Có thể bấm “Đăng nhập bằng Facebook” ở trang đăng nhập.</>
            : 'Liên kết tài khoản Facebook cá nhân để đăng nhập nhanh bằng Facebook.'}</span>
          {p.facebookLinked
            ? <button className="btn" onClick={unlinkFb}>Bỏ liên kết</button>
            : <button className="btn fb" onClick={linkFb}>Liên kết Facebook</button>}
        </div>
        <NoteLine n={note.fb ?? null} />
      </div>


      <div className="card profile-card"><ZaloAccounts mine /></div>
      <div className="card profile-card"><MyTelegram /></div>{/* FR-9.5 */}
      <form className="card profile-card" onSubmit={changePw}>
        <h4>Đổi mật khẩu</h4>
        <label>Mật khẩu hiện tại
          <span className="pw"><input type={show ? 'text' : 'password'} required autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} />
            <button type="button" className="link" onClick={() => setShow(!show)}>{show ? 'Ẩn' : 'Hiện'}</button></span>
        </label>
        <div className="grid2">
          <label>Mật khẩu mới<input type={show ? 'text' : 'password'} required minLength={6} autoComplete="new-password" placeholder="Ít nhất 6 ký tự" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} /></label>
          <label>Xác nhận mật khẩu mới<input type={show ? 'text' : 'password'} required minLength={6} autoComplete="new-password" placeholder="Nhập lại mật khẩu mới" value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} /></label>
        </div>
        <div className="row gap end"><button className="btn primary">Đổi mật khẩu</button></div>
        <NoteLine n={note.pw ?? null} />
      </form>
    </div>
  );
}
