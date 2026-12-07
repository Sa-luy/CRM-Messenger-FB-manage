import { InboundService } from './inbound.service';
import type { InboundEvent } from '../channels/core/channel.types';

// Meta sends the ad referral and the first message in two webhook calls at the same moment: one customer's events
// must not run side by side (that created the contact twice), other customers' events still can.
describe('InboundService.handle ordering', () => {
  const ev = (psid: string, kind: 'referral' | 'message'): InboundEvent =>
    ({ kind, channel: 'MESSENGER', pageExternalId: 'PAGE1', contactExternalId: psid, timestamp: Date.now() }) as any;

  function service() {
    const svc = Object.create(InboundService.prototype) as InboundService;
    (svc as any).queues = new Map();
    const log: string[] = [];
    let running = 0;
    let maxSame = 0;
    const active = new Map<string, number>();
    (svc as any).handleOne = async (e: InboundEvent) => {
      const n = (active.get(e.contactExternalId) ?? 0) + 1;
      active.set(e.contactExternalId, n);
      maxSame = Math.max(maxSame, n);
      running++;
      log.push(`start ${e.contactExternalId} ${e.kind} (running ${running})`);
      await new Promise((r) => setTimeout(r, 20));
      if (e.kind === 'message' && e.contactExternalId === 'BOOM') throw new Error('boom');
      running--;
      active.set(e.contactExternalId, n - 1);
      log.push(`end ${e.contactExternalId} ${e.kind}`);
    };
    return { svc, log, maxSame: () => maxSame };
  }

  it('runs one customer’s events one after the other, in arrival order', async () => {
    const { svc, log, maxSame } = service();
    await Promise.all([svc.handle(ev('A', 'referral')), svc.handle(ev('A', 'message'))]);
    expect(maxSame()).toBe(1);
    expect(log.filter((l) => l.includes(' A '))).toEqual([
      'start A referral (running 1)', 'end A referral', 'start A message (running 1)', 'end A message',
    ]);
  });

  it('lets different customers run at the same time', async () => {
    const { svc, log } = service();
    await Promise.all([svc.handle(ev('A', 'message')), svc.handle(ev('B', 'message'))]);
    expect(log[1]).toMatch(/^start B message \(running 2\)/);
  });

  it('a failed event does not block the next one for that customer, and the queue is cleaned up', async () => {
    const { svc, log } = service();
    const first = svc.handle(ev('BOOM', 'message')).catch((e) => e.message);
    const second = svc.handle(ev('BOOM', 'referral'));
    await expect(first).resolves.toBe('boom');
    await second;
    expect(log).toContain('end BOOM referral');
    expect((svc as any).queues.size).toBe(0);
  });
});
