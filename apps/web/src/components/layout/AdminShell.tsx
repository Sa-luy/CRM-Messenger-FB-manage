import { useEffect, useState } from 'react';
import { StaffAvatar } from '../StaffAvatar';
import { NavLink, useLocation } from 'react-router-dom';
import { useStore } from '../../store/store';
import { STATUS_COLOR, STATUS_LABEL } from '../../util';
import { Icon } from './Icon';
import { AlertBell } from '../AlertCenter';
import { type AgentStatus, type User, inboxBadge, isAdmin, isSuper, ROLE_LABEL } from '../../types';
import { type Prefs, usePrefs } from '../../prefs/prefs';

/** spec: FR-6.5 — left-sidebar layout for admin pages (the inbox keeps its own layout). */
export interface MenuItem { to: string; label: string; icon: string; admin?: boolean; superOnly?: boolean }
const ITEMS: MenuItem[] = [
  { to: '/dashboard', label: 'Tổng quan', icon: 'grid', admin: true },
  { to: '/inbox', label: 'Hội thoại', icon: 'chat' },
  { to: '/team-chat', label: 'Chat nội bộ', icon: 'message' }, // FR-6.15 — every role
  { to: '/reports', label: 'Thống kê', icon: 'chart', admin: true },
  { to: '/leads', label: 'Khách tiềm năng', icon: 'leads' },
  { to: '/rating', label: 'Chấm điểm', icon: 'star' },
  { to: '/replies', label: 'Tin nhắn mẫu', icon: 'zap' },
  { to: '/admin/agents', label: 'Nhân viên', icon: 'users', admin: true },
  { to: '/admin/pages', label: 'Fanpage & Zalo', icon: 'page', admin: true, superOnly: true }, // FR-6.12
  { to: '/admin/labels', label: 'Nhãn', icon: 'tag', admin: true },
  { to: '/admin/settings', label: 'Cài đặt hệ thống', icon: 'settings', admin: true },
  { to: '/profile', label: 'Hồ sơ cá nhân', icon: 'user' },
  { to: '/settings', label: 'Cài đặt', icon: 'sliders' }, // FR-6.13 — every role
];

/** FR-6.13 — the personal settings item can't be hidden (it's how to bring the others back). */
export const MENU_LOCKED = '/settings';

/** Items this user may see (role check first, FR-6.12), in the user's own order; hidden ones dropped unless `withHidden`. */
export function menuFor(me: User | null, prefs: Pick<Prefs, 'menuOrder' | 'menuHidden'>, withHidden = false): MenuItem[] {
  const allowed = ITEMS.filter((i) => (!i.admin || isAdmin(me)) && (!i.superOnly || isSuper(me)));
  const rank = (to: string) => { const i = prefs.menuOrder.indexOf(to); return i < 0 ? 1000 + ITEMS.findIndex((x) => x.to === to) : i; };
  const sorted = [...allowed].sort((a, b) => rank(a.to) - rank(b.to));
  return withHidden ? sorted : sorted.filter((i) => i.to === MENU_LOCKED || !prefs.menuHidden.includes(i.to));
}

/** Company logo: drop a file at apps/web/public/logo.png (served as /logo.png); falls back to the icon + name. */
let logoKnown: boolean | null = null;
function useLogo() {
  const [ok, setOk] = useState(logoKnown ?? false);
  useEffect(() => {
    if (logoKnown !== null) return;
    const img = new Image();
    img.onload = () => { logoKnown = img.naturalWidth > 1; setOk(logoKnown); };
    img.onerror = () => { logoKnown = false; };
    img.src = '/logo.png';
  }, []);
  return ok;
}

/** The left menu, shared by admin pages and the inbox's slide-out drawer (FR-6.5). */
export function SideNav({ onClose }: { onClose: () => void }) {
  const { me, logout, counts, staffUnread } = useStore();
  const logoOk = useLogo();
  const prefs = usePrefs((s) => s.prefs);
  const items = menuFor(me, prefs);
  return (
      <aside className="sidebar">
        <div className="sb-brand">
          {logoOk
            ? <img className="sb-logo-img" src="/logo.png" alt="Logo" />
            : <><span className="sb-logo"><Icon name="sun" size={22} /></span><div><b>Hộp thư Fanpage</b><span>Quản trị</span></div></>}
          <button className="icon-btn sb-close" onClick={onClose} aria-label="Đóng menu"><Icon name="close" /></button>
        </div>
        <nav className="sb-nav">
          {items.map((i) => (
            <NavLink key={i.to} to={i.to} onClick={onClose}>
              <Icon name={i.icon} /> <span>{i.label}</span>
              {i.to === '/inbox' && !!inboxBadge(counts) && <b className="badge">{inboxBadge(counts) > 9 ? '9+' : inboxBadge(counts)}</b>}
              {i.to === '/team-chat' && !!staffUnread && <b className="badge">{staffUnread > 9 ? '9+' : staffUnread}</b>}
            </NavLink>
          ))}
        </nav>
        <div className="sb-foot">
          <div className="sb-me">
            <StaffAvatar id={me?.id} name={me?.name} size={34} />
            <div><b>{me?.name}</b><span>{ROLE_LABEL[me?.role ?? 'AGENT']}</span></div>
          </div>
          <button className="sb-logout" onClick={logout}><Icon name="logout" /> Đăng xuất</button>
        </div>
      </aside>
  );
}

export default function AdminShell({ title, children }: { title?: string; children: React.ReactNode }) {
  const { myStatus, setStatus } = useStore();
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => setOpen(false), [loc.pathname]);

  return (
    <div className={`admin ${open ? 'drawer-open' : ''}`}>
      <SideNav onClose={() => setOpen(false)} />
      <div className="sb-backdrop" onClick={() => setOpen(false)} />
      <div className="admin-main">
        <header className="admin-top">
          <button className="icon-btn sb-burger" onClick={() => setOpen(true)} aria-label="Mở menu"><Icon name="menu" size={22} /></button>
          <h1 className="admin-title">{title}</h1>
          <AlertBell />
          <label className="status-select">
            <span className="dot" style={{ background: STATUS_COLOR[myStatus] }} />
            <select value={myStatus === 'OFFLINE' ? 'ONLINE' : myStatus} onChange={(e) => setStatus(e.target.value as AgentStatus)}>
              {(['ONLINE', 'BUSY', 'AWAY'] as const).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
            </select>
          </label>
        </header>
        <main className="admin-content">{children}</main>
      </div>
    </div>
  );
}
