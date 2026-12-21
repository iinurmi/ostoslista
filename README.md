# Small app template

A starting point for small, private web apps for a few people (a family, a team, a couple): a shopping list, a chore board, a calendar. It's the CS Team Calendar with the calendar parts taken out, keeping what took longest to get right:

- **Login without passwords:** everyone gets a personal secret link, opens it once on their phone and taps *Add to Home Screen*. Admins can also have a password, set only on the server.
- **Admin screen:** add people, show or renew their link, make admins, deactivate.
- **Security basics:** hashed tokens, strict security headers, CSRF and rate-limit protection, a hardened Docker container. There are about 55 automated tests.
- **Zero dependencies:** plain Node.js 22 with built-in SQLite. Nothing to `npm install`, nothing to keep updating.
- **Runs next to other apps** on one server and one domain, e.g. `https://example.fi/my-app`, behind a shared Caddy (HTTPS).
- **An example feature** (a shared list) that shows the pattern for adding your own: database migration, API, page, tests.

## Start a new app from this template

1. On GitHub, open this template repo and click **Use this template → Create a new repository**. Give it a name (e.g. `shopping-list`) and choose Private or Public.
2. Clone the new repo to your computer, open the folder in Claude Code, and say, for example: *"This is a new app from the template: a shared shopping list for two people. Rename it and replace the example feature."* Claude follows `CLAUDE.md`.
3. Or do the renaming yourself. Search for these and change them:

   | Where | What |
   |---|---|
   | `package.json` | `name`, `description` |
   | `public/index.html`, `public/manifest.webmanifest` | the app name (`Our app`) |
   | `public/icon.svg` | the icon |
   | `src/db.js` | the default name in the `settings` table (or set it later in Admin) |
   | `CLAUDE.md`, `README.md` | the first paragraph |
   | `.claude/skills/release/SKILL.md` | the app name and server folder |
   | `CHANGELOG.md` | start fresh at 0.1.0 |

4. Replace the **EXAMPLE FEATURE** (search for that text): the `items` migration, the `/api/items` routes, `homeView()` in `public/app.js`, and `test/items.test.js`. Because the migration is the second one, you can still edit it freely **until the app is deployed for the first time**. After that, only add new migrations.

## Run on your laptop

Needs Node.js 24 or newer (the Docker image uses 24.24.0).

```bash
npm run create-admin -- "YourName"
```

```bash
npm run dev
```

Open the printed link. The app runs at http://localhost:3100. `npm run seed-demo` adds fake members and example data.

```bash
npm test
```

## Host it

See [docs/HOSTING.md](docs/HOSTING.md). It covers the shared HTTPS setup the app runs behind ([server-caddy](https://github.com/iinurmi/server-caddy), once per server), adding the app, backups and updates.

## Project layout

```
src/server.js     starts the app
src/app.js        routes, login, access checks  ← add your API here
src/logic.js      validation and pure helpers   ← and your rules here
src/db.js         database tables (migrations)
src/cli.js        server commands: create-admin, set-password, backup
public/           the page (plain JS + CSS)    ← and your screens here
test/             automated tests (npm test)
docs/decisions/   why things are built this way
```

## Security

See [SECURITY.md](SECURITY.md).
