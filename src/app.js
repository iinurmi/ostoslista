// HTTP application: routing, auth, authorization and JSON API.
// No framework on purpose: small attack surface, nothing to update, easy to read.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tx } from './db.js';
import { decryptToken, encryptToken } from './linkcrypto.js';
import {
  DUMMY_HASH, SESSION_COOKIE, SESSION_DAYS, hash, newToken, normalizePassword, parseCookies, rateLimiter,
  sessionCookie, verifyPassword,
} from './auth.js';
import { HttpError, bad, cleanItemText, cleanName, isValidTimezone, sortItems, todayIn } from './logic.js';

const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
// Whitelist of static files: no path traversal possible. Add new files in public/ here.
const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/icon.svg': ['icon.svg', 'image/svg+xml'],
  '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'],
};

const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; " +
    "base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer', // personal links must never leak via Referer
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

const MAX_BODY = 64 * 1024;

export function createApp({ db, config }) {
  const baseUrl = (config.baseUrl || `http://localhost:${config.port || 3100}`).replace(/\/$/, '');
  const expectedOrigin = new URL(baseUrl).origin;
  // The app can live at the root (https://list.example.fi) or under a path (https://example.fi/ostoslista).
  // The path comes from BASE_URL; all routes below are written without it.
  const basePath = new URL(baseUrl).pathname.replace(/\/+$/, '');
  const home = basePath + '/';
  const cookiePath = basePath || '/';
  const secureCookies = config.cookieSecure ?? baseUrl.startsWith('https://');
  const loginLimiter = rateLimiter({ windowMs: 15 * 60 * 1000, max: config.loginRateMax ?? 20 });
  const passwordIpLimiter = rateLimiter({ windowMs: 15 * 60 * 1000, max: config.passwordRateMax ?? 5 });
  const passwordGlobalLimiter = rateLimiter({ windowMs: 60 * 60 * 1000, max: config.passwordGlobalMax ?? 30 });

  const q = (sql) => db.prepare(sql);
  const settings = () => q('SELECT name, timezone FROM settings WHERE id = 1').get();
  const today = () => todayIn(settings().timezone);

  function clientIp(req) {
    if (config.trustProxy) {
      const xf = req.headers['x-forwarded-for'];
      if (xf) return String(xf).split(',')[0].trim();
    }
    return req.socket.remoteAddress || 'unknown';
  }

  // ---------- auth ----------
  function sessionMember(req) {
    const sid = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    if (!sid || sid.length > 100) return null;
    const row = q(
      `SELECT m.id, m.name, m.role FROM sessions s JOIN members m ON m.id = s.member_id
       WHERE s.id_hash = ? AND s.expires_at > ? AND m.active = 1`,
    ).get(hash(sid), Date.now());
    return row || null;
  }
  const requireMember = (ctx) => {
    if (!ctx.member) throw new HttpError(401, 'login required: open your personal link');
    return ctx.member;
  };
  const requireAdmin = (ctx) => {
    const m = requireMember(ctx);
    if (m.role !== 'admin') throw new HttpError(403, 'admin only');
    return m;
  };

  /** Create a session for a member and return the Set-Cookie header value. */
  function startSession(memberId) {
    const sid = newToken();
    const maxAge = SESSION_DAYS * 86400;
    q('INSERT INTO sessions (id_hash, member_id, expires_at) VALUES (?, ?, ?)').run(hash(sid), memberId, Date.now() + maxAge * 1000);
    q('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
    return sessionCookie(sid, { secure: secureCookies, maxAgeSec: maxAge, path: cookiePath });
  }

  const linkFor = (token) => `${baseUrl}/l/${token}`;
  function createLink(memberId) {
    const token = newToken();
    const enc = config.linkKey ? encryptToken(token, config.linkKey) : null;
    q('UPDATE members SET link_hash = ?, link_enc = ? WHERE id = ?').run(hash(token), enc, memberId);
    return linkFor(token);
  }
  /** The member's current link, or null if it can't be shown. */
  function currentLink(memberId) {
    const row = q('SELECT link_enc FROM members WHERE id = ?').get(memberId);
    const token = decryptToken(row?.link_enc, config.linkKey);
    return token ? linkFor(token) : null;
  }

  // ---------- routes ----------
  const routes = [];
  const route = (method, pattern, handler) => {
    const keys = [];
    const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => (keys.push(k), '([^/]+)')) + '$');
    routes.push({ method, re, keys, handler });
  };

  // Personal login link
  route('GET', '/l/:token', (ctx, res) => {
    if (!loginLimiter(clientIp(ctx.req))) throw new HttpError(429, 'too many login attempts, try again later');
    const m = q('SELECT id FROM members WHERE link_hash = ? AND active = 1').get(hash(ctx.params.token));
    if (!m) {
      res.writeHead(302, { Location: `${home}?login=invalid`, 'Cache-Control': 'no-store' });
      return res.end();
    }
    res.writeHead(302, { Location: home, 'Set-Cookie': startSession(m.id), 'Cache-Control': 'no-store' });
    res.end();
  });

  // Admin password login (optional; set with `cli.js set-password`). Body: { name, password }
  route('POST', '/api/login', (ctx, res) => {
    const ip = clientIp(ctx.req);
    // Per-address limit, plus a total limit so many addresses together can't guess either.
    if (!passwordIpLimiter(ip) || !passwordGlobalLimiter('all')) {
      throw new HttpError(429, 'too many login attempts, try again later');
    }
    const { name } = ctx.body;
    const password = normalizePassword(ctx.body.password);
    if (typeof name !== 'string' || typeof password !== 'string' || name.length > 64 || password.length > 200) {
      throw new HttpError(401, 'wrong name or password');
    }
    const m = q("SELECT id, password_hash FROM members WHERE name = ? AND active = 1 AND role = 'admin'").get(name.trim());
    // Always run the slow check, so the response time doesn't reveal whether the name exists.
    const ok = verifyPassword(password, m?.password_hash || DUMMY_HASH) && Boolean(m?.password_hash);
    if (!ok) throw new HttpError(401, 'wrong name or password');
    res.setHeader('Set-Cookie', startSession(m.id));
    return { ok: true };
  });

  route('POST', '/api/logout', (ctx, res) => {
    const sid = parseCookies(ctx.req.headers.cookie)[SESSION_COOKIE];
    if (sid) q('DELETE FROM sessions WHERE id_hash = ?').run(hash(sid));
    res.setHeader('Set-Cookie', sessionCookie('', { secure: secureCookies, maxAgeSec: 0, path: cookiePath }));
    return { ok: true };
  });

  route('GET', '/api/me', (ctx) => {
    const m = requireMember(ctx);
    return { member: m, settings: settings(), today: today() };
  });

  function renameMember(id, input) {
    const name = cleanName(input);
    if (q('SELECT 1 FROM members WHERE name = ? AND id != ?').get(name, id)) throw new HttpError(409, 'name already taken');
    q('UPDATE members SET name = ? WHERE id = ?').run(name, id);
    return name;
  }
  // Change your own name.
  route('PATCH', '/api/me', (ctx) => {
    const m = requireMember(ctx);
    if (ctx.body.name === undefined) throw bad('name is required');
    renameMember(m.id, ctx.body.name);
    return { member: q('SELECT id, name, role FROM members WHERE id = ?').get(m.id) };
  });

  // A member's own login link (to open the app on another device).
  route('GET', '/api/me/link', (ctx) => {
    const m = requireMember(ctx);
    return { link: currentLink(m.id) };
  });
  // Make a new link for yourself. The old link stops working; logged-in devices stay logged in.
  route('POST', '/api/me/link', (ctx) => {
    const m = requireMember(ctx);
    return { link: createLink(m.id) };
  });

  // ---------- EXAMPLE FEATURE: a shared list ----------
  // Every logged-in member can see and change every item (it's shared). Replace with your own feature,
  // and keep the pattern: validate in logic.js, check access with requireMember/requireAdmin, test it.
  const itemRow = (id) => q('SELECT id, text, done, created_by, created_at, updated_at FROM items WHERE id = ?').get(id);
  const getItem = (id) => {
    const it = itemRow(Number(id));
    if (!it) throw new HttpError(404, 'item not found');
    return it;
  };
  route('GET', '/api/items', (ctx) => {
    requireMember(ctx);
    const items = q(
      `SELECT i.id, i.text, i.done, i.created_at, m.name AS created_by_name
       FROM items i LEFT JOIN members m ON m.id = i.created_by`,
    ).all();
    return { items: sortItems(items).map((i) => ({ ...i, done: Boolean(i.done) })) };
  });
  route('POST', '/api/items', (ctx) => {
    const m = requireMember(ctx);
    const text = cleanItemText(ctx.body.text);
    if (q('SELECT COUNT(*) n FROM items').get().n >= 1000) throw new HttpError(409, 'the list is full (1000 items)');
    const { lastInsertRowid } = q('INSERT INTO items (text, created_by) VALUES (?, ?)').run(text, m.id);
    return { item: itemRow(Number(lastInsertRowid)) };
  });
  route('PATCH', '/api/items/:id', (ctx) => {
    requireMember(ctx);
    const it = getItem(ctx.params.id);
    const b = ctx.body;
    if (b.text === undefined && b.done === undefined) throw bad('text or done is required');
    if (b.done !== undefined && typeof b.done !== 'boolean') throw bad('done must be true/false');
    const text = b.text !== undefined ? cleanItemText(b.text) : it.text;
    const done = b.done !== undefined ? (b.done ? 1 : 0) : it.done;
    q("UPDATE items SET text = ?, done = ?, updated_at = datetime('now') WHERE id = ?").run(text, done, it.id);
    return { item: itemRow(it.id) };
  });
  route('DELETE', '/api/items/:id', (ctx) => {
    requireMember(ctx);
    q('DELETE FROM items WHERE id = ?').run(getItem(ctx.params.id).id);
    return { ok: true };
  });
  // Remove everything that is done (e.g. after shopping).
  route('POST', '/api/items/clear-done', (ctx) => {
    requireMember(ctx);
    const { changes } = q('DELETE FROM items WHERE done = 1').run();
    return { ok: true, removed: Number(changes) };
  });

  // ---------- admin ----------
  route('GET', '/api/admin/members', (ctx) => {
    requireAdmin(ctx);
    return {
      members: q(
        `SELECT id, name, role, active, created_at, password_hash IS NOT NULL AS has_password
         FROM members ORDER BY active DESC, name`,
      ).all(),
    };
  });
  route('POST', '/api/admin/members', (ctx) => {
    requireAdmin(ctx);
    const name = cleanName(ctx.body.name);
    const role = ctx.body.role === 'admin' ? 'admin' : 'member';
    if (q('SELECT 1 FROM members WHERE name = ?').get(name)) throw new HttpError(409, 'name already taken');
    const { lastInsertRowid } = q('INSERT INTO members (name, role) VALUES (?, ?)').run(name, role);
    const id = Number(lastInsertRowid);
    return { member: { id, name, role, active: 1 }, link: createLink(id) };
  });
  function guardLastAdmin(id, change) {
    const m = q('SELECT role, active FROM members WHERE id = ?').get(id);
    if (!m) throw new HttpError(404, 'member not found');
    const losesAdmin = m.role === 'admin' && m.active && (change.role === 'member' || change.active === false || change.delete);
    if (losesAdmin) {
      const { n } = q("SELECT COUNT(*) n FROM members WHERE role = 'admin' AND active = 1").get();
      if (n <= 1) throw new HttpError(409, 'cannot remove the last admin');
    }
    return m;
  }
  route('PATCH', '/api/admin/members/:id', (ctx) => {
    requireAdmin(ctx);
    const id = Number(ctx.params.id);
    const b = ctx.body;
    guardLastAdmin(id, b);
    if (b.role !== undefined && !['admin', 'member'].includes(b.role)) throw bad('role must be admin or member');
    if (b.active !== undefined && typeof b.active !== 'boolean') throw bad('active must be true/false');
    tx(db, () => {
      if (b.name !== undefined) renameMember(id, b.name);
      if (b.role !== undefined) {
        q('UPDATE members SET role = ? WHERE id = ?').run(b.role, id);
        // A demoted admin loses their password, so a later promotion doesn't revive an old one.
        if (b.role === 'member') q('UPDATE members SET password_hash = NULL WHERE id = ?').run(id);
      }
      // Admins can turn off a password from the app. Setting one requires server access (cli.js).
      if (b.password_off === true) q('UPDATE members SET password_hash = NULL WHERE id = ?').run(id);
      if (b.active !== undefined) {
        q('UPDATE members SET active = ? WHERE id = ?').run(b.active ? 1 : 0, id);
        if (!b.active) q('DELETE FROM sessions WHERE member_id = ?').run(id);
      }
    });
    return { member: q('SELECT id, name, role, active FROM members WHERE id = ?').get(id) };
  });
  route('GET', '/api/admin/members/:id/link', (ctx) => {
    requireAdmin(ctx);
    const id = Number(ctx.params.id);
    if (!q('SELECT 1 FROM members WHERE id = ?').get(id)) throw new HttpError(404, 'member not found');
    return { link: currentLink(id) };
  });
  route('POST', '/api/admin/members/:id/link', (ctx) => {
    requireAdmin(ctx);
    const id = Number(ctx.params.id);
    if (!q('SELECT 1 FROM members WHERE id = ?').get(id)) throw new HttpError(404, 'member not found');
    // New link invalidates the old link AND logs the member out everywhere.
    q('DELETE FROM sessions WHERE member_id = ?').run(id);
    return { link: createLink(id) };
  });
  route('DELETE', '/api/admin/members/:id', (ctx) => {
    requireAdmin(ctx);
    const id = Number(ctx.params.id);
    guardLastAdmin(id, { delete: true });
    q('DELETE FROM members WHERE id = ?').run(id);
    return { ok: true };
  });

  route('PATCH', '/api/admin/settings', (ctx) => {
    requireAdmin(ctx);
    const b = ctx.body;
    if (b.timezone !== undefined && !isValidTimezone(b.timezone)) throw bad('unknown timezone');
    const name = b.name !== undefined ? cleanName(b.name) : undefined;
    if (name !== undefined) q('UPDATE settings SET name = ? WHERE id = 1').run(name);
    if (b.timezone !== undefined) q('UPDATE settings SET timezone = ? WHERE id = 1').run(b.timezone);
    return { settings: settings() };
  });

  // ---------- request handler ----------
  async function readBody(req) {
    return new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size <= MAX_BODY) chunks.push(c);
        else if (size > MAX_BODY * 16) req.destroy(); // abusive upload: just drop it
      });
      req.on('end', () => (size > MAX_BODY ? reject(new HttpError(413, 'body too large')) : resolve(Buffer.concat(chunks).toString('utf8'))));
      req.on('error', reject);
    });
  }

  return async function handler(req, res) {
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
    if (secureCookies) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    try {
      const url = new URL(req.url, 'http://x');
      // HEAD is answered like GET (Node leaves out the body). Uptime monitors use HEAD.
      const method = req.method === 'HEAD' ? 'GET' : req.method;

      // Health check is always available at the root (used by Docker and monitoring).
      if (method === 'GET' && url.pathname === '/healthz') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        return res.end('ok');
      }

      let pathname = url.pathname;
      if (basePath) {
        if (pathname === basePath || pathname === '/') {
          // ".../ostoslista" -> ".../ostoslista/" so relative links in the page work
          res.writeHead(302, { Location: home + url.search, 'Cache-Control': 'no-store' });
          return res.end();
        }
        if (!pathname.startsWith(basePath + '/')) throw new HttpError(404, 'not found');
        pathname = pathname.slice(basePath.length);
      }

      if (method === 'GET' && STATIC[pathname]) {
        const [file, type] = STATIC[pathname];
        res.writeHead(200, { 'Content-Type': type, 'Cache-Control': file === 'index.html' ? 'no-store' : 'no-cache' });
        return res.end(fs.readFileSync(path.join(PUBLIC_DIR, file)));
      }
      const r = routes.find((x) => x.method === method && x.re.test(pathname));
      if (!r) {
        const exists = routes.some((x) => x.re.test(pathname));
        throw new HttpError(exists ? 405 : 404, exists ? 'method not allowed' : 'not found');
      }

      const ctx = { req, url, params: {}, body: {} };
      const m = pathname.match(r.re);
      r.keys.forEach((k, i) => (ctx.params[k] = decodeURIComponent(m[i + 1])));

      if (method !== 'GET') {
        // CSRF defence: state changes must be same-origin JSON requests.
        const origin = req.headers.origin;
        if (origin && origin !== expectedOrigin) throw new HttpError(403, 'cross-origin request blocked');
        if (!String(req.headers['content-type'] || '').startsWith('application/json')) {
          throw new HttpError(415, 'Content-Type must be application/json');
        }
        const raw = await readBody(req);
        if (raw) {
          try {
            ctx.body = JSON.parse(raw);
          } catch {
            throw bad('invalid JSON');
          }
          if (!ctx.body || typeof ctx.body !== 'object' || Array.isArray(ctx.body)) throw bad('body must be a JSON object');
        }
      }

      ctx.member = sessionMember(req);

      const result = await r.handler(ctx, res);
      if (res.writableEnded) return;
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(result));
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      if (status === 500) console.error(e);
      if (!res.headersSent) res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ error: status === 500 ? 'internal error' : e.message }));
    }
  };
}
