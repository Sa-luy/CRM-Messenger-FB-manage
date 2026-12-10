import { useEffect, useRef, useState } from 'react';
import { api, mediaUrl } from '../../api/client';
import { useStore } from '../../store/store';
import { Avatar, dateTime } from '../../util';
import { isAdmin, type CommentNode, type PostDetail } from '../../types';
import { postTitle } from './PostList';
import { isSendKey, keyHint } from './Composer';
import { usePrefs } from '../../prefs/prefs';

/** "2 giờ", "3 ngày" — like Facebook under a comment. */
function ago(iso: string) {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'vừa xong';
  if (s < 3600) return `${Math.floor(s / 60)} phút`;
  if (s < 86400) return `${Math.floor(s / 3600)} giờ`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)} ngày`;
  return new Date(iso).toLocaleDateString('vi-VN');
}

function ReplyBox({ placeholder, onSend, autoFocus }: { placeholder: string; onSend: (text: string) => Promise<void>; autoFocus?: boolean }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const sendKey = usePrefs((s) => s.prefs.sendKey); // FR-6.13
  async function send() {
    if (!text.trim() || busy) return;
    setBusy(true);
    try { await onSend(text.trim()); setText(''); } catch { /* keep the text to retry */ } finally { setBusy(false); }
  }
  return (
    <div className="reply-box">
      <textarea rows={1} value={text} placeholder={keyHint(placeholder, sendKey)} autoFocus={autoFocus} disabled={busy}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (isSendKey(e, sendKey)) { e.preventDefault(); send(); } }} />
      <button className="btn primary sm" disabled={busy || !text.trim()} onClick={send}>{busy ? '…' : 'Gửi'}</button>
    </div>
  );
}

/** spec: FR-1.8 — one post with every comment and the page's answers under it, as on Facebook / Business Suite. */
export default function PostPanel({ postId }: { postId: string }) {
  const { commentEvent, selectPost, select, setQuery, me, presence } = useStore();
  const [d, setD] = useState<PostDetail | null>(null);
  const [error, setError] = useState('');
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [showFull, setShowFull] = useState(false);
  const convIds = useRef<Set<string>>(new Set());

  const load = () => api<PostDetail>(`/comments/posts/${encodeURIComponent(postId)}`).then((r) => {
    setD(r);
    convIds.current = new Set(r.conversationIds);
    // FR-2.1 — opening the post marks read the comments of the sale viewing it
    if (r.unread > 0 && !document.hidden) api(`/comments/posts/${encodeURIComponent(postId)}/read`, { method: 'POST' }).catch(() => undefined);
  }).catch((e) => setError(e.message));
  useEffect(() => { setD(null); setError(''); setReplyTo(null); setShowFull(false); load(); }, [postId]); // eslint-disable-line react-hooks/exhaustive-deps
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    if (!commentEvent.n || !convIds.current.has(commentEvent.conversationId)) return;
    clearTimeout(timer.current); timer.current = setTimeout(load, 400);
  }, [commentEvent.n]); // eslint-disable-line react-hooks/exhaustive-deps

  async function run(fn: () => Promise<unknown>) {
    setError('');
    try { await fn(); await load(); return true; } catch (e: any) { setError(e.message); return false; }
  }
  const hide = (c: CommentNode) => run(() => api(`/conversations/${c.conversationId}/comments/${c.id}/hide`, { method: 'POST', json: { hidden: !c.hidden } }));
  const privateMsg = (c: CommentNode) => {
    const text = prompt('Tin nhắn riêng gửi vào Messenger của khách (Meta chỉ cho nhắn riêng 1 lần cho mỗi bình luận, trong 7 ngày):',
      `Dạ chào ${c.author.name}, shop đã nhận được bình luận của anh/chị ạ. `);
    if (!text?.trim()) return;
    run(async () => {
      const r = await api<{ conversationId: string | null }>(`/conversations/${c.conversationId}/comments/${c.id}/private-reply`, { method: 'POST', json: { text } });
      if (r.conversationId && confirm('Đã nhắn riêng cho khách. Mở cuộc trò chuyện Messenger?')) openChat(r.conversationId);
    });
  };
  /** FR-1.8 — hand one commenter to a sale (admin, or the sale holding them), like a chat. */
  const assign = (c: CommentNode, userId: string) => run(() => api(`/conversations/${c.conversationId}/assign`, { method: 'POST', json: { userId } }));
  const canAssign = (_c: CommentNode) => isAdmin(me); // FR-4.6 — only admins transfer
  const openChat = (id: string) => { setQuery({ tab: 'all' }); select(id); };
  const reply = (target: CommentNode) => async (text: string) => {
    if (await run(() => api(`/comments/messages/${target.id}/reply`, { method: 'POST', json: { text } }))) setReplyTo(null);
    else throw new Error('keep text');
  };

  if (error && !d) return <section className="chat"><div className="error pad">{error}</div></section>;
  if (!d) return <section className="chat"><div className="empty-chat muted">Đang tải…</div></section>;
  const p = d.post;
  const tiktok = p.channel === 'TIKTOK'; // FR-9.3 — no private reply from a TikTok comment
  const stats = [p.reactions !== null && `${p.reactions} cảm xúc`, p.comments !== null && `${p.comments} bình luận`, p.createdAt && new Date(p.createdAt).toLocaleDateString('vi-VN', { day: 'numeric', month: 'long' })].filter(Boolean);

  const comment = (c: CommentNode, root: CommentNode) => (
    <div key={c.id} className={`cmt ${c.fromPage ? 'from-page' : ''} ${c.isNew ? 'new' : ''}`}>
      <Avatar name={c.author.name} url={c.author.avatarUrl} size={c.fromPage ? 28 : 34} />
      <div className="cmt-main">
        <div className={`cmt-bubble ${c.hidden || c.deleted ? 'dim' : ''}`}>
          <b>{c.author.name}</b>{c.fromPage && <span className="muted small"> · Tác giả</span>}
          {c.text && <div className="cmt-text">{c.text}</div>}
          {c.attachments?.map((a, i) => <a key={i} href={mediaUrl(a.url)} target="_blank" rel="noreferrer"><img className="cmt-img" src={mediaUrl(a.url)} alt="" loading="lazy" /></a>)}
        </div>
        <div className="cmt-bar">
          <span className="muted" title={dateTime(c.createdAt)}>{ago(c.createdAt)}</span>
          {c.isNew && <span className="tag new">Mới</span>}
          {c.deleted && <span className="tag">Khách đã xoá</span>}
          {c.hidden && <span className="tag">Đã ẩn</span>}
          {!c.deleted && c.externalId && <button className="link" onClick={() => setReplyTo(replyTo === c.id ? null : c.id)}>Trả lời</button>}
          {!c.fromPage && !c.deleted && <>
            {tiktok ? null : c.linkedConversationId
              ? <button className="link" onClick={() => openChat(c.linkedConversationId!)}>Xem chat</button>
              : !c.privateReplied && <button className="link" onClick={() => privateMsg(c)}>Nhắn riêng</button>}
            {!tiktok && c.privateReplied && !c.linkedConversationId && <span className="muted">Đã nhắn riêng</span>}
            <button className="link" onClick={() => hide(c)}>{c.hidden ? 'Hiện lại' : 'Ẩn'}</button>
            {c === root && (canAssign(c)
              ? <select className="cmt-assign" value={c.assigneeId ?? ''} title="Sale phụ trách khách này" onChange={(e) => e.target.value && assign(c, e.target.value)}>
                  <option value="" disabled>Chưa giao — chọn sale</option>
                  {presence.filter((u) => u.status !== 'OFFLINE' || u.id === c.assigneeId).map((u) => (
                    <option key={u.id} value={u.id}>{u.name} · {u.load?.label ?? `${u.open}/${u.max}`}{u.status !== 'ONLINE' ? ` (${u.status.toLowerCase()})` : ''}</option>
                  ))}
                </select>
              : <span className="muted">{c.assigneeName ? `Phụ trách: ${c.assigneeName}` : 'Chưa giao'}</span>)}
          </>}
        </div>
        {replyTo === c.id && <ReplyBox autoFocus placeholder={`Trả lời ${c.fromPage ? '' : c.author.name + ' '}dưới tên ${p.pageName}…`} onSend={reply(c.fromPage ? root : c)} />}
      </div>
    </div>
  );

  return (
    <section className="chat post-panel">
      <header className="chat-head">
        <button className="icon-btn back-btn" title="Quay lại" onClick={() => selectPost(null)}>‹</button>
        <span className="post-thumb lg">{p.image ? <img src={mediaUrl(p.image)} alt="" /> : <span>{p.isAd ? '📣' : '📝'}</span>}</span>
        <div className="chat-title">
          <div className="name" title={p.text ?? ''}>{postTitle(p.text)}</div>
          <div className="muted small">{p.isAd && <span className="tag ad">QC</span>} {stats.join(' · ')}{stats.length ? ' · ' : ''}{p.pageName}</div>
        </div>
        <div className="chat-actions">
          <a className="btn" href={p.url} target="_blank" rel="noreferrer">{p.isAd ? 'Xem quảng cáo' : tiktok ? 'Xem trên TikTok' : 'Xem trên Facebook'}</a>
        </div>
      </header>
      {error && <div className="error pad">{error}</div>}
      <div className="messages post-scroll">
        <article className="post-full">
          {p.image && <img src={mediaUrl(p.image)} alt="" />}
          {p.text && <div className={`post-body ${showFull ? 'full' : ''}`} onClick={() => setShowFull(true)}>{p.text}</div>}
        </article>
        <div className="cmt-head muted small">Mới nhất · {d.comments.length} bình luận ở đây</div>
        {d.comments.map((c) => (
          <div key={c.id} className="cmt-thread">
            {comment(c, c)}
            {c.replies.length > 0 && <div className="cmt-replies">{c.replies.map((r) => comment(r, c))}</div>}
          </div>
        ))}
        {!d.comments.length && <div className="muted pad">Chưa có bình luận.</div>}
      </div>
      <div className="post-composer">
        <ReplyBox placeholder={`Bình luận dưới tên ${p.pageName}… (Enter để gửi)`}
          onSend={async (text) => { if (!await run(() => api(`/comments/posts/${encodeURIComponent(postId)}/comment`, { method: 'POST', json: { text } }))) throw new Error('keep text'); }} />
      </div>
    </section>
  );
}
