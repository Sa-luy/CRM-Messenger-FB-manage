import { Repository } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Message } from './entities';
import { Events } from '../common/events';

/** Insert a SYSTEM line into a conversation ("Đã giao cho Lan") and notify realtime. spec: FR-2.5, FR-4.7 */
export async function addSystemMessage(repo: Repository<Message>, events: EventEmitter2, conversationId: string, text: string) {
  const m = await repo.save(repo.create({ conversationId, direction: 'SYSTEM', senderType: 'SYSTEM', text, status: 'SENT' }));
  events.emit(Events.MESSAGE_CREATED, { conversationId, messageId: m.id });
  return m;
}
