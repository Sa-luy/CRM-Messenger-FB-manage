// FR-9.5 end-to-end smoke test for Telegram cá nhân, with the server's fake Telegram (no Telegram account needed).
// Start a built server on a fresh DB with TELEGRAM_FAKE=1 (and ENCRYPTION_KEY, ADMIN_EMAIL, ADMIN_PASSWORD from .env),
// then, with the same env exported: node scripts/telegram-smoke.mjs [serverBase] [--keep]
// Fake Telegram: login code 11111; a phone ending in 9 also asks for the 2-step password "matkhau".
// Groups: -1001001 "Nhóm Kho Hà Nội", -1001002 "Nhóm Kỹ thuật", -1001003 "Gia đình".
const BASE = process.argv.find((a) => a.startsWith('http')) ?? 'http://localhost:3999';
const KEEP = process.argv.includes('--keep');
const ADMIN_EMAIL = process.env.ADMIN_EMAIL ?? 'admin@example.com';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? 'admin123';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (cond, msg) => { console.log(`${cond ? '✔' : '✘'} ${msg}`); if (!cond) process.exitCode = 1; };
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

async function call(path, { token, method = 'GET', json, form } = {}) {
  const res = await fetch(BASE + '/api' + path, {
    method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(json ? { 'Content-Type': 'application/json' } : {}) },
    body: json ? JSON.stringify(json) : form,
  });
  const t = await res.text();
  try { return { status: res.status, body: JSON.parse(t), raw: t }; } catch { return { status: res.status, body: t, raw: t }; }
}
const fake = (action, json = {}) => call(`/dev/telegram-fake/${action}`, { method: 'POST', json }).then((r) => r.body);
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await sleep(250); }
}
const items = (r) => r.body?.items ?? [];

const admin = (await call('/auth/login', { method: 'POST', json: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD } })).body.token;
ok(!!admin, 'super admin login');
const mk = async (name, role = 'AGENT') => {
  const email = `${name.toLowerCase()}${Date.now()}@example.com`;
  await call('/users', { token: admin, method: 'POST', json: { name, email, password: 'secret123', maxConcurrent: 5, role } });
  return (await call('/auth/login', { method: 'POST', json: { email, password: 'secret123' } })).body;
};
const lan = await mk('Lan');
const minh = await mk('Minh');
const hoa = await mk('Hoa', 'ADMIN');
ok(!!lan.token && !!minh.token && !!hoa.token, 'two sales and an admin created');

// 1) API ID / hash: Super Admin only
ok((await call('/settings/telegram-app', { token: hoa.token, method: 'PUT', json: { apiId: 1, apiHash: 'a'.repeat(32) } })).status === 403, 'an Admin cannot set the Telegram API');
ok((await call('/settings/telegram-app', { token: admin, method: 'PUT', json: { apiId: 'x', apiHash: 'y' } })).status === 400, 'bad API ID / hash refused');
const creds = await call('/settings/telegram-app', { token: admin, method: 'PUT', json: { apiId: 123456, apiHash: '0123456789abcdef0123456789abcdef' } });
ok(creds.body.set && creds.body.apiId === 123456 && !creds.raw.includes('0123456789abcdef0123'), 'Super Admin saves it; the hash never comes back');

// 2) Lan links her Telegram: phone → code → done
ok((await call('/telegram/accounts', { token: lan.token })).body.length === 0, 'no account yet (no Telegram tab)');
ok((await call('/telegram/accounts/login', { token: lan.token, method: 'POST', json: { phone: 'abc' } })).status === 400, 'bad phone refused');
const l1 = (await call('/telegram/accounts/login', { token: lan.token, method: 'POST', json: { phone: '0912 345 678' } })).body;
ok(l1.step === 'code', 'code requested');
ok((await call(`/telegram/accounts/login/${l1.id}/code`, { token: minh.token, method: 'POST', json: { code: '11111' } })).status === 404, "another user cannot use Lan's login");
ok((await call(`/telegram/accounts/login/${l1.id}/code`, { token: lan.token, method: 'POST', json: { code: '00000' } })).status === 400, 'wrong code refused');
const d1 = (await call(`/telegram/accounts/login/${l1.id}/code`, { token: lan.token, method: 'POST', json: { code: '11111' } })).body;
ok(d1.step === 'done' && !!d1.accountId, 'right code → linked');
const acc = d1.accountId;
const mine = await call('/telegram/accounts', { token: lan.token });
ok(mine.body.length === 1 && mine.body[0].connected && mine.body[0].name.includes('+84912345678'), 'Lan sees her account connected');
ok(!mine.raw.includes('fake:'), 'the session never comes back from the API');

// 2b) Minh: 2-step password
const l2 = (await call('/telegram/accounts/login', { token: minh.token, method: 'POST', json: { phone: '+84988777669' } })).body;
const s2 = (await call(`/telegram/accounts/login/${l2.id}/code`, { token: minh.token, method: 'POST', json: { code: '11111' } })).body;
ok(s2.step === 'password', '2-step verification asks for the password');
ok((await call(`/telegram/accounts/login/${l2.id}/password`, { token: minh.token, method: 'POST', json: { password: 'sai' } })).status === 400, 'wrong password refused');
const d2 = (await call(`/telegram/accounts/login/${l2.id}/password`, { token: minh.token, method: 'POST', json: { password: 'matkhau' } })).body;
ok(d2.step === 'done', 'right password → linked');

// 3) groups: only the owner picks; only picked groups come in
ok((await call(`/telegram/accounts/${acc}/groups`, { token: minh.token })).status === 403, "Minh cannot see Lan's groups");
ok((await call(`/telegram/accounts/${acc}/groups`, { token: hoa.token })).status === 403, "an admin cannot see Lan's groups");
const groups = (await call(`/telegram/accounts/${acc}/groups`, { token: lan.token })).body;
ok(groups.length === 3 && groups.every((g) => !g.selected), 'Lan lists her groups, none chosen yet');
await fake('inject', { account: '84912345678', chatId: '-1001001', text: 'tin trước khi chọn', senderName: 'Tùng' });
await sleep(800);
ok(items(await call('/conversations?tab=telegram', { token: lan.token })).length === 0, 'nothing comes in before a group is chosen');
await call(`/telegram/accounts/${acc}/groups`, { token: lan.token, method: 'PUT', json: { chatIds: ['-1001001', '-1001002'] } });
ok((await call('/telegram/accounts', { token: lan.token })).body[0].groups === 2, '2 groups chosen');

await fake('inject', { account: '84912345678', chatId: '-1001001', text: 'Hàng về kho rồi, SĐT 0905123456, 12 Lê Lợi, Đà Nẵng, cần pin lưu trữ', senderName: 'Tùng Kho' });
await fake('inject', { account: '84912345678', chatId: '-1001003', text: 'Tối nay ăn gì', senderName: 'Mẹ' });
await fake('inject', { account: '84912345678', chatId: '999', text: 'chat riêng', senderName: 'Bạn' });
const conv = await until(async () => items(await call('/conversations?tab=telegram', { token: lan.token }))[0]);
ok(conv?.contact?.name === 'Nhóm Kho Hà Nội' && conv.channel === 'TELEGRAM', 'chosen group → conversation in the Telegram tab');
ok(conv?.assigneeId === lan.user.id && conv?.status === 'OPEN', "it is Lan's, OPEN, not queued");
await sleep(800);
ok(items(await call('/conversations?tab=telegram', { token: lan.token })).length === 1, 'unchosen group and private chat ignored');
const msgs = (await call(`/conversations/${conv.id}/messages`, { token: lan.token })).body.filter((m) => m.direction === 'IN');
ok(msgs[0]?.senderName === 'Tùng Kho', "each message shows who wrote it");

// 4) nobody else sees it — admins included — and it is not a customer
ok(!items(await call('/conversations', { token: lan.token })).some((c) => c.channel === 'TELEGRAM'), 'NOT in "Tất cả tin nhắn"');
const cl = (await call('/conversations/counts', { token: lan.token })).body;
ok(cl.telegram === 1 && cl.all === 0, `Lan's counts: telegram=1, all=0 (got ${cl.telegram}, ${cl.all})`);
for (const [who, t] of [['Super Admin', admin], ['Admin', hoa.token], ['Minh', minh.token]]) {
  ok(items(await call('/conversations?tab=telegram', { token: t })).length === 0 && (await call('/conversations/counts', { token: t })).body.telegram === 0, `${who} does not list it`);
  ok((await call(`/conversations/${conv.id}`, { token: t })).status === 403, `${who} cannot open it`);
}
ok((await call(`/conversations/${conv.id}/assign`, { token: admin, method: 'POST', json: { userId: minh.user.id } })).status === 403, 'admin cannot transfer it');
ok(!(await call('/conversations?q=Lê Lợi', { token: admin })).raw.includes(conv.id), 'admin search does not find it');
const lead = await call(`/conversations/${conv.id}/lead`, { token: lan.token });
ok(!lead.body?.extraction?.phone && !(lead.body?.leads ?? []).length, 'no lead from a Telegram message');
ok(!(await call(`/conversations/${conv.id}`, { token: lan.token })).body.awaitingReply, 'not counted as a customer waiting');
const all = (await call('/telegram/accounts/all', { token: hoa.token })).body;
ok(all.length === 2 && all.some((a) => a.ownerName === 'Lan' && a.groups === 2), 'admin sees who linked which account (metadata only)');
ok((await call('/telegram/accounts/all', { token: lan.token })).status === 403, 'a sale cannot list everyone');

// 5) files in, replies out, the phone's own messages, no duplicates
await fake('inject', { account: '84912345678', chatId: '-1001001', text: 'Ảnh hàng', senderName: 'Tùng Kho', file: { name: 'hang.png', mime: 'image/png', base64: PNG } });
const withFile = await until(async () => (await call(`/conversations/${conv.id}/messages`, { token: lan.token })).body.find((m) => m.attachments?.[0]?.url?.startsWith('/api/media/')));
ok(!!withFile, 'a picture is stored in our media');
const form = new FormData(); form.append('text', 'Em nhận rồi ạ');
ok((await call(`/conversations/${conv.id}/messages`, { token: lan.token, method: 'POST', form })).status < 300, 'Lan replies from the inbox');
const out = await until(async () => (await fake('sent')).find((s) => s.chatId === '-1001001' && s.text === 'Em nhận rồi ạ'));
ok(out?.account === '84912345678', "sent with Lan's own account");
await fake('inject', { account: '84912345678', chatId: '-1001001', text: 'Em nhận rồi ạ', out: true, msgId: out?.msgId });
await fake('inject', { account: '84912345678', chatId: '-1001001', text: 'Gửi từ điện thoại', out: true });
await sleep(2500);
const after = (await call(`/conversations/${conv.id}/messages`, { token: lan.token })).body;
ok(after.filter((m) => m.text === 'Em nhận rồi ạ').length === 1, 'our own reply coming back is not duplicated');
ok(after.some((m) => m.text === 'Gửi từ điện thoại' && m.direction === 'OUT' && /điện thoại/.test(m.senderName)), "the sale's phone message shows as theirs");
const ff = new FormData(); ff.append('files', new Blob([Buffer.from(PNG, 'base64')], { type: 'image/png' }), 'anh.png');
await call(`/conversations/${conv.id}/messages`, { token: lan.token, method: 'POST', form: ff });
ok(!!(await until(async () => (await fake('sent')).find((s) => s.kind === 'file' && s.chatId === '-1001001'))), 'a picture goes out');

// 6) session logged out from the phone → shown as disconnected (health check runs every 2 min; reconnect shows the error at once)
await fake('revoke', { account: '84988777669' });

// 7) removing: Minh's account by the Super Admin (sale left)
const minhAcc = (await call('/telegram/accounts', { token: minh.token })).body[0];
ok((await call(`/telegram/accounts/${minhAcc.id}`, { token: hoa.token, method: 'DELETE' })).status === 403, 'an Admin cannot remove it');
ok((await call(`/telegram/accounts/${minhAcc.id}`, { token: admin, method: 'DELETE' })).status === 200, 'the Super Admin can');
ok((await call('/telegram/accounts', { token: minh.token })).body.length === 0, "Minh's account is gone");

if (KEEP) console.log('--keep: data left in place');
