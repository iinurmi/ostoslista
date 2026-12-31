// HTTP application: routing, auth, authorization and JSON API.
// No framework on purpose: small attack surface, nothing to update, easy to read.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { tx } from './db.js';
import { decryptToken, encryptToken } from './linkcrypto.js';
import {
  DUMMY_HASH, SESSION_COOKIE, SESSION_DAYS, hash, newToken, normalizePassword, parseCookies, rateLimiter,
  safeDecode, sessionCookie, verifyPassword,
} from './auth.js';
import {
  HttpError, bad, categorize, cleanCategoryName, cleanItemText, cleanName, cleanQty, cleanText, groupItems, isValidTimezone,
  normalizeText, parseItemInput, todayIn, truncateIp, validateOrder,
} from './logic.js';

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
const EVENT_DAYS = 90; // how long the security log is kept (decision 0010). Read it on the server: cli.js security-log (decision 0011)
const EVENT_MAX_ROWS = 50000; // hard cap, in case of a flood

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

  // ---------- security log (decision 0010) ----------
  // One row per security event. `detail` only ever holds short fixed words chosen here in the code:
  // never user text, names, tokens, links, cookies or passwords. IPs are shortened (truncateIp).
  const anonEventLimiter = rateLimiter({ windowMs: 60 * 1000, max: config.anonEventMax ?? 30 });
  let lastCleanup = 0;
  function logEvent(type, { req, actor = null, target = null, detail = null } = {}) {
    try {
      // Events by people who aren't logged in (failed logins) are capped, so a flood can't fill the disk.
      if (actor === null && !anonEventLimiter('all')) return;
      const now = Date.now();
      q('INSERT INTO events (at, type, actor_id, target_id, ip, detail) VALUES (?, ?, ?, ?, ?, ?)')
        .run(now, type, actor, target, req ? truncateIp(clientIp(req)) : null, detail);
      if (now - lastCleanup > 60 * 60 * 1000) {
        lastCleanup = now;
        q('DELETE FROM events WHERE at < ?').run(now - EVENT_DAYS * 86400 * 1000);
        q('DELETE FROM events WHERE id <= (SELECT MAX(id) FROM events) - ?').run(EVENT_MAX_ROWS);
      }
    } catch (e) {
      console.error('security log write failed:', e.message); // never block a login because of the log
    }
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
    if (!loginLimiter(clientIp(ctx.req))) {
      logEvent('login.rate_limited', { req: ctx.req, detail: 'link' });
      throw new HttpError(429, 'too many login attempts, try again later');
    }
    const m = q('SELECT id FROM members WHERE link_hash = ? AND active = 1').get(hash(ctx.params.token));
    if (!m) {
      logEvent('login.link.fail', { req: ctx.req });
      res.writeHead(302, { Location: `${home}?login=invalid`, 'Cache-Control': 'no-store' });
      return res.end();
    }
    logEvent('login.link.ok', { req: ctx.req, actor: m.id });
    res.writeHead(302, { Location: home, 'Set-Cookie': startSession(m.id), 'Cache-Control': 'no-store' });
    res.end();
  });

  // Admin password login (optional; set with `cli.js set-password`). Body: { name, password }
  route('POST', '/api/login', (ctx, res) => {
    const ip = clientIp(ctx.req);
    // Per-address limit, plus a total limit so many addresses together can't guess either.
    if (!passwordIpLimiter(ip) || !passwordGlobalLimiter('all')) {
      logEvent('login.rate_limited', { req: ctx.req, detail: 'password' });
      throw new HttpError(429, 'too many login attempts, try again later');
    }
    const { name } = ctx.body;
    const password = normalizePassword(ctx.body.password);
    if (typeof name !== 'string' || typeof password !== 'string' || name.length > 64 || password.length > 200) {
      logEvent('login.password.fail', { req: ctx.req });
      throw new HttpError(401, 'wrong name or password');
    }
    const m = q("SELECT id, password_hash FROM members WHERE name = ? AND active = 1 AND role = 'admin'").get(name.trim());
    // Always run the slow check, so the response time doesn't reveal whether the name exists.
    const ok = verifyPassword(password, m?.password_hash || DUMMY_HASH) && Boolean(m?.password_hash);
    if (!ok) {
      // target = the admin whose password was guessed, if the name exists (the typed name itself is never stored)
      logEvent('login.password.fail', { req: ctx.req, target: m?.id ?? null });
      throw new HttpError(401, 'wrong name or password');
    }
    logEvent('login.password.ok', { req: ctx.req, actor: m.id });
    res.setHeader('Set-Cookie', startSession(m.id));
    return { ok: true };
  });

  route('POST', '/api/logout', (ctx, res) => {
    const sid = parseCookies(ctx.req.headers.cookie)[SESSION_COOKIE];
    if (sid) q('DELETE FROM sessions WHERE id_hash = ?').run(hash(sid));
    if (ctx.member) logEvent('logout', { req: ctx.req, actor: ctx.member.id });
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
    logEvent('member.rename', { req: ctx.req, actor: m.id, target: m.id });
    return { member: q('SELECT id, name, role FROM members WHERE id = ?').get(m.id) };
  });

  // A member's own login link (to open the app on another device).
  route('GET', '/api/me/link', (ctx) => {
    const m = requireMember(ctx);
    logEvent('link.view', { req: ctx.req, actor: m.id, target: m.id });
    return { link: currentLink(m.id) };
  });
  // Make a new link for yourself. The old link stops working; logged-in devices stay logged in.
  route('POST', '/api/me/link', (ctx) => {
    const m = requireMember(ctx);
    logEvent('link.new', { req: ctx.req, actor: m.id, target: m.id });
    return { link: createLink(m.id) };
  });

  // ---------- shopping list ----------
  // Every logged-in member can see and change every list (they are shared). Admins edit the
  // categories, stores, words and tabs. Validation and matching live in logic.js.
  const keywordMap = () => new Map(q('SELECT word, category_id FROM keywords').all().map((k) => [k.word, k.category_id]));
  const categoryMap = () => new Map(q('SELECT id, name FROM categories').all().map((c) => [c.id, c.name]));
  const storeOrder = (storeId) =>
    q('SELECT category_id FROM store_order WHERE store_id = ? ORDER BY position').all(storeId).map((r) => r.category_id);
  const getList = (id) => {
    const l = q('SELECT id, name, position, sorted, store_id FROM lists WHERE id = ?').get(Number(id));
    if (!l) throw new HttpError(404, 'list not found');
    return l;
  };
  const getItem = (id) => {
    const it = q('SELECT * FROM list_items WHERE id = ?').get(Number(id));
    if (!it) throw new HttpError(404, 'item not found');
    return it;
  };
  /** Category + typo suggestion for an item on a list. Unsorted lists (Apteekki) don't use categories. */
  const classify = (list, text, keywords = keywordMap()) => {
    if (!list.sorted) return { categoryId: null, suggestion: null };
    const r = categorize(text, keywords);
    return { categoryId: r.categoryId, suggestion: r.suggestion };
  };
  /** Re-sorts open items after the word list changed (items in Muut get a new chance). */
  function recategorizeOpen() {
    const keywords = keywordMap();
    const rows = q(
      `SELECT i.id, i.text, i.category_id, i.suggestion FROM list_items i JOIN lists l ON l.id = i.list_id
       WHERE l.sorted = 1 AND i.checked = 0`,
    ).all();
    const upd = q('UPDATE list_items SET category_id = ?, suggestion = ? WHERE id = ?');
    for (const r of rows) {
      const c = categorize(r.text, keywords);
      if (c.categoryId !== r.category_id || c.suggestion !== r.suggestion) upd.run(c.categoryId, c.suggestion, r.id);
    }
    // Bought items that were unknown get the category too, so the history stays useful.
    const unknown = q('SELECT id, text FROM trip_items WHERE category_id IS NULL').all();
    const updTrip = q('UPDATE trip_items SET category_id = ? WHERE id = ?');
    for (const r of unknown) {
      const c = categorize(r.text, keywords);
      if (c.categoryId && c.via !== 'typo') updTrip.run(c.categoryId, r.id);
    }
  }
  /** Remember word -> category (used when someone moves an item to another category). */
  function learn(text, categoryId, memberId) {
    const word = normalizeText(text);
    if (!word) return;
    q(
      `INSERT INTO keywords (word, category_id, learned, created_by) VALUES (?, ?, 1, ?)
       ON CONFLICT(word) DO UPDATE SET category_id = excluded.category_id, learned = 1, created_by = excluded.created_by`,
    ).run(word, categoryId, memberId);
    q('DELETE FROM hidden_words WHERE word = ?').run(word);
  }
  function addItem(list, text, qty, memberId, keywords, sublistId = null) {
    if (q('SELECT COUNT(*) n FROM list_items WHERE list_id = ?').get(list.id).n >= 500) {
      throw new HttpError(409, 'the list is full (500 items)');
    }
    const c = classify(list, text, keywords);
    const { lastInsertRowid } = q(
      'INSERT INTO list_items (list_id, sublist_id, text, qty, category_id, suggestion, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(list.id, sublistId, text, qty, c.categoryId, c.suggestion, memberId);
    return Number(lastInsertRowid);
  }
  // Named lists inside a tab ("Later", "Joulu"). Items with sublist_id NULL are on the tab's active list.
  const getSublist = (id) => {
    const s = q('SELECT id, list_id, name, position FROM sublists WHERE id = ?').get(Number(id));
    if (!s) throw new HttpError(404, 'list not found');
    return s;
  };
  /** Checks a sublist_id from a request: null (= active list) or a named list of this tab. */
  const cleanSublistId = (v, list) => {
    if (v === null) return null;
    if (!Number.isInteger(v)) throw bad('sublist_id must be a list id or null');
    const s = q('SELECT id, list_id FROM sublists WHERE id = ?').get(v);
    if (!s || s.list_id !== list.id) throw bad('unknown list');
    return s.id;
  };
  /** Name of another list in this tab that already has an item with the same name (to warn about doubles). */
  const sameNameElsewhere = (listId, text, sublistId, exceptId) => {
    const key = normalizeText(text);
    const rows = q(
      `SELECT i.text, s.name FROM list_items i LEFT JOIN sublists s ON s.id = i.sublist_id
       WHERE i.list_id = ? AND i.checked = 0 AND i.id != ? AND i.sublist_id IS NOT ?`,
    ).all(listId, exceptId, sublistId);
    const hit = rows.find((r) => normalizeText(r.text) === key);
    return hit ? hit.name ?? 'the main list' : null;
  };
  const ITEM_COLS = `i.id, i.text, i.qty, i.category_id, i.suggestion, i.checked, i.checked_at, i.created_at, i.sublist_id,
    a.name AS created_by_name, c.name AS checked_by_name`;
  const itemView = (id) => {
    const it = q(
      `SELECT ${ITEM_COLS} FROM list_items i LEFT JOIN members a ON a.id = i.created_by
       LEFT JOIN members c ON c.id = i.checked_by WHERE i.id = ?`,
    ).get(id);
    return { ...it, checked: Boolean(it.checked) };
  };

  // Everything the app needs to draw the tabs, store switch and category pickers.
  route('GET', '/api/lists', (ctx) => {
    requireMember(ctx);
    return {
      lists: q('SELECT id, name, position, sorted, store_id FROM lists ORDER BY position, id').all()
        .map((l) => ({ ...l, sorted: Boolean(l.sorted) })),
      stores: q('SELECT id, name FROM stores ORDER BY position, id').all(),
      categories: q('SELECT id, name FROM categories ORDER BY name COLLATE NOCASE').all(),
    };
  });

  // One list: open items grouped in the chosen store's order, and what is already in the cart.
  route('GET', '/api/lists/:id', (ctx) => {
    requireMember(ctx);
    const list = getList(ctx.params.id);
    const all = q(
      `SELECT ${ITEM_COLS} FROM list_items i LEFT JOIN members a ON a.id = i.created_by
       LEFT JOIN members c ON c.id = i.checked_by WHERE i.list_id = ? ORDER BY i.id`,
    ).all(list.id).map((it) => ({ ...it, checked: Boolean(it.checked) }));
    const rows = all.filter((i) => i.sublist_id === null);
    const open = rows.filter((i) => !i.checked);
    const checked = rows.filter((i) => i.checked).sort((a, b) => String(a.checked_at).localeCompare(String(b.checked_at)) || a.id - b.id);
    const order = list.sorted && list.store_id ? storeOrder(list.store_id) : [];
    const cats = categoryMap();
    // Sorted tabs: grouped under headings. Plain tabs: one group without a heading, in the order added.
    const group = (items) => {
      if (list.sorted) return groupItems(items, order, cats);
      return items.length ? [{ categoryId: null, name: null, items }] : [];
    };
    const groups = group(open);
    // Named lists are grouped the same way.
    const sublists = q('SELECT id, name FROM sublists WHERE list_id = ? ORDER BY position, id').all(list.id)
      .map((s) => ({ ...s, groups: group(all.filter((i) => i.sublist_id === s.id)) }));
    return { list: { ...list, sorted: Boolean(list.sorted) }, order, groups, checked, sublists };
  });

  // Switch store (re-sorts the list, and "Shopping done" records this store).
  route('PATCH', '/api/lists/:id', (ctx) => {
    requireMember(ctx);
    const list = getList(ctx.params.id);
    const storeId = ctx.body.store_id;
    if (!Number.isInteger(storeId) || !q('SELECT 1 FROM stores WHERE id = ?').get(storeId)) throw bad('unknown store');
    if (!list.sorted) throw bad('this list is not sorted by store');
    q('UPDATE lists SET store_id = ? WHERE id = ?').run(storeId, list.id);
    return { ok: true };
  });

  // Add an item: "2 maito" -> maito, qty 2, category Maidot. sublist_id: add to a named list instead of the active one.
  // `elsewhere` names another list of the tab that already has this item, so the app can say so.
  route('POST', '/api/lists/:id/items', (ctx) => {
    const m = requireMember(ctx);
    const list = getList(ctx.params.id);
    const parsed = parseItemInput(ctx.body.text);
    const qty = ctx.body.qty !== undefined ? cleanQty(ctx.body.qty) : parsed.qty;
    const sublistId = ctx.body.sublist_id === undefined ? null : cleanSublistId(ctx.body.sublist_id, list);
    const id = addItem(list, parsed.text, qty, m.id, undefined, sublistId);
    return { item: itemView(id), elsewhere: sameNameElsewhere(list.id, parsed.text, sublistId, id) };
  });

  // Named lists of a tab: create, rename, delete, and "add all to the active list".
  route('POST', '/api/lists/:id/sublists', (ctx) => {
    requireMember(ctx);
    const list = getList(ctx.params.id);
    const name = cleanName(ctx.body.name);
    if (q('SELECT 1 FROM sublists WHERE list_id = ? AND name = ?').get(list.id, name)) throw new HttpError(409, 'a list with that name already exists');
    if (q('SELECT COUNT(*) n FROM sublists WHERE list_id = ?').get(list.id).n >= 20) throw new HttpError(409, 'too many lists (20)');
    const { p } = q('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM sublists WHERE list_id = ?').get(list.id);
    const id = Number(q('INSERT INTO sublists (list_id, name, position) VALUES (?, ?, ?)').run(list.id, name, p).lastInsertRowid);
    return { sublist: getSublist(id) };
  });
  route('PATCH', '/api/sublists/:id', (ctx) => {
    requireMember(ctx);
    const s = getSublist(ctx.params.id);
    const name = cleanName(ctx.body.name);
    if (q('SELECT 1 FROM sublists WHERE list_id = ? AND name = ? AND id != ?').get(s.list_id, name, s.id)) {
      throw new HttpError(409, 'a list with that name already exists');
    }
    q('UPDATE sublists SET name = ? WHERE id = ?').run(name, s.id);
    return { sublist: getSublist(s.id) };
  });
  // Deleting a named list deletes the items on it.
  route('DELETE', '/api/sublists/:id', (ctx) => {
    requireMember(ctx);
    q('DELETE FROM sublists WHERE id = ?').run(getSublist(ctx.params.id).id);
    return { ok: true };
  });
  // Moves every item of a named list to the active list. Items already on the active list are not doubled.
  route('POST', '/api/sublists/:id/activate', (ctx) => {
    requireMember(ctx);
    const s = getSublist(ctx.params.id);
    const moved = tx(db, () => {
      const active = new Set(q('SELECT text FROM list_items WHERE list_id = ? AND sublist_id IS NULL AND checked = 0').all(s.list_id)
        .map((r) => normalizeText(r.text)));
      let n = 0;
      for (const it of q('SELECT id, text FROM list_items WHERE sublist_id = ? ORDER BY id').all(s.id)) {
        const key = normalizeText(it.text);
        if (active.has(key)) { q('DELETE FROM list_items WHERE id = ?').run(it.id); continue; }
        active.add(key);
        q("UPDATE list_items SET sublist_id = NULL, updated_at = datetime('now') WHERE id = ?").run(it.id);
        n++;
      }
      return n;
    });
    return { moved };
  });

  // Undo for moves: what an item and its word looked like before. Kept in memory for a minute, only for the member
  // who made the move. The app gets just an id, so nothing it sends back has to be trusted.
  const UNDO_MS = 60_000;
  const undos = new Map();
  const itemPlace = (id) => q('SELECT id, category_id, suggestion, sublist_id, checked, checked_by, checked_at FROM list_items WHERE id = ?').get(id);
  const keywordRow = (word) => q('SELECT word, category_id, learned, created_by, created_at FROM keywords WHERE word = ?').get(word) ?? null;
  function rememberUndo(memberId, undo) {
    const now = Date.now();
    for (const [k, u] of undos) if (u.expires < now) undos.delete(k);
    while (undos.size >= 500) undos.delete(undos.keys().next().value);
    const id = randomUUID();
    undos.set(id, { ...undo, memberId, expires: now + UNDO_MS });
    return id;
  }
  route('POST', '/api/undo/:id', (ctx) => {
    const m = requireMember(ctx);
    const u = undos.get(ctx.params.id);
    if (!u || u.memberId !== m.id || u.expires < Date.now()) throw new HttpError(404, 'too late to undo');
    undos.delete(ctx.params.id);
    const exists = (table, id) => id === null || Boolean(table === 'categories'
      ? q('SELECT 1 FROM categories WHERE id = ?').get(id) : q('SELECT 1 FROM sublists WHERE id = ?').get(id));
    const unchanged = (was, now) => now && now.category_id === was.category_id && now.sublist_id === was.sublist_id && now.checked === was.checked;
    const [main, ...twins] = u.items;
    const now = itemPlace(main.before.id);
    if (!unchanged(main.after, now) || !exists('categories', main.before.category_id) || !exists('sublists', main.before.sublist_id)) {
      throw new HttpError(409, 'the item has changed since, so it was not moved back');
    }
    tx(db, () => {
      // Items that someone has changed since the move are left alone.
      for (const { before: b, after } of [main, ...twins.filter((x) => unchanged(x.after, itemPlace(x.before.id)))]) {
        q(`UPDATE list_items SET category_id = ?, suggestion = ?, sublist_id = ?, checked = ?, checked_by = (SELECT id FROM members WHERE id = ?),
           checked_at = ?, updated_at = datetime('now') WHERE id = ?`)
          .run(b.category_id, b.suggestion, b.sublist_id, b.checked, b.checked_by, b.checked_at, after.id);
      }
      // The word goes back to what it was, unless someone has taught it something else in the meantime.
      if (u.word && (keywordRow(u.word)?.category_id ?? null) === (u.keywordAfter?.category_id ?? null)) {
        const k = u.keywordBefore;
        q('DELETE FROM keywords WHERE word = ?').run(u.word);
        if (k && exists('categories', k.category_id)) {
          q('INSERT INTO keywords (word, category_id, learned, created_by, created_at) VALUES (?, ?, ?, (SELECT id FROM members WHERE id = ?), ?)')
            .run(k.word, k.category_id, k.learned, k.created_by, k.created_at);
        }
      }
    });
    return { item: itemView(main.before.id) };
  });

  // Edit an item: line (as typed), text, qty, checked, category_id (null = Muut), or sublist_id (null = the active list).
  // A new category is remembered for the word. Moving to a named list takes the item out of the cart.
  // A plain move (only category_id or only sublist_id) also returns `undo`, an id for POST /api/undo/:id.
  route('PATCH', '/api/items/:id', (ctx) => {
    const m = requireMember(ctx);
    const it = getItem(ctx.params.id);
    const list = getList(it.list_id);
    const b = ctx.body;
    // `line` is the item as typed ("2 maito"): it sets both text and qty.
    if (b.line !== undefined) {
      if (b.text !== undefined || b.qty !== undefined) throw bad('send line, or text/qty, not both');
      const parsed = parseItemInput(b.line);
      b.text = parsed.text;
      b.qty = parsed.qty ?? '';
    }
    if (['text', 'qty', 'checked', 'category_id', 'sublist_id'].every((k) => b[k] === undefined)) {
      throw bad('line, text, qty, checked, category_id or sublist_id is required');
    }
    const sublistId = b.sublist_id !== undefined ? cleanSublistId(b.sublist_id, list) : it.sublist_id;
    if (sublistId !== null && b.checked === true) throw bad('items on a named list cannot be checked');
    if (b.checked !== undefined && typeof b.checked !== 'boolean') throw bad('checked must be true/false');
    if (b.category_id !== undefined && b.category_id !== null) {
      if (!Number.isInteger(b.category_id) || !q('SELECT 1 FROM categories WHERE id = ?').get(b.category_id)) throw bad('unknown category');
      if (!list.sorted) throw bad('this list has no categories');
    }
    const text = b.text !== undefined ? cleanItemText(b.text) : it.text;
    const qty = b.qty !== undefined ? cleanQty(b.qty) : it.qty;
    const plainMove = ['text', 'qty', 'checked'].every((k) => b[k] === undefined);
    const word = b.category_id !== undefined ? normalizeText(text) : null;
    const before = [itemPlace(it.id)];
    const keywordBefore = word ? keywordRow(word) : null;
    tx(db, () => {
      let { category_id: categoryId, suggestion } = it;
      if (b.text !== undefined && text !== it.text) ({ categoryId, suggestion } = classify(list, text));
      if (b.category_id !== undefined) {
        categoryId = b.category_id;
        suggestion = null;
        if (categoryId !== null) learn(text, categoryId, m.id);
        else q('DELETE FROM keywords WHERE word = ? AND learned = 1').run(normalizeText(text));
      }
      q("UPDATE list_items SET text = ?, qty = ?, category_id = ?, suggestion = ?, updated_at = datetime('now') WHERE id = ?")
        .run(text, qty, categoryId, suggestion, it.id);
      if (sublistId !== it.sublist_id) {
        q('UPDATE list_items SET sublist_id = ? WHERE id = ?').run(sublistId, it.id);
        if (sublistId !== null) q('UPDATE list_items SET checked = 0, checked_by = NULL, checked_at = NULL WHERE id = ?').run(it.id);
      }
      if (b.checked !== undefined && b.checked !== Boolean(it.checked)) {
        if (b.checked) q("UPDATE list_items SET checked = 1, checked_by = ?, checked_at = datetime('now') WHERE id = ?").run(m.id, it.id);
        else q('UPDATE list_items SET checked = 0, checked_by = NULL, checked_at = NULL WHERE id = ?').run(it.id);
      }
      // Other open items with the same name follow a manual move.
      if (b.category_id !== undefined) {
        const same = q('SELECT id, text FROM list_items WHERE checked = 0 AND id != ? AND list_id IN (SELECT id FROM lists WHERE sorted = 1)').all(it.id)
          .filter((o) => normalizeText(o.text) === normalizeText(text));
        before.push(...same.map((o) => itemPlace(o.id)));
        for (const o of same) q('UPDATE list_items SET category_id = ?, suggestion = NULL WHERE id = ?').run(categoryId, o.id);
      }
    });
    if (!plainMove) return { item: itemView(it.id) };
    const undo = rememberUndo(m.id, {
      items: before.map((x) => ({ before: x, after: itemPlace(x.id) })), word, keywordBefore, keywordAfter: word ? keywordRow(word) : null,
    });
    return { item: itemView(it.id), undo };
  });

  route('DELETE', '/api/items/:id', (ctx) => {
    requireMember(ctx);
    q('DELETE FROM list_items WHERE id = ?').run(getItem(ctx.params.id).id);
    return { ok: true };
  });

  // "Shopping done": checked items become a trip (date + store), and leave the list.
  route('POST', '/api/lists/:id/done', (ctx) => {
    const m = requireMember(ctx);
    const list = getList(ctx.params.id);
    const trip = tx(db, () => {
      const items = q('SELECT * FROM list_items WHERE list_id = ? AND checked = 1 ORDER BY checked_at, id').all(list.id);
      if (!items.length) throw new HttpError(409, 'nothing is checked yet');
      const store = list.sorted && list.store_id ? q('SELECT id, name FROM stores WHERE id = ?').get(list.store_id) : null;
      const tripId = Number(q('INSERT INTO trips (list_id, store_id, place, finished_by) VALUES (?, ?, ?, ?)')
        .run(list.id, store?.id ?? null, store?.name ?? list.name, m.id).lastInsertRowid);
      const ins = q(`INSERT INTO trip_items (trip_id, text, qty, category_id, added_by, added_at, checked_by, checked_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
      for (const i of items) ins.run(tripId, i.text, i.qty, i.category_id, i.created_by, i.created_at, i.checked_by, i.checked_at);
      q('DELETE FROM list_items WHERE list_id = ? AND checked = 1').run(list.id);
      return { id: tripId, place: store?.name ?? list.name, count: items.length };
    });
    return { trip };
  });

  // Past trips of a list, newest first.
  route('GET', '/api/lists/:id/trips', (ctx) => {
    requireMember(ctx);
    const list = getList(ctx.params.id);
    return {
      trips: q(
        `SELECT t.id, t.place, t.finished_at, m.name AS finished_by_name,
          (SELECT COUNT(*) FROM trip_items ti WHERE ti.trip_id = t.id) AS count
         FROM trips t LEFT JOIN members m ON m.id = t.finished_by
         WHERE t.list_id = ? ORDER BY t.finished_at DESC, t.id DESC LIMIT 200`,
      ).all(list.id),
    };
  });

  const getTrip = (id) => {
    const t = q(
      `SELECT t.id, t.list_id, t.place, t.finished_at, m.name AS finished_by_name FROM trips t
       LEFT JOIN members m ON m.id = t.finished_by WHERE t.id = ?`,
    ).get(Number(id));
    if (!t) throw new HttpError(404, 'trip not found');
    return t;
  };
  route('GET', '/api/trips/:id', (ctx) => {
    requireMember(ctx);
    const trip = getTrip(ctx.params.id);
    const items = q(
      `SELECT ti.id, ti.text, ti.qty, ti.category_id, c.name AS checked_by_name FROM trip_items ti
       LEFT JOIN members c ON c.id = ti.checked_by WHERE ti.trip_id = ? ORDER BY ti.checked_at, ti.id`,
    ).all(trip.id);
    return { trip, items };
  });

  // "Add again": put a past trip's items (all, or the given ids) back on the list. Skips what is already there.
  route('POST', '/api/trips/:id/readd', (ctx) => {
    const m = requireMember(ctx);
    const trip = getTrip(ctx.params.id);
    const list = getList(trip.list_id);
    const ids = ctx.body.item_ids;
    if (ids !== undefined && (!Array.isArray(ids) || ids.length > 500 || !ids.every(Number.isInteger))) {
      throw bad('item_ids must be a list of ids');
    }
    const added = tx(db, () => {
      let items = q('SELECT id, text, qty FROM trip_items WHERE trip_id = ? ORDER BY id').all(trip.id);
      if (ids) items = items.filter((i) => ids.includes(i.id));
      const onList = new Set(q('SELECT text FROM list_items WHERE list_id = ? AND sublist_id IS NULL AND checked = 0').all(list.id).map((r) => normalizeText(r.text)));
      const keywords = keywordMap();
      let n = 0;
      for (const i of items) {
        const key = normalizeText(i.text);
        if (onList.has(key)) continue;
        onList.add(key);
        addItem(list, i.text, i.qty, m.id, keywords);
        n++;
      }
      return n;
    });
    return { added };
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
    const admin = requireAdmin(ctx);
    const name = cleanName(ctx.body.name);
    const role = ctx.body.role === 'admin' ? 'admin' : 'member';
    if (q('SELECT 1 FROM members WHERE name = ?').get(name)) throw new HttpError(409, 'name already taken');
    const { lastInsertRowid } = q('INSERT INTO members (name, role) VALUES (?, ?)').run(name, role);
    const id = Number(lastInsertRowid);
    logEvent('member.create', { req: ctx.req, actor: admin.id, target: id, detail: `role=${role}` });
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
    const admin = requireAdmin(ctx);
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
    // Which fields changed, as fixed words (values are already validated: role, true/false).
    const changes = [
      b.name !== undefined && 'name',
      b.role !== undefined && `role=${b.role}`,
      b.active !== undefined && `active=${b.active}`,
      b.password_off === true && 'password_off',
    ].filter(Boolean);
    if (changes.length) logEvent('member.update', { req: ctx.req, actor: admin.id, target: id, detail: changes.join(' ') });
    return { member: q('SELECT id, name, role, active FROM members WHERE id = ?').get(id) };
  });
  route('GET', '/api/admin/members/:id/link', (ctx) => {
    const admin = requireAdmin(ctx);
    const id = Number(ctx.params.id);
    if (!q('SELECT 1 FROM members WHERE id = ?').get(id)) throw new HttpError(404, 'member not found');
    logEvent('link.view', { req: ctx.req, actor: admin.id, target: id });
    return { link: currentLink(id) };
  });
  route('POST', '/api/admin/members/:id/link', (ctx) => {
    const admin = requireAdmin(ctx);
    const id = Number(ctx.params.id);
    if (!q('SELECT 1 FROM members WHERE id = ?').get(id)) throw new HttpError(404, 'member not found');
    logEvent('link.new', { req: ctx.req, actor: admin.id, target: id, detail: 'logged_out_everywhere' });
    // New link invalidates the old link AND logs the member out everywhere.
    q('DELETE FROM sessions WHERE member_id = ?').run(id);
    return { link: createLink(id) };
  });
  route('DELETE', '/api/admin/members/:id', (ctx) => {
    const admin = requireAdmin(ctx);
    const id = Number(ctx.params.id);
    guardLastAdmin(id, { delete: true });
    q('DELETE FROM members WHERE id = ?').run(id);
    logEvent('member.delete', { req: ctx.req, actor: admin.id, target: id });
    return { ok: true };
  });

  // ---------- admin: categories, stores, words, tabs ----------
  const getCategory = (id) => {
    const c = q('SELECT id, name FROM categories WHERE id = ?').get(Number(id));
    if (!c) throw new HttpError(404, 'category not found');
    return c;
  };
  const getStore = (id) => {
    const st = q('SELECT id, name FROM stores WHERE id = ?').get(Number(id));
    if (!st) throw new HttpError(404, 'store not found');
    return st;
  };
  // Fixed queries per table, so no SQL is ever built from a string (guardrail test).
  const UNIQUE_SQL = {
    categories: 'SELECT 1 FROM categories WHERE name = ? AND id != ?',
    stores: 'SELECT 1 FROM stores WHERE name = ? AND id != ?',
    lists: 'SELECT 1 FROM lists WHERE name = ? AND id != ?',
  };
  const unique = (table, name, id = 0) => {
    if (q(UNIQUE_SQL[table]).get(name, id)) throw new HttpError(409, 'name already taken');
  };

  // Categories with each store's order, the word count, and the words nobody has sorted yet.
  route('GET', '/api/admin/catalog', (ctx) => {
    requireAdmin(ctx);
    const stores = q('SELECT id, name FROM stores ORDER BY position, id').all().map((st) => ({ ...st, order: storeOrder(st.id) }));
    const categories = q(
      `SELECT c.id, c.name, (SELECT COUNT(*) FROM keywords k WHERE k.category_id = c.id) AS words
       FROM categories c ORDER BY c.name COLLATE NOCASE`,
    ).all();
    const unknown = new Map();
    const rows = [
      ...q('SELECT i.text FROM list_items i JOIN lists l ON l.id = i.list_id WHERE l.sorted = 1 AND i.category_id IS NULL').all(),
      ...q('SELECT ti.text FROM trip_items ti JOIN trips t ON t.id = ti.trip_id JOIN lists l ON l.id = t.list_id WHERE l.sorted = 1 AND ti.category_id IS NULL').all(),
    ];
    for (const r of rows) {
      const w = normalizeText(r.text);
      if (w) unknown.set(w, (unknown.get(w) || 0) + 1);
    }
    const hidden = new Set(q('SELECT word FROM hidden_words').all().map((r) => r.word));
    const words = [...unknown].map(([word, count]) => ({ word, count })).sort((a, b) => b.count - a.count || a.word.localeCompare(b.word, 'fi'));
    return {
      stores, categories,
      lists: q('SELECT id, name, position, sorted FROM lists ORDER BY position, id').all().map((l) => ({ ...l, sorted: Boolean(l.sorted) })),
      unknown: words.filter((u) => !hidden.has(u.word)),
      hidden: words.filter((u) => hidden.has(u.word)).map((u) => u.word),
    };
  });

  // New category: added to the end of every store's order.
  route('POST', '/api/admin/categories', (ctx) => {
    requireAdmin(ctx);
    const name = cleanCategoryName(ctx.body.name);
    unique('categories', name);
    const id = tx(db, () => {
      const cid = Number(q('INSERT INTO categories (name) VALUES (?)').run(name).lastInsertRowid);
      for (const st of q('SELECT id FROM stores').all()) {
        const { p } = q('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM store_order WHERE store_id = ?').get(st.id);
        q('INSERT INTO store_order (store_id, category_id, position) VALUES (?, ?, ?)').run(st.id, cid, p);
      }
      return cid;
    });
    return { category: getCategory(id) };
  });
  route('PATCH', '/api/admin/categories/:id', (ctx) => {
    requireAdmin(ctx);
    const c = getCategory(ctx.params.id);
    const name = cleanCategoryName(ctx.body.name);
    unique('categories', name, c.id);
    q('UPDATE categories SET name = ? WHERE id = ?').run(name, c.id);
    return { category: getCategory(c.id) };
  });
  // Deleting a category also deletes its words; items in it move to Muut.
  route('DELETE', '/api/admin/categories/:id', (ctx) => {
    const admin = requireAdmin(ctx);
    const c = getCategory(ctx.params.id);
    q('DELETE FROM categories WHERE id = ?').run(c.id);
    logEvent('category.delete', { req: ctx.req, actor: admin.id, detail: `id=${c.id}` });
    return { ok: true };
  });

  // New store; its order starts as a copy of another store's (copy_from), or of the first store.
  route('POST', '/api/admin/stores', (ctx) => {
    requireAdmin(ctx);
    const name = cleanCategoryName(ctx.body.name);
    unique('stores', name);
    const from = ctx.body.copy_from !== undefined ? getStore(ctx.body.copy_from).id : q('SELECT id FROM stores ORDER BY position, id').get()?.id;
    const id = tx(db, () => {
      const { p } = q('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM stores').get();
      const sid = Number(q('INSERT INTO stores (name, position) VALUES (?, ?)').run(name, p).lastInsertRowid);
      const order = from ? storeOrder(from) : [];
      const all = q('SELECT id FROM categories ORDER BY id').all().map((r) => r.id).filter((cid) => !order.includes(cid));
      [...order, ...all].forEach((cid, i) => q('INSERT INTO store_order (store_id, category_id, position) VALUES (?, ?, ?)').run(sid, cid, i));
      return sid;
    });
    return { store: getStore(id) };
  });
  // Rename a store and/or save its category order (array of all category ids, in walking order).
  route('PATCH', '/api/admin/stores/:id', (ctx) => {
    requireAdmin(ctx);
    const st = getStore(ctx.params.id);
    const b = ctx.body;
    if (b.name === undefined && b.order === undefined) throw bad('name or order is required');
    const name = b.name !== undefined ? cleanCategoryName(b.name) : undefined;
    if (name !== undefined) unique('stores', name, st.id);
    const order = b.order !== undefined ? validateOrder(b.order, q('SELECT id FROM categories').all().map((r) => r.id)) : undefined;
    tx(db, () => {
      if (name !== undefined) q('UPDATE stores SET name = ? WHERE id = ?').run(name, st.id);
      if (order !== undefined) {
        q('DELETE FROM store_order WHERE store_id = ?').run(st.id);
        const ins = q('INSERT INTO store_order (store_id, category_id, position) VALUES (?, ?, ?)');
        order.forEach((cid, i) => ins.run(st.id, cid, i));
      }
    });
    return { store: { ...getStore(st.id), order: storeOrder(st.id) } };
  });
  route('DELETE', '/api/admin/stores/:id', (ctx) => {
    const admin = requireAdmin(ctx);
    const st = getStore(ctx.params.id);
    if (q('SELECT COUNT(*) n FROM stores').get().n <= 1) throw new HttpError(409, 'cannot delete the last store');
    tx(db, () => {
      q('DELETE FROM stores WHERE id = ?').run(st.id);
      const first = q('SELECT id FROM stores ORDER BY position, id').get().id;
      q('UPDATE lists SET store_id = ? WHERE sorted = 1 AND store_id IS NULL').run(first);
    });
    logEvent('store.delete', { req: ctx.req, actor: admin.id, detail: `id=${st.id}` });
    return { ok: true };
  });

  // Words: list (optionally one category's), add/move one, delete one.
  route('GET', '/api/admin/keywords', (ctx) => {
    requireAdmin(ctx);
    const cat = ctx.url.searchParams.get('category_id');
    const rows = cat
      ? q('SELECT word, category_id, learned FROM keywords WHERE category_id = ? ORDER BY word').all(Number(cat))
      : q('SELECT word, category_id, learned FROM keywords ORDER BY word').all();
    return { keywords: rows.map((k) => ({ ...k, learned: Boolean(k.learned) })) };
  });
  route('POST', '/api/admin/keywords', (ctx) => {
    const m = requireAdmin(ctx);
    const word = normalizeText(cleanText(ctx.body.word, { field: 'word', max: 60 }));
    if (!word) throw bad('word must contain letters or digits');
    const cid = getCategory(ctx.body.category_id).id;
    tx(db, () => {
      learn(word, cid, m.id);
      recategorizeOpen();
    });
    return { keyword: { word, category_id: cid } };
  });
  route('DELETE', '/api/admin/keywords/:word', (ctx) => {
    requireAdmin(ctx);
    const { changes } = q('DELETE FROM keywords WHERE word = ?').run(normalizeText(ctx.params.word));
    if (!changes) throw new HttpError(404, 'word not found');
    tx(db, () => recategorizeOpen());
    return { ok: true };
  });

  // Clears words from the "Unknown words" list without saving them (hidden: true), or brings them back (false).
  // The items themselves are not touched: they stay under Muut and in the history.
  route('POST', '/api/admin/hidden-words', (ctx) => {
    requireAdmin(ctx);
    const { words, hidden } = ctx.body;
    if (typeof hidden !== 'boolean') throw bad('hidden must be true/false');
    if (!Array.isArray(words) || !words.length || words.length > 1000) throw bad('words must be a list of 1-1000 words');
    const clean = words.map((w) => normalizeText(cleanText(w, { field: 'word', max: 120 })));
    if (clean.some((w) => !w)) throw bad('word must contain letters or digits');
    const change = hidden ? q('INSERT OR IGNORE INTO hidden_words (word) VALUES (?)') : q('DELETE FROM hidden_words WHERE word = ?');
    tx(db, () => clean.forEach((w) => change.run(w)));
    return { ok: true };
  });

  // Tabs.
  const cleanSorted = (v) => {
    if (typeof v !== 'boolean') throw bad('sorted must be true/false');
    return v ? 1 : 0;
  };
  const firstStore = () => q('SELECT id FROM stores ORDER BY position, id').get()?.id ?? null;
  route('POST', '/api/admin/lists', (ctx) => {
    requireAdmin(ctx);
    const name = cleanName(ctx.body.name);
    const sorted = ctx.body.sorted === undefined ? 0 : cleanSorted(ctx.body.sorted);
    unique('lists', name);
    const { p } = q('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM lists').get();
    const id = Number(q('INSERT INTO lists (name, position, sorted, store_id) VALUES (?, ?, ?, ?)')
      .run(name, p, sorted, sorted ? firstStore() : null).lastInsertRowid);
    return { list: getList(id) };
  });
  route('PATCH', '/api/admin/lists/:id', (ctx) => {
    requireAdmin(ctx);
    const list = getList(ctx.params.id);
    const b = ctx.body;
    if (b.name === undefined && b.sorted === undefined && b.position === undefined) throw bad('name, sorted or position is required');
    const name = b.name !== undefined ? cleanName(b.name) : undefined;
    if (name !== undefined) unique('lists', name, list.id);
    const sorted = b.sorted !== undefined ? cleanSorted(b.sorted) : undefined;
    if (b.position !== undefined && (!Number.isInteger(b.position) || b.position < 0 || b.position > 1000)) throw bad('position must be a number');
    tx(db, () => {
      if (name !== undefined) q('UPDATE lists SET name = ? WHERE id = ?').run(name, list.id);
      if (b.position !== undefined) q('UPDATE lists SET position = ? WHERE id = ?').run(b.position, list.id);
      if (sorted !== undefined) {
        q('UPDATE lists SET sorted = ?, store_id = ? WHERE id = ?').run(sorted, sorted ? list.store_id ?? firstStore() : null, list.id);
        recategorizeOpen();
        if (!sorted) q('UPDATE list_items SET category_id = NULL, suggestion = NULL WHERE list_id = ?').run(list.id);
      }
    });
    return { list: getList(list.id) };
  });
  // Deleting a tab deletes its items and its history.
  route('DELETE', '/api/admin/lists/:id', (ctx) => {
    const admin = requireAdmin(ctx);
    const list = getList(ctx.params.id);
    if (q('SELECT COUNT(*) n FROM lists').get().n <= 1) throw new HttpError(409, 'cannot delete the last tab');
    q('DELETE FROM lists WHERE id = ?').run(list.id);
    logEvent('tab.delete', { req: ctx.req, actor: admin.id, detail: `id=${list.id}` });
    return { ok: true };
  });

  route('PATCH', '/api/admin/settings', (ctx) => {
    const admin = requireAdmin(ctx);
    const b = ctx.body;
    if (b.timezone !== undefined && !isValidTimezone(b.timezone)) throw bad('unknown timezone');
    const name = b.name !== undefined ? cleanName(b.name) : undefined;
    if (name !== undefined) q('UPDATE settings SET name = ? WHERE id = 1').run(name);
    if (b.timezone !== undefined) q('UPDATE settings SET timezone = ? WHERE id = 1').run(b.timezone);
    const changes = [name !== undefined && 'name', b.timezone !== undefined && 'timezone'].filter(Boolean);
    if (changes.length) logEvent('settings.update', { req: ctx.req, actor: admin.id, detail: changes.join(' ') });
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
      let url;
      try {
        url = new URL(req.url, 'http://x');
      } catch {
        throw bad('invalid URL'); // e.g. a request for "//"
      }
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
      r.keys.forEach((k, i) => (ctx.params[k] = safeDecode(m[i + 1])));
      if (Object.values(ctx.params).includes(null)) throw bad('invalid URL'); // broken %-code, e.g. /l/%E0%A4%A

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
