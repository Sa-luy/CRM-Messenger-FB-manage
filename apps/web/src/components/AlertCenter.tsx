import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useStore } from '../store/store';
import type { AppAlert } from '../types';

const ICON: Record<AppAlert['kind'], string> = { QUEUE: '📥', BACKLOG: '⏳', WAIT: '⏰', REPORT: '📊' };
const ago = (iso: string) => {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  return m < 1 ? 'vừa xong' : m < 60 ? `${m} phút trước` : m < 1440 ? `${Math.round(m / 60)} giờ trước` : new Date(iso).toLocaleDateString('vi-VN');
};
/** Clock time of an alert ("14:05", or "06/12 14:05" when not today) — it stays right while the alert sits on screen. */
const clock = (iso: string) => {
  const d = new Date(iso);
  const hm = d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? hm : `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')} ${hm}`;
};

function useOpenAlert() {
  const nav = useNavigate();
  return (a: AppAlert) => {
    if (a.conversationId) nav(`/inbox/${a.conversationId}`);
    else if (a.kind === 'REPORT') nav('/rating?tab=daily');
    else if (a.kind === 'QUEUE') nav('/inbox');
  };
}

/** FR-4.16 — bell with the urgent alerts of the last days. */
export function AlertBell() {
  const { alerts, readAlerts } = useStore();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const go = useOpenAlert();
  const unread = alerts.filter((a) => !a.readAt).length;
  useEffect(() => {
    const close = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);
  return (
    <div className="alert-bell" ref={ref}>
      <button className={`icon-btn bell ${unread ? 'has' : ''}`} onClick={() => { setOpen(!open); if (!open && unread) readAlerts(); }} title="Cảnh báo">
        🔔{unread ? <b className="badge">{unread > 9 ? '9+' : unread}</b> : null}
      </button>
      {open && (
        <div className="alert-menu">
          <div className="alert-head">Cảnh báo gấp</div>
          {alerts.length ? alerts.map((a) => (
            <button key={a.id} className={`alert-item k-${a.kind} ${a.readAt ? '' : 'unread'}`} onClick={() => { setOpen(false); go(a); }}>
              <span className="ic">{ICON[a.kind]}</span>
              <span><b>{a.title}</b><small>{a.body}</small><i>{clock(a.createdAt)} · {ago(a.createdAt)}</i></span>
            </button>
          )) : <p className="muted small" style={{ padding: 12 }}>Chưa có cảnh báo.</p>}
        </div>
      )}
    </div>
  );
}

/** Pop-ups for alerts that just arrived: at most 3, closed by hand or after 3 minutes; all alerts stay in the bell. */
export function AlertToasts() {
  const { toasts, dismissToast } = useStore();
  const go = useOpenAlert();
  if (!toasts.length) return null;
  return (
    <div className="alert-toasts">
      {toasts.map((a) => (
        <div key={a.id} className={`alert-toast k-${a.kind}`}>
          <button className="x" onClick={() => dismissToast(a.id)} aria-label="Đóng">×</button>
          <div className="t" onClick={() => { dismissToast(a.id); go(a); }}>
            <b>{ICON[a.kind]} {a.title}</b>
            <span>{a.body}</span>
            <time className="when" dateTime={a.createdAt} title={new Date(a.createdAt).toLocaleString('vi-VN')}>{clock(a.createdAt)}</time>
          </div>
        </div>
      ))}
    </div>
  );
}
