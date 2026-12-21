// Admin command line:
//   npm run create-admin -- "Name"   create (or re-link) an admin and print their personal login link
//   npm run set-password -- "Name" [--generate | --off]   set or remove an admin's password
//   npm run seed-demo                fill an empty list with example items and fake members
//   npm run backup                   write a consistent copy of the database to data/backups/
//   npm run security-log [-- --days 30] [--failures]   show the security log (decision 0011)
import path from 'node:path';
import fs from 'node:fs';
import { openDb } from './db.js';
import { loadConfig } from './config.js';
import readline from 'node:readline';
import { generatePassword, hash, hashPassword, newToken, normalizePassword, passwordProblem } from './auth.js';
import { categorize, cleanName, formatEvent, parseItemInput } from './logic.js';
import { encryptToken, loadLinkKey } from './linkcrypto.js';

/** Ask for input without showing what is typed. Also works when input is piped (one line per answer). */
let rl;
let lines;
function askHidden(question) {
  if (!rl) {
    rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: Boolean(process.stdin.isTTY) });
    rl._writeToOutput = () => {}; // hide typed characters
    lines = rl[Symbol.asyncIterator]();
  }
  process.stdout.write(question);
  return lines.next().then(({ value }) => {
    process.stdout.write('\n');
    return value ?? '';
  });
}

const config = loadConfig();
const db = openDb(config.dbFile);
const [cmd, ...args] = process.argv.slice(2);
const base = config.baseUrl.replace(/\/$/, '');

function link(memberId) {
  const token = newToken();
  const key = loadLinkKey({ envKey: config.linkKeyEnv, dataDir: config.dataDir });
  db.prepare('UPDATE members SET link_hash = ?, link_enc = ? WHERE id = ?').run(hash(token), encryptToken(token, key), memberId);
  return `${base}/l/${token}`;
}

if (cmd === 'create-admin') {
  const name = cleanName(args.join(' ') || 'Admin');
  let m = db.prepare('SELECT id FROM members WHERE name = ?').get(name);
  if (m) db.prepare("UPDATE members SET role = 'admin', active = 1 WHERE id = ?").run(m.id);
  else m = { id: Number(db.prepare("INSERT INTO members (name, role) VALUES (?, 'admin')").run(name).lastInsertRowid) };
  console.log(`\nAdmin "${name}" ready. Personal login link (keep it secret, treat it like a password):\n\n  ${link(m.id)}\n`);
} else if (cmd === 'set-password') {
  // set-password "Name" [--generate | --off]
  const flags = args.filter((a) => a.startsWith('--'));
  const name = cleanName(args.filter((a) => !a.startsWith('--')).join(' '));
  const m = db.prepare("SELECT id, role, active FROM members WHERE name = ?").get(name);
  if (!m || m.role !== 'admin' || !m.active) {
    console.error(`"${name}" is not an active admin. Only admins can have a password.`);
    process.exit(1);
  }
  if (flags.includes('--off')) {
    db.prepare('UPDATE members SET password_hash = NULL WHERE id = ?').run(m.id);
    console.log(`Password login turned off for "${name}". Their personal link still works.`);
  } else {
    let password;
    if (flags.includes('--generate')) {
      password = generatePassword();
    } else {
      password = normalizePassword(await askHidden('New password (min 16 characters, hidden): '));
      const again = normalizePassword(await askHidden('Type it again: '));
      if (password !== again) {
        console.error('The passwords do not match. Nothing was changed.');
        process.exit(1);
      }
      const problem = passwordProblem(password, { name });
      if (problem) {
        console.error(`Too weak: ${problem}. Nothing was changed.`);
        process.exit(1);
      }
    }
    db.prepare('UPDATE members SET password_hash = ? WHERE id = ?').run(hashPassword(password), m.id);
    db.prepare('DELETE FROM sessions WHERE member_id = ?').run(m.id); // log out everywhere
    console.log(`\nPassword set for "${name}". They were logged out everywhere; log in again with name + password.`);
    if (flags.includes('--generate')) {
      console.log(
        `\nGenerated password (shown only now). Double-click it to select it, copy it into your password manager,` +
          ` and check it is ${password.length} characters:\n\n${password}\n`,
      );
    }
  }
} else if (cmd === 'seed-demo') {
  // Fills the Groceries tab with a few example items (for trying the app locally).
  if (db.prepare('SELECT COUNT(*) n FROM list_items').get().n) {
    console.log('The list already has items; demo seed skipped.');
    process.exit(0);
  }
  const ids = ['Member1', 'Member2'].map((n) => {
    const r = db.prepare("INSERT OR IGNORE INTO members (name, role) VALUES (?, 'member')").run(n);
    return r.changes ? Number(r.lastInsertRowid) : db.prepare('SELECT id FROM members WHERE name = ?').get(n).id;
  });
  const list = db.prepare('SELECT id FROM lists WHERE sorted = 1 ORDER BY position, id').get();
  const keywords = new Map(db.prepare('SELECT word, category_id FROM keywords').all().map((k) => [k.word, k.category_id]));
  const ins = db.prepare('INSERT INTO list_items (list_id, text, qty, category_id, suggestion, created_by) VALUES (?, ?, ?, ?, ?, ?)');
  const demo = ['2 kevytmaito', 'brie juusto', 'tulppaanit', 'ruisleipä', 'maitko', 'sipsit', 'banaanit', 'pätkis', '10 kananmunat', 'kahvi'];
  demo.forEach((line, i) => {
    const p = parseItemInput(line);
    const c = categorize(p.text, keywords);
    ins.run(list.id, p.text, p.qty, c.categoryId, c.suggestion, ids[i % 2]);
  });
  console.log(`Demo data created: 2 fake members and ${demo.length} example items.`);
} else if (cmd === 'backup') {
  const dir = path.join(config.dataDir, 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `app-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  console.log(`Backup written: ${file}`);
} else if (cmd === 'security-log') {
  // security-log [--days N] [--failures]: the security log, oldest first, so the newest is at the bottom.
  // Only readable here on the server, on purpose: the web app has no way to show it (decision 0011).
  const i = args.indexOf('--days');
  const days = i >= 0 ? Number(args[i + 1]) : 7;
  if (!Number.isInteger(days) || days < 1 || days > 90) {
    console.error('--days must be a whole number from 1 to 90 (the log keeps 90 days).');
    process.exit(1);
  }
  const failuresOnly = args.includes('--failures');
  const { timezone } = db.prepare('SELECT timezone FROM settings WHERE id = 1').get();
  const rows = db.prepare(
    `SELECT e.at, e.type, e.actor_id, a.name AS actor_name, e.target_id, t.name AS target_name, e.ip, e.detail
     FROM events e LEFT JOIN members a ON a.id = e.actor_id LEFT JOIN members t ON t.id = e.target_id
     WHERE e.at >= ? ORDER BY e.id`,
  ).all(Date.now() - days * 86400 * 1000).filter((e) => !failuresOnly || /fail|rate_limited/.test(e.type));
  console.log(`Security log, last ${days} days (${timezone} time)${failuresOnly ? ', failures only' : ''}: ${rows.length} events. "!" = failed or blocked.\n`);
  for (const e of rows) console.log(formatEvent(e, timezone));
} else {
  console.log('Usage: node src/cli.js create-admin "Name" | set-password "Name" [--generate | --off] | seed-demo | backup | security-log [--days N] [--failures]');
  process.exit(1);
}
rl?.close();
db.close();
