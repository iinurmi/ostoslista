---
name: security-audit
description: Run a full security audit of this app against the OWASP Secure Coding Practices checklist. Runs the tests, re-checks every item in docs/security/owasp-checklist.md against the current code, greps for risky patterns, checks the Dockerfile and (optionally) a live site's headers, then writes a dated report to docs/security/audits/ listing gaps and proposed fixes. Never fixes anything without the user's approval. Use when the user says "security audit", "OWASP check", "check security", "audit the app" or "is the app secure".
---

# Security audit (OWASP)

The maintainer is not a full-time developer. Explain findings in plain words: what could go wrong, how likely, and what the fix would take. No jargon without a one-line explanation.

**Ground rules**
- This is a **read-and-report** job. Don't change app code, tests, config or the Dockerfile. The only files you write are the checklist (`docs/security/owasp-checklist.md`) and the new report (`docs/security/audits/YYYY-MM-DD.md`).
- Fixes come **after** the user picks them, one by one, in chat. Each fix then follows the normal workflow in `CLAUDE.md` (tests, CHANGELOG, decision record if needed).
- Server hardening (Caddy, firewall, SSH, OS updates) is out of scope: note anything you see and point to the `server-caddy` repo.
- Don't read `.env`, `data/` or key files. Never print tokens, passwords or login links in the report.
- Don't commit. Say the files are ready and let the user decide.

When to run it: **every quarter**, and after any change to login, sessions, cookies or `src/auth.js` / `src/linkcrypto.js`. The release skill runs a quicker version on every release.

## 1. Run the tests
- `npm test`. Every test must pass. If one fails, put it at the top of the report as the first finding and say the audit results below are less reliable until it's fixed.
- Note the totals (tests, pass, fail). `test/guardrails.test.js` is the pattern checker; if it fails, its message says what it found and where.

## 2. Grep for risky patterns
The guardrails test covers these, but grep anyway: it catches cases its regexes miss (other files, new folders, unusual spelling). Read each hit and decide whether it is really a problem.

```bash
grep -rnE "innerHTML|outerHTML|insertAdjacentHTML|document\.write|srcdoc" public src
grep -rnE "\beval\(|new Function|set(Timeout|Interval)\(\s*['\"\`]" public src
grep -rnE "(href|src|action)=[\"']/[^/]|fetch\(\s*['\"\`]/|location(\.href)?\s*=\s*['\"\`]/|location\.origin" public
grep -rnE "console\.(log|info|warn|error|debug)" src
grep -rnE "Math\.random|child_process|rejectUnauthorized|Access-Control-Allow|md5|sha1" src
grep -rnE "(prepare|exec|q)\(\s*\`[^\`]*\\\$\{" src
```

- For every `console.*` hit, read the surrounding lines: nothing near a token, password, cookie, session id, login link or `req.url` may be logged.
- Also check `public/index.html` for inline `<script>` or `style=` (the CSP forbids them) and `.github/workflows/` for new permissions.
- If a legitimate use needs an exception, propose an `ALLOW` entry for `test/guardrails.test.js` with a reason. Don't add it yourself.

## 3. Check the Dockerfile and runtime
- `FROM` is an exact version (`node:X.Y.Z-alpine`) and the image ends with a non-root `USER`.
- Is that Node version current? Compare with the newest release of the same major line at <https://nodejs.org/dist/index.json> (if you can't reach it, say so and ask the user to check <https://nodejs.org/en/about/previous-releases>). Report: how far behind, whether newer releases were security releases, and the end-of-life date of the major line. Propose moving to the current LTS when the line ends within 6 months.
- Same check for the Node version in `.github/workflows/test.yml` and `package.json` `engines`.
- `docker-compose.yml` still has `read_only`, `cap_drop: [ALL]`, `no-new-privileges` and `expose` (not `ports`).
- If Docker is running, `npm run docker:test` proves the non-root and read-only checks; otherwise say the GitHub **docker** job does it.

## 4. Walk the checklist
Open `docs/security/owasp-checklist.md` and go through **every row** of every section against the current code:
- ✅ rows: the named test must still exist with that exact name (`grep -n "test('NAME'" test/*.test.js`) and still test what the row claims. If a test was renamed, update the name; if it was removed or weakened, change the row to ⚠️.
- 📐 rows: open the linked code or decision record and check it still does what the row says.
- ⚠️ rows: is the gap still there? If it was fixed, change the row to ✅ (with the new test) or 📐, and remove it from the "Open gaps" table.
- New code since the last audit (`git log --since=<last audit date> --stat`): new endpoints, tables, uploads, outgoing calls or settings may need new rows. Every new endpoint must be in `test/security.test.js` (CLAUDE.md rule).
- New gaps get the next free number (G15, G16, …). Never reuse a number of a closed gap.
- Update the "Last checked" date and link at the top.

Quick probes that are worth repeating (use the test helper, an in-memory database, nothing on disk):

```bash
cat > "$TMPDIR/probe.mjs" <<'EOF'
import { startTestServer } from '<repo>/test/helpers.js';
const t = await startTestServer();
const c = await t.login(t.addMember('A'));
console.log('bad % in path', (await t.req('PATCH', '/api/items/%E0%A4%A', { cookie: c, body: { done: true } })).status);
console.log('bad % in cookie', (await t.req('GET', '/api/me', { cookie: 'app_session=%E0%A4%A' })).status);
console.log('POST without Origin', (await t.req('POST', '/api/items', { cookie: c, body: { text: 'x' } })).status);
await t.close();
EOF
node --disable-warning=ExperimentalWarning "$TMPDIR/probe.mjs"
```
(replace `<repo>` with the absolute path of this repo).

## 5. Optional: check the live site
Only if the user gives a URL in chat. Read-only, one or two requests, no login:

```bash
curl -sSI "https://example.fi/my-app/" | grep -iE "^(content-security-policy|strict-transport-security|x-frame-options|x-content-type-options|referrer-policy|permissions-policy|cross-origin-opener-policy|server|x-powered-by):"
curl -s -o /dev/null -w "%{http_code}\n" "https://example.fi/my-app/api/me"
curl -s -o /dev/null -w "%{http_code} %{redirect_url}\n" "http://example.fi/my-app/"
```
Expect: all security headers present, HSTS present, `/api/me` gives 401, plain `http://` redirects to `https://`. A `Server: Caddy` header is harmless but can be removed in `server-caddy`. Never send cookies, tokens or login links to the live site.

## 6. Write the report
Create `docs/security/audits/YYYY-MM-DD.md` (today's date; add `-2` if one exists already):

```markdown
# Security audit YYYY-MM-DD

Scope: app code, Docker image, repo (version X.Y.Z, commit abc1234). Live site: <URL or "not checked">.
Checklist: [owasp-checklist.md](../owasp-checklist.md)

## Summary
Two or three plain sentences: overall state, the most important gap, what changed since the last audit.

| Tests | Guardrails | ✅ | 📐 | ⚠️ open | N/A |
|---|---|---|---|---|---|

## Gaps and proposed fixes
One section per open gap, most important first:
### G1 · short title · Risk: Medium
- **What:** what is missing, in plain words.
- **Why it matters:** what an attacker or accident could do.
- **Proposed fix:** concrete change (files, rough size), plus the test that would prove it.
- **Effort:** small / medium / large.

## Closed since last audit
## Changed rows
## Checks run
Commands, probe results, Docker and Node version findings, live header results.
```

## 7. Report back in chat
- Short summary: test results, number of open gaps, the top 3 in plain words.
- Link the report and the checklist.
- Ask which gaps to fix, if any. Don't start fixing until the user picks.
