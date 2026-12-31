// Security & access-control tests for the base every app gets. Run with: npm test
// When you add an endpoint, add it to "every admin endpoint..." or "API requires login" below.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer } from './helpers.js';

let t, admin, alice, bob, adminCookie, aliceCookie;

before(async () => {
  t = await startTestServer();
  admin = t.addMember('Boss', 'admin');
  alice = t.addMember('Alice');
  bob = t.addMember('Bob');
  adminCookie = await t.login(admin);
  aliceCookie = await t.login(alice);
});
after(() => t.close());

// ---- authentication ----
test('API requires login', async () => {
  for (const p of ['/api/me', '/api/me/link', '/api/lists', '/api/lists/1', '/api/lists/1/trips', '/api/trips/1']) {
    assert.equal((await t.req('GET', p)).status, 401, p);
  }
  for (const [m, p] of [['PATCH', '/api/me'], ['POST', '/api/me/link'], ['POST', '/api/lists/1/items'], ['PATCH', '/api/items/1'],
    ['DELETE', '/api/items/1'], ['POST', '/api/undo/x'], ['PATCH', '/api/lists/1'], ['POST', '/api/lists/1/done'], ['POST', '/api/trips/1/readd'],
    ['POST', '/api/lists/1/sublists'], ['PATCH', '/api/sublists/1'], ['DELETE', '/api/sublists/1'], ['POST', '/api/sublists/1/activate']]) {
    assert.equal((await t.req(m, p, { body: {} })).status, 401, `${m} ${p}`);
  }
});

test('valid personal link logs in with a hardened cookie', async () => {
  const r = await t.req('GET', `/l/${alice.token}`);
  assert.equal(r.status, 302);
  const c = r.headers.get('set-cookie');
  assert.match(c, /HttpOnly/);
  assert.match(c, /SameSite=Lax/);
  assert.equal(r.headers.get('location'), '/');
});

test('invalid or guessed link does not log in', async () => {
  const r = await t.req('GET', '/l/not-a-real-token');
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('set-cookie'), null);
  assert.equal(r.headers.get('location'), '/?login=invalid');
});

test('forged / random session cookie is rejected', async () => {
  const r = await t.req('GET', '/api/me', { cookie: 'app_session=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' });
  assert.equal(r.status, 401);
});

test('tokens are stored hashed, never in plain text', () => {
  const rows = t.db.prepare('SELECT link_hash FROM members').all();
  for (const r of rows) assert.match(r.link_hash, /^[0-9a-f]{64}$/);
  const sessions = t.db.prepare('SELECT id_hash FROM sessions').all();
  for (const s of sessions) assert.match(s.id_hash, /^[0-9a-f]{64}$/);
  assert.ok(!rows.some((r) => r.link_hash === alice.token));
});

test('logout ends the session', async () => {
  const c = await t.login(alice);
  assert.equal((await t.req('POST', '/api/logout', { cookie: c, body: {} })).status, 200);
  assert.equal((await t.req('GET', '/api/me', { cookie: c })).status, 401);
});

// ---- renaming ----
test('members can rename themselves; admins can rename anyone', async () => {
  const dave = t.addMember('Dave');
  const daveCookie = await t.login(dave);
  const patchMe = (cookie, name) => t.req('PATCH', '/api/me', { cookie, body: { name } });
  const r = await patchMe(daveCookie, '  Super   Seppo ');
  assert.equal(r.status, 200);
  assert.equal(r.json.member.name, 'Super Seppo'); // extra spaces removed
  assert.equal(r.json.member.id, dave.id);
  assert.equal((await patchMe(daveCookie, 'alice')).status, 409); // taken (case-insensitive)
  assert.equal((await patchMe(daveCookie, 'x'.repeat(40))).status, 400);
  assert.equal((await patchMe(daveCookie, '   ')).status, 400);
  assert.equal((await t.req('PATCH', '/api/me', { cookie: daveCookie, body: {} })).status, 400);
  // members cannot rename others
  assert.equal((await t.req('PATCH', `/api/admin/members/${bob.id}`, { cookie: daveCookie, body: { name: 'Hacked' } })).status, 403);
  // admin renames another member
  const a = await t.req('PATCH', `/api/admin/members/${dave.id}`, { cookie: adminCookie, body: { name: 'Ruutana' } });
  assert.equal(a.status, 200);
  assert.equal(a.json.member.name, 'Ruutana');
  assert.equal((await t.req('GET', '/api/me', { cookie: daveCookie })).json.member.name, 'Ruutana');
  assert.equal((await t.req('PATCH', `/api/admin/members/${dave.id}`, { cookie: adminCookie, body: { name: 'Bob' } })).status, 409);
});

// ---- authorization ----
test('every admin endpoint is forbidden for members and anonymous users', async () => {
  const calls = [
    ['GET', '/api/admin/members'],
    ['POST', '/api/admin/members', { name: 'Evil' }],
    ['PATCH', `/api/admin/members/${alice.id}`, { role: 'admin' }],
    ['GET', `/api/admin/members/${bob.id}/link`],
    ['POST', `/api/admin/members/${bob.id}/link`, {}],
    ['DELETE', `/api/admin/members/${bob.id}`, {}],
    ['PATCH', '/api/admin/settings', { name: 'Hacked' }],
    ['GET', '/api/admin/catalog'],
    ['POST', '/api/admin/categories', { name: 'Evil' }],
    ['PATCH', '/api/admin/categories/1', { name: 'Evil' }],
    ['DELETE', '/api/admin/categories/1', {}],
    ['POST', '/api/admin/stores', { name: 'Evil' }],
    ['PATCH', '/api/admin/stores/1', { name: 'Evil' }],
    ['DELETE', '/api/admin/stores/2', {}],
    ['GET', '/api/admin/keywords'],
    ['POST', '/api/admin/keywords', { word: 'evil', category_id: 1 }],
    ['DELETE', '/api/admin/keywords/maito', {}],
    ['POST', '/api/admin/hidden-words', { words: ['evil'], hidden: true }],
    ['POST', '/api/admin/lists', { name: 'Evil' }],
    ['PATCH', '/api/admin/lists/1', { name: 'Evil' }],
    ['DELETE', '/api/admin/lists/2', {}],
  ];
  for (const [m, p, body] of calls) {
    const r = await t.req(m, p, { cookie: aliceCookie, body });
    assert.equal(r.status, 403, `${m} ${p} returned ${r.status}`);
    const anon = await t.req(m, p, { body });
    assert.equal(anon.status, 401, `anonymous ${m} ${p} returned ${anon.status}`);
  }
  // and nothing changed
  assert.equal(t.db.prepare('SELECT role FROM members WHERE id = ?').get(alice.id).role, 'member');
  assert.notEqual(t.db.prepare('SELECT name FROM settings').get().name, 'Hacked');
  assert.equal(t.db.prepare("SELECT COUNT(*) n FROM categories WHERE name = 'Evil'").get().n, 0);
  assert.equal(t.db.prepare('SELECT COUNT(*) n FROM stores').get().n, 2);
  assert.equal(t.db.prepare('SELECT COUNT(*) n FROM lists').get().n, 2);
  assert.ok(t.db.prepare("SELECT 1 FROM keywords WHERE word = 'maito'").get());
});

test('admin can change settings, with validation', async () => {
  const r = await t.req('PATCH', '/api/admin/settings', { cookie: adminCookie, body: { name: ' Home ', timezone: 'Europe/Amsterdam' } });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.json.settings, { name: 'Home', timezone: 'Europe/Amsterdam' });
  assert.equal((await t.req('PATCH', '/api/admin/settings', { cookie: adminCookie, body: { timezone: 'Mars/Base' } })).status, 400);
  assert.equal((await t.req('PATCH', '/api/admin/settings', { cookie: adminCookie, body: { name: '' } })).status, 400);
  assert.equal((await t.req('GET', '/api/me', { cookie: aliceCookie })).json.settings.name, 'Home');
});

test('deactivated member is logged out and link stops working', async () => {
  const carl = t.addMember('Carl');
  const c = await t.login(carl);
  assert.equal((await t.req('PATCH', `/api/admin/members/${carl.id}`, { cookie: adminCookie, body: { active: false } })).status, 200);
  assert.equal((await t.req('GET', '/api/me', { cookie: c })).status, 401);
  assert.equal((await t.req('GET', `/l/${carl.token}`)).headers.get('set-cookie'), null);
});

test('rotating a link invalidates old link and old sessions', async () => {
  const dan = t.addMember('Dan');
  const c = await t.login(dan);
  const r = await t.req('POST', `/api/admin/members/${dan.id}/link`, { cookie: adminCookie, body: {} });
  assert.equal(r.status, 200);
  assert.equal((await t.req('GET', '/api/me', { cookie: c })).status, 401);
  assert.equal((await t.req('GET', `/l/${dan.token}`)).headers.get('set-cookie'), null);
  const newToken = r.json.link.split('/l/')[1];
  assert.equal((await t.req('GET', `/l/${newToken}`)).status, 302);
});

test('the last admin cannot be removed or demoted', async () => {
  assert.equal((await t.req('PATCH', `/api/admin/members/${admin.id}`, { cookie: adminCookie, body: { role: 'member' } })).status, 409);
  assert.equal((await t.req('PATCH', `/api/admin/members/${admin.id}`, { cookie: adminCookie, body: { active: false } })).status, 409);
  assert.equal((await t.req('DELETE', `/api/admin/members/${admin.id}`, { cookie: adminCookie, body: {} })).status, 409);
});

test('invalid role or active values are rejected and change nothing', async () => {
  const ed = t.addMember('Ed');
  const r = await t.req('PATCH', `/api/admin/members/${ed.id}`, { cookie: adminCookie, body: { name: 'Edward', role: 'king' } });
  assert.equal(r.status, 400);
  assert.equal(t.db.prepare('SELECT name FROM members WHERE id = ?').get(ed.id).name, 'Ed', 'nothing saved');
  assert.equal((await t.req('PATCH', `/api/admin/members/${ed.id}`, { cookie: adminCookie, body: { active: 'no' } })).status, 400);
});

// ---- CSRF / request hardening ----
test('cross-origin state change is blocked', async () => {
  const r = await t.req('POST', '/api/lists/1/items', { cookie: aliceCookie, headers: { origin: 'https://evil.example' }, body: { text: 'x' } });
  assert.equal(r.status, 403);
});

test('form-encoded (non-JSON) state change is rejected', async () => {
  const r = await t.req('POST', '/api/lists/1/items', {
    cookie: aliceCookie,
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    raw: 'text=1',
  });
  assert.equal(r.status, 415);
});

test('oversized and malformed bodies are rejected', async () => {
  const json = { 'content-type': 'application/json' };
  const big = await t.req('POST', '/api/lists/1/items', { cookie: aliceCookie, headers: json, raw: '{"x":"' + 'a'.repeat(70000) + '"}' });
  assert.equal(big.status, 413);
  assert.equal((await t.req('POST', '/api/lists/1/items', { cookie: aliceCookie, headers: json, raw: '{not json' })).status, 400);
  assert.equal((await t.req('POST', '/api/lists/1/items', { cookie: aliceCookie, headers: json, raw: '[1,2]' })).status, 400);
});

test('SQL injection attempts are treated as plain data', async () => {
  const name = "Robert'); DROP TABLE members;--";
  const r = await t.req('POST', '/api/admin/members', { cookie: adminCookie, body: { name } });
  assert.equal(r.status, 200);
  assert.ok(t.db.prepare('SELECT COUNT(*) n FROM members').get().n > 0);
  assert.equal((await t.req('PATCH', "/api/items/1' OR 1=1--", { cookie: aliceCookie, body: { done: true } })).status, 404);
});

test('static files cannot be escaped with path traversal', async () => {
  for (const p of ['/../package.json', '/%2e%2e/src/app.js', '/public/../src/db.js', '/data/app.db']) {
    const r = await t.req('GET', p);
    assert.notEqual(r.status, 200, p);
    assert.ok(!r.text.includes('DatabaseSync'), p);
  }
});

test('security headers are set', async () => {
  const r = await t.req('GET', '/');
  assert.match(r.headers.get('content-security-policy'), /script-src 'self'/);
  assert.match(r.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(r.headers.get('x-frame-options'), 'DENY');
});

test('errors do not leak internals', async () => {
  const r = await t.req('GET', '/api/nope', { cookie: aliceCookie });
  assert.equal(r.status, 404);
  assert.ok(!/at .*\.js/.test(r.text));
});

test('broken URLs and cookies give a clean 400/401, never a server error', async () => {
  const errors = [];
  const orig = console.error;
  console.error = (...a) => errors.push(a); // a 500 would log here
  try {
    assert.equal((await t.req('GET', '/l/%E0%A4%A')).status, 400);
    assert.equal((await t.req('PATCH', '/api/items/%E0%A4%A', { cookie: aliceCookie, body: { done: true } })).status, 400);
    assert.equal((await t.req('GET', '/api/me', { cookie: 'app_session=%E0%A4%A' })).status, 401);
    // a broken cookie next to a good one doesn't spoil the good one
    assert.equal((await t.req('GET', '/api/me', { cookie: `other=%E0%A4%A; ${aliceCookie}` })).status, 200);
    // "//" can't be parsed as a path; fetch() won't send it, so use a raw socket
    const net = await import('node:net');
    const line = await new Promise((resolve, reject) => {
      const s = net.connect(Number(new URL(t.origin).port), '127.0.0.1', () => s.write('GET // HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n'));
      let d = '';
      s.on('data', (c) => (d += c)).on('end', () => resolve(d.split('\r\n')[0])).on('error', reject);
    });
    assert.match(line, / 400 /);
  } finally {
    console.error = orig;
  }
  assert.deepEqual(errors, [], 'nothing should be logged as an internal error');
});

test('login link brute force is rate limited', async () => {
  const s = await startTestServer({ loginRateMax: 5 });
  try {
    const codes = [];
    for (let i = 0; i < 8; i++) codes.push((await s.req('GET', `/l/guess${i}`)).status);
    assert.ok(codes.includes(429), codes.join(','));
  } finally {
    await s.close();
  }
});

test('HEAD requests are answered like GET, without a body (uptime monitors)', async () => {
  for (const p of ['/', '/healthz', '/app.js']) {
    const r = await t.req('HEAD', p);
    assert.equal(r.status, 200, p);
    assert.equal(r.text, '', p);
  }
  assert.equal((await t.req('HEAD', '/api/me')).status, 401);
  assert.equal((await t.req('HEAD', '/api/me', { cookie: aliceCookie })).status, 200);
});
