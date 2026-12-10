import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { StaffName } from '../StaffAvatar';
import { api, mediaUrl } from '../../api/client';
import { useStore } from '../../store/store';
import { Avatar, timeShort } from '../../util';
import MessageBubble from './MessageBubble';
import Composer from './Composer';
import { type Message, isAdmin } from '../../types';

/** Envelope that shows the state: open = read, closed = unread. */
function MailIcon({ open }: { open: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden>
      {open
        ? <><path d="M3 10.5 12 4l9 6.5V20H3z" /><path d="m3 10.5 9 6 9-6" /></>
        : <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></>}
    </svg>
  );
}

export default function ChatPanel({ id }: { id: string }) {
  const { me, presence, conversations, messages, loadMessages, leadVersion, select, setSideOpen, setQuery, selectPost } = useStore();
  const [more, setMore] = useState(false);
  const conv = conversations.find((c) => c.id === id);
  const list = messages[id] ?? [];
  const [suggestion, setSuggestion] = useState<string | null>(null);
  const [showAd, setShowAd] = useState(true);
  const [error, setError] = useState('');
  const endRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [list.length]);

  const lastIn = [...list].reverse().find((m) => m.direction === 'IN')?.id;
  useEffect(() => {
    api<{ text: string | null }>(`/conversations/${id}/suggestion`).then((r) => setSuggestion(r.text)).catch(() => undefined);
  }, [id, lastIn, leadVersion[id]]);

  if (!conv) return <div className="empty-chat muted">Đang tải…</div>;

  const isMine = conv.assigneeId === me?.id;
  const isComment = conv.type === 'COMMENT';

  async function commentHide(m: Message) {
    setError('');
    try { await api(`/conversations/${id}/comments/${m.id}/hide`, { method: 'POST', json: { hidden: !m.hidden } }); await loadMessages(id); }
    catch (e: any) { setError(e.message); }
  }
  async function commentPrivate(m: Message) {
    const text = prompt('Tin nhắn riêng gửi vào Messenger của khách (Meta chỉ cho nhắn riêng 1 lần cho mỗi bình luận, trong 7 ngày):',
      `Dạ chào ${conv!.contact?.name ?? 'anh/chị'}, shop đã nhận được bình luận của anh/chị ạ. `);
    if (!text?.trim()) return;
    setError('');
    try {
      const r = await api<{ conversationId: string | null }>(`/conversations/${id}/comments/${m.id}/private-reply`, { method: 'POST', json: { text } });
      await loadMessages(id);
      if (r.conversationId && confirm('Đã nhắn riêng cho khách. Mở cuộc trò chuyện Messenger?')) select(r.conversationId);
    } catch (e: any) { setError(e.message); }
  }
  const canWrite = isAdmin(me) || isMine || !conv.assigneeId;
  const age = conv.lastCustomerMessageAt ? Date.now() - new Date(conv.lastCustomerMessageAt).getTime() : 0;
  // spec: FR-2.14 — Messenger/Instagram DMs only (Zalo, TikTok and comments have no such window); past 7 days Meta refuses
  // every send, so the composer is closed instead of letting the sale type a message that will fail
  const windowed = !isComment && (conv.channel === 'MESSENGER' || conv.channel === 'INSTAGRAM') && !!conv.lastCustomerMessageAt;
  const closedReason = `Đã quá 7 ngày kể từ tin nhắn cuối của khách — Messenger không cho gửi tin. Chờ khách nhắn lại${conv.contact?.phone ? `, hoặc gọi / nhắn Zalo số ${conv.contact.phone}` : ''}.`;
  const lastOutId = [...list].reverse().find((m) => m.direction === 'OUT')?.id;

  async function act(path: string, body?: unknown) {
    setError('');
    try { await api(`/conversations/${id}/${path}`, { method: 'POST', json: body ?? {} }); }
    catch (e: any) { setError(e.message); }
  }

  async function loadOlder() {
    const first = list[0];
    if (!first) return;
    const older = await api<Message[]>(`/conversations/${id}/messages?before=${encodeURIComponent(first.createdAt)}`);
    if (older.length) useStore.setState({ messages: { ...useStore.getState().messages, [id]: [...older, ...list] } });
  }

  return (
    <section className="chat">
      <header className="chat-head">
        <button className="icon-btn back-btn" title="Quay lại" onClick={() => select(null)}>‹</button>
        <Avatar name={conv.contact?.name} url={conv.contact?.avatarUrl} size={44} />
        <div className="chat-title">
          <div className="name">{conv.contact?.name}</div>
          {isComment ? <div className="muted small">Bình luận trên {conv.post?.isAd ? 'bài quảng cáo' : 'bài viết'} · trả lời ở đây sẽ hiện công khai dưới bình luận</div>
            /* spec: FR-4.6 — only admins pick who handles a chat; a sale just sees who has it */
            : !isAdmin(me) ? <div className="muted small">Phụ trách: {isMine ? 'bạn' : conv.assignee ? <StaffName id={conv.assignee.id} name={conv.assignee.name} size={16} /> : 'chưa giao'}</div> : <select className="assign" value={conv.assigneeId ?? ''} disabled={!canWrite}
            onChange={(e) => e.target.value === me?.id && !conv.assigneeId ? act('claim') : act('assign', { userId: e.target.value })}>
            <option value="" disabled>Chỉ định cuộc trò chuyện này</option>
            {presence.filter((p) => p.status !== 'OFFLINE' || p.id === conv.assigneeId).map((p) => (
              <option key={p.id} value={p.id}>{p.name} · {p.load?.label ?? `${p.open}/${p.max}`}{p.status !== 'ONLINE' ? ` (${p.status.toLowerCase()})` : ''}</option>
            ))}
          </select>}
        </div>
        <div className="chat-actions">
          <span className={`chat-opts ${more ? 'open' : ''}`} onClick={() => setMore(false)}>
            <button className="icon-btn sq" title="Đánh dấu spam" onClick={() => act('spam')}>⚠<i>Spam</i></button>
            <button className="icon-btn sq" title="Lưu trữ" onClick={() => act('archive')}>🗑<i>Lưu trữ</i></button>
            {conv.unreadCount > 0
              ? <button className="icon-btn sq unread-on" title="Đang là chưa đọc — bấm để đánh dấu đã đọc" onClick={() => act('read')}><MailIcon open={false} /><i>Đã đọc</i></button>
              : <button className="icon-btn sq" title="Đã đọc — bấm để đánh dấu chưa đọc" onClick={() => act('unread')}><MailIcon open /><i>Chưa đọc</i></button>}
          </span>
          <button className={`icon-btn sq ${conv.starred ? 'on' : ''}`} title="Ưu tiên" onClick={() => act('star', { starred: !conv.starred })}>★</button>
          {conv.status === 'DONE'
            ? <button className="icon-btn sq" title="Mở lại" onClick={() => act('reopen')}>↺</button>
            : <button className="icon-btn sq" title="Đánh dấu là xong" onClick={() => act('done')}>✓</button>}
          <button className="icon-btn sq info-btn" title="Thông tin khách & lead" onClick={() => setSideOpen(true)}>ⓘ</button>
          <button className="icon-btn sq more-btn" title="Thêm" onClick={() => setMore(!more)}>⋯</button>
        </div>
      </header>
      {error && <div className="error pad">{error}</div>}
      {conv.adId && showAd && (
        <div className="ad-banner">
          {conv.adImage ? <img src={mediaUrl(conv.adImage)} alt="" /> : <span className="ad-ph">📣</span>}
          <div className="ad-txt">
            <b>Đoạn chat này chứa tin trả lời quảng cáo của bạn.</b>
            <span title={conv.adTitle ?? ''}>{conv.adTitle || 'Quảng cáo không rõ tên'}</span>
            <small className="muted">ad_id {conv.adId}{conv.adAt ? ` · khách nhắn từ quảng cáo lúc ${new Date(conv.adAt).toLocaleString('vi-VN')}` : ''}</small>
          </div>
          {conv.adUrl && <a className="link" href={conv.adUrl} target="_blank" rel="noreferrer">Xem quảng cáo</a>}
          <button className="icon-btn" onClick={() => setShowAd(false)} aria-label="Ẩn">✕</button>
        </div>
      )}
      {conv.post && (isComment || conv.origin) && (
        <div className="post-card">
          {conv.post.image ? <img src={mediaUrl(conv.post.image)} alt="" /> : <span className="ad-ph">{conv.post.isAd ? '📣' : '📝'}</span>}
          <div className="ad-txt">
            <b>{isComment
              ? (conv.post.isAd ? '📣 Bình luận trên bài quảng cáo' : '💬 Bình luận trên bài viết')
              : `💬 Khách đến từ bình luận ${conv.post.isAd ? 'bài quảng cáo' : 'bài viết'}`}</b>
            {!isComment && conv.origin?.text && <span className="post-cmt" title={conv.origin.text}>“{conv.origin.text}”</span>}
            <span className="post-text" title={conv.post.text ?? ''}>{conv.post.text || 'Bài viết không có chữ'}</span>
          </div>
          <div className="post-links">
            <a className="link" href={conv.post.url} target="_blank" rel="noreferrer">{conv.post.isAd ? 'Xem quảng cáo' : 'Xem bài viết'}</a>
            {isComment
              ? <>
                  <button className="link" onClick={() => { setQuery({ tab: conv.channel === 'INSTAGRAM' ? 'ig_comments' : 'fb_comments' }); selectPost(conv.post!.id); }}>Xem cả bài</button>
                  {conv.linkedConversationId && <button className="link" onClick={() => select(conv.linkedConversationId!)}>Mở tin nhắn riêng</button>}
                </>
              : <button className="link" onClick={() => { setQuery({ tab: conv.channel === 'INSTAGRAM' ? 'ig_comments' : 'fb_comments' }); selectPost(conv.post!.id); }}>Xem bình luận</button>}
          </div>
        </div>
      )}
      <div className="messages" ref={scrollRef}>
        {list.length >= 50 && <button className="link center-block" onClick={loadOlder}>Tải tin cũ hơn</button>}
        <div className="sys-msg">{timeShort(conv.createdAt)}</div>
        {list.map((m) => (
          <MessageBubble key={m.id} m={m} showInSender={conv.channel === 'TELEGRAM'} showStatus={m.id === lastOutId}
            commentActions={isComment && m.direction === 'IN' && m.externalId && canWrite ? { onHide: () => commentHide(m), onPrivate: () => commentPrivate(m) } : null}
            onRetry={() => api(`/conversations/${id}/messages/${m.id}/retry`, { method: 'POST' }).catch((e) => setError(e.message))} />
        ))}
        <div ref={endRef} />
      </div>
      {windowed && age > 7 * 24 * 3600_000 ? (
        <div className="banner warn small">{closedReason}</div>
      ) : windowed && age > 24 * 3600_000 && (
        <div className="banner warn small">Đã quá 24 giờ kể từ tin nhắn cuối của khách — tin gửi đi cần thẻ HUMAN_AGENT (tối đa 7 ngày).</div>
      )}
      <Composer conversationId={id} suggestion={isComment || conv.channel === 'TELEGRAM' ? null : suggestion /* FR-9.5 no sales prompts on Telegram */}
        placeholder={isComment ? 'Trả lời công khai dưới bình luận mới nhất của khách… (Enter để gửi)'
          : conv.channel === 'ZALO' ? `Trả lời qua Zalo “${conv.page?.name ?? ''}”… (gõ / để chọn câu trả lời mẫu, Shift+Enter xuống dòng)` : conv.channel === 'TIKTOK' ? 'Trả lời qua TikTok… (gõ / để chọn câu trả lời mẫu, Shift+Enter xuống dòng)'
          : conv.channel === 'TELEGRAM' ? `Gửi vào nhóm Telegram bằng tài khoản ${conv.page?.name.split(' · ')[0] ?? ''}… (Shift+Enter xuống dòng)` : undefined} negativeWords={conv.negative?.words ?? null} onSuggestionUsed={() => setSuggestion(null)}
        disabledReason={!canWrite ? `Cuộc trò chuyện do ${conv.assignee?.name} phụ trách` : windowed && age > 7 * 24 * 3600_000 ? closedReason : undefined} />
    </section>
  );
}
