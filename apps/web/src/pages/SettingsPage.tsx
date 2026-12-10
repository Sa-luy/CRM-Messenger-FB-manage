import { useState } from 'react';
import { useStore } from '../store/store';
import { DEFAULT_PREFS, FONTS, MSG_SIZES, type Prefs, usePrefs } from '../prefs/prefs';
import { GROUP_LABEL, THEMES, type Theme, type ThemeGroup, themeById, themeVars } from '../prefs/themes';
import { MENU_LOCKED, menuFor } from '../components/layout/AdminShell';
import { Icon } from '../components/layout/Icon';
import { beep } from '../notify';

/** spec: FR-6.13 — "Cài đặt": each user's own look, menu, notifications and composer. */
type Tab = 'look' | 'menu' | 'notify' | 'compose';
const TABS: [Tab, string][] = [['look', 'Giao diện'], ['menu', 'Menu'], ['notify', 'Thông báo'], ['compose', 'Soạn tin']];

function Toggle({ on, onChange, disabled, label }: { on: boolean; onChange: (v: boolean) => void; disabled?: boolean; label: string }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} className={`toggle ${on ? 'on' : ''}`} disabled={disabled} onClick={() => onChange(!on)} />;
}

function Row({ label, hint, children }: { label: React.ReactNode; hint?: React.ReactNode; children: React.ReactNode }) {
  return <div className="prefs-row"><span>{label}{hint && <small>{hint}</small>}</span>{children}</div>;
}

export default function SettingsPage() {
  const [tab, setTab] = useState<Tab>('look');
  return (
    <div className="prefs">
      <div className="prefs-tabs" role="tablist">
        {TABS.map(([id, label]) => <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>{label}</button>)}
      </div>
      {tab === 'look' && <LookTab />}
      {tab === 'menu' && <MenuTab />}
      {tab === 'notify' && <NotifyTab />}
      {tab === 'compose' && <ComposeTab />}
    </div>
  );
}

function LookTab() {
  const { prefs: p, set } = usePrefs();
  const theme = themeById(p.theme);
  const groups: ThemeGroup[] = ['default', 'light', 'dark', 'bootswatch'];
  return (
    <>
      <div className="prefs-card">
        <div className="prefs-2">
          <label>Ngôn ngữ
            <select value={p.lang} onChange={() => undefined}>
              <option value="vi">Tiếng Việt</option>
              <option value="en" disabled>English (sắp có)</option>
            </select>
          </label>
          <label>Phông chữ
            <select value={p.font} onChange={(e) => set({ font: e.target.value })}>
              {FONTS.map((f) => <option key={f.id} value={f.id} style={{ fontFamily: f.stack }}>{f.label}</option>)}
            </select>
          </label>
        </div>
        <Row label={<b>🌙 Chế độ tối</b>} hint={theme.dark ? `Theme “${theme.name}” luôn là nền tối` : undefined}>
          <Toggle label="Chế độ tối" on={p.dark || !!theme.dark} disabled={!!theme.dark} onChange={(dark) => set({ dark })} />
        </Row>
        <Row label="Cỡ chữ tin nhắn">
          <div className="segs">
            {MSG_SIZES.map((s) => <button key={s.id} className={p.msgSize === s.id ? 'on' : ''} onClick={() => set({ msgSize: s.id })}>{s.label}</button>)}
          </div>
        </Row>
        <Row label="Hiện lời chào và thành tích ở màn hình chính">
          <Toggle label="Hiện lời chào" on={p.greeting} onChange={(greeting) => set({ greeting })} />
        </Row>
      </div>

      <div className="prefs-card pad">
        <h4 className="theme-head">Giao diện<span>· {theme.name}</span></h4>
        {groups.map((g) => (
          <div key={g}>
            {g !== 'default' && <div className="theme-group">{GROUP_LABEL[g]}</div>}
            <div className="theme-grid">
              {THEMES.filter((t) => t.group === g).map((t) => <ThemeCard key={t.id} t={t} on={t.id === p.theme} onPick={() => set({ theme: t.id })} />)}
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

function ThemeCard({ t, on, onPick }: { t: Theme; on: boolean; onPick: () => void }) {
  const v = themeVars(t, false).vars;
  const style = { '--t-bg': v['--app-bg'], '--t-card': v['--card'], '--t-text': v['--text'] } as React.CSSProperties;
  return (
    <button className={`theme-card ${on ? 'on' : ''}`} style={style} onClick={onPick} aria-pressed={on} title={t.name}>
      <div className="sw"><i style={{ background: v['--blue'] }} /><i style={{ background: t.accent2 }} /><i style={{ background: v['--card'] }} /></div>
      <b>{t.name}</b>
    </button>
  );
}

function MenuTab() {
  const me = useStore((s) => s.me);
  const { prefs: p, set } = usePrefs();
  const items = menuFor(me, p, true);
  const [drag, setDrag] = useState<number | null>(null);

  const move = (from: number, to: number) => {
    if (to < 0 || to >= items.length || from === to) return;
    const order = items.map((i) => i.to);
    const [x] = order.splice(from, 1); order.splice(to, 0, x);
    set({ menuOrder: order });
  };
  const toggle = (to: string, show: boolean) =>
    set({ menuHidden: show ? p.menuHidden.filter((h) => h !== to) : [...new Set([...p.menuHidden, to])] });

  return (
    <div className="prefs-card pad">
      <div className="muted small">Bật/tắt và kéo thả (hoặc dùng mũi tên) để sắp xếp menu bên trái. Chỉ hiện các mục bạn có quyền dùng.</div>
      <ul className="menu-edit" style={{ padding: 0, margin: '8px 0 0' }}>
        {items.map((it, i) => {
          const shown = it.to === MENU_LOCKED || !p.menuHidden.includes(it.to);
          return (
            <li key={it.to} className={`${shown ? '' : 'off'} ${drag === i ? 'dragging' : ''}`} draggable
              onDragStart={() => setDrag(i)} onDragEnd={() => setDrag(null)}
              onDragOver={(e) => e.preventDefault()} onDrop={() => { if (drag !== null) move(drag, i); setDrag(null); }}>
              <span className="grip" title="Kéo để sắp xếp"><Icon name="grip" size={16} /></span>
              <span><Icon name={it.icon} /> {it.label}{it.to === MENU_LOCKED && <small className="muted">(luôn hiện)</small>}</span>
              <button className="icon-btn" disabled={i === 0} onClick={() => move(i, i - 1)} aria-label="Lên"><Icon name="up" size={16} /></button>
              <button className="icon-btn" disabled={i === items.length - 1} onClick={() => move(i, i + 1)} aria-label="Xuống"><Icon name="down" size={16} /></button>
              <Toggle label={`Hiện ${it.label}`} on={shown} disabled={it.to === MENU_LOCKED} onChange={(v) => toggle(it.to, v)} />
            </li>
          );
        })}
      </ul>
      <div className="prefs-foot">
        <span className="muted small">Thay đổi được lưu ngay.</span>
        <button className="btn" onClick={() => set({ menuOrder: DEFAULT_PREFS.menuOrder, menuHidden: DEFAULT_PREFS.menuHidden })}>Khôi phục mặc định</button>
      </div>
    </div>
  );
}

function NotifyTab() {
  const { prefs: p, set } = usePrefs();
  const supported = 'Notification' in window;
  const [perm, setPerm] = useState(supported ? Notification.permission : 'denied');

  async function setDesktop(on: boolean) {
    if (on && supported && Notification.permission === 'default') setPerm(await Notification.requestPermission());
    set({ desktop: on });
  }
  const permHint = !supported ? 'Trình duyệt này không hỗ trợ thông báo.'
    : perm === 'denied' ? 'Trình duyệt đang chặn thông báo của trang này — bật lại trong biểu tượng ổ khoá cạnh thanh địa chỉ.'
    : perm === 'default' && p.desktop ? 'Chưa cấp quyền — bật lại công tắc để trình duyệt hỏi.'
    : 'Hiện khi có tin mới lúc bạn đang ở tab/cửa sổ khác.';

  return (
    <div className="prefs-card">
      <Row label="🔔 Âm báo khi có tin nhắn mới" hint="Tiếng “bíp” ngắn khi có tin hoặc hội thoại mới được giao.">
        <span className="row gap">
          <button className="link small" onClick={beep}>Nghe thử</button>
          <Toggle label="Âm báo" on={p.sound} onChange={(sound) => set({ sound })} />
        </span>
      </Row>
      <Row label="🖥️ Hiện thông báo trên máy tính" hint={permHint}>
        <Toggle label="Thông báo máy tính" on={p.desktop && perm !== 'denied'} disabled={!supported} onChange={setDesktop} />
      </Row>
      <div className="prefs-row"><small>Cảnh báo khẩn của quản trị (khách chờ lâu, tồn đọng) vẫn luôn kêu và hiện để không bị bỏ lỡ.</small></div>
    </div>
  );
}

function ComposeTab() {
  const { prefs: p, set } = usePrefs();
  const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl';
  const opts: [Prefs['sendKey'], React.ReactNode][] = [
    ['enter', <><kbd>Enter</kbd> để gửi, <kbd>Shift</kbd>+<kbd>Enter</kbd> xuống dòng</>],
    ['ctrl', <><kbd>{mod}</kbd>+<kbd>Enter</kbd> để gửi, <kbd>Enter</kbd> xuống dòng</>],
  ];
  return (
    <div className="prefs-card">
      <Row label="Phím gửi tin">
        <select value={p.sendKey} onChange={(e) => set({ sendKey: e.target.value as Prefs['sendKey'] })} aria-label="Phím gửi tin">
          <option value="enter">Enter gửi · Shift+Enter xuống dòng</option>
          <option value="ctrl">{mod}+Enter gửi · Enter xuống dòng</option>
        </select>
      </Row>
      <div className="prefs-row"><small>{opts.find(([k]) => k === p.sendKey)?.[1]}. Khi đang hiện danh sách tin mẫu (gõ “/”), <kbd>Enter</kbd> chọn tin mẫu đầu tiên.</small></div>
      <Row label="Nút gửi nhanh 👍 khi ô soạn tin trống">
        <Toggle label="Nút 👍" on={p.quickLike} onChange={(quickLike) => set({ quickLike })} />
      </Row>
      <Row label="Kiểm tra chính tả khi soạn tin" hint="Gạch chân chữ sai theo từ điển của trình duyệt.">
        <Toggle label="Kiểm tra chính tả" on={p.spellcheck} onChange={(spellcheck) => set({ spellcheck })} />
      </Row>
    </div>
  );
}
