/** FR-6.12 — SUPER_ADMIN: whole system; ADMIN: day-to-day running; AGENT: sale. */
export type Role = 'SUPER_ADMIN' | 'ADMIN' | 'AGENT';
export const isAdmin = (u?: { role?: string } | null) => u?.role === 'ADMIN' || u?.role === 'SUPER_ADMIN';
export const isSuper = (u?: { role?: string } | null) => u?.role === 'SUPER_ADMIN';
export const ROLE_LABEL: Record<string, string> = { SUPER_ADMIN: 'Super Admin', ADMIN: 'Quản trị viên', AGENT: 'Nhân viên' };
export type AgentStatus = 'ONLINE' | 'BUSY' | 'AWAY' | 'OFFLINE';
export interface User { id: string; name: string; familyName?: string | null; givenName?: string | null; email: string; role: Role; maxConcurrent: number; isActive: boolean; status: AgentStatus; autoAssign?: boolean | null;
  /** FR-6.14 — profile picture (/api/media/…), null = letter avatar */
  avatarUrl?: string | null }
export interface Label { id: string; name: string; color: string; system?: boolean }
export interface Attachment { type: 'image' | 'video' | 'audio' | 'file'; url: string; mime?: string; name?: string; size?: number }
export interface Contact { id: string; name: string; avatarUrl: string | null; phone: string | null; address: string | null; externalId: string; lastAssigneeId: string | null; createdAt: string }
export interface Conversation {
  id: string; channel: 'MESSENGER' | 'INSTAGRAM' | 'TIKTOK' | 'ZALO' | 'TELEGRAM'; type: 'DM' | 'COMMENT';
  status: 'QUEUED' | 'OPEN' | 'DONE' | 'ARCHIVED' | 'SPAM';
  starred: boolean; unreadCount: number; lastMessageAt: string; lastMessagePreview: string | null; lastMessageFromPage: boolean;
  lastCustomerMessageAt: string | null; awaitingReply: boolean; negative: { at: string; words: string | null; text: string | null } | null; adId: string | null; adTitle: string | null; adImage: string | null; adUrl: string | null; adAt: string | null; queuedAt: string | null; createdAt: string;
  assigneeId: string | null; assignee: { id: string; name: string; givenName?: string } | null;
  page: { id: string; name: string; pictureUrl: string | null } | null;
  contact: Contact | null; labels: Label[];
  /** FR-1.8 — comment thread: its post; DM opened from a comment: the comment + the post (ad or not). */
  post?: { id: string; text: string | null; image: string | null; url: string; isAd: boolean } | null;
  origin?: { commentId: string; text: string | null; at: string | null } | null;
  linkedConversationId?: string | null; privateRepliedAt?: string | null;
}
export interface Message {
  id: string; conversationId: string; externalId: string | null; direction: 'IN' | 'OUT' | 'SYSTEM';
  senderType: 'CUSTOMER' | 'AGENT' | 'BOT' | 'SYSTEM'; senderUserId: string | null; senderName: string | null;
  text: string | null; attachments: Attachment[] | null; status: 'PENDING' | 'SENT' | 'DELIVERED' | 'READ' | 'FAILED' | 'RECEIVED';
  error: string | null; createdAt: string;
  /** comments (FR-1.8) */
  hidden?: boolean; privateReplied?: boolean; deleted?: boolean;
}
export interface PresenceRow { id: string; name: string; role: Role; avatarUrl?: string | null; status: AgentStatus; open: number; max: number; pending?: number;
  /** FR-4.12 — load as the current routing mode counts it, e.g. "3/20 chưa trả lời" (module 2) or "4/5" */
  load?: { n: number; cap: number; label: string } }
/** address = province only; addressDetail = số nhà/thôn/xã… */
export interface LeadExtraction { conversationId: string; phone: string | null; address: string | null; addressDetail?: string | null; need: string | null }
export type PushStatus = 'PENDING' | 'SENT' | 'FAILED' | 'SKIPPED';
export interface Lead {
  id: string; conversationId: string | null; name: string; phone: string; address: string | null; need: string | null; note: string | null;
  source: 'AUTO' | 'MANUAL'; pushStatus: PushStatus; pushAttempts: number; lastError: string | null; crmOff?: boolean;
  sheetStatus?: PushStatus; sheetError?: string | null; ownerId: string | null; createdAt: string;
}
export interface Page { id: string; externalId: string; name: string; pictureUrl: string | null; isActive: boolean; channel: string }
export interface QuickReply { id: string; shortcut: string; text: string; ownerId: string | null; shared: boolean; mine: boolean }
/** The "Hộp thư" menu badge: customers' chats plus the user's own Telegram groups (FR-9.5, kept out of "Tất cả tin nhắn"). */
export const inboxBadge = (c?: Counts | null) => (c ? c.all + (c.telegram ?? 0) : 0);

export interface Counts { all: number; messenger: number; instagram: number; tiktok: number; zalo: number; fb_comments: number; ig_comments: number; tt_comments: number; telegram: number; queue: number }

export interface AppAlert {
  id: string; userId: string | null; kind: 'QUEUE' | 'BACKLOG' | 'WAIT' | 'REPORT';
  title: string; body: string; conversationId: string | null; readAt: string | null; createdAt: string;
}

/** FR-1.8 — "Bình luận trên Facebook": one row per post. */
export interface PostRow {
  postId: string; pageId: string; pageName: string; text: string | null; image: string | null; url: string; isAd: boolean;
  lastAt: string; lastFrom: string; lastPreview: string; unread: number; unanswered: number; commenters: number;
}
export interface CommentNode {
  id: string; conversationId: string; externalId: string | null; fromPage: boolean;
  author: { name: string; avatarUrl: string | null }; text: string | null; attachments: Attachment[] | null;
  hidden: boolean; deleted: boolean; privateReplied: boolean; isNew: boolean; createdAt: string;
  linkedConversationId: string | null; assigneeId: string | null; assigneeName: string | null; replies: CommentNode[];
}
export interface PostDetail {
  post: { id: string; pageId: string; pageName: string; channel?: Conversation['channel']; text: string | null; image: string | null; url: string; isAd: boolean;
    reactions: number | null; comments: number | null; createdAt: string | null };
  conversationIds: string[]; unread: number; comments: CommentNode[];
}

/** FR-6.15 — internal staff chat. channel = 'team' or 'dm:<idA>:<idB>'. */
export interface StaffMessage { id: string; channel: string; senderId: string; text: string | null; attachments: Attachment[] | null; createdAt: string }
export interface StaffChannelRow {
  channel: string; unread: number; last: { text: string | null; senderId: string; at: string; hasFiles: boolean } | null;
  user?: { id: string; name: string; role: Role; avatarUrl: string | null; status: AgentStatus };
}
