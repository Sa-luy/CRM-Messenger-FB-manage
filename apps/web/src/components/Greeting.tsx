import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { useStore } from '../store/store';
import { usePrefs } from '../prefs/prefs';

interface Today { messagesSent: number; conversationsReplied: number; leads: number }

const hello = (h: number) => (h < 11 ? 'Chào buổi sáng' : h < 14 ? 'Chào buổi trưa' : h < 18 ? 'Chào buổi chiều' : 'Chào buổi tối');

/** spec: FR-6.13 — greeting and today's own numbers on the inbox home (when no chat is open); off in "Cài đặt › Giao diện". */
export default function Greeting({ fallback }: { fallback: string }) {
  const me = useStore((s) => s.me);
  const on = usePrefs((s) => s.prefs.greeting);
  const [t, setT] = useState<Today | null>(null);
  useEffect(() => {
    if (!on) return;
    const load = () => api<Today>('/stats/me/today').then(setT).catch(() => undefined);
    load();
    const i = setInterval(load, 60_000);
    return () => clearInterval(i);
  }, [on]);
  if (!on) return <div className="empty-chat muted">{fallback}</div>;
  const name = me?.givenName?.trim() || me?.name.trim().split(/\s+/).pop() || '';
  const cheer = !t ? '' : t.conversationsReplied >= 20 ? 'Tuyệt vời, giữ phong độ nhé! 🔥' : t.conversationsReplied > 0 ? 'Làm tốt lắm, tiếp tục nào! 💪' : 'Chúc một ngày chốt thật nhiều đơn! 🍀';
  return (
    <div className="empty-chat">
      <div className="greet">
        <h2>{hello(new Date().getHours())}, {name} 👋</h2>
        <p className="muted">{cheer || fallback}</p>
        {t && (
          <div className="greet-stats">
            <div><b>{t.conversationsReplied}</b><span>khách đã trả lời</span></div>
            <div><b>{t.messagesSent}</b><span>tin nhắn đã gửi</span></div>
            <div><b>{t.leads}</b><span>khách tiềm năng</span></div>
          </div>
        )}
        <p className="muted small" style={{ marginTop: 10 }}>{fallback}</p>
      </div>
    </div>
  );
}
