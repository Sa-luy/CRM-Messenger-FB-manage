import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, Injectable, Module, NotFoundException, OnModuleInit, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { InjectRepository, TypeOrmModule } from '@nestjs/typeorm';
import { IsBoolean, IsOptional, IsString } from 'class-validator';
import { IsNull, Repository } from 'typeorm';
import { QuickReply } from '../../database/entities';
import { AuthUser, CurrentUser } from '../../common/auth.decorators';

/** "/Giá " → "gia": lowercase, no accents, no spaces — what the composer matches after "/". */
export function cleanShortcut(s: string) {
  return String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd')
    .toLowerCase().replace(/^\/+/, '').replace(/[^a-z0-9_-]/g, '');
}

/**
 * spec: FR-2.10 — quick-reply templates.
 * Shared templates (ownerId null): everyone uses them, only admins add / edit / delete them.
 * Personal templates: every user (sale or admin) manages their own; nobody else sees them.
 */
@Injectable()
export class QuickRepliesService implements OnModuleInit {
  constructor(@InjectRepository(QuickReply) private readonly repo: Repository<QuickReply>) {}
  async onModuleInit() {
    if (await this.repo.count()) return;
    await this.repo.save([
      { shortcut: 'chao', text: 'Dạ em chào anh/chị! Em có thể hỗ trợ gì cho mình ạ?' },
      { shortcut: 'sdt', text: 'Dạ, anh/chị cho em xin số điện thoại (Zalo) để em gửi thông tin và báo giá chi tiết cho mình tiện theo dõi ạ.' },
      { shortcut: 'diachi', text: 'Dạ, anh/chị cho em xin địa chỉ lắp đặt để em tư vấn phương án phù hợp nhất ạ.' },
      { shortcut: 'camon', text: 'Dạ em cảm ơn anh/chị, bên em sẽ liên hệ lại mình sớm nhất ạ!' },
    ]);
  }

  /** Mine first (they win over a shared one with the same shortcut in the composer), then shared. */
  async list(me: AuthUser) {
    const rows = await this.repo.find({ where: [{ ownerId: IsNull() }, { ownerId: me.id }], order: { shortcut: 'ASC' } });
    return rows.map((q) => ({ ...q, shared: q.ownerId === null, mine: q.ownerId === me.id }))
      .sort((a, b) => Number(b.mine) - Number(a.mine) || a.shortcut.localeCompare(b.shortcut));
  }

  private canEdit(q: QuickReply, me: AuthUser) {
    return q.ownerId === null ? me.role === 'ADMIN' : q.ownerId === me.id;
  }

  private async check(shortcut: string, text: string, ownerId: string | null, exceptId?: string) {
    if (!shortcut) throw new BadRequestException('Phím tắt chỉ gồm chữ không dấu, số, - hoặc _ (vd: gia)');
    if (!text.trim()) throw new BadRequestException('Nhập nội dung tin nhắn mẫu');
    if (text.length > 2000) throw new BadRequestException('Nội dung tối đa 2000 ký tự');
    const same = await this.repo.findOneBy({ shortcut, ownerId: ownerId === null ? IsNull() : ownerId });
    if (same && same.id !== exceptId) throw new BadRequestException(`Đã có mẫu /${shortcut}${ownerId === null ? ' trong mẫu chung' : ' của bạn'}`);
  }

  async create(me: AuthUser, d: QuickReplyDto) {
    // admins add shared templates unless they tick "chỉ mình tôi"; sales always add their own
    const ownerId = me.role === 'ADMIN' && !d.personal ? null : me.id;
    const shortcut = cleanShortcut(d.shortcut ?? ''), text = (d.text ?? '').trim();
    await this.check(shortcut, text, ownerId);
    return this.repo.save(this.repo.create({ shortcut, text, ownerId }));
  }

  async update(me: AuthUser, id: string, d: QuickReplyDto) {
    const q = await this.repo.findOneBy({ id });
    if (!q) throw new NotFoundException();
    if (!this.canEdit(q, me)) throw new ForbiddenException(q.ownerId === null ? 'Chỉ quản trị viên được sửa mẫu chung' : 'Không phải mẫu của bạn');
    const shortcut = d.shortcut !== undefined ? cleanShortcut(d.shortcut) : q.shortcut;
    const text = d.text !== undefined ? d.text.trim() : q.text;
    await this.check(shortcut, text, q.ownerId, q.id);
    await this.repo.update({ id }, { shortcut, text });
    return this.repo.findOneBy({ id });
  }

  async remove(me: AuthUser, id: string) {
    const q = await this.repo.findOneBy({ id });
    if (!q) throw new NotFoundException();
    if (!this.canEdit(q, me)) throw new ForbiddenException(q.ownerId === null ? 'Chỉ quản trị viên được xoá mẫu chung' : 'Không phải mẫu của bạn');
    await this.repo.delete({ id });
    return { ok: true };
  }
}

class QuickReplyDto {
  @IsOptional() @IsString() shortcut?: string;
  @IsOptional() @IsString() text?: string;
  /** Admin only: keep it as their own instead of shared. */
  @IsOptional() @IsBoolean() personal?: boolean;
}

@Controller('quick-replies')
export class QuickRepliesController {
  constructor(private readonly svc: QuickRepliesService) {}
  @Get() list(@CurrentUser() me: AuthUser) { return this.svc.list(me); }
  @Post() create(@CurrentUser() me: AuthUser, @Body() d: QuickReplyDto) { return this.svc.create(me, d); }
  @Patch(':id') update(@CurrentUser() me: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() d: QuickReplyDto) { return this.svc.update(me, id, d); }
  @Delete(':id') remove(@CurrentUser() me: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.remove(me, id); }
}

@Module({
  imports: [TypeOrmModule.forFeature([QuickReply])],
  controllers: [QuickRepliesController],
  providers: [QuickRepliesService],
})
export class QuickRepliesModule {}
