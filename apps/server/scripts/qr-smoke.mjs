// E2E check for FR-2.10 (shared vs personal quick replies). node scripts/qr-smoke.mjs [baseUrl]
const BASE = process.argv[2] ?? 'http://localhost:3999';
const ok = (c, m) => { console.log(`${c ? '✔' : '✘'} ${m}`); if (!c) process.exitCode = 1; };
const call = async (path, { token, method = 'GET', json } = {}) => {
  const r = await fetch(BASE + '/api' + path, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(json ? { 'Content-Type': 'application/json' } : {}) }, body: json ? JSON.stringify(json) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const admin = (await call('/auth/login', { method: 'POST', json: { email: 'admin@example.com', password: 'admin123' } })).body.token;
const mk = async (name) => {
  const email = `${name}${Date.now()}@example.com`;
  await call('/users', { token: admin, method: 'POST', json: { name, email, password: 'secret123', maxConcurrent: 5 } });
  return (await call('/auth/login', { method: 'POST', json: { email, password: 'secret123' } })).body.token;
};
const s1 = await mk('QrSale1'), s2 = await mk('QrSale2');
const shared = (await call('/quick-replies', { token: s1 })).body;
ok(shared.length === 4 && shared.every((q) => q.shared && !q.mine), 'sale sees the 4 shared templates, not editable as theirs');
ok((await call(`/quick-replies/${shared[0].id}`, { token: s1, method: 'PATCH', json: { text: 'x' } })).status === 403, 'sale cannot edit a shared template');
ok((await call(`/quick-replies/${shared[0].id}`, { token: s1, method: 'DELETE' })).status === 403, 'sale cannot delete a shared template');
const mine = (await call('/quick-replies', { token: s1, method: 'POST', json: { shortcut: '/Giá ', text: 'Dạ giá bên em là…' } })).body;
ok(mine.shortcut === 'gia' && mine.ownerId, `sale adds their own template (shortcut cleaned to /${mine.shortcut})`);
ok((await call('/quick-replies', { token: s1, method: 'POST', json: { shortcut: 'gia', text: 'trùng' } })).status === 400, 'duplicate shortcut of the same sale refused');
ok(!(await call('/quick-replies', { token: s2 })).body.some((q) => q.id === mine.id), 'another sale does not see it');
ok((await call(`/quick-replies/${mine.id}`, { token: s2, method: 'DELETE' })).status === 403, 'another sale cannot delete it');
ok((await call(`/quick-replies/${mine.id}`, { token: s1, method: 'PATCH', json: { text: 'Dạ giá mới ạ' } })).body.text === 'Dạ giá mới ạ', 'sale edits their own');
const sh = (await call('/quick-replies', { token: admin, method: 'POST', json: { shortcut: 'baohanh', text: 'Bảo hành 10 năm ạ' } })).body;
ok(sh.ownerId === null, 'admin adds a shared template');
ok((await call('/quick-replies', { token: s2 })).body.some((q) => q.id === sh.id), 'every sale sees the new shared template');
ok((await call(`/quick-replies/${sh.id}`, { token: admin, method: 'PATCH', json: { text: 'Bảo hành 12 năm ạ' } })).status === 200, 'admin edits shared');
ok((await call(`/quick-replies/${mine.id}`, { token: s1, method: 'DELETE' })).status === 200, 'sale deletes their own');
ok((await call(`/quick-replies/${sh.id}`, { token: admin, method: 'DELETE' })).status === 200, 'admin deletes shared');
