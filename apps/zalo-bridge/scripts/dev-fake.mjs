// Local UI testing without a Zalo account: fake Zalo on :3100 talking to the dev server on :3000.
// Reads ENCRYPTION_KEY from apps/server/.env. Drive it with POST /fake/scan|inbound|kick (see src/fake.mjs).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const env = readFileSync(fileURLToPath(new URL('../../server/.env', import.meta.url)), 'utf8');
process.env.ENCRYPTION_KEY ??= env.match(/^ENCRYPTION_KEY=(.*)$/m)?.[1]?.trim();
process.env.ZALO_FAKE = '1';
process.env.ZALO_SERVER_URL ??= 'http://localhost:3000/api';
process.env.ZALO_SEND_DELAY_MS ??= '500-1500';
process.env.ZALO_DATA_DIR ??= fileURLToPath(new URL('../../server/data/zalo-dev', import.meta.url));
await import('../src/index.mjs');
