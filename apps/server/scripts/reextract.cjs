// Re-run the lead extractors over every conversation's inbound messages and fix lead_extractions + AUTO leads.
// Usage on the VPS: docker compose -f docker-compose.vps.yml exec -T server node - < apps/server/scripts/reextract.cjs
const { Client } = require('pg');
const base = '/app/server/dist/modules/leads/extractors/';
const req = (f) => { try { return require(base + f); } catch { return require(require('path').resolve('dist/modules/leads/extractors/' + f)); } };
const { PhoneExtractor } = req('phone.extractor.js');
const { AddressExtractor } = req('address.extractor.js');
const { NeedExtractor, needScore } = req('need.extractor.js');
const { DEFAULT_SETTINGS } = (() => { try { return require('/app/server/dist/modules/settings/settings.service.js'); } catch { return require(require('path').resolve('dist/modules/settings/settings.service.js')); } })();
(async () => {
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  const kwRow = await db.query(`select value from settings where key='leads.needKeywords'`).catch(() => ({ rows: [] }));
  const kw = kwRow.rows[0]?.value ?? DEFAULT_SETTINGS['leads.needKeywords'];
  const ctx = { needKeywords: typeof kw === 'string' ? JSON.parse(kw) : kw };
  const xs = [new PhoneExtractor(), new AddressExtractor(), new NeedExtractor()];
  const convs = (await db.query(`select distinct "conversationId" id from messages where direction='IN' and text is not null`)).rows;
  for (const { id } of convs) {
    const msgs = (await db.query(`select text from messages where "conversationId"=$1 and direction='IN' and text is not null order by "createdAt"`, [id])).rows;
    const ex = { phone: null, address: null, addressDetail: null, need: null };
    for (const { text } of msgs) {
      const f = Object.assign({}, ...xs.map((x) => x.extract(text, ctx)));
      if (f.phone) ex.phone = f.phone;
      if (f.address) ex.address = f.address;
      if (f.addressDetail && (!ex.addressDetail || f.addressDetail.length > ex.addressDetail.length)) ex.addressDetail = f.addressDetail;
      if (f.need && (!ex.need || needScore(f.need, ctx.needKeywords) > needScore(ex.need, ctx.needKeywords))) ex.need = f.need;
    }
    const r = await db.query(`update lead_extractions set phone=coalesce($2,phone), address=$3, "addressDetail"=$4, need=coalesce($5,need) where "conversationId"=$1 returning *`,
      [id, ex.phone, ex.address, ex.addressDetail, ex.need]);
    const note = ex.addressDetail ? `Địa chỉ chi tiết: ${ex.addressDetail}` : null;
    const l = await db.query(`update leads set address=coalesce($2,address), need=coalesce($3,need), note=coalesce($4,note) where "conversationId"::text=$1 and source='AUTO' returning id`,
      [id, ex.address, ex.need, note]);
    console.log(id.slice(0, 8), JSON.stringify(ex), 'extraction:', r.rowCount, 'auto leads:', l.rowCount);
  }
  await db.end();
})().catch((e) => { console.error(e.message); process.exit(1); });
