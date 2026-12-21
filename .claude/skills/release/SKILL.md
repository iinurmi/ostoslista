---
name: release
description: Prepare and publish a new version of this app. Runs the checks, bumps the version, finalises CHANGELOG.md, commits and tags it, asks before pushing to GitHub, then lists the exact server update steps. Use when the user says "release", "new version", "publish this version", "ship it", "deploy the changes" or "update the server".
---

# Release a new version

The maintainer is not a full-time developer. Explain each step in plain words. Stop and ask if anything looks wrong.

Ground rules:
- Commit and tag locally yourself (step 5). **Push only after the user says yes** in chat for this release. A yes from an earlier release doesn't count.
- Never force-push, rewrite history, or touch the server yourself. The server steps are for the user to run.
- The sandbox can't write to `.git`, so git commands that write (add, commit, tag, push) run outside the sandbox. The user approves them in the permission prompt. Mention this once, so the prompt isn't a surprise.
- **Pushing to GitHub does NOT update the live site.** The server only changes when the user runs the update on it. After **every** push, tell the user plainly that the server still needs updating, and give the backup + update command (step 7). Never let the user think the change is live just because it's on GitHub. This also applies to pushes outside a full release, unless the push only changes docs, tests or other files the server doesn't use. In that case, say so.

## 1. Check there is something to release
- Read `CHANGELOG.md`. If **Unreleased** is empty, compare against the last version's entry and the changed files. Ask the user what changed, or propose entries, before going on.
- Make sure every entry is understandable to a teammate, not just a programmer.

## 2. Run the checks (all must pass)
- `npm test`: if anything fails, stop, show the failing test names and offer to fix them. Don't release.
- `npm run docker:test` if Docker is running. If it isn't, say the GitHub Actions **docker** job will check it after pushing, and the user must confirm it is green before updating the server.
- Scan the changes for things that must not be published: `data/`, `*.db`, `.env`, tokens or login links, real people's names or data in docs or tests. If found, stop and warn.
- Suggest running `/security-review` if the release touches `src/app.js`, `src/auth.js` or login behaviour.
- **Quick security check:**
  - The guardrails test (`test/guardrails.test.js`) is part of `npm test` above. If it failed, show its message: it names the risky pattern and the line.
  - List the open ⚠️ gaps from the "Open gaps" table in `docs/security/owasp-checklist.md`, one line each. If this release touches code a gap is about, say so. Gaps don't block a release unless the user says so.
  - Check the "Last checked" date at the top of the checklist. If it is more than 3 months old, or this release changes login, sessions, cookies, `src/auth.js` or `src/linkcrypto.js`, recommend a full audit first ("security audit", the **security-audit** skill).

## 3. Pick the version number (SemVer, current version is in package.json)
- **Patch** (0.1.0 → 0.1.1): only fixes or wording.
- **Minor** (0.1.0 → 0.2.0): new features, nothing breaks.
- **Major** (0.x → 1.0.0, or 1.x → 2.0.0): something users must react to. Example: everyone needs new login links.

Propose the number with a one-line reason and let the user confirm.

## 4. Update the files
- `package.json`: set `"version"`.
- `CHANGELOG.md`: rename `## [Unreleased]` to `## [X.Y.Z] – YYYY-MM-DD` (today's date), then add a new empty `## [Unreleased]` above it.
- Run `npm test` once more.

## 5. Commit and tag (locally)
1. Check you're on `main` and up to date: `git status`, `git fetch origin`, `git status -sb`. If `main` is behind `origin/main` (e.g. edited on github.com), stop and ask before going on.
2. Show the user the list of files to be committed, from `git status --short`. Add files **by name**, never `git add -A` or `git add .`. Skip anything unexpected and ask about it.
3. Commit with this message format:
   ```
   Release vX.Y.Z

   - <changelog line 1>
   - <changelog line 2>
   ```
   Follow the commit attribution rules from the session, if any.
4. Create an annotated tag: `git tag -a vX.Y.Z -m "vX.Y.Z"`.
5. Show the result with `git log --oneline -3`. Nothing has left the computer yet. Say so.

## 6. Ask, then push
- Ask in one line: **"Push vX.Y.Z to GitHub now?"** Wait for a clear yes.
- On yes: `git push origin main --follow-tags`.
- **If the push fails because of login** ("Authentication failed", "could not read Username", 403):
  - Don't retry blindly, and never ask for or handle the user's password or token in chat.
  - Tell the user the simplest fix: install the GitHub CLI from <https://cli.github.com> (macOS installer), then in a terminal run `gh auth login` (choose GitHub.com → HTTPS → login with a web browser) and `gh auth setup-git`. After that, git pushes from this Mac work.
  - Alternative: push from GitHub Desktop (it shows the commit, so press **Push origin**).
  - The local commit and tag are safe in the meantime.
- After pushing: on github.com → **Actions**, both **test** and **docker** must turn green ✅ before the server is updated.
- Optional: github.com → **Releases** → **Draft a new release** → pick tag `vX.Y.Z` → paste this version's changelog section → **Publish release**.

**If the user wants to undo before pushing:** `git tag -d vX.Y.Z` and `git reset --soft HEAD~1`. This keeps all the file changes and only removes the commit and tag. Never undo after pushing; make a fix release instead.

## 7. Give the server update steps (only after Actions are green)
Always include a backup and update server:

Use the app's own folder on the server (its `APP_SLUG`, see `.env.example` and `docs/HOSTING.md`; replace `my-app`). The Docker service is called `server`:

```bash
cd /opt/my-app && docker compose exec -T server node --disable-warning=ExperimentalWarning src/cli.js backup && git pull && docker compose up -d --build && docker compose ps
```

Then:
- List every **⚠️ Deploy:** item from this version's changelog as an extra step, e.g. a new `.env` setting or sending new login links.
- If this release added a database migration, say so explicitly: it runs automatically on start, and the backup above is the way back.
- Tell them how to check it worked: open the site on their phone and check the version's main change.
- **Rollback, if something is broken:**

  ```bash
  git log --oneline -5          # find the previous release commit
  git checkout <previous-commit>
  docker compose up -d --build
  ```

  Only if the database is broken, restore the backup:

  ```bash
  docker compose stop server
  rm -f data/app.db-wal data/app.db-shm
  cp data/backups/<newest>.db data/app.db
  docker compose start server
  ```

  Then tell Claude what happened.

## 8. Finish
Summarise in 2–3 lines: the version, what's in it, whether it was pushed, and what the user still has to do (check Actions, update the server).
