// FR-2.13 — fetch the profile picture of Messenger customers who have none yet, once Meta approves
// "Business Asset User Profile Access" (before that, only people with a role on the app come back).
// Inbound only re-fetches profiles for nameless contacts, so older customers need this one-off pass.
// Dry run by default (counts what would change, writes nothing); APPLY=1 downloads the pictures into
// storage and updates contacts. Prints counts only, never names, ids or tokens.
// Usage on the VPS:
//   docker compose -f docker-compose.vps.yml exec -T server node - < apps/server/scripts/backfill-avatars.cjs
//   docker compose -f docker-compose.vps.yml exec -T -e APPLY=1 server node - < apps/server/scripts/backfill-avatars.cjs
// Optional: LIMIT=50 to try a few first.
const { Client } = require('/app/server/node_modules/pg');
const { createDecipheriv, randomUUID } = require('crypto');
const fs = require('fs/promises');
const path = require('path');

const APPLY = process.env.APPLY === '1';
const LIMIT = Number(process.env.LIMIT) || 0;
const version = process.env.FB_GRAPH_VERSION || 'v21.0';
const storageRoot = path.resolve('/app/server', process.env.STORAGE_DIR || './storage');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const dec = (enc) => {
  const [iv, tag, data] = enc.split('.').map((b) => Buffer.from(b, 'base64'));
  const d = createDecipheriv('aes-256-gcm', Buffer.from(process.env.ENCRYPTION_KEY, 'base64'), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(data), d.final()]).toString('utf8');
};

/** Same layout as MediaService.save(): storage/YYYY/MM/<uuid>.jpg served at /api/media/... */
async function store(buf) {
  const now = new Date();
  const rel = path.posix.join(String(now.getFullYear()), String(now.getMonth() + 1).padStart(2, '0'), randomUUID() + '.jpg');
  const abs = path.join(storageRoot, rel);
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, buf);
  return `/api/media/${rel}`;
}

/** PSID contacts: User Profile API. Comment contacts (c:<id>): the picture edge, as CommentsService does. */
async function pictureUrl(externalId, token) {
  const q = (p) => fetch(`https://graph.facebook.com/${version}/${p}${p.includes('?') ? '&' : '?'}access_token=${encodeURIComponent(token)}`).then((r) => r.json());
  if (externalId.startsWith('c:')) {
    const r = await q(`${externalId.slice(2)}/picture?redirect=false&type=normal`);
    if (r.error) return { error: r.error };
    return { url: r.data && !r.data.is_silhouette ? r.data.url : null };
  }
  const r = await q(`${externalId}?fields=profile_pic`);
  if (r.error) return { error: r.error };
  return { url: r.profile_pic ?? null };
}

(async () => {
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  console.log(APPLY ? 'APPLY: downloading pictures and updating contacts' : 'DRY RUN: nothing is written (set APPLY=1 to apply)');
  const pages = (await db.query(`select id, name, "accessTokenEnc" from pages where "isActive" and channel = 'MESSENGER'`)).rows;
  for (const p of pages) {
    const rows = (await db.query(
      `select id, "externalId" from contacts where "pageId" = $1 and "avatarUrl" is null order by "createdAt" desc ${LIMIT ? `limit ${LIMIT}` : ''}`, [p.id])).rows;
    const token = dec(p.accessTokenEnc);
    const stat = { candidates: rows.length, found: 0, noPicture: 0, saved: 0, failed: 0 };
    const errors = {};
    for (const c of rows) {
      const r = await pictureUrl(c.externalId, token).catch((e) => ({ error: { code: 'fetch', message: e.message } }));
      if (r.error) {
        const k = `${r.error.code}/${r.error.error_subcode ?? '-'}`;
        errors[k] = (errors[k] ?? 0) + 1;
        stat.failed++;
        // rate limit: stop this page rather than hammering Graph
        if ([4, 17, 32, 613].includes(r.error.code)) { console.log(`[page ${p.id.slice(0, 8)}] rate limited, stopping; run again later`); break; }
      } else if (!r.url) {
        stat.noPicture++;
      } else {
        stat.found++;
        if (APPLY) {
          try {
            const res = await fetch(r.url);
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const url = await store(Buffer.from(await res.arrayBuffer()));
            await db.query(`update contacts set "avatarUrl" = $1 where id = $2 and "avatarUrl" is null`, [url, c.id]);
            stat.saved++;
          } catch { stat.failed++; }
        }
      }
      await sleep(120);
    }
    console.log(`[page ${p.id.slice(0, 8)}] ${JSON.stringify(stat)}${Object.keys(errors).length ? ' errors ' + JSON.stringify(errors) : ''}`);
  }
  await db.end();
})().catch((e) => { console.log('fail', e.message); process.exit(1); });
