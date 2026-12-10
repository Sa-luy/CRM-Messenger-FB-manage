import type React from 'react';
import { mediaUrl } from './api/client';

export function timeShort(iso?: string | null) {
  if (!iso) return '';
  const d = new Date(iso);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
  const diff = (now.getTime() - d.getTime()) / 86400000;
  if (diff < 7) return ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'][d.getDay()];
  return d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' });
}

export function dateTime(iso?: string | null) {
  return iso ? new Date(iso).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' }) : '';
}

const COLORS = ['#f97316', '#22c55e', '#3b82f6', '#a855f7', '#ec4899', '#14b8a6', '#eab308', '#ef4444'];

/** Channel badge on the avatar (FR-2.2): each channel has its own mark so a mixed inbox reads at a glance. */
const BADGE: Record<string, { cls: string; title: string; mark: React.ReactNode }> = {
  MESSENGER: { cls: 'ms', title: 'Messenger', mark: <svg viewBox="0 0 24 24" width="10" height="10"><path d="M3 15l6.5-6.5 3.5 3.5 8-5.5-6.5 6.5-3.5-3.5z" fill="currentColor" /></svg> },
  FB_COMMENT: { cls: 'fb', title: 'Bình luận Facebook', mark: 'f' },
  INSTAGRAM: { cls: 'ig', title: 'Instagram', mark: '◎' },
  ZALO: { cls: 'zl', title: 'Zalo', mark: 'Z' },
  TIKTOK: { cls: 'tt', title: 'TikTok', mark: '♪' },
  TELEGRAM: { cls: 'tg', title: 'Telegram', mark: <svg viewBox="0 0 24 24" width="10" height="10"><path d="M21 4L2.5 11.2l5.6 2 2.1 6.6 3.2-3.6 5 3.8z" fill="currentColor" /></svg> }, // FR-9.5
};
export const channelBadgeKey = (channel?: string, type?: string) =>
  channel === 'MESSENGER' && type === 'COMMENT' ? 'FB_COMMENT' : channel ?? 'MESSENGER';

export function Avatar({ name, url, size = 40, badge }: { name?: string | null; url?: string | null; size?: number; badge?: string }) {
  const initials = (name ?? '?').split(' ').filter(Boolean).slice(-2).map((w) => w[0]).join('').toUpperCase();
  const color = COLORS[(name ?? '').split('').reduce((s, c) => s + c.charCodeAt(0), 0) % COLORS.length];
  return (
    <span className="avatar" style={{ width: size, height: size, fontSize: size * 0.38, background: url ? undefined : color }}>
      {url ? <img src={mediaUrl(url)} alt="" /> : initials}
      {badge && BADGE[badge] && <span className={`avatar-badge ${BADGE[badge].cls}`} title={BADGE[badge].title}>{BADGE[badge].mark}</span>}
    </span>
  );
}

export const STATUS_LABEL: Record<string, string> = { ONLINE: 'Đang có mặt', BUSY: 'Bận', AWAY: 'Vắng mặt', OFFLINE: 'Ngoại tuyến' };
export const STATUS_COLOR: Record<string, string> = { ONLINE: '#22c55e', BUSY: '#f59e0b', AWAY: '#94a3b8', OFFLINE: '#cbd5e1' };

/** Lead push states (CRM / Google Sheet). */
export const PUSH_LABEL = { PENDING: 'Chờ gửi', SENT: 'Đã gửi', FAILED: 'Lỗi', SKIPPED: 'Trùng SĐT' } as const;
/** CRM label: a waiting lead says why it waits when the CRM is switched off. */
export const crmLabel = (l: { pushStatus: keyof typeof PUSH_LABEL; crmOff?: boolean }) =>
  l.pushStatus === 'PENDING' && l.crmOff ? 'CRM đang tắt' : PUSH_LABEL[l.pushStatus];
export const crmTitle = (l: { pushStatus: string; crmOff?: boolean; lastError: string | null }) =>
  l.lastError ?? (l.pushStatus === 'PENDING' && l.crmOff ? 'CRM chưa bật trong Quản trị → Tích hợp. Khi bật, hệ thống kiểm tra trùng SĐT trước khi gửi.' : '');
