# Plan: give Caddy its own home (not inside the calendar)

Status: **saved for later** (written 2026-12-06). Nothing has been changed yet, in any repo or on the server. To start: open this file in Claude Code and say "do the Caddy move plan". Replace `example.fi` with the real domain.

## Why

Today Caddy (the part that handles HTTPS and sends visitors to the right app) lives inside the calendar (`/opt/calendar`). So:
- updating or removing the calendar also restarts or removes Ostoslista's front door, and
- adding a web route means changing the calendar repo.

After the move, Caddy is a small setup of its own in `/opt/caddy`. The calendar and Ostoslista are both "just apps" behind it, each with one route file in `/opt/caddy-apps`.

```
Before                                   After
/opt/calendar  ── app + caddy (80/443)   /opt/caddy     ── caddy only (80/443)
/opt/ostoslista ── server                /opt/calendar  ── app   (route: calendar.caddy, catch-all)
                                         /opt/ostoslista ── server (route: ostoslista.caddy, as today)
```

Visitors see no difference. Login links, data and addresses stay the same.

## What changes in the code

**1. New: the shared Caddy setup** (3 small files: `docker-compose.yml`, `Caddyfile`, `.env.example`, plus a short README)
- `Caddyfile`: serves `{$DOMAIN}`, gzip, imports `/etc/caddy/apps/*.caddy`. No app names in it.
- `docker-compose.yml`: one `caddy` service, ports 80/443, on the `web` network, certificates in a volume named `shared_caddy_data`.
- `.env` on the server: `DOMAIN=example.fi` (moves here from the calendar's `.env`).
- Where these files live: **your choice, see the question at the end.**

**2. Calendar repo → release v0.9.0** (via its release skill; I ask before pushing)
- `docker-compose.yml`: remove the `caddy` service and its volumes; `app` joins the `web` network with the name `calendar`.
- Remove `deploy/Caddyfile` (it moves to the new setup).
- `docs/SELF-HOSTING.md`: new step "set up the shared Caddy (once)", route file for the calendar, reload command.
- `.env.example`: `DOMAIN` moves to the Caddy setup.
- Decision record `0013`, and CHANGELOG with **⚠️ Deploy** pointing to the switch steps below.

**3. Ostoslista and the app template**
- `docs/HOSTING.md` part A becomes "set up the shared Caddy (once)"; the reload command becomes `cd /opt/caddy && docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile`.
- Comments in `docker-compose.yml` / `deploy/caddy-snippet.caddy` stop mentioning "the calendar's Caddy".
- New decision record in each. CHANGELOG line (docs only, nothing to deploy for Ostoslista itself).

Ostoslista's own containers don't change at all.

## What you do on the server (later, on a calm day)

Log in with `ssh root@YOUR-SERVER-IP`. Each block is one copy-paste.

### Step 1. Preparation (no downtime, can be done any time before)

1. Check the names of today's certificate volumes:

   ```bash
   docker volume ls | grep caddy
   ```

   Expected: `calendar_caddy_data` and `calendar_caddy_config`. If the names differ, stop and tell Claude.

2. Download the Caddy setup, set the domain, and download the Caddy image:

   ```bash
   git clone https://github.com/iinurmi/REPO.git /opt/caddy && cd /opt/caddy && printf 'DOMAIN=example.fi\n' > .env && docker compose pull
   ```

3. Copy the HTTPS certificates to the new Caddy (the old copy stays, for rollback):

   ```bash
   docker volume create shared_caddy_data && docker run --rm -v calendar_caddy_data:/from:ro -v shared_caddy_data:/to alpine cp -a /from/. /to/ && docker run --rm -v shared_caddy_data:/d alpine find /d -name "*.crt"
   ```

   You should see a `.crt` file with `example.fi` in its path. That means no new certificate is needed.

### Step 2. The switch (about 20–30 seconds of downtime)

One command: backs up the calendar, gets v0.9.0, builds it while the old one still runs, writes the calendar's route file, then swaps the old Caddy for the new one.

```bash
cd /opt/calendar && docker compose exec -T app node --disable-warning=ExperimentalWarning src/cli.js backup && git pull && docker compose build && printf 'handle {\n\treverse_proxy calendar:3000\n}\n' > /opt/caddy-apps/calendar.caddy && docker compose up -d --remove-orphans && cd /opt/caddy && docker compose up -d && sleep 10 && docker compose ps && docker compose logs --tail 20
```

If any part fails, the rest doesn't run. If it stops before the last part, the old setup is still running: just run `rm /opt/caddy-apps/calendar.caddy` and tell Claude what it printed.

### Step 3. Check

- On your phone: open the calendar and Ostoslista. Both should show their normal screen, with the padlock (HTTPS).
- The log from step 2 should not contain `error`. A warning about OCSP stapling is harmless.

### Rollback (if something is wrong after step 2)

Puts back the calendar v0.8.0 with its own Caddy and the old certificates (about 1 minute):

```bash
cd /opt/caddy && docker compose down && rm -f /opt/caddy-apps/calendar.caddy && cd /opt/calendar && git checkout v0.8.0 && docker compose up -d --build --remove-orphans
```

Afterwards the calendar folder is "parked" on v0.8.0. Before the next normal update, run `cd /opt/calendar && git checkout main`.

### Step 4. Cleanup (a week later, when all is fine)

```bash
docker volume rm calendar_caddy_data calendar_caddy_config
```

## From then on

- **Add an app:** route file in `/opt/caddy-apps`, then `cd /opt/caddy && docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile` (no downtime).
- **Update the calendar or Ostoslista:** as before. Neither touches Caddy any more.
- **Update Caddy itself:** `cd /opt/caddy && git pull && docker compose up -d` (a few seconds of downtime for all apps).

## Open question

Where should the 4 Caddy files live?
- **A. Own small GitHub repo (recommended)**, e.g. `iinurmi/server-caddy`, cloned to `/opt/caddy`. Changes are tracked and the server updates with `git pull`, like the apps. You create the empty repo on github.com (or let Claude do it with your OK).
- **B. A folder in the app template** (`deploy/shared-caddy/`). No new repo, but the server copy is made with a copy-paste command and isn't tracked by git there, so later changes are copied by hand.
