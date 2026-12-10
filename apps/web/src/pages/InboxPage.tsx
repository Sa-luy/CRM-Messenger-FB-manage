import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { Page } from '../types';
import { useParams } from 'react-router-dom';
import { useStore, Tab } from '../store/store';
import ConversationList from '../components/inbox/ConversationList';
import ChatPanel from '../components/inbox/ChatPanel';
import CustomerPanel from '../components/inbox/CustomerPanel';
import PostList from '../components/inbox/PostList';
import Greeting from '../components/Greeting';
import PostPanel from '../components/inbox/PostPanel';

const TABS: { key: Tab; label: string }[] = [
  { key: 'all', label: 'Tất cả tin nhắn' },
  { key: 'messenger', label: 'Messenger' },
  { key: 'zalo', label: 'Zalo' }, // FR-9.4 Zalo cá nhân of each sale
  { key: 'tiktok', label: 'TikTok' },
  { key: 'fb_comments', label: 'Bình luận trên Facebook' },
  { key: 'tt_comments', label: 'Bình luận trên TikTok' },
  { key: 'telegram', label: 'Telegram' }, // FR-9.5 the user's own Telegram groups: not customers, so not in "Tất cả tin nhắn"
]; // Instagram tabs hidden: the business does not use it (the channel still works if a page is connected later)

/** TikTok tabs until a TikTok Business account is connected (FR-9). */
function TikTokPending({ comments }: { comments: boolean }) {
  return (
    <div className="muted tiktok-pending">
      <div>
        <b>Chưa kết nối TikTok</b>
        <p>{comments ? 'Bình luận dưới video TikTok của shop' : 'Tin nhắn TikTok của khách'} sẽ hiện ở đây khi kết nối tài khoản TikTok doanh nghiệp.</p>
      </div>
    </div>
  );
}

export default function InboxPage() {
  const { id } = useParams();
  const { tab, setQuery, counts, selectedId, select, selectedPostId } = useStore();
  // FR-9.3 — the TikTok tabs work once a TikTok account is connected; until then they say so
  const [tiktokOn, setTiktokOn] = useState(false);
  useEffect(() => { api<Page[]>('/pages').then((p) => setTiktokOn(p.some((x) => x.channel === 'TIKTOK' && x.isActive))).catch(() => undefined); }, []);
  // FR-1.8 — comment tabs: posts with their comments, as in Business Suite
  const posts = tab === 'fb_comments' || tab === 'ig_comments' || (tab === 'tt_comments' && tiktokOn);
  const tiktok = (tab === 'tiktok' || tab === 'tt_comments') && !tiktokOn;
  // FR-9.5 — the Telegram tab is for whoever linked their own Telegram (Hồ sơ → Telegram của tôi), admins included
  const [tgAccounts, setTgAccounts] = useState<number | null>(null);
  useEffect(() => { api<unknown[]>('/telegram/accounts').then((b) => setTgAccounts(b.length)).catch(() => undefined); }, []);
  const tabs = TABS.filter((t) => t.key !== 'telegram' || !!tgAccounts);
  const noBot = tab === 'telegram' && tgAccounts === 0;

  useEffect(() => {
    if (id && id !== selectedId) select(id);
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className={`inbox ${selectedId || (posts && selectedPostId) ? 'has-chat' : ''}`}>
      <div className="inbox-main card">
        <div className="tabs">
          {tabs.map((t) => (
            <button key={t.key} className={tab === t.key ? 'tab active' : 'tab'} onClick={() => setQuery({ tab: t.key })}>
              {t.label}
              {!!counts?.[t.key] && <sup className="badge sup">{counts[t.key] > 9 ? '9+' : counts[t.key]}</sup>}
            </button>
          ))}
        </div>
        {noBot ? (
          <div className="muted tiktok-pending"><div><b>Chưa gắn Telegram</b>
            <p>Gắn Telegram của bạn và chọn nhóm nội bộ ở Hồ sơ → Telegram của tôi: tin các nhóm đó sẽ hiện ở đây, chỉ bạn thấy.</p></div></div>
        ) : tiktok ? <TikTokPending comments={tab === 'tt_comments'} /> : <div className="inbox-cols">
          {posts ? <PostList /> : <ConversationList />}
          {posts && selectedPostId ? <PostPanel key={selectedPostId} postId={selectedPostId} />
            : selectedId ? <ChatPanel key={selectedId} id={selectedId} />
            : <Greeting fallback={posts ? 'Chọn một bài viết' : 'Chọn một cuộc trò chuyện'} />}
        </div>}
      </div>
      {!tiktok && !noBot && selectedId && !(posts && selectedPostId) && <CustomerPanel key={selectedId} id={selectedId} />}
    </div>
  );
}
