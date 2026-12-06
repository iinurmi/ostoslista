# 0003. SQLite in one file, self-hosted with Docker

Date: 2026-12-01 · Status: Accepted (inherited from the CS Team Calendar)

## Context
A few users, small data, one cheap server. A database server would be one more thing to run, secure and back up.

## Decision
- All data lives in one SQLite file (`data/app.db`), opened with WAL mode and foreign keys on.
- Schema changes are numbered migrations in `src/db.js`, run automatically at start. Old migrations are never edited.
- Backups are a consistent copy made by `cli.js backup` (`VACUUM INTO`), run daily by cron.
- The app runs in a hardened Docker container (non-root, read-only, no capabilities).

## Consequences
- Moving servers means copying one folder.
- Only one server process can write at a time, which is plenty for a few users.
