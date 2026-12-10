import { useEffect, useRef, useState } from 'react';
import { api } from '../../api/client';
import { getSocket } from '../../api/socket';
import { useStore } from '../../store/store';
import { usePrefs } from '../../prefs/prefs';

/** spec: FR-6.13 — the send key the user picked in "Cài đặt › Soạn tin". */
export function isSendKey(e: React.KeyboardEvent, mode: 'enter' | 'ctrl') {
  if (e.key !== 'Enter' || e.nativeEvent.isComposing) return false;
  return mode === 'ctrl' ? e.ctrlKey || e.metaKey : !e.shiftKey && !e.ctrlKey && !e.metaKey;
}
/** Placeholders say "Enter để gửi" / "Shift+Enter xuống dòng"; reword them for Ctrl+Enter mode. */
export const keyHint = (text: string, mode: 'enter' | 'ctrl') =>
  mode === 'ctrl' ? text.replace('Shift+Enter xuống dòng', 'Ctrl+Enter để gửi').replace('(Enter để gửi)', '(Ctrl+Enter để gửi)') : text;

const EMOJIS = ['😀', '😊', '😍', '🙏', '👍', '👌', '❤️', '🎉', '😅', '😢', '☀️', '🔋', '⚡', '🏠', '📞', '✅'];

export default function Composer({ conversationId, suggestion, onSuggestionUsed, disabledReason, negativeWords, placeholder }: {
  conversationId: string; suggestion: string | null; onSuggestionUsed: () => void; disabledReason?: string;
  /** FR-2.17 — the customer used negative words: one red line right above the chat box, always shown. */
  negativeWords?: string | null;
  placeholder?: string;
}) {
  const quickReplies = useStore((s) => s.quickReplies);
  const { sendKey, quickLike, spellcheck } = usePrefs((s) => s.prefs);
  const [text, setText] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [emoji, setEmoji] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => { taRef.current?.focus(); }, [conversationId]);

  const slash = text.startsWith('/') ? text.slice(1).toLowerCase() : null;
  const matches = slash !== null ? quickReplies.filter((q) => q.shortcut.toLowerCase().includes(slash) || q.text.toLowerCase().includes(slash)).slice(0, 6) : [];

  async function send(override?: string) {
    const body = override ?? text;
    if (!body.trim() && !files.length) return;
    setSending(true); setError('');
    const fd = new FormData();
    if (body.trim()) fd.append('text', body);
    files.forEach((f) => fd.append('files', f));
    try {
      await api(`/conversations/${conversationId}/messages`, { method: 'POST', body: fd });
      setText(''); setFiles([]);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSending(false);
      taRef.current?.focus();
    }
  }

  function onKey(e: React.KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey && matches.length) { e.preventDefault(); setText(matches[0].text); return; }
    if (isSendKey(e, sendKey)) { e.preventDefault(); send(); }
  }

  function onPaste(e: React.ClipboardEvent) {
    const pasted = [...e.clipboardData.files];
    if (pasted.length) { e.preventDefault(); setFiles((f) => [...f, ...pasted]); }
  }

  return (
    <div className="composer-wrap">
      {suggestion && (
        <div className="suggestion">
          <div className="muted small">Tin trả lời gợi ý · Nhấp để chèn</div>
          <button className="link-block" onClick={() => { setText(suggestion); onSuggestionUsed(); taRef.current?.focus(); }}>{suggestion}</button>
          <button className="icon-btn close" onClick={onSuggestionUsed}>✕</button>
        </div>
      )}
      {matches.length > 0 && (
        <div className="qr-pop">
          {matches.map((q) => (
            <button key={q.id} onClick={() => { setText(q.text); taRef.current?.focus(); }}><b>/{q.shortcut}</b>{q.mine && <span className="qr-tag">của tôi</span>} {q.text}</button>
          ))}
        </div>
      )}
      {negativeWords && (
        <div className="neg-line" role="alert" title={`Từ khoá: ${negativeWords}`}>
          ⚠️ <b>Khách có dấu hiệu thái độ tiêu cực</b> — từ khoá: <i>{negativeWords}</i>
        </div>
      )}
      <div className="composer" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); setFiles((f) => [...f, ...e.dataTransfer.files]); }}>
        {files.length > 0 && (
          <div className="file-chips">
            {files.map((f, i) => (
              <span key={i} className="chip">{f.type.startsWith('image/') ? '🖼' : f.type.startsWith('audio/') ? '🎵' : f.type.startsWith('video/') ? '🎬' : '📎'} {f.name}
                <button className="icon-btn" onClick={() => setFiles(files.filter((_, j) => j !== i))}>✕</button></span>
            ))}
          </div>
        )}
        <textarea
          ref={taRef} rows={2} value={text} disabled={!!disabledReason}
          spellCheck={spellcheck}
          placeholder={disabledReason ?? keyHint(placeholder ?? 'Trả lời trong Messenger… (gõ / để chọn câu trả lời mẫu, Shift+Enter xuống dòng)', sendKey)}
          onChange={(e) => { setText(e.target.value); getSocket()?.emit('typing', { conversationId }); }}
          onKeyDown={onKey} onPaste={onPaste}
        />
        {error && <div className="error small">{error}</div>}
        <div className="composer-bar">
          <input ref={fileRef} type="file" multiple hidden accept="image/*,video/*,audio/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.zip,.txt"
            onChange={(e) => { setFiles((f) => [...f, ...(e.target.files ?? [])]); e.target.value = ''; }} />
          <button className="icon-btn" title="Đính kèm ảnh, video, âm thanh, tệp" onClick={() => fileRef.current?.click()}>📎</button>
          <span className="rel">
            <button className="icon-btn" title="Biểu tượng cảm xúc" onClick={() => setEmoji(!emoji)}>😊</button>
            {emoji && <div className="emoji-pop">{EMOJIS.map((em) => <button key={em} onClick={() => { setText(text + em); setEmoji(false); }}>{em}</button>)}</div>}
          </span>
          <button className="icon-btn" title="Câu trả lời mẫu" onClick={() => setText('/')}>💬</button>
          <span className="flex" />
          {text.trim() || files.length || !quickLike
            ? <button className="btn primary" disabled={sending || !!disabledReason || (!text.trim() && !files.length)} onClick={() => send()}>{sending ? 'Đang gửi…' : 'Gửi'}</button>
            : <button className="icon-btn big" title="Gửi 👍" disabled={sending || !!disabledReason} onClick={() => send('👍')}>👍</button>}
        </div>
      </div>
    </div>
  );
}
