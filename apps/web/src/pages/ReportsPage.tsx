import { useEffect, useState } from 'react';
import { StaffAvatar } from '../components/StaffAvatar';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import { STATUS_COLOR, STATUS_LABEL } from '../util';
import { Icon } from '../components/layout/Icon';
import { LineChart } from '../components/charts/LineChart';
import { ColumnChart, HBarList, SplitBar } from '../components/charts/BarCharts';
import { SERIES } from '../components/charts/useWidth';
import { type User, ROLE_LABEL } from '../types';

/** spec: FR-6.6 / FR-6.7 — statistics & reports. */

const dur = (s: number | null | undefined) => {
  if (s === null || s === undefined) return '—';
  if (s < 60) return `${s} giây`;
  const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60);
  return h ? `${h} giờ ${m} phút` : `${m} phút`;
};
const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const vnToday = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
const roleLabel = (r: string) => ROLE_LABEL[r] ?? r;

function Kpi({ icon, value, label, sub, tone = 'blue' }: { icon: string; value: React.ReactNode; label: string; sub?: string; tone?: string }) {
  return (
    <div className="kpi2">
      <span className={`kpi2-ic ${tone}`}><Icon name={icon} size={20} /></span>
      <div><div className="kpi2-v">{value}</div><div className="kpi2-l">{label}</div>{sub && <div className="kpi2-s">{sub}</div>}</div>
    </div>
  );
}

function Panel({ title, sub, children, right }: { title: string; sub?: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <section className="panel">
      <div className="panel-head"><div><h3>{title}</h3>{sub && <span className="muted small">{sub}</span>}</div>{right}</div>
      {children}
    </section>
  );
}

function Person({ id, name, role }: { id?: string; name: string; role?: string }) {
  return <span className="person"><StaffAvatar id={id} name={name} size={30} /><span><b>{name}</b>{role && <em>{roleLabel(role)}</em>}</span></span>;
}

// ---------- shared filter bar (tabs 2–4) ----------
type Filter = { from: string; to: string; agentId: string };
const defaultFilter = (): Filter => ({ from: `${vnToday().slice(0, 8)}01`, to: vnToday(), agentId: '' });

function Filters({ f, setF, users }: { f: Filter; setF: (f: Filter) => void; users: User[] }) {
  return (
    <div className="panel filters-bar">
      <label>Từ ngày<input type="date" value={f.from} max={f.to} onChange={(e) => setF({ ...f, from: e.target.value })} /></label>
      <label>Đến ngày<input type="date" value={f.to} min={f.from} onChange={(e) => setF({ ...f, to: e.target.value })} /></label>
      <label>Nhân viên
        <select value={f.agentId} onChange={(e) => setF({ ...f, agentId: e.target.value })}>
          <option value="">Tất cả nhân viên</option>
          {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </select>
      </label>
      <button className="btn" onClick={() => setF(defaultFilter())}>↺ Đặt lại</button>
    </div>
  );
}
const qs = (f: Filter) => `from=${f.from}&to=${f.to}${f.agentId ? `&agentId=${f.agentId}` : ''}`;

// ---------- tab 1: overview by period ----------
type Report = {
  totals: { conversations: number; newCustomers: number; leads: number; closed: number; needsAttention: number; queued: number; waiting: number; avgFirstResponseSec: number | null };
  trend: { label: string; conversations: number; leads: number; closed: number }[];
  byStatus: { OPEN: number; QUEUED: number; DONE: number; OTHER: number };
  bySource: { ads: number; organic: number };
  topLabels: { id: string; name: string; color: string; count: number }[];
  unlabeled: number;
  team: { id: string; name: string; status: string; open: number; max: number; conversations: number; closed: number; leads: number; avgFirstResponseSec: number | null; score: number }[];
};
const PERIODS = [['day', 'Ngày'], ['week', 'Tuần'], ['month', 'Tháng'], ['year', 'Năm']] as const;
const PERIOD_TEXT: Record<string, string> = { day: 'Hôm nay', week: 'Tuần này', month: 'Tháng này', year: 'Năm nay' };

function Overview() {
  const [period, setPeriod] = useState<string>('month');
  const [d, setD] = useState<Report | null>(null);
  useEffect(() => { setD(null); api<Report>(`/stats/report?period=${period}`).then(setD); }, [period]);
  return (
    <>
      <div className="report-bar">
        <span className="muted">Phân tích hoạt động Fanpage — <b className="accent">{PERIOD_TEXT[period]}</b></span>
        <div className="seg">{PERIODS.map(([k, l]) => <button key={k} className={period === k ? 'on' : ''} onClick={() => setPeriod(k)}>{l}</button>)}</div>
      </div>
      {!d ? <div className="muted pad">Đang tải…</div> : (
        <>
          <div className="kpi2-grid">
            <Kpi icon="chat" value={d.totals.conversations} label="Hội thoại mới" />
            <Kpi icon="leads" value={d.totals.newCustomers} label="Khách hàng mới" tone="orange" />
            <Kpi icon="check" value={d.totals.leads} label="Khách tiềm năng" tone="green" />
            <Kpi icon="alert" value={d.totals.needsAttention} label="Cần xử lý" sub={`${d.totals.queued} chờ giao · ${d.totals.waiting} chờ trả lời`} tone="red" />
            <Kpi icon="chart" value={d.totals.closed} label="Đã xong" tone="violet" />
            <Kpi icon="clock" value={dur(d.totals.avgFirstResponseSec)} label="Phản hồi đầu TB" tone="aqua" />
          </div>
          <div className="grid-2">
            <Panel title="Xu hướng" sub={PERIOD_TEXT[period]}>
              <LineChart data={d.trend} series={[
                { key: 'conversations', label: 'Hội thoại mới', color: SERIES[0] },
                { key: 'leads', label: 'Khách tiềm năng', color: SERIES[1] },
                { key: 'closed', label: 'Đã xong', color: SERIES[2] },
              ]} />
            </Panel>
            <Panel title="Phân loại hội thoại" sub="Hội thoại mới trong kỳ">
              <h4 className="split-title">Theo trạng thái</h4>
              <SplitBar parts={[
                { label: 'Đang xử lý', value: d.byStatus.OPEN, color: SERIES[0] },
                { label: 'Chờ giao', value: d.byStatus.QUEUED, color: SERIES[1] },
                { label: 'Đã xong', value: d.byStatus.DONE, color: SERIES[2] },
                { label: 'Spam / lưu trữ', value: d.byStatus.OTHER, color: SERIES[3] },
              ]} />
              <h4 className="split-title">Theo nguồn</h4>
              <SplitBar parts={[
                { label: 'Từ quảng cáo', value: d.bySource.ads, color: SERIES[0] },
                { label: 'Tự nhiên', value: d.bySource.organic, color: SERIES[1] },
              ]} />
            </Panel>
          </div>
          <Panel title="Nhãn được gắn nhiều nhất" sub={d.unlabeled ? `${d.unlabeled} hội thoại chưa gắn nhãn` : undefined}>
            <HBarList rows={d.topLabels.map((l) => ({ label: l.name, value: l.count, dot: l.color }))} />
          </Panel>
          <Panel title="Nhân viên trong kỳ">
            <div className="tbl-wrap"><table className="table">
              <thead><tr><th>Nhân viên</th><th>Trạng thái</th><th>Hội thoại phụ trách</th><th>Đã xong</th><th>Khách tiềm năng</th><th>Phản hồi đầu TB</th><th>Điểm</th></tr></thead>
              <tbody>{d.team.map((a) => (
                <tr key={a.id}>
                  <td><Person id={a.id} name={a.name} /></td>
                  <td className="nowrap"><span className="dot" style={{ background: STATUS_COLOR[a.status] }} /> {STATUS_LABEL[a.status]} · {a.open}/{a.max}</td>
                  <td><b>{a.conversations}</b></td><td>{a.closed}</td><td>{a.leads}</td><td>{dur(a.avgFirstResponseSec)}</td><td>{a.score}</td>
                </tr>
              ))}</tbody>
            </table></div>
          </Panel>
        </>
      )}
    </>
  );
}

// ---------- tab 2: agent performance ----------
type AgentsReport = {
  totals: { messages: number; assigned: number; resolved: number; activeAgents: number };
  agents: { id: string; name: string; role: string; messages: number; assigned: number; resolved: number; resolveRate: number | null; avgReplySeconds: number | null }[];
  days: { day: string; counts: Record<string, number> }[];
};

function AgentsTab({ f, users }: { f: Filter; users: User[] }) {
  const [d, setD] = useState<AgentsReport | null>(null);
  useEffect(() => { setD(null); api<AgentsReport>(`/stats/agents?${qs(f)}`).then(setD).catch(() => setD(null)); }, [f.from, f.to, f.agentId]);
  if (!d) return <div className="muted pad">Đang tải…</div>;
  const cols = d.agents;
  const total = (id: string) => d.days.reduce((s, r) => s + (r.counts[id] ?? 0), 0);
  return (
    <>
      <div className="kpi2-grid four">
        <Kpi icon="chat" value={d.totals.messages} label="Tin nhắn nhân viên" tone="orange" />
        <Kpi icon="users" value={d.totals.assigned} label="Hội thoại được giao" />
        <Kpi icon="check" value={d.totals.resolved} label="Đã giải quyết" tone="green" />
        <Kpi icon="users" value={d.totals.activeAgents} label="Nhân viên hoạt động" tone="violet" />
      </div>
      <Panel title="Tin nhắn theo nhân viên" sub="Số tin nhân viên gửi cho khách">
        <HBarList rows={cols.map((a) => ({ label: a.name, value: a.messages }))} />
      </Panel>
      <Panel title="Bảng hiệu suất chi tiết">
        <div className="tbl-wrap"><table className="table perf">
          <thead><tr><th>Nhân viên</th><th>Tin nhắn</th><th>Được giao</th><th>Đã giải quyết</th><th>Tỷ lệ xử lý</th><th>Phản hồi TB</th></tr></thead>
          <tbody>{cols.length ? cols.map((a) => (
            <tr key={a.id}>
              <td><Person id={a.id} name={a.name} role={a.role} /></td>
              <td><b>{a.messages}</b></td><td>{a.assigned}</td><td>{a.resolved}</td>
              <td>{a.resolveRate === null ? '—' : <span className={`rate ${a.resolveRate >= 50 ? 'good' : ''}`}>{a.resolveRate}%</span>}</td>
              <td>{dur(a.avgReplySeconds)}</td>
            </tr>
          )) : <tr><td colSpan={6} className="muted">Chưa có hoạt động trong khoảng này</td></tr>}</tbody>
        </table></div>
      </Panel>
      <Panel title="Chi tiết theo ngày × nhân viên" sub="Số tin nhắn nhân viên gửi mỗi ngày">
        <div className="tbl-wrap"><table className="table matrix">
          <thead><tr><th>Ngày</th>{cols.map((a) => <th key={a.id}>{a.name}</th>)}</tr></thead>
          <tbody>
            {d.days.map((r) => <tr key={r.day}><td>{ddmm(r.day)}</td>{cols.map((a) => <td key={a.id}>{r.counts[a.id] || ''}</td>)}</tr>)}
            {!d.days.length && <tr><td colSpan={cols.length + 1} className="muted">Chưa có tin nhắn</td></tr>}
          </tbody>
          {!!d.days.length && <tfoot><tr><th>Tổng cộng</th>{cols.map((a) => <th key={a.id}>{total(a.id)}</th>)}</tr></tfoot>}
        </table></div>
      </Panel>
    </>
  );
}

// ---------- tab 3: customers with phone per day ----------
type PhonesReport = { total: number; activeDays: number; avgPerDay: number; days: { day: string; count: number }[] };

function PhonesTab({ f }: { f: Filter }) {
  const [d, setD] = useState<PhonesReport | null>(null);
  useEffect(() => { setD(null); api<PhonesReport>(`/stats/phones?${qs(f)}`).then(setD).catch(() => setD(null)); }, [f.from, f.to, f.agentId]);
  if (!d) return <div className="muted pad">Đang tải…</div>;
  return (
    <>
      <div className="kpi2-grid three">
        <Kpi icon="leads" value={d.total} label="Tổng khách có SĐT" tone="orange" />
        <Kpi icon="clock" value={d.activeDays} label="Số ngày có phát sinh" />
        <Kpi icon="chart" value={d.avgPerDay} label="Trung bình mỗi ngày" tone="violet" />
      </div>
      <Panel title="Khách có SĐT theo ngày" sub="Lần đầu khách để lại số điện thoại trong hội thoại">
        <ColumnChart data={d.days.map((x) => ({ label: ddmm(x.day), value: x.count }))} label="khách có SĐT" color={SERIES[1]} />
        <details className="table-view"><summary>Xem dạng bảng</summary>
          <table className="table"><thead><tr><th>Ngày</th><th>Khách có SĐT</th></tr></thead>
            <tbody>{d.days.filter((x) => x.count).map((x) => <tr key={x.day}><td>{ddmm(x.day)}</td><td>{x.count}</td></tr>)}</tbody></table>
        </details>
      </Panel>
    </>
  );
}

// ---------- tab 4: online time ----------
type OnlineReport = { agents: { id: string; name: string; role: string; onlineSeconds: number; activeDays: number; avgPerDaySeconds: number; peakHour: number | null; hours: number[] }[] };

function OnlineTab({ f }: { f: Filter }) {
  const [d, setD] = useState<OnlineReport | null>(null);
  useEffect(() => { setD(null); api<OnlineReport>(`/stats/online?${qs(f)}`).then(setD).catch(() => setD(null)); }, [f.from, f.to, f.agentId]);
  if (!d) return <div className="muted pad">Đang tải…</div>;
  return (
    <Panel title="Thời lượng online theo nhân viên" sub="Tính khi đang mở web ở trạng thái Đang có mặt hoặc Bận (lấy mẫu mỗi phút)">
      <div className="tbl-wrap"><table className="table perf">
        <thead><tr><th>Nhân viên</th><th>Tổng online</th><th>Số ngày hoạt động</th><th>TB mỗi ngày</th><th>Khung giờ chính</th></tr></thead>
        <tbody>{d.agents.length ? d.agents.map((a) => (
          <tr key={a.id}>
            <td><Person id={a.id} name={a.name} role={a.role} /></td>
            <td><b>{dur(a.onlineSeconds)}</b></td><td>{a.activeDays}</td><td>{dur(a.avgPerDaySeconds)}</td>
            <td>{a.peakHour === null ? '—' : <span className="rate warm">{String(a.peakHour).padStart(2, '0')}h</span>}</td>
          </tr>
        )) : <tr><td colSpan={5} className="muted">Chưa có dữ liệu online trong khoảng này</td></tr>}</tbody>
      </table></div>
    </Panel>
  );
}

// ---------- page ----------
const TABS = [
  ['overview', 'Tổng quan', 'chart'],
  ['agents', 'Hiệu suất nhân viên', 'users'],
  ['phones', 'Khách có SĐT', 'leads'],
  ['online', 'Thời lượng online', 'clock'],
] as const;

export default function ReportsPage() {
  const [sp, setSp] = useSearchParams();
  const tab = TABS.some(([k]) => k === sp.get('tab')) ? sp.get('tab')! : 'overview';
  const [f, setF] = useState<Filter>(defaultFilter);
  const [users, setUsers] = useState<User[]>([]);
  useEffect(() => { api<User[]>('/users').then(setUsers).catch(() => undefined); }, []);
  return (
    <div className="reports">
      <div className="report-tabs">
        {TABS.map(([k, l, ic]) => (
          <button key={k} className={tab === k ? 'on' : ''} onClick={() => setSp({ tab: k })}><Icon name={ic} size={16} /> {l}</button>
        ))}
      </div>
      {tab === 'overview' && <Overview />}
      {tab !== 'overview' && <Filters f={f} setF={setF} users={users} />}
      {tab === 'agents' && <AgentsTab f={f} users={users} />}
      {tab === 'phones' && <PhonesTab f={f} />}
      {tab === 'online' && <OnlineTab f={f} />}
    </div>
  );
}
