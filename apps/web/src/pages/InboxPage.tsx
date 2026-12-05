import { useEffect } from 'react';
import { useParams } from 'react-router-dom';
import { useStore, Tab } from '../store/store';
import ConversationList from '../components/inbox/ConversationList';
import ChatPanel from '../components/inbox/ChatPanel';
import CustomerPanel from '../components/inbox/CustomerPanel';

const TABS: { key: Tab; label: string }[] = [
  { key: 'all', label: 'Tất cả tin nhắn' },
  { key: 'messenger', label: 'Messenger' },
  { key: 'instagram', label: 'Instagram' },
  { key: 'fb_comments', label: 'Bình luận trên Facebook' },
  { key: 'ig_comments', label: 'Bình luận trên Instagram' },
];

export default function InboxPage() {
  const { id } = useParams();
  const { tab, setQuery, counts, selectedId, select } = useStore();

  useEffect(() => {
    if (id && id !== selectedId) select(id);
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className={`inbox ${selectedId ? 'has-chat' : ''}`}>
      <div className="inbox-main card">
        <div className="tabs">
          {TABS.map((t) => (
            <button key={t.key} className={tab === t.key ? 'tab active' : 'tab'} onClick={() => setQuery({ tab: t.key })}>
              {t.label}
              {!!counts?.[t.key] && <b className="badge">{counts[t.key] > 9 ? '9+' : counts[t.key]}</b>}
            </button>
          ))}
        </div>
        <div className="inbox-cols">
          <ConversationList />
          {selectedId ? <ChatPanel key={selectedId} id={selectedId} /> : <div className="empty-chat muted">Chọn một cuộc trò chuyện</div>}
        </div>
      </div>
      {selectedId && <CustomerPanel key={selectedId} id={selectedId} />}
    </div>
  );
}
