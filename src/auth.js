// Authentication primitives.
// - Members log in with a personal secret link (/l/<token>). Only a SHA-256 hash of the token is checked.
// - Opening the link creates a session cookie (HttpOnly, SameSite=Lax, Secure in production).
// - Admins can also have a password, set only from the server CLI (scrypt hash).
import crypto from 'node:crypto';

// Cookies are scoped to the app's path (see app.js), so several apps on one domain don't mix logins.
export const SESSION_COOKIE = 'app_session';
export const SESSION_DAYS = 365; // one year: a home-screen app should not keep asking to log in

export const newToken = () => crypto.randomBytes(32).toString('base64url');
export const hash = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

/** decodeURIComponent that returns null for broken %-codes (e.g. "%E0%A4%A") instead of throwing. */
export function safeDecode(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return null;
  }
}

export function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    const value = safeDecode(part.slice(i + 1).trim());
    if (value !== null) out[part.slice(0, i).trim()] = value; // a broken cookie is ignored, like a missing one
  }
  return out;
}

export function sessionCookie(value, { secure, maxAgeSec, path = '/' }) {
  return [
    `${SESSION_COOKIE}=${value}`,
    `Path=${path}`,
    'HttpOnly',
    'SameSite=Lax',
    secure ? 'Secure' : '',
    `Max-Age=${maxAgeSec}`,
  ]
    .filter(Boolean)
    .join('; ');
}

/** Very small fixed-window rate limiter, in memory (fine for a single server). */
export function rateLimiter({ windowMs, max }) {
  const hits = new Map();
  return (key) => {
    const now = Date.now();
    let e = hits.get(key);
    if (!e || now > e.reset) {
      e = { count: 0, reset: now + windowMs };
      hits.set(key, e);
    }
    e.count++;
    if (hits.size > 10000) for (const [k, v] of hits) if (now > v.reset) hits.delete(k);
    return e.count <= max;
  };
}

// ---------- admin passwords ----------
// scrypt is deliberately slow and memory-hard, so stolen hashes are expensive to crack.
const SCRYPT_N = 32768;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const scryptOpts = (N, r, p) => ({ N, r, p, maxmem: 256 * N * r });

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(password, salt, 32, scryptOpts(SCRYPT_N, SCRYPT_R, SCRYPT_P));
  return ['scrypt', SCRYPT_N, SCRYPT_R, SCRYPT_P, salt.toString('base64url'), key.toString('base64url')].join('$');
}

export function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [N, r, p] = parts.slice(1, 4).map(Number);
  const expected = Buffer.from(parts[5], 'base64url');
  const key = crypto.scryptSync(String(password), Buffer.from(parts[4], 'base64url'), expected.length, scryptOpts(N, r, p));
  return crypto.timingSafeEqual(key, expected);
}

/** Checked when the name doesn't exist, so response time doesn't reveal which names are valid. */
export const DUMMY_HASH = hashPassword(newToken());

/** Returns a reason the password is too weak, or null when it is fine. */
export function passwordProblem(password, { name = '' } = {}) {
  if (typeof password !== 'string') return 'password is required';
  if (password.length < 16) return 'use at least 16 characters (tip: use --generate)';
  if (password.length > 200) return 'password is too long';
  if (new Set(password).size < 8) return 'use more different characters';
  const lower = password.toLowerCase();
  for (const bad of ['password', 'salasana', 'qwerty', '123456', name.toLowerCase()]) {
    if (bad.length >= 4 && lower.includes(bad)) return `don't include "${bad}"`;
  }
  return null;
}

/**
 * Strong random password: 24 letters/digits (about 140 bits).
 * No dashes or symbols, so a double-click in a terminal selects the whole password.
 */
export function generatePassword() {
  const abc = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 24; i++) s += abc[crypto.randomInt(abc.length)];
  return s;
}

/** Spaces/newlines at either end are almost always copy-paste accidents, so they are ignored. */
export const normalizePassword = (p) => (typeof p === 'string' ? p.trim() : p);
