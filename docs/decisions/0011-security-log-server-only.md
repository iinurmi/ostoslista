# 0011. The security log is read only on the server

Date: 2026-12-21 · Status: Accepted (amends 0010; from the template's 0009)

## Context
[Decision 0010](0010-security-log.md) added a security log and showed it to every admin under **Admin → Security log** (released in v0.7.0). But the log is for the developer who runs the server, not for the app's admins. It shows who logged in when and from which network, which other admins don't need to see. A page in the app is also one more thing on the website that could be attacked.

## Decision
- The app keeps **recording** events exactly as in 0010 (same events, no secrets, shortened addresses, deleted after 90 days).
- The **view is removed from the app**: no "Security log" on the Admin screen and no `/api/admin/events` endpoint. Nobody can read the log through the website, admins included.
- The log is read **on the server** with a command, the same way backups and admin passwords work ([0005](0005-admin-password.md)):

  ```bash
  cd /opt/my-app && docker compose exec -T server node --disable-warning=ExperimentalWarning src/cli.js security-log
  ```

  Options: `--days N` (1–90, default 7) and `--failures` (only failed or blocked attempts). Locally: `npm run security-log`.

## Consequences
- Only someone with access to the server (SSH) can read the log. That's the developer, which is the point.
- Reading it takes a terminal on the server; there's no notification of suspicious logins. If that's needed later, add an alert rather than a web page.
- The Admin → Security log section that shipped in v0.7.0 disappears with the next release. Admins lose a view they had for a few days; the recorded history stays in the database and is readable with the command.
