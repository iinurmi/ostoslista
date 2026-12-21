# 0009. Regular security audits against an OWASP checklist

Date: 2026-12-12 · Status: Accepted

## Context
The template and the apps built from it (shopping list, CS calendar) hold personal data and login links. The tests already cover the main protections, but nothing showed which security practices are covered, which are only "by design", and which are missing. The maintainer isn't a security specialist, so the check has to be repeatable by Claude and readable by a non-developer.

## Decision
- Keep a checklist, `docs/security/owasp-checklist.md`, that walks the **OWASP Secure Coding Practices Quick Reference Guide**. Every item says ✅ proven by a named test, 📐 by design (with a link), ⚠️ gap (numbered G1, G2…) or N/A. We picked this guide because it is short, covers the whole app and maps well to plain-language rows. It is no longer maintained by OWASP (moved to the Developer Guide), so **ASVS Level 1** is the natural next step if we want a stricter standard.
- A **security-audit** skill (`.claude/skills/security-audit/`) re-checks the checklist against the code, runs the tests, greps for risky patterns, checks the Docker image and optionally a live site's headers, and writes a dated report to `docs/security/audits/`. It only reports: fixes happen after the user picks them.
- A **guardrails test** (`test/guardrails.test.js`) runs with `npm test` and fails on risky patterns (HTML injection sinks, `eval`, root-absolute URLs, logging secrets, interpolated SQL, `Math.random`, hard-coded secrets, routes without a login check, admin routes missing from the security tests, npm dependencies, a root or unpinned Docker image). Real exceptions go in a short allowlist with a reason; stale entries fail the test.
- The release skill runs a quick check (guardrails + list of open gaps) on every release. Full audit **every quarter** and after any change to login, sessions or cookies.
- Server hardening (Caddy, firewall, SSH, OS updates) is checked in the `server-caddy` repo, not here.

## Consequences
- Every app copied from the template gets the same checklist, skill and guardrails; copying them into the sibling apps is a separate step.
- The guardrails are simple text checks, not a real code analyser. They catch the common mistakes cheaply, but can be fooled; the audit's manual read covers the rest.
- The checklist has to be maintained: a test rename breaks a ✅ reference until the next audit fixes it.
- Revisit if the apps grow (more users, money, sensitive data): then move to ASVS Level 1 or an outside review.
