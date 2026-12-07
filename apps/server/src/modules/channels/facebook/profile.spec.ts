import { FacebookAdapter } from './facebook.adapter';
import { GraphError } from './graph.client';

// FR-2.13 — customer name falls back to the page's conversation list when the User Profile API is not allowed
const target = { pageExternalId: 'PAGE1', pageToken: 'T', contactExternalId: 'PSID1' };
const adapter = (request: (method: string, path: string) => Promise<unknown>) =>
  new FacebookAdapter({ request } as any, { register: () => undefined } as any);

describe('FacebookAdapter.getProfile', () => {
  it('uses the profile API when allowed', async () => {
    const a = adapter(async () => ({ name: 'Lan Anh', profile_pic: 'https://x/p.jpg' }));
    await expect(a.getProfile(target)).resolves.toEqual({ name: 'Lan Anh', avatarUrl: 'https://x/p.jpg' });
  });

  it('falls back to the conversation participants when the profile API is refused', async () => {
    const paths: string[] = [];
    const a = adapter(async (_m, path) => {
      paths.push(path);
      if (path.startsWith('PSID1?')) throw new GraphError('missing permissions', 400, {});
      return { data: [{ participants: { data: [{ id: 'PAGE1', name: 'Shop' }, { id: 'PSID1', name: 'Nguyễn Hùng' }] } }] };
    });
    await expect(a.getProfile(target)).resolves.toEqual({ name: 'Nguyễn Hùng' });
    expect(paths[1]).toContain('PAGE1/conversations?platform=messenger&user_id=PSID1');
  });

  it('returns no name when neither source has one', async () => {
    const a = adapter(async () => { throw new GraphError('nope', 400, {}); });
    await expect(a.getProfile(target)).resolves.toEqual({ name: undefined });
  });
});
