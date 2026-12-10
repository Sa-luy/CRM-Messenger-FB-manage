import { useEffect, useState } from 'react';
import { api } from '../api/client';

interface Account { id: string; name: string; ownerUserId: string | null; ownerName?: string | null; connected: boolean; note: string | null; changedAt: string | null; groups: number }
interface Group { id: string; title: string; members?: number; selected: boolean }
type Step = { id: string; step: 'code' | 'password' | 'done'; accountId?: string };

/**
 * spec: FR-9.5 — Hồ sơ → "Telegram của tôi": the sale links their own Telegram account (phone → code → 2-step password)
 * and ticks the internal groups that come to the inbox's Telegram tab. Only they see those chats.
 */
export function MyTelegram() {
  const [rows, setRows] = useState<Account[]>([]);
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [pw, setPw] = useState('');
  const [login, setLogin] = useState<Step | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [picking, setPicking] = useState<{ id: string; groups: Group[] } | null>(null);

  const load = () => api<Account[]>('/telegram/accounts').then(setRows).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);

  const run = async (fn: () => Promise<void>) => { setBusy(true); setError(null); try { await fn(); } catch (e: any) { setError(e.message); } finally { setBusy(false); } };
  const after = (s: Step) => {
    if (s.step === 'done') { setLogin(null); setCode(''); setPw(''); setPhone(''); load().then(() => { if (s.accountId) openGroups(s.accountId); }); }
    else setLogin(s);
  };
  const start = () => run(async () => after(await api<Step>('/telegram/accounts/login', { method: 'POST', json: { phone } })));
  const sendCode = () => run(async () => after(await api<Step>(`/telegram/accounts/login/${login!.id}/code`, { method: 'POST', json: { code } })));
  const sendPw = () => run(async () => after(await api<Step>(`/telegram/accounts/login/${login!.id}/password`, { method: 'POST', json: { password: pw } })));
  const cancel = () => { if (login) api(`/telegram/accounts/login/${login.id}`, { method: 'DELETE' }).catch(() => undefined); setLogin(null); setCode(''); setPw(''); };

  const openGroups = (id: string) => run(async () => setPicking({ id, groups: await api<Group[]>(`/telegram/accounts/${id}/groups`) }));
  const saveGroups = () => run(async () => {
    await api(`/telegram/accounts/${picking!.id}/groups`, { method: 'PUT', json: { chatIds: picking!.groups.filter((g) => g.selected).map((g) => g.id) } });
    setPicking(null); load();
  });
  const remove = (a: Account) => confirm(`Gỡ Telegram "${a.name}"? Hệ thống sẽ đăng xuất phiên này khỏi Telegram; tin cũ trong hộp thư vẫn giữ.`)
    && run(async () => { await api(`/telegram/accounts/${a.id}`, { method: 'DELETE' }); setPicking(null); load(); });
  const reconnect = (a: Account) => run(async () => { await api(`/telegram/accounts/${a.id}/reconnect`, { method: 'POST' }); load(); });

  return (
    <div className="zalo-accounts">
      <h4>Telegram của tôi</h4>
      <div className="muted small">
        Gắn tài khoản Telegram của bạn rồi <b>chọn các nhóm nội bộ</b> muốn đưa vào hộp thư: tin của các nhóm đó hiện ở tab <b>Telegram</b>,
        <b> chỉ bạn thấy và trả lời</b> (quản trị viên cũng không xem được). Chat riêng và các nhóm không chọn không vào hệ thống.
        Tin Telegram không phải khách hàng nên không vào “Tất cả tin nhắn” và không tạo khách tiềm năng.
      </div>

      {rows.length > 0 && (
        <table className="table zalo-table">
          <thead><tr><th>Tài khoản</th><th>Nhóm đưa vào</th><th>Trạng thái</th><th /></tr></thead>
          <tbody>{rows.map((a) => (
            <tr key={a.id}>
              <td><div className="row gap"><span className="avatar" style={{ width: 28, height: 28, background: '#229ed9' }}>✈</span><span>{a.name}</span></div></td>
              <td>{a.groups ? `${a.groups} nhóm` : <span className="error">Chưa chọn nhóm</span>}</td>
              <td>{a.connected ? <span className="ok-text">● Đang kết nối</span> : <span className="error">● Mất kết nối{a.note ? ` — ${a.note}` : ''}</span>}</td>
              <td><div className="row gap end">
                {a.connected ? <button className="btn" disabled={busy} onClick={() => openGroups(a.id)}>Chọn nhóm</button>
                  : <button className="btn" disabled={busy} onClick={() => reconnect(a)}>Kết nối lại</button>}
                <button className="btn" disabled={busy} onClick={() => remove(a)}>Gỡ</button>
              </div></td>
            </tr>
          ))}</tbody>
        </table>
      )}

      {picking && (
        <div className="tg-groups">
          <b>Chọn nhóm đưa vào hộp thư</b>
          {!picking.groups.length && <div className="muted small">Tài khoản này chưa ở trong nhóm nào.</div>}
          {picking.groups.map((g) => (
            <label key={g.id} className="row gap">
              <input type="checkbox" checked={g.selected} onChange={(e) => setPicking({ ...picking, groups: picking.groups.map((x) => (x.id === g.id ? { ...x, selected: e.target.checked } : x)) })} />
              {g.title}{g.members ? <span className="muted small">{g.members} thành viên</span> : null}
            </label>
          ))}
          <div className="row gap"><button className="btn primary" disabled={busy} onClick={saveGroups}>Lưu</button><button className="btn" onClick={() => setPicking(null)}>Đóng</button></div>
        </div>
      )}

      {!login ? (
        <form className="row gap end wrap" onSubmit={(e) => { e.preventDefault(); start(); }}>
          <input placeholder="Số điện thoại Telegram (vd 0912 345 678)" style={{ flex: 1, minWidth: 240 }} value={phone} onChange={(e) => setPhone(e.target.value)} required />
          <button className="btn primary" disabled={busy || !phone}>{busy ? 'Đang gửi mã…' : 'Kết nối Telegram'}</button>
        </form>
      ) : login.step === 'code' ? (
        <form className="row gap end wrap" onSubmit={(e) => { e.preventDefault(); sendCode(); }}>
          <span className="small">Telegram vừa gửi mã đăng nhập vào ứng dụng Telegram của bạn (tin từ “Telegram”). Nhập mã:</span>
          <input autoFocus inputMode="numeric" autoComplete="one-time-code" placeholder="Mã 5 số" style={{ width: 120 }} value={code} onChange={(e) => setCode(e.target.value)} required />
          <button className="btn primary" disabled={busy || !code}>Xác nhận</button>
          <button type="button" className="link" onClick={cancel}>Huỷ</button>
        </form>
      ) : (
        <form className="row gap end wrap" onSubmit={(e) => { e.preventDefault(); sendPw(); }}>
          <span className="small">Tài khoản có bật xác minh 2 bước — nhập mật khẩu Telegram (hệ thống không lưu mật khẩu):</span>
          <input autoFocus type="password" autoComplete="current-password" style={{ width: 200 }} value={pw} onChange={(e) => setPw(e.target.value)} required />
          <button className="btn primary" disabled={busy || !pw}>Đăng nhập</button>
          <button type="button" className="link" onClick={cancel}>Huỷ</button>
        </form>
      )}
      {error && <div className="error small">{error}</div>}
    </div>
  );
}

/**
 * spec: FR-9.5, FR-6.12 — Quản trị: the Super Admin sets the Telegram API ID / hash once; admins see who linked an account
 * (never the chats). The Super Admin can remove the account of a sale who left.
 */
export function TelegramAdmin({ superAdmin }: { superAdmin: boolean }) {
  const [st, setSt] = useState<{ set: boolean; apiId: number | null; hashHint: string } | null>(null);
  const [f, setF] = useState({ apiId: '', apiHash: '' });
  const [rows, setRows] = useState<Account[]>([]);
  const [msg, setMsg] = useState<{ text: string; warn?: boolean } | null>(null);
  const load = () => api<Account[]>('/telegram/accounts/all').then(setRows).catch(() => undefined);
  useEffect(() => { load(); if (superAdmin) api<typeof st>('/settings/telegram-app').then(setSt).catch(() => undefined); }, [superAdmin]);

  const save = async (clear = false) => {
    setMsg(null);
    try {
      setSt(await api('/settings/telegram-app', { method: 'PUT', json: clear ? { apiId: '', apiHash: '' } : f }));
      setF({ apiId: '', apiHash: '' }); setMsg({ text: clear ? 'Đã xoá' : 'Đã lưu ✓' });
    } catch (x: any) { setMsg({ text: x.message, warn: true }); }
  };
  const remove = async (a: Account) => {
    if (!confirm(`Gỡ Telegram "${a.name}" của ${a.ownerName ?? 'nhân viên'}? Phiên sẽ bị đăng xuất khỏi Telegram.`)) return;
    try { await api(`/telegram/accounts/${a.id}`, { method: 'DELETE' }); load(); } catch (x: any) { setMsg({ text: x.message, warn: true }); }
  };

  return (
    <div className="zalo-accounts">
      <h4>Telegram cá nhân</h4>
      <div className="muted small">
        Mỗi nhân viên tự gắn Telegram của mình ở <b>Hồ sơ → Telegram của tôi</b> và chọn nhóm nội bộ đưa vào tab <b>Telegram</b>.
        Tin Telegram chỉ chủ tài khoản xem và trả lời — quản trị viên chỉ thấy danh sách bên dưới, không đọc được tin.
      </div>
      {superAdmin && st && (
        <>
          <div className="small" style={{ marginTop: 8 }}>
            <b>Telegram API</b> {st.set ? <span className="pill sent">API ID {st.apiId} · {st.hashHint}</span> : <span className="error">chưa cài — nhân viên chưa kết nối được</span>}
          </div>
          <details className="small">
            <summary>Cách lấy API ID / API hash</summary>
            <ol>
              <li>Mở <code>https://my.telegram.org</code>, đăng nhập bằng số Telegram của công ty (mã gửi vào ứng dụng Telegram).</li>
              <li>Chọn <b>API development tools</b>, điền App title (vd “Hop thu”), Short name, Platform: Web → <b>Create application</b>.</li>
              <li>Chép <b>App api_id</b> (dãy số) và <b>App api_hash</b> (32 ký tự) vào đây. Không chia sẻ api_hash cho ai.</li>
            </ol>
          </details>
          <form className="row gap wrap" onSubmit={(e) => { e.preventDefault(); save(); }}>
            <input placeholder="API ID" inputMode="numeric" style={{ width: 140 }} value={f.apiId} onChange={(e) => setF({ ...f, apiId: e.target.value })} required />
            <input type="password" autoComplete="new-password" placeholder={st.set ? 'API hash (để trống = giữ nguyên)' : 'API hash'} style={{ flex: 1, minWidth: 240 }}
              value={f.apiHash} onChange={(e) => setF({ ...f, apiHash: e.target.value })} required={!st.set} />
            <button className="btn primary">Lưu</button>
            {st.set && <button type="button" className="btn" onClick={() => confirm('Xoá API ID / hash? Nhân viên sẽ không kết nối lại được Telegram.') && save(true)}>Xoá</button>}
          </form>
        </>
      )}
      {rows.length > 0 && (
        <table className="table zalo-table">
          <thead><tr><th>Nhân viên</th><th>Tài khoản</th><th>Nhóm</th><th>Trạng thái</th>{superAdmin && <th />}</tr></thead>
          <tbody>{rows.map((a) => (
            <tr key={a.id}>
              <td>{a.ownerName ?? '—'}</td><td>{a.name}</td><td>{a.groups}</td>
              <td>{a.connected ? <span className="ok-text">● Đang kết nối</span> : <span className="error">● Mất kết nối</span>}</td>
              {superAdmin && <td><button className="btn" onClick={() => remove(a)}>Gỡ</button></td>}
            </tr>
          ))}</tbody>
        </table>
      )}
      {msg && <div className={msg.warn ? 'banner warn small' : 'small'}>{msg.text}</div>}
    </div>
  );
}
