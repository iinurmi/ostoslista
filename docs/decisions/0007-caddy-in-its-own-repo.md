# 0007. The shared Caddy lives in its own repo (server-caddy)

Date: 2026-12-12 · Status: Accepted (amends 0004)

## Context
Decision 0004 put the one shared Caddy inside the CS calendar's setup (`/opt/calendar`). That made this app depend on the calendar: a calendar update restarted this app's HTTPS, removing the calendar would have removed it, and web-routing changes had to be made in the calendar repo. 0004 already said to move Caddy to `/opt/caddy` if that became a problem.

## Decision
- Caddy is its own small public repo, [server-caddy](https://github.com/iinurmi/server-caddy), cloned to `/opt/caddy`. It owns ports 80/443 and imports `/opt/caddy-apps/*.caddy`. It has no app names in it.
- Every app, the calendar included, is just an app behind it: on the `web` network under a unique name, with one route file in `/opt/caddy-apps`. The calendar's route file is the catch-all for the domain (calendar v0.13.0, its decision 0015).
- The rest of 0004 is unchanged: one domain, one path per app, this app handles its own path, service named `server`.

## Consequences
- This app's docs (`docs/HOSTING.md` part A) point to server-caddy instead of the calendar repo. Adding this app is a route file plus `docker compose exec caddy caddy reload` in `/opt/caddy`.
- Someone running only this app (or only the calendar) needs two repos on the server: the app and server-caddy. That's one extra `git clone`, and it's the same setup however many apps there are.
- If server-caddy is down, every app on the domain is down, as before.
- Same-origin risk from 0004 is unchanged.
