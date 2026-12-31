// SQLite storage using Node's built-in driver (no native dependencies).
// The whole app state lives in ONE file (DATA_DIR/app.db): to move servers, copy that file.
//
// Changing the database: add a NEW string (or function) at the end of MIGRATIONS. Never edit an old one,
// because servers that already ran it would never see the change.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { seedData } from './seed.js';

const MIGRATIONS = [
  // v1: the base every app gets (settings, members, logins)
  `
  CREATE TABLE settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    name TEXT NOT NULL DEFAULT 'Our app',
    timezone TEXT NOT NULL DEFAULT 'Europe/Helsinki'
  );
  INSERT INTO settings (id) VALUES (1);

  CREATE TABLE members (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    role TEXT NOT NULL CHECK (role IN ('admin','member')),
    active INTEGER NOT NULL DEFAULT 1,
    link_hash TEXT UNIQUE,        -- SHA-256 of the login link token (to check logins)
    link_enc TEXT,                -- the same token, AES-GCM encrypted (to show it again), see linkcrypto.js
    password_hash TEXT,           -- optional admin password (scrypt), set only from the server CLI
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE sessions (
    id_hash TEXT PRIMARY KEY,
    member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  `,
  // v2: the shopping list. (Replaced the template's example table before the first deploy.)
  // A migration can also be a function, when it needs JavaScript (here: the starter data).
  (db) => {
    db.exec(`
    CREATE TABLE categories (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL UNIQUE COLLATE NOCASE
    );
    CREATE TABLE stores (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL UNIQUE COLLATE NOCASE,
      position INTEGER NOT NULL DEFAULT 0
    );
    -- Each store's walking order of the categories.
    CREATE TABLE store_order (
      store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
      category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
      position INTEGER NOT NULL,
      PRIMARY KEY (store_id, category_id)
    );
    -- Tabs ("Groceries", "Apteekki"). sorted = 1: grouped by category in the chosen store's order.
    CREATE TABLE lists (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL UNIQUE COLLATE NOCASE,
      position INTEGER NOT NULL DEFAULT 0,
      sorted INTEGER NOT NULL DEFAULT 1,
      store_id INTEGER REFERENCES stores(id) ON DELETE SET NULL
    );
    -- Word (normalised, see normalizeText in logic.js) -> category. learned = 1: taught from the list.
    CREATE TABLE keywords (
      word TEXT PRIMARY KEY,
      category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
      learned INTEGER NOT NULL DEFAULT 0,
      created_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE list_items (
      id INTEGER PRIMARY KEY,
      list_id INTEGER NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
      text TEXT NOT NULL,
      qty TEXT,
      category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,  -- NULL = "Muut" (unknown)
      suggestion TEXT,                -- "did you mean ...?" when the word looked like a typo
      checked INTEGER NOT NULL DEFAULT 0,
      checked_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
      checked_at TEXT,
      created_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX list_items_list ON list_items(list_id);
    -- A finished shopping trip ("Shopping done"): where, when, who, and what was bought.
    CREATE TABLE trips (
      id INTEGER PRIMARY KEY,
      list_id INTEGER NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
      store_id INTEGER REFERENCES stores(id) ON DELETE SET NULL,
      place TEXT NOT NULL,            -- store (or tab) name at the time, kept even if the store is renamed
      finished_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
      finished_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX trips_list ON trips(list_id, finished_at);
    CREATE TABLE trip_items (
      id INTEGER PRIMARY KEY,
      trip_id INTEGER NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
      text TEXT NOT NULL,
      qty TEXT,
      category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
      added_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
      added_at TEXT,
      checked_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
      checked_at TEXT
    );
    CREATE INDEX trip_items_trip ON trip_items(trip_id);
    UPDATE settings SET name = 'Ostoslista' WHERE name = 'Our app';
    `);
    seedData(db);
  },
  // v3: named lists inside a tab ("Later", "Joulu"). Items with sublist_id NULL are on the active list.
  `
  CREATE TABLE sublists (
    id INTEGER PRIMARY KEY,
    list_id INTEGER NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
    name TEXT NOT NULL COLLATE NOCASE,
    position INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (list_id, name)
  );
  ALTER TABLE list_items ADD COLUMN sublist_id INTEGER REFERENCES sublists(id) ON DELETE CASCADE;
  CREATE INDEX list_items_sublist ON list_items(sublist_id);
  `,
  // v4: security log (decision 0010). No foreign keys on purpose: events outlive deleted members.
  // Kept 90 days, cleaned up automatically by logEvent() in app.js.
  `
  CREATE TABLE events (
    id INTEGER PRIMARY KEY,
    at INTEGER NOT NULL,          -- time in milliseconds (Date.now())
    type TEXT NOT NULL,           -- e.g. login.link.ok, member.update (see app.js)
    actor_id INTEGER,             -- who did it (NULL = not logged in)
    target_id INTEGER,            -- which member it was done to, if any
    ip TEXT,                      -- shortened address only (1.2.3.0 or 2001:db8:1::), see truncateIp()
    detail TEXT                   -- short fixed words from the code, never user text or secrets
  );
  CREATE INDEX events_at ON events(at);
  `,
  // v5: unknown words an admin has cleared from the "Unknown words" list without saving them to a category.
  `
  CREATE TABLE hidden_words (
    word TEXT PRIMARY KEY,        -- normalised, like keywords.word
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  `,
];

export function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  const { user_version: current } = db.prepare('PRAGMA user_version').get();
  for (let v = current; v < MIGRATIONS.length; v++) {
    db.exec('BEGIN');
    try {
      const m = MIGRATIONS[v];
      if (typeof m === 'function') m(db);
      else db.exec(m);
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  return db;
}

export function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
