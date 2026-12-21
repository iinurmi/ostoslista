// Guardrails: fast checks that fail when risky code patterns appear in src/ or public/.
// They read the source files (no server needed), so they catch mistakes before they ship.
// Part of the security audit, see docs/security/owasp-checklist.md and decision 0009.
//
// A match that is really fine goes in ALLOW below, with a reason. Keep that list short:
// every entry must still match something, or the last test fails and asks you to remove it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const list = (dir, ext) => fs.readdirSync(path.join(ROOT, dir)).filter((f) => ext.some((e) => f.endsWith(e))).map((f) => `${dir}/${f}`);

const SRC = list('src', ['.js']);
const PUBLIC = list('public', ['.js', '.html']);

/** Allowed exceptions: rule + file + a piece of the matching line, and why it is fine. */
const ALLOW = [
  { rule: 'logging', file: 'src/cli.js', contains: '${link(m.id)}', why: 'create-admin shows the new admin their link once, on the server (decision 0002)' },
  { rule: 'logging', file: 'src/cli.js', contains: '${password}', why: 'set-password --generate shows the generated password once, on the server (decision 0005)' },
  { rule: 'sql', file: 'src/db.js', contains: 'PRAGMA user_version = ${v + 1}', why: 'a number from the migration loop, never user input' },
  { rule: 'sql', file: 'src/cli.js', contains: 'VACUUM INTO', why: 'backup file path built by the CLI itself, quotes escaped' },
  { rule: 'sql', file: 'src/app.js', contains: 'const it = q(', why: 'itemView: ${ITEM_COLS} is a fixed column list in the code, values use ?' },
  { rule: 'sql', file: 'src/app.js', contains: 'const all = q(', why: 'GET /api/lists/:id: ${ITEM_COLS} is a fixed column list in the code, values use ?' },
];
const used = new Set();

/**
 * Small JavaScript scanner. Returns the code with comments removed (keepStrings) or with comments
 * removed AND the text inside strings blanked out (only `${...}` parts of template strings stay).
 * Lengths and line breaks are kept, so positions still match the original file.
 */
function scan(code, { keepStrings = true } = {}) {
  let out = '';
  let i = 0;
  const stack = []; // open template strings: brace depth of each ${ ... }
  let prev = ''; // last non-space code character, to tell a regex /.../ from a division
  const blank = (s) => s.replace(/[^\n]/g, ' ');
  while (i < code.length) {
    const c = code[i];
    const two = code.slice(i, i + 2);
    if (two === '//') {
      const j = code.indexOf('\n', i);
      const end = j < 0 ? code.length : j;
      out += blank(code.slice(i, end)); i = end; continue;
    }
    if (two === '/*' || code.startsWith('<!--', i)) {
      const close = two === '/*' ? '*/' : '-->';
      const j = code.indexOf(close, i + 2);
      const end = j < 0 ? code.length : j + close.length;
      out += blank(code.slice(i, end)); i = end; continue;
    }
    if (c === '\'' || c === '"' || c === '`' || (c === '/' && (!prev || '(,=:[!&|?{};+-*%<>~^'.includes(prev)))) {
      // string, template or regex literal: copy until the matching closer
      let j = i + 1;
      let inClass = false;
      while (j < code.length) {
        const d = code[j];
        if (d === '\\') { j += 2; continue; }
        if (c === '/' && d === '[') inClass = true;
        else if (c === '/' && d === ']') inClass = false;
        else if (c === '`' && d === '$' && code[j + 1] === '{') break;
        else if (d === c && !inClass) break;
        else if (c !== '`' && d === '\n') break;
        j++;
      }
      const isExprStart = c === '`' && code[j] === '$';
      const body = code.slice(i, j + (isExprStart ? 2 : 1));
      out += keepStrings || c === '/' ? body : c + blank(body.slice(1, -1 - (isExprStart ? 1 : 0))) + body.slice(isExprStart ? -2 : -1);
      i = j + (isExprStart ? 2 : 1);
      if (isExprStart) stack.push(0);
      prev = c === '/' ? 'a' : ')';
      continue;
    }
    if (stack.length && c === '{') stack[stack.length - 1]++;
    if (stack.length && c === '}') {
      if (stack[stack.length - 1] === 0) {
        // back inside the template string after ${ ... }
        stack.pop();
        let j = i + 1;
        while (j < code.length && code[j] !== '`' && !(code[j] === '$' && code[j + 1] === '{')) j += code[j] === '\\' ? 2 : 1;
        const more = code[j] === '$';
        const body = code.slice(i, j + (more ? 2 : 1));
        out += keepStrings ? body : '}' + blank(body.slice(1, more ? -2 : -1)) + body.slice(more ? -2 : -1);
        i = j + (more ? 2 : 1);
        if (more) stack.push(0);
        prev = ')';
        continue;
      }
      stack[stack.length - 1]--;
    }
    out += c;
    if (!/\s/.test(c)) prev = c;
    i++;
  }
  return out;
}
const stripComments = (code) => scan(code);

/** Finds lines in the given files that match `re`, minus allowed exceptions. Returns "file:line  text". */
function findHits(rule, files, re, { transform = stripComments } = {}) {
  const hits = [];
  for (const file of files) {
    const lines = transform(read(file)).split('\n');
    const original = read(file).split('\n');
    lines.forEach((line, i) => {
      if (!re.test(line)) return;
      const allow = ALLOW.find((a) => a.rule === rule && a.file === file && original[i].includes(a.contains));
      if (allow) used.add(allow);
      else hits.push(`${file}:${i + 1}  ${original[i].trim()}`);
    });
  }
  return hits;
}
const noHits = (hits, advice) => assert.deepEqual(hits, [], `${advice}\n  ${hits.join('\n  ')}`);

test('no HTML injection sinks in public/ or src/ (use textContent or h())', () => {
  const re = /\.(innerHTML|outerHTML)\b|insertAdjacentHTML|document\.write|\.srcdoc\b|createContextualFragment/;
  noHits(findHits('html', [...PUBLIC, ...SRC], re), 'Put user data in the page with textContent or h(), never as HTML.');
});

test('no dynamic code execution (eval, new Function, string timers)', () => {
  const re = /\beval\s*\(|new\s+Function\s*\(|set(Timeout|Interval)\s*\(\s*['"`]|\bvm\.run|\bimport\s*\(\s*[^'"`\s]/;
  noHits(findHits('eval', [...PUBLIC, ...SRC], re), 'Never turn text into code.');
});

test('frontend uses no root-absolute URLs (works under a sub-path)', () => {
  // api('GET', '/api/...') is fine: api() and appUrl() make the path relative.
  const re = /\b(href|src|action|formaction)\s*=\s*["']\/(?!\/)|fetch\(\s*['"`]\/|location(\.href)?\s*=\s*['"`]\/|location\.(assign|replace)\(\s*['"`]\/|location\.origin|new URL\(\s*['"`]\/[^'"`]*['"`]\s*\)/;
  noHits(findHits('url', PUBLIC, re), 'Use relative links, api() or appUrl(); the app runs under a sub-path.');
});

test('nothing logs tokens, passwords, cookies or request URLs', () => {
  // Looks at the code inside every console.*(...) call (text in quotes doesn't count, so a message
  // that only says "password" is fine; printing a variable called password is not).
  const sensitive = /\b(token|password|passwd|pw|sid|secret|cookies?|link_enc|link_hash|linkKey|key|link|req|url|headers|body)\b/i;
  const hits = [];
  for (const file of SRC) {
    const original = read(file);
    const code = scan(original, { keepStrings: false });
    for (const m of code.matchAll(/console\.\w+\(/g)) {
      let depth = 0;
      let j = m.index + m[0].length - 1;
      for (; j < code.length; j++) {
        if (code[j] === '(') depth++;
        if (code[j] === ')' && --depth === 0) break;
      }
      const call = code.slice(m.index, j + 1);
      if (!sensitive.test(call.replace(/^console\.\w+/, ''))) continue;
      const lineNo = original.slice(0, m.index).split('\n').length;
      const text = original.slice(m.index, j + 1);
      const allow = ALLOW.find((a) => a.rule === 'logging' && a.file === file && text.includes(a.contains));
      if (allow) used.add(allow);
      else hits.push(`${file}:${lineNo}  ${text.split('\n')[0].trim()}`);
    }
  }
  noHits(hits, 'Logs must never contain tokens, passwords, session ids or login links.');
});

test('SQL is never built from interpolated strings', () => {
  // q(`... ${x}`), db.prepare('...' + x), db.exec(`... ${x}`): use ? placeholders instead.
  const code = (file) => stripComments(read(file));
  const hits = [];
  for (const file of SRC) {
    const text = code(file);
    const re = /\b(q|prepare|exec)\(\s*(`[^`]*\$\{[^`]*`|['"][^'"]*['"]\s*\+)/g;
    for (const m of text.matchAll(re)) {
      const lineNo = text.slice(0, m.index).split('\n').length;
      const line = read(file).split('\n')[lineNo - 1];
      const allow = ALLOW.find((a) => a.rule === 'sql' && a.file === file && line.includes(a.contains));
      if (allow) used.add(allow);
      else hits.push(`${file}:${lineNo}  ${line.trim()}`);
    }
  }
  noHits(hits, 'Use ? placeholders for every value in SQL.');
});

test('server code uses only safe building blocks (crypto randomness, no shell, no TLS bypass, no open CORS)', () => {
  const re = /Math\.random|child_process|rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED|Access-Control-Allow-Origin|createHash\(\s*['"](md5|sha1)['"]/;
  noHits(findHits('unsafe', SRC, re), 'Use node:crypto for random values, no shell commands, keep TLS checks and same-origin only.');
});

test('no hard-coded secrets in source', () => {
  const re = /-----BEGIN [A-Z ]*PRIVATE KEY|\bAKIA[0-9A-Z]{16}\b|\bgh[pousr]_[A-Za-z0-9]{20,}|\bsk-[A-Za-z0-9_-]{20,}|\bxox[abp]-[A-Za-z0-9-]{10,}|(LINK_KEY|password|secret)\s*[:=]\s*['"][A-Za-z0-9+/=_-]{16,}['"]/;
  noHits(findHits('secret', [...SRC, ...PUBLIC, 'Dockerfile', 'docker-compose.yml', '.env.example'], re, { transform: (s) => s }),
    'Secrets belong in .env or the server, never in the repo.');
});

// ---- access control: every route is protected unless it is on the public list ----
const PUBLIC_ROUTES = ['GET /l/:token', 'POST /api/login', 'POST /api/logout'];
function routes() {
  const code = read('src/app.js');
  const end = code.indexOf('// ---------- request handler');
  const found = [...code.matchAll(/\broute\(\s*'(\w+)',\s*'([^']+)'/g)];
  return found.map((m, i) => ({
    method: m[1],
    path: m[2],
    body: code.slice(m.index, i + 1 < found.length ? found[i + 1].index : end),
  }));
}

test('every API route checks login, and every admin route checks admin', () => {
  const r = routes();
  assert.ok(r.length > 5, 'could not find the routes in src/app.js');
  const problems = [];
  for (const { method, path: p, body } of r) {
    const id = `${method} ${p}`;
    if (PUBLIC_ROUTES.includes(id)) continue;
    if (p.startsWith('/api/admin') && !/requireAdmin\(ctx\)/.test(body)) problems.push(`${id} must call requireAdmin(ctx)`);
    else if (!/require(Member|Admin)\(ctx\)/.test(body)) problems.push(`${id} must call requireMember(ctx) or requireAdmin(ctx)`);
  }
  noHits(problems, 'Add the check, or (only if it really must be public) add it to PUBLIC_ROUTES with a reason.');
});

test('every admin route is listed in the security tests', () => {
  const sec = read('test/security.test.js');
  const missing = routes()
    .filter((x) => x.path.startsWith('/api/admin'))
    .filter(({ method, path: p }) => {
      const pathRe = p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/:\w+/g, '(\\$\\{[^}]+\\}|[^/`\']+)');
      return !new RegExp(`\\['${method}',\\s*[\`']${pathRe}[\`']`).test(sec);
    })
    .map((x) => `${x.method} ${x.path}`);
  noHits(missing, 'Add these to "every admin endpoint is forbidden for members and anonymous users" in test/security.test.js.');
});

test('zero npm dependencies', () => {
  const pkg = JSON.parse(read('package.json'));
  for (const k of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
    assert.ok(!pkg[k] || !Object.keys(pkg[k]).length, `package.json has ${k}: needs a new decision record (see decision 0001)`);
  }
});

test('Docker image runs as non-root on a pinned Node version', () => {
  const df = read('Dockerfile');
  const from = df.match(/^FROM\s+(\S+)/m)?.[1] || '';
  assert.match(from, /^node:\d+\.\d+\.\d+-alpine$/, `pin an exact Node version (node:X.Y.Z-alpine), found "${from}"`);
  const users = [...df.matchAll(/^USER\s+(\S+)/gm)].map((m) => m[1]);
  assert.ok(users.length && !['root', '0'].includes(users.at(-1)), 'the image must end with a non-root USER');
});

test('every allowlist entry is still needed', () => {
  // Runs last (tests in a file run in order): an entry that matched nothing is out of date.
  const stale = ALLOW.filter((a) => !used.has(a)).map((a) => `${a.rule} ${a.file} "${a.contains}"`);
  assert.deepEqual(stale, [], `remove these ALLOW entries from test/guardrails.test.js, they no longer match anything:\n  ${stale.join('\n  ')}`);
});
