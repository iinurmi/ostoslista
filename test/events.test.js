// Security log (decision 0010): the right events are recorded, nothing secret is stored,
// addresses are shortened, old events are cleaned up, and the log is readable only on the server (decision 0011).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer } from './helpers.js';
import { openDb } from '../src/db.js';
import { hashPassword } from '../src/auth.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const PASSWORD = 'Correct-Horse-Battery-Staple-42';
let t, boss, alice, bossCookie, aliceCookie;
const secrets = []; // every token, link, cookie and password seen in this file

before(async () => {
  t = await startTestServer();
  boss = t.addMember('Boss', 'admin');
  alice = t.addMember('Alice');
  t.db.prepare('UPDATE members SET password_hash = ? WHERE id = ?').run(hashPassword(PASSWORD), boss.id);
  bossCookie = await t.login(boss);
  aliceCookie = await t.login(alice);
  secrets.push(boss.token, alice.token, bossCookie.split('=')[1], aliceCookie.split('=')[1], PASSWORD);
});
after(() => t.close());

const events = () => t.db.prepare('SELECT * FROM events ORDER BY id').all();
const last = (type) => events().filter((e) => e.type === type).at(-1);

test('logins, failed logins and logouts are recorded', async () => {
  assert.equal(last('login.link.ok').actor_id, alice.id);

  await t.req('GET', '/l/not-a-real-token');
  const fail = last('login.link.fail');
  assert.equal(fail.actor_id, null);

  const ok = await t.req('POST', '/api/login', { body: { name: 'Boss', password: PASSWORD } });
  assert.equal(ok.status, 200);
  secrets.push(ok.headers.get('set-cookie').split(';')[0].split('=')[1]);
  assert.equal(last('login.password.ok').actor_id, boss.id);

  await t.req('POST', '/api/login', { body: { name: 'Boss', password: 'wrong-guess-123' } });
  assert.equal(last('login.password.fail').target_id, boss.id, 'the guessed admin is recorded');
  await t.req('POST', '/api/login', { body: { name: 'Nobody', password: 'wrong-guess-123' } });
  assert.equal(last('login.password.fail').target_id, null);

  const c = await t.login(alice);
  secrets.push(c.split('=')[1]);
  await t.req('POST', '/api/logout', { cookie: c, body: {} });
  assert.equal(last('logout').actor_id, alice.id);
});

test('admin changes are recorded with who did it and to whom', async () => {
  const add = await t.req('POST', '/api/admin/members', { cookie: bossCookie, body: { name: 'Carl' } });
  const carl = add.json.member.id;
  secrets.push(add.json.link);
  assert.deepEqual(pick(last('member.create')), { actor_id: boss.id, target_id: carl, detail: 'role=member' });

  await t.req('PATCH', `/api/admin/members/${carl}`, { cookie: bossCookie, body: { name: 'Carlos', role: 'admin' } });
  assert.deepEqual(pick(last('member.update')), { actor_id: boss.id, target_id: carl, detail: 'name role=admin' });
  await t.req('PATCH', `/api/admin/members/${carl}`, { cookie: bossCookie, body: { active: false } });
  assert.equal(last('member.update').detail, 'active=false');

  const view = await t.req('GET', `/api/admin/members/${alice.id}/link`, { cookie: bossCookie });
  secrets.push(view.json.link || 'no-link');
  assert.deepEqual(pick(last('link.view')), { actor_id: boss.id, target_id: alice.id, detail: null });

  const rot = await t.req('POST', `/api/admin/members/${carl}/link`, { cookie: bossCookie, body: {} });
  secrets.push(rot.json.link);
  assert.deepEqual(pick(last('link.new')), { actor_id: boss.id, target_id: carl, detail: 'logged_out_everywhere' });

  await t.req('DELETE', `/api/admin/members/${carl}`, { cookie: bossCookie, body: {} });
  assert.deepEqual(pick(last('member.delete')), { actor_id: boss.id, target_id: carl, detail: null });

  await t.req('PATCH', '/api/admin/settings', { cookie: bossCookie, body: { timezone: 'Europe/Amsterdam' } });
  assert.deepEqual(pick(last('settings.update')), { actor_id: boss.id, target_id: null, detail: 'timezone' });

  const own = await t.req('POST', '/api/me/link', { cookie: aliceCookie, body: {} });
  secrets.push(own.json.link);
  assert.deepEqual(pick(last('link.new')), { actor_id: alice.id, target_id: alice.id, detail: null });
  await t.req('PATCH', '/api/me', { cookie: aliceCookie, body: { name: 'Alicia' } });
  assert.deepEqual(pick(last('member.rename')), { actor_id: alice.id, target_id: alice.id, detail: null });
});
const pick = (e) => ({ actor_id: e.actor_id, target_id: e.target_id, detail: e.detail });

test('deleting a category, store or tab is recorded (they take data with them)', async () => {
  const cat = await t.req('POST', '/api/admin/categories', { cookie: bossCookie, body: { name: 'Testiosasto' } });
  await t.req('DELETE', `/api/admin/categories/${cat.json.category.id}`, { cookie: bossCookie, body: {} });
  assert.equal(last('category.delete').actor_id, boss.id);
  assert.equal(last('category.delete').detail, `id=${cat.json.category.id}`);

  const store = await t.req('POST', '/api/admin/stores', { cookie: bossCookie, body: { name: 'Testikauppa' } });
  await t.req('DELETE', `/api/admin/stores/${store.json.store.id}`, { cookie: bossCookie, body: {} });
  assert.equal(last('store.delete').actor_id, boss.id);

  const tab = await t.req('POST', '/api/admin/lists', { cookie: bossCookie, body: { name: 'Testivälilehti' } });
  await t.req('DELETE', `/api/admin/lists/${tab.json.list.id}`, { cookie: bossCookie, body: {} });
  assert.equal(last('tab.delete').actor_id, boss.id);
  secrets.push('Testiosasto', 'Testikauppa', 'Testivälilehti'); // names typed by the admin must not be stored
});

test('the log never contains tokens, links, cookies, passwords or names', () => {
  const raw = JSON.stringify(t.db.prepare('SELECT * FROM events').all());
  assert.ok(raw.length > 100, 'there should be events by now');
  for (const s of secrets) {
    const token = s.includes('/l/') ? s.split('/l/')[1] : s;
    assert.ok(!raw.includes(token), 'a secret ended up in the log');
  }
  for (const word of ['/l/', 'http', 'Alice', 'Alicia', 'Carl', 'Nobody', 'wrong-guess', 'app_session']) {
    assert.ok(!raw.includes(word), `"${word}" ended up in the log`);
  }
});

test('addresses are stored shortened', () => {
  const ips = new Set(events().map((e) => e.ip));
  assert.deepEqual([...ips], ['127.0.0.0']);
});

test('the log cannot be read over the web, not even by admins', async () => {
  for (const cookie of [undefined, aliceCookie, bossCookie]) {
    assert.equal((await t.req('GET', '/api/admin/events', { cookie })).status, 404);
  }
  const page = (await t.req('GET', '/app.js')).text;
  // Look for the endpoint and the heading, not the bare word "events" (that also matches e.g. preventScroll).
  assert.ok(!/admin\/events|Security log/i.test(page), 'the page has no security log view');
});

test('the security-log command shows the log on the server, without secrets', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'app-log-'));
  try {
    const db = openDb(path.join(dir, 'app.db'));
    const s = await startTestServer({ db });
    const dora = s.addMember('Dora');
    await s.login(dora);
    await s.req('GET', '/l/not-a-real-token');
    await s.close();
    db.prepare('INSERT INTO events (at, type) VALUES (?, ?)').run(Date.now() - 10 * 86400 * 1000, 'logout'); // 10 days old
    db.close();

    const cli = (...args) => spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/cli.js', 'security-log', ...args],
      { env: { ...process.env, DATA_DIR: dir }, encoding: 'utf8' });
    const out = cli();
    assert.equal(out.status, 0, out.stderr);
    assert.match(out.stdout, /last 7 days .*: 2 events/);
    assert.match(out.stdout, /Logged in with link\s+Dora/);
    assert.match(out.stdout, /^! .*Wrong or old login link/m);
    assert.ok(!out.stdout.includes(dora.token), 'no login token in the output');
    assert.ok(!out.stdout.includes('not-a-real-token'));

    assert.match(cli('--days', '30').stdout, /: 3 events/);
    const fails = cli('--failures').stdout;
    assert.match(fails, /: 1 events/);
    assert.ok(!fails.includes('Logged in with link'));
    assert.equal(cli('--days', '0').status, 1);
    assert.equal(cli('--days', 'lots').status, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('rate-limit hits are recorded, and failed-login floods are capped', async () => {
  const s = await startTestServer({ loginRateMax: 2, anonEventMax: 5 });
  try {
    for (let i = 0; i < 10; i++) await s.req('GET', `/l/guess${i}`);
    const rows = s.db.prepare('SELECT type, detail FROM events').all();
    assert.ok(rows.some((e) => e.type === 'login.rate_limited' && e.detail === 'link'), JSON.stringify(rows));
    assert.equal(rows.length, 5, 'at most 5 events a minute from people who are not logged in');
  } finally {
    await s.close();
  }
});

test('events older than 90 days are deleted automatically', async () => {
  const db = openDb(':memory:');
  const day = 86400 * 1000;
  const ins = db.prepare('INSERT INTO events (at, type) VALUES (?, ?)');
  ins.run(Date.now() - 91 * day, 'old');
  ins.run(Date.now() - 89 * day, 'recent');
  const s = await startTestServer({ db });
  try {
    await s.req('GET', '/l/whatever'); // any event triggers the clean-up
    const types = db.prepare('SELECT type FROM events').all().map((e) => e.type);
    assert.deepEqual(types, ['recent', 'login.link.fail']);
  } finally {
    await s.close();
  }
});
