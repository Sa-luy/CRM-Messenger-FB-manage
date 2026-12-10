import { isAdmin } from '../../types';
import { StaffAvatar } from '../StaffAvatar';
import { useEffect, useRef, useState } from 'react';
import { useStore, Filter } from '../../store/store';
import { Avatar, channelBadgeKey, timeShort } from '../../util';

const FILTERS: { key: Filter; label: string; adminOnly?: boolean }[] = [
  { key: '', label: 'Tất cả' },
  { key: 'unread', label: 'Chưa đọc' },
  { key: 'starred', label: 'Ưu tiên' },
  { key: 'ad', label: 'Tin trả lời quảng cáo' },
  { key: 'mine', label: 'Của tôi' },
  { key: 'queue', label: 'Chưa giao', adminOnly: true }, // FR-2.2 sales do not see the queue size
  { key: 'done', label: 'Đã xong' },
  { key: 'archived', label: 'Lưu trữ' },
  { key: 'spam', label: 'Spam' },
];

/** spec: FR-2.2 — compact chips in the list: long system label names get short forms (full name in the tooltip). */
const SHORT_LABEL: Record<string, string> = { 'Khách mới': 'New', 'Trả lời quảng cáo': 'QC', 'Đủ thông tin': 'Đủ TT' };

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
          {FILTERS.filter((f) => !f.adminOnly || isAdmin(s.me)).map((f) => (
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
          {isAdmin(s.me) && (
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
            <Avatar name={c.contact?.name} url={c.contact?.avatarUrl} size={48} badge={channelBadgeKey(c.channel, c.type)} />
            <div className="conv-body">
              <div className="conv-top">
                <span className="conv-name">{c.contact?.name ?? 'Khách hàng'}</span>
                {c.starred && <span title="Ưu tiên">★</span>}
                <span className="conv-time">{timeShort(c.lastMessageAt)}</span>
              </div>
              <div className="conv-preview">{c.lastMessageFromPage ? 'Bạn: ' : ''}{c.lastMessagePreview}</div>
              <div className="conv-meta">
                {/* spec: FR-9.4 — which Zalo number the customer wrote to (company number or the sale's own) */}
                {c.channel === 'ZALO' && c.page && <span className="tag zl" title={`Số Zalo: ${c.page.name}`}>Z · {c.page.name}</span>}
                {/* FR-9.5 — which of the user's Telegram accounts the group is on */}
                {c.channel === 'TELEGRAM' && c.page && <span className="tag tg" title={`Telegram: ${c.page.name}`}>Telegram · {c.page.name.split(' · ')[0]}</span>}
                {c.type === 'COMMENT' && <span className="tag cmt" title={c.post?.text ?? ''}>{c.post?.isAd ? 'cmt QC' : 'cmt'}</span>}
                {c.type === 'DM' && c.origin && <span className="tag cmt" title={c.origin.text ?? ''}>từ cmt{c.post?.isAd ? ' QC' : ''}</span>}
                {c.negative && <span className="tag neg" title={`Từ khoá: ${c.negative.words}`}>⚠️ Tiêu cực</span>}
                {c.status === 'DONE' && <span className="tag">Đã xong</span>}
                {/* FR-2.2 — the sale's own chats need no name chip; others' (admin view) still show it */}
                {c.assignee && c.assignee.id !== s.me?.id && <span className="tag assignee" title={`Phụ trách: ${c.assignee.name}`}><StaffAvatar id={c.assignee.id} name={c.assignee.name} size={14} />{c.assignee.givenName ?? c.assignee.name}</span>}
                {c.adId && <span className="tag ad" title={`Trả lời quảng cáo: ${c.adTitle ?? ''} · ad_id ${c.adId}`}>QC</span>}
                {(() => {
                  // the ad chip above already says "QC"
                  const ls = c.adId ? c.labels.filter((l) => l.name !== 'Trả lời quảng cáo') : c.labels;
                  return <>
                    {ls.slice(0, 2).map((l) => <span key={l.id} className="tag" title={l.name} style={{ borderColor: l.color, color: l.color }}>{SHORT_LABEL[l.name] ?? l.name}</span>)}
                    {ls.length > 2 && <span className="tag">+{ls.length - 2}</span>}
                  </>;
                })()}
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
