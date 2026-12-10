import { create } from 'zustand';
import { api } from '../api/client';
import { themeById, themeVars } from './themes';

/**
 * spec: FR-6.13 — personal settings ("Cài đặt"). Each user's own: cached in localStorage per account
 * (applied before the server answers, no flash) and synced to the server (`/me/profile/preferences`) so they follow the user across devices.
 */
export type MsgSize = 'sm' | 'md' | 'lg' | 'xl';
export interface Prefs {
  lang: 'vi';
  font: string;
  dark: boolean;
  msgSize: MsgSize;
  greeting: boolean;
  theme: string;
  /** left menu: paths in the user's order, and the hidden ones */
  menuOrder: string[];
  menuHidden: string[];
  sound: boolean;
  desktop: boolean;
  /** 'enter': Enter gửi, Shift+Enter xuống dòng · 'ctrl': Ctrl/⌘+Enter gửi, Enter xuống dòng */
  sendKey: 'enter' | 'ctrl';
  quickLike: boolean;
  spellcheck: boolean;
}

export const DEFAULT_PREFS: Prefs = {
  lang: 'vi', font: 'system', dark: false, msgSize: 'md', greeting: true, theme: 'default',
  menuOrder: [], menuHidden: [], sound: true, desktop: true, sendKey: 'enter', quickLike: true, spellcheck: true,
};

export const FONTS: { id: string; label: string; stack: string; google?: string }[] = [
  { id: 'system', label: 'Mặc định (SF Pro)', stack: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", system-ui, Roboto, sans-serif' },
  { id: 'be-vietnam', label: 'Be Vietnam Pro', stack: '"Be Vietnam Pro", system-ui, sans-serif', google: 'Be+Vietnam+Pro:wght@400;500;600;700' },
  { id: 'inter', label: 'Inter', stack: 'Inter, system-ui, sans-serif', google: 'Inter:wght@400;500;600;700' },
  { id: 'roboto', label: 'Roboto', stack: 'Roboto, system-ui, sans-serif', google: 'Roboto:wght@400;500;700' },
  { id: 'nunito', label: 'Nunito', stack: 'Nunito, system-ui, sans-serif', google: 'Nunito:wght@400;600;700' },
  { id: 'open-sans', label: 'Open Sans', stack: '"Open Sans", system-ui, sans-serif', google: 'Open+Sans:wght@400;600;700' },
  { id: 'arial', label: 'Arial', stack: 'Arial, Helvetica, sans-serif' },
  { id: 'georgia', label: 'Georgia (có chân)', stack: 'Georgia, "Times New Roman", serif' },
];

export const MSG_SIZES: { id: MsgSize; label: string; px: number }[] = [
  { id: 'sm', label: 'Nhỏ', px: 13 }, { id: 'md', label: 'Vừa', px: 15 }, { id: 'lg', label: 'Lớn', px: 17 }, { id: 'xl', label: 'Rất lớn', px: 20 },
];

const LAST = 'inbox.prefs.last';
const keyFor = (userId: string) => `inbox.prefs.${userId}`;

function read(key: string): Partial<Prefs> | null {
  try { const v = JSON.parse(localStorage.getItem(key) ?? 'null'); return v && typeof v === 'object' ? v : null; } catch { return null; }
}
const clean = (p: Partial<Prefs> | null | undefined): Prefs => ({ ...DEFAULT_PREFS, ...(p ?? {}) });

/** Put the settings on <html>: theme colours, dark scheme, font, chat text size. */
export function applyPrefs(p: Prefs) {
  const root = document.documentElement;
  const { dark, vars } = themeVars(themeById(p.theme), p.dark);
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
  root.dataset.theme = p.theme;
  root.classList.toggle('dark', dark);
  root.style.colorScheme = dark ? 'dark' : 'light';
  const font = FONTS.find((f) => f.id === p.font) ?? FONTS[0];
  if (font.google && !document.getElementById(`font-${font.id}`)) {
    const l = document.createElement('link');
    l.id = `font-${font.id}`; l.rel = 'stylesheet';
    l.href = `https://fonts.googleapis.com/css2?family=${font.google}&display=swap`;
    document.head.appendChild(l);
  }
  root.style.setProperty('--font', font.stack);
  root.style.setProperty('--msg-size', `${(MSG_SIZES.find((s) => s.id === p.msgSize) ?? MSG_SIZES[1]).px}px`);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', vars['--card']);
}

interface PrefsState {
  prefs: Prefs;
  userId: string | null;
  /** load this account's settings: local copy now, the server's copy when it answers */
  loadFor(userId: string): Promise<void>;
  set(patch: Partial<Prefs>): void;
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;

export const usePrefs = create<PrefsState>((set, get) => ({
  prefs: clean(read(LAST)),
  userId: null,

  async loadFor(userId) {
    const local = read(keyFor(userId));
    const p = clean(local ?? read(LAST));
    set({ userId, prefs: p }); applyPrefs(p);
    try {
      const r = await api<{ preferences: Partial<Prefs> | null }>('/me/profile/preferences');
      if (get().userId !== userId) return;
      if (r.preferences) {
        const s = clean(r.preferences);
        set({ prefs: s }); applyPrefs(s);
        localStorage.setItem(keyFor(userId), JSON.stringify(s)); localStorage.setItem(LAST, JSON.stringify(s));
      } else if (local) {
        api('/me/profile/preferences', { method: 'PUT', json: { preferences: p } }).catch(() => undefined);
      }
    } catch { /* offline / older server: local copy is enough */ }
  },

  set(patch) {
    const p = { ...get().prefs, ...patch };
    set({ prefs: p }); applyPrefs(p);
    const id = get().userId;
    localStorage.setItem(LAST, JSON.stringify(p));
    if (!id) return;
    localStorage.setItem(keyFor(id), JSON.stringify(p));
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => api('/me/profile/preferences', { method: 'PUT', json: { preferences: get().prefs } }).catch(() => undefined), 600);
  },
}));

export const getPrefs = () => usePrefs.getState().prefs;

// apply the last used look right away (login screen, first paint)
applyPrefs(getPrefs());
