# Plan: give Caddy its own home (not inside the calendar)

Status: **done on the server 2026-12-12**; only the cleanup is left (reminder set for 2026-12-19).

## Why

Caddy (the part that handles HTTPS and sends visitors to the right app) used to live inside the calendar (`/opt/calendar`). Updating or removing the calendar also affected Ostoslista, and web-routing changes had to be made in the calendar repo. Now Caddy is its own small repo, and the calendar and Ostoslista are both just apps behind it.

```
Before                                   After
/opt/calendar   ── app + caddy (80/443)  /opt/caddy      ── caddy only (80/443)   ← github.com/iinurmi/server-caddy
/opt/ostoslista ── server                /opt/calendar   ── app    (route: calendar.caddy, everything else)
                                         /opt/ostoslista ── server (route: ostoslista.caddy, as before)
```

Visitors see no difference. Login links, data and addresses stay the same.

## Checklist

- [x] New repo **server-caddy**: `Caddyfile`, `docker-compose.yml`, `.env.example`, README with set-up, add/remove an app, update, the one-time move, and troubleshooting.
- [x] Calendar **v0.13.0**: no `caddy` service; the app joins `web` as `calendar`; `deploy/Caddyfile` removed; `SELF-HOSTING.md` sets up server-caddy in step 8; decision 0015 (replaces 0012).
- [x] Ostoslista and the app template: `docs/HOSTING.md` part A points to server-caddy; reload runs in `/opt/caddy`; decision 0007 (template: 0006).
- [x] Push all four repos to GitHub (server-caddy as a new **public** repo, so others can use the calendar too).
- [x] Wait for the calendar's GitHub Actions (test + docker) to turn green.
- [x] **On the server:** follow ["Moving from the built-in Caddy"](https://github.com/iinurmi/CS-team-availability-calendar/blob/main/docs/SELF-HOSTING.md#moving-from-the-built-in-caddy-v012-or-older) in the calendar's self-hosting guide. About 30 s of downtime, keeps the certificates, can be undone (back to calendar v0.12.0).
- [ ] A week later: remove the old certificate volumes (step 4 there).

## From then on

- **Add an app:** route file in `/opt/caddy-apps`, then `cd /opt/caddy && docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile`.
- **Update the calendar or Ostoslista:** as before. Neither touches Caddy any more.
- **Update Caddy itself:** `cd /opt/caddy && git pull && docker compose up -d`.
