// spec: FR-2.16 — browser notification + short beep; FR-6.13 — each user can turn either off in "Cài đặt › Thông báo"
import { getPrefs } from './prefs/prefs';

let ctx: AudioContext | null = null;

export function beep() {
  try {
    ctx ??= new AudioContext();
    const o = ctx.createOscillator(); const g = ctx.createGain();
    o.frequency.value = 880; g.gain.value = 0.08;
    o.connect(g); g.connect(ctx.destination);
    o.start(); o.stop(ctx.currentTime + 0.18);
  } catch { /* ignore */ }
}

export function requestNotifyPermission() {
  if (!getPrefs().desktop) return;
  if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission();
}

export function notify(title: string, body: string, onClick?: () => void) {
  const p = getPrefs();
  if (p.sound) beep();
  if (!p.desktop || !('Notification' in window) || Notification.permission !== 'granted' || !document.hidden) return;
  const n = new Notification(title, { body, tag: title, icon: '/icon-192.png' });
  n.onclick = () => { window.focus(); onClick?.(); n.close(); };
}

/** FR-4.16 — urgent: three beeps and a system notification even while the app is open. */
export function notifyUrgent(title: string, body: string) {
  [0, 250, 500].forEach((ms) => setTimeout(beep, ms));
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const n = new Notification(title, { body, tag: `alert:${title}`, requireInteraction: true, icon: '/icon-192.png' });
  n.onclick = () => { window.focus(); n.close(); };
}
