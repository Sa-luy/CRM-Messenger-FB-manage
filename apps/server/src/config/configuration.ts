// spec: design §8 — typed configuration from environment
const num = (v: string | undefined, d: number) => (v === undefined || v === '' ? d : Number(v));

export const configuration = () => ({
  port: num(process.env.PORT, 3000),
  publicUrl: process.env.PUBLIC_URL ?? 'http://localhost:3000',
  jwtSecret: process.env.JWT_SECRET ?? 'dev-secret',
  encryptionKey: process.env.ENCRYPTION_KEY ?? '',
  storageDir: process.env.STORAGE_DIR ?? './storage',
  /** FR-9.4 — the Zalo cá nhân bridge (apps/zalo-bridge); docker: http://zalo:3100 */
  zaloBridgeUrl: process.env.ZALO_BRIDGE_URL ?? 'http://localhost:3100',
  db: {
    type: (process.env.DB_TYPE ?? 'sqlite') as 'sqlite' | 'postgres',
    sqlitePath: process.env.SQLITE_PATH ?? './data/inbox.sqlite',
    url: process.env.DATABASE_URL,
    sync: (process.env.DB_SYNC ?? 'true') === 'true',
  },
  admin: { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD },
  fb: {
    appId: process.env.FB_APP_ID ?? '',
    appSecret: process.env.FB_APP_SECRET ?? '',
    verifyToken: process.env.FB_VERIFY_TOKEN ?? '',
    graphVersion: process.env.FB_GRAPH_VERSION ?? 'v21.0',
  },
  presenceGraceSeconds: num(process.env.PRESENCE_GRACE_SECONDS, 60),
  reassignAfterSeconds: num(process.env.REASSIGN_AFTER_SECONDS, 120),
  leadApi: {
    url: process.env.LEAD_API_URL ?? '',
    authHeader: process.env.LEAD_API_AUTH_HEADER ?? 'X-API-Key',
    key: process.env.LEAD_API_KEY ?? '',
    dedupDays: num(process.env.LEAD_DEDUP_DAYS, 30),
  },
});

export type AppConfig = ReturnType<typeof configuration>;
