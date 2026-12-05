import { useState } from 'react';
import { api } from '../api/client';
import { useStore } from '../store/store';
import type { QuickReply } from '../types';

/**
 * spec: FR-2.10 — "Tin nhắn mẫu": shared templates (admins add / edit / delete, everyone uses them)
 * and each person's own templates (only they see and manage them). Type "/phím tắt" in the chat box to use one.
 */
export default function QuickRepliesPage() {
  const admin = useStore((s) => s.me?.role === 'ADMIN');
  const items = useStore((s) => s.quickReplies);
  const shared = items.filter((q) => q.shared);
  const mine = items.filter((q) => q.mine);
  return (
    <div className="qr-page">
      <p className="muted small">Gõ <b>/phím tắt</b> trong ô chat để chèn nhanh. Mẫu của bạn được ưu tiên nếu trùng phím tắt với mẫu chung.</p>
      <Section title="Mẫu của tôi" hint="Chỉ bạn thấy và dùng." items={mine} editable personal={admin} />
      <Section title="Mẫu chung" hint={admin ? 'Cả đội dùng chung — chỉ quản trị viên thêm, sửa, xoá.' : 'Cả đội dùng chung — do quản trị viên quản lý.'} items={shared} editable={admin} />
    </div>
  );
}

function Section({ title, hint, items, editable, personal }: { title: string; hint: string; items: QuickReply[]; editable: boolean; personal?: boolean }) {
  const refresh = useStore((s) => s.refreshCatalog);
  const [f, setF] = useState({ shortcut: '', text: '' });
  const [edit, setEdit] = useState<{ id: string; shortcut: string; text: string } | null>(null);
  const [err, setErr] = useState('');
  const run = async (fn: () => Promise<unknown>) => {
    setErr('');
    try { await fn(); await refresh(); return true; } catch (e: any) { setErr(e.message); return false; }
  };
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    if (await run(() => api('/quick-replies', { method: 'POST', json: { ...f, ...(personal ? { personal: true } : {}) } }))) setF({ shortcut: '', text: '' });
  };
  return (
    <section className="qr-section">
      <h4>{title} <span className="muted small">({items.length}) · {hint}</span></h4>
      {editable && (
        <form className="row gap" onSubmit={add}>
          <input placeholder="Phím tắt (vd: gia)" required style={{ width: 170 }} value={f.shortcut} onChange={(e) => setF({ ...f, shortcut: e.target.value })} />
          <input placeholder="Nội dung" required style={{ flex: 1 }} value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} />
          <button className="btn primary">Thêm</button>
        </form>
      )}
      {err && <p className="error small">{err}</p>}
      <table className="table"><tbody>
        {items.map((q) => edit?.id === q.id ? (
          <tr key={q.id}>
            <td style={{ width: 170 }}><input value={edit.shortcut} onChange={(e) => setEdit({ ...edit, shortcut: e.target.value })} /></td>
            <td><textarea rows={2} style={{ width: '100%' }} value={edit.text} onChange={(e) => setEdit({ ...edit, text: e.target.value })} /></td>
            <td className="nowrap">
              <button className="link" onClick={async () => { if (await run(() => api(`/quick-replies/${q.id}`, { method: 'PATCH', json: { shortcut: edit.shortcut, text: edit.text } }))) setEdit(null); }}>Lưu</button>{' '}
              <button className="link" onClick={() => setEdit(null)}>Huỷ</button>
            </td>
          </tr>
        ) : (
          <tr key={q.id}>
            <td style={{ width: 170 }}><b>/{q.shortcut}</b></td>
            <td>{q.text}</td>
            <td className="nowrap">{editable && <>
              <button className="link" onClick={() => setEdit({ id: q.id, shortcut: q.shortcut, text: q.text })}>Sửa</button>{' '}
              <button className="link danger" onClick={() => confirm(`Xoá mẫu /${q.shortcut}?`) && run(() => api(`/quick-replies/${q.id}`, { method: 'DELETE' }))}>Xoá</button>
            </>}</td>
          </tr>
        ))}
        {!items.length && <tr><td className="muted small">Chưa có mẫu nào.</td></tr>}
      </tbody></table>
    </section>
  );
}
