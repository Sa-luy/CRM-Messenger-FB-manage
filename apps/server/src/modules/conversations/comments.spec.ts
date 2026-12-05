import { FacebookAdapter } from '../channels/facebook/facebook.adapter';
import { fillName, hideReason } from './comments.service';

describe('Facebook comments (FR-1.8)', () => {
  const adapter = new FacebookAdapter({} as never, { register: () => undefined } as never);
  const feed = (value: object) => ({ object: 'page', entry: [{ id: 'P1', changes: [{ field: 'feed', value }] }] });

  it('reads comment changes from the feed webhook and ignores the rest', () => {
    const [c] = adapter.parseComments(feed({ item: 'comment', verb: 'add', comment_id: 'P1_1_9', post_id: 'P1_1', parent_id: 'P1_1', from: { id: 'U1', name: 'An' }, message: 'giá?', created_time: 1764900000 }));
    expect(c).toMatchObject({ pageExternalId: 'P1', verb: 'add', commentId: 'P1_1_9', postId: 'P1_1', fromId: 'U1', fromName: 'An', text: 'giá?', timestamp: 1764900000000 });
    expect(c.parentId).toBeUndefined(); // parent = the post → top-level comment
    expect(adapter.parseComments(feed({ item: 'comment', verb: 'add', comment_id: 'X', post_id: 'P1_1', parent_id: 'P1_1_9' }))[0].parentId).toBe('P1_1_9');
    expect(adapter.parseComments(feed({ item: 'reaction', verb: 'add', post_id: 'P1_1' }))).toEqual([]);
    expect(adapter.parseComments(feed({ item: 'comment', verb: 'block', comment_id: 'X' }))).toEqual([]);
    expect(adapter.parseComments({ object: 'page', entry: [{ id: 'P1', messaging: [{}] }] })).toEqual([]);
  });

  it('hides comments with a phone number or negative words', () => {
    const s = { hidePhone: true, hideNegative: true };
    expect(hideReason('gọi mình 0912 345 678', s, [])).toBe('có số điện thoại');
    expect(hideReason('lừa đảo', s, ['lua dao'])).toBe('có từ khoá tiêu cực');
    expect(hideReason('giá bao nhiêu shop', s, ['lua dao'])).toBe('');
    expect(hideReason('0912345678', { ...s, hidePhone: false }, [])).toBe('');
  });

  it('fills the commenter name', () => {
    expect(fillName('Chào {name} ạ, {name}', 'Bình')).toBe('Chào Bình ạ, Bình');
    expect(fillName('Chào {name}', null)).toBe('Chào anh/chị');
  });
});
