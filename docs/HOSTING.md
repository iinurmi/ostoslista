# Hosting

Apps from this template run on one server, under one domain, each at its own path:

```
https://example.fi/cs-kalenteri  →  calendar app
https://example.fi/my-app        →  this app
```

One **Caddy** (the web server that handles HTTPS) receives every visit and forwards it to the right app by its path. It isn't part of this app: it's a small shared setup of its own, [server-caddy](https://github.com/iinurmi/server-caddy), in `/opt/caddy` on the server. The apps talk to it over a shared Docker network called `web`. Each app has its own folder in `/opt`, its own database and its own backups, plus one small **route file** in `/opt/caddy-apps`.

> In this app's folder the Docker service is called `server`, so commands say `docker compose exec server …`.

> **Commands:** *Server* means after you've logged in with `ssh root@YOUR-SERVER-IP`. Replace `my-app` with your app's short name (`APP_SLUG`) everywhere.

## A. One-time: the shared Caddy

Do this once per server. **If `/opt/caddy` already exists on the server, it's done: skip to B.**

You need a server with Docker and a domain that points to it. The [CS calendar's self-hosting guide](https://github.com/iinurmi/CS-team-availability-calendar/blob/main/docs/SELF-HOSTING.md), steps 1–4 and 7, walks through both. Then follow **"Set up"** in the [server-caddy README](https://github.com/iinurmi/server-caddy#set-up-once-per-server). In short:

```bash
docker network create web; mkdir -p /opt/caddy-apps
git clone https://github.com/iinurmi/server-caddy.git /opt/caddy && cd /opt/caddy && printf 'DOMAIN=example.fi\n' > .env && docker compose up -d
```

(`network create` says "already exists" if it was done before. That's fine.)

## B. Add this app to the server

1. **Download and configure.** On the server (use your repo's address and your own path):

   ```bash
   git clone https://github.com/YOUR-NAME/my-app.git /opt/my-app && cd /opt/my-app && printf 'BASE_URL=https://example.fi/my-app\nAPP_SLUG=my-app\n' > .env && mkdir -p data && chown 1000:1000 data && cat .env
   ```

   A **private** GitHub repo needs a login on the server. The easiest way is a read-only *deploy key*: ask Claude to walk you through it.

2. **Optional check** (12 automatic tests in a throwaway copy):

   ```bash
   cd /opt/my-app && bash scripts/docker-smoke-test.sh
   ```

3. **Start the app:**

   ```bash
   cd /opt/my-app && docker compose up -d --build && sleep 20 && docker compose ps
   ```

   `server` should be running and, after ~30 seconds, `healthy`.

4. **Tell Caddy about it.** This creates the route file and reloads Caddy (no downtime for the other apps):

   ```bash
   printf 'handle /my-app* {\n\treverse_proxy my-app:3000\n}\n' > /opt/caddy-apps/my-app.caddy && cd /opt/caddy && docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile
   ```

   Open `https://example.fi/my-app`. You should see the login screen.

5. **Create your admin login:**

   ```bash
   cd /opt/my-app && docker compose exec server node --disable-warning=ExperimentalWarning src/cli.js create-admin "YourName"
   ```

   It prints your personal login link. Save it in your password manager, open it on your phone, and choose **Share → Add to Home Screen**. Then in the app, go to **Admin → Members** to add the other people. Send each person their link privately.

6. **Turn on daily backups** (04:15, keeps 30 days):

   ```bash
   printf '15 4 * * * root cd /opt/my-app && docker compose exec -T server node --disable-warning=ExperimentalWarning src/cli.js backup && find data/backups -name "*.db" -mtime +30 -delete\n' > /etc/cron.d/my-app-backup && cat /etc/cron.d/my-app-backup
   ```

## Updating

Always back up first. On the server:

```bash
cd /opt/my-app && docker compose exec -T server node --disable-warning=ExperimentalWarning src/cli.js backup && git pull && docker compose up -d --build
```

Logins and data are kept. Database changes run automatically. Check `CHANGELOG.md` for steps marked **⚠️ Deploy**.

## Reading the security log

The app records logins, failed logins, blocked attempts and admin changes (no passwords or links, addresses shortened, kept 90 days). It isn't shown in the app: only you can read it, here on the server. Last 7 days:

```bash
cd /opt/my-app && docker compose exec -T server node --disable-warning=ExperimentalWarning src/cli.js security-log
```

Add `--days 30` for a longer period (up to 90), or `--failures` to see only failed and blocked attempts. Lines starting with `!` are failures. Things worth a closer look: many failures in a row, a login from a network you don't recognise, or a "Viewed login link" / "Made a new login link" you didn't do.

## Restoring a backup

```bash
cd /opt/my-app && ls -t data/backups | head -3
docker compose stop server
rm -f data/app.db-wal data/app.db-shm
cp data/backups/BACKUP-FILE-NAME.db data/app.db
docker compose start server
```

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| `docker compose up` says `set APP_SLUG in .env` | `.env` is missing or incomplete | Redo step B1 |
| `network web declared as external, but could not be found` | Part A not done on this server | Part A |
| The address shows **another app** (e.g. the calendar's login) or a 404 | Caddy has no route for this app yet | Step B4; check the path in the `.caddy` file matches `BASE_URL` |
| `502 Bad Gateway` | Caddy can't reach the app | `docker compose ps` in `/opt/my-app` (is it running?), and check that `APP_SLUG` in `.env` matches the name in the `.caddy` file |
| Old login link doesn't work | A **New link** was made, or `BASE_URL` changed | Admin → **Show link**, or run `create-admin "YourName"` again |
| Something else | | `docker compose logs server --tail 50` shows what the app is doing |

## A server of its own

To run this app alone on its own server, do part A there too (the shared Caddy works fine with just one app), then part B. To give the app the whole domain instead of a path, set `BASE_URL` without a path and use `handle {` instead of `handle /my-app* {` in its route file.
