# 0005. Optional admin password, set only from the server

Date: 2026-12-02 · Status: Accepted (inherited from the CS Team Calendar)

## Context
An admin on a new computer may not have their link at hand. A password is a handy second way in, but a weak or web-settable password would be the easiest way to break in.

## Decision
- Only admins can have a password. It is set only with `cli.js set-password` on the server, never through the web or `.env`.
- At least 16 characters, common words rejected, or `--generate` for a random 24-character one. Stored as a salted scrypt hash.
- Login is strictly rate limited, gives one error for every failure, and takes the same time whether the name exists or not.
- The password form is hidden; admins open the login page with `?admin`.

## Consequences
- Someone needs server access to set a password, which is the point.
- Demoting an admin, or any admin pressing **Password off**, removes the password.
