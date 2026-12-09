import { useEffect, useRef, useState } from 'react';
import { api, mediaUrl, qs } from '../../api/client';
import { useStore } from '../../store/store';
import { timeShort } from '../../util';
import type { PostRow } from '../../types';

type PostFilter = '' | 'unread' | 'unanswered' | 'ad';
const FILTERS: { key: PostFilter; label: string }[] = [
  { key: '', label: 'Tất cả' }, { key: 'unread', label: 'Chưa đọc' }, { key: 'unanswered', label: 'Chưa trả lời' }, { key: 'ad', label: 'Bài quảng cáo' },
];

/** First line of the post, as its title. */
export const postTitle = (text: string | null) => (text ?? '').split('\n').map((l) => l.trim()).find(Boolean) || 'Bài viết không có chữ';

/** spec: FR-1.8 — comment tabs list posts (Business Suite style): latest activity, unread comments. */
export default function PostList() {
  const { tab, selectedPostId, selectPost, commentEvent } = useStore();
  const [filter, setFilter] = useState<PostFilter>('');
  const [q, setQ] = useState('');
  const [posts, setPosts] = useState<PostRow[] | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const channel = tab === 'ig_comments' ? 'INSTAGRAM' : tab === 'tt_comments' ? 'TIKTOK' : 'MESSENGER'; // FR-9.3

  const load = () => api<PostRow[]>('/comments/posts' + qs({ channel, filter, q: q.trim() || undefined })).then(setPosts).catch(() => setPosts([]));
  useEffect(() => { clearTimeout(timer.current); timer.current = setTimeout(load, q ? 300 : 0); }, [channel, filter, q]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!commentEvent.isComment) return;
    clearTimeout(timer.current); timer.current = setTimeout(load, 600);
  }, [commentEvent.n]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <aside className="conv-list">
      <div className="conv-tools">
        <input className="search" placeholder="🔍 Tìm bài viết, tên khách, nội dung bình luận…" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="chips">
          {FILTERS.map((f) => <button key={f.key} className={`chip ${filter === f.key ? 'active' : ''}`} onClick={() => setFilter(f.key)}>{f.label}</button>)}
        </div>
      </div>
      <div className="conv-items">
        {posts === null && <div className="muted pad">Đang tải…</div>}
        {posts?.length === 0 && <div className="muted pad">Chưa có bình luận nào{filter || q ? ' khớp bộ lọc' : ''}.</div>}
        {posts?.map((p) => (
          <button key={p.postId} className={`conv post-row ${selectedPostId === p.postId ? 'selected' : ''} ${p.unread ? 'unread' : ''}`} onClick={() => selectPost(p.postId)}>
            <span className="post-thumb">
              {p.image ? <img src={mediaUrl(p.image)} alt="" /> : <span>{p.isAd ? '📣' : '📝'}</span>}
              {channel === 'TIKTOK' ? <i className="fb-dot tt">♪</i> : <i className="fb-dot">f</i>}
            </span>
            <div className="conv-body">
              <div className="conv-top">
                <span className="conv-name" title={p.text ?? ''}>{postTitle(p.text)}</span>
                <span className="conv-time">{timeShort(p.lastAt)}</span>
              </div>
              <div className="conv-preview">{p.lastFrom} · {p.lastPreview}</div>
              <div className="conv-meta">
                {p.isAd && <span className="tag ad">QC</span>}
                <span className="tag" title="Số người bình luận">{p.commenters} người</span>
                {p.unanswered > 0 && <span className="tag warn" title="Số người đang chờ trả lời">{p.unanswered} chờ trả lời</span>}
              </div>
            </div>
            {p.unread > 0 && <span className="unread-dot" />}
          </button>
        ))}
      </div>
    </aside>
  );
}
