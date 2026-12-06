# 0002. Personal secret links instead of passwords

Date: 2026-12-01 · Status: Accepted (inherited from the CS Team Calendar)

## Context
The users are a handful of people who know each other, mostly on phones. Passwords get forgotten, reused or need a reset flow, which also needs email.

## Decision
- Each member gets a personal link with a 256-bit random token (`/l/<token>`). Opening it starts a session that lasts a year. "Add to Home Screen" makes it feel like an app.
- The token is stored as a SHA-256 hash (to check logins) and AES-GCM encrypted with a key outside the database, so the owner and admins can show the link again.
- Admins create members and send links privately. **New link** replaces a lost or leaked link and logs that member out everywhere.

## Consequences
- No passwords, no email, no reset flow.
- A link works like a password: anyone who gets it can log in. Send links privately.
- Changing `BASE_URL` breaks every link; choose it before inviting anyone.
