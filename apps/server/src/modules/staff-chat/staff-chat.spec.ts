import { canAccess, dmKey, membersOf, TEAM } from './staff-chat.service';

// spec: FR-6.15
describe('staff chat channels', () => {
  it('builds the same 1-1 key whoever opens it', () => {
    expect(dmKey('b', 'a')).toBe(dmKey('a', 'b'));
    expect(dmKey('a', 'b')).toBe('dm:a:b');
  });
  it('lets everyone into the team channel and only the two people into a 1-1 chat', () => {
    expect(canAccess('x', TEAM)).toBe(true);
    expect(canAccess('a', dmKey('a', 'b'))).toBe(true);
    expect(canAccess('b', dmKey('a', 'b'))).toBe(true);
    expect(canAccess('c', dmKey('a', 'b'))).toBe(false);
    expect(canAccess('a', 'dm:a')).toBe(false);
    expect(canAccess('a', 'other')).toBe(false);
  });
  it('sends team messages to everyone and 1-1 messages to its members', () => {
    expect(membersOf(TEAM)).toBeNull();
    expect(membersOf(dmKey('a', 'b'))).toEqual(['a', 'b']);
  });
});
