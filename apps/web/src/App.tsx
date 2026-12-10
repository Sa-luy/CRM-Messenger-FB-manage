import { useEffect, useState } from 'react';
import { StaffAvatar } from './components/StaffAvatar';
import { Navigate, NavLink, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { auth } from './api/client';
import { useStore } from './store/store';
import { requestNotifyPermission } from './notify';
import { STATUS_COLOR, STATUS_LABEL } from './util';
import LoginPage from './pages/LoginPage';
import InboxPage from './pages/InboxPage';
import LeadsPage from './pages/LeadsPage';
import DashboardPage from './pages/DashboardPage';
import AdminPage, { ADMIN_TABS, AdminTab } from './pages/AdminPage';
import ReportsPage from './pages/ReportsPage';
import ProfilePage from './pages/ProfilePage';
import RatingPage from './pages/RatingPage';
import QuickRepliesPage from './pages/QuickRepliesPage';
import SettingsPage from './pages/SettingsPage';
import TeamChatPage from './pages/TeamChatPage';
import { usePrefs } from './prefs/prefs';
import AdminShell, { SideNav } from './components/layout/AdminShell';
import { Icon } from './components/layout/Icon';
import { AlertBell, AlertToasts } from './components/AlertCenter';
import { type AgentStatus, inboxBadge, isAdmin, isSuper } from './types';

function Shell({ children }: { children: React.ReactNode }) {
  const { me, myStatus, setStatus, logout, counts, selectedId, staffUnread } = useStore();
  const path = useLocation().pathname;
  const inChat = !!selectedId && path.startsWith('/inbox');
  const [menu, setMenu] = useState(false);
  return (
    <div className={`shell ${inChat ? 'in-chat' : ''}`}>
      {/* spec: FR-6.5 — the full menu (Chấm điểm, Tin nhắn mẫu, Hồ sơ…) slides out from the inbox too */}
      <div className={`inbox-drawer ${menu ? 'open' : ''}`}>
        <SideNav onClose={() => setMenu(false)} />
        <div className="sb-backdrop" onClick={() => setMenu(false)} />
      </div>
      <header className="topbar">
        <button className="icon-btn inbox-burger" onClick={() => setMenu(true)} aria-label="Mở menu" title="Menu"><Icon name="menu" size={22} /></button>
        <div className="brand">
          <h1>Hộp thư</h1>
          <span>Trả lời tin nhắn, chia việc tự động và ghi nhận khách hàng tiềm năng.</span>
        </div>
        <nav className="nav">
          <NavLink to="/inbox">Hộp thư{inboxBadge(counts) ? <b className="badge">{inboxBadge(counts) > 9 ? '9+' : inboxBadge(counts)}</b> : null}</NavLink>
          <NavLink to="/team-chat">Chat nội bộ{staffUnread ? <b className="badge">{staffUnread > 9 ? '9+' : staffUnread}</b> : null}</NavLink>
          <NavLink to="/leads">Khách tiềm năng</NavLink>
          {isAdmin(me) && <NavLink to="/dashboard">Tổng quan</NavLink>}
          {isAdmin(me) && <NavLink to="/admin/agents">Quản trị</NavLink>}
        </nav>
        <div className="top-actions">
          <AlertBell />
          <label className="status-select">
            <span className="dot" style={{ background: STATUS_COLOR[myStatus] }} />
            <select value={myStatus === 'OFFLINE' ? 'ONLINE' : myStatus} onChange={(e) => setStatus(e.target.value as AgentStatus)}>
              {(['ONLINE', 'BUSY', 'AWAY'] as const).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
            </select>
          </label>
          <NavLink to="/profile" className="me" title="Hồ sơ cá nhân"><StaffAvatar id={me?.id} name={me?.name} size={24} /> {me?.name}</NavLink>
          <button className="btn ghost logout" onClick={logout} title="Đăng xuất"><span className="logout-ic">⎋</span><span className="logout-tx">Đăng xuất</span></button>
        </div>
      </header>
      <main className="content">{children}</main>
    </div>
  );
}

export default function App() {
  const { me, bootstrap } = useStore();
  const [ready, setReady] = useState(false);
  const loc = useLocation();

  useEffect(() => {
    if (!auth.token) { setReady(true); return; }
    bootstrap().catch(() => auth.set(null)).finally(() => setReady(true));
  }, [bootstrap]);

  // FR-6.13 — this account's personal settings (theme, menu, sounds…), then ask for notifications if wanted
  useEffect(() => {
    if (me?.id) usePrefs.getState().loadFor(me.id).then(requestNotifyPermission);
  }, [me?.id]);

  if (!ready) return <div className="center muted">Đang tải…</div>;
  if (!auth.token || !me) {
    return (
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="*" element={<Navigate to="/login" state={{ from: loc.pathname }} />} />
      </Routes>
    );
  }
  const admin = isAdmin(me);
  return (
    <>
    <AlertToasts />
    <Routes>
      {/* the chat inbox keeps its own top-bar layout */}
      <Route path="/inbox/:id?" element={<Shell><InboxPage /></Shell>} />
      {/* everything else lives in the left-sidebar admin layout (FR-6.5) */}
      <Route path="/leads" element={<AdminShell title="Khách hàng tiềm năng"><LeadsPage /></AdminShell>} />
      <Route path="/replies" element={<AdminShell title="Tin nhắn mẫu"><QuickRepliesPage /></AdminShell>} />
      <Route path="/admin/replies" element={<Navigate to="/replies" replace />} />
      <Route path="/rating" element={<AdminShell title="Chấm điểm nhân viên"><RatingPage /></AdminShell>} />
      <Route path="/profile" element={<AdminShell title="Hồ sơ cá nhân"><ProfilePage /></AdminShell>} />
      <Route path="/team-chat/:with?" element={<AdminShell title="Chat nội bộ"><TeamChatPage /></AdminShell>} />
      <Route path="/settings" element={<AdminShell title="Cài đặt"><SettingsPage /></AdminShell>} />
      {admin && <Route path="/dashboard" element={<AdminShell title="Tổng quan hôm nay"><DashboardPage /></AdminShell>} />}
      {admin && <Route path="/reports" element={<AdminShell title="Thống kê & Báo cáo"><ReportsPage /></AdminShell>} />}
      {admin && <Route path="/admin/:tab" element={<AdminSection />} />}
      {admin && <Route path="/admin" element={<Navigate to={`/admin/${new URLSearchParams(loc.search).get('tab') ?? 'agents'}${stripTab(loc.search)}`} replace />} />}
      <Route path="*" element={<Navigate to="/inbox" />} />
    </Routes>
    </>
  );
}

/** Old links (/admin?tab=pages&fb=…) keep working: move ?tab into the path, keep the rest. */
function stripTab(search: string) {
  const p = new URLSearchParams(search); p.delete('tab');
  const s = p.toString(); return s ? `?${s}` : '';
}

function AdminSection() {
  const { tab } = useParams();
  const me = useStore((s) => s.me);
  if (!tab || !(tab in ADMIN_TABS) || (tab === 'pages' && !isSuper(me))) return <Navigate to="/admin/agents" replace />; // FR-6.12
  return <AdminShell title={ADMIN_TABS[tab as AdminTab][0]}><AdminPage tab={tab as AdminTab} /></AdminShell>;
}
