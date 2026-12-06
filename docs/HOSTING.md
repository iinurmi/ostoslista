# Hosting

Apps from this template run on one server, under one domain, each at its own path:

```
https://example.fi/cs-kalenteri  →  calendar app
https://example.fi/my-app        →  this app
```

One **Caddy** (the web server that handles HTTPS) receives every visit and forwards it to the right app by its path. The apps talk to Caddy over a shared Docker network called `web`. Each app has its own folder in `/opt`, its own database and its own backups.

> In this app's folder the Docker service is called `server` (not `app` as in the calendar), so commands say `docker compose exec server …`.

> **Commands:** *Server* means after you've logged in with `ssh root@YOUR-SERVER-IP`. Replace `my-app` with your app's short name (`APP_SLUG`) everywhere.

## A. One-time: let the shared Caddy serve more than one app

Do this once per server. If another app from this template already runs there, it's done; skip to B.

On the CS calendar server, Caddy belongs to the calendar (`/opt/calendar`). It needs three small changes, made **in the calendar repo** (ask Claude in the calendar project to make them and release a new version):

1. `deploy/Caddyfile` loads extra app routes from a folder, and sends everything else to the calendar:

   ```
   {$DOMAIN} {
   	encode gzip
   	import /etc/caddy/apps/*.caddy
   	handle {
   		reverse_proxy app:3000
   	}
   }
   ```

2. `docker-compose.yml`: the `caddy` service joins the shared network and mounts the folder:

   ```yaml
   caddy:
     # ...as before, plus:
     volumes:
       - /opt/caddy-apps:/etc/caddy/apps:ro
     networks: [default, web]

   networks:
     web:
       external: true
   ```

3. Then on the server, create the network and the folder, back up, and update the calendar:

   ```bash
   docker network create web; mkdir -p /opt/caddy-apps && cd /opt/calendar && docker compose exec -T app node --disable-warning=ExperimentalWarning src/cli.js backup && git pull && docker compose up -d --build
   ```

   (`network create` says "already exists" if it was done before. That's fine.)

The calendar works exactly as before. Check it on your phone.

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

4. **Tell Caddy about it.** This creates the route file and reloads Caddy (no downtime for the calendar):

   ```bash
   printf 'handle /my-app* {\n\treverse_proxy my-app:3000\n}\n' > /opt/caddy-apps/my-app.caddy && cd /opt/calendar && docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile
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
| `network web declared as external, but could not be found` | Part A not done on this server | `docker network create web`, then part A |
| The address shows the **calendar's** login or a 404 | Caddy has no route for this app yet | Step B4; check the path in the `.caddy` file matches `BASE_URL` |
| `502 Bad Gateway` | Caddy can't reach the app | `docker compose ps` in `/opt/my-app` (is it running?), and check that `APP_SLUG` in `.env` matches the name in the `.caddy` file |
| Old login link doesn't work | A **New link** was made, or `BASE_URL` changed | Admin → **Show link**, or run `create-admin "YourName"` again |
| Something else | | `docker compose logs server --tail 50` shows what the app is doing |

## Without the shared Caddy

To run an app on a server of its own, copy the `caddy` service and `deploy/Caddyfile` from the CS calendar repo into this app's `docker-compose.yml`. Ask Claude to do it.

## Planned: Caddy out of the calendar

Today the shared Caddy lives inside the calendar. A saved plan for giving it its own folder (`/opt/caddy`) is in [plans/move-caddy-out-of-calendar.md](plans/move-caddy-out-of-calendar.md). Not done yet.
