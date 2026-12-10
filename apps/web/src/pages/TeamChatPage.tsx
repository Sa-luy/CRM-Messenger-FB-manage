import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api } from '../api/client';
import { getSocket } from '../api/socket';
import { useStore } from '../store/store';
import { usePrefs } from '../prefs/prefs';
import { StaffAvatar } from '../components/StaffAvatar';
import { AttachmentView } from '../components/inbox/MessageBubble';
import { isSendKey, keyHint } from '../components/inbox/Composer';
import { Icon } from '../components/layout/Icon';
import { ROLE_LABEL, type StaffChannelRow, type StaffMessage } from '../types';
import { STATUS_LABEL, timeShort } from '../util';

interface Overview { team: StaffChannelRow; staff: StaffChannelRow[]; totalUnread: number }

const withOf = (channel: string, meId: string) => (channel === 'team' ? 'team' : channel.split(':').slice(1).find((id) => id !== meId) ?? '');
const preview = (r: StaffChannelRow, meId: string) =>
  !r.last ? '' : `${r.last.senderId === meId ? 'Bạn: ' : ''}${r.last.text ?? (r.last.hasFiles ? '[Tệp đính kèm]' : '')}`;

/** spec: FR-6.15 — "Chat nội bộ": team channel + 1-1 chats between staff, who is online, realtime, history kept. */
export default function TeamChatPage() {
  const { with: withParam } = useParams();
  const nav = useNavigate();
  const me = useStore((s) => s.me)!;
  const users = useStore((s) => s.users);
  const setStaffOpen = useStore((s) => s.setStaffOpen);
  const loadStaffUnread = useStore((s) => s.loadStaffUnread);
  const sendKey = usePrefs((s) => s.prefs.sendKey);
  const [ov, setOv] = useState<Overview | null>(null);
  const [msgs, setMsgs] = useState<StaffMessage[]>([]);
  const [more, setMore] = useState(false);
  const [text, setText] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  const [sending, setSending] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const active = withParam ?? null;
  const activeRef = useRef(active);
  activeRef.current = active;

  const loadOverview = useCallback(() => api<Overview>('/staff-chat').then(setOv).catch(() => undefined), []);
  const markRead = useCallback((w: string) => api(`/staff-chat/${w}/read`, { method: 'POST' }).then(loadStaffUnread).catch(() => undefined), [loadStaffUnread]);
  const scrollDown = () => requestAnimationFrame(() => { const el = listRef.current; if (el) el.scrollTop = el.scrollHeight; });

  useEffect(() => { loadOverview(); }, [loadOverview]);

  // open a chat: history + mark read; the store skips the badge/sound for the chat on screen
  useEffect(() => {
    setStaffOpen(active);
    setMsgs([]); setErr(''); setFiles([]);
    if (!active) return () => setStaffOpen(null);
    api<StaffMessage[]>(`/staff-chat/${active}/messages`).then((r) => { setMsgs(r); setMore(r.length >= 50); scrollDown(); })
      .catch((x) => setErr(x.message));
    markRead(active).then(loadOverview);
    return () => setStaffOpen(null);
  }, [active, setStaffOpen, markRead, loadOverview]);

  // realtime: new messages, presence and profile changes
  useEffect(() => {
    const s = getSocket();
    if (!s) return;
    const onMsg = (m: StaffMessage) => {
      const w = withOf(m.channel, me.id);
      if (w === activeRef.current) {
        setMsgs((l) => (l.some((x) => x.id === m.id) ? l : [...l, m]));
        scrollDown();
        if (m.senderId !== me.id && !document.hidden) markRead(w);
      }
      loadOverview();
    };
    const refresh = () => loadOverview();
    s.on('staff.message', onMsg); s.on('presence.update', refresh); s.on('staff.update', refresh); s.on('staff.read', refresh);
    const onVisible = () => { if (!document.hidden && activeRef.current) markRead(activeRef.current).then(loadOverview); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      s.off('staff.message', onMsg); s.off('presence.update', refresh); s.off('staff.update', refresh); s.off('staff.read', refresh);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [me.id, markRead, loadOverview]);

  async function loadOlder() {
    if (!active || !msgs.length) return;
    const el = listRef.current; const h = el?.scrollHeight ?? 0;
    const older = await api<StaffMessage[]>(`/staff-chat/${active}/messages?before=${encodeURIComponent(msgs[0].createdAt)}`);
    setMore(older.length >= 50);
    setMsgs((l) => [...older, ...l]);
    requestAnimationFrame(() => { if (el) el.scrollTop = el.scrollHeight - h; });
  }

  async function send() {
    if (!active || sending || (!text.trim() && !files.length)) return;
    setSending(true); setErr('');
    try {
      const fd = new FormData();
      if (text.trim()) fd.append('text', text.trim());
      files.forEach((f) => fd.append('files', f));
      const m = await api<StaffMessage>(`/staff-chat/${active}/messages`, { method: 'POST', body: fd });
      setMsgs((l) => (l.some((x) => x.id === m.id) ? l : [...l, m]));
      setText(''); setFiles([]); scrollDown(); loadOverview();
    } catch (x: any) { setErr(x.message); }
    finally { setSending(false); }
  }

  const rows = (ov?.staff ?? []).filter((r) => !q.trim() || r.user!.name.toLowerCase().includes(q.trim().toLowerCase()));
  const online = (ov?.staff ?? []).filter((r) => r.user!.status !== 'OFFLINE').length;
  const peer = active && active !== 'team' ? ov?.staff.find((r) => r.user!.id === active)?.user : null;
  const nameOf = (id: string) => (id === me.id ? 'Bạn' : users.find((u) => u.id === id)?.name ?? 'Nhân viên');

  return (
    <div className={`team-chat card ${active ? 'has-active' : ''}`}>
      <aside className="tc-list">
        <div className="tc-search"><input placeholder="Tìm nhân viên…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <div className="tc-section muted small">{online} đồng nghiệp đang online</div>
        {ov && (
          <button className={`tc-row ${active === 'team' ? 'on' : ''}`} onClick={() => nav('/team-chat/team')}>
            <span className="tc-team-ic"><Icon name="users" size={18} /></span>
            <span className="tc-meta"><b>Kênh chung</b><span className="muted small">{preview(ov.team, me.id) || 'Cả nhóm cùng trao đổi'}</span></span>
            <span className="tc-side">{ov.team.last && <span className="muted small">{timeShort(ov.team.last.at)}</span>}{!!ov.team.unread && <b className="badge">{ov.team.unread > 99 ? '99+' : ov.team.unread}</b>}</span>
          </button>
        )}
        <div className="tc-section muted small">Nhân viên</div>
        {rows.map((r) => (
          <button key={r.user!.id} className={`tc-row ${active === r.user!.id ? 'on' : ''} ${r.user!.status === 'OFFLINE' ? 'off' : ''}`} onClick={() => nav(`/team-chat/${r.user!.id}`)}>
            <StaffAvatar id={r.user!.id} name={r.user!.name} size={38} status={r.user!.status} />
            <span className="tc-meta"><b>{r.user!.name}</b><span className="muted small">{preview(r, me.id) || `${ROLE_LABEL[r.user!.role]} · ${STATUS_LABEL[r.user!.status]}`}</span></span>
            <span className="tc-side">{r.last && <span className="muted small">{timeShort(r.last.at)}</span>}{!!r.unread && <b className="badge">{r.unread > 99 ? '99+' : r.unread}</b>}</span>
          </button>
        ))}
        {ov && !rows.length && <div className="muted small pad">Không có nhân viên nào khác.</div>}
      </aside>

      <section className="tc-chat">
        {!active ? <div className="tc-empty muted">Chọn <b>Kênh chung</b> hoặc một đồng nghiệp để bắt đầu trò chuyện.</div> : <>
          <header className="tc-head">
            <button className="icon-btn tc-back" title="Quay lại" onClick={() => nav('/team-chat')}>‹</button>
            {active === 'team'
              ? <><span className="tc-team-ic"><Icon name="users" size={18} /></span><div><b>Kênh chung</b><div className="muted small">Mọi nhân viên · {online + 1} người đang online</div></div></>
              : <><StaffAvatar id={active} name={peer?.name} size={38} status={peer?.status} /><div><b>{peer?.name ?? '…'}</b><div className="muted small">{peer ? `${ROLE_LABEL[peer.role]} · ${STATUS_LABEL[peer.status]}` : ''}</div></div></>}
          </header>
          <div className="tc-msgs" ref={listRef}>
            {more && <button className="link tc-older" onClick={loadOlder}>Xem tin cũ hơn</button>}
            {!msgs.length && !err && <div className="tc-empty muted small">Chưa có tin nhắn nào. Gửi lời chào đầu tiên 👋</div>}
            {msgs.map((m, i) => {
              const mine = m.senderId === me.id;
              const first = i === 0 || msgs[i - 1].senderId !== m.senderId || +new Date(m.createdAt) - +new Date(msgs[i - 1].createdAt) > 5 * 60_000;
              return (
                <div key={m.id} className={`tc-msg ${mine ? 'out' : ''} ${first ? 'first' : ''}`}>
                  {!mine && <span className="tc-av">{first && <StaffAvatar id={m.senderId} name={nameOf(m.senderId)} size={30} />}</span>}
                  <div className="msg-col">
                    {first && <span className="msg-sender">{mine ? '' : active === 'team' ? `${nameOf(m.senderId)} · ` : ''}{timeShort(m.createdAt)}</span>}
                    {m.attachments?.map((a, k) => <div key={k} className="att">{<AttachmentView a={a} />}</div>)}
                    {m.text && <div className="bubble" title={new Date(m.createdAt).toLocaleString('vi-VN')}>{m.text}</div>}
                  </div>
                </div>
              );
            })}
          </div>
          {err && <div className="error small pad">{err}</div>}
          {!!files.length && <div className="tc-files">{files.map((f, i) => <span key={i} className="chip">📎 {f.name} <button className="link" onClick={() => setFiles(files.filter((_, k) => k !== i))}>✕</button></span>)}</div>}
          <div className="tc-composer">
            <button className="icon-btn" title="Đính kèm ảnh / tệp" onClick={() => fileRef.current?.click()}>📎</button>
            <input ref={fileRef} type="file" multiple hidden onChange={(e) => { setFiles([...files, ...Array.from(e.target.files ?? [])].slice(0, 10)); e.target.value = ''; }} />
            <textarea rows={1} value={text} placeholder={keyHint(`Nhắn ${active === 'team' ? 'cả nhóm' : peer?.name ?? ''}… (Shift+Enter xuống dòng)`, sendKey)}
              onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (isSendKey(e, sendKey)) { e.preventDefault(); send(); } }}
              onPaste={(e) => { const f = Array.from(e.clipboardData.files); if (f.length) { e.preventDefault(); setFiles([...files, ...f].slice(0, 10)); } }} />
            <button className="btn primary" disabled={sending || (!text.trim() && !files.length)} onClick={send}>Gửi</button>
          </div>
        </>}
      </section>
    </div>
  );
}
