import http from 'node:http';
import crypto from 'node:crypto';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { hash, newToken } from '../src/auth.js';
import { todayIn } from '../src/logic.js';

/** Start the app on a random port with an in-memory database. */
export async function startTestServer(opts = {}) {
  const db = opts.db || openDb(':memory:');
  const server = http.createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const basePath = opts.basePath || '';
  const origin = `http://127.0.0.1:${port}`;
  const baseUrl = origin + basePath;
  const linkKey = opts.linkKey === undefined ? crypto.randomBytes(32) : opts.linkKey;
  server.on('request', createApp({ db, config: {
    baseUrl,
    linkKey,
    loginRateMax: opts.loginRateMax ?? 1000,
    passwordRateMax: opts.passwordRateMax ?? 1000,
    passwordGlobalMax: opts.passwordGlobalMax ?? 1000,
    anonEventMax: opts.anonEventMax ?? 1000,
    ...opts.config,
  } }));

  const today = todayIn('Europe/Helsinki');

  /** Adds a member directly in the database and returns their login token. */
  function addMember(name, role = 'member') {
    const token = newToken();
    const id = Number(db.prepare('INSERT INTO members (name, role, link_hash) VALUES (?, ?, ?)').run(name, role, hash(token)).lastInsertRowid);
    return { id, name, token };
  }

  async function req(method, path, { cookie, body, headers = {}, raw } = {}) {
    const h = { ...headers };
    if (cookie) h.cookie = cookie;
    if (body !== undefined && !h['content-type']) h['content-type'] = 'application/json';
    const res = await fetch(origin + path, {
      method, headers: h, redirect: 'manual',
      body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { json = undefined; }
    return { status: res.status, headers: res.headers, json, text };
  }

  /** Logs a member in with their link and returns the session cookie ("app_session=..."). */
  async function login(member) {
    const r = await req('GET', `${basePath}/l/${member.token}`);
    const set = r.headers.get('set-cookie');
    if (!set) throw new Error('login failed: ' + r.status);
    return set.split(';')[0];
  }

  return {
    db, baseUrl, basePath, origin, linkKey, today, addMember, req, login,
    close: () => new Promise((r) => server.close(r)),
  };
}
