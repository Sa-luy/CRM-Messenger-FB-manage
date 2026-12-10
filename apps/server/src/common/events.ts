// spec: NFR-2 — all cross-module side effects go through these events.
export const Events = {
  MESSAGE_RECEIVED: 'message.received', // customer message stored  { conversationId, messageId, isNewConversation }
  MESSAGE_CREATED: 'message.created', // any message stored (realtime)  { conversationId, messageId }
  MESSAGE_STATUS: 'message.status', // { conversationId, messageIds, status }
  CONVERSATION_UPDATED: 'conversation.updated', // { conversationId, previousAssigneeId? }
  CONVERSATION_CLOSED: 'conversation.closed', // { conversationId, assigneeId }
  AGENT_TYPING: 'agent.typing', // { conversationId, userId }
  PRESENCE_CHANGED: 'presence.changed', // { userId, status }
  PRESENCE_AVAILABLE: 'presence.available', // { userId }
  PRESENCE_UNAVAILABLE: 'presence.unavailable', // { userId }
  SALE_REPLIED: 'sale.replied', // { conversationId, userId }
  ALERT: 'alert.raised', // Alert entity — userId null = all admins
  LEAD_EXTRACTION_UPDATED: 'lead.extraction.updated', // { conversationId }
  LEAD_CHANGED: 'lead.changed', // { leadId, conversationId? }
  CONVERSATION_QUEUED: 'conversation.queued', // FR-1.8 a comment thread or its Messenger chat waits for a sale  { conversationId, assigneeId? = hand it to this sale }
  COMMENT_RECEIVED: 'comment.received', // customer comment stored (FR-1.8)  { conversationId, messageId }
  ZALO_STATUS: 'zalo.status', // FR-9.4 a personal Zalo session went up/down { pageId, name, ownerUserId, connected, note }
  CONVERSATION_ERASED: 'conversation.erased', // FR-2.18 a customer's data was deleted { conversationIds }
  USER_UPDATED: 'user.updated', // FR-6.14 { userId } — profile picture / name changed: clients refresh the staff list
  STAFF_MESSAGE: 'staff.message', // FR-6.15 internal staff chat message stored  StaffMessage entity
  STAFF_READ: 'staff.read', // FR-6.15 { userId, channel } — the user read a staff chat (their other tabs clear the badge)
  USER_LOCKED: 'user.locked', // { userId } — account locked by an admin: drop its sockets
} as const;

export interface MessageReceivedEvent { conversationId: string; messageId: string; isNewConversation: boolean }
export interface MessageCreatedEvent { conversationId: string; messageId: string }
export interface ConversationUpdatedEvent { conversationId: string; previousAssigneeId?: string | null }
