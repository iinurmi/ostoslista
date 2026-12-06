# Changelog

The key changes, newest first. Format: [Keep a Changelog](https://keepachangelog.com/). Versions: [SemVer](https://semver.org/).

How to write an entry:
- Add it under **Unreleased** in the same change (commit) as the code.
- Write for the people who use the app, not a programmer: what changed and why it matters.
- Mark anything that needs action when deploying with **⚠️ Deploy:**. Examples: a new `.env` setting, a database migration, everyone needing new login links.
- On release, rename **Unreleased** to the new version and date. Then add a fresh empty **Unreleased** section.

Sections to use: **Added**, **Changed**, **Fixed**, **Removed**, **Security**.

## [Unreleased]

## [0.1.0] – 2026-12-06

### Added
- First version of the template, taken from the CS Team Calendar v0.7.1: personal login links (viewable again), optional admin password set on the server, admin screen for members and settings, backups, a hardened Docker image, and an example shared list to replace.
- Hosting next to other apps on one domain, behind a shared Caddy (see `docs/HOSTING.md`).
