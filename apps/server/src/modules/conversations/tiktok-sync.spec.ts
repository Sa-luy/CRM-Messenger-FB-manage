import { tiktokCommentEvent } from './tiktok-sync';

// spec: FR-9.3 — TikTok comments become the same comment events as Facebook ones
describe('tiktokCommentEvent', () => {
  const page = { externalId: 'OPEN_ID' };
  const video = { item_id: '111', caption: 'Pin mặt trời', thumbnail_url: 'https://t/x.jpg', share_url: 'https://www.tiktok.com/@a/video/111' };

  it('maps a customer comment with video info and picture', () => {
    const e = tiktokCommentEvent(page, video, {
      comment_id: 'c1', video_id: '111', text: 'giá bao nhiêu', create_time: '1700000000',
      unique_identifier: 'U1', user_id: 'old', username: 'khach', display_name: 'Khách A', profile_image: 'https://p/a.jpg',
    });
    expect(e).toMatchObject({
      pageExternalId: 'OPEN_ID', verb: 'add', commentId: 'c1', postId: '111', fromId: 'U1', fromName: 'Khách A',
      fromAvatar: 'https://p/a.jpg', text: 'giá bao nhiêu', timestamp: 1700000000000, synced: true,
      post: { permalinkUrl: video.share_url, text: 'Pin mặt trời', image: 'https://t/x.jpg' },
    });
    expect(e.parentId).toBeUndefined();
  });

  it('a reply keeps its parent; the account owner speaks as the page', () => {
    const e = tiktokCommentEvent(page, undefined, { comment_id: 'r1', video_id: '111', text: 'dạ', create_time: '1700000100', owner: true, username: 'shop' }, 'c1');
    expect(e.parentId).toBe('c1');
    expect(e.fromId).toBe('OPEN_ID');
    expect(e.fromName).toBe('@shop');
    expect(e.post).toBeUndefined();
  });
});
