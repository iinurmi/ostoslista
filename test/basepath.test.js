// The app hosted under a sub-path, e.g. https://example.fi/ostoslista
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer } from './helpers.js';

const BP = '/my-app';
let t, boss, alice, cookie;

before(async () => {
  t = await startTestServer({ basePath: BP });
  boss = t.addMember('Boss', 'admin');
  alice = t.addMember('Alice');
});
after(() => t.close());

test('login link and redirects stay inside the sub-path', async () => {
  const r = await t.req('GET', `${BP}/l/${alice.token}`);
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), `${BP}/`);
  const set = r.headers.get('set-cookie');
  assert.match(set, new RegExp(`Path=${BP}(;|$)`), 'cookie only sent to this app, not to other apps on the domain');
  cookie = set.split(';')[0];
  const bad = await t.req('GET', `${BP}/l/nope`);
  assert.equal(bad.headers.get('location'), `${BP}/?login=invalid`);
});

test('page, assets and API are served under the sub-path', async () => {
  assert.equal((await t.req('GET', `${BP}/`)).status, 200);
  assert.equal((await t.req('GET', `${BP}/app.js`)).status, 200);
  assert.equal((await t.req('GET', `${BP}/api/me`, { cookie })).status, 200);
  const post = await t.req('POST', `${BP}/api/lists/1/items`, { cookie, body: { text: 'Milk' } });
  assert.equal(post.status, 200, post.text);
});

test('root and bare path redirect to the app, other paths are not served', async () => {
  assert.equal((await t.req('GET', BP)).headers.get('location'), `${BP}/`);
  assert.equal((await t.req('GET', '/')).headers.get('location'), `${BP}/`);
  for (const p of ['/api/me', '/app.js', '/my-appX/api/me', '/l/whatever']) {
    assert.equal((await t.req('GET', p, { cookie })).status, 404, p);
  }
  assert.equal((await t.req('GET', '/healthz')).status, 200);
});

test('admin-created links include the sub-path', async () => {
  const c = await t.login(boss);
  const r = await t.req('POST', `${BP}/api/admin/members`, { cookie: c, body: { name: 'Newbie' } });
  assert.equal(r.status, 200, r.text);
  assert.ok(r.json.link.startsWith(`${t.origin}${BP}/l/`), r.json.link);
});

test('frontend uses only relative URLs (works under any sub-path)', async () => {
  const html = (await t.req('GET', `${BP}/`)).text;
  assert.ok(!/(href|src)="\//.test(html), 'index.html has a root-absolute link');
  const manifest = (await t.req('GET', `${BP}/manifest.webmanifest`)).json;
  assert.ok(!manifest.start_url.startsWith('/') && !manifest.icons[0].src.startsWith('/'));
  const js = (await t.req('GET', `${BP}/app.js`)).text;
  assert.ok(!/fetch\(\s*['"`]\//.test(js), 'app.js fetches a root-absolute URL directly');
  assert.ok(!/location\.origin/.test(js), 'app.js builds URLs from location.origin');
  const code = js.replace(/\/\/.*$/gm, ''); // without comments
  assert.ok(!/(^|[^\w])confirm\(/m.test(code), 'use confirmButton(), not window.confirm()');
  assert.ok(!/innerHTML/.test(code), 'put user data in the page with textContent, not innerHTML');
});

test('HEAD works under the sub-path', async () => {
  assert.equal((await t.req('HEAD', `${BP}/`)).status, 200);
  assert.equal((await t.req('HEAD', '/')).status, 302);
});
