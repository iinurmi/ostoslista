// Viewing login links again (stored encrypted, key outside the database).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startTestServer } from './helpers.js';
import { decryptToken, encryptToken, loadLinkKey } from '../src/linkcrypto.js';

let t, adminCookie, legacy;
const tokenOf = (link) => link.split('/l/')[1];

before(async () => {
  t = await startTestServer();
  adminCookie = await t.login(t.addMember('Boss', 'admin'));
  legacy = t.addMember('Oldie'); // made with a hash only (like create-admin without a key): nothing to show
});
after(() => t.close());

async function newMember(name) {
  const r = await t.req('POST', '/api/admin/members', { cookie: adminCookie, body: { name } });
  assert.equal(r.status, 200, r.text);
  const cookie = (await t.req('GET', `/l/${tokenOf(r.json.link)}`)).headers.get('set-cookie').split(';')[0];
  return { id: r.json.member.id, link: r.json.link, cookie };
}

test('a member can see their own link again, and it still logs in', async () => {
  const p = await newMember('Ann');
  const r = await t.req('GET', '/api/me/link', { cookie: p.cookie });
  assert.equal(r.status, 200);
  assert.equal(r.json.link, p.link);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.ok((await t.req('GET', `/l/${tokenOf(r.json.link)}`)).headers.get('set-cookie'));
});

test('an admin can see any member\'s link; a member cannot see others', async () => {
  const a = await newMember('Ben');
  const b = await newMember('Cid');
  const r = await t.req('GET', `/api/admin/members/${a.id}/link`, { cookie: adminCookie });
  assert.equal(r.json.link, a.link);
  assert.equal((await t.req('GET', `/api/admin/members/${a.id}/link`, { cookie: b.cookie })).status, 403);
  assert.equal((await t.req('GET', `/api/admin/members/${a.id}/link`)).status, 401);
  assert.equal((await t.req('GET', '/api/me/link')).status, 401);
});

test('the database holds only a hash and ciphertext, never the token', async () => {
  const p = await newMember('Dee');
  const row = t.db.prepare('SELECT link_hash, link_enc FROM members WHERE id = ?').get(p.id);
  const token = tokenOf(p.link);
  assert.ok(!row.link_hash.includes(token) && !row.link_enc.includes(token));
  assert.match(row.link_enc, /^v1:/);
  const dump = JSON.stringify(t.db.prepare('SELECT * FROM members').all());
  assert.ok(!dump.includes(token), 'token must not appear anywhere in the members table');
});

test('links without a stored copy are reported as not viewable', async () => {
  const c = await t.login(legacy);
  assert.equal((await t.req('GET', '/api/me/link', { cookie: c })).json.link, null);
  assert.equal((await t.req('GET', `/api/admin/members/${legacy.id}/link`, { cookie: adminCookie })).json.link, null);
});

test('making your own new link: old link dies, you stay logged in', async () => {
  const p = await newMember('Eve');
  const r = await t.req('POST', '/api/me/link', { cookie: p.cookie, body: {} });
  assert.equal(r.status, 200);
  assert.notEqual(r.json.link, p.link);
  assert.equal((await t.req('GET', '/api/me', { cookie: p.cookie })).status, 200, 'current session kept');
  assert.equal((await t.req('GET', `/l/${tokenOf(p.link)}`)).headers.get('set-cookie'), null, 'old link dead');
  assert.equal((await t.req('GET', '/api/me/link', { cookie: p.cookie })).json.link, r.json.link);
});

test('admin "New link" still logs the member out everywhere (emergency reset)', async () => {
  const p = await newMember('Fay');
  await t.req('POST', `/api/admin/members/${p.id}/link`, { cookie: adminCookie, body: {} });
  assert.equal((await t.req('GET', '/api/me', { cookie: p.cookie })).status, 401);
});

test('with a different key, stored links cannot be read (and nothing crashes)', async () => {
  const s = await startTestServer();
  try {
    const c = await s.login(s.addMember('Boss', 'admin'));
    const r = await s.req('POST', '/api/admin/members', { cookie: c, body: { name: 'Gus' } });
    const enc = s.db.prepare('SELECT link_enc FROM members WHERE id = ?').get(r.json.member.id).link_enc;
    assert.equal(decryptToken(enc, crypto.randomBytes(32)), null);
    assert.equal(decryptToken(enc, s.linkKey), tokenOf(r.json.link));
    assert.equal(decryptToken(enc.slice(0, -2) + 'AA', s.linkKey), null, 'tampering detected');
  } finally {
    await s.close();
  }
});

test('the key file is created once, private, and reused', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'app-key-'));
  try {
    const k1 = loadLinkKey({ dataDir: dir });
    const k2 = loadLinkKey({ dataDir: dir });
    assert.equal(k1.length, 32);
    assert.ok(k1.equals(k2));
    assert.equal(fs.statSync(path.join(dir, 'link.key')).mode & 0o077, 0, 'only the owner may read the key');
    const envKey = crypto.randomBytes(32).toString('base64');
    assert.ok(loadLinkKey({ envKey, dataDir: dir }).equals(Buffer.from(envKey, 'base64')));
    assert.throws(() => loadLinkKey({ envKey: 'short', dataDir: dir }));
    assert.equal(decryptToken(encryptToken('abc', k1), k1), 'abc');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
