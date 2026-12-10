import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { LessThan, MoreThan, Not, Repository } from 'typeorm';
import { StaffChatRead, StaffMessage, User } from '../../database/entities';
import { Events } from '../../common/events';
import { MediaService } from '../media/media.service';
import { PresenceService } from '../presence/presence.service';

export const TEAM = 'team';
const PAGE = 50;
export interface StaffUpload { buffer: Buffer; mimetype: string; originalname: string; size: number }

/** spec: FR-6.15 — the 1-1 channel key of two users: same key whoever opens it. */
export const dmKey = (a: string, b: string) => `dm:${[a, b].sort().join(':')}`;

/** Can this user read / write this channel? Team: everyone; a 1-1 chat: its two people only. */
export function canAccess(userId: string, channel: string) {
  if (channel === TEAM) return true;
  const m = /^dm:([^:]+):([^:]+)$/.exec(channel);
  return !!m && (m[1] === userId || m[2] === userId);
}

/** Who else gets a message of this channel in realtime: null = everyone. */
export function membersOf(channel: string): string[] | null {
  if (channel === TEAM) return null;
  return channel.split(':').slice(1);
}

/** spec: FR-6.15 — internal chat between staff: one team channel + 1-1 chats, history in the DB, unread per user. */
@Injectable()
export class StaffChatService {
  constructor(
    @InjectRepository(StaffMessage) private readonly msgs: Repository<StaffMessage>,
    @InjectRepository(StaffChatRead) private readonly reads: Repository<StaffChatRead>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly presence: PresenceService,
    private readonly media: MediaService,
    private readonly events: EventEmitter2,
  ) {}

  /** `with` from the URL: 'team' or the other user's id → channel key (the other user must exist and be active). */
  async resolve(meId: string, withId: string) {
    if (withId === TEAM) return TEAM;
    if (withId === meId) throw new BadRequestException('Không thể tự nhắn cho mình');
    const other = await this.users.findOneBy({ id: withId });
    if (!other || !other.isActive) throw new NotFoundException('Không tìm thấy nhân viên');
    return dmKey(meId, withId);
  }

  private async unread(userId: string, channel: string, readAt?: Date) {
    return this.msgs.countBy({ channel, senderId: Not(userId), ...(readAt ? { createdAt: MoreThan(readAt) } : {}) });
  }

  /** Channel list for the sidebar: team first, then every active colleague (online first), with last message + unread. */
  async overview(meId: string) {
    const [users, reads] = await Promise.all([
      this.users.find({ where: { isActive: true }, order: { name: 'ASC' } }),
      this.reads.findBy({ userId: meId }),
    ]);
    const readAt = new Map(reads.map((r) => [r.channel, r.lastReadAt]));
    const row = async (channel: string) => {
      const [last, unread] = await Promise.all([
        this.msgs.findOne({ where: { channel }, order: { createdAt: 'DESC' } }),
        this.unread(meId, channel, readAt.get(channel)),
      ]);
      return { channel, unread, last: last ? { text: last.text, senderId: last.senderId, at: last.createdAt, hasFiles: !!last.attachments?.length } : null };
    };
    const team = await row(TEAM);
    const staff = await Promise.all(users.filter((u) => u.id !== meId).map(async (u) => ({
      ...(await row(dmKey(meId, u.id))),
      user: { id: u.id, name: u.name, role: u.role, avatarUrl: u.avatarUrl ?? null, status: this.presence.effective(u) },
    })));
    const ORDER = { ONLINE: 0, BUSY: 1, AWAY: 2, OFFLINE: 3 } as const;
    staff.sort((a, b) => ORDER[a.user.status] - ORDER[b.user.status]
      || (b.last ? +new Date(b.last.at) : 0) - (a.last ? +new Date(a.last.at) : 0)
      || a.user.name.localeCompare(b.user.name, 'vi'));
    return { team, staff, totalUnread: team.unread + staff.reduce((s, x) => s + x.unread, 0) };
  }

  /** Total unread for the menu badge. */
  async totalUnread(meId: string) {
    return (await this.overview(meId)).totalUnread;
  }

  /** Newest PAGE messages (or older than `before`), oldest first. */
  async history(meId: string, channel: string, before?: string) {
    if (!canAccess(meId, channel)) throw new ForbiddenException();
    const at = before ? new Date(before) : null;
    const rows = await this.msgs.find({
      where: { channel, ...(at && !isNaN(+at) ? { createdAt: LessThan(at) } : {}) },
      order: { createdAt: 'DESC' }, take: PAGE,
    });
    return rows.reverse();
  }

  async send(meId: string, channel: string, text: string | undefined, files: StaffUpload[]) {
    if (!canAccess(meId, channel)) throw new ForbiddenException();
    const body = (text ?? '').trim();
    if (!body && !files.length) throw new BadRequestException('Tin nhắn trống');
    if (body.length > 4000) throw new BadRequestException('Tin nhắn quá dài (tối đa 4000 ký tự)');
    for (const f of files) if (!this.media.isAllowed(f.mimetype)) throw new BadRequestException(`Không gửi được loại tệp ${f.mimetype}`);
    const attachments = files.length ? await Promise.all(files.map((f) => this.media.save(f.buffer, f.mimetype, f.originalname))) : null;
    const m = await this.msgs.save(this.msgs.create({ channel, senderId: meId, text: body || null, attachments, createdAt: new Date() }));
    await this.markRead(meId, channel, m.createdAt); // your own message never counts as unread
    this.events.emit(Events.STAFF_MESSAGE, m);
    return m;
  }

  async markRead(meId: string, channel: string, at?: Date) {
    if (!canAccess(meId, channel)) throw new ForbiddenException();
    const last = at ?? (await this.msgs.findOne({ where: { channel }, order: { createdAt: 'DESC' } }))?.createdAt;
    if (!last) return { ok: true };
    await this.reads.save({ userId: meId, channel, lastReadAt: last });
    this.events.emit(Events.STAFF_READ, { userId: meId, channel });
    return { ok: true };
  }
}
