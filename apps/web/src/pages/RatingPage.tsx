import { isAdmin } from '../types';
import { StaffName } from '../components/StaffAvatar';
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import { useStore } from '../store/store';

type Kind = 'AUTO' | 'MANUAL';
interface Criterion { id: string; name: string; description: string | null; kind: Kind; metric: string | null; maxPoints: number; target: number | null; floor: number | null; sort: number; active: boolean }
type Metrics = Record<string, { label: string; unit: string; lowerIsBetter?: boolean }>;
interface Cell { value?: number | null; points: number | null; note?: string | null }
interface Row { userId: string; name: string; cells: Record<string, Cell>; total: number; percent: number; grade: string; rank: number; missingManual: number }
interface Board { month: string; maxTotal: number; criteria: Criterion[]; metrics: Metrics; rows: Row[] }

const thisMonth = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 7);
const GRADE_CLASS: Record<string, string> = { 'Xuất sắc': 'sent', 'Tốt': 'sent', 'Đạt': 'pending', 'Cần cải thiện': 'failed' };
const fmt = (v: number | null | undefined, unit: string) => {
  if (v === null || v === undefined) return '—';
  if (unit === 'giây') return v >= 60 ? `${Math.floor(v / 60)}p${String(v % 60).padStart(2, '0')}` : `${v}s`;
  return `${v} ${unit}`;
};

/** spec: FR-6.8 — "Chấm điểm nhân viên": monthly board + admin-defined criteria (auto-measured and manager-given). */
export default function RatingPage() {
  const admin = useStore((s) => isAdmin(s.me));
  const [params] = useSearchParams();
  const [tab, setTab] = useState<'board' | 'criteria' | 'daily'>(params.get('tab') === 'daily' ? 'daily' : 'board');
  useEffect(() => { if (params.get('tab') === 'daily') setTab('daily'); }, [params]);
  return (
    <div className="rating">
      <div className="tabs-row">
        <button className={`tab-btn ${tab === 'board' ? 'active' : ''}`} onClick={() => setTab('board')}>Bảng điểm</button>
        <button className={`tab-btn ${tab === 'daily' ? 'active' : ''}`} onClick={() => setTab('daily')}>Báo cáo ngày</button>
        {admin && <button className={`tab-btn ${tab === 'criteria' ? 'active' : ''}`} onClick={() => setTab('criteria')}>Tiêu chí chấm điểm</button>}
      </div>
      {tab === 'board' ? <BoardView admin={admin} /> : tab === 'daily' ? <DailyView admin={admin} /> : <CriteriaView />}
    </div>
  );
}

function BoardView({ admin }: { admin: boolean }) {
  const [month, setMonth] = useState(thisMonth());
  const [b, setB] = useState<Board | null>(null);
  const [err, setErr] = useState('');
  const load = () => api<Board>(`/rating/board?month=${month}`).then(setB).catch((x) => setErr(x.message));
  useEffect(() => { setB(null); load(); }, [month]);

  async function setManual(userId: string, c: Criterion, raw: string, note?: string | null) {
    setErr('');
    const points = raw.trim() === '' ? null : Number(raw.replace(',', '.'));
    if (points !== null && (!Number.isFinite(points) || points < 0 || points > c.maxPoints)) return setErr(`${c.name}: điểm từ 0 đến ${c.maxPoints}`);
    try { await api('/rating/manual', { method: 'PUT', json: { month, userId, criterionId: c.id, points, note: note ?? undefined } }); load(); }
    catch (x: any) { setErr(x.message); }
  }
  function exportCsv() {
    if (!b) return;
    const head = ['Hạng', 'Nhân viên', ...b.criteria.map((c) => `${c.name} (/${c.maxPoints})`), `Tổng (/${b.maxTotal})`, '%', 'Xếp loại'];
    const lines = b.rows.map((r) => [r.rank, r.name, ...b.criteria.map((c) => r.cells[c.id]?.points ?? ''), r.total, r.percent, r.grade]);
    const csv = [head, ...lines].map((l) => l.map((x) => `"${String(x).replace(/"/g, '""')}"`).join(',')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
    a.download = `cham-diem-${month}.csv`; a.click();
  }

  return (
    <div className="panel">
      <div className="row gap wrap rating-bar">
        <label className="row gap">Tháng <input type="month" value={month} max={thisMonth()} onChange={(e) => e.target.value && setMonth(e.target.value)} /></label>
        {b && <span className="muted small">Thang điểm {b.maxTotal} · {b.criteria.filter((c) => c.kind === 'AUTO').length} tiêu chí tự đo, {b.criteria.filter((c) => c.kind === 'MANUAL').length} tiêu chí quản lý chấm</span>}
        <span className="grow" />
        {admin && b && <button className="btn" onClick={exportCsv}>Tải file Excel (CSV)</button>}
      </div>
      {err && <div className="error">{err}</div>}
      {!b ? <div className="muted">Đang tải…</div> : !b.rows.length ? <div className="muted">Chưa có nhân viên để chấm điểm.</div> : (
        <div className="table-wrap">
          <table className="table rating-table">
            <thead>
              <tr>
                <th>Hạng</th><th>Nhân viên</th>
                {b.criteria.map((c) => (
                  <th key={c.id} title={c.description ?? ''}>
                    {c.name}{admin && <div className="muted small">{c.kind === 'AUTO' ? 'Tự đo' : 'Quản lý chấm'} · /{c.maxPoints}</div>}{/* staff don't see how each criterion is scored */}
                  </th>
                ))}
                <th>Tổng /{b.maxTotal}</th><th>Xếp loại</th>
              </tr>
            </thead>
            <tbody>
              {b.rows.map((r) => (
                <tr key={r.userId}>
                  <td><b>#{r.rank}</b></td>
                  <td className="nowrap"><StaffName id={r.userId} name={r.name} size={24} bold />{r.missingManual > 0 && admin && <div className="small warn-text">Chưa chấm {r.missingManual} mục</div>}</td>
                  {b.criteria.map((c) => {
                    const cell = r.cells[c.id];
                    if (c.kind === 'AUTO') {
                      const m = b.metrics[c.metric ?? ''];
                      return <td key={c.id} title={`${m?.label ?? ''}: ${fmt(cell?.value, m?.unit ?? '')}`}><b>{cell?.points ?? 0}</b><div className="muted small">{fmt(cell?.value, m?.unit ?? '')}</div></td>;
                    }
                    return (
                      <td key={c.id}>
                        {admin ? (
                          <div className="manual-cell">
                            <input key={`${month}-${cell?.points}`} type="number" min={0} max={c.maxPoints} step={0.5} placeholder="—"
                              defaultValue={cell?.points ?? ''} onBlur={(e) => e.target.value !== String(cell?.points ?? '') && setManual(r.userId, c, e.target.value, cell?.note)} />
                            <button className="link small" title={cell?.note || 'Thêm nhận xét'}
                              onClick={() => { const n = prompt(`Nhận xét "${c.name}" cho ${r.name}`, cell?.note ?? ''); if (n !== null) setManual(r.userId, c, String(cell?.points ?? ''), n); }}>
                              {cell?.note ? '📝' : '+ NX'}
                            </button>
                          </div>
                        ) : <><b>{cell?.points ?? '—'}</b>{cell?.note && <div className="muted small">{cell.note}</div>}</>}
                      </td>
                    );
                  })}
                  <td><b>{r.total}</b> <span className="muted small">({r.percent}%)</span>
                    <div className="score-bar"><span style={{ width: `${Math.min(100, r.percent)}%` }} /></div></td>
                  <td><span className={`pill ${GRADE_CLASS[r.grade] ?? ''}`}>{r.grade}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="muted small">Xếp loại: ≥ 90% Xuất sắc · ≥ 75% Tốt · ≥ 60% Đạt · dưới 60% Cần cải thiện. Điểm tự đo cập nhật liên tục trong tháng; điểm quản lý chấm nhập trực tiếp vào ô (để trống = chưa chấm).</div>
    </div>
  );
}

function CriteriaView() {
  const [list, setList] = useState<Criterion[]>([]);
  const [metrics, setMetrics] = useState<Metrics>({});
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const load = () => api<Criterion[]>('/rating/criteria').then(setList);
  useEffect(() => { load(); api<Metrics>('/rating/metrics').then(setMetrics); }, []);
  const total = useMemo(() => list.filter((c) => c.active).reduce((s, c) => s + Number(c.maxPoints || 0), 0), [list]);
  const set = (id: string, patch: Partial<Criterion>) => setList(list.map((c) => (c.id === id ? { ...c, ...patch } : c)));

  async function save(c: Criterion) {
    setErr(''); setMsg('');
    const body = { name: c.name, description: c.description ?? '', kind: c.kind, maxPoints: Number(c.maxPoints), active: c.active,
      ...(c.kind === 'AUTO' ? { metric: c.metric ?? undefined, target: Number(c.target), floor: Number(c.floor ?? 0) } : {}) };
    try {
      if (c.id.startsWith('new-')) await api('/rating/criteria', { method: 'POST', json: body });
      else await api(`/rating/criteria/${c.id}`, { method: 'PATCH', json: body });
      setMsg(`Đã lưu "${c.name}" ✓`); load();
    } catch (x: any) { setErr(x.message); }
  }
  async function remove(c: Criterion) {
    if (c.id.startsWith('new-')) return setList(list.filter((x) => x.id !== c.id));
    if (!confirm(`Xoá tiêu chí "${c.name}"? Điểm đã chấm của tiêu chí này cũng bị xoá. (Muốn giữ lịch sử thì bỏ tích "Đang dùng".)`)) return;
    await api(`/rating/criteria/${c.id}`, { method: 'DELETE' }); load();
  }
  const add = (kind: Kind) => setList([...list, {
    id: `new-${Date.now()}`, name: '', description: '', kind, maxPoints: 10, sort: list.length, active: true,
    metric: kind === 'AUTO' ? 'phones' : null, target: kind === 'AUTO' ? 10 : null, floor: kind === 'AUTO' ? 0 : null,
  }]);
  const onMetric = (c: Criterion, metric: string) => {
    const lower = metrics[metric]?.lowerIsBetter;
    set(c.id, { metric, target: lower ? 60 : c.target ?? 10, floor: lower ? 1800 : 0 });
  };

  return (
    <div className="panel">
      <div className="muted small">
        <b>Tự đo</b>: hệ thống tự tính từ dữ liệu, điểm tăng dần từ “Mức 0 điểm” đến “Mức điểm tối đa” (với thời gian trả lời: mức tối đa nhỏ hơn mức 0 điểm vì càng nhanh càng tốt).
        {' '}<b>Quản lý chấm</b>: quản lý nhập điểm hằng tháng ở Bảng điểm.
      </div>
      <div className={`small ${total === 100 ? 'ok-text' : 'warn-text'}`}>Tổng thang điểm các tiêu chí đang dùng: <b>{total}</b>{total !== 100 && ' (gợi ý để tổng = 100 cho dễ đọc)'}</div>
      {err && <div className="error">{err}</div>}{msg && <div className="small ok-text">{msg}</div>}
      <div className="table-wrap">
        <table className="table criteria-table">
          <thead><tr><th>Tên tiêu chí</th><th>Loại</th><th>Chỉ số đo</th><th>Điểm tối đa</th><th>Mức điểm tối đa</th><th>Mức 0 điểm</th><th>Mô tả</th><th>Đang dùng</th><th></th></tr></thead>
          <tbody>
            {list.map((c) => {
              const unit = metrics[c.metric ?? '']?.unit ?? '';
              return (
                <tr key={c.id}>
                  <td><input placeholder="VD: Doanh số chốt" value={c.name} onChange={(e) => set(c.id, { name: e.target.value })} /></td>
                  <td><select value={c.kind} onChange={(e) => set(c.id, e.target.value === 'AUTO'
                    ? { kind: 'AUTO', metric: c.metric ?? 'phones', target: c.target ?? 10, floor: c.floor ?? 0 } : { kind: 'MANUAL' })}>
                    <option value="AUTO">Tự đo</option><option value="MANUAL">Quản lý chấm</option></select></td>
                  <td>{c.kind === 'AUTO'
                    ? <select value={c.metric ?? ''} onChange={(e) => onMetric(c, e.target.value)}>{Object.entries(metrics).map(([k, m]) => <option key={k} value={k}>{m.label}</option>)}</select>
                    : <span className="muted small">—</span>}</td>
                  <td><input type="number" min={0.5} step={0.5} style={{ width: 70 }} value={c.maxPoints} onChange={(e) => set(c.id, { maxPoints: Number(e.target.value) })} /></td>
                  <td>{c.kind === 'AUTO' ? <span className="row gap nowrap"><input type="number" style={{ width: 80 }} value={c.target ?? ''} onChange={(e) => set(c.id, { target: Number(e.target.value) })} /><span className="muted small">{unit}</span></span> : '—'}</td>
                  <td>{c.kind === 'AUTO' ? <span className="row gap nowrap"><input type="number" style={{ width: 80 }} value={c.floor ?? 0} onChange={(e) => set(c.id, { floor: Number(e.target.value) })} /><span className="muted small">{unit}</span></span> : '—'}</td>
                  <td><input placeholder="Ghi chú cách chấm" value={c.description ?? ''} onChange={(e) => set(c.id, { description: e.target.value })} /></td>
                  <td><input type="checkbox" checked={c.active} onChange={(e) => set(c.id, { active: e.target.checked })} /></td>
                  <td className="nowrap"><button className="link" onClick={() => save(c)}>Lưu</button>{' '}<button className="link danger" onClick={() => remove(c)}>Xoá</button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="row gap"><button className="btn" onClick={() => add('AUTO')}>+ Tiêu chí tự đo</button><button className="btn" onClick={() => add('MANUAL')}>+ Tiêu chí quản lý chấm</button></div>
    </div>
  );
}

interface DailyRow {
  userId: string; name: string; received: number; target: number; sharePercent: number; shareNote: string;
  onlineSeconds: number; speed: string; speedWhy: string; late: number; aiFirst: number; unanswered: number;
  alerts: { wait: number; backlog: number };
  rating: { total: number; maxTotal: number; percent: number; grade: string; rank: number; lines: string[] };
}
interface Daily { day: string; modeName: string; waitMinutes: number; total: number; queuedNow: number; queueAlerts: number; summary: string; rows: DailyRow[]; savedAt?: string }
const today = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
const hm = (sec: number) => `${Math.floor(sec / 3600)}g${String(Math.floor((sec % 3600) / 60)).padStart(2, '0')}`;

/** spec: FR-6.10 — end-of-day fairness report: share vs target, reply speed, and why each criterion got its points. */
function DailyView({ admin }: { admin: boolean }) {
  const [day, setDay] = useState(today());
  const [d, setD] = useState<Daily | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  const load = (fresh = false) => {
    setErr('');
    api<Daily>(`/daily-report?day=${day}${fresh ? '&fresh=1' : ''}`).then(setD).catch((e) => { setD(null); setErr(e.message); });
  };
  useEffect(() => { load(); }, [day]);
  const send = async () => {
    setBusy('Đang gửi…');
    try { setD(await api<Daily>(`/daily-report/send?day=${day}`, { method: 'POST' })); setBusy('Đã gửi cho admin ✓'); } catch (e: any) { setBusy(`Lỗi: ${e.message}`); }
    setTimeout(() => setBusy(''), 3000);
  };
  return (
    <div>
      <div className="row gap" style={{ flexWrap: 'wrap', margin: '8px 0' }}>
        <label className="row gap">Ngày <input type="date" value={day} max={today()} onChange={(e) => setDay(e.target.value)} /></label>
        <button className="btn" onClick={() => load(true)}>Tính lại</button>
        {admin && <button className="btn primary" onClick={send}>Gửi báo cáo cho admin</button>}
        <span className="muted small">{busy || (d?.savedAt ? `Bản đã gửi lúc ${new Date(d.savedAt).toLocaleString('vi-VN')}` : d ? 'Số liệu tính đến hiện tại' : '')}</span>
      </div>
      {err && <p className="error">{err}</p>}
      {d && (
        <>
          <p><b>{d.modeName}</b> · {d.summary}{d.queueAlerts ? ` · ${d.queueAlerts} lần cảnh báo hàng đợi quá tải` : ''}</p>
          {!d.rows.length && <p className="muted">Không có sale nào làm việc trong ngày này.</p>}
          {d.rows.map((r) => (
            <div key={r.userId} className="report-sale">
              <h4>
                {r.name}
                <span className={`pill ${GRADE_CLASS[r.rating.grade] ?? ''}`}>{r.rating.percent}% · {r.rating.grade} · hạng {r.rating.rank}</span>
              </h4>
              <div className="small">
                <b>Nhận {r.received}/{r.target} khách</b> ({r.sharePercent}% phần chia) — {r.shareNote}<br />
                Online {hm(r.onlineSeconds)} · Trả lời: <b className={`speed-${r.speed.split(' ')[0]}`}>{r.speed}</b> — {r.speedWhy}
                {(r.alerts.wait || r.alerts.backlog) ? <><br />Bị nhắc gấp: {r.alerts.wait} lần khách chờ quá {d.waitMinutes} phút, {r.alerts.backlog} lần dồn quá nhiều khách</> : null}
              </div>
              <div className="small" style={{ marginTop: 6 }}><b>Điểm tháng {r.rating.total}/{r.rating.maxTotal} — vì sao:</b></div>
              <ul>{r.rating.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
            </div>
          ))}
        </>
      )}
    </div>
  );
}
