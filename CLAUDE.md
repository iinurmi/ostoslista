# Project guide for Claude

<!-- TEMPLATE: after copying, replace this first paragraph with what the app is for. -->
A small, private, mobile-first web app for a few people, built from the **small-app-template** (which grew out of the CS Team Calendar). Self-hosted on a Hetzner server with Docker, next to other apps on the same domain. The maintainer is not a full-time developer, so explain changes in plain language and keep steps safe and click-by-click.

## Stack (see docs/decisions/ for why)
- Node.js 22, **zero npm dependencies**: `node:http`, `node:sqlite`, `node:test`. Don't add packages without a new decision record.
- `src/app.js` has routes, auth and authorization. `src/logic.js` has pure validation and helper functions. `src/db.js` has the schema and migrations. `src/cli.js` has admin commands. `src/auth.js` and `src/linkcrypto.js` are the login machinery: change them only with care and tests.
- `public/` is plain JS and CSS, with no build step. Put user data into the DOM only via `textContent` or the `h()` helper (never `innerHTML`). The CSP forbids inline scripts and styles.
- The app runs under a sub-path (`BASE_URL=https://example.fi/my-app`). In the frontend, never use root-absolute URLs (`"/..."`): use relative links, and send API calls through `api()` / `appUrl()`.
- Don't use `window.confirm()`, because in-app browsers block it. Use `confirmButton()` in `public/app.js`.
- The shopping list: tables in migration v2 of `src/db.js`, starter data (Prisma order, word list) in `src/seed.js`, word matching (`categorize`, `parseItemInput`, `groupItems`) in `src/logic.js`, routes in `src/app.js`, tests in `test/list.test.js` and `test/logic.test.js`. Plan and decisions: `docs/PLAN.md`.

## Commands
- `npm run dev`: local server with auto-reload, at http://localhost:3100
- `npm test`: security and logic tests (must pass before every commit)
- `npm run docker:test`: builds and checks the production image (needs Docker Desktop)
- `npm run create-admin -- "Name"` / `npm run set-password -- "Name" --generate` / `npm run seed-demo` / `npm run backup` / `npm run security-log -- --days 30` (the security log is only readable on the server, never in the web app: decision 0011)

## Workflow for every change
1. Make the change. Keep the UI usable at phone width (375px).
2. **Tests:**
   - A new or changed API endpoint needs a test covering anonymous (401), member (403 where relevant) and admin access. Admin endpoints go in the list in `test/security.test.js`.
   - Logic changes need tests in `test/logic.test.js`.
3. Run `npm test`. For UI changes, also check in the browser at mobile size.
4. **Add a line to `CHANGELOG.md` under Unreleased**, in plain language. Mark anything needed at deploy time with **⚠️ Deploy:**.
5. If the change is hard to reverse or changes a past choice (auth, database, hosting, data model), **add a decision record** in `docs/decisions/`.
6. Commit only when the user asks.

When the user wants to publish a version or update the server, use the **release** skill (`.claude/skills/release/`). For a security check, use the **security-audit** skill (`.claude/skills/security-audit/`, checklist in `docs/security/owasp-checklist.md`). If `test/guardrails.test.js` fails, fix the code; add an allowlist entry only for a real, explained exception.

**After every push to GitHub:** remind the user that the live server is not updated yet, and give the update command from `docs/HOSTING.md` ("Updating"). Skip the reminder only for pushes that change nothing the server runs (docs, tests), and say so.

## Rules that must not break
- Only logged-in members can see or change data. Admin-only things check `requireAdmin`.
- Admin passwords can only be set from the server CLI (never via the web API or `.env`), only for admins, and are stored as scrypt hashes.
- Session ids are stored only as hashes. Login link tokens are stored as a hash (for login) **and** AES-GCM encrypted with a key outside the database (`src/linkcrypto.js`), so they can be shown again to their owner and admins only. Never log tokens or passwords.
- Database changes go into a **new** migration at the end of `MIGRATIONS` in `src/db.js`. Never edit an old one.
- Never commit `data/`, `.env` or real personal data. The repo may be public.
- The app must keep working under a sub-path, and must not use the server's ports 80/443 itself: the shared Caddy does that (see `docs/HOSTING.md`).
