// FR-2.13 — fill in customer names that are still empty ("Khách hàng"), from each active page's conversation list
// (participants carry the name even without the User Profile API feature). Prints counts only, never names or tokens.
// Usage on the VPS: docker compose -f docker-compose.vps.yml exec -T server node - < apps/server/scripts/backfill-names.cjs
const { Client } = require('pg');
const { createDecipheriv } = require('crypto');

const dec = (enc) => {
  const [iv, tag, data] = enc.split('.').map((b) => Buffer.from(b, 'base64'));
  const d = createDecipheriv('aes-256-gcm', Buffer.from(process.env.ENCRYPTION_KEY, 'base64'), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(data), d.final()]).toString('utf8');
};

(async () => {
  const version = process.env.FB_GRAPH_VERSION || 'v21.0';
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  const pages = (await db.query(`select id, name, "externalId", "accessTokenEnc" from pages where "isActive" and channel = 'MESSENGER'`)).rows;
  for (const p of pages) {
    const missing = new Map((await db.query(`select id, "externalId" from contacts where "pageId" = $1 and (name is null or name in ('', 'Khách hàng'))`, [p.id])).rows
      .map((r) => [r.externalId, r.id]));
    if (!missing.size) { console.log(`${p.name}: no unnamed customers`); continue; }
    const token = dec(p.accessTokenEnc);
    let url = `https://graph.facebook.com/${version}/${p.externalId}/conversations?platform=messenger&limit=100&fields=participants&access_token=${encodeURIComponent(token)}`;
    let updated = 0;
    for (let i = 0; url && i < 50 && missing.size; i++) {
      const r = await (await fetch(url)).json();
      if (r.error) { console.log(`${p.name}: Graph error ${r.error.message}`); break; }
      for (const c of r.data ?? []) {
        for (const x of c.participants?.data ?? []) {
          const id = missing.get(x.id);
          if (!id || !x.name) continue;
          await db.query(`update contacts set name = $1 where id = $2`, [x.name, id]);
          await db.query(`update messages set "senderName" = $1 where "senderType" = 'CUSTOMER' and ("senderName" is null or "senderName" = 'Khách hàng') and "conversationId" in (select id from conversations where "contactId" = $2)`, [x.name, id]);
          missing.delete(x.id);
          updated++;
        }
      }
      url = r.paging?.next ?? null;
    }
    console.log(`${p.name}: named ${updated}, still unnamed ${missing.size}`);
  }
  await db.end();
})().catch((e) => { console.log('ERR', e.message); process.exitCode = 1; });
