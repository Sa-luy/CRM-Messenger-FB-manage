import { useEffect, useState } from 'react';
import { StaffName } from '../components/StaffAvatar';
import { api } from '../api/client';
import { STATUS_COLOR, STATUS_LABEL } from '../util';

interface Overview {
  newToday: number; open: number; queued: number; leadsToday: number; avgFirstResponseSec: number | null;
  agents: { id: string; name: string; status: string; open: number; max: number; leadsToday: number }[];
}

export default function DashboardPage() {
  const [d, setD] = useState<Overview | null>(null);
  useEffect(() => {
    const load = () => api<Overview>('/stats/overview').then(setD);
    load();
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, []);
  if (!d) return <div className="muted pad">Đang tải…</div>;
  const fmt = (s: number | null) => (s === null ? '—' : s < 60 ? `${s} giây` : `${Math.round(s / 60)} phút`);
  return (
    <div className="card page">
      <h2>Tổng quan hôm nay</h2>
      <div className="kpis">
        <div className="kpi"><div className="kpi-v">{d.newToday}</div><div className="muted">Hội thoại mới</div></div>
        <div className="kpi"><div className="kpi-v">{d.open}</div><div className="muted">Đang mở</div></div>
        <div className="kpi"><div className="kpi-v">{d.queued}</div><div className="muted">Đang chờ giao</div></div>
        <div className="kpi"><div className="kpi-v">{fmt(d.avgFirstResponseSec)}</div><div className="muted">Phản hồi đầu TB</div></div>
        <div className="kpi"><div className="kpi-v">{d.leadsToday}</div><div className="muted">Khách tiềm năng</div></div>
      </div>
      <h3>Nhân viên</h3>
      <table className="table">
        <thead><tr><th>Tên</th><th>Trạng thái</th><th>Đang xử lý</th><th>Lead hôm nay</th></tr></thead>
        <tbody>
          {d.agents.map((a) => (
            <tr key={a.id}>
              <td><StaffName id={a.id} name={a.name} size={24} /></td>
              <td><span className="dot" style={{ background: STATUS_COLOR[a.status] }} /> {STATUS_LABEL[a.status]}</td>
              <td>{a.open}/{a.max}</td><td>{a.leadsToday}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
