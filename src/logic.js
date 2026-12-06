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

// ---------- EXAMPLE FEATURE: shared list ----------
export const cleanItemText = (text) => cleanText(text, { field: 'text', max: 120 });

/** Order for the list: not done first, then newest first. */
export function sortItems(items) {
  return [...items].sort((a, b) => a.done - b.done || b.id - a.id);
}
