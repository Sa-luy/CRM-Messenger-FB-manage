import { Conversation, givenNameOf } from '../../database/entities';

export function serializeConversation(c: Conversation) {
  return {
    id: c.id,
    channel: c.channel,
    type: c.type,
    status: c.status,
    starred: c.starred,
    unreadCount: c.unreadCount,
    lastMessageAt: c.lastMessageAt,
    lastMessagePreview: c.lastMessagePreview,
    lastMessageFromPage: c.lastMessageFromPage,
    lastCustomerMessageAt: c.lastCustomerMessageAt,
    awaitingReply: c.awaitingReply,
    adId: c.adId,
    adTitle: c.adTitle,
    adImage: c.adImage ?? null,
    adAt: c.adAt ?? null,
    // "Xem quảng cáo": the post behind the ad when Meta sent it, else the ad in Ads Manager
    adUrl: c.adPostId ? `https://www.facebook.com/${c.adPostId}` : c.adId ? `https://www.facebook.com/adsmanager/manage/ads?selected_ad_ids=${c.adId}` : null,
    // FR-2.17 — always shown once the customer used negative words
    negative: c.negativeAt ? { at: c.negativeAt, words: c.negativeWords, text: c.negativeText } : null,
    // FR-1.8 — comment thread: the post; DM from a comment: the comment + the post (ad or not)
    post: c.postId ? { id: c.postId, text: c.postText, image: c.postImage, url: c.postUrl ?? `https://www.facebook.com/${c.postId}`, isAd: !!c.postIsAd } : null,
    origin: c.originCommentId ? { commentId: c.originCommentId, text: c.originComment, at: c.originAt } : null,
    linkedConversationId: c.linkedConversationId ?? null,
    privateRepliedAt: c.privateRepliedAt ?? null,
    queuedAt: c.queuedAt,
    createdAt: c.createdAt,
    assigneeId: c.assigneeId,
    assignee: c.assignee ? { id: c.assignee.id, name: c.assignee.name, givenName: givenNameOf(c.assignee) } : null,
    page: c.page ? { id: c.page.id, name: c.page.name, pictureUrl: c.page.pictureUrl } : null,
    contact: c.contact
      ? { id: c.contact.id, name: c.contact.name, avatarUrl: c.contact.avatarUrl, phone: c.contact.phone, address: c.contact.address, externalId: c.contact.externalId, lastAssigneeId: c.contact.lastAssigneeId, createdAt: c.contact.createdAt }
      : null,
    labels: (c.labels ?? []).map((l) => ({ id: l.id, name: l.name, color: l.color })),
  };
}
export type ConversationDto = ReturnType<typeof serializeConversation>;
