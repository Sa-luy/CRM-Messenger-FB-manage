// The real zca-js client, or a fake one (ZALO_FAKE=1) for local end-to-end tests without a Zalo account.
import * as zca from 'zca-js';

if (process.env.ZALO_FAKE === '1') await import('./fake.mjs');

export const ThreadType = zca.ThreadType;
export const LoginEvent = zca.LoginQRCallbackEventType;
export const CloseReason = zca.CloseReason ?? { ManualClosure: 1000, AbnormalClosure: 1006, DuplicateConnection: 3000, KickConnection: 3003 };

export function createZalo() {
  if (process.env.ZALO_FAKE === '1') return new (globalThis.__FakeZalo)();
  // selfListen: messages the sale sends from the phone also reach the inbox (and our own sends come back as echoes)
  return new zca.Zalo({ selfListen: true, checkUpdate: false, logging: false });
}
