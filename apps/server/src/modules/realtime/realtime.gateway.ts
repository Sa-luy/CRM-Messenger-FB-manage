import { Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import {
  ConnectedSocket, MessageBody, OnGatewayConnection, OnGatewayDisconnect, SubscribeMessage, WebSocketGateway, WebSocketServer,
} from '@nestjs/websockets';
import type { Namespace, Socket } from 'socket.io';
import { Repository } from 'typeorm';
import { Conversation, Message, StaffMessage } from '../../database/entities';
import { membersOf } from '../staff-chat/staff-chat.service';
import { AuthUser, isAdmin } from '../../common/auth.decorators';
import { ConversationUpdatedEvent, Events, MessageCreatedEvent } from '../../common/events';
import { AuthService } from '../auth/auth.service';
import { PresenceService } from '../presence/presence.service';
import { SettingsService } from '../settings/settings.service';
import { serializeConversation } from '../conversations/conversation.serializer';

/** Socket.IO /inbox namespace. spec: FR-2.15, design §4.6 */
@WebSocketGateway({ namespace: '/inbox', cors: { origin: true, credentials: true } })
export class RealtimeGateway implements OnGatewayConnection, OnGatewayDisconnect {
  private readonly log = new Logger(RealtimeGateway.name);
  @WebSocketServer() server: Namespace;

  constructor(
    private readonly auth: AuthService,
    private readonly presence: PresenceService,
    private readonly settings: SettingsService,
    private readonly events: EventEmitter2,
    @InjectRepository(Conversation) private readonly convs: Repository<Conversation>,
    @InjectRepository(Message) private readonly messages: Repository<Message>,
  ) {}

  async handleConnection(client: Socket) {
    try {
      const user = this.auth.verify(String(client.handshake.auth?.token ?? ''));
      client.data.user = user;
      await client.join(`user:${user.id}`);
      await client.join('everyone'); // FR-1.8 — comment threads are visible to every account
      if (isAdmin(user)) await client.join('admins');
      if (isAdmin(user) || this.settings.get('routing.agentCanSeeQueue')) await client.join('queue');
      await this.presence.connect(user.id, client.id);
    } catch {
      client.emit('auth_error');
      client.disconnect(true);
    }
  }

  /** An admin locked this account: sign it out everywhere right now. */
  /** FR-4.16 — urgent alerts: to the sale, or to every admin. */
  @OnEvent(Events.ALERT)
  onAlert(a: { userId: string | null }) {
    this.server?.to(a.userId ? `user:${a.userId}` : 'admins').emit('alert', a);
  }

  @OnEvent(Events.USER_LOCKED)
  async onLocked({ userId }: { userId: string }) {
    this.server.to(`user:${userId}`).emit('auth_error');
    this.server.in(`user:${userId}`).disconnectSockets(true);
  }

  handleDisconnect(client: Socket) {
    const user = client.data.user as AuthUser | undefined;
    if (user) this.presence.disconnect(user.id, client.id);
  }

  @SubscribeMessage('presence:set')
  async setStatus(@ConnectedSocket() client: Socket, @MessageBody() body: { status: 'ONLINE' | 'BUSY' | 'AWAY' }) {
    const user = client.data.user as AuthUser;
    if (!user || !['ONLINE', 'BUSY', 'AWAY'].includes(body?.status)) return;
    return this.presence.setStatus(user.id, body.status);
  }

  @SubscribeMessage('typing')
  async typing(@ConnectedSocket() client: Socket, @MessageBody() body: { conversationId: string }) {
    const user = client.data.user as AuthUser;
    const conv = body?.conversationId && (await this.convs.findOneBy({ id: body.conversationId }));
    if (!user || !conv || (conv.assigneeId !== user.id && !isAdmin(user))) return;
    this.events.emit(Events.AGENT_TYPING, { conversationId: conv.id, userId: user.id });
  }

  private rooms(c: Pick<Conversation, 'assigneeId' | 'status' | 'type'> & { channel?: Conversation['channel']; contact?: { lastAssigneeId: string | null } | null }, extra?: string | null) {
    // FR-9.5 — a sale's own Telegram chat goes to that sale only (not to the admins)
    if (c.channel === 'TELEGRAM') return [...new Set([c.assigneeId, extra].filter(Boolean).map((id) => `user:${id}`))];
    const r = new Set<string>(['admins']);
    if (c.assigneeId) r.add(`user:${c.assigneeId}`);
    if (c.status === 'QUEUED') r.add('queue');
    if (!c.assigneeId && c.contact?.lastAssigneeId) r.add(`user:${c.contact.lastAssigneeId}`);
    if (extra) r.add(`user:${extra}`);
    return [...r];
  }

  @OnEvent(Events.CONVERSATION_UPDATED, { async: true })
  async onConversation(e: ConversationUpdatedEvent) {
    const c = await this.convs.findOne({ where: { id: e.conversationId }, relations: { contact: true, assignee: true, page: true, labels: true } });
    if (!c) return;
    this.server.to(this.rooms(c, e.previousAssigneeId)).emit('conversation.upsert', serializeConversation(c));
  }

  /** FR-2.18 — erased customers disappear from every open inbox. */
  @OnEvent(Events.CONVERSATION_ERASED)
  onErased(e: { conversationIds: string[] }) {
    this.server.emit('conversation.removed', e);
  }

  @OnEvent(Events.MESSAGE_CREATED, { async: true })
  async onMessage(e: MessageCreatedEvent) {
    const [m, c] = await Promise.all([
      this.messages.findOneBy({ id: e.messageId }),
      this.convs.findOne({ where: { id: e.conversationId }, relations: { contact: true } }),
    ]);
    if (m && c) this.server.to(this.rooms(c)).emit('message.new', m);
  }

  @OnEvent(Events.MESSAGE_STATUS, { async: true })
  async onStatus(e: { conversationId: string; messageIds: string[]; status: string }) {
    const c = await this.convs.findOne({ where: { id: e.conversationId }, relations: { contact: true } });
    if (c) this.server.to(this.rooms(c)).emit('message.status', e);
  }

  @OnEvent(Events.PRESENCE_CHANGED)
  onPresence(e: { userId: string; status: string }) {
    this.server?.emit('presence.update', e);
  }

  /** spec: FR-6.15 — staff chat: the team channel to everyone, a 1-1 message to its two people. */
  @OnEvent(Events.STAFF_MESSAGE)
  onStaffMessage(m: StaffMessage) {
    const members = membersOf(m.channel);
    (members ? this.server?.to(members.map((id) => `user:${id}`)) : this.server?.to('everyone'))?.emit('staff.message', m);
  }

  @OnEvent(Events.STAFF_READ)
  onStaffRead(e: { userId: string; channel: string }) {
    this.server?.to(`user:${e.userId}`).emit('staff.read', e);
  }

  /** FR-6.14 — a name / profile picture changed: every client refreshes its staff list. */
  @OnEvent(Events.USER_UPDATED)
  onUserUpdated(e: { userId: string }) {
    this.server?.emit('staff.update', e);
  }

  @OnEvent(Events.LEAD_EXTRACTION_UPDATED, { async: true })
  @OnEvent(Events.LEAD_CHANGED, { async: true })
  async onLead(e: { conversationId?: string | null }) {
    if (!e.conversationId) return this.server.to('admins').emit('lead.update', e);
    const c = await this.convs.findOne({ where: { id: e.conversationId }, relations: { contact: true } });
    if (c) this.server.to(this.rooms(c)).emit('lead.update', { conversationId: e.conversationId });
  }
}
