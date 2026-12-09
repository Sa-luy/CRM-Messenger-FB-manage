import { useEffect, useRef, useState } from 'react';
import { api, mediaUrl } from '../api/client';
import { isAdmin, type User } from '../types';
import { useStore } from '../store/store';

interface ZaloAccount {
  id: string; uid: string; name: string; pictureUrl: string | null; ownerUserId: string | null; ownerName: string | null;
  connected: boolean; note: string | null; changedAt: string | null;
}
interface LoginState { state: string; qr: string | null; name: string | null; error: string | null; accountId?: string }

const STATE_TEXT: Record<string, string> = {
  starting: 'Đang tạo mã QR…',
  qr: 'Mở Zalo trên điện thoại → biểu tượng quét mã (góc trên) → quét mã này → bấm Đăng nhập.',
  scanned: 'Đã quét — bấm “Đăng nhập” trên điện thoại để xác nhận.',
  expired: 'Mã QR đã hết hạn.',
  declined: 'Bạn đã từ chối đăng nhập trên điện thoại.',
  error: 'Không đăng nhập được.',
};

/**
 * FR-9.4 — Zalo accounts linked by scanning a QR code (a Zalo Web session kept by the server).
 * - Admin → Fanpage & Zalo: every number; a company number is shared out to the sales like Messenger, or pinned to one sale.
 * - Hồ sơ (`mine`): the user's own Zalo; its chats always go to them.
 */
export default function ZaloAccounts({ mine = false }: { mine?: boolean }) {
  const me = useStore((s) => s.me);
  const admin = isAdmin(me) && !mine;
  const [rows, setRows] = useState<ZaloAccount[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [owner, setOwner] = useState('');
  const [login, setLogin] = useState<(LoginState & { id: string }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);

  const load = () => api<ZaloAccount[]>('/zalo/accounts')
    .then((r) => setRows(mine ? r.filter((a) => a.ownerUserId === me?.id) : r)).catch((e) => setError(e.message));
  useEffect(() => {
    load();
    if (admin) api<User[]>('/users').then((u) => setUsers(u.filter((x) => x.isActive !== false))).catch(() => undefined);
    return () => window.clearTimeout(timer.current);
  }, [admin]);

  async function start() {
    setError(null);
    try {
      const { id } = await api<{ id: string }>('/zalo/accounts/login', { method: 'POST', json: { ownerUserId: mine ? me?.id : owner || null } });
      setLogin({ id, state: 'starting', qr: null, name: null, error: null });
      poll(id);
    } catch (e: any) { setError(e.message); }
  }
  function poll(id: string) {
    timer.current = window.setTimeout(async () => {
      try {
        const s = await api<LoginState>(`/zalo/accounts/login/${id}`);
        setLogin({ ...s, id });
        if (s.state === 'done') { load(); window.setTimeout(() => setLogin(null), 2500); return; }
        if (['expired', 'declined', 'error'].includes(s.state)) return;
        poll(id);
      } catch (e: any) { setError(e.message); setLogin(null); }
    }, 1500);
  }
  async function act(a: ZaloAccount, what: 'reconnect' | 'remove') {
    setError(null);
    if (what === 'remove' && !confirm(`Ngắt kết nối Zalo "${a.name}"? Tin Zalo mới của tài khoản này sẽ không vào hộp thư nữa (tin cũ vẫn giữ).`)) return;
    try {
      await api(`/zalo/accounts/${a.id}${what === 'reconnect' ? '/reconnect' : ''}`, { method: what === 'reconnect' ? 'POST' : 'DELETE' });
      load();
    } catch (e: any) { setError(e.message); }
  }
  /** FR-9.4 — a lost company SIM: its customers and chat history move to the new number. */
  async function replace(a: ZaloAccount, newId: string) {
    const n = rows.find((x) => x.id === newId);
    if (!n || !confirm(`Thay số Zalo "${a.name}" bằng "${n.name}"?

Toàn bộ khách và tin cũ của "${a.name}" chuyển sang "${n.name}" (khách đã nhắn số mới được gộp vào cuộc trò chuyện cũ). Số "${a.name}" sẽ bị ngắt. Không hoàn tác được.`)) return;
    setError(null);
    try {
      const r = await api<{ customers: number; merged: number }>(`/zalo/accounts/${a.id}/replace`, { method: 'POST', json: { newId } });
      alert(`Đã chuyển ${r.customers} khách sang "${n.name}"${r.merged ? `, gộp ${r.merged} cuộc trò chuyện` : ''}.`);
      load();
    } catch (e: any) { setError(e.message); }
  }
  async function changeOwner(a: ZaloAccount, ownerUserId: string) {
    try { await api(`/zalo/accounts/${a.id}/owner`, { method: 'POST', json: { ownerUserId: ownerUserId || null } }); load(); }
    catch (e: any) { setError(e.message); }
  }

  return (
    <div className="zalo-accounts">
      <h4>{mine ? 'Zalo của tôi' : 'Zalo cá nhân'}</h4>
      <div className="muted small">
        {mine
          ? <>Gắn Zalo của <b>SIM công ty cấp cho bạn</b>: tin khách nhắn vào số này hiện ở tab <b>Zalo</b>, <b>chỉ giao cho bạn</b>, và bạn trả lời ngay trong hộp thư. Mất SIM: nhận SIM mới, tạo Zalo, quét mã ở đây rồi báo quản trị “Thay bằng số mới” để giữ khách và tin cũ.</>
          : <>Quét mã QR bằng Zalo của số công ty: tin khách nhắn vào số đó hiện ở tab <b>Zalo</b> và được <b>chia cho sale như Messenger</b> (hoặc chọn “Chỉ giao cho” một sale). Số SIM công ty sale tự gắn ở Hồ sơ cũng hiện ở đây. Mất SIM: sau khi số mới đã quét, chọn <b>“Thay bằng số mới…”</b> ở số cũ để chuyển khách và tin cũ sang số mới.</>}
        {' '}Chỉ tin nhắn 1-1, không gồm nhóm. Hệ thống chỉ trả lời người đã nhắn, mỗi tin chờ 2–5 giây như người gõ.
        <br /><b>Lưu ý:</b> sau khi gắn, <b>không mở Zalo Web (chat.zalo.me) trên máy tính</b> cho số này, vì như vậy sẽ làm văng kết nối. Zalo trên điện thoại vẫn dùng bình thường.
        Đây là cách kết nối không chính thức của Zalo: tránh nhắn hàng loạt để không bị khoá tài khoản.
      </div>

      {rows.length > 0 && (
        <table className="table zalo-table">
          <thead><tr><th>Tài khoản</th>{admin && <th>Chia tin</th>}<th>Trạng thái</th><th /></tr></thead>
          <tbody>
            {rows.map((a) => (
              <tr key={a.id}>
                <td>
                  <div className="row gap">
                    <span className="avatar" style={{ width: 28, height: 28, background: "#0068ff" }}>{a.pictureUrl ? <img src={mediaUrl(a.pictureUrl)} alt="" /> : "Z"}</span>
                    <span>{a.name}</span>
                  </div>
                </td>
                {admin && (
                  <td>
                    <select value={a.ownerUserId ?? ''} onChange={(e) => changeOwner(a, e.target.value)}>
                      <option value="">Chia tự động cho sale</option>
                      {users.map((u) => <option key={u.id} value={u.id}>Chỉ giao cho {u.name}</option>)}
                    </select>
                  </td>
                )}
                <td>
                  {a.connected
                    ? <span className="ok-text">● Đang kết nối</span>
                    : <span className="error">● Mất kết nối{a.note ? ` — ${a.note}` : ''}</span>}
                </td>
                <td>
                  <div className="row gap end">
                    {!a.connected && <button className="btn" onClick={() => act(a, 'reconnect')}>Kết nối lại</button>}
                    {admin && rows.length > 1 && (
                      <select value="" title="Mất SIM: chuyển khách và tin cũ của số này sang số Zalo mới đã quét" onChange={(e) => e.target.value && replace(a, e.target.value)}>
                        <option value="">Thay bằng số mới…</option>
                        {rows.filter((x) => x.id !== a.id).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                      </select>
                    )}
                    <button className="btn" onClick={() => act(a, 'remove')}>Ngắt</button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {login ? (
        <div className="zalo-qr">
          {login.qr && login.state === 'qr' && <img src={login.qr} alt="Mã QR đăng nhập Zalo" />}
          <div>
            <div>{login.state === 'done' ? `Đã gắn Zalo ${login.name ?? ''} ✓` : STATE_TEXT[login.state] ?? login.state}</div>
            {login.error && <div className="error small">{login.error}</div>}
            {['expired', 'declined', 'error'].includes(login.state) && <button className="btn" onClick={start}>Tạo mã mới</button>}
            {login.state !== 'done' && <button className="link" onClick={() => { window.clearTimeout(timer.current); setLogin(null); }}>Huỷ</button>}
          </div>
        </div>
      ) : (
        <div className="row gap end">
          {admin && (
            <select value={owner} onChange={(e) => setOwner(e.target.value)} title="Tin của số Zalo này giao cho ai">
              <option value="">Chia tự động cho sale</option>
              {users.map((u) => <option key={u.id} value={u.id}>Chỉ giao cho {u.name}</option>)}
            </select>
          )}
          <button className="btn primary" onClick={start}>Kết nối Zalo (quét mã QR)</button>
        </div>
      )}
      {error && <div className="error small">{error}</div>}
      {rows.some((a) => !a.connected) && (
        <div className="banner warn small">Có số Zalo đang mất kết nối: khách nhắn số đó sẽ không vào hộp thư. Bấm “Kết nối lại”, hoặc ngắt rồi quét mã lại.</div>
      )}
    </div>
  );
}
