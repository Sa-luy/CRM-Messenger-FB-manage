// zca-js UserMessage → bridge event for the server. Text, photo, video, voice, file, gif; stickers and other
// rich content become a short placeholder so the sale knows something arrived.
const TYPES = { 'chat.photo': 'image', 'chat.gif': 'image', 'chat.video.msg': 'video', 'chat.voice': 'audio', 'share.file': 'file' };

function parseJson(s) {
  try { return typeof s === 'string' ? JSON.parse(s) : s ?? null; } catch { return null; }
}

export function toEvent(accountUid, m) {
  const d = m.data ?? {};
  const c = d.content;
  let text;
  const attachments = [];
  if (typeof c === 'string') {
    text = c;
  } else if (c && typeof c === 'object') {
    const type = TYPES[d.msgType];
    const params = parseJson(c.params) ?? {};
    const url = c.href || params.hd || params.url || c.thumb;
    if (type && url) {
      attachments.push({ type, url, name: type === 'file' ? (c.title || 'file') : undefined });
      // a caption under a photo comes in title/description
      if (type !== 'file' && typeof c.title === 'string' && c.title.trim()) text = c.title;
    } else if (d.msgType === 'chat.sticker') {
      text = '[Nhãn dán]';
    } else if (c.href) {
      text = [c.title, c.href].filter(Boolean).join('\n'); // shared link
    } else {
      text = `[${d.msgType || 'Tin nhắn'} — xem trên điện thoại]`;
    }
  } else {
    return null;
  }
  return {
    type: 'message', accountUid, threadId: String(m.threadId), isSelf: !!m.isSelf,
    msgId: String(d.msgId ?? d.cliMsgId), ts: Number(d.ts) || Date.now(), senderName: d.dName || null,
    text: text ?? null, attachments,
  };
}
