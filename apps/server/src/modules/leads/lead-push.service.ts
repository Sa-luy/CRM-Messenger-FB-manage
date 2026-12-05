import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Interval } from '@nestjs/schedule';
import { IsNull, LessThanOrEqual, Not, Repository } from 'typeorm';
import { Lead } from '../../database/entities';
import { Events } from '../../common/events';
import { IntegrationsService } from './integrations.service';

const MAX_ATTEMPTS = 8;
const backoff = (attempts: number) => new Date(Date.now() + 2 ** attempts * 30_000);

/** The CRM refused the customer because this phone is already there (HTTP 409 or a "đã tồn tại / duplicate" reply). */
export function isDuplicateReply(status: number, body: string): boolean {
  if (status === 409) return true;
  const t = (body ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase();
  return /(da ton tai|da co trong he thong|da co tren crm|trung (so|sdt|du lieu|khach)|duplicate|already exist)/.test(t);
}

const DUP_LOCAL = 'Số điện thoại này đã được gửi sang CRM trước đó — huỷ lệnh gửi để tránh trùng / ghi đè.';

/**
 * Outbox worker: every lead goes to the CRM (if configured) and to the Google Sheet (if configured),
 * each with its own status and exponential-backoff retries. A phone already sent is never sent again.
 * spec: FR-5.8, design §7
 */
@Injectable()
export class LeadPushService {
  private readonly log = new Logger(LeadPushService.name);
  private running = false;

  constructor(
    @InjectRepository(Lead) private readonly leads: Repository<Lead>,
    private readonly integrations: IntegrationsService,
    private readonly events: EventEmitter2,
  ) {}

  @Interval(10_000)
  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      if (!this.integrations.crm()) await this.sweepDuplicates();
      if (this.integrations.crm()) {
        const due = await this.leads.find({ where: [
          { pushStatus: 'PENDING', nextAttemptAt: LessThanOrEqual(new Date()) },
          { pushStatus: 'PENDING', nextAttemptAt: IsNull() },
        ], order: { createdAt: 'ASC' }, take: 20 });
        for (const l of due) await this.pushCrm(l);
      }
      if (this.integrations.sheet()) {
        const due = await this.leads.find({ where: [
          { sheetStatus: 'PENDING', sheetNextAt: LessThanOrEqual(new Date()) },
          { sheetStatus: 'PENDING', sheetNextAt: IsNull() },
        ], order: { createdAt: 'ASC' }, take: 20 });
        for (const l of due) await this.pushSheet(l);
      }
    } catch (e) {
      this.log.error(e?.stack ?? e);
    } finally {
      this.running = false;
    }
  }

  /** CRM off: still cancel the waiting leads whose phone already reached the CRM, so they don't sit in "Chờ gửi". */
  private async sweepDuplicates() {
    const waiting = await this.leads.find({ where: { pushStatus: 'PENDING' }, select: { id: true, phone: true, conversationId: true, crmSentAt: true }, take: 200 });
    for (const l of waiting) {
      if (l.crmSentAt || await this.leads.exist({ where: { phone: l.phone, crmSentAt: Not(IsNull()) } })) {
        await this.leads.update({ id: l.id }, { pushStatus: 'SKIPPED', lastError: DUP_LOCAL, nextAttemptAt: null });
        this.changed(l);
      }
    }
  }

  private changed(l: Lead) { this.events.emit(Events.LEAD_CHANGED, { leadId: l.id, conversationId: l.conversationId }); }

  async pushCrm(l: Lead) {
    // no duplicates: this phone already reached the CRM (this lead earlier, or another lead)
    const dup = l.crmSentAt || await this.leads.exist({ where: { phone: l.phone, crmSentAt: Not(IsNull()) } });
    if (dup) {
      await this.leads.update({ id: l.id }, { pushStatus: 'SKIPPED', lastError: DUP_LOCAL, nextAttemptAt: null });
      return this.changed(l);
    }
    const attempts = l.pushAttempts + 1;
    try {
      const r = await this.integrations.sendCrm(await this.integrations.record(l));
      if (!r.ok && isDuplicateReply(r.status, r.body)) {
        // already in the CRM (pushed earlier from elsewhere): cancel, and remember the phone so it is never sent again
        await this.leads.update({ id: l.id }, { pushStatus: 'SKIPPED', pushAttempts: attempts, crmSentAt: new Date(), nextAttemptAt: null,
          lastError: `CRM báo số điện thoại đã có — huỷ lệnh gửi để tránh trùng / ghi đè. (${r.body.slice(0, 200)})` });
        this.log.log(`lead ${l.id} already in CRM — skipped`);
        return this.changed(l);
      }
      if (!r.ok) throw new Error(`HTTP ${r.status} ${r.body.slice(0, 300)}`);
      await this.leads.update({ id: l.id }, { pushStatus: 'SENT', pushAttempts: attempts, lastError: null, externalRef: r.id ?? null, crmSentAt: new Date(), nextAttemptAt: null });
      this.log.log(`lead ${l.id} → CRM`);
    } catch (e) {
      const failed = attempts >= MAX_ATTEMPTS;
      await this.leads.update({ id: l.id }, {
        pushAttempts: attempts, lastError: String(e.message).slice(0, 500),
        pushStatus: failed ? 'FAILED' : 'PENDING', nextAttemptAt: failed ? null : backoff(attempts),
      });
      this.log.warn(`lead ${l.id} CRM push failed (${attempts}/${MAX_ATTEMPTS}): ${e.message}`);
    }
    this.changed(l);
  }

  async pushSheet(l: Lead) {
    const dup = await this.leads.exist({ where: { phone: l.phone, sheetStatus: 'SENT', id: Not(l.id) } });
    if (dup) {
      await this.leads.update({ id: l.id }, { sheetStatus: 'SKIPPED', sheetError: 'Số điện thoại này đã có trong Google Sheet.', sheetNextAt: null });
      return this.changed(l);
    }
    const attempts = l.sheetAttempts + 1;
    try {
      const r = await this.integrations.sendSheet(await this.integrations.record(l));
      if (!r.ok) throw new Error(`HTTP ${r.status} ${r.body.slice(0, 300)}`);
      await this.leads.update({ id: l.id }, { sheetStatus: 'SENT', sheetAttempts: attempts, sheetError: null, sheetNextAt: null });
      this.log.log(`lead ${l.id} → Google Sheet`);
    } catch (e) {
      const failed = attempts >= MAX_ATTEMPTS;
      await this.leads.update({ id: l.id }, {
        sheetAttempts: attempts, sheetError: String(e.message).slice(0, 500),
        sheetStatus: failed ? 'FAILED' : 'PENDING', sheetNextAt: failed ? null : backoff(attempts),
      });
      this.log.warn(`lead ${l.id} sheet push failed (${attempts}/${MAX_ATTEMPTS}): ${e.message}`);
    }
    this.changed(l);
  }
}
