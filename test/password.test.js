// Admin password login: security tests. Run with: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startTestServer } from './helpers.js';
import { hashPassword, passwordProblem, generatePassword } from '../src/auth.js';
import { openDb } from '../src/db.js';

const PW = 'correct-Horse-battery-77';
let t, admin, admin2, player;
const setPw = (id, pw) => t.db.prepare('UPDATE members SET password_hash = ? WHERE id = ?').run(hashPassword(pw), id);
const login = (name, password, headers) => t.req('POST', '/api/login', { body: { name, password }, headers });

before(async () => {
  t = await startTestServer({ passwordRateMax: 1000, passwordGlobalMax: 1000 });
  admin = t.addMember('Boss', 'admin');
  admin2 = t.addMember('Boss2', 'admin');
  player = t.addMember('Pleb', 'member');
  setPw(admin.id, PW);
});
after(() => t.close());

test('correct name + password logs in as that admin', async () => {
  const r = await login('Boss', PW);
  assert.equal(r.status, 200, r.text);
  const cookie = r.headers.get('set-cookie');
  assert.match(cookie, /HttpOnly/);
  const me = await t.req('GET', '/api/me', { cookie: cookie.split(';')[0] });
  assert.equal(me.json.member.name, 'Boss');
  assert.equal(me.json.member.role, 'admin');
});

test('wrong password, unknown name and missing fields all give the same 401', async () => {
  const msgs = new Set();
  for (const [n, p] of [['Boss', 'wrong-password-123456'], ['Nobody', PW], ['Boss', ''], ['', ''], ['Boss2', PW]]) {
    const r = await login(n, p);
    assert.equal(r.status, 401, `${n}/${p}`);
    assert.equal(r.headers.get('set-cookie'), null);
    msgs.add(r.json.error);
  }
  assert.equal(msgs.size, 1, 'error messages must not reveal which part was wrong');
});

test('regular members can never log in with a password, even if one is stored', async () => {
  setPw(player.id, PW);
  assert.equal((await login('Pleb', PW)).status, 401);
});

test('deactivated admin cannot log in with a password', async () => {
  setPw(admin2.id, PW);
  assert.equal((await login('Boss2', PW)).status, 200);
  t.db.prepare('UPDATE members SET active = 0 WHERE id = ?').run(admin2.id);
  assert.equal((await login('Boss2', PW)).status, 401);
  t.db.prepare('UPDATE members SET active = 1 WHERE id = ?').run(admin2.id);
});

test('passwords are stored only as scrypt hashes, and the API never returns them', async () => {
  const row = t.db.prepare('SELECT password_hash FROM members WHERE id = ?').get(admin.id);
  assert.match(row.password_hash, /^scrypt\$32768\$8\$1\$/);
  assert.ok(!row.password_hash.includes(PW));
  const c = (await login('Boss', PW)).headers.get('set-cookie').split(';')[0];
  const list = await t.req('GET', '/api/admin/members', { cookie: c });
  assert.ok(!list.text.includes('scrypt'));
  assert.equal(list.json.members.find((m) => m.name === 'Boss').has_password, 1);
});

test('demoting an admin removes their password; admins can turn passwords off', async () => {
  const c = (await login('Boss', PW)).headers.get('set-cookie').split(';')[0];
  setPw(admin2.id, PW);
  await t.req('PATCH', `/api/admin/members/${admin2.id}`, { cookie: c, body: { role: 'member' } });
  assert.equal(t.db.prepare('SELECT password_hash FROM members WHERE id = ?').get(admin2.id).password_hash, null);
  await t.req('PATCH', `/api/admin/members/${admin2.id}`, { cookie: c, body: { role: 'admin' } });
  assert.equal((await login('Boss2', PW)).status, 401, 'old password must not come back');
  setPw(admin2.id, PW);
  await t.req('PATCH', `/api/admin/members/${admin2.id}`, { cookie: c, body: { password_off: true } });
  assert.equal((await login('Boss2', PW)).status, 401);
});

test('cross-origin password login is blocked', async () => {
  assert.equal((await login('Boss', PW, { origin: 'https://evil.example' })).status, 403);
});

test('password guessing is rate limited per address and in total', async () => {
  const s = await startTestServer({ passwordRateMax: 3, passwordGlobalMax: 1000 });
  const s2 = await startTestServer({ passwordRateMax: 1000, passwordGlobalMax: 4 });
  try {
    for (const srv of [s, s2]) {
      const codes = [];
      for (let i = 0; i < 6; i++) codes.push((await srv.req('POST', '/api/login', { body: { name: 'x', password: 'y' } })).status);
      assert.ok(codes.includes(429), codes.join(','));
    }
  } finally {
    await s.close();
    await s2.close();
  }
});

test('weak passwords are rejected, generated ones are strong', () => {
  for (const weak of ['short', 'aaaaaaaaaaaaaaaaaaaa', 'MyPassword12345678', 'salasana-salasana-1', 'Boss-is-the-best-123']) {
    assert.ok(passwordProblem(weak, { name: 'Boss' }), weak);
  }
  assert.equal(passwordProblem('k3Xp9Q-wZ2mVb-7Tn4aR', { name: 'Boss' }), null);
  const g = generatePassword();
  assert.equal(passwordProblem(g), null);
  assert.match(g, /^[A-Za-z0-9]{24}$/, 'no dashes/symbols, so a double-click selects all of it');
  assert.notEqual(g, generatePassword());
});

test('CLI: set-password --generate, weak typed password rejected, --off', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'app-cli-'));
  const env = { ...process.env, DATA_DIR: dir };
  const cli = (args, input) =>
    spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/cli.js', ...args], { env, input, encoding: 'utf8' });
  try {
    assert.equal(cli(['create-admin', 'Chief']).status, 0);
    assert.equal(cli(['set-password', 'Nobody', '--generate']).status, 1, 'unknown member rejected');

    const gen = cli(['set-password', 'Chief', '--generate']);
    assert.equal(gen.status, 0, gen.stderr);
    const pw = gen.stdout.trim().split('\n').pop();
    assert.equal(passwordProblem(pw), null);

    const weak = cli(['set-password', 'Chief'], 'short\nshort\n');
    assert.equal(weak.status, 1);
    assert.match(weak.stderr, /Too weak/);
    const mismatch = cli(['set-password', 'Chief'], 'k3Xp9Q-wZ2mVb-7Tn4aR\nsomething-else-99xyz\n');
    assert.equal(mismatch.status, 1);
    assert.match(mismatch.stderr, /do not match/);
    assert.ok(!weak.stdout.includes('short'), 'typed password must not be echoed');

    const db = openDb(path.join(dir, 'app.db'));
    assert.match(db.prepare("SELECT password_hash FROM members WHERE name = 'Chief'").get().password_hash, /^scrypt\$/);
    db.close();
    assert.equal(cli(['set-password', 'Chief', '--off']).status, 0);
    const db2 = openDb(path.join(dir, 'app.db'));
    assert.equal(db2.prepare("SELECT password_hash FROM members WHERE name = 'Chief'").get().password_hash, null);
    db2.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('end to end: password generated by the CLI logs in over HTTP, even with copy-paste spaces', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'app-e2e-'));
  const env = { ...process.env, DATA_DIR: dir };
  const cli = (args) => spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/cli.js', ...args], { env, encoding: 'utf8' });
  try {
    assert.equal(cli(['create-admin', 'Chief2']).status, 0);
    const gen = cli(['set-password', 'Chief2', '--generate']);
    assert.equal(gen.status, 0, gen.stderr);
    const pw = gen.stdout.trim().split('\n').pop();
    const db = openDb(path.join(dir, 'app.db'));
    const s = await startTestServer({ db });
    try {
      const tryLogin = (name, password) => s.req('POST', '/api/login', { body: { name, password } });
      assert.equal((await tryLogin('Chief2', pw)).status, 200);
      assert.equal((await tryLogin('chief2', `  ${pw}\n`)).status, 200, 'case of name and surrounding spaces ignored');
      assert.equal((await tryLogin('Chief2', pw.slice(0, 6))).status, 401, 'a partial copy must fail');
    } finally {
      await s.close();
      db.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
