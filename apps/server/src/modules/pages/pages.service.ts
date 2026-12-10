import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { In, Not, Repository } from 'typeorm';
import { Page } from '../../database/entities';
import { decrypt, encrypt } from '../../common/crypto.util';
import { GraphClient } from '../channels/facebook/graph.client';
import { AuditService } from '../audit/audit.service';

/** spec: FR-1.1, FR-1.2, FR-1.7, FR-1.8 */
@Injectable()
export class PagesService {
  private tokenCache = new Map<string, string>();
  constructor(
    @InjectRepository(Page) private readonly repo: Repository<Page>,
    private readonly graph: GraphClient,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
  ) {}

  private get key() {
    const k = this.config.get<string>('encryptionKey');
    if (!k) throw new BadRequestException('ENCRYPTION_KEY chưa được cấu hình');
    return k;
  }

  list() {
    // FR-9.4 Zalo accounts, FR-9.5 Telegram accounts: own sections
    return this.repo.find({ where: { channel: Not(In(['ZALO', 'TELEGRAM'])) }, order: { createdAt: 'ASC' } });
  }

  findByExternalId(externalId: string) {
    return this.repo.findOneBy({ externalId, isActive: true });
  }

  async connect(externalId: string, accessToken: string, actorId: string) {
    let info;
    try {
      info = await this.graph.getPage(externalId, accessToken);
    } catch (e) {
      throw new BadRequestException(`Không xác minh được page: ${e.message}`);
    }
    try {
      await this.graph.subscribeApp(info.id, accessToken);
    } catch (e) {
      throw new BadRequestException(`Không đăng ký được webhook cho page: ${e.message}`);
    }
    let page = await this.repo.findOneBy({ externalId: info.id });
    page = this.repo.create({
      ...(page ?? {}),
      externalId: info.id,
      name: info.name,
      pictureUrl: info.picture?.data?.url ?? null,
      accessTokenEnc: encrypt(accessToken, this.key),
      isActive: true,
    });
    const saved = await this.repo.save(page);
    this.tokenCache.delete(saved.id);
    await this.audit.log(actorId, 'page.connect', 'page', saved.id, { externalId: info.id, name: info.name });
    const { accessTokenEnc, ...safe } = saved;
    return safe;
  }

  async resubscribe(id: string) {
    const page = await this.repo.findOneBy({ id });
    if (!page) throw new NotFoundException();
    await this.graph.subscribeApp(page.externalId, await this.token(id));
    return { ok: true };
  }

  async remove(id: string, actorId: string) {
    await this.repo.update({ id }, { isActive: false });
    this.tokenCache.delete(id);
    await this.audit.log(actorId, 'page.disconnect', 'page', id);
    return { ok: true };
  }

  /** Drop a cached token (FR-9.5: a Telegram account linked again with a new session). */
  forgetToken(pageId: string) { this.tokenCache.delete(pageId); }

  async token(pageId: string): Promise<string> {
    const cached = this.tokenCache.get(pageId);
    if (cached) return cached;
    const row = await this.repo.createQueryBuilder('p').addSelect('p.accessTokenEnc').where('p.id = :id', { id: pageId }).getOne();
    if (!row) throw new NotFoundException('Page not found');
    const t = decrypt(row.accessTokenEnc, this.key);
    this.tokenCache.set(pageId, t);
    return t;
  }
}
