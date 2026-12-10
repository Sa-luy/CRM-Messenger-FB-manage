import { mediaUrl } from '../../api/client';
import type { Attachment, Message } from '../../types';
import { dateTime } from '../../util';

export function AttachmentView({ a }: { a: Attachment }) {
  const src = mediaUrl(a.url);
  switch (a.type) {
    case 'image': return <a href={src} target="_blank" rel="noreferrer"><img className="att-img" src={src} alt={a.name} loading="lazy" /></a>;
    case 'video': return <video className="att-video" src={src} controls preload="metadata" />;
    case 'audio': return <audio className="att-audio" src={src} controls preload="metadata" />;
    default: return <a className="att-file" href={src} target="_blank" rel="noreferrer" download={a.name}>📎 {a.name ?? 'Tệp đính kèm'}</a>;
  }
}

const STATUS_TEXT: Record<string, string> = { PENDING: 'Đang gửi…', SENT: 'Đã gửi', DELIVERED: 'Đã nhận', READ: 'Đã xem', FAILED: 'Gửi lỗi' };

export default function MessageBubble({ m, onRetry, showStatus, commentActions, showInSender }: {
  m: Message; onRetry: () => void; showStatus: boolean;
  /** FR-9.5 — a Telegram group: who wrote each incoming message */
  showInSender?: boolean;
  /** FR-1.8 — under a customer's comment: hide / show, private message */
  commentActions?: { onHide: () => void; onPrivate: () => void } | null;
}) {
  if (m.direction === 'SYSTEM') return <div className="sys-msg" title={dateTime(m.createdAt)}>{m.text}</div>;
  const out = m.direction === 'OUT';
  return (
    <div className={`msg ${out ? 'out' : 'in'}`}>
      <div className="msg-col" title={`${m.senderName ?? ''} · ${dateTime(m.createdAt)}`}>
        {(out || showInSender) && m.senderName && <div className="msg-sender">{m.senderName}</div>}
        {m.attachments?.map((a, i) => <div key={i} className="att"><AttachmentView a={a} /></div>)}
        {m.text && <div className={`bubble ${m.hidden || m.deleted ? 'dim' : ''}`}>{m.text}</div>}
        {(commentActions || m.hidden || m.deleted || m.privateReplied) && (
          <div className="cmt-actions">
            {m.deleted && <span className="tag">🗑 Khách đã xoá</span>}
            {m.hidden && <span className="tag">🙈 Đã ẩn</span>}
            {m.privateReplied && <span className="tag">✉️ Đã nhắn riêng</span>}
            {commentActions && !m.deleted && <>
              <button className="link" onClick={commentActions.onHide}>{m.hidden ? 'Hiện lại' : 'Ẩn'}</button>
              {!m.privateReplied && <button className="link" onClick={commentActions.onPrivate}>Nhắn riêng</button>}
            </>}
          </div>
        )}
        {out && (showStatus || m.status === 'FAILED' || m.status === 'PENDING') && (
          <div className={`msg-status ${m.status === 'FAILED' ? 'failed' : ''}`}>
            {STATUS_TEXT[m.status]}
            {m.status === 'FAILED' && <> · <button className="link" onClick={onRetry}>Gửi lại</button><span className="muted"> {m.error}</span></>}
          </div>
        )}
      </div>
    </div>
  );
}
