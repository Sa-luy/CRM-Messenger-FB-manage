import { useEffect, useRef, useState } from 'react';
import { useStore, Filter } from '../../store/store';
import { Avatar, timeShort } from '../../util';

const FILTERS: { key: Filter; label: string; adminOnly?: boolean }[] = [
  { key: '', label: 'Tất cả' },
  { key: 'unread', label: 'Chưa đọc' },
  { key: 'starred', label: 'Ưu tiên' },
  { key: 'ad', label: 'Tin trả lời quảng cáo' },
  { key: 'mine', label: 'Của tôi' },
  { key: 'queue', label: 'Chưa giao' },
  { key: 'done', label: 'Đã xong' },
  { key: 'archived', label: 'Lưu trữ' },
  { key: 'spam', label: 'Spam' },
];

export default function ConversationList() {
  const s = useStore();
  const [q, setQ] = useState(s.q);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { if (q !== s.q) s.setQuery({ q }); }, 350);
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <aside className="conv-list">
      <div className="conv-tools">
        <input className="search" placeholder="🔍 Tìm tên, SĐT, nội dung…" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="chips">
          {FILTERS.map((f) => (
            <button key={f.key} className={s.filter === f.key ? 'chip active' : 'chip'} onClick={() => s.setQuery({ filter: f.key })}>
              {f.label}{f.key === 'queue' && s.counts?.queue ? ` (${s.counts.queue})` : ''}
            </button>
          ))}
        </div>
        <div className="row gap">
          <select value={s.labelId} onChange={(e) => s.setQuery({ labelId: e.target.value })}>
            <option value="">Mọi nhãn</option>
            {s.labels.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
          {s.me?.role === 'ADMIN' && (
            <select value={s.assigneeId} onChange={(e) => s.setQuery({ assigneeId: e.target.value })}>
              <option value="">Mọi nhân viên</option>
              {s.presence.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          )}
        </div>
      </div>
      <div className="conv-items" onScroll={(e) => {
        const el = e.currentTarget;
        if (s.nextCursor && !s.loadingList && el.scrollTop + el.clientHeight > el.scrollHeight - 80) s.loadConversations(true);
      }}>
        {s.conversations.map((c) => (
          <button key={c.id} className={`conv ${s.selectedId === c.id ? 'selected' : ''} ${c.unreadCount ? 'unread' : ''}`} onClick={() => s.select(c.id)}>
            <Avatar name={c.contact?.name} url={c.contact?.avatarUrl} size={48} badge />
            <div className="conv-body">
              <div className="conv-top">
                <span className="conv-name">{c.contact?.name ?? 'Khách hàng'}</span>
                {c.starred && <span title="Ưu tiên">★</span>}
                <span className="conv-time">{timeShort(c.lastMessageAt)}</span>
              </div>
              <div className="conv-preview">{c.lastMessageFromPage ? 'Bạn: ' : ''}{c.lastMessagePreview}</div>
              <div className="conv-meta">
                {c.type === 'COMMENT' && <span className="tag cmt" title={c.post?.text ?? ''}>{c.post?.isAd ? '📣 Bình luận QC' : '💬 Bình luận'}</span>}
                {c.type === 'DM' && c.origin && <span className="tag cmt" title={c.origin.text ?? ''}>💬 Từ bình luận{c.post?.isAd ? ' QC' : ''}</span>}
                {c.negative && <span className="tag neg" title={`Từ khoá: ${c.negative.words}`}>⚠️ Tiêu cực</span>}
                {c.status === 'QUEUED' && <span className="tag warn">Chờ giao</span>}
                {c.status === 'DONE' && <span className="tag">Đã xong</span>}
                {c.assignee && <span className="tag assignee">👤 {c.assignee.name}</span>}
                {c.adId && <span className="tag ad" title={`${c.adTitle ?? 'Quảng cáo'} · ad_id ${c.adId}`}>📣 {c.adTitle ? (c.adTitle.length > 22 ? `${c.adTitle.slice(0, 22)}…` : c.adTitle) : `ad_id ${c.adId.slice(-6)}`}</span>}
                {c.labels.slice(0, 2).map((l) => <span key={l.id} className="tag" style={{ borderColor: l.color, color: l.color }}>{l.name}</span>)}
                {c.labels.length > 2 && <span className="tag">+{c.labels.length - 2}</span>}
              </div>
            </div>
            {c.unreadCount > 0 && <span className="unread-dot" />}
          </button>
        ))}
        {!s.conversations.length && !s.loadingList && <div className="muted pad">Không có cuộc trò chuyện</div>}
        {s.loadingList && <div className="muted pad">Đang tải…</div>}
      </div>
    </aside>
  );
}
