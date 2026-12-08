import test from 'node:test';
import assert from 'node:assert/strict';
import { toEvent } from '../src/convert.mjs';

const msg = (o) => ({ type: 0, threadId: 'C1', isSelf: false, data: { msgId: '9', ts: '1700000000000', dName: 'An', ...o } });

test('plain text', () => {
  const e = toEvent('Z', msg({ msgType: 'webchat', content: 'Chào shop' }));
  assert.equal(e.text, 'Chào shop');
  assert.deepEqual(e.attachments, []);
  assert.equal(e.threadId, 'C1');
  assert.equal(e.msgId, '9');
});
test('photo with caption', () => {
  const e = toEvent('Z', msg({ msgType: 'chat.photo', content: { href: 'https://f/a.jpg', title: 'mái nhà', thumb: 't' } }));
  assert.deepEqual(e.attachments, [{ type: 'image', url: 'https://f/a.jpg', name: undefined }]);
  assert.equal(e.text, 'mái nhà');
});
test('file keeps its name', () => {
  const e = toEvent('Z', msg({ msgType: 'share.file', content: { href: 'https://f/x', title: 'hoa-don.pdf' } }));
  assert.equal(e.attachments[0].type, 'file');
  assert.equal(e.attachments[0].name, 'hoa-don.pdf');
});
test('sticker and unknown types become a placeholder', () => {
  assert.equal(toEvent('Z', msg({ msgType: 'chat.sticker', content: { id: 1 } })).text, '[Nhãn dán]');
  assert.match(toEvent('Z', msg({ msgType: 'chat.location', content: { lat: 1 } })).text, /xem trên điện thoại/);
});
test('shared link', () => {
  assert.equal(toEvent('Z', msg({ msgType: 'chat.recommended', content: { href: 'https://x.vn', title: 'X' } })).text, 'X\nhttps://x.vn');
});
