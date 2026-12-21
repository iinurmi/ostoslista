# OWASP security checklist

This file walks through the **OWASP Secure Coding Practices Quick Reference Guide** (v2.1) and says, for each relevant item, how this app handles it. It is kept up to date by the **security-audit** skill (`.claude/skills/security-audit/`): say "security audit" to Claude.

> **Note:** OWASP no longer maintains the Quick Reference Guide; its content moved into the [OWASP Developer Guide](https://owasp.org/www-project-developer-guide/). The checklist is still a good, plain list for a small app. A possible later step is to check against **[ASVS](https://owasp.org/www-project-application-security-verification-standard/) Level 1**, which is the maintained, more detailed standard.

**Scope:** the app code, its Docker image and its repo. The server itself (Caddy, firewall, SSH, OS updates) is checked in the `server-caddy` repo, not here.

Last checked: 2026-12-21 (see [audits/2026-12-21.md](audits/2026-12-21.md)). The checklist came from the app template; G1–G15 keep the template's numbers.

## How to read the status

| Status | Meaning |
|---|---|
| ✅ | Proven by an automated test. The test is named as *file › test name*, and runs with `npm test`. |
| 📐 | Handled by design: the code or a decision record shows it, but no test checks it directly. |
| ⚠️ | Gap: something to fix or decide. Numbered **G1, G2…** so audit reports can refer to them. |
| N/A | Doesn't apply to this app, with the reason. |

Test files: `security` = `test/security.test.js`, `guardrails` = `test/guardrails.test.js`, `password` = `test/password.test.js`, `links` = `test/links.test.js`, `list` = `test/list.test.js`, `basepath` = `test/basepath.test.js`, `logic` = `test/logic.test.js`, `events` = `test/events.test.js`. `smoke` = `scripts/docker-smoke-test.sh` (runs in GitHub Actions, job **docker**).

## Open gaps (summary)

| # | Gap | Risk |
|---|---|---|
| G4 | Some protections are in the code but no test checks them (Secure cookie, HSTS, other headers, 405, set-password logging people out). A later change could remove them silently. | Low |
| G5 | Names are not Unicode-normalised, and invisible or right-to-left characters are allowed, so someone could pick a name that looks like another member's. | Low |
| G6 | Sessions last a year with no idle timeout, and members can't see or end their other sessions. Chosen on purpose ([0002](../decisions/0002-personal-login-links.md)); worth a shorter limit for admins. | Low |
| G7 | Admin actions need no second check (no re-login, no second factor): a stolen admin link or cookie gives full admin rights. | Low |
| G8 | No "last seen" for members, so unused or misused accounts are hard to spot. | Low |
| G9 | No written steps for replacing the link encryption key (`data/link.key`) if it leaks. | Low |
| G10 | Login links are in the URL, so they can end up in Caddy's access log or browser history. Check Caddy's log settings in `server-caddy`. | Low |
| G11 | A state-changing request **without** an `Origin` header is allowed. Browsers send one, and JSON + SameSite cookies block the rest, but checking `Sec-Fetch-Site` too would close it fully. | Low |
| G12 | Behind Caddy, the client address comes from `X-Forwarded-For`. Other containers on the shared `web` network can reach the app directly and fake it, to dodge rate limits. | Low |
| G13 | GitHub Actions are pinned by version tag (`@v5`), not by commit SHA. | Low |
| G14 | No written rule for how long personal data (names, deleted members' items, backups) is kept. | Low |

### Accepted risks

Gaps the maintainer looked at and chose not to fix. Audits don't list them as open; re-check one only if the reason stops being true.

| # | Gap | Accepted | Why |
|---|---|---|---|
| G16 | No upper limit on how many items, categories, stores, tabs or words can be added, and shopping-trip history grows forever. Only named lists are capped (20 per tab). | 2026-12-21 | Only a few trusted, logged-in family members can add anything, the database stays tiny in normal use, and a flood would show up in the security log and backups. Revisit if the app gets more users. |

### Closed gaps

| # | Gap | Closed | How |
|---|---|---|---|
| G2 | Docker image pinned the old Node 22.14.0 (Feb 2025) | 2026-12-14 | `node:22.24.0-alpine`, the newest Node 22 (9 Dec 2026). Moving to Node 24 is tracked as G15 |
| G3 | A broken `%` code in the URL or cookie, or a request for `//`, gave a 500 error | 2026-12-14 | `safeDecode()` in `src/auth.js`; security › *broken URLs and cookies give a clean 400/401, never a server error* |
| G15 | Node 22 support ends 30 April 2027 | 2026-12-21 | Moved to Node 24 LTS: `node:24.24.0-alpine`, GitHub Actions `node-version: 24`, `engines` `>=24`. Node 24 is supported until April 2028 |
| G1 | Nothing recorded logins, failed logins, rate-limit hits or admin actions | 2026-12-15 | `events` table, kept 90 days, read on the server with `cli.js security-log` ([0010](../decisions/0010-security-log.md), [0011](../decisions/0011-security-log-server-only.md)); events › *logins, failed logins and logouts are recorded*, *admin changes are recorded with who did it and to whom* |

---

## 1. Input validation

| Item | Status | Evidence |
|---|---|---|
| All validation happens on the server | ✅ | list › *input is validated*; security › *invalid role or active values are rejected and change nothing* |
| One central validation routine | ✅ | `cleanText()` in `src/logic.js`; logic › *cleanText trims, collapses spaces and removes control characters*, *names are 1-32 characters* |
| All data from the client is untrusted; config comes only from env and CLI | 📐 | `src/config.js`, [0005](../decisions/0005-admin-password.md) |
| One character set (UTF-8) for input and output | 📐 | body read as UTF-8, responses send `charset=utf-8` (`src/app.js`) |
| Canonicalise input before validating | ⚠️ G5 | No Unicode normalisation; zero-width and right-to-left characters pass `cleanText()` |
| Reject input that fails validation | ✅ | list › *input is validated*; security › *admin can change settings, with validation* |
| Validate headers, URL and body, not just fields | ✅ | security › *form-encoded (non-JSON) state change is rejected*, *oversized and malformed bodies are rejected*, *broken URLs and cookies give a clean 400/401, never a server error* |
| Check type, range and length | ✅ | list › *input is validated* (text and quantity length, unknown tab or item gives 404); security › *members can rename themselves; admins can rename anyone* |
| Allow-lists where possible | ✅ | role: security › *invalid role or active values are rejected and change nothing*; timezone: security › *admin can change settings, with validation*; static files: security › *static files cannot be escaped with path traversal* |
| Hazardous characters handled | ✅ | control characters removed (logic › *cleanText trims…*); SQL and HTML handled by placeholders and `textContent` (see 2 and 11) |
| Path traversal | ✅ | security › *static files cannot be escaped with path traversal*; smoke › "no path traversal" |
| Redirects only to fixed places | ✅ | basepath › *root and bare path redirect to the app, other paths are not served*, *login link and redirects stay inside the sub-path* |

## 2. Output encoding

| Item | Status | Evidence |
|---|---|---|
| Encode on the server / in trusted code | 📐 | The API only returns JSON (`JSON.stringify`); the page builds all elements with `h()` / `textContent` (`public/app.js`) |
| Encode for the context (HTML) | ✅ | list › *text that looks like HTML is stored as plain text*; guardrails › *no HTML injection sinks in public/ or src/ (use textContent or h())* |
| No dynamic code from data | ✅ | guardrails › *no dynamic code execution (eval, new Function, string timers)* |
| Content-Security-Policy blocks inline scripts | ✅ | security › *security headers are set*; smoke › "CSP header" |
| Encode for SQL | ✅ | see 11 |
| Encode for OS commands | N/A | The app runs no shell commands; guardrails › *server code uses only safe building blocks…* forbids `child_process` |

## 3. Authentication and password management

| Item | Status | Evidence |
|---|---|---|
| Login required for everything except the public pages | ✅ | security › *API requires login*; guardrails › *every API route checks login, and every admin route checks admin*; smoke › "API blocked without login" |
| Checks happen on the server, in one place | ✅ | `requireMember` / `requireAdmin` in `src/app.js`; guardrails › *every API route checks login…* |
| Standard, well-tested building blocks | 📐 | `node:crypto` (random tokens, scrypt, AES-GCM); [0001](../decisions/0001-zero-dependencies.md), [0002](../decisions/0002-personal-login-links.md) |
| One generic error for every login failure | ✅ | password › *wrong password, unknown name and missing fields all give the same 401*; security › *invalid or guessed link does not log in* |
| Same response time whether the name exists | 📐 | `DUMMY_HASH` in `src/auth.js` (not timed in a test: G4) |
| Passwords stored only as salted, slow hashes | ✅ | password › *passwords are stored only as scrypt hashes, and the API never returns them* |
| Login tokens stored only as hashes | ✅ | security › *tokens are stored hashed, never in plain text*; links › *the database holds only a hash and ciphertext, never the token* |
| Password sent only with POST | ✅ | password › *correct name + password logs in as that admin* (POST `/api/login`) |
| Login link is a secret in the URL | 📐 / ⚠️ G10 | By design ([0002](../decisions/0002-personal-login-links.md)); `Referrer-Policy: no-referrer` (security › *security headers are set*) and immediate redirect. Logs: G10 |
| Password length and strength rules | ✅ | password › *weak passwords are rejected, generated ones are strong* |
| Password typing hidden | ✅ | password › *CLI: set-password --generate, weak typed password rejected, --off*; web form uses `type="password"` |
| Password only for admins, set only on the server | ✅ | password › *regular members can never log in with a password, even if one is stored*; [0005](../decisions/0005-admin-password.md) |
| Brute force slowed down | ✅ | password › *password guessing is rate limited per address and in total*; security › *login link brute force is rate limited* (limits reset on restart, by design) |
| Deactivated accounts can't log in | ✅ | security › *deactivated member is logged out and link stops working*; password › *deactivated admin cannot log in with a password* |
| Reset a lost login | ✅ | No reset by e-mail: an admin makes a new link. security › *rotating a link invalidates old link and old sessions* |
| Report last login / unusual use | ✅ / ⚠️ G8 | The developer sees logins and failures with `cli.js security-log` on the server (events › *the security-log command shows the log on the server, without secrets*). No per-member "last seen" in the member list: G8 |
| Re-authenticate before critical actions | ⚠️ G7 | Admin actions need only the session (they are now logged: [0010](../decisions/0010-security-log.md)) |
| Multi-factor for sensitive accounts | ⚠️ G7 | Not available; consider for admins |
| No default or built-in accounts | 📐 | The first admin is created on the server with `create-admin` |
| Forced password expiry / history | N/A | Not recommended any more (NIST SP 800-63B); passwords are long and random |

## 4. Session management

| Item | Status | Evidence |
|---|---|---|
| Server-side sessions | 📐 | `sessions` table, `src/db.js` |
| Session ids long and random | ✅ | 256-bit `newToken()`; security › *forged / random session cookie is rejected* |
| Session ids stored only as hashes | ✅ | security › *tokens are stored hashed, never in plain text* |
| New session id at every login (no fixation) | 📐 | `startSession()` always creates a new id; a cookie value the server didn't create is never accepted |
| Logout ends the session on the server | ✅ | security › *logout ends the session* |
| Logout button on every page | 📐 | `#logout` in `public/index.html` |
| Session timeout | ⚠️ G6 | One year, no idle timeout, by design ([0002](../decisions/0002-personal-login-links.md)) |
| Sessions ended when access changes | ✅ | security › *deactivated member is logged out and link stops working*, *rotating a link invalidates old link and old sessions*; links › *admin "New link" still logs the member out everywhere (emergency reset)*. Role is re-read on every request. |
| Sessions ended when a password is set | 📐 | `src/cli.js` set-password deletes the admin's sessions (not tested: G4) |
| Cookie flags: HttpOnly, SameSite | ✅ | security › *valid personal link logs in with a hardened cookie* |
| Cookie only sent to this app's path | ✅ | basepath › *login link and redirects stay inside the sub-path* |
| Cookie `Secure` over HTTPS | 📐 | `sessionCookie()` in `src/auth.js` (not tested: G4) |
| Session id never in URLs or logs | ✅ | Cookie only; guardrails › *nothing logs tokens, passwords, cookies or request URLs* |
| Protection against cross-site requests (CSRF) | ✅ / ⚠️ G11 | security › *cross-origin state change is blocked*, *form-encoded (non-JSON) state change is rejected*; password › *cross-origin password login is blocked*. Missing `Origin` is allowed: G11 |
| Several devices at once | 📐 | Allowed on purpose (phone + laptop) |

## 5. Access control

| Item | Status | Evidence |
|---|---|---|
| Access decided on the server, from the database | ✅ | security › *every admin endpoint is forbidden for members and anonymous users* |
| One shared check, used by every route | ✅ | guardrails › *every API route checks login, and every admin route checks admin* |
| Deny by default | 📐 | `requireMember` throws 401 unless a valid session exists; unknown paths give 404 |
| Checked on every request | ✅ | security › *API requires login*; HEAD too: security › *HEAD requests are answered like GET, without a body (uptime monitors)* |
| Admin functions kept apart | ✅ | All under `/api/admin/`; guardrails › *every admin route is listed in the security tests* |
| Users only see their own secrets | ✅ | links › *an admin can see any member's link; a member cannot see others* |
| Members' shared data | 📐 | All tabs, items, history and the word list are shared by every member on purpose ([0006](../decisions/0006-shopping-list-data-model.md)). Any member can teach a word, which changes sorting for everyone. If data ever belongs to one member, check the owner on every request and test it |
| Server settings can't be changed from the web | 📐 | Passwords and keys only via CLI / env ([0005](../decisions/0005-admin-password.md)) |
| The last admin can't be removed | ✅ | security › *the last admin cannot be removed or demoted* |
| Business limits | 📐 (accepted risk G16) | Named lists capped at 20 per tab; history view shows the last 200 trips. No cap on items, categories, stores, tabs or words: accepted risk G16 |
| Spot unused accounts | ⚠️ G8 | No "last seen" |
| Access rules written down | 📐 | [SECURITY.md](../../SECURITY.md) "Model" table |

## 6. Cryptographic practices

| Item | Status | Evidence |
|---|---|---|
| Crypto only on the server | 📐 | `src/auth.js`, `src/linkcrypto.js` |
| Secure random numbers only | ✅ | `crypto.randomBytes` / `randomInt`; guardrails › *server code uses only safe building blocks…* forbids `Math.random` |
| Approved algorithms | 📐 | SHA-256 for 256-bit random tokens, scrypt (N=32768) for passwords, AES-256-GCM with random IV for stored links. guardrails forbids MD5/SHA-1 |
| Master key kept outside the database, private | ✅ | links › *the key file is created once, private, and reused* |
| Fail safely when decryption fails | ✅ | links › *with a different key, stored links cannot be read (and nothing crashes)*, *links without a stored copy are reported as not viewable* |
| Constant-time comparison | 📐 | `crypto.timingSafeEqual` in `verifyPassword()` |
| No secrets in the code | ✅ | guardrails › *no hard-coded secrets in source* |
| Key replacement plan | ⚠️ G9 | Not written down |

## 7. Error handling and logging

| Item | Status | Evidence |
|---|---|---|
| Errors don't reveal internals | ✅ | security › *errors do not leak internals* |
| Generic messages for unexpected errors | 📐 | 500 → `{"error":"internal error"}`, details only in the server log (`src/app.js`) |
| Bad input gives a clean 4xx, not a crash | ✅ | security › *broken URLs and cookies give a clean 400/401, never a server error* |
| Logs never contain tokens, passwords or cookies | ✅ | guardrails › *nothing logs tokens, passwords, cookies or request URLs*; events › *the log never contains tokens, links, cookies, passwords or names* |
| Log security events (logins, failures, rate limits, admin changes) | ✅ | events › *logins, failed logins and logouts are recorded*, *admin changes are recorded with who did it and to whom*, *rate-limit hits are recorded, and failed-login floods are capped*; [0010](../decisions/0010-security-log.md). Plain 401/403 answers are not logged (they happen on every expired session) |
| Protect logs from injection | 📐 | The log stores only ids, fixed words from the code and shortened addresses, never user text ([0010](../decisions/0010-security-log.md)) |
| Logs only on the server, not readable through the website | ✅ | events › *the log cannot be read over the web, not even by admins*, *the security-log command shows the log on the server, without secrets*; [0011](../decisions/0011-security-log-server-only.md) |
| Log kept long enough, but not forever | ✅ | events › *events older than 90 days are deleted automatically* |

## 8. Data protection

| Item | Status | Evidence |
|---|---|---|
| Least privilege (member vs admin) | ✅ | security › *every admin endpoint is forbidden for members and anonymous users* |
| API answers not cached | ✅ | links › *a member can see their own link again, and it still logs in* (checks `Cache-Control: no-store`) |
| Stored secrets encrypted | ✅ | links › *the database holds only a hash and ciphertext, never the token* |
| Source and data files not downloadable | ✅ | security › *static files cannot be escaped with path traversal* (includes `/data/app.db`) |
| No secrets in GET parameters | 📐 / ⚠️ G10 | Only the login link, by design; see 3 |
| Password manager friendly fields | 📐 | `autocomplete="username"` / `"current-password"` in `public/app.js` |
| Backups don't hold readable links | 📐 | Key kept apart from the database ([SECURITY.md](../../SECURITY.md)); backups kept 30 days ([HOSTING.md](../HOSTING.md)) |
| Delete data no longer needed | ✅ / ⚠️ G14 | Expired sessions are deleted; security log after 90 days (events › *events older than 90 days are deleted automatically*), with addresses shortened (events › *addresses are stored shortened*; logic › *truncateIp keeps only the network part of an address*). No written rule for the rest: G14 |
| No real personal data in the repo | 📐 | `.gitignore` excludes `data/` and `.env`; release skill scans for it |

## 9. Communication security

| Item | Status | Evidence |
|---|---|---|
| HTTPS for everything | 📐 | Done by the shared Caddy ([0004](../decisions/0004-shared-server-sub-path.md), [0007](../decisions/0007-caddy-in-its-own-repo.md)); checked in `server-caddy` |
| HSTS | 📐 | Sent when `BASE_URL` is https (`src/app.js`, not tested: G4) |
| App not reachable from the internet directly | 📐 | `expose`, not `ports`, in `docker-compose.yml`; only Caddy forwards to it. Internal network: G12 |
| Referer never leaks links | ✅ | security › *security headers are set*; smoke › "Referrer-Policy header" |
| Outgoing TLS checks kept on | N/A | The app makes no outgoing connections; guardrails forbids turning TLS checks off |

## 10. System configuration

| Item | Status | Evidence |
|---|---|---|
| Components up to date | 📐 | `FROM node:24.24.0-alpine`, newest Node 24 on 2026-12-21 (per the template's check); GitHub Actions tests on the newest Node 24. Node 24 is supported until April 2028 |
| Exact versions pinned | ✅ | guardrails › *Docker image runs as non-root on a pinned Node version* |
| No unneeded components | ✅ | guardrails › *zero npm dependencies*; `.dockerignore` leaves tests, docs and `.env` out of the image |
| Runs with least privilege | ✅ | guardrails › *Docker image runs as non-root…*; smoke › "runs as non-root", "app files are read-only"; `cap_drop: ALL`, `no-new-privileges` in `docker-compose.yml` |
| No directory listing | 📐 | Static files come from a fixed list (`STATIC` in `src/app.js`) |
| Only needed HTTP methods | 📐 | Unknown method on a known path → 405 (not tested: G4) |
| Security headers | ✅ | security › *security headers are set* (CSP, nosniff, X-Frame-Options, Referrer-Policy). Permissions-Policy, COOP, CORP set but not tested: G4 |
| No server version banners | 📐 | `node:http` sends no `Server` / `X-Powered-By` header |
| Separate dev and production settings | 📐 | All via env (`src/config.js`, `.env.example`) |
| Change control | 📐 | `CHANGELOG.md`, decision records, release skill, tests on GitHub Actions |
| CI pipeline hardened | 📐 / ⚠️ G13 | `permissions: contents: read`; actions pinned by tag only |

## 11. Database security

| Item | Status | Evidence |
|---|---|---|
| Parameterised queries everywhere | ✅ | security › *SQL injection attempts are treated as plain data*; guardrails › *SQL is never built from interpolated strings* |
| Database credentials | N/A | SQLite is a local file, no network login ([0003](../decisions/0003-sqlite-single-file.md)) |
| Least privilege on the database | 📐 | Only the non-root app user can write `/data` (smoke › "data folder is writable", "app files are read-only") |
| Unneeded features off | 📐 | `node:sqlite` doesn't load extensions unless asked; `foreign_keys` on |
| Schema changes controlled | 📐 | Append-only `MIGRATIONS` in `src/db.js` |
| Connections closed | 📐 | `db.close()` on shutdown (`src/server.js`) |

## 12. File management

| Item | Status | Evidence |
|---|---|---|
| File uploads | N/A | The app accepts no uploads. If you add them: check type and size, store outside `public/`, never use the user's file name as a path |
| No file paths from user input | ✅ | security › *static files cannot be escaped with path traversal*; backup paths come from the CLI only |
| Strict file permissions | ✅ | links › *the key file is created once, private, and reused*; read-only container (smoke › "app files are read-only") |

## 13. Memory management

| Item | Status | Evidence |
|---|---|---|
| Size limits on input | ✅ | security › *oversized and malformed bodies are rejected* (64 KB); field lengths: list › *input is validated* |
| Protection against resource exhaustion | 📐 | Request and header timeouts (`src/server.js`), rate-limiter memory capped (`src/auth.js`), security log capped at 50,000 rows. Item counts not capped (accepted risk G16) |
| Buffer overflows, freeing memory | N/A | JavaScript manages memory |

## 14. General coding practices

| Item | Status | Evidence |
|---|---|---|
| Tested building blocks instead of home-made ones | 📐 | Node built-ins only; the small router and rate limiter are covered by the tests above |
| No third-party code to trust | ✅ | guardrails › *zero npm dependencies*; [0001](../decisions/0001-zero-dependencies.md) |
| No shell commands | ✅ | guardrails › *server code uses only safe building blocks…* |
| No code from data | ✅ | guardrails › *no dynamic code execution (eval, new Function, string timers)* |
| Race conditions | 📐 | Multi-step changes (admin changes, re-sorting, Shopping done) run in one transaction (`tx()` in `src/db.js`); SQLite has one writer |
| Prototype pollution | 📐 | Body fields are read by name only; `JSON.parse` doesn't change prototypes |
| Works under a sub-path (no root URLs) | ✅ | basepath › *frontend uses only relative URLs (works under any sub-path)*; guardrails › *frontend uses no root-absolute URLs (works under a sub-path)* |
| Code review | 📐 | `/security-review` in the release skill, and this audit (every quarter and after auth or session changes) |
