import { create } from 'zustand';
import { api, auth, qs } from '../api/client';
import { connectSocket, disconnectSocket } from '../api/socket';
import { notify, notifyUrgent } from '../notify';
import { type AgentStatus, type AppAlert, type Conversation, type Counts, type Label, type Message, type PresenceRow, type QuickReply, type StaffMessage, type User, isAdmin } from '../types';

export type Tab = 'all' | 'messenger' | 'instagram' | 'tiktok' | 'zalo' | 'fb_comments' | 'ig_comments' | 'tt_comments' | 'telegram';
export type Filter = '' | 'unread' | 'starred' | 'ad' | 'mine' | 'queue' | 'done' | 'archived' | 'spam';

interface State {
  me: User | null;
  /** FR-6.14 — every account (names + profile pictures), for staff avatars everywhere. */
  users: User[];
  refreshUsers(): Promise<void>;
  /** FR-6.15 — staff chat: unread total (menu badge) and the chat open on screen right now ('team' / user id). */
  staffUnread: number;
  staffOpen: string | null;
  setStaffOpen(w: string | null): void;
  loadStaffUnread(): Promise<void>;
  myStatus: AgentStatus;
  presence: PresenceRow[];
  labels: Label[];
  quickReplies: QuickReply[];
  // inbox
  tab: Tab; filter: Filter; labelId: string; assigneeId: string; q: string;
  conversations: Conversation[]; nextCursor: string | null; loadingList: boolean;
  counts: Counts | null;
  selectedId: string | null;
  /** FR-1.8 — comment tabs show posts; the open one. */
  selectedPostId: string | null;
  selectPost(postId: string | null): void;
  /** Bumped by socket events so the post list / open post can refetch (isComment: a COMMENT conversation changed). */
  commentEvent: { n: number; conversationId: string; isComment: boolean };
  messages: Record<string, Message[]>;
  leadVersion: Record<string, number>;
  /** Customer panel shown as an overlay on narrow screens. */
  sideOpen: boolean;
  setSideOpen(v: boolean): void;
  /** FR-4.16 — urgent alerts (bell list) and the ones popped up on screen right now. */
  alerts: AppAlert[];
  toasts: AppAlert[];
  loadAlerts(): Promise<void>;
  readAlerts(): Promise<void>;
  dismissToast(id: string): void;

  login(email: string, password: string): Promise<void>;
  logout(): void;
  bootstrap(): Promise<void>;
  setStatus(s: AgentStatus): void;
  setQuery(p: Partial<Pick<State, 'tab' | 'filter' | 'labelId' | 'assigneeId' | 'q'>>): void;
  loadConversations(more?: boolean): Promise<void>;
  loadCounts(): Promise<void>;
  select(id: string | null): Promise<void>;
  loadMessages(id: string): Promise<void>;
  upsertConversation(c: Conversation): void;
  /** FR-2.18 — drop erased conversations from the list (and close the open one). */
  removeConversations(ids: string[]): void;
  upsertMessage(m: Message): void;
  refreshCatalog(): Promise<void>;
}

const sortConvs = (list: Conversation[]) =>
  [...list].sort((a, b) => new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime());

let countsTimer: ReturnType<typeof setTimeout> | undefined;

const TOAST_MAX = 3;
const TOAST_MS = 3 * 60_000;

/** FR-1.8 — a comment thread already turned into a Messenger chat stays out of the inbox (it is handled in the DM). */
const movedToDm = (c: Conversation) => c.type === 'COMMENT' && !!(c.linkedConversationId || c.privateRepliedAt);

/** Does a conversation pushed over the socket belong to the list the user is looking at? (mirrors the server filters) */
function matchesView(c: Conversation, v: Pick<State, 'tab' | 'filter' | 'labelId' | 'assigneeId' | 'me'>): boolean {
  const tabs: Record<string, [Conversation['channel'], Conversation['type']]> = {
    messenger: ['MESSENGER', 'DM'], instagram: ['INSTAGRAM', 'DM'], fb_comments: ['MESSENGER', 'COMMENT'], ig_comments: ['INSTAGRAM', 'COMMENT'],
    tiktok: ['TIKTOK', 'DM'], tt_comments: ['TIKTOK', 'COMMENT'], zalo: ['ZALO', 'DM'], telegram: ['TELEGRAM', 'DM'],
  };
  const t = tabs[v.tab];
  // FR-2.2 "Tất cả tin nhắn": customers' chats only (no comments, no Telegram — FR-9.5)
  if (t ? c.channel !== t[0] || c.type !== t[1] : c.type !== 'DM' || c.channel === 'TELEGRAM') return false;
  if (v.labelId && !c.labels?.some((l) => l.id === v.labelId)) return false;
  if (v.assigneeId && c.assigneeId !== v.assigneeId) return false;
  switch (v.filter) {
    case 'unread': return c.unreadCount > 0;
    case 'starred': return !!c.starred;
    case 'ad': return !!c.adId;
    case 'mine': return c.assigneeId === v.me?.id;
    case 'queue': return c.status === 'QUEUED';
    case 'done': return c.status === 'DONE';
    case 'archived': return c.status === 'ARCHIVED';
    case 'spam': return c.status === 'SPAM';
    default: return true;
  }
}

export const useStore = create<State>((set, get) => ({
  me: null, myStatus: 'OFFLINE', presence: [],
  users: [], staffUnread: 0, staffOpen: null,
  async refreshUsers() {
    const users = await api<User[]>('/users');
    const me = users.find((u) => u.id === get().me?.id);
    set({ users, ...(me ? { me } : {}) });
  },
  setStaffOpen(w) { set({ staffOpen: w }); },
  async loadStaffUnread() {
    const r = await api<{ total: number }>('/staff-chat/unread').catch(() => null);
    if (r) set({ staffUnread: r.total });
  }, labels: [], quickReplies: [],
  tab: 'all', filter: '', labelId: '', assigneeId: '', q: '',
  conversations: [], nextCursor: null, loadingList: false, counts: null,
  selectedId: null, messages: {}, leadVersion: {}, sideOpen: false,
  selectedPostId: null, commentEvent: { n: 0, conversationId: '', isComment: false },
  selectPost(postId) {
    if (postId) { set({ selectedId: null, sideOpen: false }); history.replaceState(null, '', '/inbox'); }
    set({ selectedPostId: postId });
  },
  setSideOpen(v) { set({ sideOpen: v }); },
  alerts: [], toasts: [],
  async loadAlerts() { set({ alerts: await api<AppAlert[]>('/alerts').catch(() => []) }); },
  async readAlerts() {
    set({ alerts: get().alerts.map((a) => ({ ...a, readAt: a.readAt ?? new Date().toISOString() })) });
    await api('/alerts/read', { method: 'POST' }).catch(() => undefined);
  },
  dismissToast(id) { set({ toasts: get().toasts.filter((t) => t.id !== id) }); },

  async login(email, password) {
    const r = await api<{ token: string; user: User }>('/auth/login', { method: 'POST', json: { email, password } });
    auth.set(r.token);
    set({ me: r.user });
  },

  async logout() {
    // Go offline right away (no 60s reconnect grace) so routing stops assigning to this agent.
    if (get().me) await api('/me/logout', { method: 'POST' }).catch(() => {});
    disconnectSocket();
    auth.set(null);
    set({ me: null, conversations: [], messages: {}, selectedId: null });
    location.href = '/login';
  },

  async bootstrap() {
    const me = await api<User & { status: AgentStatus }>('/me');
    const users = await api<User[]>('/users');
    set({ users, me: users.find((u) => u.id === me.id) ?? (me as User), myStatus: me.status });
    await get().refreshCatalog();
    const s = connectSocket();
    const bumpComment = (conversationId: string, isComment: boolean) =>
      set({ commentEvent: { n: get().commentEvent.n + 1, conversationId, isComment } });
    s.on('connect', () => { get().loadConversations(); get().loadCounts(); get().loadStaffUnread(); api<PresenceRow[]>('/presence').then((presence) => set({ presence })); });
    // FR-6.14 — someone changed their name / picture
    s.on('staff.update', () => { get().refreshUsers().catch(() => undefined); api<PresenceRow[]>('/presence').then((presence) => set({ presence })); });
    // FR-6.15 — staff chat: badge + sound unless that chat is open and visible (the chat page marks it read itself)
    s.on('staff.message', (m: StaffMessage) => {
      const me = get().me;
      if (!me || m.senderId === me.id) return;
      const withId = m.channel === 'team' ? 'team' : m.channel.split(':').slice(1).find((id) => id !== me.id)!;
      if (get().staffOpen === withId && !document.hidden) return;
      set({ staffUnread: get().staffUnread + 1 });
      const from = get().users.find((u) => u.id === m.senderId)?.name ?? 'Đồng nghiệp';
      notify(m.channel === 'team' ? `${from} · Kênh chung` : `${from} nhắn bạn`, m.text ?? '[Tệp đính kèm]', () => { location.href = `/team-chat/${withId}`; });
    });
    s.on('staff.read', () => get().loadStaffUnread());
    s.on('presence.update', (e: { userId: string; status: AgentStatus }) => {
      if (e.userId === get().me?.id) set({ myStatus: e.status });
      api<PresenceRow[]>('/presence').then((presence) => set({ presence }));
    });
    s.on('conversation.upsert', (c: Conversation) => {
      const me = get().me!;
      const before = get().conversations.find((x) => x.id === c.id);
      get().upsertConversation(c);
      if (c.type === 'COMMENT') bumpComment(c.id, true);
      if (c.assigneeId === me.id && before?.assigneeId !== me.id) {
        notify('Cuộc trò chuyện mới được giao', c.contact?.name ?? 'Khách hàng', () => get().select(c.id));
      }
      clearTimeout(countsTimer);
      countsTimer = setTimeout(() => get().loadCounts(), 400);
    });
    s.on('conversation.removed', (e: { conversationIds: string[] }) => get().removeConversations(e.conversationIds));
    s.on('message.new', (m: Message) => {
      get().upsertMessage(m);
      bumpComment(m.conversationId, false);
      const conv = get().conversations.find((c) => c.id === m.conversationId);
      if (m.direction === 'IN') {
        if (get().selectedId === m.conversationId && !document.hidden) {
          api(`/conversations/${m.conversationId}/read`, { method: 'POST' }).catch(() => undefined);
        } else if (conv?.assigneeId === get().me?.id) {
          notify(conv?.contact?.name ?? 'Tin nhắn mới', m.text ?? '[Tệp đính kèm]', () => get().select(m.conversationId));
        }
      }
    });
    s.on('message.status', (e: { conversationId: string; messageIds: string[]; status: Message['status'] }) => {
      const list = get().messages[e.conversationId];
      if (!list) return;
      set({ messages: { ...get().messages, [e.conversationId]: list.map((m) => (e.messageIds.includes(m.id) ? { ...m, status: e.status } : m)) } });
    });
    s.on('lead.update', (e: { conversationId?: string }) => {
      if (e.conversationId) set({ leadVersion: { ...get().leadVersion, [e.conversationId]: (get().leadVersion[e.conversationId] ?? 0) + 1 } });
    });
    s.on('alert', (a: AppAlert) => {
      // FR-4.16 — at most 3 pop-ups (newest on top); each closes by hand or by itself after 3 minutes (still in the bell)
      set({ alerts: [a, ...get().alerts].slice(0, 50), toasts: [a, ...get().toasts].slice(0, TOAST_MAX) });
      setTimeout(() => get().dismissToast(a.id), TOAST_MS);
      notifyUrgent(a.title, a.body);
    });
    get().loadAlerts();
    s.on('auth_error', () => get().logout());
  },

  setStatus(status) {
    set({ myStatus: status });
    api('/me/status', { method: 'PATCH', json: { status } }).catch(() => undefined);
  },

  setQuery(p) {
    set({ ...p, conversations: [], nextCursor: null, ...(p.tab && p.tab !== get().tab ? { selectedPostId: null } : {}) } as Partial<State>);
    get().loadConversations();
  },

  async loadConversations(more) {
    const { tab, filter, labelId, assigneeId, q, nextCursor } = get();
    set({ loadingList: true });
    try {
      const r = await api<{ items: Conversation[]; nextCursor: string | null }>(
        '/conversations' + qs({ tab, filter, labelId, assigneeId, q, cursor: more ? nextCursor : undefined }));
      set({ conversations: more ? [...get().conversations, ...r.items] : r.items, nextCursor: r.nextCursor });
    } finally {
      set({ loadingList: false });
    }
  },

  async loadCounts() {
    set({ counts: await api<Counts>('/conversations/counts') });
  },

  async select(id) {
    if (id) set({ selectedPostId: null });
    set({ selectedId: id, sideOpen: false });
    if (!id) { history.replaceState(null, '', '/inbox'); return; }
    history.replaceState(null, '', `/inbox/${id}`);
    if (!get().messages[id]) await get().loadMessages(id);
    let c = get().conversations.find((x) => x.id === id);
    if (!c) {
      const full = await api<Conversation>(`/conversations/${id}`).catch(() => null);
      // FR-9.5 — a link to a Telegram chat opens the Telegram tab (it never belongs in "Tất cả tin nhắn")
      if (full?.channel === 'TELEGRAM' && get().tab !== 'telegram') get().setQuery({ tab: 'telegram' });
      else if (full) get().upsertConversation(full);
      if (full) c = full;
    }
    // spec: FR-2.1 — "chưa đọc" means the responsible sale has not seen it: opening a DM marks it read only for
    // its assignee (an admin or another sale just looking keeps it unread; the envelope button still works).
    // Comment threads have no assignee, so anyone opening one reads it.
    const mine = c && (c.type === 'COMMENT' || c.assigneeId === get().me?.id);
    if (mine && c!.unreadCount > 0) api(`/conversations/${id}/read`, { method: 'POST' }).catch(() => undefined);
  },

  async loadMessages(id) {
    const list = await api<Message[]>(`/conversations/${id}/messages`);
    set({ messages: { ...get().messages, [id]: list } });
  },

  removeConversations(ids) {
    const drop = new Set(ids);
    const messages = { ...get().messages };
    for (const id of ids) delete messages[id];
    set({ conversations: get().conversations.filter((x) => !drop.has(x.id)), messages });
    if (get().selectedId && drop.has(get().selectedId!)) get().select(null);
    get().loadCounts();
  },

  upsertConversation(c) {
    const { me, q, selectedId, conversations } = get();
    const i = conversations.findIndex((x) => x.id === c.id);
    const visible = isAdmin(me) || c.assigneeId === me?.id || c.status === 'QUEUED' || c.type === 'COMMENT' || (!c.assigneeId && c.contact?.lastAssigneeId === me?.id);
    const hidden = (['ARCHIVED', 'SPAM'].includes(c.status) && !['archived', 'spam'].includes(get().filter)) || (movedToDm(c) && c.id !== selectedId);
    // FR-2.3 — while searching, the results stay as they are: rows already shown are updated in place (no reordering),
    // conversations that were not found are never pushed in (except the one being opened)
    if (q.trim()) {
      if (i >= 0) set({ conversations: visible && !hidden ? conversations.map((x) => (x.id === c.id ? c : x)) : conversations.filter((x) => x.id !== c.id) });
      else if (c.id === selectedId && visible && !hidden) set({ conversations: [...conversations, c] });
      return;
    }
    // a conversation that is not on screen yet only comes in when it belongs to the current tab / filter / label / staff
    if (i < 0 && c.id !== selectedId && !matchesView(c, get())) return;
    let list = conversations.filter((x) => x.id !== c.id);
    if (visible && !hidden) list = sortConvs([c, ...list]);
    set({ conversations: list });
  },

  upsertMessage(m) {
    const list = get().messages[m.conversationId];
    if (!list) return;
    const i = list.findIndex((x) => x.id === m.id);
    const next = i >= 0 ? list.map((x) => (x.id === m.id ? m : x)) : [...list, m];
    set({ messages: { ...get().messages, [m.conversationId]: next } });
  },

  async refreshCatalog() {
    const [labels, quickReplies] = await Promise.all([api<Label[]>('/labels'), api<QuickReply[]>('/quick-replies')]);
    set({ labels, quickReplies });
  },
}));
