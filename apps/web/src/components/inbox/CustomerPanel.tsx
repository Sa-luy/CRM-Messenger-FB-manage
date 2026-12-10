import { useEffect, useState } from 'react';
import { StaffName } from '../StaffAvatar';
import { api } from '../../api/client';
import { useStore } from '../../store/store';
import { Avatar, PUSH_LABEL, crmLabel, crmTitle, dateTime } from '../../util';
import { type Lead, type LeadExtraction, isAdmin } from '../../types';

interface Note { id: string; authorName: string; text: string; createdAt: string }

export default function CustomerPanel({ id }: { id: string }) {
  const { me, conversations, labels, leadVersion, sideOpen, setSideOpen } = useStore();
  const conv = conversations.find((c) => c.id === id);
  const [data, setData] = useState<{ extraction: LeadExtraction | null; leads: Lead[] }>({ extraction: null, leads: [] });
  const [form, setForm] = useState<{ name: string; phone: string; address: string; need: string; note: string } | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [note, setNote] = useState('');
  const [editLabels, setEditLabels] = useState(false);
  const [msg, setMsg] = useState('');

  async function eraseCustomer() {
    const who = conv?.contact?.name ?? 'khách này';
    if (!confirm(`Xoá VĨNH VIỄN mọi dữ liệu của ${who}: tin nhắn, ảnh/tệp, bình luận, ghi chú, nhãn, khách tiềm năng.

Chỉ làm khi khách yêu cầu xoá dữ liệu. Không khôi phục được. Tiếp tục?`)) return;
    try {
      const r = await api<{ conversations: number; messages: number; leadsSent: number }>(`/conversations/${id}/customer-data`, { method: 'DELETE' });
      alert(`Đã xoá ${r.conversations} hội thoại, ${r.messages} tin nhắn.` + (r.leadsSent ? `

Lưu ý: ${r.leadsSent} khách tiềm năng đã gửi sang CRM / Google Sheet trước đó — hãy xoá thủ công ở bên đó.` : ''));
      useStore.getState().removeConversations([id]);
    } catch (e: any) { alert(e.message); }
  }

  useEffect(() => { api(`/conversations/${id}/lead`).then(setData).catch(() => undefined); }, [id, leadVersion[id]]);
  useEffect(() => { api<Note[]>(`/conversations/${id}/notes`).then(setNotes).catch(() => undefined); }, [id]);

  if (!conv) return null;
  const ex = data.extraction;

  function openForm() {
    const l = data.leads[0];
    setForm({
      name: l?.name || conv!.contact?.name || '', phone: l?.phone || ex?.phone || conv!.contact?.phone || '',
      address: l?.address || ex?.address || '', need: l?.need || ex?.need || '',
      note: l?.note || (ex?.addressDetail ? `Địa chỉ chi tiết: ${ex.addressDetail}` : ''),
    });
  }

  async function saveLead(e: React.FormEvent) {
    e.preventDefault();
    setMsg('');
    try {
      await api('/leads', { method: 'POST', json: { conversationId: id, ...form } });
      setForm(null);
      setMsg('Đã lưu khách hàng tiềm năng ✓');
      setData(await api(`/conversations/${id}/lead`));
    } catch (err: any) { setMsg(err.message); }
  }

  async function toggleLabel(labelId: string) {
    const ids = conv!.labels.map((l) => l.id);
    await api(`/conversations/${id}/labels`, { method: 'PUT', json: { labelIds: ids.includes(labelId) ? ids.filter((x) => x !== labelId) : [...ids, labelId] } });
  }

  async function addNote(e: React.FormEvent) {
    e.preventDefault();
    if (!note.trim()) return;
    const n = await api<Note>(`/conversations/${id}/notes`, { method: 'POST', json: { text: note } });
    setNotes([...notes, n]); setNote('');
  }

  return (
    <aside className={`side card ${sideOpen ? 'open' : ''}`}>
      <div className="side-close"><b>Thông tin khách</b><button className="icon-btn big" onClick={() => setSideOpen(false)}>✕</button></div>
      <section className="side-sec profile">
        <Avatar name={conv.contact?.name} url={conv.contact?.avatarUrl} size={56} />
        <div>
          <div className="name">{conv.contact?.name}</div>
          <div className="muted small">{conv.page?.name} · {conv.channel === 'ZALO' ? 'Zalo cá nhân' : conv.channel === 'TIKTOK' ? 'TikTok' : conv.channel === 'TELEGRAM' ? 'Telegram' : 'Messenger'}</div>
          <div className="muted small">Bắt đầu: {dateTime(conv.createdAt)}</div>
          <div className="muted small">Phụ trách: {conv.assignee ? <StaffName id={conv.assignee.id} name={conv.assignee.name} size={18} bold /> : <b>Chưa giao</b>}</div>
        </div>
      </section>

      <section className="side-sec">
        <div className="sec-head"><h4>Nhãn</h4><button className="link" onClick={() => setEditLabels(!editLabels)}>{editLabels ? 'Xong' : 'Chỉnh sửa'}</button></div>
        <div className="tags">
          {(editLabels ? labels : conv.labels).map((l) => {
            const on = conv.labels.some((x) => x.id === l.id);
            return (
              <button key={l.id} className={`tag ${editLabels && !on ? 'off' : ''}`} style={{ borderColor: l.color, color: l.color }}
                onClick={() => editLabels && toggleLabel(l.id)}>{editLabels ? (on ? '✓ ' : '+ ') : ''}{l.name}</button>
            );
          })}
          {!editLabels && !conv.labels.length && <span className="muted small">Chưa có nhãn</span>}
        </div>
      </section>

      {/* FR-9.5 — Telegram chats are not customers: no lead block */}
      {conv.channel !== 'TELEGRAM' && <section className="side-sec">
        <div className="sec-head"><h4>Khách hàng tiềm năng</h4>{!form && <button className="link" onClick={openForm}>{data.leads.length ? 'Cập nhật' : '+ Thêm thủ công'}</button>}</div>
        <div className="extract">
          <div className={ex?.phone ? 'ok' : 'miss'}>📞 {ex?.phone ?? 'Chưa có SĐT'}</div>
          <div className={ex?.address || ex?.addressDetail ? 'ok' : 'miss'}>📍 {ex?.address ?? (ex?.addressDetail ? 'Chưa rõ tỉnh' : 'Chưa có tỉnh/thành')}</div>
          {ex?.addressDetail && <div className="ok small" title="Ghi vào phần ghi chú của khách tiềm năng">📝 {ex.addressDetail}</div>}
          <div className={ex?.need ? 'ok' : 'miss'}>🎯 {ex?.need ?? 'Chưa rõ nhu cầu'}</div>
        </div>
        <div className="muted small">Bot tự động ghi nhận khi đủ SĐT + địa chỉ + nhu cầu.</div>
        {data.leads.map((l) => (
          <div key={l.id} className="lead-card">
            <div><b>{l.name || 'Khách hàng'}</b> · {l.phone} </div>
            <div className="row gap small">
              <span className={`pill ${l.pushStatus.toLowerCase()}`} title={crmTitle(l)}>CRM: {crmLabel(l)}</span>
              {l.sheetStatus && <span className={`pill ${l.sheetStatus.toLowerCase()}`} title={l.sheetError ?? ''}>Sheet: {PUSH_LABEL[l.sheetStatus]}</span>}
            </div>
            <div className="small muted">{l.source === 'AUTO' ? 'Tự động' : 'Thủ công'} · {dateTime(l.createdAt)}</div>
            {(l.pushStatus === 'FAILED' || l.sheetStatus === 'FAILED') && <button className="link" onClick={() => api(`/leads/${l.id}/push`, { method: 'POST' })}>Gửi lại</button>}
            {isAdmin(me) && (l.pushStatus === 'PENDING' || l.pushStatus === 'FAILED') && (
              <button className="link small" title="Số này đã có trên CRM (thêm tay / từ nguồn khác): huỷ lệnh gửi, không gửi lại"
                onClick={() => confirm(`Đánh dấu ${l.phone} đã có trên CRM và huỷ lệnh gửi?`) && api(`/leads/${l.id}/in-crm`, { method: 'POST' })}>Đã có trên CRM</button>
            )}
          </div>
        ))}
        {form && (
          <form className="lead-form" onSubmit={saveLead}>
            <input placeholder="Tên khách" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            <input placeholder="Số điện thoại *" required value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
            <input placeholder="Tỉnh/thành (để thống kê)" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
            <textarea placeholder="Nhu cầu" rows={2} value={form.need} onChange={(e) => setForm({ ...form, need: e.target.value })} />
            <textarea placeholder="Ghi chú (địa chỉ chi tiết…)" rows={2} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
            <div className="row gap"><button className="btn primary">Lưu & gửi</button><button type="button" className="btn" onClick={() => setForm(null)}>Huỷ</button></div>
          </form>
        )}
        {msg && <div className="small">{msg}</div>}
      </section>}

      <section className="side-sec">
        <h4>Ghi chú nội bộ</h4>
        {notes.map((n) => <div key={n.id} className="note"><b>{n.authorName}</b> <span className="muted small">{dateTime(n.createdAt)}</span><div>{n.text}</div></div>)}
        <form onSubmit={addNote} className="row gap"><input placeholder="Thêm ghi chú…" value={note} onChange={(e) => setNote(e.target.value)} /><button className="btn">Lưu</button></form>
      </section>

      {/* spec: FR-2.18 — the customer asked us to delete their data (privacy policy §5); admins only, cannot be undone */}
      {isAdmin(me) && (
        <section className="side-sec">
          <button className="btn ghost danger small" onClick={eraseCustomer}>Xoá toàn bộ dữ liệu khách này</button>
        </section>
      )}
    </aside>
  );
}
