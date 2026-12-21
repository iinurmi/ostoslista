# Security

## Model

| Who | How they authenticate | What they can do |
|---|---|---|
| Anonymous | – | Nothing except the login page and `/healthz` |
| Member | Personal link → session cookie | Use the app (in the example: read and change the shared list), change their own name, see their own link |
| Admin | Personal link, **or** name + password (optional) → session cookie | Everything: members, links, settings |

## Protections in place

- Login links and session ids are 256-bit random values. Logins are checked against SHA-256 **hashes**, and session ids are stored only as hashes.
- **Login links can be shown again** to their owner and to admins. For this the token is also stored **encrypted** (AES-256-GCM) with a key kept **outside the database**: `LINK_KEY` (env), or else `data/link.key`, created automatically and readable only by the app user. A copy of the database or its backups alone reveals no links.
- Session cookie: `HttpOnly`, `SameSite=Lax`, `Secure` over HTTPS, and `Path=<the app's path>`, so it isn't sent to other apps on the same domain. It lasts 1 year. Deactivating a member, or an admin making a **New link** for them, logs out every device.
- CSRF: state changes must be `application/json` and same-origin (`Origin` checked).
- Rate limits on login links (per address) and admin passwords (5 per 15 min per address, 30 per hour in total).
- **Admin passwords** (optional): only for admins, only set on the server (`cli.js set-password`), min 16 characters with common words rejected, stored as salted **scrypt** hashes. Every failure gives the same error and takes the same time. Demoting an admin removes their password.
- Strict Content-Security-Policy (no inline scripts), `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: no-referrer` (so login links don't leak), HSTS over HTTPS.
- All SQL uses prepared statements. All user text goes into the page with `textContent` (no HTML injection). Input sizes are limited (64 KB body max).
- Static files are served from a fixed whitelist (no path traversal).
- The last admin can't be removed.
- A **security log** records logins, failed logins, blocked attempts and admin changes. No secrets are stored, addresses are shortened, and entries are deleted after 90 days ([decision 0010](docs/decisions/0010-security-log.md)). It can only be read on the server with `cli.js security-log`, not in the app ([decision 0011](docs/decisions/0011-security-log-server-only.md); see `docs/HOSTING.md`).
- The Docker container runs as a non-root user with a read-only filesystem and no Linux capabilities. It doesn't open ports on the server; only the shared Caddy can reach it.
- Zero npm dependencies, so there is no supply chain to compromise.

These are covered by automated tests in `test/` (`npm test`), which also run on GitHub Actions on every push. [docs/security/owasp-checklist.md](docs/security/owasp-checklist.md) maps them to the OWASP secure coding practices and lists the open gaps; say "security audit" to Claude to re-check it.

## Sharing a domain with other apps

Apps under one domain (`example.fi/app-a`, `example.fi/app-b`) are the same "origin" for the browser. Cookies are limited by path, but a security bug in one app could still be used against the others. That's fine when all of them are your own apps built from this template. Don't put untrusted content on the same domain; use a subdomain for it.

## Operating it safely

- Send login links **privately**. Treat them like passwords.
- For admin passwords, use `--generate` and keep the result in a password manager.
- Never commit `.env` or `data/` (both are in `.gitignore`). Keep `data/link.key` on the server, not next to off-server backups.
- Keep the server updated (`apt upgrade`), and allow only ports 22, 80 and 443 in the firewall.

## Reporting a problem

Please open a private security advisory on GitHub (Security → Report a vulnerability) instead of a public issue.
