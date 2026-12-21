# 0010. Security log in the database, kept 90 days, with shortened addresses

Date: 2026-12-15 · Status: Accepted

## Context
The first security audit (gap G1) found that nothing recorded logins, failed logins or admin changes. If a login link leaked and someone used it, there was no way to see when, or what they did. We wanted the simplest option that survives app updates and fits the zero-dependency rule ([0001](0001-zero-dependencies.md)).

## Decision
- **Where:** a new `events` table in the app's SQLite database (migration v4), not lines on stdout. `docker compose up -d --build` replaces the container on every update, and Docker then drops that container's stdout log, so stdout would lose the history exactly when it matters. The table is also in the daily backups, needs no log rotation, and admins can read it in the app (**Admin → Security log**, `GET /api/admin/events`, admins only).
- **What:** time, event type, who did it (`actor_id`), to whom (`target_id`), shortened address, and a short `detail` made of fixed words from the code (for example `role=admin` or `active=false`). Events: link and password logins (success and failure), rate-limit hits, logout, own name and link changes, and admin actions (add, change, deactivate, delete members, role changes, view or rotate links, settings). In the shopping list also deleting a category, store or tab, because those take items, words or history with them; everyday list edits and word-list changes are not logged (content, not security).
- **Never stored:** tokens, login links, cookies, session ids, passwords, or anything typed by a user (no names: they are looked up when the log is shown, so a deleted member shows only as `#id`). The tests check the raw table for this.
- **Addresses (GDPR):** addresses are personal data, so only the network part is kept: the first three parts of an IPv4 address (`203.0.113.77` → `203.0.113.0`) and the first three groups of an IPv6 address. That's enough to tell "same home network or not", but not to point at one device.
- **How long:** **90 days**, then deleted automatically (checked at most once an hour when an event is written). Long enough to notice a quarter-old leak at the quarterly audit; short enough not to pile up personal data. There's also a hard cap of 50,000 rows.
- **Floods:** events from people who aren't logged in (failed logins, rate-limit hits) are capped at 30 a minute in total, so someone hammering the login can't fill the disk. Events beyond that are dropped; the rate limiter still blocks them.
- If writing an event fails, the login or change still goes through, and only a short message goes to the server log.

## Consequences
- Admins can see who used the app and spot strange logins (many failures, an unknown network, a link viewed by someone unexpected).
- Backups now contain the log too, so it shares the backups' 30-day retention after deletion from the app.
- The log is not tamper-proof: someone with access to the server or the database file could edit it. That's acceptable for a small app; the server itself is protected in `server-caddy`.
- Revisit if we need alerts (e.g. e-mail on many failures) or longer retention.
