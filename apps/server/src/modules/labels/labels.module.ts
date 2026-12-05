import { BadRequestException, Body, Controller, Delete, Get, Injectable, Module, OnModuleInit, Param, Patch, Post } from '@nestjs/common';
import { InjectRepository, TypeOrmModule } from '@nestjs/typeorm';
import { IsOptional, IsString } from 'class-validator';
import { Repository } from 'typeorm';
import { Label } from '../../database/entities';
import { Roles } from '../../common/auth.decorators';

export const SYSTEM_LABELS = { QUALIFIED: 'Đủ thông tin', AD_REPLY: 'Trả lời quảng cáo', INTAKE: 'Khách mới' } as const;
/** Earlier English names, renamed in place on startup so tagged conversations keep their labels. */
const OLD_NAMES: Record<string, string> = { Qualified: SYSTEM_LABELS.QUALIFIED, ad_reply: SYSTEM_LABELS.AD_REPLY, Intake: SYSTEM_LABELS.INTAKE };

/** spec: FR-2.8, FR-6.2 */
@Injectable()
export class LabelsService implements OnModuleInit {
  constructor(@InjectRepository(Label) private readonly repo: Repository<Label>) {}

  async onModuleInit() {
    for (const [old, name] of Object.entries(OLD_NAMES)) {
      const row = await this.repo.findOneBy({ name: old, system: true });
      if (row && !(await this.repo.findOneBy({ name }))) await this.repo.update({ id: row.id }, { name });
    }
    const defs = [
      { name: SYSTEM_LABELS.QUALIFIED, color: '#16a34a' },
      { name: SYSTEM_LABELS.AD_REPLY, color: '#2563eb' },
      { name: SYSTEM_LABELS.INTAKE, color: '#f59e0b' },
    ];
    for (const d of defs) {
      if (!(await this.repo.findOneBy({ name: d.name }))) await this.repo.save(this.repo.create({ ...d, system: true }));
    }
  }

  list() { return this.repo.find({ order: { name: 'ASC' } }); }
  byName(name: string) { return this.repo.findOneBy({ name }); }
  create(name: string, color?: string) { return this.repo.save(this.repo.create({ name, color: color ?? '#64748b' })); }
  async update(id: string, patch: { name?: string; color?: string }) {
    const l = await this.repo.findOneBy({ id });
    if (l?.system && patch.name !== undefined && patch.name !== l.name) throw new BadRequestException('Không đổi tên được nhãn hệ thống (chỉ đổi màu)');
    await this.repo.update({ id }, patch);
    return this.repo.findOneBy({ id });
  }
  async remove(id: string) {
    const l = await this.repo.findOneBy({ id });
    if (l?.system) throw new BadRequestException('Không thể xoá nhãn hệ thống');
    await this.repo.delete({ id });
    return { ok: true };
  }
}

class LabelDto {
  @IsOptional() @IsString() name?: string;
  @IsOptional() @IsString() color?: string;
}

@Controller('labels')
export class LabelsController {
  constructor(private readonly labels: LabelsService) {}
  @Get() list() { return this.labels.list(); }
  @Roles('ADMIN') @Post() create(@Body() dto: LabelDto) { return this.labels.create(dto.name!, dto.color); }
  @Roles('ADMIN') @Patch(':id') update(@Param('id') id: string, @Body() dto: LabelDto) { return this.labels.update(id, dto); }
  @Roles('ADMIN') @Delete(':id') remove(@Param('id') id: string) { return this.labels.remove(id); }
}

@Module({
  imports: [TypeOrmModule.forFeature([Label])],
  controllers: [LabelsController],
  providers: [LabelsService],
  exports: [LabelsService],
})
export class LabelsModule {}
