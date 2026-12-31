# Decision records

Short notes on **why** the app is built the way it is, so nobody (human or AI) undoes a choice without knowing the reason.

- One file per decision: `NNNN-short-title.md`, numbered in order.
- Don't edit old decisions. If one changes, write a new record that replaces it and mark the old one **Superseded by NNNN**.
- Write one when a choice is hard to reverse or someone would reasonably ask "why not X?" Examples: changing how login works, the database, the hosting, or the data model.

Records 0001–0005 come with the template (from the CS Team Calendar). Number your app's own decisions from 0006.

| # | Decision | Status |
|---|---|---|
| [0001](0001-zero-dependencies.md) | Plain Node.js with zero npm dependencies | Accepted |
| [0002](0002-personal-login-links.md) | Personal secret links instead of passwords | Accepted |
| [0003](0003-sqlite-single-file.md) | SQLite in one file, self-hosted with Docker | Accepted |
| [0004](0004-shared-server-sub-path.md) | Several apps on one domain, each under a path, behind one Caddy | Accepted (amended by 0007) |
| [0005](0005-admin-password.md) | Optional admin password, set only from the server | Accepted |
| [0006](0006-shopping-list-data-model.md) | Shopping list data model and word-based sorting | Accepted |
| [0007](0007-caddy-in-its-own-repo.md) | The shared Caddy lives in its own repo (server-caddy) | Accepted |
| [0008](0008-named-lists-in-a-tab.md) | Named lists inside a tab ("Later", "Joulu") for things not bought this trip | Accepted |
| [0009](0009-owasp-security-audit.md) | Regular security audits against an OWASP checklist (from the template's 0007) | Accepted |
| [0010](0010-security-log.md) | Security log in the database, kept 90 days, with shortened addresses (from the template's 0008) | Accepted (amended by 0011) |
| [0011](0011-security-log-server-only.md) | The security log is read only on the server (from the template's 0009) | Accepted |
| [0012](0012-named-lists-like-main-list.md) | Named lists work like the main list, except ticking (adds to 0008) | Accepted |

Template:

```markdown
# NNNN. Title

Date: YYYY-MM-DD · Status: Accepted

## Context
What problem or question made us decide?

## Decision
What we chose.

## Consequences
What gets easier, what gets harder, what would make us revisit it.
```
