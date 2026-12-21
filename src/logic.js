// Pure helpers: validation and other logic without HTTP or the database.
// Kept separate so they are easy to unit-test (test/logic.test.js).

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export const bad = (msg) => new HttpError(400, msg);

/** Removes control characters and extra spaces. Throws a 400 if the result is empty or too long. */
export function cleanText(input, { field = 'text', max = 200 } = {}) {
  if (typeof input !== 'string') throw bad(`${field} is required`);
  const s = input.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (s.length < 1 || s.length > max) throw bad(`${field} must be 1-${max} characters`);
  return s;
}

export const cleanName = (name) => cleanText(name, { field: 'name', max: 32 });

export function todayIn(timezone, now = new Date()) {
  // en-CA formats as YYYY-MM-DD
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
export function isValidTimezone(tz) {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return typeof tz === 'string' && tz.length < 64;
  } catch {
    return false;
  }
}

/**
 * Shortens an IP address for the security log (personal data, so we keep only the network):
 * IPv4 keeps the first 3 parts (1.2.3.4 -> 1.2.3.0), IPv6 the first 3 groups (2001:db8:1:2::5 -> 2001:db8:1::).
 * Returns null for anything that isn't a plain IP address.
 */
export function truncateIp(ip) {
  if (typeof ip !== 'string') return null;
  const s = ip.trim();
  const v4 = s.match(/^(?:::ffff:)?(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.\d{1,3}$/i);
  if (v4) return `${v4[1]}.${v4[2]}.${v4[3]}.0`;
  if (!s.includes(':') || !/^[0-9a-f:]+$/i.test(s) || s.split('::').length > 2) return null;
  const [head, tail] = s.split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const groups = s.includes('::') ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t] : h;
  if (groups.length !== 8 || groups.some((g) => !g || g.length > 4)) return null;
  return groups.slice(0, 3).map((g) => parseInt(g, 16).toString(16)).join(':') + '::';
}

// ---------- security log (read on the server with `cli.js security-log`, decision 0011) ----------
export const EVENT_LABELS = {
  'login.link.ok': 'Logged in with link',
  'login.link.fail': 'Wrong or old login link',
  'login.password.ok': 'Logged in with password',
  'login.password.fail': 'Wrong admin name or password',
  'login.rate_limited': 'Too many login attempts (blocked)',
  logout: 'Logged out',
  'member.rename': 'Changed own name',
  'member.create': 'Added member',
  'member.update': 'Changed member',
  'member.delete': 'Deleted member',
  'link.view': 'Viewed login link',
  'link.new': 'Made a new login link',
  'settings.update': 'Changed settings',
  'category.delete': 'Deleted a category',
  'store.delete': 'Deleted a store',
  'tab.delete': 'Deleted a tab',
};

/**
 * One readable line per event, e.g.
 * "! 2026-12-21 09:24  Wrong or old login link            -                         127.0.0.0"
 * "!" marks failures and blocked attempts. A member deleted since shows as "#id".
 */
export function formatEvent(e, timezone) {
  const when = new Intl.DateTimeFormat('sv-SE', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).format(new Date(e.at));
  const who = (id, name) => (id === null || id === undefined ? null : name || `#${id}`);
  const actor = who(e.actor_id, e.actor_name);
  const target = who(e.target_id, e.target_name);
  const people = [actor ?? '-', target && target !== actor ? `→ ${target}` : null].filter(Boolean).join(' ');
  const mark = /fail|rate_limited/.test(e.type) ? '!' : ' ';
  return `${mark} ` + [when, (EVENT_LABELS[e.type] || e.type).padEnd(34), people.padEnd(24), (e.ip || '').padEnd(16), e.detail || '']
    .join('  ').trimEnd();
}


// ---------- shopping list ----------
export const cleanItemText = (text) => cleanText(text, { field: 'text', max: 120 });
export const cleanCategoryName = (name) => cleanText(name, { field: 'name', max: 40 });

/** Quantity: optional, up to 20 characters. Empty -> null. */
export function cleanQty(input) {
  if (input === null || input === undefined) return null;
  if (typeof input !== 'string') throw bad('qty must be text');
  const s = input.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (s.length > 20) throw bad('qty must be at most 20 characters');
  return s || null;
}

/** Lower case, single spaces, only letters, digits, spaces and hyphens. "  Brie-Juusto! " -> "brie-juusto". */
export function normalizeText(text) {
  return String(text)
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const UNIT = '(kpl|pkt|pss|prk|rs|tlk|plo|kg|g|l|dl|cl|ml|x)';
const NUM = '(\\d+(?:[.,]\\d+)?)';
const LEADING = new RegExp(`^${NUM}\\s*${UNIT}?\\s+(.+)$`, 'i');
const TRAILING = new RegExp(`^(.+?)\\s+${NUM}\\s*${UNIT}?$`, 'i');
const TRAILING_X = new RegExp(`^(.+?)\\s+x\\s*${NUM}$`, 'i');
const fmtQty = (num, unit) => (unit && unit.toLowerCase() !== 'x' ? `${num} ${unit.toLowerCase()}` : num);

/**
 * Splits a typed line into name and quantity: "2 maito" -> { text: 'maito', qty: '2' },
 * "maito 1,5l" -> { text: 'maito', qty: '1,5 l' }, "7up" -> { text: '7up', qty: null }.
 */
export function parseItemInput(input) {
  const text = cleanItemText(input);
  let m = text.match(LEADING);
  if (m) return { text: m[3], qty: fmtQty(m[1], m[2]) };
  m = text.match(TRAILING_X);
  if (m) return { text: m[1], qty: m[2] };
  m = text.match(TRAILING);
  if (m) return { text: m[1], qty: fmtQty(m[2], m[3]) };
  return { text, qty: null };
}

/** Typo distance (optimal string alignment): letters added, removed, changed or swapped. */
export function editDistance(a, b, max = Infinity) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

// Common Finnish endings, so "maitoa", "jauhelihaa" and "banaaneja" still match.
const ENDINGS = ['ita', 'itä', 'ja', 'jä', 'ta', 'tä', 'a', 'ä', 't'];
function wordForms(token) {
  const forms = [token];
  for (const e of ENDINGS) {
    if (token.length - e.length < 3 || !token.endsWith(e)) continue;
    const stem = token.slice(0, -e.length);
    forms.push(stem);
    // plural stems: "banaane(ja)" -> "banaani", "omeno(ita)" -> "omena"
    if (stem.endsWith('e')) forms.push(stem.slice(0, -1) + 'i');
    if (stem.endsWith('o') || stem.endsWith('ö')) forms.push(stem.slice(0, -1) + (stem.endsWith('o') ? 'a' : 'ä'));
  }
  return forms;
}

/**
 * Finds the category for an item name. `keywords` is a Map of normalised word -> category id.
 * Tries, in order: the whole name, each word (last word first, as Finnish puts the main word last),
 * the end of a compound word ("vuohenjuusto" -> "juusto"), the start of one ("juustoviipaleet" -> "juusto"),
 * and finally a likely typo ("maitko" -> "maito", returned as `suggestion`).
 * Returns { categoryId, via, suggestion } where categoryId is null if nothing matched.
 */
export function categorize(name, keywords) {
  const norm = normalizeText(name);
  const none = { categoryId: null, via: null, suggestion: null };
  if (!norm) return none;
  if (keywords.has(norm)) return { categoryId: keywords.get(norm), via: 'exact', suggestion: null };
  const tokens = norm.split(' ').reverse();

  for (const t of tokens) {
    for (const f of wordForms(t)) if (keywords.has(f)) return { categoryId: keywords.get(f), via: 'word', suggestion: null };
  }
  const words = [...keywords.keys()].filter((k) => k.length >= 3 && !k.includes(' '));
  const longest = (test) => {
    let best = null;
    for (const k of words) if (test(k) && (!best || k.length > best.length)) best = k;
    return best;
  };
  for (const t of tokens) {
    for (const f of wordForms(t)) {
      const k = longest((w) => f.length > w.length + 1 && f.endsWith(w));
      if (k) return { categoryId: keywords.get(k), via: 'compound', suggestion: null };
    }
  }
  for (const t of tokens) {
    const k = longest((w) => w.length >= 4 && t.length >= w.length + 3 && t.startsWith(w));
    if (k) return { categoryId: keywords.get(k), via: 'compound', suggestion: null };
  }
  // Typo: allow 1 mistake in words of 4-7 letters, 2 in longer ones.
  let best = null;
  for (const t of tokens) {
    if (t.length < 4) continue;
    const max = t.length >= 8 ? 2 : 1;
    for (const k of words) {
      const dist = editDistance(t, k, max);
      if (dist <= max && (!best || dist < best.dist)) best = { dist, token: t, word: k };
    }
    if (best) break;
  }
  if (best) {
    const suggestion = norm.split(' ').map((w) => (w === best.token ? best.word : w)).join(' ');
    return { categoryId: keywords.get(best.word), via: 'typo', suggestion };
  }
  return none;
}

/**
 * Groups open (unchecked) items for display: "Muut" (no category) first, then the store's walking order.
 * Categories missing from the order come after the ordered ones, by name. Items inside a group by name.
 * `order` is an array of category ids; `categories` a Map id -> name.
 * Returns [{ categoryId, name, items }].
 */
export function groupItems(items, order, categories) {
  const rank = new Map(order.map((id, i) => [id, i]));
  const groups = new Map();
  for (const it of items) {
    const id = it.category_id != null && categories.has(it.category_id) ? it.category_id : null;
    if (!groups.has(id)) groups.set(id, { categoryId: id, name: id === null ? 'Muut' : categories.get(id), items: [] });
    groups.get(id).items.push(it);
  }
  const byName = (a, b) => a.localeCompare(b, 'fi');
  const out = [...groups.values()].sort((a, b) => {
    if (a.categoryId === null) return -1;
    if (b.categoryId === null) return 1;
    const ra = rank.get(a.categoryId) ?? Infinity;
    const rb = rank.get(b.categoryId) ?? Infinity;
    return ra - rb || byName(a.name, b.name);
  });
  for (const g of out) g.items.sort((a, b) => byName(a.text, b.text) || a.id - b.id);
  return out;
}

/** Checks a new category order: every id once, all known. Returns the cleaned array. */
export function validateOrder(order, knownIds) {
  if (!Array.isArray(order) || order.length > 500) throw bad('order must be a list of category ids');
  const known = new Set(knownIds);
  const seen = new Set();
  for (const id of order) {
    if (!Number.isInteger(id) || !known.has(id)) throw bad('order contains an unknown category');
    if (seen.has(id)) throw bad('order contains a category twice');
    seen.add(id);
  }
  return order;
}
