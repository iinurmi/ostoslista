# 0001. Plain Node.js with zero npm dependencies

Date: 2026-12-01 · Status: Accepted (inherited from the CS Team Calendar)

## Context
These apps are maintained in spare time. They should stay easy to read, safe and easy to move to another server for years, without regular dependency upgrades.

## Decision
Use only the Node.js 22 standard library: `node:http`, the built-in `node:sqlite`, `node:crypto` and `node:test`. The frontend is plain JavaScript and CSS with no build step.

## Consequences
- No supply-chain risk, nothing to `npm install`, and a tiny Docker image.
- `node:sqlite` is marked "experimental" in Node 22, but it works well. Pin the Node version in the Dockerfile, and re-test when upgrading Node.
- Routing, validation and the UI are hand-written. If the UI grows a lot, reconsider a small framework in a new decision record.
