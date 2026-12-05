import { isDuplicateReply } from './lead-push.service';

describe('isDuplicateReply (FR-5.8 chống trùng)', () => {
  it('recognises a CRM that says the phone is already there', () => {
    expect(isDuplicateReply(409, '')).toBe(true);
    expect(isDuplicateReply(400, '{"success":false,"message":"Số điện thoại đã tồn tại"}')).toBe(true);
    expect(isDuplicateReply(200, '{"status":"error","msg":"Khách hàng đã có trong hệ thống"}')).toBe(true);
    expect(isDuplicateReply(422, 'Duplicate entry 0963177745')).toBe(true);
    expect(isDuplicateReply(400, 'Phone already exists')).toBe(true);
  });
  it('other errors are still retried', () => {
    expect(isDuplicateReply(401, 'Unauthorized')).toBe(false);
    expect(isDuplicateReply(500, 'Internal Server Error')).toBe(false);
    expect(isDuplicateReply(400, 'API key does not exist')).toBe(false);
  });
});
