import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, auth, qs } from '../api/client';
import { useStore } from '../store/store';
import { PUSH_LABEL, crmLabel, crmTitle, dateTime } from '../util';
import type { Lead } from '../types';

export default function LeadsPage() {
  const { me, presence } = useStore();
  const [rows, setRows] = useState<Lead[]>([]);
  const [f, setF] = useState({ status: '', source: '', ownerId: '', from: '', to: '', q: '' });

  const load = () => api<Lead[]>('/leads' + qs(f)).then(setRows);
  useEffect(() => { load(); }, [f]); // eslint-disable-line react-hooks/exhaustive-deps

  async function exportCsv() {
    const res = await fetch('/api/leads/export.csv' + qs(f), { headers: { Authorization: `Bearer ${auth.token}` } });
    const url = URL.createObjectURL(await res.blob());
    Object.assign(document.createElement('a'), { href: url, download: 'leads.csv' }).click();
    URL.revokeObjectURL(url);
  }

  const name = (id: string | null) => presence.find((p) => p.id === id)?.name ?? '';

  return (
    <div className="card page">
      <div className="page-head">
        <h2>Khách hàng tiềm năng</h2>
        <button className="btn" onClick={exportCsv}>Xuất CSV</button>
      </div>
      <div className="row gap wrap filters">
        <input placeholder="Tìm tên, SĐT, địa chỉ" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
        <select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
          <option value="">Mọi trạng thái</option><option value="PENDING">Chờ gửi</option><option value="SENT">Đã gửi</option><option value="FAILED">Lỗi</option><option value="SKIPPED">Trùng SĐT</option>
        </select>
        <select value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })}>
          <option value="">Mọi nguồn</option><option value="AUTO">Tự động</option><option value="MANUAL">Thủ công</option>
        </select>
        {me?.role === 'ADMIN' && (
          <select value={f.ownerId} onChange={(e) => setF({ ...f, ownerId: e.target.value })}>
            <option value="">Mọi nhân viên</option>{presence.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        )}
        <input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} />
        <input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} />
      </div>
      <table className="table">
        <thead><tr><th>Thời gian</th><th>Tên</th><th>SĐT</th><th>Địa chỉ</th><th>Nhu cầu</th><th>Nguồn</th><th>Nhân viên</th><th>CRM</th><th>Sheet</th><th></th></tr></thead>
        <tbody>
          {rows.map((l) => (
            <tr key={l.id}>
              <td>{dateTime(l.createdAt)}</td><td>{l.name}</td><td>{l.phone}</td><td>{l.address}</td><td>{l.need}</td>
              <td>{l.source === 'AUTO' ? 'Tự động' : 'Thủ công'}</td><td>{name(l.ownerId)}</td>
              <td><span className={`pill ${l.pushStatus.toLowerCase()}`} title={crmTitle(l)}>{crmLabel(l)}</span></td>
              <td>{l.sheetStatus && <span className={`pill ${l.sheetStatus.toLowerCase()}`} title={l.sheetError ?? ''}>{PUSH_LABEL[l.sheetStatus]}</span>}</td>
              <td className="nowrap">
                {l.conversationId && <Link to={`/inbox/${l.conversationId}`}>Hội thoại</Link>}{' '}
                {(l.pushStatus === 'FAILED' || l.sheetStatus === 'FAILED') && <button className="link" onClick={() => api(`/leads/${l.id}/push`, { method: 'POST' }).then(load)}>Gửi lại</button>}{' '}
                {me?.role === 'ADMIN' && (l.pushStatus === 'PENDING' || l.pushStatus === 'FAILED') && (
                  <button className="link" title="Số này đã có trên CRM: huỷ lệnh gửi, không gửi lại"
                    onClick={() => confirm(`Đánh dấu ${l.phone} đã có trên CRM và huỷ lệnh gửi?`) && api(`/leads/${l.id}/in-crm`, { method: 'POST' }).then(load)}>Đã có trên CRM</button>
                )}
              </td>
            </tr>
          ))}
          {!rows.length && <tr><td colSpan={10} className="muted">Chưa có dữ liệu</td></tr>}
        </tbody>
      </table>
    </div>
  );
}
