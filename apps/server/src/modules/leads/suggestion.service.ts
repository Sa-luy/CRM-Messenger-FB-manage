import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { LeadExtraction, Message } from '../../database/entities';
import { fold } from '../../common/text.util';

/** Rule-based reply suggestion driven by what is still missing for a lead. spec: FR-2.11 */
@Injectable()
export class SuggestionService {
  constructor(
    @InjectRepository(LeadExtraction) private readonly extractions: Repository<LeadExtraction>,
    @InjectRepository(Message) private readonly messages: Repository<Message>,
  ) {}

  async suggest(conversationId: string): Promise<string | null> {
    const last = await this.messages.findOne({ where: { conversationId, direction: 'IN' }, order: { createdAt: 'DESC' } });
    if (!last) return null;
    const ex = await this.extractions.findOneBy({ conversationId });
    const t = fold(last.text ?? '');
    if (!ex?.phone) {
      if (/\b(gia|bao nhieu|bao gia|chi phi)\b/.test(t))
        return 'Dạ, anh/chị cho em xin số điện thoại (Zalo) để em kết bạn và gửi thông tin, báo giá chi tiết cho mình tiện theo dõi ạ.';
      return 'Dạ, anh/chị cho em xin số điện thoại để em tư vấn kỹ hơn cho mình ạ.';
    }
    if (!ex.address && !ex.addressDetail) return 'Dạ, anh/chị cho em xin địa chỉ lắp đặt để em tư vấn phương án và chi phí phù hợp nhất ạ.';
    if (!ex.need) return 'Dạ, anh/chị đang quan tâm sản phẩm/giải pháp nào để em tư vấn chính xác ạ?';
    return 'Dạ em đã ghi nhận thông tin, kỹ thuật bên em sẽ liên hệ anh/chị trong thời gian sớm nhất ạ. Em cảm ơn anh/chị!';
  }
}
