/** spec: FR-6.13 — colour themes for "Cài đặt › Giao diện". Each theme gives a few base colours; the rest is derived. */
export type ThemeGroup = 'default' | 'light' | 'dark' | 'bootswatch';
export interface Theme {
  id: string; name: string; group: ThemeGroup;
  /** main accent (buttons, active menu, own chat bubbles) and a second accent (preview dot) */
  accent: string; accent2: string;
  /** dark surfaces: always dark, whatever "Chế độ tối" says */
  dark?: boolean;
  /** page background and card/panel surface; derived when left out */
  bg?: string; card?: string; text?: string;
}

export const GROUP_LABEL: Record<ThemeGroup, string> = { default: 'Mặc định', light: 'Sáng', dark: 'Tối', bootswatch: 'Kiểu Bootswatch' };

export const THEMES: Theme[] = [
  { id: 'default', name: 'Mặc định', group: 'default', accent: '#0866ff', accent2: '#7c5cff' },

  { id: 'aurora', name: 'Aurora', group: 'light', accent: '#6366f1', accent2: '#ec4899' },
  { id: 'ocean-breeze', name: 'Ocean Breeze', group: 'light', accent: '#0284c7', accent2: '#14b8a6' },
  { id: 'mint-fresh', name: 'Mint Fresh', group: 'light', accent: '#059669', accent2: '#06b6d4' },
  { id: 'sakura', name: 'Sakura', group: 'light', accent: '#db2777', accent2: '#8b5cf6' },
  { id: 'sunset-peach', name: 'Sunset Peach', group: 'light', accent: '#ea580c', accent2: '#e11d48' },
  { id: 'lavender-mist', name: 'Lavender Mist', group: 'light', accent: '#7c3aed', accent2: '#06b6d4' },
  { id: 'nordic-snow', name: 'Nordic Snow', group: 'light', accent: '#2563eb', accent2: '#475569' },
  { id: 'sand-dune', name: 'Sand Dune', group: 'light', accent: '#b45309', accent2: '#0f766e', bg: '#f7f1e6' },
  { id: 'citrus', name: 'Citrus', group: 'light', accent: '#4d7c0f', accent2: '#ca8a04', bg: '#f6f8ea' },
  { id: 'paper-mono', name: 'Paper Mono', group: 'light', accent: '#111827', accent2: '#6b7280', bg: '#f4f4f5' },

  { id: 'midnight-indigo', name: 'Midnight Indigo', group: 'dark', dark: true, accent: '#818cf8', accent2: '#f472b6', bg: '#0f1024', card: '#181a33' },
  { id: 'cyber-neon', name: 'Cyber Neon', group: 'dark', dark: true, accent: '#22d3ee', accent2: '#e879f9', bg: '#070a14', card: '#0f1424' },
  { id: 'deep-sea', name: 'Deep Sea', group: 'dark', dark: true, accent: '#2dd4bf', accent2: '#38bdf8', bg: '#04161c', card: '#0a2229' },
  { id: 'forest-night', name: 'Forest Night', group: 'dark', dark: true, accent: '#4ade80', accent2: '#a3e635', bg: '#0a1510', card: '#12211a' },
  { id: 'velvet-plum', name: 'Velvet Plum', group: 'dark', dark: true, accent: '#c084fc', accent2: '#fb7185', bg: '#1a0f1f', card: '#26172d' },
  { id: 'graphite', name: 'Graphite', group: 'dark', dark: true, accent: '#fb923c', accent2: '#a78bfa', bg: '#18181b', card: '#232326' },
  { id: 'nebula-glass', name: 'Nebula Glass', group: 'dark', dark: true, accent: '#a78bfa', accent2: '#22d3ee', bg: '#11132a', card: '#1b1e3b' },
  { id: 'ember', name: 'Ember', group: 'dark', dark: true, accent: '#f87171', accent2: '#fbbf24', bg: '#1a0d0b', card: '#261513' },
  { id: 'royal-gold', name: 'Royal Gold', group: 'dark', dark: true, accent: '#eab308', accent2: '#e5e7eb', bg: '#0f0d07', card: '#1c1a10' },
  { id: 'arctic-night', name: 'Arctic Night', group: 'dark', dark: true, accent: '#7dd3fc', accent2: '#c4b5fd', bg: '#0f172a', card: '#1e293b' },

  { id: 'bootstrap', name: 'Bootstrap', group: 'bootswatch', accent: '#0d6efd', accent2: '#6610f2' },
  { id: 'cerulean', name: 'Cerulean', group: 'bootswatch', accent: '#2fa4e7', accent2: '#033c73' },
  { id: 'cosmo', name: 'Cosmo', group: 'bootswatch', accent: '#2780e3', accent2: '#9954bb' },
  { id: 'flatly', name: 'Flatly', group: 'bootswatch', accent: '#2c3e50', accent2: '#18bc9c' },
  { id: 'journal', name: 'Journal', group: 'bootswatch', accent: '#eb6864', accent2: '#336699', bg: '#fbf7f5' },
  { id: 'litera', name: 'Litera', group: 'bootswatch', accent: '#4582ec', accent2: '#02b875' },
  { id: 'lumen', name: 'Lumen', group: 'bootswatch', accent: '#158cba', accent2: '#28b62c' },
  { id: 'lux', name: 'Lux', group: 'bootswatch', accent: '#1a1a1a', accent2: '#919aa1', bg: '#f7f7f9' },
  { id: 'materia', name: 'Materia', group: 'bootswatch', accent: '#2196f3', accent2: '#9c27b0' },
  { id: 'minty', name: 'Minty', group: 'bootswatch', accent: '#5fae98', accent2: '#f3969a' },
  { id: 'morph', name: 'Morph', group: 'bootswatch', accent: '#378dfc', accent2: '#5b62f4', bg: '#d9e3f1', card: '#eef3fa' },
  { id: 'pulse', name: 'Pulse', group: 'bootswatch', accent: '#593196', accent2: '#a991d4' },
  { id: 'sandstone', name: 'Sandstone', group: 'bootswatch', accent: '#325d88', accent2: '#93c54b', bg: '#f8f5f0' },
  { id: 'simplex', name: 'Simplex', group: 'bootswatch', accent: '#d9230f', accent2: '#029acf', bg: '#fcfcfc' },
  { id: 'sketchy', name: 'Sketchy', group: 'bootswatch', accent: '#333333', accent2: '#17a2b8' },
  { id: 'spacelab', name: 'Spacelab', group: 'bootswatch', accent: '#446e9b', accent2: '#3cb521' },
  { id: 'united', name: 'United', group: 'bootswatch', accent: '#e95420', accent2: '#772953' },
  { id: 'yeti', name: 'Yeti', group: 'bootswatch', accent: '#008cba', accent2: '#43ac6a' },
  { id: 'zephyr', name: 'Zephyr', group: 'bootswatch', accent: '#3459e6', accent2: '#2fb380' },
  { id: 'cyborg', name: 'Cyborg', group: 'bootswatch', dark: true, accent: '#2a9fd6', accent2: '#9933cc', bg: '#060606', card: '#1c1c1c' },
  { id: 'darkly', name: 'Darkly', group: 'bootswatch', dark: true, accent: '#00bc8c', accent2: '#3498db', bg: '#222222', card: '#303030' },
  { id: 'quartz', name: 'Quartz', group: 'bootswatch', dark: true, accent: '#e83283', accent2: '#39cbfb', bg: '#3b2c85', card: '#4a3b96' },
  { id: 'slate', name: 'Slate', group: 'bootswatch', dark: true, accent: '#5bc0de', accent2: '#ee5f5b', bg: '#272b30', card: '#32383e' },
  { id: 'solar', name: 'Solar', group: 'bootswatch', dark: true, accent: '#b58900', accent2: '#2aa198', bg: '#002b36', card: '#073642', text: '#d5dfe1' },
  { id: 'superhero', name: 'Superhero', group: 'bootswatch', dark: true, accent: '#df6919', accent2: '#4c9be8', bg: '#0f2537', card: '#20374c' },
  { id: 'vapor', name: 'Vapor', group: 'bootswatch', dark: true, accent: '#ea39b8', accent2: '#32fbe2', bg: '#1a0933', card: '#2a1050' },
];

export const themeById = (id: string) => THEMES.find((t) => t.id === id) ?? THEMES[0];

// ---- colour helpers ----
const hex = (c: string) => { const h = c.replace('#', ''); const f = h.length === 3 ? h.split('').map((x) => x + x).join('') : h; return [0, 2, 4].map((i) => parseInt(f.slice(i, i + 2), 16)); };
const toHex = (rgb: number[]) => '#' + rgb.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
/** a·w + b·(1−w) */
export const mix = (a: string, b: string, w: number) => { const x = hex(a), y = hex(b); return toHex(x.map((v, i) => v * w + y[i] * (1 - w))); };
const lum = (c: string) => { const [r, g, b] = hex(c).map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
/** text colour on top of an accent: white unless black reads clearly better */
export const onColor = (c: string) => (contrast(c, '#ffffff') >= 3 || contrast(c, '#ffffff') >= contrast(c, '#111111') ? '#ffffff' : '#111111');

/** CSS variables for a theme. `wantDark` = the "Chế độ tối" switch; dark themes are dark either way. */
export function themeVars(t: Theme, wantDark: boolean): { dark: boolean; vars: Record<string, string> } {
  const dark = !!t.dark || wantDark;
  let accent = t.accent;
  let bg: string, card: string, text: string, muted: string, line: string, appBg: string;
  if (t.dark) {
    bg = t.bg!; card = t.card!; text = t.text ?? '#e6e8ee';
    muted = mix(text, card, 0.62); line = mix(text, card, 0.16); appBg = bg;
  } else if (dark) {
    // a light theme in dark mode: neutral dark surfaces, the theme's accent lifted for contrast
    bg = mix(t.accent, '#121316', 0.06); card = mix(t.accent, '#1d1f24', 0.05); text = '#e4e6eb';
    muted = '#a8adb6'; line = mix(text, card, 0.15); appBg = bg;
    if (contrast(accent, card) < 3.2) accent = mix(accent, '#ffffff', 0.6);
  } else {
    card = t.card ?? '#ffffff'; text = t.text ?? '#1c1e21'; muted = '#65676b'; line = mix(t.accent, '#dfe3e8', 0.08);
    appBg = t.bg ?? mix(t.accent, '#f6f7f9', 0.05);
    bg = t.id === 'default' ? 'linear-gradient(120deg, #eef3fb 0%, #f6f1fa 50%, #fdf3ef 100%)' : t.bg ?? `linear-gradient(120deg, ${mix(t.accent, '#f6f7f9', 0.07)} 0%, ${mix(t.accent2, '#f8f8fa', 0.07)} 100%)`;
    if (t.id === 'default') appBg = '#f6f7f9';
  }
  return {
    dark,
    vars: {
      '--blue': accent, '--blue-dark': mix(accent, dark ? '#ffffff' : '#000000', 0.85), '--blue-soft': mix(accent, card, dark ? 0.22 : 0.12),
      '--accent2': t.accent2, '--on-accent': onColor(accent),
      '--bg': bg, '--app-bg': appBg, '--card': card, '--text': text, '--text2': mix(text, card, 0.82), '--muted': muted,
      '--line': line, '--line-soft': mix(line, card, 0.6), '--hover': mix(text, card, dark ? 0.08 : 0.05),
      '--in-bubble': mix(text, card, dark ? 0.12 : 0.06),
    },
  };
}
