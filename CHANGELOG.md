# Changelog

The key changes, newest first. Format: [Keep a Changelog](https://keepachangelog.com/). Versions: [SemVer](https://semver.org/).

How to write an entry:
- Add it under **Unreleased** in the same change (commit) as the code.
- Write for the people who use the app, not a programmer: what changed and why it matters.
- Mark anything that needs action when deploying with **⚠️ Deploy:**. Examples: a new `.env` setting, a database migration, everyone needing new login links.
- On release, rename **Unreleased** to the new version and date. Then add a fresh empty **Unreleased** section.

Sections to use: **Added**, **Changed**, **Fixed**, **Removed**, **Security**.

## [Unreleased]

## [0.11.1] – 2026-12-31

### Fixed
- **No more accidental zooming or text selecting on phones.** Double-tapping no longer zooms the page, and a long press on a button, tab or heading no longer selects its text. You can still zoom with two fingers, and still select item names.

## [0.11.0] – 2026-12-31

### Added
- **Clear unknown words without saving them.** In Admin → Unknown words, tap **×** to clear one word, or **Clear all**. Nothing is removed from the lists or the history, and a cleared word stays away even if someone adds it again. **Undo** brings it back right away, and **Cleared words** lets you bring it back later. ⚠️ Deploy: adds a database table, created automatically on start; the update command's backup is the way back.

## [0.10.0] – 2026-12-31

### Changed
- **Extra lists now work like the main list.** Lists such as "Later" or "Joulu" have the same headings, and you can edit an item by tapping it, drag it to another heading, and use "Did you mean …?" with **Fix** and **Add word**. You can also drag items between any two lists. They still fold away, and still have **Add all to main list**, **Rename** and **Delete**. Ticking items stays on the main list: tap ↑ to move an item there. See [decision 0012](docs/decisions/0012-named-lists-like-main-list.md).
- The "active list" is now called the **main list** everywhere in the app.

## [0.9.0] – 2026-12-31

### Added
- **Add a new word right from the list.** When the app asks "Did you mean …?" but the word is correct, tap **Add word** next to **Fix**, check the heading and tap **Add**. The app remembers the word and stops asking. Everyone can do this; no visit to the admin page needed.
- **Undo a move.** After you move an item to another heading or a named list, the message shows where it went and has an **Undo** button for 6 seconds. Undo also restores what the app had remembered about the word, so a wrong move no longer teaches it the wrong heading.

### Changed
- **Hold ⠿ briefly to drag on a phone.** A quick swipe over the handle no longer moves the item. Hold for a moment until the row is highlighted, then drag. Tapping ⠿ to choose a heading works as before, and so does dragging with a mouse.

### Fixed
- **An interrupted drag no longer moves the item.** If the phone cut the drag short (for example with a system gesture), the app treated it as a drop.

## [0.8.0] – 2026-12-21

### Changed
- **The security log is no longer shown in the app.** The Admin → Security log section from 0.7.0 is gone, and so is the web address behind it. The app still records the same events; only the developer can read them, on the server: `docker compose exec -T server node --disable-warning=ExperimentalWarning src/cli.js security-log` (see `docs/HOSTING.md`). Nobody can see who logged in from where through the website any more, not even admins. See [decision 0011](docs/decisions/0011-security-log-server-only.md).

### Security
- **Moved to Node.js 24.** The app now runs on Node.js 24 (24.24.0), the current long-term version, supported until April 2028. Node 22 would have stopped getting security fixes in April 2027. ⚠️ Deploy: the normal update command rebuilds the image; no other steps.

## [0.7.0] – 2026-12-21

### Added
- **Security audits.** A checklist ([docs/security/owasp-checklist.md](docs/security/owasp-checklist.md)) shows how the app meets the OWASP secure coding practices and lists the open gaps. Say "security audit" to Claude to re-check it and get a dated report in `docs/security/audits/`. A new automatic test (`test/guardrails.test.js`) stops common risky code from slipping in, and each release now does a quick security check. See [decision 0009](docs/decisions/0009-owasp-security-audit.md).

### Security
- **Security log.** Admins can now see logins, failed logins, blocked login attempts and every admin change (including deleting a category, store or tab) under **Admin → Security log**. It never stores login links, passwords or cookies; addresses are shortened to the network, and entries are deleted after 90 days. See [decision 0010](docs/decisions/0010-security-log.md). ⚠️ Deploy: adds a database table, created automatically on start; the update command's backup is the way back.
- **Newer Node.js.** The app now runs on Node.js 22.24.0 instead of 22.14.0, so it gets almost two years of Node security fixes. ⚠️ Deploy: the normal update command rebuilds the image; no other steps.
- **Garbled web addresses no longer cause server errors.** A link or cookie with broken `%` codes, or a request for `//`, now gets a clean "bad request" or "not logged in" answer instead of an internal error and an error message in the server log.
- **Name checks for categories, stores and tabs use fixed database queries** instead of building the query text, as the new automatic test requires.

## [0.6.1] – 2026-12-15

### Fixed
- **The line you are typing on no longer hides behind the phone keyboard.** When adding several items at the end of a long list, the "+ List item" line now stays just above the keyboard after each new item (also the "Add to …" line of named lists). Before, on iPhone the page could not scroll far enough, so the line slipped under the keyboard.

## [0.6.0] – 2026-12-15

### Added
- **Lists for later inside a tab.** Not buying something this time? Make a list like "Later" or "Joulu" with **+ New list** under the shopping list, then tap an item's ⠿ handle and choose the list (or drag the item onto it). These lists stay folded under the active list and are not touched by "Shopping done". Tap ↑ to bring one item back, or **Add all to active list** to bring the whole list over (items already on the active list are not doubled). Anyone can make, rename or delete these lists. Deleting a list also deletes its items. **⚠️ Deploy:** adds a database migration (v3), which runs by itself when the server starts. Take a backup first as usual.

### Changed
- **Hosting docs: HTTPS now comes from a shared setup of its own.** The Caddy that handles HTTPS moves out of the CS calendar into a small repo, [server-caddy](https://github.com/iinurmi/server-caddy), in `/opt/caddy` on the server. `docs/HOSTING.md` now says to set it up once per server, and the reload command is now run in `/opt/caddy`. The app itself is unchanged. See [decision 0007](docs/decisions/0007-caddy-in-its-own-repo.md). **⚠️ Deploy:** nothing for this app. The server move is done once, with the calendar v0.13.0 update ("Moving from the built-in Caddy" in the calendar's self-hosting guide).

## [0.5.0] – 2026-12-11

### Added
- **Dark mode that follows your phone.** If your phone is set to dark mode (or switches automatically at night), the app turns dark too, with the same sage and clay colours. Nothing to set in the app.

### Changed
- **Drag to reorder categories in Admin.** In Admin → Walking order, drag a category by its ⠿ handle to a new place, just like headings on the list. This replaces the ↑ ↓ buttons.

## [0.4.0] – 2026-12-11

### Changed
- **New light look.** The app now uses soft greys with sage green and clay tones instead of the dark theme. Sage marks main buttons and ticked items, clay marks things that need attention (like items with no section), and a brick red is kept for delete and errors. The home-screen icon got the same colours. Phones that already added the app to the home screen may show the old icon until it's re-added.

## [0.3.0] – 2026-12-06

### Changed
- **The list works like a notes app.** Type on the "+ List item" line at the bottom and press Enter; the item goes under its heading and you can type the next one straight away. No Add button.
- Tap an item's text to edit it in place (e.g. change `maito` to `2 maito`). Empty the line to delete it, or tap ×.
- **Drag items** by the ⠿ handle onto another heading: the app remembers that word for next time. Tap ⠿ to pick any heading from a list instead.
- **Admins can drag headings** (⠿ next to the heading) to change the current store's walking order right on the list.

## [0.2.0] – 2026-12-06

### Added
- **The shopping list (first version).** Tabs *Groceries* and *Apteekki*. Type an item (e.g. `2 maito`) and it lands under the right sub-heading, in Prisma's walking order. Switch to S-market and the list re-sorts.
- The app recognises about 550 common Finnish grocery words, compound words (`briejuusto` → Juustot), endings (`maitoa`, `banaaneja`) and typos (`maitko` → "Did you mean maito?").
- Unknown items go under **Muut**. Tap an item to move it to the right category; the app remembers it for next time.
- Amounts (`2`, `1 kg`, `1,5 l`) are shown next to the item and can be edited.
- Tick items in the shop; **Shopping done** saves them to **History** with the date and store. Past trips can be added to the list again, one item or all.
- Both phones stay in sync: the list refreshes every few seconds while the app is open.
- Admin: walking order per store (↑/↓), categories and their words, unknown words, stores and tabs.

### Changed
- The template's example list was replaced by the shopping list.
- **⚠️ Deploy:** first deploy only. The database starts with the Prisma order, the S-market copy, both tabs and the word list. Set `BASE_URL=https://iironurmi.fi/ostoslista` before creating login links.

## [0.1.0] – 2026-12-06

### Added
- First version of the template, taken from the CS Team Calendar v0.7.1: personal login links (viewable again), optional admin password set on the server, admin screen for members and settings, backups, a hardened Docker image, and an example shared list to replace.
- Hosting next to other apps on one domain, behind a shared Caddy (see `docs/HOSTING.md`).
