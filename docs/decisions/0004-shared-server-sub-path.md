# 0004. Several apps on one domain, each under a path, behind one Caddy

Date: 2026-12-06 · Status: Accepted (amended by [0007](0007-caddy-in-its-own-repo.md): Caddy now lives in its own repo)

## Context
The CS calendar already runs on a Hetzner server at `https://<domain>/cs-kalenteri`, with its own Caddy taking ports 80 and 443. New apps should live on the same server and domain (e.g. `/ostoslista`) without a second server or domain. Only one program can use ports 80/443.

## Decision
- One Caddy serves the domain. It lives in the calendar's setup, reads extra routes from `/opt/caddy-apps/*.caddy`, and sends everything else to the calendar.
- Each app from the template has **no Caddy of its own**. It joins a shared Docker network `web` under a unique name (`APP_SLUG`) and gets one route file: `handle /<path>* { reverse_proxy <APP_SLUG>:3000 }`.
- The app's Docker service is named `server`, not `app`, so it doesn't clash with the calendar's `app` on the shared network.
- The app itself handles the path (from `BASE_URL`) exactly as the calendar does: relative URLs in the frontend, cookies limited to the path, `/healthz` at the root.

## Consequences
- Adding an app is a clone, a `.env`, `docker compose up` and one small route file. No new certificates are needed.
- All apps share the browser origin. Fine for our own trusted apps; untrusted content needs its own subdomain (see SECURITY.md).
- Caddy is tied to the calendar's folder. If the calendar is ever removed, move Caddy into its own folder (`/opt/caddy`) first.
